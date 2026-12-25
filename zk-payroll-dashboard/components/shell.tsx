"use client";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useSyncExternalStore,
} from "react";
import { Mark } from "./mark";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Orbit, Copy, Check, WalletCards, ChevronDown } from "lucide-react";
import {
  account,
  buyUsdc,
  connect,
  NotInstalled,
  type Approve,
  type Wallet,
} from "@/lib/wallet";
import { now, parseAmount } from "@/lib/payroll";

const reconnectKey = "paymage:test-connected";

type Session = { wallet?: Wallet; refresh: () => void; approve: Approve };
const Context = createContext<Session>({
  refresh: () => {},
  approve: async () => false,
});
const subscribe = () => () => {};
export const useHydrated = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
export const useWallet = () => useContext(Context);
export const message = (error: unknown) =>
  error instanceof Error ? error.message : "Please try again.";
export const date = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });

export function useClock() {
  const [time, setTime] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return time;
}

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

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const resolve = useRef<((approved: boolean) => void) | undefined>(undefined);
  const [prompt, setPrompt] = useState({
    title: "",
    description: "",
    action: "",
  });
  const approve: Approve = (title, description, action) =>
    new Promise((done) => {
      if (!dialog.current || resolve.current) return done(false);
      resolve.current = done;
      setPrompt({ title, description, action });
    });
  useEffect(() => {
    if (resolve.current && dialog.current) {
      dialog.current.returnValue = "";
      dialog.current.showModal();
    }
  }, [prompt]);
  const [wallet, setWallet] = useState<Wallet>();
  const [balance, setBalance] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [swapped, setSwapped] = useState(false);
  const [amount, setAmount] = useState("10");
  const [open, setOpen] = useState(false);
  const interactive = useHydrated();
  const refresh = useCallback(() => {
    if (wallet)
      account(wallet.address)
        .then(({ XLM, USDC }) =>
          setBalance((XLM || 0) + " XLM · " + (USDC || 0) + " USDC"),
        )
        .catch(() => setBalance("Balance unavailable"));
  }, [wallet]);
  useEffect(refresh, [refresh]);
  async function act(label: string, fn: () => Promise<void>) {
    setSwapped(false);
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(
        message(e) +
          (e instanceof NotInstalled
            ? ""
            : " Check your wallet and try again."),
      );
    } finally {
      setBusy("");
    }
  }
  function choose(test: boolean) {
    act("Connecting…", async () => {
      setWallet(await connect(test, approve));
      if (test) localStorage.setItem(reconnectKey, "1");
    });
  }
  // Test wallet only: reconnecting an extension could open its popup.
  useEffect(() => {
    if (!localStorage.getItem(reconnectKey)) return;
    const timer = setTimeout(choose, 0, true);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page load
  }, []);
  return (
    <Context.Provider value={{ wallet, refresh, approve }}>
      <dialog
        ref={dialog}
        aria-labelledby="approval-title"
        aria-describedby="approval-details"
        onClose={(event) => {
          resolve.current?.(event.currentTarget.returnValue === "accept");
          resolve.current = undefined;
        }}
      >
        <h2 id="approval-title">{prompt.title}</h2>
        <p id="approval-details">{prompt.description}</p>
        <form method="dialog" className="actions">
          <button value="reject">Reject</button>
          <button value="accept" className="primary">
            {prompt.action}
          </button>
        </form>
      </dialog>
      <a
        href="#main"
        className="skip"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header>
        <div className="wrap bar">
          <Link href="/" className="brand">
            <Orbit />
            PayMage
          </Link>
          <span className="network">
            <Mark name="XLM" />
            Testnet
          </span>
          <nav>
            {path !== "/" && (
              <>
                <Link
                  aria-current={path === "/pay" ? "page" : undefined}
                  href="/pay"
                >
                  Pay a team
                </Link>
                <Link
                  aria-current={path === "/me" ? "page" : undefined}
                  href="/me"
                >
                  Get paid
                </Link>
              </>
            )}
            <Link
              aria-current={path === "/guide" ? "page" : undefined}
              href="/guide"
            >
              Guide
            </Link>
          </nav>
          {(path !== "/" || wallet) && (
            <div className="wallet">
              {wallet ? (
                <button aria-expanded={open} onClick={() => setOpen(!open)}>
                  <WalletCards />
                  <span>
                    {wallet.address.slice(0, 5)}…{wallet.address.slice(-4)}
                  </span>
                  <ChevronDown />
                </button>
              ) : (
                <>
                  <button
                    disabled={!interactive || !!busy}
                    onClick={() => choose(false)}
                  >
                    Varial (Freighter)
                  </button>
                  <button
                    disabled={!interactive || !!busy}
                    onClick={() => choose(true)}
                  >
                    Use a test wallet
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>
      <main className="wrap" id="main" tabIndex={-1}>
        {wallet && open && (
          <section className="panel balance">
            <div>
              <h2>{wallet.test ? "Test wallet" : "Varial (Freighter)"}</h2>
              <p>{balance}</p>
              <code>{wallet.address}</code>
            </div>
            <div className="actions">
              <CopyButton label="Copy address" value={wallet.address} />
              <button
                onClick={() => {
                  localStorage.removeItem(reconnectKey);
                  setWallet(undefined);
                  setOpen(false);
                  setBalance("");
                }}
              >
                Disconnect
              </button>
            </div>
            {wallet.test && (
              <div className="actions">
                <label>
                  Test USDC
                  <input
                    value={amount}
                    inputMode="decimal"
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>
                <button
                  disabled={!!busy}
                  onClick={() =>
                    act("Getting USDC…", async () => {
                      await buyUsdc(wallet, parseAmount(amount, "USDC"));
                      refresh();
                      setSwapped(true);
                    })
                  }
                >
                  <Mark name="USDC" /> Swap XLM for USDC
                </button>
              </div>
            )}
          </section>
        )}
        {open && swapped && (
          <p role="status">
            Swap confirmed. Select Circle USDC under Token on Pay a team.
          </p>
        )}
        {busy && <p role="status">{busy}</p>}
        {error && <p role="alert">{error}</p>}
        {children}
      </main>
      <footer className="wrap">
        Stellar Testnet only. Contracts are unaudited and use development
        proving keys. Test wallets and payslip links are stored in this browser.
      </footer>
    </Context.Provider>
  );
}
