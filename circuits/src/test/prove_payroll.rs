#[cfg(test)]
mod tests {
    use crate::{
        core::merkle::{merkle_proof, merkle_root},
        test::utils::{
            circom_tester::{Inputs, load_keys, prove_and_verify_with_keys},
            general::{load_artifacts, scalar_to_bigint},
        },
    };
    use anyhow::{Result, anyhow};
    use ark_bn254::{Bn254, Fr};
    use ark_circom::{CircomBuilder, CircomConfig, CircomReduction};
    use ark_groth16::Groth16;
    use ark_relations::gr1cs::{ConstraintSynthesizer, ConstraintSystem};
    use ark_snark::SNARK;
    use poseidon_wasm::{note_commitment_fr, nullifier_fr, owner_pk_fr};
    use std::path::{Path, PathBuf};
    use zkhash::fields::bn256::FpBN256 as Scalar;

    const LEVELS: usize = 5;
    const NOTES: usize = 32;

    /// One leaf slot as the fund circuit sees it. The default is padding.
    #[derive(Clone, Copy, Default)]
    struct Slot {
        owner_pk: Scalar,
        amount: Scalar,
        unlock_at: Scalar,
        salt: Scalar,
    }

    impl Slot {
        fn new(secret: u64, amount: u64, unlock_at: u64, salt: u64) -> Self {
            Self {
                owner_pk: owner_pk_fr(Scalar::from(secret)),
                amount: Scalar::from(amount),
                unlock_at: Scalar::from(unlock_at),
                salt: Scalar::from(salt),
            }
        }

        fn commitment(&self) -> Scalar {
            note_commitment_fr(self.owner_pk, self.amount, self.unlock_at, self.salt)
        }
    }

    /// Three funded notes followed by padding.
    fn slots() -> [Slot; NOTES] {
        let mut slots = [Slot::default(); NOTES];
        slots[0] = Slot::new(11, 5_000_000, 0, 101);
        slots[1] = Slot::new(22, 7_000_000, 1_000, 102);
        slots[2] = Slot::new(33, 11_000_000, 2_000, 103);
        slots
    }

    fn leaves(slots: &[Slot; NOTES]) -> Vec<Scalar> {
        slots.iter().map(Slot::commitment).collect()
    }

    fn total(slots: &[Slot; NOTES]) -> Scalar {
        slots.iter().map(|s| s.amount).sum()
    }

    fn fund_inputs(slots: &[Slot; NOTES], root: Scalar, total: Scalar) -> Inputs {
        let mut inputs = Inputs::new();
        inputs.set("notesRoot", root);
        inputs.set("totalAmount", total);
        inputs.set("ownerPk", slots.map(|s| s.owner_pk).to_vec());
        inputs.set("amount", slots.map(|s| s.amount).to_vec());
        inputs.set("unlockAt", slots.map(|s| s.unlock_at).to_vec());
        inputs.set("salt", slots.map(|s| s.salt).to_vec());
        inputs
    }

    /// Fund inputs whose root and total agree with `slots`.
    fn consistent_fund_inputs(slots: &[Slot; NOTES]) -> Inputs {
        fund_inputs(slots, merkle_root(leaves(slots)), total(slots))
    }

    struct Claim {
        secret: Scalar,
        amount: Scalar,
        unlock_at: Scalar,
        salt: Scalar,
        root: Scalar,
        nullifier: Scalar,
        payout_hash: Scalar,
        path: Vec<Scalar>,
        index: u64,
    }

    impl Claim {
        /// A claim of the second note of `slots()`.
        fn valid() -> Self {
            let slots = slots();
            let leaves = leaves(&slots);
            let (path, index, _) = merkle_proof(&leaves, 1);
            let secret = Scalar::from(22u64);
            Self {
                secret,
                amount: slots[1].amount,
                unlock_at: slots[1].unlock_at,
                salt: slots[1].salt,
                nullifier: nullifier_fr(secret, leaves[1]),
                root: merkle_root(leaves),
                payout_hash: Scalar::from(987_654_321u64),
                path,
                index,
            }
        }

        fn inputs(&self) -> Inputs {
            let mut inputs = Inputs::new();
            inputs.set("notesRoot", self.root);
            inputs.set("nullifier", self.nullifier);
            inputs.set("amount", self.amount);
            inputs.set("unlockAt", self.unlock_at);
            inputs.set("payoutHash", self.payout_hash);
            inputs.set("secret", self.secret);
            inputs.set("salt", self.salt);
            inputs.set("pathIndices", Scalar::from(self.index));
            assert_eq!(self.path.len(), LEVELS);
            inputs.set("pathElements", self.path.clone());
            inputs
        }
    }

    /// Computes the witness and checks it against every R1CS constraint. The
    /// witness calculator of this ark-circom fork ignores failed `===`
    /// asserts, so a successful witness computation alone proves nothing.
    fn satisfied(circuit: &str, inputs: &Inputs) -> Result<bool> {
        use crate::test::utils::circom_tester::InputValue;

        let (wasm, r1cs) = load_artifacts(circuit)?;
        let cfg = CircomConfig::<Fr>::new(wasm, r1cs).map_err(|e| anyhow!("{e}"))?;
        let mut builder = CircomBuilder::new(cfg);
        for (signal, value) in inputs.iter() {
            match value {
                InputValue::Single(v) => builder.push_input(signal, v.clone()),
                InputValue::Array(values) => {
                    for v in values {
                        builder.push_input(signal, v.clone());
                    }
                }
            }
        }
        let mut circom = builder.setup();
        let witness = builder
            .cfg
            .wtns
            .calculate_witness_element::<Fr, _>(&mut builder.cfg.store, builder.inputs, false)
            .map_err(|e| anyhow!("{e}"))?;
        circom.witness = Some(witness);

        let cs = ConstraintSystem::<Fr>::new_ref();
        circom.generate_constraints(cs.clone())?;
        Ok(cs.is_satisfied()?)
    }

