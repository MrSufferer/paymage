import { test, expect, type Page } from "@playwright/test";
import {
  Keypair,
  Networks,
  scValToNative,
  Transaction,
  xdr,
} from "@stellar/stellar-sdk";
import { contract, liveRun } from "../lib/config";
import { address, i128, u256, u64 } from "../lib/chain";
import { tokens } from "../lib/wallet";
import savedRun from "../lib/saved-run.json";
import { Ledger } from "./network";
import { mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";

const shots = process.env.SHOTS_DIR;
async function capture(page: Page, name: string) {
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 1080 });
    await page.evaluate(async () => {
      window.scrollTo(0, 0);
      await document.fonts.ready;
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      // A fractional reveal translation can make a 44px link measure 43.99998px.
      const animations = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime),
        );
      await Promise.allSettled(
        animations.map((animation) => animation.finished),
      );
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const undersized = await page
      .locator(
        "a:visible, button:visible, summary:visible, select:visible, input:visible:not([type=checkbox]), .check:visible",
      )
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => {
            const rect = node.getBoundingClientRect();
            return rect.width < 44 || rect.height < 44;
          })
          .map((node) => node.tagName + "." + node.className),
      );
    expect(undersized, name + " at " + width).toEqual([]);
    if (shots && (width === 390 || width === 1440)) {
      await mkdir(shots, { recursive: true });
      // A full-page stitched capture otherwise paints the sticky bar over the form.
      const fitForm =
        width === 390 && (await page.locator(".dock").isVisible());
      if (fitForm) {
        const height = await page.evaluate(
          () => document.documentElement.scrollHeight,
        );
        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
      }
      await page.screenshot({
        path: shots + "/" + name + "-" + width + ".png",
        fullPage: !fitForm,
        animations: "disabled",
        // Keep browser-local test identities out of the screenshot evidence.
        style: `
          code, code a, .wallet button[aria-expanded] span, .balance p, .review-person code,
          .person label:nth-child(2) input, .payslip label input, dialog textarea, #approval-details {
            color: transparent !important; text-shadow: 0 0 8px #536762;
          }`,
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

async function schedule(page: Page) {
  await page.getByRole("button", { name: "Continue to schedule" }).click();
  await expect(page.getByLabel("Unlock tranches")).toBeVisible();
}
async function review(page: Page) {
  await page.getByRole("button", { name: "Review payroll" }).click();
  await expect(
    page.getByRole("button", { name: "Prove and fund" }),
  ).toBeVisible();
}

async function sign(page: Page, label: string, expected: string[] = []) {
  await page.getByRole("button", { name: label, exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  if (expected.length) {
    const summary = await dialog.locator("#approval-details").innerText();
    for (const part of expected) expect(summary.includes(part)).toBe(true);
  }
  await dialog.getByRole("button", { name: "Sign transaction" }).click();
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
  await expect(
    page.getByRole("link", { name: "Claim transaction", exact: true }).first(),
  ).toHaveAttribute("href", /stellar\.expert.*\/tx\/[a-f0-9]{64}$/);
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
        freighterNetwork?: string;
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
          isConnected: true,
          isAllowed: true,
          signerAddress: publicKey,
          signedTransaction,
          networkDetails: {
            network: "",
            networkPassphrase: bridge.freighterNetwork,
          },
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
  const useNetwork = (passphrase: string) =>
    page.evaluate((value) => {
      Object.assign(window, { freighterNetwork: value });
    }, passphrase);
  const alert = page.locator("main [role=alert]");
  await useNetwork(Networks.PUBLIC);
  await page.getByRole("button", { name: "Varial (Freighter)" }).click();
  await expect(alert).toContainText("Switch it to Test Net");
  await expect(page.locator(".wallet button")).toHaveCount(2);
  await useNetwork(Networks.TESTNET);
  await page.getByRole("button", { name: "Varial (Freighter)" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await page.getByText("Add myself").click();
  await page.getByLabel("Name", { exact: true }).fill("Sam");
  await page.getByLabel("Salary").fill("1");
  await schedule(page);
  await review(page);
  await useNetwork(Networks.PUBLIC);
  await page.getByText("Prove and fund").click();
  await expect(alert).toContainText("Switch it to Test Net");
  expect(ledger.transactions.size).toBe(0);
  await useNetwork(Networks.TESTNET);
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
  await capture(page, "people");
  await schedule(page);
  await page.getByLabel("Unlock tranches").fill("2");
  await page.getByLabel(/Earn yield/).check();
  await expect(page.getByText("2 of 32 notes")).toBeVisible();
  await expect(page.getByText(/Wallet pays 10.0001 XLM/)).toBeVisible();
  await expect(page.locator(".schedule .amount-line")).toHaveCount(2);
  await capture(page, "pay");
  await review(page);
  await expect(page.locator(".schedule")).toContainText(
    "after the balance check",
  );
  await expect(page.locator(".schedule")).toContainText("Signing delays");
  await capture(page, "review");
  await expect(
    page.getByText("Wallet pays 10.0001 XLM plus fees"),
  ).toBeVisible();
  ledger.xlm = "10.0000999";
  await page.getByText("Prove and fund").click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Insufficient balance",
  );
  ledger.xlm = "10000.0000000";
  let confirm!: () => void;
  ledger.confirmation = new Promise((resolve) => {
    confirm = resolve;
  });
  await sign(page, "Prove and fund", [
    "10.0001 XLM",
    "Signing delays",
    "Claims require confirmed funding",
  ]);
  await expect(page.getByText("Fixed unlock times")).toBeVisible();
  const fixedTimes = await page
    .locator(".schedule .amount-line span")
    .allTextContents();
  expect(fixedTimes).toHaveLength(2);
  await expect(
    page.getByText("Submitting and waiting for Stellar"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Prove and fund" }),
  ).toBeDisabled();
  await capture(page, "ledger");
  confirm();
  const link = page.getByRole("link", { name: "Open payslip" });
  await expect(link).toBeVisible();
  await page.getByText("Recorded unlocks").click();
  await expect(page.locator(".delivery .amount-line b")).toHaveText([
    "5 XLM",
    "5 XLM",
  ]);
  await expect(page.locator(".delivery .amount-line span")).toHaveText(
    fixedTimes,
  );
  await capture(page, "funded");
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
  await capture(wrong, "restore");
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
  await expect(wrong.getByText("Ready", { exact: true })).toBeVisible();
  await backup.delete();
  await source.close();
  await other.close();
  await link.click();
  // The test wallet reconnects on this full page load.
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await expect(page.getByText(/Locked ·/)).toBeVisible();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.locator(".slip-summary")).toContainText("5 XLM");
  await expect(page.locator(".slip-summary")).toContainText("Next unlock");
  await capture(page, "me");
  await expect(page.getByText("Available now")).toBeVisible();
  await page.getByText("Use a fresh test address").click();
  await expect(page.getByText("Copy secret")).toBeVisible();
  const fresh = await page.getByLabel("Stellar address").inputValue();
  expect(fresh).not.toBe(ledger.employer);
  expect(ledger.funded.has(fresh)).toBe(true);
  await capture(page, "fresh");
  await sign(page, "Claim", [
    "Claim 5 XLM from run #" + ledger.id + " to Stellar Testnet\n" + fresh,
    "Signing address\n" + fresh,
  ]);
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Claim transaction", exact: true }),
  ).toHaveAttribute("href", /stellar\.expert.*\/tx\/[a-f0-9]{64}$/);
  await capture(page, "claimed");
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
  await capture(page, "partial");
  ledger.events = retained;
  ledger.expired = true;
  const late = await page.context().newPage();
  await late.goto(url.href);
  await expect(late.getByText(/Unlocks at or after expiry/)).toBeVisible();
  await late.close();
  await page.getByText("Refresh run").click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await capture(page, "expired");
  await sign(page, "Reclaim for employer", [
    "from run #" +
      ledger.id +
      " to the employer on Stellar Testnet.\n" +
      ledger.employer,
    "Signing address\n" + ledger.employer,
  ]);
  await expect(page.getByText("Reclaimed", { exact: true })).toBeVisible();
  await capture(page, "reclaimed");
  ledger.id = BigInt(liveRun);
  ledger.expired = false;
  ledger.run.reclaimed = xdr.ScVal.scvBool(false);
  await page.goto("/");
  const icon = await page.request.get("/favicon.ico", { maxRedirects: 0 });
  expect(icon.status()).toBe(200);
  expect(icon.headers()["content-type"]).toBe("image/x-icon");
  await expect(page.getByText("View a live run")).toHaveAttribute(
    "href",
    "/run/" + liveRun,
  );
  await expect(page.getByText("5 XLM", { exact: true })).toBeVisible();
  await expect(page.locator(".receipt")).toContainText("10.0001 XLM");
  await expect(page.locator(".receipt")).toContainText("Active");
  await capture(page, "home");
});

test("rejected signature, retry and unknown funding result recovered on reload", async ({
  page,
}) => {
  const ledger = new Ledger();
  await start(page, ledger);
  await schedule(page);
  await review(page);
  await page.getByText("Prove and fund").click();
  await expect(page.getByText("Creating proof in this browser")).toBeVisible();
  await expect(page.getByText("Fixed unlock times")).toBeVisible();
  const firstUnlock = await page
    .locator(".schedule .amount-line span")
    .innerText();
  await capture(page, "proving");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Fund run #" + ledger.id);
  await expect(dialog).toContainText("First unlock fixed at " + firstUnlock);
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
  await capture(page, "sign");
  await dialog.getByText("Reject").click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Signature rejected",
  );
  await expect(page.getByText("Unlock preview")).toBeVisible();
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
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
});

test("failed funding clears the journal and keeps the form ready for retry", async ({
  page,
}) => {
  const ledger = new Ledger();
  ledger.failFunding = true;
  await start(page, ledger);
  await schedule(page);
  await review(page);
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
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Salary")).toHaveValue("10");
  await schedule(page);
  await review(page);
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
  await schedule(page);
  await page.getByLabel(/Earn yield/).check();
  await page.getByLabel("Unlock tranches").fill("2");
  await review(page);
  await sign(page, "Prove and fund");
  const remove = page.getByText("Remove expired entry and restore form");
  const alert = page.locator("main [role=alert]");
  await expect(alert).toContainText("unknown");
  await expect(remove).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Prove and fund" }),
  ).toBeDisabled();
  await capture(page, "pending");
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
  await schedule(page);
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
  await schedule(page);
  await review(page);
  await page.getByText("Prove and fund").click();
  await page.getByText("Open my payslip").click();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  expect(ledger.transactions.size).toBe(0);
});

test("mobile Circle USDC · trustline and swap, CCTP burn, polling, raw fallback and EVM receipt", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ledger = new Ledger();
  await start(page, ledger);
  await page.locator(".wallet button").click();
  await capture(page, "wallet");
  await page.setViewportSize({ width: 390, height: 844 });
  await sign(page, "Swap XLM for USDC");
  await expect.poll(() => ledger.swaps).toBe(1);
  await page.locator(".wallet button").click();
  await page.getByLabel("Salary").fill("11");
  await page.getByLabel("Token").selectOption("USDC");
  await schedule(page);
  await expect(page.getByLabel(/Earn yield/)).toHaveCount(0);
  await review(page);
  await sign(page, "Prove and fund");
  await page.getByText("Open payslip").click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await sign(page, "Use a fresh test address");
  await expect(page.getByText("Copy secret")).toBeVisible();
  const fresh = await page.getByLabel("Stellar address").inputValue();
  expect(ledger.trustlines.has(fresh)).toBe(true);
  expect(fresh).not.toBe(ledger.employer);
  ledger.historyUnavailable = true;
  await sign(page, "Claim");
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  expect(ledger.signers).toEqual([fresh]);
  await expect(page.locator("main [role=alert]")).toContainText(
    "Could not load recent USDC claim events",
  );
  await expect(
    page.getByRole("button", { name: "Claim", exact: true }),
  ).toBeEnabled();
  await capture(page, "events-error");
  await page.setViewportSize({ width: 390, height: 844 });
  ledger.historyUnavailable = false;
  const previousReads = ledger.reads;
  await page.getByRole("button", { name: "Retry event lookup" }).click();
  await expect.poll(() => ledger.windows.length).toBeGreaterThan(0);
  await expect(page.locator("main [role=alert]")).toHaveCount(0);
  expect(ledger.signers).toEqual([fresh]);
  expect(ledger.reads).toBe(previousReads);
  await page.getByLabel("Destination network").selectOption("Base");
  await page.getByLabel("Base Sepolia address").fill("0x" + "ab".repeat(20));
  await capture(page, "base");
  await page.setViewportSize({ width: 390, height: 844 });
  await sign(page, "Claim", [
    "USDC from run #" +
      ledger.id +
      " to Base Sepolia via CCTP\n0x" +
      "ab".repeat(20),
    "Signing address\n" + ledger.employer,
  ]);
  await expect(
    page.getByText(/Circle confirmed your transfer.*test ETH/),
  ).toBeVisible();
  await expect(page.getByText("All notes claimed on Stellar")).toBeVisible();
  await expect(
    page.getByText(/Save this Stellar burn hash separately/),
  ).toBeVisible();
  await capture(page, "circle");
  await page.setViewportSize({ width: 390, height: 844 });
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
  // Local burn evidence must remain usable even when event history is offline.
  ledger.historyUnavailable = true;
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Retry event lookup" }),
  ).toBeVisible();
  await page.getByText("Receive on Base Sepolia").click();
  await expect(page.getByText("0xfeed")).toHaveAttribute(
    "href",
    "https://sepolia.basescan.org/tx/0xfeed",
  );
  ledger.historyUnavailable = false;
  await page.getByRole("button", { name: "Retry event lookup" }).click();
  await capture(page, "submitted");

  // A new device has only the backup and the employer's link.
  await page.getByText("Pay code and browser backup").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Back up", exact: true }).click();
  const backup = await download;
  const device = await browser.newContext({ serviceWorkers: "block" });
  await ledger.intercept(device);
  const restored = await device.newPage();
  const retained = ledger.events;
  ledger.events = [];
  await restored.goto(page.url());
  await expect(restored.locator("main [role=alert]")).toContainText(
    "someone else",
  );
  await restored.getByLabel("Backup file").setInputFiles(await backup.path());
  await restored.getByRole("button", { name: "Replace pay code" }).click();
  const spent = restored.getByText("Spent", { exact: true });
  await expect(spent).toHaveCount(2);
  await expect(
    restored.getByText(/Receipt on Base is unverified/),
  ).toBeVisible();
  for (const note of await spent.all()) {
    await expect(note).toHaveAccessibleDescription(
      /Receipt on Base is unverified.*saved Stellar burn hash/,
    );
  }
  await expect(
    restored.getByText(/does not confirm receipt on Base Sepolia/),
  ).toBeVisible();
  await expect(restored.locator(".burn")).toHaveCount(0);
  await expect(
    restored.getByRole("button", { name: "Claim", exact: true }),
  ).toHaveCount(0);
  await capture(restored, "burn-missing");
  ledger.events = retained;
  ledger.historyUnavailable = true;
  await restored.getByRole("button", { name: "Refresh notes" }).click();
  await expect(
    restored.getByRole("button", { name: "Retry event lookup" }),
  ).toBeVisible();
  ledger.historyUnavailable = false;
  await restored.getByRole("button", { name: "Retry event lookup" }).click();
  await expect(restored.getByText("USDC burn on Stellar")).toBeVisible();
  await expect(
    restored.getByRole("link", { name: "Claim transaction" }),
  ).toHaveCount(1);
  await expect(restored.getByText(/Receipt on Base is unverified/)).toHaveCount(
    0,
  );
  expect(ledger.signers).toEqual([fresh, ledger.employer]);
  await backup.delete();
  await device.close();
  await page.setViewportSize({ width: 390, height: 844 });
  await openRun(page, ledger);
  await expect(
    page.getByRole("link", { name: "Claim transaction", exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByText("Base Sepolia · 0x" + "ab".repeat(20)),
  ).toHaveAttribute(
    "href",
    "https://sepolia.basescan.org/address/0x" + "ab".repeat(20),
  );
});

test("first-use guide supports keyboard, skipping, returning and both roles", async ({
  page,
}) => {
  const ledger = new Ledger();
  ledger.id = BigInt(liveRun);
  await ledger.intercept(page.context());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const tour = page.getByRole("region", { name: "Payroll walkthrough" });
  await expect(tour).toContainText("Employer");
  await expect(page.getByText(/Run totals unavailable/)).toBeVisible();
  await expect(page.locator(".receipt")).toHaveCSS("animation-name", "none");
  await expect(page.getByText("View a live run")).toHaveAttribute(
    "href",
    "/run/" + liveRun,
  );
  await capture(page, "first-use");
  await tour.getByText("Skip").press("Enter");
  const reopen = page.getByRole("button", { name: "Start walkthrough" });
  await expect(reopen).toBeFocused();
  await page.reload();
  await expect(reopen).toBeVisible();
  await expect(page.getByText(/Run totals unavailable/)).toBeVisible();
  await capture(page, "home-unavailable");
  await reopen.press("Enter");
  await expect(tour.getByRole("heading")).toBeFocused();
  await tour.getByText("Next").press("Enter");
  await expect(tour).toContainText("Fund one total");
  await tour.getByText("Next").press("Enter");
  await expect(tour).toContainText("Employee");
  await tour.getByText("Next").press("Enter");
  await expect(tour).toContainText("Claim a note");
  await tour.getByText("Previous").press("Enter");
  await expect(tour).toContainText("Set up access");
  await tour.getByText("Next").press("Enter");
  await tour.getByText("Finish").press("Enter");
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(
    page.getByRole("heading", { name: "Payroll guide" }),
  ).toBeVisible();
  const instructions = page.locator(".instructions section").last();
  await expect(instructions).toContainText(
    /Base Sepolia via CCTP.*Claim.*attestation.*Receive on Base Sepolia/s,
  );
  await expect(page.locator(".help")).toContainText("plaintext");
  await expect(page.locator(".help")).toContainText("fractional pool shares");
  await capture(page, "guide");
  await reopen.click();
  await expect(tour).toContainText("Employer");
  await page.locator("main").getByRole("link", { name: "Get paid" }).click();
  await expect(page.getByText("Copy pay code", { exact: true })).toBeVisible();
  await capture(page, "empty");
  await page.goto("/run/" + liveRun);
  await expect(page.locator("main [role=alert]")).toContainText(
    "Run not found",
  );
  await capture(page, "missing");
  ledger.readUnavailable = true;
  await page.getByText("Refresh run").click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Could not read",
  );
});

test("income proof: warn, create, verify elsewhere, reject tampering and retry", async ({
  page,
  browser,
}) => {
  const ledger = new Ledger();
  await start(page, ledger);
  await schedule(page);
  await page.getByLabel("Unlock tranches").fill("2");
  await review(page);
  await sign(page, "Prove and fund");
  await page.getByRole("link", { name: "Open payslip" }).click();
  await page.getByText("Income proof", { exact: true }).click();
  await expect(page.getByText("Before you create a link")).toBeVisible();
  await expect(page.getByText(/find its claim transaction/)).toBeVisible();
  const audience = "Chủ nhà Nguyễn Thị Ánh";
  await page.getByLabel("Prepared for").fill(audience);
  await capture(page, "income-form");
  await page.getByRole("button", { name: "Create proof link" }).click();
  const open = page.getByRole("link", { name: "Open proof" });
  await expect(open).toBeVisible();
  await capture(page, "income-link");
  const url = new URL((await open.getAttribute("href"))!);
  expect(url.pathname + url.search).toBe("/verify");

  const data = JSON.parse(
    Buffer.from(url.hash.slice(1), "base64url").toString(),
  );
  const saved = await page.evaluate(() =>
    localStorage.getItem("paymage:employee"),
  );
  expect(JSON.stringify(data)).not.toContain(saved);
  expect(JSON.stringify(data)).not.toMatch(/secret|salt|leaves|path|pm1/);
  expect(data.notes).toHaveLength(2);
  // Recompute the bound hash here, independently of the app.
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        "paymage:income:v1",
        data.contract,
        data.run,
        audience,
        data.expiry,
        data.nonce,
      ]),
    )
    .digest("hex");
  const payoutHash =
    BigInt("0x" + digest) %
    21888242871839275222246405745257275088548364400416034343698204186575808495617n;
  const root = scValToNative(ledger.run.notes_root);
  for (const note of data.notes)
    ledger.proofs.set(note.proof, [
      root,
      BigInt(note.nullifier),
      BigInt(note.amount),
      BigInt(note.unlockAt),
      payoutHash,
    ]);

  const context = await browser.newContext({ serviceWorkers: "block" });
  await ledger.intercept(context);
  const viewer = await context.newPage();
  await viewer.goto(url.href);
  await expect(viewer.getByText("Verified", { exact: true })).toBeVisible();
  expect(ledger.verified).toBe(2);
  await expect(viewer.locator(".slip-summary")).toContainText("10 XLM");
  await expect(viewer.locator(".slip-summary")).toContainText(audience);
  await expect(viewer.getByText(ledger.employer)).toBeVisible();
  await expect(viewer.getByText("Claimable", { exact: true })).toBeVisible();
  await expect(viewer.getByText("Locked", { exact: true })).toBeVisible();
  await expect(viewer.getByText(/Anyone can fund a payroll run/)).toBeVisible();
  // The reader needs no wallet, so the page must not offer one.
  await expect(viewer.locator(".wallet button")).toHaveCount(0);
  await capture(viewer, "verify");

  ledger.spent.add(BigInt(data.notes[0].nullifier));
  await viewer.reload();
  await expect(viewer.getByText("Claimed", { exact: true })).toBeVisible();
  ledger.expired = true;
  await viewer.reload();
  await expect(viewer.getByText("Unclaimed, run expired")).toBeVisible();
  ledger.expired = false;

  const alert = viewer.locator("main [role=alert]");
  const altered = structuredClone(data);
  altered.notes[1].amount = "900000000";
  for (const changed of [altered, { ...data, audience: "Another bank" }]) {
    const hash = Buffer.from(JSON.stringify(changed)).toString("base64url");
    await viewer.goto("/verify#" + hash);
    await expect(alert).toContainText("Invalid proof");
    await expect(viewer.getByText("Verified", { exact: true })).toHaveCount(0);
  }
  await capture(viewer, "verify-invalid");

  ledger.verifierUnavailable = true;
  await viewer.goto(url.href);
  await expect(alert).toContainText("Could not check");
  await expect(alert).not.toContainText("Invalid proof");
  await capture(viewer, "verify-unreachable");
  ledger.verifierUnavailable = false;
  await viewer.getByRole("button", { name: "Retry" }).click();
  await expect(viewer.getByText("Verified", { exact: true })).toBeVisible();
  await context.close();
});

