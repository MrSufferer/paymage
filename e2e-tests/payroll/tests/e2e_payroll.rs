#![allow(clippy::arithmetic_side_effects)]
//! End-to-end payroll: real proofs, the payroll contract, two copies of the
//! real `circom-groth16-verifier` contract (one per key) and Stellar asset
//! contracts, all in a local Env.
//!
//! ```bash
//! cargo test -p payroll-e2e -- --ignored --nocapture
//! ```
//!
//! If the verifiers were built before the keys existed, run it a second time.

use contract_types::Groth16Proof;
use payroll::{Error, MIN_RUN_DURATION, Payout, Payroll, PayrollClient};
use payroll_e2e::{Circuit, NOTES, Note, Proof, claim_inputs, fund_inputs};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, U256,
    crypto::bn254::{Bn254G1Affine as G1Affine, Bn254G2Affine as G2Affine},
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
};
use std::time::Instant;
use zkhash::fields::bn256::FpBN256 as Scalar;

const NOW: u64 = 1_800_000_000;
const EXPIRES: u64 = NOW + MIN_RUN_DURATION;

struct World<'a> {
    env: Env,
    client: PayrollClient<'a>,
    fund: Circuit,
    claim: Circuit,
}

/// An employer with their own token and notes.
struct Employer {
    address: Address,
    token: Address,
    secrets: Vec<Scalar>,
    notes: Vec<Note>,
}

impl World<'_> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);

        let fund_verifier = env.register(payroll_fund_verifier::CircomGroth16Verifier, ());
        let claim_verifier = env.register(payroll_claim_verifier::CircomGroth16Verifier, ());
        let contract = env.register(
            Payroll,
            (
                fund_verifier,
                claim_verifier,
                Address::generate(&env),
                Address::generate(&env),
            ),
        );
        let client = PayrollClient::new(&env, &contract);

        World {
            env,
            client,
            fund: Circuit::fund().expect("fund circuit"),
            claim: Circuit::claim().expect("claim circuit"),
        }
    }

    /// `notes` are `(amount, unlock_at)`; `seed` keeps secrets and salts apart.
    fn employer(&self, seed: u64, notes: &[(u64, u64)]) -> Employer {
        let token = self
            .env
            .register_stellar_asset_contract_v2(Address::generate(&self.env))
            .address();
        let address = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &token).mint(&address, &1_000_000_000);

        let secrets: Vec<Scalar> = (0..notes.len())
            .map(|i| Scalar::from(seed * 1_000 + i as u64))
            .collect();
        let notes = notes
            .iter()
            .zip(&secrets)
            .enumerate()
            .map(|(i, (&(amount, unlock_at), &secret))| {
                let salt = Scalar::from(seed * 1_000_000 + i as u64);
                Note::new(secret, amount, unlock_at, salt)
            })
            .collect();

        Employer {
            address,
            token,
            secrets,
            notes,
        }
    }

    fn soroban_proof(&self, proof: &Proof) -> Groth16Proof {
        let part = |from: usize| -> [u8; 64] {
            proof.bytes[from..from + 64].try_into().expect("64 bytes")
        };
        Groth16Proof {
            a: G1Affine::from_array(&self.env, &part(0)),
            b: G2Affine::from_array(
                &self.env,
                &proof.bytes[64..192].try_into().expect("128 bytes"),
            ),
            c: G1Affine::from_array(&self.env, &part(192)),
        }
    }

    fn u256(&self, bytes: &[u8; 32]) -> U256 {
        U256::from_be_bytes(&self.env, &Bytes::from_array(&self.env, bytes))
    }

    fn fund_proof(&self, employer: &Employer) -> (Groth16Proof, U256, i128) {
        let proof = self
            .fund
            .prove(&fund_inputs(&employer.notes).expect("fund inputs"))
            .expect("fund proof");
        let total = employer.notes.iter().map(|n| i128::from(n.amount)).sum();
        (
            self.soroban_proof(&proof),
            self.u256(&proof.public_inputs[0]),
            total,
        )
    }

    fn fund(&self, employer: &Employer) -> u64 {
        let (proof, root, total) = self.fund_proof(employer);
        self.client.fund(
            &employer.address,
            &employer.token,
            &proof,
            &root,
            &total,
            &EXPIRES,
            &false,
        )
    }

    /// A claim proof for note `index` of `employer`'s run `run_id`, paying
    /// `payout`.
    fn claim_proof(
        &self,
        employer: &Employer,
        run_id: u64,
        index: usize,
        payout: &Payout,
    ) -> Claim {
        let hash: BytesN<32> = self
            .client
            .payout_hash(&run_id, payout)
            .to_be_bytes()
            .try_into()
            .expect("32 bytes");
        let inputs = claim_inputs(
            employer.secrets[index],
            &employer.notes,
            index,
            &hash.to_array(),
        )
        .expect("claim inputs");
        let started = Instant::now();
        let proof = self.claim.prove(&inputs).expect("claim proof");
        let elapsed = started.elapsed();

        Claim {
            proof: self.soroban_proof(&proof),
            nullifier: self.u256(&proof.public_inputs[1]),
            amount: employer.notes[index].amount.into(),
            unlock_at: employer.notes[index].unlock_at,
            proving_millis: elapsed.as_millis(),
        }
    }

    fn submit(
        &self,
        run_id: u64,
        claim: &Claim,
        payout: &Payout,
    ) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
        self.client
            .try_claim(
                &run_id,
                &claim.proof,
                &claim.nullifier,
                &claim.amount,
                &claim.unlock_at,
                payout,
            )
            .map(|ok| ok.expect("unit result"))
    }

    fn recipient(&self) -> (Address, Payout) {
        let address = Address::generate(&self.env);
        (address.clone(), Payout::Stellar(address))
    }

    fn balance(&self, token: &Address, of: &Address) -> i128 {
        TokenClient::new(&self.env, token).balance(of)
    }

    fn instructions(&self) -> i64 {
        self.env.cost_estimate().resources().instructions
    }
}

