"use client";
import { useEffect, useState } from "react";
import { attestation, provider, receive, type Attestation } from "@/lib/cctp";
import { Mark } from "./mark";
import { message } from "@/lib/format";
import { Explorer } from "./explorer";

export function Burn({ hash }: { hash: string }) {
  const [data, setData] = useState<Attestation>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [wallet, setWallet] = useState<"ready" | "missing" | "checked">(
    "missing",
  );
  const [tx, setTx] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await attestation(hash, abort.signal);
        if (abort.signal.aborted) return;
        if (result) {
          setWallet(provider() ? "ready" : "missing");
          setData(result);
        } else timer = setTimeout(poll, 5000);
      } catch (e) {
        if (!abort.signal.aborted) setError(message(e));
      }
    }
    poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [hash, attempt]);

  async function mint() {
    setBusy(true);
    setError("");
    try {
      setTx(await receive(data!));
    } catch {
      setError(
        "Could not submit. Check your Base Sepolia wallet and gas balance.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="burn">
      <b>
        <Mark name="USDC" /> USDC burn on Stellar
      </b>
      <code>
        <Explorer value={hash} />
      </code>
      <small>
        Save this Stellar burn hash separately before switching devices. After
        testnet events expire, restoring the backup alone may leave the Receive
        button unavailable.
      </small>
      {!data && !error && (
        <p role="status">
          <Mark name="Circle" /> Waiting for Circle’s attestation…
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {error && !data && (
        <button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          Retry attestation
        </button>
      )}
      {data && (
        <>
          {tx ? (
            <p role="status">
              <Mark name="Base" /> Submitted to Base Sepolia. Check confirmation
              on BaseScan.{" "}
              <code>
                <Explorer base value={tx} />
              </code>
            </p>
          ) : wallet === "ready" ? (
            <button disabled={busy} onClick={mint}>
              <Mark name="Base" /> Receive on Base Sepolia
            </button>
          ) : (
            <>
              <p>
                Circle confirmed your transfer. You need a Base Sepolia wallet
                with test ETH to receive your USDC.
              </p>
              <button
                onClick={() => setWallet(provider() ? "ready" : "checked")}
              >
                Check again for a wallet
              </button>
              {wallet === "checked" && (
                <p role="status">No wallet found in this browser yet.</p>
              )}
            </>
          )}
          <details>
            <summary>Message and attestation</summary>
            <label>
              Message
              <textarea readOnly value={data.message} />
            </label>
            <label>
              Attestation
              <textarea readOnly value={data.attestation} />
            </label>
          </details>
        </>
      )}
    </div>
  );
}
