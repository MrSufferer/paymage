import { test, expect, type Page } from "@playwright/test";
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
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: label, exact: true }).click();
}

test("XLM · employer to employee, privacy, lock, spent note, public claims and reclaim at both widths", async ({
  page,
  browser,
}) => {
  const ledger = new Ledger();
  await start(page, ledger);
  await page.getByLabel("Unlock tranches").fill("2");
  await page.getByLabel(/Earn yield/).check();
  await expect(page.getByText("2 of 32 notes")).toBeVisible();
  await capture(page, "pay");
  await sign(page, "Prove and fund");
  const link = page.getByRole("link", { name: "Open payslip" });
  await expect(link).toBeVisible();
  expect(ledger.run.earn.b()).toBeTruthy();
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
  wrong.once("dialog", (dialog) => dialog.accept());
  await wrong.getByLabel("Backup file").setInputFiles(await backup.path());
  await expect(wrong.getByText("Ready")).toBeVisible();
  await backup.delete();
  await source.close();
  await other.close();
  await link.click();
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await expect(page.getByText(/Locked ·/)).toBeVisible();
  await expect(page.getByText("Ready")).toBeVisible();
  await page.getByText("Use my wallet address").click();
  await capture(page, "me");
  await sign(page, "Claim");
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Run #7" }).click();
  await expect(page.locator(".note code")).toBeVisible();
  await expect(page.getByText("Alex")).toHaveCount(0);
  await capture(page, "run");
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
  await capture(page, "home");
});

test("rejected signature, retry and unknown funding result recovered on reload", async ({
  page,
}) => {
  const ledger = new Ledger();
  await start(page, ledger);
  await page.evaluate(() => {
    window.confirm = () => {
      sessionStorage.setItem(
        "journaled",
        String(
          Object.keys(localStorage).some((k) => k.startsWith("paymage:fund:")),
        ),
      );
      return false;
    };
  });
  await page.getByText("Prove and fund").click();
  await expect(page.locator("main [role=alert]")).toContainText(
    "Signature rejected",
  );
  expect(await page.evaluate(() => sessionStorage.getItem("journaled"))).toBe(
    "true",
  );
  expect(ledger.transactions.size).toBe(0);
  await page.evaluate(() => {
    window.confirm = () => true;
  });
  ledger.lost = true;
  await page.getByText("Prove and fund").click();
  await expect(page.locator("main [role=alert]")).toContainText("unknown");
  await page.reload();
  await expect(page.getByText("Open payslip")).toBeVisible();
  expect(ledger.transactions.size).toBe(1);
  await page.getByText("Open payslip").click();
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await expect(page.getByText("Ready")).toBeVisible();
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
  await page.getByLabel("Token").selectOption("USDC");
  await expect(page.getByLabel(/Earn yield/)).toHaveCount(0);
  await sign(page, "Prove and fund");
  await page.getByText("Open payslip").click();
  await page.getByRole("button", { name: "Use a test wallet" }).click();
  await expect(page.locator(".wallet button")).toHaveCount(1);
  await page.getByLabel("Destination network").selectOption("Base");
  await page.getByLabel("Base Sepolia address").fill("0x" + "ab".repeat(20));
  await sign(page, "Claim");
  await expect(
    page.getByRole("textbox", { name: "Attestation", exact: true }),
  ).toHaveValue("0x1234");
  await page.addInitScript(() => {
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
  });
  await page.reload();
  await page.getByText("Receive on Base Sepolia").click();
  await expect(page.getByText("0xfeed")).toBeVisible();
  await page.getByRole("link", { name: "Run #7" }).click();
  await expect(page.getByText("Domain 6 · 0x" + "ab".repeat(20))).toBeVisible();
});