struct Claim {
    proof: Groth16Proof,
    nullifier: U256,
    amount: i128,
    unlock_at: u64,
    proving_millis: u128,
}

#[test]
#[ignore]
fn e2e_fund_then_claim_every_note() {
    let world = World::new();
    let notes: Vec<(u64, u64)> = (0..NOTES as u64).map(|i| (1_000_000 + i, 0)).collect();
    let employer = world.employer(1, &notes);

    let started = Instant::now();
    let inputs = fund_inputs(&employer.notes).expect("fund inputs");
    world.fund.prove(&inputs).expect("fund proof");
    println!("fund proving: {} ms", started.elapsed().as_millis());

    let run = world.fund(&employer);
    println!("fund instructions: {}", world.instructions());
    let total: i128 = notes.iter().map(|(amount, _)| i128::from(*amount)).sum();
    assert_eq!(world.balance(&employer.token, &world.client.address), total);

    for index in 0..NOTES {
        let (recipient, payout) = world.recipient();
        let claim = world.claim_proof(&employer, run, index, &payout);
        assert_eq!(world.submit(run, &claim, &payout), Ok(()));
        if index == 0 {
            println!("claim proving: {} ms", claim.proving_millis);
            println!("claim instructions: {}", world.instructions());
        }
        assert_eq!(world.balance(&employer.token, &recipient), claim.amount);
    }

    assert_eq!(world.balance(&employer.token, &world.client.address), 0);
    assert_eq!(world.client.get_run(&run).claimed, total);
}

