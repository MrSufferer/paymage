//! Payroll Contract Implementation
//!
//! Privacy-first ZK payroll with Groth16 proof verification. Any address can
//! fund a run; whoever knows the secret of a note in it can claim that note to
//! a recipient of their choice, on Stellar or on another chain through Circle
//! CCTP.
//!
//! # Yield
//! An `earn` run is supplied to a Blend pool and owns the pool shares that
//! supply minted. Interest goes to the employer: `reclaim` sends them whatever
//! the run's remaining shares are worth. A pool loss (or rounding in the pool's
//! favour) hits only that run's claims: a claim that needs more shares than the
//! run holds fails with `InsufficientShares`, and can be retried once interest
//! has accrued.
//!
//! # Public inputs
//! - PayrollFund: `[notesRoot, totalAmount]`
//! - PayrollClaim: `[notesRoot, nullifier, amount, unlockAt, payoutHash]`

#![allow(clippy::too_many_arguments)]

use contract_types::{Groth16Error, Groth16Proof};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, IntoVal, Map, Symbol, TryFromVal, U256, Val, Vec,
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::Bn254Fr,
    token::TokenClient,
    vec,
    xdr::ToXdr,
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

/// Extra stroops the employer supplies on an earn run to cover rounding on
/// supply and up to 32 withdrawals. The unused balance returns on reclaim.
/// Keep this fixed so a rate change between simulation and execution cannot
/// change the authorized transfer. It is excluded from the proved note total.
pub const EARN_BUFFER: i128 = 1_000;

/// CCTP burns 6 decimals; the 7th digit of a Stellar amount would stay behind.
const CCTP_DUST: i128 = 10;
/// CCTP finality threshold of a standard (finalized) transfer.
const CCTP_FINALIZED: u32 = 2000;

/// Blend request types.
const BLEND_SUPPLY: u32 = 0;
const BLEND_WITHDRAW: u32 = 1;
/// Blend's `b_rate` has 12 decimals.
const BLEND_RATE_SCALE: i128 = 1_000_000_000_000;

/// BN254 scalar field modulus, big-endian.
const BN254_FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

// ─── Contract clients ────────────────────────────────────────────────────────

#[contractclient(crate_path = "soroban_sdk", name = "CircomGroth16VerifierClient")]
pub trait CircomGroth16VerifierInterface {
    fn verify(
        env: Env,
        proof: Groth16Proof,
        public_inputs: Vec<Bn254Fr>,
    ) -> Result<bool, Groth16Error>;
}

#[contractclient(crate_path = "soroban_sdk", name = "TokenMessengerClient")]
pub trait TokenMessengerInterface {
    fn deposit_for_burn(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
    );
}

/// The part of a Blend pool this contract uses.
#[contractclient(crate_path = "soroban_sdk", name = "BlendPoolClient")]
pub trait BlendPoolInterface {
    fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<BlendRequest>,
    ) -> BlendPositions;
    fn get_positions(env: Env, address: Address) -> BlendPositions;
    /// Blend's `Reserve` struct, read by field name so only the fields used here
    /// are fixed.
    fn get_reserve(env: Env, asset: Address) -> Map<Symbol, Val>;
}

/// Blend's `Request`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BlendRequest {
    pub address: Address,
    pub amount: i128,
    pub request_type: u32,
}

/// Blend's `Positions`: share balances by reserve index.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BlendPositions {
    pub collateral: Map<u32, i128>,
    pub liabilities: Map<u32, i128>,
    pub supply: Map<u32, i128>,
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
    /// CCTP cannot move an amount with a non-zero 7th decimal
    AmountNotBurnable = 12,
    /// CCTP recipient is all zeroes
    ZeroRecipient = 13,
    /// The run's pool shares do not cover the amount
    InsufficientShares = 14,
    /// The messenger did not pull the entire approved amount
    UnusedAllowance = 15,
    /// Withdrawing a whole number of stroops would strand shares in this run
    IncompleteReclaim = 16,
    /// This run ID already belongs to a funded run
    RunExists = 17,
}

// ─── Types ───────────────────────────────────────────────────────────────────

/// Where a claimed note is paid.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Payout {
    Stellar(Address),
    Cctp(CctpPayout),
}

/// A recipient on another CCTP chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpPayout {
    /// CCTP domain of the destination chain.
    pub domain: u32,
    /// Address to mint to, left-padded to 32 bytes.
    pub recipient: BytesN<32>,
}

