import { afterEach, expect, test, vi } from "vitest";
import { receive } from "../lib/cctp";

afterEach(() => vi.unstubAllGlobals());

function wallet(switchError?: { code: number }) {
  const calls: string[] = [];
  let known = !switchError;
  vi.stubGlobal("window", {
    ethereum: {
      async request({ method }: { method: string }) {
        calls.push(method);
        if (method === "eth_requestAccounts") return ["0x01"];
        if (method === "wallet_switchEthereumChain" && !known)
          throw switchError;
        if (method === "wallet_addEthereumChain") known = true;
        return method === "eth_sendTransaction" ? "0xfeed" : null;
      },
    },
  });
  return calls;
}
const data = { message: "0x00", attestation: "0x00" };

test("receive adds Base Sepolia only when the wallet does not know it", async () => {
  let calls = wallet();
  await expect(receive(data)).resolves.toBe("0xfeed");
  expect(calls).not.toContain("wallet_addEthereumChain");

  calls = wallet({ code: 4902 });
  await expect(receive(data)).resolves.toBe("0xfeed");
  expect(calls.slice(1)).toEqual([
    "wallet_switchEthereumChain",
    "wallet_addEthereumChain",
    "wallet_switchEthereumChain",
    "eth_sendTransaction",
  ]);
});

test("receive stops when the user rejects the network switch", async () => {
  const calls = wallet({ code: 4001 });
  await expect(receive(data)).rejects.toEqual({ code: 4001 });
  expect(calls).not.toContain("eth_sendTransaction");
});