test("mobile stepper previews CSV errors, individual split notes and strict expiry", async ({
  page,
}) => {
  const ledger = new Ledger();
  await ledger.intercept(page.context());
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/me");
  const code = await page.locator(".paycode").innerText();
  await page.getByRole("link", { name: "Pay a team" }).click();
  const next = page.getByRole("button", { name: "Continue to schedule" });
  expect(
    await next.evaluate((button) => button.getBoundingClientRect().bottom),
  ).toBeLessThanOrEqual(800);
  await page.getByRole("button", { name: "Paste team" }).click();
  const dialog = page.getByRole("dialog");
  const csv = dialog.getByRole("textbox");
  const valid =
    'Name,Pay code,Salary\n"Lee, Sam",' + code + ",12\nJo," + code + ",10";
  await csv.fill(valid + "\nMax,broken,1");
  await dialog.getByText("Preview rows").click();
  await expect(dialog.getByRole("alert")).toContainText("Row 4");
  await expect(dialog.getByText(/Row 2/)).toContainText("Lee, Sam");
  await expect(dialog.getByText("Add to payroll")).toHaveCount(0);
  await capture(page, "import");
  await page.setViewportSize({ width: 360, height: 800 });
  await csv.fill(valid);
  await dialog.getByText("Preview rows").click();
  await dialog.getByText("Add to payroll").click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveCount(2);
  await expect(page.getByLabel("Salary").last()).toHaveValue("10");
  await next.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Payment schedule" }),
  ).toBeFocused();
  await page.getByLabel("Unlock tranches").fill("2");
  await page.getByLabel("Unit").selectOption("Days");
  await page.getByLabel("Interval").fill("31");
  await page.getByRole("button", { name: "Review payroll" }).click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "before expiry",
  );
  await page.getByLabel("Interval").fill("1");
  await expect(page.locator("main [role=alert]")).toHaveCount(0);
  await page.getByText(/Lee, Sam · 12/).click();
  await expect(
    page.locator(".schedule details").first().locator(".amount-line b"),
  ).toHaveText(["5 XLM", "1 XLM", "5 XLM", "1 XLM"]);
  await expect(page.getByText("6 of 32 notes")).toBeVisible();
  await capture(page, "team");
  await page.setViewportSize({ width: 360, height: 800 });
  await review(page);
  await expect(page.getByText("Wallet pays 22 XLM plus fees")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Interval")).toHaveValue("1");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Name", { exact: true }).first()).toHaveValue(
    "Lee, Sam",
  );
  expect(ledger.transactions.size).toBe(0);
});

