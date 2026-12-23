//! State-logic tests. The verifier is a mock here; the real verifiers and
//! proofs are exercised by `e2e-tests/payroll`.

use crate::{
    CctpPayout, Error, MIN_RUN_DURATION, Payout, Payroll, PayrollClient, Run, RunFundedEvent,
};
use contract_types::{Groth16Error, Groth16Proof};
use soroban_sdk::{
    Address, BytesN, Env, Event as _, U256, Vec, contract, contractimpl,
    crypto::bn254::{Bn254Fr, Bn254G1Affine as G1Affine, Bn254G2Affine as G2Affine},
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    xdr::ToXdr,
};

/// Accepts a proof whose `a` is all zeroes and answers `Ok(false)` otherwise.
#[contract]
pub struct MockVerifier;

#[contractimpl]
impl MockVerifier {
    pub fn verify(
        env: Env,
        proof: Groth16Proof,
        _public_inputs: Vec<Bn254Fr>,
    ) -> Result<bool, Groth16Error> {
        Ok(proof.a == G1Affine::from_array(&env, &[0u8; 64]))
    }
}

const NOW: u64 = 1_000_000;
const EXPIRES: u64 = NOW + MIN_RUN_DURATION;

struct Setup<'a> {
    env: Env,
    client: PayrollClient<'a>,
    token: Address,
    employer: Address,
}

impl Setup<'_> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);

        let verifier = env.register(MockVerifier, ());
        let contract = env.register(
            Payroll,
            (
                verifier.clone(),
                verifier,
                Address::generate(&env),
                Address::generate(&env),
            ),
        );
        let client = PayrollClient::new(&env, &contract);
        let token = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let employer = Address::generate(&env);
        StellarAssetClient::new(&env, &token).mint(&employer, &1_000);

        Setup {
            env,
            client,
            token,
            employer,
        }
    }

    fn proof(&self, accepted: bool) -> Groth16Proof {
        let byte = u8::from(!accepted);
        Groth16Proof {
            a: G1Affine::from_array(&self.env, &[byte; 64]),
            b: G2Affine::from_array(&self.env, &[0u8; 128]),
            c: G1Affine::from_array(&self.env, &[0u8; 64]),
        }
    }

    fn field(&self, value: u32) -> U256 {
        U256::from_u32(&self.env, value)
    }

    fn modulus(&self) -> U256 {
        U256::from_parts(
            &self.env,
            0x30644e72e131a029,
            0xb85045b68181585d,
            0x2833e84879b97091,
            0x43e1f593f0000001,
        )
    }

    fn fund(&self, total: i128) -> u64 {
        self.client.fund(
            &self.employer,
            &self.token,
            &self.proof(true),
            &self.field(7),
            &total,
            &EXPIRES,
            &false,
        )
    }

    fn try_claim(&self, run_id: u64, nullifier: &U256, amount: i128) -> Result<(), Error> {
        let payout = Payout::Stellar(Address::generate(&self.env));
        match self
            .client
            .try_claim(&run_id, &self.proof(true), nullifier, &amount, &0, &payout)
        {
            Ok(Ok(())) => Ok(()),
            Err(Ok(error)) => Err(error),
            other => panic!("unexpected claim result: {other:?}"),
        }
    }

    fn balance(&self, of: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(of)
    }
}

#[test]
fn fund_stores_run_takes_tokens_and_emits_event() {
    let s = Setup::new();
    let run_id = s.client.run_id(&s.employer, &s.field(7));
    assert_eq!(s.fund(100), run_id);

    let event = RunFundedEvent {
        run_id,
        employer: s.employer.clone(),
        token: s.token.clone(),
        notes_root: s.field(7),
        total: 100,
        expires_at: EXPIRES,
        earn: false,
    };
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.client.address),
        [event.to_xdr(&s.env, &s.client.address)]
    );
    assert_eq!(s.env.auths().first().expect("auth").0, s.employer);

    assert_eq!(
        s.client.get_run(&run_id),
        Run {
            employer: s.employer.clone(),
            token: s.token.clone(),
            notes_root: s.field(7),
            total: 100,
            claimed: 0,
            expires_at: EXPIRES,
            earn: false,
            shares: 0,
            reclaimed: false,
        }
    );
    assert_eq!(s.balance(&s.client.address), 100);
    assert_eq!(s.balance(&s.employer), 900);

    assert_eq!(
        s.client.try_fund(
            &s.employer,
            &s.token,
            &s.proof(true),
            &s.field(7),
            &100,
            &EXPIRES,
            &false
        ),
        Err(Ok(Error::RunExists))
    );
    assert_eq!(s.balance(&s.employer), 900);
    assert_eq!(s.client.get_run(&run_id).total, 100);
}

