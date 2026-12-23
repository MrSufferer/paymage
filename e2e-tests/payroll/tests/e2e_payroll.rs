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

mod mocks;

use contract_types::Groth16Proof;
use mocks::{Burn, INDEX, Messenger, Pool, PoolClient, SCALE};
use payroll::{CctpPayout, Error, MIN_RUN_DURATION, Payout, Payroll, PayrollClient};
use payroll_e2e::{Circuit, NOTES, Note, Proof, claim_inputs, fund_inputs};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, Event as _, IntoVal, U256,
    crypto::bn254::{Bn254G1Affine as G1Affine, Bn254G2Affine as G2Affine},
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    xdr::{ContractEventBody, ScVal},
};
use std::time::Instant;
use zkhash::fields::bn256::FpBN256 as Scalar;

const NOW: u64 = 1_800_000_000;
const EXPIRES: u64 = NOW + MIN_RUN_DURATION;

struct World<'a> {
    env: Env,
    client: PayrollClient<'a>,
    messenger: Address,
    pool: PoolClient<'a>,
    fund: Circuit,
    claim: Circuit,
}

/// An employer with their own token and notes.
#[derive(Clone)]
struct Employer {
    address: Address,
    token: Address,
    secrets: Vec<Scalar>,
    notes: Vec<Note>,
}

impl Employer {
    /// A separate run of the same payroll needs a fresh root.
    fn fresh_run(&self) -> Self {
        let mut next = self.clone();
        for note in &mut next.notes {
            note.salt += Scalar::from(1_000_u64);
        }
        next
    }
}