test("without the extension Varial reports it is missing and the test wallet stays usable", async ({
  page,
}) => {
  const ledger = new Ledger();
  await ledger.intercept(page.context());
  await page.goto("/pay");
  await page.getByRole("button", { name: "Varial (Freighter)" }).click();
  await expect(page.locator("main [role=alert]")).toHaveText(
    "Varial (formerly Freighter) is not installed. Install it or use a test wallet.",
    { timeout: 10000 },
  );
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
});

test("the test wallet reconnects after a reload until disconnected, without asking the extension", async ({
  page,
}) => {
  const ledger = new Ledger();
  await ledger.intercept(page.context());
  await page.addInitScript(() => {
    window.addEventListener("message", ({ data }) => {
      if (data?.source === "FREIGHTER_EXTERNAL_MSG_REQUEST")
        sessionStorage.setItem("asked-extension", "1");
    });
  });
  await page.goto("/pay");
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  const menu = page.locator(".wallet button");
  await expect(menu).toHaveCount(1);
  const address = await menu.innerText();
  await page.reload();
  // Both connect buttons show briefly until the wallet reconnects.
  await expect(menu).toHaveCount(1);
  await expect(menu).toHaveText(address);
  await menu.click();
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Use a test wallet" }),
  ).toBeEnabled();
  await expect(menu).toHaveCount(2);
  expect(
    await page.evaluate(() => [
      localStorage.getItem("paymage:test-connected"),
      sessionStorage.getItem("asked-extension"),
    ]),
  ).toEqual([null, null]);
});

