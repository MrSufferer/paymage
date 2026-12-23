import { test, expect, type Page } from "@playwright/test";
import {
  Keypair,
  Networks,
  scValToNative,
  Transaction,
} from "@stellar/stellar-sdk";
import { contract, liveRun } from "../lib/config";
import { Ledger } from "./network";
import { mkdir } from "node:fs/promises";

const shots = process.env.SHOTS_DIR;
async function capture(page: Page, name: string) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1080 });
    await page.evaluate(async () => {
      window.scrollTo(0, 0);
      await document.fonts.ready;
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (shots) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({
        path: shots + "/" + name + "-" + width + ".png",
        fullPage: true,
      });
    }
  }
}

async function start(page: Page, ledger: Ledger) {
  await ledger.intercept(page.context());
  await page.goto("/me");
  const code = await page.locator(".paycode").innerText();
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await page.getByRole("link", { name: "Pay a team" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Alex");
  await page.getByLabel("Pay code", { exact: true }).fill(code);
  await page.getByLabel("Salary").fill("10");
}

async function sign(page: Page, label: string) {
  await page.getByRole("button", { name: label, exact: true }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sign transaction" })
    .click();
}

async function openRun(
  page: Page,
  ledger: Ledger,
  releaseFunding?: () => void,
) {
  await page.locator('a[href="/run/' + ledger.id + '"]').click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveAttribute(
    "title",
    String(ledger.id),
  );
  await expect(page.getByRole("button", { name: "Copy run ID" })).toBeVisible();
  await expect(page.getByText("Payroll contract")).toHaveAttribute(
    "href",
    "https://stellar.expert/explorer/testnet/contract/" + contract,
  );
  await expect(page.getByText("Claim transaction").first()).toHaveAttribute(
    "href",
    /stellar\.expert.*\/tx\/[a-f0-9]{64}$/,
  );
  if (releaseFunding) {
    await expect(page.getByText("Funding transaction")).toHaveCount(0);
    releaseFunding();
  }
  await expect(page.getByText("Funding transaction")).toHaveAttribute(
    "href",
    /stellar\.expert.*\/tx\/[a-f0-9]{64}$/,
  );
}

test("production headers allow the local prover and Freighter signing", async ({
  page,
}) => {
  const ledger = new Ledger();
  await ledger.intercept(page.context());
  const pair = Keypair.random();
  ledger.funded.add(pair.publicKey());
  await page.exposeFunction("signForTest", (envelope: string) => {
    const tx = new Transaction(envelope, Networks.TESTNET);
    tx.sign(pair);
    return tx.toXDR();
  });
  // Exercise the installed Freighter API through its extension message bridge.
  await page.addInitScript((publicKey) => {
    window.addEventListener("message", async ({ data }) => {
      if (data?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      const bridge = window as typeof window & {
        signForTest(tx: string): Promise<string>;
      };
      const signedTransaction =
        data.type === "SUBMIT_TRANSACTION"
          ? await bridge.signForTest(data.transactionXdr)
          : undefined;
      window.postMessage(
        {
          source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
          messagedId: data.messageId,
          publicKey,
          isAllowed: true,
          signerAddress: publicKey,
          signedTransaction,
        },
        location.origin,
      );
    });
  }, pair.publicKey());
  const response = await page.goto("/pay");
  const headers = response!.headers();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  const policy = headers["content-security-policy"];
  expect(policy.split("; ")).toEqual(
    expect.arrayContaining([
      "default-src 'self'",
      "connect-src 'self' https://horizon-testnet.stellar.org https://soroban-testnet.stellar.org https://friendbot.stellar.org https://iris-api-sandbox.circle.com",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ]),
  );
  expect(policy).toContain("'wasm-unsafe-eval'");
  expect(policy).not.toMatch(/'unsafe-eval'|report-uri/);
  await page.getByRole("button", { name: "Freighter" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await page.getByText("Add myself").click();
  await page.getByLabel("Name", { exact: true }).fill("Sam");
  await page.getByLabel("Salary").fill("1");
  await page.getByText("Prove and fund").click();
  await expect(page.getByText("Open my payslip")).toBeVisible();
  expect(ledger.employer).toBe(pair.publicKey());
  expect(ledger.transactions.size).toBe(1);
});

test("XLM · employer to employee, privacy, lock, spent note, public claims and reclaim at both widths", async ({
  page,
  browser,
}) => {
  const ledger = new Ledger();
  await start(page, ledger);
  await page.getByLabel("Unlock tranches").fill("2");
  await page.getByLabel(/Earn yield/).check();
  await expect(page.getByText("2 of 32 notes")).toBeVisible();
  await expect(page.getByText(/Wallet pays 10.0001 XLM/)).toBeVisible();
  await capture(page, "pay");
  ledger.xlm = "10.0000999";
  await page.getByText("Prove and fund").click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Insufficient balance",
  );
  ledger.xlm = "10000.0000000";
  await sign(page, "Prove and fund");
  const link = page.getByRole("link", { name: "Open payslip" });
  await expect(link).toBeVisible();
  expect(scValToNative(ledger.run.earn)).toBe(true);
  const url = new URL((await link.getAttribute("href"))!);
  expect(url.search).toBe("");
  expect(url.hash.length).toBeGreaterThan(100);
  const other = await browser.newContext({ serviceWorkers: "block" });
  await ledger.intercept(other);
  const wrong = await other.newPage();
  await wrong.goto(url.href);
  await expect(wrong.locator("main [role=alert]")).toContainText(
    "someone else",
  );
  const source = await page.context().newPage();
  await source.goto("/me");
  const download = source.waitForEvent("download");
  await source.getByText("Back up", { exact: true }).click();
  const backup = await download;
  await wrong.getByLabel("Backup file").setInputFiles(await backup.path());
  await wrong.getByRole("dialog").getByText("Reject").click();
  await expect(wrong.locator("main [role=alert]")).toContainText(
    "someone else",
  );
  await wrong.getByLabel("Backup file").setInputFiles(await backup.path());
  await wrong
    .getByRole("dialog")
    .getByText("Replace pay code", { exact: true })
    .click();
  await expect(wrong.getByText("Ready")).toBeVisible();
  await backup.delete();
  await source.close();
  await other.close();
  await link.click();
  await expect(
    page.getByRole("button", { name: "Use a test wallet" }),
  ).toBeVisible();
  await expect(page.getByText(/Locked ·/)).toBeVisible();
  await expect(page.getByText("Ready")).toBeVisible();
  await capture(page, "me");
  await page.getByText("Use a fresh test address").click();
  await expect(page.getByText("Copy secret")).toBeVisible();
  const fresh = await page.getByLabel("Stellar address").inputValue();
  expect(fresh).not.toBe(ledger.employer);
  expect(ledger.funded.has(fresh)).toBe(true);
  await sign(page, "Claim");
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  ledger.throttle = true;
  let releaseFunding!: () => void;
  ledger.fundingPage = new Promise((resolve) => {
    releaseFunding = resolve;
  });
  await openRun(page, ledger, releaseFunding);
  expect(ledger.throttle).toBe(false);
  expect([...new Set(ledger.windows)].sort((a, b) => b - a)).toEqual(
    Array.from({ length: 8 }, (_, i) => 160_961 - 10_000 * i),
  );
  expect(ledger.signers).toEqual([fresh]);
  await expect(page.getByText(fresh)).toHaveAttribute(
    "href",
    "https://stellar.expert/explorer/testnet/account/" + fresh,
  );
  await expect(page.getByText(ledger.employer)).toHaveAttribute(
    "href",
    "https://stellar.expert/explorer/testnet/account/" + ledger.employer,
  );
  await expect(page.getByText("10.0001 XLM", { exact: true })).toBeVisible();
  await expect(page.getByText("Alex")).toHaveCount(0);
  await capture(page, "run");
  const retained = ledger.events;
  ledger.events = [];
  await page.getByText("Refresh run").click();
  await expect(page.getByText(/Some claims are outside/)).toBeVisible();
  await expect(
    page.getByText("View the contract on Stellar Expert"),
  ).toHaveAttribute(
    "href",
    "https://stellar.expert/explorer/testnet/contract/" + contract,
  );
  ledger.events = retained;
  ledger.expired = true;
  const late = await page.context().newPage();
  await late.goto(url.href);
  await expect(late.getByText(/Unlocks at or after expiry/)).toBeVisible();
  await late.close();
  await page.getByText("Refresh run").click();
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await sign(page, "Reclaim for employer");
  await expect(page.getByText("Reclaimed", { exact: true })).toBeVisible();
  await page.goto("/");
  const icon = await page.request.get("/favicon.ico", { maxRedirects: 0 });
  expect(icon.status()).toBe(200);
  expect(icon.headers()["content-type"]).toBe("image/x-icon");
  await expect(page.getByText("View a live run")).toHaveAttribute(
    "href",
    "/run/" + liveRun,
  );
  await capture(page, "home");
});

test("rejected signature, retry and unknown funding result recovered on reload", async ({
  page,
}) => {
  const ledger = new Ledger();
  await start(page, ledger);
  await page.getByText("Prove and fund").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Fund run #" + ledger.id);
  expect(
    await page.evaluate(
      (id) => {
        const entry = JSON.parse(localStorage.getItem("paymage:fund:" + id)!);
        const text = entry.slips[0].data
          .slice(1)
          .replaceAll("-", "+")
          .replaceAll("_", "/");
        return JSON.parse(atob(text)).run;
      },
      contract + ":" + ledger.id,
    ),
  ).toBe(String(ledger.id));
  await dialog.getByText("Reject").click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Signature rejected",
  );
  expect(ledger.transactions.size).toBe(0);
  ledger.lost = true;
  ledger.missingReads = 1;
  await sign(page, "Prove and fund");
  await expect(page.locator("main [role=alert]")).toContainText("unknown");
  await page.reload();
  await expect(page.getByText("Open payslip")).toBeVisible();
  expect(ledger.transactions.size).toBe(1);
  expect(ledger.reads).toBe(2);
  await page.getByText("Open payslip").click();
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await expect(page.getByText("Ready")).toBeVisible();
});

test("failed funding clears the journal and keeps the form ready for retry", async ({
  page,
}) => {
  const ledger = new Ledger();
  ledger.failFunding = true;
  await start(page, ledger);
  await sign(page, "Prove and fund");
  await expect(page.locator("main [role=alert]")).toContainText(
    "Funding transaction failed",
  );
  await expect(page.getByText(/Awaiting funding/)).toHaveCount(0);
  expect(
    await page.evaluate(
      (key) => localStorage.getItem(key) === null,
      "paymage:fund:" + contract + ":" + ledger.id,
    ),
  ).toBe(true);
  await expect(page.getByLabel("Salary")).toHaveValue("10");
  ledger.failFunding = false;
  await sign(page, "Prove and fund");
  await expect(page.getByText("Open payslip")).toBeVisible();
  expect(ledger.transactions.size).toBe(2);
});

test("expired funding needs a confirmed missing run and restores the saved form", async ({
  page,
}) => {
  const ledger = new Ledger();
  ledger.dropFunding = true;
  await start(page, ledger);
  await page.getByLabel(/Earn yield/).check();
  await page.getByLabel("Unlock tranches").fill("2");
  await sign(page, "Prove and fund");
  const remove = page.getByText("Remove expired entry and restore form");
  const alert = page.locator("main [role=alert]");
  await expect(alert).toContainText("unknown");
  await expect(remove).toHaveCount(0);
  expect(ledger.maxTime).toBeGreaterThan(ledger.latestLedgerCloseTime);
  ledger.latestLedgerCloseTime = ledger.maxTime + 1;
  ledger.readUnavailable = true;
  await page.reload();
  await expect(alert).toContainText("unknown");
  await expect(remove).toHaveCount(0);
  ledger.readUnavailable = false;
  await page.getByText("Check run").click();
  await expect(remove).toBeVisible();
  ledger.readUnavailable = true;
  await remove.click();
  await expect(alert).toContainText("unknown");
  await expect(page.getByText(/Awaiting funding/)).toBeVisible();
  ledger.readUnavailable = false;
  await page.getByText("Check run").click();
  await remove.click();
  await expect(page.getByLabel("Salary")).toHaveValue("10");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Alex");
  await expect(page.getByLabel("Pay code")).toHaveValue(/^pm1/);
  await expect(page.getByLabel("Unlock tranches")).toHaveValue("2");
  await expect(page.getByLabel(/Earn yield/)).toBeChecked();
  await expect(page.getByText("Check run")).toHaveCount(0);
  expect(ledger.transactions.size).toBe(0);
});

test("Add myself creates a pay code and RunExists opens the matching run without signing again", async ({
  page,
}) => {
  const ledger = new Ledger();
  ledger.alreadyFunded = true;
  await ledger.intercept(page.context());
  await page.goto("/pay");
  await page.getByText("Use a test wallet").click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await page.getByText("Add myself").click();
  await expect(page.getByLabel("Pay code")).toHaveValue(/^pm1/);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Salary")).toHaveValue("");
  await page.getByLabel("Name", { exact: true }).fill("Sam");
  await page.getByLabel("Salary").fill("1");
  await page.getByText("Prove and fund").click();
  await page.getByText("Open my payslip").click();
  await expect(page.getByText("Ready")).toBeVisible();
  expect(ledger.transactions.size).toBe(0);
});

test("mobile Circle USDC · trustline and swap, CCTP burn, polling, raw fallback and EVM receipt", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ledger = new Ledger();
  await start(page, ledger);
  await page.locator(".wallet button").click();
  await sign(page, "Swap XLM for USDC");
  await expect.poll(() => ledger.swaps).toBe(1);
  await page.locator(".wallet button").click();
  await page.getByLabel("Salary").fill("11");
  await page.getByLabel("Token").selectOption("USDC");
  await expect(page.getByLabel(/Earn yield/)).toHaveCount(0);
  await sign(page, "Prove and fund");
  await page.getByText("Open payslip").click();
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await sign(page, "Use a fresh test address");
  await expect(page.getByText("Copy secret")).toBeVisible();
  const fresh = await page.getByLabel("Stellar address").inputValue();
  expect(ledger.trustlines.has(fresh)).toBe(true);
  expect(fresh).not.toBe(ledger.employer);
  await sign(page, "Claim");
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  expect(ledger.signers).toEqual([fresh]);
  await page.getByLabel("Destination network").selectOption("Base");
  await page.getByLabel("Base Sepolia address").fill("0x" + "ab".repeat(20));
  await sign(page, "Claim");
  await expect(
    page.getByText(/Circle confirmed your transfer.*test ETH/),
  ).toBeVisible();
  const check = page.getByRole("button", { name: "Check again for a wallet" });
  await check.click();
  await expect(page.getByText(/No wallet found/)).toBeVisible();
  await expect(page.getByLabel("Attestation", { exact: true })).toBeHidden();
  await page.getByText("Message and attestation").click();
  await expect(
    page.getByRole("textbox", { name: "Attestation", exact: true }),
  ).toHaveValue("0x1234");
  const addWallet = () => {
    Object.assign(window, {
      ethereum: {
        request: async ({
          method,
          params,
        }: {
          method: string;
          params: Record<string, string>[];
        }) => {
          if (method === "eth_requestAccounts") return ["0x" + "01".repeat(20)];
          if (
            method === "wallet_switchEthereumChain" &&
            params[0].chainId === "0x14a34"
          )
            return null;
          if (
            method === "eth_sendTransaction" &&
            params[0].data.startsWith("0x57ecfd28")
          )
            return "0xfeed";
          throw Error("Unexpected EVM request");
        },
      },
    });
  };
  await page.evaluate(addWallet);
  await check.click();
  await expect(page.getByText("Receive on Base Sepolia")).toBeVisible();
  await page.addInitScript(addWallet);
  await page.reload();
  await page.getByText("Receive on Base Sepolia").click();
  await expect(page.getByText("0xfeed")).toHaveAttribute(
    "href",
    "https://sepolia.basescan.org/tx/0xfeed",
  );
  await openRun(page, ledger);
  await expect(page.getByText("Claim transaction")).toHaveCount(2);
  await expect(
    page.getByText("Base Sepolia · 0x" + "ab".repeat(20)),
  ).toHaveAttribute(
    "href",
    "https://sepolia.basescan.org/address/0x" + "ab".repeat(20),
  );
});