/// One funded payroll run.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Run {
    pub employer: Address,
    pub token: Address,
    pub notes_root: U256,
    pub total: i128,
    /// Amount paid out to claimers.
    pub claimed: i128,
    pub expires_at: u64,
    /// Whether the run is held in the Blend pool.
    pub earn: bool,
    /// Pool shares this run still owns. Zero unless `earn`.
    pub shares: i128,
    /// Whether `reclaim` already returned the rest to the employer.
    pub reclaimed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum DataKey {
    /// PayrollFund verifier contract address
    FundVerifier,
    /// PayrollClaim verifier contract address
    ClaimVerifier,
    /// CCTP TokenMessengerMinter contract address
    TokenMessenger,
    /// Blend pool contract address
    BlendPool,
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
    pub earn: bool,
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
    /// Store the addresses of the contracts this one calls. They can never
    /// change.
    pub fn __constructor(
        env: Env,
        fund_verifier: Address,
        claim_verifier: Address,
        token_messenger: Address,
        blend_pool: Address,
    ) {
        let store = env.storage().instance();
        store.set(&DataKey::FundVerifier, &fund_verifier);
        store.set(&DataKey::ClaimVerifier, &claim_verifier);
        store.set(&DataKey::TokenMessenger, &token_messenger);
        store.set(&DataKey::BlendPool, &blend_pool);
        store.extend_ttl(MIN_TTL, EXTEND_TO);
    }

    /// Fund a run: `proof` shows that the notes under `notes_root` sum to
    /// `total`. With `earn`, the employer also pays `EARN_BUFFER` and the
    /// contract supplies the full transfer to Blend.
    pub fn fund(
        env: Env,
        employer: Address,
        token: Address,
        proof: Groth16Proof,
        notes_root: U256,
        total: i128,
        expires_at: u64,
        earn: bool,
    ) -> Result<u64, Error> {
        employer.require_auth();

        if total <= 0 {
            return Err(Error::InvalidAmount);
        }
        let run_id = Self::run_id(env.clone(), employer.clone(), notes_root.clone())?;
        if expires_at < env.ledger().timestamp().saturating_add(MIN_RUN_DURATION) {
            return Err(Error::ExpiryTooSoon);
        }
        if env.storage().persistent().has(&DataKey::Run(run_id)) {
            return Err(Error::RunExists);
        }
        let public_inputs = Vec::from_array(
            &env,
            [
                Bn254Fr::from_u256(notes_root.clone()),
                Bn254Fr::from_u256(U256::from_u128(&env, total.unsigned_abs())),
            ],
        );
        Self::verify(&env, &DataKey::FundVerifier, &proof, &public_inputs)?;

        let deposit = if earn {
            total.checked_add(EARN_BUFFER).ok_or(Error::InvalidAmount)?
        } else {
            total
        };
        TokenClient::new(&env, &token).transfer(
            &employer,
            env.current_contract_address(),
            &deposit,
        );
        let shares = if earn {
            Self::pool_supply(&env, &token, deposit)?
        } else {
            0
        };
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
                earn,
                shares,
                reclaimed: false,
            },
        );

        RunFundedEvent {
            run_id,
            employer,
            token,
            notes_root,
            total,
            expires_at,
            earn,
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
        if let Payout::Cctp(cctp) = &payout {
            if amount.checked_rem(CCTP_DUST) != Some(0) {
                return Err(Error::AmountNotBurnable);
            }
            if cctp.recipient.to_array() == [0; 32] {
                return Err(Error::ZeroRecipient);
            }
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
        if run.earn {
            // An error here reverts the whole claim, the nullifier included.
            Self::withdraw(&env, &mut run, Some(amount))?;
        }
        Self::store_run(&env, run_id, &run);
        Self::pay(&env, &run.token, &payout, amount)?;

        NoteClaimedEvent {
            run_id,
            nullifier,
            amount,
            payout,
        }
        .publish(&env);
        Ok(())
    }

    /// After expiry, return everything unclaimed to the employer, with the
    /// interest of an `earn` run. Anyone may call.
    pub fn reclaim(env: Env, run_id: u64) -> Result<(), Error> {
        let mut run = Self::get_run(env.clone(), run_id)?;
        if env.ledger().timestamp() < run.expires_at {
            return Err(Error::RunNotExpired);
        }
        if run.reclaimed {
            return Err(Error::NothingToReclaim);
        }
        let amount = if run.earn {
            Self::withdraw(&env, &mut run, None)?
        } else {
            run.total
                .checked_sub(run.claimed)
                .filter(|amount| *amount > 0)
                .ok_or(Error::NothingToReclaim)?
        };
        run.reclaimed = true;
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

    /// Derive the storage key before funding so concurrent funds cannot
    /// change the ledger footprint between simulation and execution.
    pub fn run_id(env: Env, employer: Address, notes_root: U256) -> Result<u64, Error> {
        Self::require_canonical(&env, &notes_root)?;
        let payload = (env.current_contract_address(), employer, notes_root).to_xdr(&env);
        let digest = env.crypto().sha256(&payload).to_array();
        Ok(u64::from_be_bytes(
            digest[..8].try_into().expect("eight bytes"),
        ))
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
        let verifier = Self::address(env, key);
        match CircomGroth16VerifierClient::new(env, &verifier).try_verify(proof, public_inputs) {
            Ok(Ok(true)) => Ok(()),
            _ => Err(Error::ProofVerificationFailed),
        }
    }

    fn address(env: &Env, key: &DataKey) -> Address {
        env.storage()
            .instance()
            .get(key)
            .expect("set by the constructor")
    }

    /// Send `amount` of `token`, held by this contract, to `payout`.
    fn pay(env: &Env, token: &Address, payout: &Payout, amount: i128) -> Result<(), Error> {
        let this = env.current_contract_address();
        let token_client = TokenClient::new(env, token);
        match payout {
            Payout::Stellar(recipient) => token_client.transfer(&this, recipient, &amount),
            Payout::Cctp(cctp) => {
                let messenger = Self::address(env, &DataKey::TokenMessenger);
                // Exactly `amount`, and dead after this ledger.
                token_client.approve(&this, &messenger, &amount, &env.ledger().sequence());
                TokenMessengerClient::new(env, &messenger).deposit_for_burn(
                    &this,
                    &amount,
                    &cctp.domain,
                    &cctp.recipient,
                    token,
                    &BytesN::from_array(env, &[0; 32]),
                    &0,
                    &CCTP_FINALIZED,
                );
                if token_client.allowance(&this, &messenger) != 0 {
                    return Err(Error::UnusedAllowance);
                }
            }
        }
        Ok(())
    }

    fn pool(env: &Env) -> BlendPoolClient<'_> {
        BlendPoolClient::new(env, &Self::address(env, &DataKey::BlendPool))
    }

    /// Field `name` of a struct returned as a map.
    fn field<T: TryFromVal<Env, Val>>(env: &Env, map: &Map<Symbol, Val>, name: &str) -> T {
        map.get(Symbol::new(env, name))
            .and_then(|value| T::try_from_val(env, &value).ok())
            .expect("unexpected Blend reserve layout")
    }

    /// The pool's reserve index of `token`, where its shares are listed, and
    /// the underlying per share scaled by `BLEND_RATE_SCALE`.
    fn pool_reserve(env: &Env, token: &Address) -> (u32, i128) {
        let reserve = Self::pool(env).get_reserve(token);
        let config: Map<Symbol, Val> = Self::field(env, &reserve, "config");
        let data: Map<Symbol, Val> = Self::field(env, &reserve, "data");
        (
            Self::field(env, &config, "index"),
            Self::field(env, &data, "b_rate"),
        )
    }

    fn pool_submit(env: &Env, token: &Address, amount: i128, request_type: u32) -> BlendPositions {
        let this = env.current_contract_address();
        let request = BlendRequest {
            address: token.clone(),
            amount,
            request_type,
        };
        Self::pool(env).submit(&this, &this, &this, &vec![env, request])
    }

    /// Supply `amount` of `token` and return the shares it minted.
    fn pool_supply(env: &Env, token: &Address, amount: i128) -> Result<i128, Error> {
        let this = env.current_contract_address();
        let pool = Self::pool(env);
        let (index, _) = Self::pool_reserve(env, token);
        let before = pool.get_positions(&this).supply.get(index).unwrap_or(0);
        // The pool, not this contract, calls `transfer`, so authorize it.
        env.authorize_as_current_contract(vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: token.clone(),
                    fn_name: Symbol::new(env, "transfer"),
                    args: (this, pool.address, amount).into_val(env),
                },
                sub_invocations: vec![env],
            }),
        ]);
        let positions = Self::pool_submit(env, token, amount, BLEND_SUPPLY);
        positions
            .supply
            .get(index)
            .unwrap_or(0)
            .checked_sub(before)
            .filter(|minted| *minted > 0)
            .ok_or(Error::InsufficientShares)
    }

    /// Withdraw a claim or redeem all the run's shares for reclaim. Blend
    /// only sees our aggregate position, so check both the shares it burned
    /// and the tokens received before spending any of the contract balance.
    fn withdraw(env: &Env, run: &mut Run, claim: Option<i128>) -> Result<i128, Error> {
        let (index, rate) = Self::pool_reserve(env, &run.token);
        let value = run.shares.checked_mul(rate).ok_or(Error::InvalidAmount)? / BLEND_RATE_SCALE;
        let amount = claim.unwrap_or(value);
        if amount > value {
            return Err(Error::InsufficientShares);
        }
        if amount <= 0 {
            return Err(Error::NothingToReclaim);
        }
        let this = env.current_contract_address();
        let token = TokenClient::new(env, &run.token);
        let shares = |positions: BlendPositions| positions.supply.get(index).unwrap_or(0);
        let shares_before = shares(Self::pool(env).get_positions(&this));
        let balance_before = token.balance(&this);
        // Below one stroop per share a whole-stroop withdrawal can leave
        // fractional dust. Only the last run can use Blend's full-position
        // cap, which burns every share and pays its rounded-down value.
        let request = if claim.is_none() && rate < BLEND_RATE_SCALE && shares_before == run.shares {
            amount.saturating_add(1)
        } else {
            amount
        };
        let positions = Self::pool_submit(env, &run.token, request, BLEND_WITHDRAW);
        let burned = shares_before.saturating_sub(shares(positions));
        let received = token.balance(&this).saturating_sub(balance_before);
        if burned <= 0 || burned > run.shares || received < amount {
            return Err(Error::InsufficientShares);
        }
        run.shares = run.shares.saturating_sub(burned);
        if claim.is_none() && run.shares != 0 {
            return Err(Error::IncompleteReclaim);
        }
        Ok(received)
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