test("an employee with no wallet claims through the relayer, one note and then all", async ({
  page,
  browser,
}) => {
  const ledger = new Ledger();
  ledger.relay = [];
  const context = await browser.newContext({ serviceWorkers: "block" });
  await ledger.intercept(context);
  const employee = await context.newPage();
  await employee.goto("/me");
  const code = await employee.locator(".paycode").innerText();

  await ledger.intercept(page.context());
  await page.goto("/pay");
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await page.getByLabel("Name", { exact: true }).fill("Alex");
  await page.getByLabel("Pay code", { exact: true }).fill(code);
  // 10 + 5 + 1 + 1 + 1: five notes.
  await page.getByLabel("Salary").fill("18");
  await schedule(page);
  await review(page);
  await sign(page, "Prove and fund");
  const link = page.getByRole("link", { name: "Open payslip" });
  await employee.goto((await link.getAttribute("href"))!);

  await expect(employee.getByText(/Claim without a wallet\./)).toBeVisible();
  await expect(
    employee.getByRole("button", { name: "Use a fresh test address" }),
  ).toHaveCount(0);
  await expect(employee.getByText(/observers link them/)).toBeVisible();
  const destination = Keypair.random().publicKey();
  ledger.funded.add(destination);
  const input = employee.getByLabel("Stellar address");
  await input.fill(destination);
  const claim = employee.getByRole("button", { name: "Claim", exact: true });
  const all = employee.getByRole("button", { name: /Claim all ready/ });
  const alert = employee.locator("main [role=alert]");
  const claimed = employee.getByText("Claimed", { exact: true });
  await expect(claim).toHaveCount(5);
  // Someone with no wallet gets an address here; its key is saved first.
  await employee.getByRole("button", { name: "Use a new address" }).click();
  const created = await input.inputValue();
  const secret = await employee.evaluate(
    (address) =>
      localStorage.getItem(
        Object.keys(localStorage).find((key) => key.endsWith(":" + address))!,
      )!,
    created,
  );
  expect(Keypair.fromSecret(secret).publicKey()).toBe(created);
  await expect(
    employee.getByRole("button", { name: "Copy secret" }),
  ).toBeVisible();
  ledger.missing.add(created);
  await capture(employee, "relay");

  // The relayer fails before sending: fall back to the wallet route.
  ledger.relay.push("unavailable");
  await claim.first().click();
  await expect(alert).toContainText("isn't available right now");
  await expect(
    employee.getByRole("button", { name: "Use a fresh test address" }),
  ).toBeVisible();
  await employee
    .getByRole("button", { name: "Claim without a wallet" })
    .click();
  await input.fill(created);
  await claim.first().click();
  await expect(claimed).toHaveCount(1);
  await expect(claim).toHaveCount(4);

  // The second of the batch is paid but the answer is lost: stop and check.
  ledger.relay.push(undefined, "lost");
  await input.fill(destination);
  await all.click();
  await expect(alert).toContainText("1 of 4 notes claimed.");
  await expect(alert).toContainText("couldn't confirm");
  for (const button of await claim.all()) await expect(button).toBeDisabled();
  expect(ledger.relayed).toHaveLength(3);
  await employee.getByRole("button", { name: "Refresh notes" }).click();
  await expect(claimed).toHaveCount(3);

  await employee
    .getByRole("button", { name: "Claim without a wallet" })
    .click();
  await input.fill(destination);
  await all.click();
  await expect(claimed).toHaveCount(5);
  await expect(employee.getByText("All notes claimed")).toBeVisible();
  expect(ledger.relayed.map((c) => c.destination)).toEqual([
    created,
    ...Array(4).fill(destination),
  ]);
  expect(ledger.signers).toEqual([]);
  expect(
    await employee.evaluate(() => localStorage.getItem("paymage:test-wallet")),
  ).toBeNull();
  await context.close();
});

