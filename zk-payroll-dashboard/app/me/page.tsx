"use client";
import { useEffect, useState } from "react";
import { IncomeProof } from "@/components/income-proof";
import { PayCode } from "@/components/pay-code";
import { Payslip } from "@/components/payslip";
import { openPayslip, type OpenPayslip } from "@/lib/claim";
import { message } from "@/lib/format";
import { localIdentity, type Identity } from "@/lib/payroll";

export default function Me() {
  const [person, setPerson] = useState<Identity>();
  const [hash, setHash] = useState("");
  const [info, setInfo] = useState<OpenPayslip>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [backedUp, setBackedUp] = useState(false);
  useEffect(() => {
    const sync = () => {
      setHash(location.hash);
      setInfo(undefined);
      setError("");
      setLoading(!!location.hash);
    };
    sync();
    localIdentity()
      .then(setPerson)
      .catch(() => {
        setError("Could not load your pay code. Restore a backup.");
        setLoading(false);
      });
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    if (!hash || !person) return;
    let current = true;
    openPayslip(hash, person.secret)
      .then((data) => {
        if (current) setInfo(data);
      })
      .catch((e) => {
        if (current) setError(message(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [person, hash, revision]);

  function reload() {
    setLoading(true);
    setError("");
    setRevision((r) => r + 1);
  }

  function restored(next: Identity) {
    setLoading(!!hash);
    setInfo(undefined);
    setPerson(next);
    setBackedUp(true);
    setError("");
  }

  const payCode = (
    <PayCode
      person={person}
      backedUp={backedUp}
      hasPayslip={!!hash}
      onBackUp={() => setBackedUp(true)}
      onRestore={restored}
      onError={setError}
    />
  );
  return (
    <>
      <div className="page-title">
        <h1>Get paid</h1>
      </div>
      {loading && <p role="status">Loading and checking…</p>}
      {error && <p role="alert">{error}</p>}
      {info && person ? (
        <>
          <Payslip
            key={hash + person.code}
            info={info}
            secret={person.secret}
            reload={reload}
            loading={loading || !!error}
          />
          <IncomeProof
            key={"income" + hash + person.code}
            slip={info.slip}
            secret={person.secret}
            nullifiers={info.nullifiers}
            token={info.run.token}
          />
          <details className="access panel">
            <summary>Pay code and browser backup</summary>
            {payCode}
          </details>
        </>
      ) : (
        <>
          {hash && !loading && (
            <div className="actions">
              <button disabled={!person} onClick={reload}>
                Check again
              </button>
              <p>Use Restore below if this browser has a different pay code.</p>
            </div>
          )}
          <section className="panel">
            {payCode}
            {!hash && (
              <>
                <div className="seam" />
                <h2>Private payslip</h2>
                <p>
                  Open the payslip link from your employer in this browser to
                  see your notes and claim them.
                </p>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}
