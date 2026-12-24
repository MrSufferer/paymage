export type Attestation = { message: string; attestation: string };
const transmitter = "0xe737e5cebeeba77efe34d4aa090756590b1ce275";
const baseSepolia = {
  chainId: "0x14a34",
  chainName: "Base Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://sepolia.base.org"],
  blockExplorerUrls: ["https://sepolia.basescan.org"],
};

export async function attestation(
  hash: string,
  signal: AbortSignal,
): Promise<Attestation | undefined> {
  const response = await fetch(
    "https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=" +
      encodeURIComponent(hash),
    { signal },
  );
  if (response.status === 404 || response.status === 429) return;
  if (!response.ok) throw Error("Circle is unavailable. Try again.");
  const { messages } = await response.json();
  const item = messages.find(
    (m: { status: string }) => m.status === "complete",
  );
  if (!item) return;
  if (
    ![item.message, item.attestation].every(
      (v) => typeof v === "string" && /^0x([0-9a-f]{2})+$/i.test(v),
    )
  ) {
    throw Error("Invalid attestation from Circle.");
  }
  return item;
}

type Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
};
export function provider() {
  return (window as Window & { ethereum?: Provider }).ethereum;
}

// ABI encoding of receiveMessage(bytes,bytes). Offsets are byte counts from
// the start of the argument block, excluding the four-byte function selector.
export function calldata({ message, attestation }: Attestation) {
  const word = (n: number) => n.toString(16).padStart(64, "0");
  function dynamic(hex: string) {
    const value = hex.slice(2);
    return (
      word(value.length / 2) +
      value.padEnd(Math.ceil(value.length / 64) * 64, "0")
    );
  }
  const body = dynamic(message);
  return (
    "0x57ecfd28" +
    word(64) +
    word(64 + body.length / 2) +
    body +
    dynamic(attestation)
  );
}

export async function receive(data: Attestation) {
  const wallet = provider();
  if (!wallet) throw Error("Connect a Base Sepolia wallet.");
  const [from] = (await wallet.request({
    method: "eth_requestAccounts",
  })) as string[];
  const network = {
    method: "wallet_switchEthereumChain",
    params: [{ chainId: baseSepolia.chainId }],
  };
  try {
    await wallet.request(network);
  } catch (error) {
    // 4902: the wallet does not know this chain yet.
    if ((error as { code?: number })?.code !== 4902) throw error;
    await wallet.request({
      method: "wallet_addEthereumChain",
      params: [baseSepolia],
    });
    // Adding a chain does not guarantee that the wallet selects it.
    await wallet.request(network);
  }
  return (await wallet.request({
    method: "eth_sendTransaction",
    params: [{ from, to: transmitter, data: calldata(data) }],
  })) as string;
}