test("without a relayer key the claim falls back to a wallet", async ({
  page,
}) => {
  // The server under test itself, not a mock: it must hold no key.
  const status = await page.request.get("/api/relay");
  expect(await status.json()).toEqual({ available: false });
  const post = await page.request.post("/api/relay", { data: {} });
  expect(post.status()).toBe(503);
  expect(post.headers()["content-security-policy"]).toContain(
    "default-src 'self'",
  );

  const ledger = new Ledger();
  await start(page, ledger);
  await schedule(page);
  await review(page);
  await sign(page, "Prove and fund");
  await page.getByText("Open payslip").click();
  await expect(
    page.getByRole("button", { name: "Use a fresh test address" }),
  ).toBeEnabled();
  await expect(page.getByText(/without a wallet/)).toHaveCount(0);
});

test("Claim all ready signs each note with the chosen wallet", async ({
  page,
}) => {
  const ledger = new Ledger();
  await start(page, ledger);
  // 10 + 5 + 1: three notes.
  await page.getByLabel("Salary").fill("16");
  await schedule(page);
  await review(page);
  await sign(page, "Prove and fund");
  await page.getByText("Open payslip").click();
  await page.getByRole("button", { name: "Use a fresh test address" }).click();
  const input = page.getByLabel("Stellar address");
  await expect(input).toHaveValue(/^G/);
  const fresh = await input.inputValue();
  await page.getByRole("button", { name: "Claim all ready (3)" }).click();
  for (let signed = 1; signed <= 3; signed++) {
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(fresh);
    await dialog.getByRole("button", { name: "Sign transaction" }).click();
    await expect.poll(() => ledger.signers.length).toBe(signed);
  }
  await expect(page.getByText("Claimed", { exact: true })).toHaveCount(3);
  expect(ledger.signers).toEqual(Array(3).fill(fresh));
  await expect(page.getByText("All notes claimed")).toBeVisible();
});

