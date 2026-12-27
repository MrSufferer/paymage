import Link from "next/link";
import { CopyButton } from "./copy-button";

export function RunNumber({
  id,
  page = false,
}: {
  id: string;
  page?: boolean;
}) {
  const label =
    "Run #" + (id.length > 12 ? id.slice(0, 5) + "…" + id.slice(-5) : id);
  return (
    <>
      {page ? (
        <h1 title={id}>{label}</h1>
      ) : (
        <Link href={"/run/" + id} title={id}>
          {label}
        </Link>
      )}
      <CopyButton value={id} label="Copy run ID" />
    </>
  );
}

export function Explorer({
  value,
  children,
  base = false,
}: {
  value: string;
  children?: React.ReactNode;
  base?: boolean;
}) {
  const kind = value.startsWith("C")
    ? "contract"
    : value.startsWith("G")
      ? "account"
      : "tx";
  const url = base
    ? "https://sepolia.basescan.org/" + (value.length === 42 ? "address" : "tx")
    : "https://stellar.expert/explorer/testnet/" + kind;
  return (
    <a href={url + "/" + value} target="_blank" rel="noreferrer">
      {children ?? value}
    </a>
  );
}
