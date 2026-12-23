//! Payroll Contract Implementation
//!
//! Privacy-first ZK payroll with Groth16 proof verification. Any address can
//! fund a run; whoever knows the secret of a note in it can claim that note to
//! a recipient of their choice.
//!
//! # Public inputs
//! - PayrollFund: `[notesRoot, totalAmount]`
//! - PayrollClaim: `[notesRoot, nullifier, amount, unlockAt, payoutHash]`

#![allow(clippy::too_many_arguments)]

use contract_types::{Groth16Error, Groth16Proof};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256, Vec, contract, contractclient, contracterror, contractevent,
    contractimpl, contracttype, crypto::bn254::Bn254Fr, token::TokenClient, xdr::ToXdr,
};

// ─── Storage TTL constants ──────────────────────────────────────────────────
// Persistent storage entries are archived when their TTL expires. Extend
// proactively in hot paths to avoid costly RestoreFootprint operations.

/// Minimum remaining TTL (ledgers) before extension triggers (~1 day).
const MIN_TTL: u32 = 17280;
/// Target TTL after extension (~30 days).
const EXTEND_TO: u32 = 518400;

/// Shortest allowed time between funding a run and its expiry, in seconds.
pub const MIN_RUN_DURATION: u64 = 30 * 24 * 60 * 60;

/// BN254 scalar field modulus, big-endian.
const BN254_FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

// ─── Verifier client interface ───────────────────────────────────────────────

#[contractclient(crate_path = "soroban_sdk", name = "CircomGroth16VerifierClient")]
pub trait CircomGroth16VerifierInterface {
    fn verify(
        env: Env,
        proof: Groth16Proof,
        public_inputs: Vec<Bn254Fr>,
    ) -> Result<bool, Groth16Error>;
}

// ─── Error types ─────────────────────────────────────────────────────────────

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Amount or total is not positive
    InvalidAmount = 1,
    /// Field element is not below the BN254 scalar modulus
    NonCanonicalInput = 2,
    /// Run would expire less than 30 days after funding
    ExpiryTooSoon = 3,
    /// Groth16 proof verification failed
    ProofVerificationFailed = 4,
    /// No run with this id
    RunNotFound = 5,
    /// Note cannot be claimed before its unlock time
    NoteLocked = 6,
    /// Run has expired; only reclaim is possible
    RunExpired = 7,
    /// Note was already claimed in this run
    AlreadyClaimed = 8,
    /// Claim would take out more than the run was funded with
    ExceedsTotal = 9,
    /// Run cannot be reclaimed before it expires
    RunNotExpired = 10,
    /// Everything was already claimed or reclaimed
    NothingToReclaim = 11,
}

// ─── Types ───────────────────────────────────────────────────────────────────

/// Where a claimed note is paid.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Payout {
    Stellar(Address),
}

/// One funded payroll run.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Run {
    pub employer: Address,
    pub token: Address,
    pub notes_root: U256,
    pub total: i128,
    /// Amount paid out, including what `reclaim` returned to the employer.
    pub claimed: i128,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum DataKey {
    /// PayrollFund verifier contract address
    FundVerifier,
    /// PayrollClaim verifier contract address
    ClaimVerifier,
    /// Id the next funded run will get
    NextRunId,
    /// Run by id
    Run(u64),
    /// Spent nullifier of a run
    Spent(u64, U256),
}

// ─── Events ──────────────────────────────────────────────────────────────────

/// Fired when a run is funded
#[contractevent]
#[derive(Clone)]
pub struct RunFundedEvent {
    #[topic]
    pub run_id: u64,
    #[topic]
    pub employer: Address,
    pub token: Address,
    pub notes_root: U256,
    pub total: i128,
    pub expires_at: u64,
}

/// Fired when a note is claimed
#[contractevent]
#[derive(Clone)]
pub struct NoteClaimedEvent {
    #[topic]
    pub run_id: u64,
    pub nullifier: U256,
    pub amount: i128,
    pub payout: Payout,
}