test("the featured run keeps its claim list after RPC drops the events", async ({
  page,
}) => {
  const ledger = new Ledger();
  ledger.id = BigInt(liveRun);
  const claimed = savedRun.claims.reduce((n, c) => n + BigInt(c.amount), 0n);
  ledger.run = {
    employer: address(Keypair.random().publicKey()),
    token: address(tokens.XLM),
    notes_root: u256(1n),
    total: i128(3_940_000_000n),
    claimed: i128(claimed),
    expires_at: u64(BigInt(Math.floor(Date.now() / 1000) + 86400)),
    earn: xdr.ScVal.scvBool(false),
    shares: i128(0n),
    reclaimed: xdr.ScVal.scvBool(false),
  };
  await ledger.intercept(page.context());
  await page.goto("/run/" + liveRun);
  const saved = page.getByRole("link", {
    name: "Saved record, check it on Stellar Expert",
    exact: true,
  });
  await expect(saved).toHaveCount(savedRun.claims.length);
  for (const [i, claim] of savedRun.claims.entries())
    await expect(saved.nth(i)).toHaveAttribute(
      "href",
      "https://stellar.expert/explorer/testnet/tx/" + claim.hash,
    );
  await expect(
    page.getByRole("link", { name: /^Funding transaction · saved record/ }),
  ).toHaveAttribute(
    "href",
    "https://stellar.expert/explorer/testnet/tx/" + savedRun.fundingHash,
  );
  await expect(page.getByText(/Some claims are outside/)).toHaveCount(0);
  await capture(page, "saved-record");
});

