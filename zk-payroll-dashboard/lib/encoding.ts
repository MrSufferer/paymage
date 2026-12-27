export const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

// JSON with bigints as decimal strings.
export const serialize = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? String(v) : v));

// Payslips and income proofs travel in the URL fragment, which browsers never
// send to a server: "#" and base64url of the UTF-8 JSON.
export function toFragment(value: unknown) {
  const bytes = new TextEncoder().encode(serialize(value));
  return (
    "#" +
    btoa(String.fromCharCode(...bytes))
      .replaceAll("/", "_")
      .replaceAll("+", "-")
      .replace(/=+$/, "")
  );
}

export function fromFragment(hash: string, limit: number): unknown {
  if (hash.length > limit || !/^#[\w-]+$/.test(hash))
    throw Error("Malformed link.");
  const binary = atob(hash.slice(1).replaceAll("_", "/").replaceAll("-", "+"));
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    Uint8Array.from(binary, (c) => c.charCodeAt(0)),
  );
  return JSON.parse(text);
}