#[test]
fn run_ids_are_known_before_funding_in_either_order() {
    let fund_both = |reverse: bool| {
        let s = Setup::new();
        let other = Address::generate(&s.env);
        StellarAssetClient::new(&s.env, &s.token).mint(&other, &100);
        let root = s.field(7);
        let a = s.client.run_id(&s.employer, &root);
        let b = s.client.run_id(&other, &root);
        assert_ne!(a, b);
        assert_ne!(a, s.client.run_id(&s.employer, &s.field(8)));
        let xdr = (s.client.address.clone(), s.employer.clone(), root.clone()).to_xdr(&s.env);
        assert_eq!(a.to_be_bytes(), s.env.crypto().sha256(&xdr).to_array()[..8]);

        let mut funds = [(&s.employer, a), (&other, b)];
        if reverse {
            funds.reverse();
        }
        for (employer, expected) in funds {
            assert_eq!(s.client.try_get_run(&expected), Err(Ok(Error::RunNotFound)));
            let id = s.client.fund(
                employer,
                &s.token,
                &s.proof(true),
                &root,
                &100,
                &EXPIRES,
                &false,
            );
            assert_eq!(id, expected);
        }
        for (employer, expected) in funds {
            assert_eq!(s.client.run_id(employer, &root), expected);
            assert_eq!(&s.client.get_run(&expected).employer, employer);
        }
        (a, b)
    };
    assert_eq!(fund_both(false), fund_both(true));
}

#[test]
fn fund_requires_employer_auth() {
    let s = Setup::new();
    s.env.set_auths(&[]);
    let result = s.client.try_fund(
        &s.employer,
        &s.token,
        &s.proof(true),
        &s.field(7),
        &100,
        &EXPIRES,
        &false,
    );
    assert!(result.is_err());
    let id = s.client.run_id(&s.employer, &s.field(7));
    assert_eq!(s.client.try_get_run(&id), Err(Ok(Error::RunNotFound)));
    assert_eq!(s.balance(&s.employer), 1_000);
}

