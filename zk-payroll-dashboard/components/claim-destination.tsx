import { useEffect, useState } from "react";
import { Mark } from "./mark";
import { useWallet } from "./shell";
import type { Token } from "@/lib/payroll";
import { relayAvailable } from "@/lib/relay";
import { freshWallet, storedAddress, type Wallet } from "@/lib/wallet";

// Where a claim pays and who submits it: the relayer, or a wallet that signs.
// Keys of addresses made here are stored in this browser under prefix.
export function useClaimRoute(prefix: string, token: Token) {
  const { wallet, approve } = useWallet();
  const [addresses, setAddresses] = useState(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length)),
  );
  const [fresh, setFresh] = useState<Wallet>();
  const [base, setBase] = useState(false);
  const [destination, setDestination] = useState("");
  const [relay, setRelay] = useState<boolean>(); // undefined: still checking
  const [manual, setManual] = useState(false);
  useEffect(() => {
    relayAvailable().then(setRelay);
  }, []);
  const relaying = !!relay && !manual;
  // A relayed claim has no signer: the contract needs none.
  const signer = relaying ? undefined : (fresh ?? wallet);

  return {
    token,
    wallet,
    addresses,
    fresh,
    base,
    destination,
    relay,
    relaying,
    signer,
    filled: !!destination.trim() && (relaying || !!signer),
    setDestination,
    chooseNetwork(toBase: boolean) {
      setBase(toBase);
      setDestination(!toBase && fresh ? fresh.address : "");
    },
    // Funded by Friendbot, so it can sign as well as receive.
    async createFresh() {
      const next = await freshWallet(
        prefix,
        approve,
        !base && token === "USDC",
      );
      setAddresses((list) => [next.address, ...list]);
      setFresh(next);
      if (!base) setDestination(next.address);
    },
    stopFresh() {
      setFresh(undefined);
      if (!base) setDestination("");
    },
    // Receives only. The first transfer creates the account.
    createAddress() {
      const address = storedAddress(prefix);
      setAddresses((list) => [address, ...list]);
      setDestination(address);
    },
    switchRoute() {
      setManual(!manual);
      setFresh(undefined);
    },
    signInstead() {
      setManual(true);
    },
    afterClaim() {
      if (!fresh) return;
      setFresh(undefined);
      setDestination("");
    },
  };
}

export function ClaimDestination({
  route,
  disabled,
  onFreshAddress,
  onNewAddress,
}: {
  route: ReturnType<typeof useClaimRoute>;
  disabled: boolean;
  onFreshAddress: () => void;
  onNewAddress: () => void;
}) {
  const { token, wallet, fresh, base, destination, relay, relaying, signer } =
    route;
  // Neither route is offered until the relayer check is back.
  const signing = relay !== undefined && !relaying;
  return (
    <fieldset disabled={disabled}>
      <h2>Where should we send your pay?</h2>
      {relaying && (
        <p>
          <b>Claim without a wallet.</b> No Stellar wallet or network fee
          needed. Our server and the OpenZeppelin relayer see the request but
          can’t change the destination. Your signing wallet doesn’t appear on
          the ledger. The amount and destination stay public.
        </p>
      )}
      {token === "USDC" && (
        <>
          <label>
            Destination network
            <span className="token-select">
              <Mark name={base ? "Base" : "XLM"} />
              <select
                value={base ? "Base" : "Stellar"}
                onChange={(e) => route.chooseNetwork(e.target.value === "Base")}
              >
                <option>Stellar</option>
                <option value="Base">Base Sepolia via CCTP</option>
              </select>
            </span>
          </label>
          {base ? (
            <p>
              <Mark name="Circle" /> CCTP burns USDC on Stellar. After Circle
              confirms, use a Base Sepolia wallet with test ETH to receive USDC
              at the address below.
            </p>
          ) : (
            <p>
              The receiving account needs a Circle USDC trustline.
              {signing && " A fresh address may ask you to sign for one."}
            </p>
          )}
        </>
      )}
      {signing && (
        <p>
          A fresh test address reduces reuse. Friendbot funds it and this
          browser stores its key.{" "}
          {base
            ? "It signs on Stellar. Your Base address receives the USDC."
            : "It signs and receives this payment."}
        </p>
      )}
      {relaying && token === "XLM" && (
        <p>
          No address yet? A new one is made here and this browser stores its
          key. Copy the secret below before you clear browser data.
        </p>
      )}
      <div className="actions">
        {/* A new account has no USDC trustline, so XLM only. */}
        {relaying && token === "XLM" && (
          <button
            className={!destination ? "primary" : undefined}
            onClick={onNewAddress}
          >
            Use a new address
          </button>
        )}
        {signing && !fresh && (
          <button
            className={!destination && !base ? "primary" : undefined}
            onClick={onFreshAddress}
          >
            Use a fresh test address
          </button>
        )}
        {signing && fresh && (
          <button onClick={route.stopFresh}>Stop using fresh address</button>
        )}
        {!base && wallet && !fresh && (
          <button onClick={() => route.setDestination(wallet.address)}>
            Use my wallet address
          </button>
        )}
        {relay && (
          <button onClick={route.switchRoute}>
            {relaying ? "Sign with a wallet instead" : "Claim without a wallet"}
          </button>
        )}
      </div>
      <label>
        {base ? "Base Sepolia address" : "Stellar address"}
        <input
          value={destination}
          readOnly={!base && !!fresh}
          placeholder={base ? "0x…" : "G… or C…"}
          onChange={(e) => route.setDestination(e.target.value)}
        />
      </label>
      {signing && signer && (
        <p>
          Signing with <code>{signer.address}</code>
        </p>
      )}
      {signing && !signer && (
        <p>Choose a fresh test address or connect a wallet above to sign.</p>
      )}
      {relay !== undefined && (
        <p className="privacy">
          {relaying
            ? "Claim amounts and destinations are public. Timing and reused addresses can link claims."
            : "Claim amounts, destinations and signing wallets are public. Timing and reused wallets can link claims."}
        </p>
      )}
    </fieldset>
  );
}
