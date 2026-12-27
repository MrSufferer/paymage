import { useRef } from "react";
import { Download, KeyRound, Upload } from "lucide-react";
import { CopyButton } from "./copy-button";
import { useWallet } from "./shell";
import { employeeKey, identity, type Identity } from "@/lib/payroll";

// The employee's pay code, and the backup of the secret behind it.
export function PayCode({
  person,
  backedUp,
  hasPayslip,
  onBackUp,
  onRestore,
  onError,
}: {
  person?: Identity;
  backedUp: boolean;
  hasPayslip: boolean;
  onBackUp: () => void;
  onRestore: (person: Identity) => void;
  onError: (error: string) => void;
}) {
  const { approve } = useWallet();
  const file = useRef<HTMLInputElement>(null);

  async function restore(input: HTMLInputElement) {
    const selected = input.files?.[0];
    if (!selected) return;
    input.value = "";
    try {
      if (selected.size > 1024) throw Error();
      const backup = JSON.parse(await selected.text());
      const next = await identity(backup.secret);
      if (backup.code !== next.code) throw Error();
      // Not the loaded identity: it may be missing while a secret is stored.
      const saved = localStorage.getItem(employeeKey);
      if (
        saved &&
        saved !== String(next.secret) &&
        !(await approve(
          "Replace the current pay code?",
          "Back it up first to keep access to its payslips.",
          "Replace pay code",
        ))
      )
        return;
      localStorage.setItem(employeeKey, String(next.secret));
      onRestore(next);
    } catch {
      onError("Invalid backup. Choose the original PayMage backup file.");
    }
  }

  function backup() {
    if (!person) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ ...person, secret: String(person.secret) })], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "paymage-backup.json";
    link.click();
    onBackUp();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="access-grid">
      <div>
        <h2>
          <Download /> Browser backup
        </h2>
        <p>
          Your secret lives in this browser. Anyone with your backup and payslip
          can claim. Keep them separate.
        </p>
        <div className="actions">
          <button
            className={!backedUp && !hasPayslip ? "primary" : undefined}
            disabled={!person}
            onClick={backup}
          >
            <Download /> Back up
          </button>
          <button onClick={() => file.current?.click()}>
            <Upload /> Restore
          </button>
          <input
            aria-label="Backup file"
            ref={file}
            hidden
            type="file"
            accept=".json"
            onChange={(e) => restore(e.currentTarget)}
          />
        </div>
        {backedUp && (
          <p role="status">
            Keep the backup somewhere safe. Share only the pay code.
          </p>
        )}
      </div>
      <div>
        <h2>
          <KeyRound /> Your pay code
        </h2>
        <p>Send this code to your employer for a private payslip.</p>
        {person && (
          <>
            <code className="paycode">{person.code}</code>
            <CopyButton
              label="Copy pay code"
              value={person.code}
              primary={backedUp}
            />
          </>
        )}
      </div>
    </div>
  );
}