/// Fired when an employer takes back what was never claimed
#[contractevent]
#[derive(Clone)]
pub struct RunReclaimedEvent {
    #[topic]
    pub run_id: u64,
    pub amount: i128,
}

// ─── Contract ────────────────────────────────────────────────────────────────

#[contract]
pub struct Payroll;

#[contractimpl]
impl Payroll {
    /// Store the two verifier addresses. They can never change.
    pub fn __constructor(env: Env, fund_verifier: Address, claim_verifier: Address) {
        let store = env.storage().instance();
        store.set(&DataKey::FundVerifier, &fund_verifier);
        store.set(&DataKey::ClaimVerifier, &claim_verifier);
        store.extend_ttl(MIN_TTL, EXTEND_TO);
    }

    /// Fund a run: `proof` shows that the notes under `notes_root` sum to
    /// `total`, which moves from `employer` into this contract.
    pub fn fund(
        env: Env,
        employer: Address,
        token: Address,
        proof: Groth16Proof,
        notes_root: U256,
        total: i128,
        expires_at: u64,
    ) -> Result<u64, Error> {
        employer.require_auth();

        if total <= 0 {
            return Err(Error::InvalidAmount);
        }
        Self::require_canonical(&env, &notes_root)?;
        if expires_at < env.ledger().timestamp().saturating_add(MIN_RUN_DURATION) {
            return Err(Error::ExpiryTooSoon);
        }
        let public_inputs = Vec::from_array(
            &env,
            [
                Bn254Fr::from_u256(notes_root.clone()),
                Bn254Fr::from_u256(U256::from_u128(&env, total.unsigned_abs())),
            ],
        );
        Self::verify(&env, &DataKey::FundVerifier, &proof, &public_inputs)?;

        let run_id = Self::next_run_id(env.clone());
        let next = run_id.checked_add(1).expect("run id overflow");
        env.storage().instance().set(&DataKey::NextRunId, &next);
        Self::store_run(
            &env,
            run_id,
            &Run {
                employer: employer.clone(),
                token: token.clone(),
                notes_root: notes_root.clone(),
                total,
                claimed: 0,
                expires_at,
            },
        );

        TokenClient::new(&env, &token).transfer(&employer, env.current_contract_address(), &total);

        RunFundedEvent {
            run_id,
            employer,
            token,
            notes_root,
            total,
            expires_at,
        }
        .publish(&env);
        Ok(run_id)
    }

    /// Pay one note to `payout`. The proof is bound to this contract, the run
    /// and the recipient, so anyone may relay it.
    pub fn claim(
        env: Env,
        run_id: u64,
        proof: Groth16Proof,
        nullifier: U256,
        amount: i128,
        unlock_at: u64,
        payout: Payout,
    ) -> Result<(), Error> {
        Self::require_canonical(&env, &nullifier)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut run = Self::get_run(env.clone(), run_id)?;
        let now = env.ledger().timestamp();
        if now < unlock_at {
            return Err(Error::NoteLocked);
        }
        if now >= run.expires_at {
            return Err(Error::RunExpired);
        }
        let spent = DataKey::Spent(run_id, nullifier.clone());
        if env.storage().persistent().has(&spent) {
            return Err(Error::AlreadyClaimed);
        }
        run.claimed = run
            .claimed
            .checked_add(amount)
            .filter(|claimed| *claimed <= run.total)
            .ok_or(Error::ExceedsTotal)?;

        let public_inputs = Vec::from_array(
            &env,
            [
                Bn254Fr::from_u256(run.notes_root.clone()),
                Bn254Fr::from_u256(nullifier.clone()),
                Bn254Fr::from_u256(U256::from_u128(&env, amount.unsigned_abs())),
                Bn254Fr::from_u256(U256::from_u128(&env, unlock_at.into())),
                Bn254Fr::from_u256(Self::payout_hash(env.clone(), run_id, payout.clone())),
            ],
        );
        Self::verify(&env, &DataKey::ClaimVerifier, &proof, &public_inputs)?;

        env.storage().persistent().set(&spent, &true);
        env.storage()
            .persistent()
            .extend_ttl(&spent, MIN_TTL, EXTEND_TO);
        Self::store_run(&env, run_id, &run);

        let Payout::Stellar(recipient) = &payout;
        TokenClient::new(&env, &run.token).transfer(
            &env.current_contract_address(),
            recipient,
            &amount,
        );

        NoteClaimedEvent {
            run_id,
            nullifier,
            amount,
            payout,
        }
        .publish(&env);
        Ok(())
    }

