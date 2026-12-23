import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const circuit of ["Fund", "Claim"]) {
    const page = await browser.newPage();
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://127.0.0.1:3300") return route.abort();
      if (url.pathname === "/")
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html>",
        });
      const body = await readFile("public" + url.pathname);
      const contentType = url.pathname.endsWith(".js")
        ? "text/javascript"
        : "application/wasm";
      return route.fulfill({ contentType, body });
    });
    await page.goto("http://127.0.0.1:3300");
    const result = await page.evaluate(async (circuit) => {
      const zk = await import("/zk/notes.js");
      await zk.ready();
      const secret = 42n;
      const note = {
        ownerPk: zk.owner(secret),
        amount: 5000000n,
        unlockAt: 0n,
        salt: 7n,
      };
      const { inputs, leaves } = zk.funding([note]);
      const claim = {
        ...zk.tree(leaves),
        secret,
        amount: note.amount,
        unlockAt: 0n,
        salt: note.salt,
        nullifier: zk.spentKey(secret, leaves[0]),
        payoutHash: 123n,
      };
      const times = [];
      let worker;
      for (let i = 0; i < 2; i++) {
        const start = performance.now();
        worker ??= new Worker("/zk/worker.js", { type: "module" });
        await new Promise((resolve, reject) => {
          worker.onerror = (event) => reject(new Error(event.message));
          worker.onmessage = ({ data }) =>
            data.proof?.length === 512
              ? resolve()
              : reject(new Error(data.error));
          worker.postMessage({
            circuit,
            inputs: circuit === "Fund" ? inputs : claim,
          });
          setTimeout(() => reject(new Error("Proof timed out")), 180000);
        });
        times.push(Math.round(performance.now() - start));
      }
      worker.terminate();
      return times;
    }, circuit);
    assert.equal(result.length, 2);
    console.log(circuit, "verified, cold/warm ms", result);
    await page.close();
  }
} finally {
  await browser.close();
}