impl World<'_> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);
        env.ledger().set_sequence_number(12345);

        let fund_verifier = env.register(payroll_fund_verifier::CircomGroth16Verifier, ());
        let claim_verifier = env.register(payroll_claim_verifier::CircomGroth16Verifier, ());
        let messenger = env.register(Messenger, ());
        let pool = PoolClient::new(&env, &env.register(Pool, ()));
        let contract = env.register(
            Payroll,
            (
                fund_verifier,
                claim_verifier,
                messenger.clone(),
                pool.address.clone(),
            ),
        );
        let client = PayrollClient::new(&env, &contract);

        World {
            env,
            client,
            messenger,
            pool,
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
        self.fund_run(employer, false)
    }

    fn fund_run(&self, employer: &Employer, earn: bool) -> u64 {
        let (proof, root, total) = self.fund_proof(employer);
        let from = &employer.address;
        let token = &employer.token;
        let deposit = if earn { total + 1_000 } else { total };
        // Only sign for the employer. Blend's nested transfer must be
        // authorized by payroll itself, even in tests.
        self.client
            .mock_auths(&[MockAuth {
                address: from,
                invoke: &MockAuthInvoke {
                    contract: &self.client.address,
                    fn_name: "fund",
                    args: (from, token, &proof, &root, total, EXPIRES, earn).into_val(&self.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: token,
                        fn_name: "transfer",
                        args: (from, &self.client.address, deposit).into_val(&self.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .fund(from, token, &proof, &root, &total, &EXPIRES, &earn)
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

    fn report_claim(&self, earn: bool, path: &str) {
        let usage = self.env.cost_estimate().resources();
        println!(
            "claim earn={earn} {path}: {} instructions, {} memory reads, {} disk reads, {} writes, {} events ({} bytes)",
            usage.instructions,
            usage.memory_read_entries,
            usage.disk_read_entries,
            usage.write_entries,
            self.env.events().all().events().len(),
            usage.contract_events_size_bytes,
        );
    }

    fn shares(&self) -> i128 {
        self.pool
            .get_positions(&self.client.address)
            .supply
            .get(INDEX)
            .unwrap_or(0)
    }
}

#[derive(Clone)]
struct Claim {
    proof: Groth16Proof,
    nullifier: U256,
    amount: i128,
    unlock_at: u64,
    proving_millis: u128,
}

#[test]
#[ignore]
fn e2e_stellar_and_cctp_for_one_employee() {
    let world = World::new();
    let env = &world.env;
    let mut employer = world.employer(5, &[(100, 0), (200, 0)]);
    employer.secrets[1] = employer.secrets[0];
    employer.notes[1].owner_pk = employer.notes[0].owner_pk;
    let token = TokenClient::new(env, &employer.token);
    world.pool.set_rate(&employer.token, &SCALE);
    let payroll = &world.client.address;
    let messenger = &world.messenger;
    let cctp = |domain, byte| {
        Payout::Cctp(CctpPayout {
            domain,
            recipient: BytesN::from_array(env, &[byte; 32]),
        })
    };
    let payout = cctp(6, 42);
    env.set_auths(&[]);

    for (earn, employer) in [(false, &employer), (true, &employer.fresh_run())] {
        let run = world.fund_run(employer, earn);
        println!("fund earn={earn}: {} instructions", world.instructions());
        let (recipient, stellar) = world.recipient();
        let first = world.claim_proof(employer, run, 0, &stellar);
        assert_eq!(world.submit(run, &first, &stellar), Ok(()));
        world.report_claim(earn, "Stellar");
        assert_eq!(token.balance(&recipient), 100);

        let second = world.claim_proof(employer, run, 1, &payout);
        for swapped in [cctp(7, 42), cctp(6, 43), stellar] {
            assert_eq!(
                world.submit(run, &second, &swapped),
                Err(Ok(Error::ProofVerificationFailed))
            );
        }
        assert_eq!(world.submit(run, &second, &payout), Ok(()));
        world.report_claim(earn, "CCTP");
        let events = env.events().all();
        let expected = Burn {
            caller: payroll.clone(),
            amount: 200,
            destination_domain: 6,
            mint_recipient: BytesN::from_array(env, &[42; 32]),
            burn_token: employer.token.clone(),
            destination_caller: BytesN::from_array(env, &[0; 32]),
            max_fee: 0,
            min_finality_threshold: 2000,
        };
        assert_eq!(
            events.filter_by_contract(messenger),
            [expected.to_xdr(env, messenger)]
        );
        // The SAC's approval data contains [amount, last valid ledger].
        let approvals = events.filter_by_contract(&employer.token);
        let approval = approvals
            .events()
            .iter()
            .find(|event| {
                let ContractEventBody::V0(body) = &event.body;
                body.topics.first() == Some(&ScVal::Symbol("approve".try_into().expect("symbol")))
            })
            .expect("approval event");
        let ContractEventBody::V0(body) = &approval.body;
        let ScVal::Vec(Some(data)) = &body.data else {
            panic!("approval data")
        };
        assert_eq!(
            data.as_slice(),
            &[ScVal::from(200_i128), ScVal::U32(env.ledger().sequence())]
        );
        assert_eq!(token.allowance(payroll, messenger), 0);
        assert_eq!(token.balance(payroll), 0);
        assert_eq!(token.balance(messenger), 0);
        let remaining = if earn { 1_000 } else { 0 };
        assert_eq!(token.balance(&world.pool.address), remaining);
        assert_eq!(world.client.get_run(&run).claimed, 300);
        assert_eq!(world.shares(), remaining);
    }
}

#[test]
#[ignore]
fn e2e_pool_loss_never_spends_other_shares_or_idle_balance() {
    let world = World::new();
    let first = world.employer(6, &[(4_000, 0)]);
    let mut second = world.employer(7, &[(2_000, 0)]);
    second.token = first.token.clone();
    let token = TokenClient::new(&world.env, &first.token);
    let payroll = &world.client.address;
    StellarAssetClient::new(&world.env, &first.token).mint(&second.address, &3_000);
    world.env.set_auths(&[]);
    world.pool.set_rate(&first.token, &(2 * SCALE));
    let a = world.fund_run(&first, true);
    world.pool.set_rate(&first.token, &SCALE);
    let b = world.fund_run(&second, true);
    let idle = world.fund(&first.fresh_run());
    assert_eq!(world.client.get_run(&a).shares, 2_500);
    assert_eq!(world.client.get_run(&b).shares, 3_000);
    let (recipient, payout) = world.recipient();
    let claim = world.claim_proof(&first, a, 0, &payout);
    let check_loss = |held| {
        assert_eq!(
            world.submit(a, &claim, &payout),
            Err(Ok(Error::InsufficientShares))
        );
        assert_eq!(world.shares(), held);
        assert_eq!(world.client.get_run(&a).shares, 2_500);
        assert_eq!(world.client.get_run(&a).claimed, 0);
        assert!(!world.client.is_spent(&a, &claim.nullifier));
        assert_eq!(token.balance(payroll), 4_000);
        assert_eq!(world.client.get_run(&idle).claimed, 0);
    };
    check_loss(5_500); // The pool would burn 1,500 shares belonging to b.
    assert_eq!(world.client.get_run(&b).shares, 3_000);
    let covered = world.claim_proof(&second, b, 0, &payout);
    assert_eq!(world.submit(b, &covered, &payout), Ok(()));
    assert_eq!(token.balance(&recipient), 2_000);
    check_loss(3_500); // Even with b's buffer, the pool holds less than the claim.

    world.env.ledger().set_timestamp(EXPIRES);
    let before = token.balance(&first.address);
    world.client.reclaim(&a);
    assert_eq!(token.balance(&first.address), before + 2_500);
    assert_eq!(world.shares(), 1_000);
    world.client.reclaim(&b);
    assert_eq!(token.balance(&second.address), 1_000);
    assert_eq!(world.shares(), 0);
    assert_eq!(token.balance(payroll), 4_000);
    world.client.reclaim(&idle);
    assert_eq!(token.balance(&first.address), before + 6_500);
}

#[test]
#[ignore]
fn e2e_reclaim_after_fractional_share_loss() {
    let world = World::new();
    let employer = world.employer(9, &[(101, 0)]);
    let token = TokenClient::new(&world.env, &employer.token);
    world.env.set_auths(&[]);
    world.pool.set_rate(&employer.token, &SCALE);
    let first = world.fund_run(&employer, true);
    world.pool.set_rate(&employer.token, &(SCALE / 2));
    let second = world.fund_run(&employer.fresh_run(), true);
    world.env.ledger().set_timestamp(EXPIRES);
    let before = token.balance(&employer.address);

    // 550 stroops burns 1,100 shares, 551 burns 1,102. Neither can settle 1,101
    // while the pool also holds shares for another run.
    assert_eq!(
        world.client.try_reclaim(&first),
        Err(Ok(Error::IncompleteReclaim))
    );
    assert!(!world.client.get_run(&first).reclaimed);
    assert_eq!(world.shares(), 3_303);
    assert_eq!(token.balance(&employer.address), before);
    world.client.reclaim(&second);
    assert_eq!(world.shares(), 1_101);
    world.client.reclaim(&first);
    assert_eq!(world.shares(), 0);
    assert_eq!(token.balance(&employer.address), before + 1_101 + 550);
}

#[test]
#[ignore]
fn e2e_immediate_claims_and_interest_after_full_claim() {
    let world = World::new();
    let employer = world.employer(8, &[(50, 0), (50, 0)]);
    let token = TokenClient::new(&world.env, &employer.token);
    StellarAssetClient::new(&world.env, &employer.token).mint(&world.pool.address, &1_000);
    world.env.set_auths(&[]);
    world.pool.set_rate(&employer.token, &(3 * SCALE / 2));
    let run = world.fund_run(&employer, true);
    let other = world.fund_run(&employer.fresh_run(), true);
    assert_eq!(world.client.get_run(&run).shares, 733);
    assert_eq!(world.shares(), 1_466);
    let (_, payout) = world.recipient();
    let first = world.claim_proof(&employer, run, 0, &payout);
    assert_eq!(world.submit(run, &first, &payout), Ok(()));
    // Each 50-stroop claim burns 34 shares after rounding up.
    assert_eq!(world.client.get_run(&run).shares, 699);
    let second = world.claim_proof(&employer, run, 1, &payout);
    let overdraw = Claim {
        amount: 51,
        ..second.clone()
    };
    assert_eq!(
        world.submit(run, &overdraw, &payout),
        Err(Ok(Error::ExceedsTotal))
    );
    assert_eq!(world.submit(run, &second, &payout), Ok(()));
    assert_eq!(world.client.get_run(&run).shares, 665);
    assert_eq!(world.shares(), 1_398);
    world.pool.set_rate(&employer.token, &(2 * SCALE));
    world.env.ledger().set_timestamp(EXPIRES);
    let before = token.balance(&employer.address);
    world.client.reclaim(&run);
    let reclaimed = world.client.get_run(&run);
    assert!(reclaimed.reclaimed);
    assert_eq!(reclaimed.claimed, 100);
    assert_eq!(reclaimed.shares, 0);
    assert_eq!(token.balance(&employer.address), before + 1_330);
    assert_eq!(
        world.client.try_reclaim(&run),
        Err(Ok(Error::NothingToReclaim))
    );
    assert_eq!(world.shares(), 733);
    assert_eq!(world.client.get_run(&other).shares, 733);
    world.client.reclaim(&other);
    assert_eq!(token.balance(&employer.address), before + 1_330 + 1_466);
    assert_eq!(world.shares(), 0);
}

#[test]
#[ignore]
fn e2e_earn_buffer_covers_32_immediate_claims() {
    // Total 5,000,000 stroops. The first 31 amounts are divisible by 7,
    // so a rate just below 7 costs nearly one extra share per claim.
    let mut notes = [(156_247, 0); NOTES];
    notes[NOTES - 1].0 = 156_343;
    for (rate, remaining_shares, refund) in
        [(3_490_000_000_000, 283, 987), (6_999_999_999_997, 111, 776)]
    {
        let world = World::new();
        let employer = world.employer(10, &notes);
        let token = TokenClient::new(&world.env, &employer.token);
        let before = token.balance(&employer.address);
        world.env.set_auths(&[]);
        world.pool.set_rate(&employer.token, &rate);
        let run = world.fund_run(&employer, true);
        assert_eq!(token.balance(&employer.address), before - 5_001_000);
        assert_eq!(token.balance(&world.pool.address), 5_001_000);
        assert_eq!(world.client.get_run(&run).total, 5_000_000);

        let (recipient, payout) = world.recipient();
        for index in 0..NOTES {
            let claim = world.claim_proof(&employer, run, index, &payout);
            assert_eq!(
                world.submit(run, &claim, &payout),
                Ok(()),
                "rate {rate}, note {index}"
            );
        }
        assert_eq!(token.balance(&recipient), 5_000_000);
        assert_eq!(world.client.get_run(&run).claimed, 5_000_000);
        assert_eq!(world.shares(), remaining_shares);
        world.env.ledger().set_timestamp(EXPIRES);
        world.client.reclaim(&run);
        assert_eq!(
            token.balance(&employer.address),
            before - 5_001_000 + refund
        );
        assert_eq!(token.balance(&world.client.address), 0);
        assert_eq!(world.shares(), 0);
        let settled = world.client.get_run(&run);
        assert!(settled.reclaimed);
        assert_eq!(settled.shares, 0);
        assert_eq!(settled.claimed, 5_000_000);
    }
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

    // A run funded with less than its notes would be overdrawn: no proof for
    // it.
    assert_eq!(fund(total - 1), Err(Ok(Error::ProofVerificationFailed)));
    let first = world.fund(&employer);
    assert_eq!(fund(total), Err(Ok(Error::RunExists)));
    let other = Employer {
        address: Address::generate(&world.env),
        ..employer.clone()
    };
    StellarAssetClient::new(&world.env, &other.token).mint(&other.address, &total);
    let second = world.fund(&other);
    assert_ne!(first, second);
    assert_eq!(world.client.get_run(&second).notes_root, root);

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
        ..claim.clone()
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
    let for_second = world.claim_proof(&other, second, 0, &to_alice);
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
        ..last.clone()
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
