//! Funds a one-note payroll run on a live network, then claims it, with real
//! proofs and the `stellar` CLI.
//!
//! ```bash
//! PAYROLL_CONTRACT=C... STELLAR_SOURCE=<identity> \
//!   cargo run -p e2e-tests --bin testnet_payroll_e2e
//! ```
//!
//! `PAYROLL_EARN=true` supplies the run plus 1,000 extra stroops to Blend
//! (default false). `PAYROLL_PAYOUT=stellar` (default) pays `STELLAR_RECIPIENT`
//! or the source. `PAYROLL_PAYOUT=cctp` requires `CCTP_RECIPIENT` (20 or 32
//! bytes of hex) and uses `CCTP_DOMAIN` (default 6). The claim initiates a burn
//! on Stellar. `STELLAR_NETWORK` defaults to testnet, `PAYROLL_TOKEN` to
//! testnet XLM for Stellar or Circle USDC for CCTP. Earning with CCTP requires
//! a pool that lists Circle's token. Blend TestnetV2 lists a different USDC.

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

const XLM: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const CIRCLE_USDC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
/// 0.5 tokens at seven decimals.
const AMOUNT: u64 = 5_000_000;
/// One day more than the contract's minimum run duration.
const RUN_SECONDS: u64 = 31 * 24 * 60 * 60;

fn main() -> Result<()> {
    let network = env::var("STELLAR_NETWORK").unwrap_or_else(|_| "testnet".to_string());
    let source = env::var("STELLAR_SOURCE").unwrap_or_else(|_| "payroll-admin".to_string());
    let contract = env::var("PAYROLL_CONTRACT").context("set PAYROLL_CONTRACT")?;
    let earn = env::var("PAYROLL_EARN")
        .unwrap_or_else(|_| "false".to_string())
        .parse::<bool>()
        .context("PAYROLL_EARN must be true or false")?;
    let path = env::var("PAYROLL_PAYOUT").unwrap_or_else(|_| "stellar".to_string());
    let (payout, default_token) = match path.as_str() {
        "stellar" => {
            // The CLI does not resolve identities inside JSON.
            let mut recipient = env::var("STELLAR_RECIPIENT").unwrap_or_else(|_| source.clone());
            if recipient.len() != 56 || !recipient.starts_with(['G', 'C']) {
                recipient = stellar(&["keys", "address", &recipient])?;
            }
            (json!({ "Stellar": recipient }), XLM)
        }
        "cctp" => {
            let domain = env::var("CCTP_DOMAIN")
                .unwrap_or_else(|_| "6".to_string())
                .parse::<u32>()
                .context("CCTP_DOMAIN must be a u32")?;
            let recipient = env::var("CCTP_RECIPIENT").context("set CCTP_RECIPIENT")?;
            (cctp_payout(domain, &recipient)?, CIRCLE_USDC)
        }
        _ => bail!("PAYROLL_PAYOUT must be stellar or cctp"),
    };
    let payout = payout.to_string();
    let token = env::var("PAYROLL_TOKEN").unwrap_or_else(|_| default_token.to_string());
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../target/testnet-payroll-e2e")
        .join(std::process::id().to_string());
    fs::create_dir_all(&out_dir)?;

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

    println!("==> Funding a run (earn={earn}, payout={path})...");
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
            "--earn",
            &earn.to_string(),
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

fn cctp_payout(domain: u32, recipient: &str) -> Result<serde_json::Value> {
    let hex = recipient.strip_prefix("0x").unwrap_or(recipient);
    if !matches!(hex.len(), 40 | 64)
        || !hex.bytes().all(|b| b.is_ascii_hexdigit())
        || hex.bytes().all(|b| b == b'0')
    {
        bail!("CCTP_RECIPIENT must be a nonzero 20- or 32-byte hex address");
    }
    Ok(json!({ "Cctp": { "domain": domain, "recipient": format!("{hex:0>64}") } }))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cctp_cli_encodes_recipient_before_funding() {
        let address = "ab".repeat(20);
        let padded = format!("{}{address}", "00".repeat(12));
        let expected = json!({"Cctp": {"domain": 6, "recipient": padded}});
        assert_eq!(
            cctp_payout(6, &format!("0x{address}")).expect("EVM"),
            expected
        );
        assert_eq!(cctp_payout(6, &padded).expect("bytes32"), expected);
        for invalid in ["0".repeat(64), "ag".repeat(20), "ab".repeat(19)] {
            assert!(cctp_payout(6, &invalid).is_err());
        }
    }
}