    /// After expiry, return everything unclaimed to the employer. Anyone may
    /// call.
    pub fn reclaim(env: Env, run_id: u64) -> Result<(), Error> {
        let mut run = Self::get_run(env.clone(), run_id)?;
        if env.ledger().timestamp() < run.expires_at {
            return Err(Error::RunNotExpired);
        }
        let amount = run
            .total
            .checked_sub(run.claimed)
            .filter(|amount| *amount > 0)
            .ok_or(Error::NothingToReclaim)?;
        run.claimed = run.total;
        Self::store_run(&env, run_id, &run);

        TokenClient::new(&env, &run.token).transfer(
            &env.current_contract_address(),
            &run.employer,
            &amount,
        );

        RunReclaimedEvent { run_id, amount }.publish(&env);
        Ok(())
    }

    // ─── Queries ────────────────────────────────────────────────────────────

    pub fn get_run(env: Env, run_id: u64) -> Result<Run, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Run(run_id))
            .ok_or(Error::RunNotFound)
    }

    pub fn is_spent(env: Env, run_id: u64, nullifier: U256) -> Result<bool, Error> {
        Self::require_canonical(&env, &nullifier)?;
        Ok(env
            .storage()
            .persistent()
            .has(&DataKey::Spent(run_id, nullifier)))
    }

    /// The `payoutHash` a claim proof for this run and recipient must use:
    /// SHA-256 of the XDR of `(contract, run_id, payout)`, reduced into the
    /// scalar field.
    pub fn payout_hash(env: Env, run_id: u64, payout: Payout) -> U256 {
        let payload = (env.current_contract_address(), run_id, payout).to_xdr(&env);
        let digest: BytesN<32> = env.crypto().sha256(&payload).into();
        U256::from_be_bytes(&env, &Bytes::from(digest)).rem_euclid(&Self::modulus(&env))
    }

    pub fn next_run_id(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::NextRunId)
            .unwrap_or(0)
    }

    // ─── Internal helpers ───────────────────────────────────────────────────

    fn modulus(env: &Env) -> U256 {
        U256::from_be_bytes(env, &Bytes::from_array(env, &BN254_FR_MODULUS))
    }

    /// `Bn254Fr` reduces silently, so `x + modulus` would verify like `x`.
    fn require_canonical(env: &Env, value: &U256) -> Result<(), Error> {
        if *value >= Self::modulus(env) {
            return Err(Error::NonCanonicalInput);
        }
        Ok(())
    }

    fn verify(
        env: &Env,
        key: &DataKey,
        proof: &Groth16Proof,
        public_inputs: &Vec<Bn254Fr>,
    ) -> Result<(), Error> {
        let verifier: Address = env
            .storage()
            .instance()
            .get(key)
            .expect("set by the constructor");
        match CircomGroth16VerifierClient::new(env, &verifier).try_verify(proof, public_inputs) {
            Ok(Ok(true)) => Ok(()),
            _ => Err(Error::ProofVerificationFailed),
        }
    }

    fn store_run(env: &Env, run_id: u64, run: &Run) {
        let key = DataKey::Run(run_id);
        env.storage().persistent().set(&key, run);
        env.storage()
            .persistent()
            .extend_ttl(&key, MIN_TTL, EXTEND_TO);
        env.storage().instance().extend_ttl(MIN_TTL, EXTEND_TO);
    }
}