#[test]
#[ignore]
fn e2e_rejected_claims_and_reclaim() {
    let world = World::new();
    let unlock = NOW + 1_000;
    let employer = world.employer(2, &[(500, 0), (700, unlock), (900, 0)]);
    let (run_proof, root, total) = world.fund_proof(&employer);
    let fund = |total: i128| {
        world.client.try_fund(
            &employer.address,
            &employer.token,
            &run_proof,
            &root,
            &total,
            &EXPIRES,
            &false,
        )
    };

    // A run funded with less than its notes would be overdrawn: no proof for it.
    assert_eq!(fund(total - 1), Err(Ok(Error::ProofVerificationFailed)));
    let first = world.fund(&employer);
    let second = world.fund(&employer);
    assert_ne!(first, second);

    let (alice, to_alice) = world.recipient();
    let (bob, to_bob) = world.recipient();
    let claim = world.claim_proof(&employer, first, 0, &to_alice);

    // Payout swapped by a relayer.
    assert_eq!(
        world.submit(first, &claim, &to_bob),
        Err(Ok(Error::ProofVerificationFailed))
    );
    assert_eq!(world.submit(first, &claim, &to_alice), Ok(()));
    assert_eq!(world.balance(&employer.token, &alice), 500);
    assert_eq!(world.balance(&employer.token, &bob), 0);

    // The same note again, then with an alias of its nullifier.
    assert_eq!(
        world.submit(first, &claim, &to_alice),
        Err(Ok(Error::AlreadyClaimed))
    );
    let modulus = U256::from_parts(
        &world.env,
        0x30644e72e131a029,
        0xb85045b68181585d,
        0x2833e84879b97091,
        0x43e1f593f0000001,
    );
    let aliased = Claim {
        nullifier: claim.nullifier.add(&modulus),
        proof: claim.proof.clone(),
        ..claim
    };
    assert_eq!(
        world.submit(first, &aliased, &to_alice),
        Err(Ok(Error::NonCanonicalInput))
    );

    // Proof for the first run replayed on the second, which has the same root.
    assert_eq!(
        world.submit(second, &claim, &to_alice),
        Err(Ok(Error::ProofVerificationFailed))
    );
    let for_second = world.claim_proof(&employer, second, 0, &to_alice);
    assert_eq!(world.submit(second, &for_second, &to_alice), Ok(()));

    // Before the unlock time, then at it.
    let locked = world.claim_proof(&employer, first, 1, &to_bob);
    assert_eq!(
        world.submit(first, &locked, &to_bob),
        Err(Ok(Error::NoteLocked))
    );
    world.env.ledger().set_timestamp(unlock);
    assert_eq!(world.submit(first, &locked, &to_bob), Ok(()));
    assert_eq!(world.balance(&employer.token, &bob), 700);

    // More than what is left of the run.
    let last = world.claim_proof(&employer, first, 2, &to_bob);
    let overdraw = Claim {
        amount: 901,
        nullifier: last.nullifier.clone(),
        proof: last.proof.clone(),
        ..last
    };
    assert_eq!(
        world.submit(first, &overdraw, &to_bob),
        Err(Ok(Error::ExceedsTotal))
    );

    // Expiry: claims stop, the employer gets the rest, once.
    assert_eq!(
        world.client.try_reclaim(&first),
        Err(Ok(Error::RunNotExpired))
    );
    world.env.ledger().set_timestamp(EXPIRES);
    assert_eq!(
        world.submit(first, &last, &to_bob),
        Err(Ok(Error::RunExpired))
    );
    let before = world.balance(&employer.token, &employer.address);
    world.client.reclaim(&first);
    assert_eq!(
        world.balance(&employer.token, &employer.address),
        before + 900
    );
    assert_eq!(
        world.client.try_reclaim(&first),
        Err(Ok(Error::NothingToReclaim))
    );
    // Only the second run's two unclaimed notes are left in the contract.
    assert_eq!(
        world.balance(&employer.token, &world.client.address),
        700 + 900
    );
}

#[test]
#[ignore]
fn e2e_two_employers_two_tokens_never_mix() {
    let world = World::new();
    let a = world.employer(3, &[(100, 0), (200, 0)]);
    let b = world.employer(4, &[(1_000, 0), (2_000, 0)]);
    let run_a = world.fund(&a);
    let run_b = world.fund(&b);
    let held = |token: &Address| world.balance(token, &world.client.address);
    assert_eq!((held(&a.token), held(&b.token)), (300, 3_000));

    let (recipient, payout) = world.recipient();
    let claim_a = world.claim_proof(&a, run_a, 0, &payout);
    assert_eq!(
        world.submit(run_b, &claim_a, &payout),
        Err(Ok(Error::ProofVerificationFailed))
    );
    assert_eq!(world.submit(run_a, &claim_a, &payout), Ok(()));
    assert_eq!((held(&a.token), held(&b.token)), (200, 3_000));
    assert_eq!(world.balance(&a.token, &recipient), 100);
    assert_eq!(world.balance(&b.token, &recipient), 0);

    let claim_b = world.claim_proof(&b, run_b, 1, &payout);
    assert_eq!(world.submit(run_b, &claim_b, &payout), Ok(()));
    assert_eq!((held(&a.token), held(&b.token)), (200, 1_000));
    assert_eq!(world.balance(&b.token, &recipient), 2_000);

    world.env.ledger().set_timestamp(EXPIRES);
    world.client.reclaim(&run_a);
    world.client.reclaim(&run_b);
    assert_eq!((held(&a.token), held(&b.token)), (0, 0));
    assert_eq!(world.balance(&a.token, &a.address), 1_000_000_000 - 100);
    assert_eq!(world.balance(&b.token, &b.address), 1_000_000_000 - 2_000);
    assert_eq!(world.balance(&a.token, &b.address), 0);
    assert_eq!(world.balance(&b.token, &a.address), 0);
}
