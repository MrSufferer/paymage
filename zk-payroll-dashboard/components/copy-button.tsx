"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyButton({
  value,
  label = "Copy",
  primary = false,
}: {
  value: string | (() => string | null);
  label?: string;
  primary?: boolean;
}) {
  const [status, set] = useState("");
  return (
    <button
      className={primary ? "primary" : undefined}
      type="button"
      onClick={async () => {
        try {
          const text = typeof value === "string" ? value : value();
          if (!text) throw Error();
          await navigator.clipboard.writeText(text);
          set("Copied");
        } catch {
          set("Copy failed. Allow clipboard access and retry.");
        }
        setTimeout(() => set(""), 2500);
      }}
    >
      {status === "Copied" ? <Check /> : <Copy />}
      <span aria-live="polite">{status || label}</span>
    </button>
  );
}
