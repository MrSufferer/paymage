//! Real payroll proofs from the keys under `testdata/`, for the local
//! end-to-end tests and the testnet binary.

use anyhow::{Result, ensure};
use ark_bn254::Fr;
use ark_ff::{BigInteger, PrimeField, UniformRand};
use ark_std::rand::thread_rng;
use circuits::{
    core::merkle::{merkle_proof, merkle_root},
    test::utils::{
        circom_tester::{CircuitKeys, Inputs, load_keys, prove_and_verify_with_keys},
        general::load_artifacts,
    },
};
use poseidon_wasm::{note_commitment_fr, nullifier_fr, owner_pk_fr};
use std::path::{Path, PathBuf};
use zkhash::fields::bn256::FpBN256 as Scalar;

/// Notes per run: the circuits are built for depth 5.
pub const NOTES: usize = 32;

/// What the employer knows about one note. The default is a padding slot.
#[derive(Clone, Copy, Debug, Default)]
pub struct Note {
    pub owner_pk: Scalar,
    pub amount: u64,
    pub unlock_at: u64,
    pub salt: Scalar,
}

impl Note {
    pub fn new(secret: Scalar, amount: u64, unlock_at: u64, salt: Scalar) -> Self {
        Self {
            owner_pk: owner_pk_fr(secret),
            amount,
            unlock_at,
            salt,
        }
    }

    fn commitment(&self) -> Scalar {
        note_commitment_fr(
            self.owner_pk,
            Scalar::from(self.amount),
            Scalar::from(self.unlock_at),
            self.salt,
        )
    }
}

/// A fresh secret or salt.
pub fn random_scalar() -> Scalar {
    Scalar::rand(&mut thread_rng())
}

fn padded(notes: &[Note]) -> Result<[Note; NOTES]> {
    ensure!(notes.len() <= NOTES, "a run holds at most {NOTES} notes");
    let mut slots = [Note::default(); NOTES];
    slots[..notes.len()].copy_from_slice(notes);
    Ok(slots)
}

fn leaves(notes: &[Note]) -> Result<Vec<Scalar>> {
    Ok(padded(notes)?.iter().map(Note::commitment).collect())
}

/// Inputs of `payrollFund_5` for `notes`, padded to a full run.
pub fn fund_inputs(notes: &[Note]) -> Result<Inputs> {
    let slots = padded(notes)?;
    let total = slots
        .iter()
        .try_fold(0u64, |sum, note| sum.checked_add(note.amount));
    ensure!(total.is_some(), "total overflows u64");

    let mut inputs = Inputs::new();
    inputs.set("notesRoot", merkle_root(leaves(notes)?));
    inputs.set("totalAmount", Scalar::from(total.unwrap_or_default()));
    inputs.set("ownerPk", slots.map(|n| n.owner_pk).to_vec());
    inputs.set("amount", slots.map(|n| Scalar::from(n.amount)).to_vec());
    inputs.set(
        "unlockAt",
        slots.map(|n| Scalar::from(n.unlock_at)).to_vec(),
    );
    inputs.set("salt", slots.map(|n| n.salt).to_vec());
    Ok(inputs)
}

/// Inputs of `payrollClaim_5` for note `index` of `notes`, owned by `secret`.
/// `payout_hash` is the contract's `payout_hash`, big-endian.
pub fn claim_inputs(
    secret: Scalar,
    notes: &[Note],
    index: usize,
    payout_hash: &[u8; 32],
) -> Result<Inputs> {
    ensure!(index < notes.len(), "no note at index {index}");
    let note = notes[index];
    let leaves = leaves(notes)?;
    let (path, path_indices, _) = merkle_proof(&leaves, index);

    let mut inputs = Inputs::new();
    inputs.set("notesRoot", merkle_root(leaves.clone()));
    inputs.set("nullifier", nullifier_fr(secret, leaves[index]));
    inputs.set("amount", Scalar::from(note.amount));
    inputs.set("unlockAt", Scalar::from(note.unlock_at));
    inputs.set("payoutHash", Scalar::from_be_bytes_mod_order(payout_hash));
    inputs.set("secret", secret);
    inputs.set("salt", note.salt);
    inputs.set("pathElements", path);
    inputs.set("pathIndices", Scalar::from(path_indices));
    Ok(inputs)
}

/// A proof as the contracts take it.
pub struct Proof {
    /// Uncompressed `A (64) || B (128) || C (64)`.
    pub bytes: [u8; 256],
    /// Public inputs in circuit order, big-endian.
    pub public_inputs: Vec<[u8; 32]>,
}

/// One compiled circuit and its proving key.
pub struct Circuit {
    wasm: PathBuf,
    r1cs: PathBuf,
    keys: CircuitKeys,
}

impl Circuit {
    pub fn fund() -> Result<Self> {
        Self::load("payrollFund_5")
    }

    pub fn claim() -> Result<Self> {
        Self::load("payrollClaim_5")
    }

    fn load(name: &str) -> Result<Self> {
        let (wasm, r1cs) = load_artifacts(name)?;
        let key = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../testdata")
            .join(format!("{name}_proving_key.bin"));
        Ok(Self {
            wasm,
            r1cs,
            keys: load_keys(key)?,
        })
    }

    /// Proves and checks the proof against the proving key's own VK.
    pub fn prove(&self, inputs: &Inputs) -> Result<Proof> {
        let result = prove_and_verify_with_keys(&self.wasm, &self.r1cs, inputs, &self.keys)?;
        ensure!(result.verified, "proof does not verify");

        let mut bytes = [0u8; 256];
        bytes[..64].copy_from_slice(&circuit_keys::g1_to_soroban_bytes(&result.proof.a));
        bytes[64..192].copy_from_slice(&circuit_keys::g2_to_soroban_bytes(&result.proof.b));
        bytes[192..].copy_from_slice(&circuit_keys::g1_to_soroban_bytes(&result.proof.c));

        Ok(Proof {
            bytes,
            public_inputs: result.public_inputs.iter().map(fr_to_be).collect(),
        })
    }
}

fn fr_to_be(value: &Fr) -> [u8; 32] {
    let mut out = [0u8; 32];
    out.copy_from_slice(&value.into_bigint().to_bytes_be());
    out
}