test("a backup restored while the pay code is loading still asks before replacing it", async ({
  page,
  browser,
}) => {
  const ledger = new Ledger();
  await ledger.intercept(page.context());
  const other = await browser.newContext({ serviceWorkers: "block" });
  await ledger.intercept(other);
  const source = await other.newPage();
  await source.goto("/me");
  await expect(source.locator(".paycode")).toBeVisible();
  const download = source.waitForEvent("download");
  await source.getByText("Back up", { exact: true }).click();
  const backup = await download;

  await page.goto("/me");
  const code = await page.locator(".paycode").innerText();
  let release!: () => void;
  const loaded = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/zk/poseidon_wasm_bg.wasm", async (route) => {
    await loaded;
    await route.fallback();
  });
  await page.reload();
  await page.getByLabel("Backup file").setInputFiles(await backup.path());
  await expect(page.locator(".paycode")).toHaveCount(0);
  release();
  await page.getByRole("dialog").getByText("Reject").click();
  await expect(page.locator(".paycode")).toHaveText(code);
  await page.reload();
  await expect(page.locator(".paycode")).toHaveText(code);
  await backup.delete();
  await other.close();
});

test("a failed download of the hash module can be retried without a reload", async ({
  page,
}) => {
  const ledger = new Ledger();
  await ledger.intercept(page.context());
  await page.goto("/pay");
  await page.route("**/zk/poseidon_wasm_bg.wasm", (route) => route.abort(), {
    times: 1,
  });
  await page.getByText("Add myself").click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Could not create your pay code",
  );
  await page.getByText("Add myself").click();
  await expect(page.getByLabel("Pay code", { exact: true })).toHaveValue(
    /^pm1/,
  );
  await expect(page.locator("main [role=alert]")).toHaveCount(0);
});