#[test]
fn fund_rejects_bad_arguments() {
    let s = Setup::new();
    let fund = |proof: Groth16Proof, root: U256, total: i128, expires_at: u64| {
        s.client.try_fund(
            &s.employer,
            &s.token,
            &proof,
            &root,
            &total,
            &expires_at,
            &false,
        )
    };

    for total in [0, -1, i128::MIN] {
        assert_eq!(
            fund(s.proof(true), s.field(7), total, EXPIRES),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert_eq!(
        s.client.try_fund(
            &s.employer,
            &s.token,
            &s.proof(true),
            &s.field(7),
            &i128::MAX,
            &EXPIRES,
            &true,
        ),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        fund(s.proof(true), s.modulus(), 100, EXPIRES),
        Err(Ok(Error::NonCanonicalInput))
    );
    assert_eq!(
        fund(s.proof(true), s.field(7), 100, EXPIRES - 1),
        Err(Ok(Error::ExpiryTooSoon))
    );
    assert_eq!(
        fund(s.proof(false), s.field(7), 100, EXPIRES),
        Err(Ok(Error::ProofVerificationFailed))
    );
    assert_eq!(
        s.client.try_run_id(&s.employer, &s.modulus()),
        Err(Ok(Error::NonCanonicalInput))
    );
    let id = s.client.run_id(&s.employer, &s.field(7));
    assert_eq!(s.client.try_get_run(&id), Err(Ok(Error::RunNotFound)));
    assert_eq!(s.balance(&s.employer), 1_000);
}

#[test]
fn claim_pays_once_and_never_more_than_total() {
    let s = Setup::new();
    let run = s.fund(100);
    let nullifier = s.field(1);
    let recipient = Address::generate(&s.env);
    let payout = Payout::Stellar(recipient.clone());
    assert!(!s.client.is_spent(&run, &nullifier));

    s.client
        .claim(&run, &s.proof(true), &nullifier, &60, &0, &payout);

    assert!(s.client.is_spent(&run, &nullifier));
    assert_eq!(s.balance(&recipient), 60);
    assert_eq!(s.client.get_run(&run).claimed, 60);
    assert_eq!(s.try_claim(run, &nullifier, 1), Err(Error::AlreadyClaimed));
    assert_eq!(s.try_claim(run, &s.field(2), 41), Err(Error::ExceedsTotal));
    assert_eq!(
        s.try_claim(run, &s.field(2), i128::MAX),
        Err(Error::ExceedsTotal)
    );
    assert_eq!(s.try_claim(run, &s.field(2), 40), Ok(()));
    assert_eq!(s.balance(&s.client.address), 0);
}

#[test]
fn claim_rejects_bad_arguments() {
    let s = Setup::new();
    let run = s.fund(100);
    let payout = Payout::Stellar(Address::generate(&s.env));
    let claim = |proof: Groth16Proof, nullifier: U256, amount: i128, unlock_at: u64| {
        s.client
            .try_claim(&run, &proof, &nullifier, &amount, &unlock_at, &payout)
    };

    for amount in [0, -1] {
        assert_eq!(
            claim(s.proof(true), s.field(1), amount, 0),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert_eq!(
        claim(s.proof(true), s.modulus(), 1, 0),
        Err(Ok(Error::NonCanonicalInput))
    );
    assert_eq!(
        claim(s.proof(true), s.field(1), 1, NOW + 1),
        Err(Ok(Error::NoteLocked))
    );
    assert_eq!(
        claim(s.proof(false), s.field(1), 1, 0),
        Err(Ok(Error::ProofVerificationFailed))
    );
    assert_eq!(s.try_claim(9, &s.field(1), 1), Err(Error::RunNotFound));
    assert!(!s.client.is_spent(&run, &s.field(1)));
    assert_eq!(s.client.get_run(&run).claimed, 0);

    // Unlock time is inclusive, expiry is exclusive.
    assert_eq!(claim(s.proof(true), s.field(1), 1, NOW), Ok(Ok(())));
    s.env.ledger().set_timestamp(EXPIRES);
    assert_eq!(s.try_claim(run, &s.field(2), 1), Err(Error::RunExpired));
}

#[test]
fn cctp_rejects_dust_and_zero_recipient() {
    let s = Setup::new();
    let run = s.fund(100);
    let nullifier = s.field(1);
    let claim = |amount, byte| {
        let payout = Payout::Cctp(CctpPayout {
            domain: 6,
            recipient: BytesN::from_array(&s.env, &[byte; 32]),
        });
        s.client
            .try_claim(&run, &s.proof(true), &nullifier, &amount, &0, &payout)
    };
    assert_eq!(claim(11, 1), Err(Ok(Error::AmountNotBurnable)));
    assert_eq!(claim(10, 0), Err(Ok(Error::ZeroRecipient)));
    assert!(!s.client.is_spent(&run, &nullifier));
    assert_eq!(s.client.get_run(&run).claimed, 0);
    assert_eq!(s.balance(&s.client.address), 100);
}

#[test]
fn reclaim_returns_the_rest_once_after_expiry() {
    let s = Setup::new();
    let run = s.fund(100);
    assert_eq!(s.try_claim(run, &s.field(1), 60), Ok(()));

    s.env.ledger().set_timestamp(EXPIRES - 1);
    assert_eq!(s.client.try_reclaim(&run), Err(Ok(Error::RunNotExpired)));

    // Anyone may call: no auth is needed.
    s.env.ledger().set_timestamp(EXPIRES);
    s.env.set_auths(&[]);
    s.client.reclaim(&run);
    assert!(s.client.get_run(&run).reclaimed);
    assert_eq!(s.client.get_run(&run).claimed, 60);
    assert_eq!(s.balance(&s.employer), 940);
    assert_eq!(s.balance(&s.client.address), 0);
    assert_eq!(s.client.try_reclaim(&run), Err(Ok(Error::NothingToReclaim)));
    assert_eq!(s.client.try_reclaim(&9), Err(Ok(Error::RunNotFound)));
}

#[test]
fn payout_hash_depends_on_contract_run_and_recipient() {
    let s = Setup::new();
    let alice = Payout::Stellar(Address::generate(&s.env));
    let bob = Payout::Stellar(Address::generate(&s.env));
    let hash = s.client.payout_hash(&0, &alice);

    assert_eq!(hash, s.client.payout_hash(&0, &alice));
    assert_ne!(hash, s.client.payout_hash(&1, &alice));
    assert_ne!(hash, s.client.payout_hash(&0, &bob));
    assert!(hash < s.modulus());

    let verifier = s.env.register(MockVerifier, ());
    let other = s.env.register(
        Payroll,
        (
            verifier.clone(),
            verifier,
            Address::generate(&s.env),
            Address::generate(&s.env),
        ),
    );
    assert_ne!(
        hash,
        PayrollClient::new(&s.env, &other).payout_hash(&0, &alice)
    );
    assert_eq!(
        s.client.try_is_spent(&0, &s.modulus()),
        Err(Ok(Error::NonCanonicalInput))
    );
}