    fn fr(s: Scalar) -> Fr {
        Fr::from(scalar_to_bigint(s).magnitude().clone())
    }

    fn proving_key(circuit: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../testdata")
            .join(format!("{circuit}_proving_key.bin"))
    }

    #[test]
    #[ignore]
    fn test_fund_three_notes_with_padding() -> Result<()> {
        let slots = slots();
        let inputs = consistent_fund_inputs(&slots);
        assert!(satisfied("payrollFund_5", &inputs)?);

        let (wasm, r1cs) = load_artifacts("payrollFund_5")?;
        let keys = load_keys(proving_key("payrollFund_5"))?;
        let res = prove_and_verify_with_keys(wasm, r1cs, &inputs, &keys)?;
        assert!(res.verified);
        assert_eq!(
            res.public_inputs,
            [merkle_root(leaves(&slots)), total(&slots)].map(fr)
        );
        Ok(())
    }

    #[test]
    #[ignore]
    fn test_fund_wrong_total_unsatisfied() -> Result<()> {
        let slots = slots();
        assert!(satisfied("payrollFund_5", &consistent_fund_inputs(&slots))?);
        let root = merkle_root(leaves(&slots));
        for wrong in [
            total(&slots) + Scalar::from(1u64),
            total(&slots) - Scalar::from(1u64),
        ] {
            assert!(!satisfied(
                "payrollFund_5",
                &fund_inputs(&slots, root, wrong)
            )?);
        }
        Ok(())
    }

    #[test]
    #[ignore]
    fn test_fund_wrong_root_unsatisfied() -> Result<()> {
        let slots = slots();
        assert!(satisfied("payrollFund_5", &consistent_fund_inputs(&slots))?);
        let root = merkle_root(leaves(&slots)) + Scalar::from(1u64);
        let inputs = fund_inputs(&slots, root, total(&slots));
        assert!(!satisfied("payrollFund_5", &inputs)?);
        Ok(())
    }

    /// Root and total are recomputed for each case, so only the range check can
    /// reject.
    #[test]
    #[ignore]
    fn test_fund_range_checks() -> Result<()> {
        let mut slots = slots();
        slots[0].amount = Scalar::from((1u64 << 50) - 1);
        assert!(satisfied("payrollFund_5", &consistent_fund_inputs(&slots))?);
        slots[0].amount = Scalar::from(1u64 << 50);
        assert!(!satisfied(
            "payrollFund_5",
            &consistent_fund_inputs(&slots)
        )?);

        let mut slots = self::slots();
        slots[0].unlock_at = Scalar::from(u64::MAX);
        assert!(satisfied("payrollFund_5", &consistent_fund_inputs(&slots))?);
        slots[0].unlock_at += Scalar::from(1u64);
        assert!(!satisfied(
            "payrollFund_5",
            &consistent_fund_inputs(&slots)
        )?);
        Ok(())
    }

    #[test]
    #[ignore]
    fn test_claim_valid() -> Result<()> {
        let claim = Claim::valid();
        let inputs = claim.inputs();
        assert!(satisfied("payrollClaim_5", &inputs)?);

        let (wasm, r1cs) = load_artifacts("payrollClaim_5")?;
        let keys = load_keys(proving_key("payrollClaim_5"))?;
        let res = prove_and_verify_with_keys(wasm, r1cs, &inputs, &keys)?;
        assert!(res.verified);
        assert_eq!(
            res.public_inputs,
            [
                claim.root,
                claim.nullifier,
                claim.amount,
                claim.unlock_at,
                claim.payout_hash
            ]
            .map(fr)
        );
        Ok(())
    }

    /// The nullifier is recomputed for the wrong secret, so only membership can
    /// reject.
    #[test]
    #[ignore]
    fn test_claim_wrong_secret_unsatisfied() -> Result<()> {
        let mut claim = Claim::valid();
        assert!(satisfied("payrollClaim_5", &claim.inputs())?);
        claim.secret = Scalar::from(23u64);
        let commitment = note_commitment_fr(
            owner_pk_fr(claim.secret),
            claim.amount,
            claim.unlock_at,
            claim.salt,
        );
        claim.nullifier = nullifier_fr(claim.secret, commitment);
        assert!(!satisfied("payrollClaim_5", &claim.inputs())?);
        Ok(())
    }

    #[test]
    #[ignore]
    fn test_claim_altered_payout_hash_fails_verification() -> Result<()> {
        let claim = Claim::valid();
        let (wasm, r1cs) = load_artifacts("payrollClaim_5")?;
        let keys = load_keys(proving_key("payrollClaim_5"))?;
        let res = prove_and_verify_with_keys(wasm, r1cs, &claim.inputs(), &keys)?;
        assert!(res.verified);

        let mut altered = res.public_inputs.clone();
        altered[4] += Fr::from(1u64);
        let verified = Groth16::<Bn254, CircomReduction>::verify_with_processed_vk(
            &keys.pvk, &altered, &res.proof,
        )?;
        assert!(!verified);
        Ok(())
    }
}