async function openUsdcPayslip(page: Page, ledger: Ledger) {
  await start(page, ledger);
  await page.locator(".wallet button").click();
  const wallet = await page.locator(".balance code").innerText();
  await page.locator(".wallet button").click();
  ledger.trustlines.add(wallet);
  await page.getByLabel("Salary").fill("1");
  await page.getByLabel("Token").selectOption("USDC");
  await schedule(page);
  await review(page);
  await sign(page, "Prove and fund");
  await page.getByText("Open payslip").click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await page.getByLabel("Destination network").selectOption("Base");
  await page.getByLabel("Base Sepolia address").fill("0x" + "ab".repeat(20));
  return wallet;
}

test("a signed burn keeps its hash when the answer is lost", async ({
  page,
}) => {
  const ledger = new Ledger();
  await openUsdcPayslip(page, ledger);
  ledger.lost = true;
  await sign(page, "Claim");
  await expect(page.locator("main [role=alert]")).toContainText(
    "Refresh notes before trying again",
  );
  const [burn] = [...ledger.transactions.keys()].slice(-1);
  // Without event history, only the hash saved here can lead to the receipt.
  ledger.historyUnavailable = true;
  await page.getByRole("button", { name: "Refresh notes" }).click();
  await expect(page.locator(".burn")).toContainText(burn);
});

test("a failed burn leaves no hash behind for a later Stellar claim", async ({
  page,
}) => {
  const ledger = new Ledger();
  const wallet = await openUsdcPayslip(page, ledger);
  ledger.failClaim = true;
  await sign(page, "Claim");
  await expect(page.locator("main [role=alert]")).toContainText("failed");
  const burns = () =>
    page.evaluate(
      () =>
        Object.keys(localStorage).filter((key) => key.startsWith("burn:"))
          .length,
    );
  expect(await burns()).toBe(0);
  ledger.failClaim = false;
  await page.getByRole("button", { name: "Refresh notes" }).click();
  await page.getByLabel("Destination network").selectOption("Stellar");
  await page.getByLabel("Stellar address").fill(wallet);
  await sign(page, "Claim");
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Claim transaction" }),
  ).toBeVisible();
  await expect(page.locator(".burn")).toHaveCount(0);
});

test("wallet signing options wait for the relayer check", async ({ page }) => {
  const ledger = new Ledger();
  ledger.relay = [];
  await start(page, ledger);
  await schedule(page);
  await review(page);
  await sign(page, "Prove and fund");
  let release!: () => void;
  const checked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/relay", async (route) => {
    await checked;
    await route.fallback();
  });
  await page.getByText("Open payslip").click();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  const fresh = page.getByRole("button", { name: "Use a fresh test address" });
  await expect(fresh).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Claim", exact: true }),
  ).toBeDisabled();
  release();
  await expect(page.getByText(/Claim without a wallet\./)).toBeVisible();
  await expect(fresh).toHaveCount(0);
  await page
    .getByRole("button", { name: "Sign with a wallet instead" })
    .click();
  await expect(fresh).toBeVisible();
});

test("a failed retry keeps the hash of an earlier burn with a lost answer", async ({
  page,
}) => {
  const ledger = new Ledger();
  await openUsdcPayslip(page, ledger);
  ledger.failClaim = true;
  ledger.lost = true;
  const alert = page.locator("main [role=alert]");
  await sign(page, "Claim");
  await expect(alert).toContainText("Refresh notes before trying again");
  const [first] = [...ledger.transactions.keys()].slice(-1);
  ledger.lost = false;
  await page.getByRole("button", { name: "Refresh notes" }).click();
  await expect(alert).toHaveCount(0);
  await sign(page, "Claim");
  await expect(alert).toContainText("failed");
  expect(ledger.signers).toHaveLength(2);
  expect(
    await page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([key]) => key.startsWith("burn:"))
        .map(([, hash]) => hash),
    ),
  ).toEqual([first]);
});
