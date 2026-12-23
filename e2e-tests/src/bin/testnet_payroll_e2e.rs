//! Funds a one-note payroll run on a live network, then claims it, with real
//! proofs and the `stellar` CLI.
//!
//! ```bash
//! PAYROLL_CONTRACT=C... STELLAR_SOURCE=<identity> \
//!   cargo run -p e2e-tests --bin testnet_payroll_e2e
//! ```
//!
//! Optional: `STELLAR_NETWORK` (testnet), `STELLAR_RECIPIENT` (the source),
//! `PAYROLL_TOKEN` (testnet XLM).

use anyhow::{Context, Result, anyhow, bail};
use num_bigint::BigUint;
use payroll_e2e::{Circuit, Note, Proof, claim_inputs, fund_inputs, random_scalar};
use serde_json::json;
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

const TOKEN_CONTRACT: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
/// 0.5 XLM in stroops.
const AMOUNT: u64 = 5_000_000;
/// One day more than the contract's minimum run duration.
const RUN_SECONDS: u64 = 31 * 24 * 60 * 60;

fn main() -> Result<()> {
    let network = env::var("STELLAR_NETWORK").unwrap_or_else(|_| "testnet".to_string());
    let source = env::var("STELLAR_SOURCE").unwrap_or_else(|_| "payroll-admin".to_string());
    let recipient = env::var("STELLAR_RECIPIENT").unwrap_or_else(|_| source.clone());
    let contract = env::var("PAYROLL_CONTRACT").context("set PAYROLL_CONTRACT")?;
    let token = env::var("PAYROLL_TOKEN").unwrap_or_else(|_| TOKEN_CONTRACT.to_string());
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/testnet-payroll-e2e");
    fs::create_dir_all(&out_dir)?;

    // The payout argument is JSON, where the CLI does not resolve identities.
    let recipient = if recipient.len() == 56 && recipient.starts_with(['G', 'C']) {
        recipient
    } else {
        stellar(&["keys", "address", &recipient])?
    };
    let payout = json!({ "Stellar": recipient }).to_string();

    let invoke = |send: &str, args: &[&str]| {
        let mut command = vec![
            "contract",
            "invoke",
            "--id",
            &contract,
            "--network",
            &network,
            "--source-account",
            &source,
            "--send",
            send,
            "--",
        ];
        command.extend_from_slice(args);
        stellar(&command)
    };

    let secret = random_scalar();
    let notes = [Note::new(secret, AMOUNT, 0, random_scalar())];

    println!("==> Proving the fund circuit...");
    let fund = Circuit::fund()?.prove(&fund_inputs(&notes)?)?;
    let proof_file = write(&out_dir, "fund_proof.json", &proof_json(&fund))?;
    let root_file = write(&out_dir, "notes_root.txt", &decimal(&fund, 0)?)?;
    let expires_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_secs()
        .saturating_add(RUN_SECONDS)
        .to_string();

    println!("==> Funding a run...");
    let run_id = invoke(
        "yes",
        &[
            "fund",
            "--employer",
            &source,
            "--token",
            &token,
            "--proof-file-path",
            &proof_file,
            "--notes_root-file-path",
            &root_file,
            "--total",
            &AMOUNT.to_string(),
            "--expires_at",
            &expires_at,
        ],
    )?;
    let run_id: u64 = run_id
        .trim_matches('"')
        .parse()
        .with_context(|| format!("run id from: {run_id}"))?;

    println!("==> Run {run_id}; asking for the payout hash...");
    let hash = invoke(
        "no",
        &[
            "payout_hash",
            "--run_id",
            &run_id.to_string(),
            "--payout",
            &payout,
        ],
    )?;
    let hash = to_be_32(hash.trim_matches('"'))?;

    println!("==> Proving the claim circuit...");
    let claim = Circuit::claim()?.prove(&claim_inputs(secret, &notes, 0, &hash)?)?;
    let proof_file = write(&out_dir, "claim_proof.json", &proof_json(&claim))?;
    let nullifier_file = write(&out_dir, "nullifier.txt", &decimal(&claim, 1)?)?;

    println!("==> Claiming...");
    invoke(
        "yes",
        &[
            "claim",
            "--run_id",
            &run_id.to_string(),
            "--proof-file-path",
            &proof_file,
            "--nullifier-file-path",
            &nullifier_file,
            "--amount",
            &AMOUNT.to_string(),
            "--unlock_at",
            "0",
            "--payout",
            &payout,
        ],
    )?;

    println!(
        "==> Run: {}",
        invoke("no", &["get_run", "--run_id", &run_id.to_string()])?
    );
    println!("✅ Funded and claimed run {run_id}.");
    Ok(())
}

/// Runs the CLI and returns its trimmed stdout.
fn stellar(args: &[&str]) -> Result<String> {
    let output = Command::new("stellar")
        .args(args)
        .output()
        .context("run the stellar CLI")?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    eprint!("{stderr}");
    if !output.status.success() {
        bail!("stellar {} failed", args.join(" "));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn proof_json(proof: &Proof) -> String {
    json!({
        "a": to_hex(&proof.bytes[..64]),
        "b": to_hex(&proof.bytes[64..192]),
        "c": to_hex(&proof.bytes[192..]),
    })
    .to_string()
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Public input `index` as the decimal string the CLI takes for a `U256`.
fn decimal(proof: &Proof, index: usize) -> Result<String> {
    let value = proof
        .public_inputs
        .get(index)
        .ok_or_else(|| anyhow!("missing public input {index}"))?;
    Ok(BigUint::from_bytes_be(value).to_str_radix(10))
}

fn to_be_32(decimal: &str) -> Result<[u8; 32]> {
    let bytes = decimal
        .parse::<BigUint>()
        .with_context(|| format!("not a number: {decimal}"))?
        .to_bytes_be();
    let mut out = [0u8; 32];
    let start = out
        .len()
        .checked_sub(bytes.len())
        .context("number wider than 32 bytes")?;
    out[start..].copy_from_slice(&bytes);
    Ok(out)
}

fn write(out_dir: &Path, name: &str, value: &str) -> Result<String> {
    let path: PathBuf = out_dir.join(name);
    fs::write(&path, value)?;
    path.into_os_string()
        .into_string()
        .map_err(|path| anyhow!("non-utf8 path: {path:?}"))
}
