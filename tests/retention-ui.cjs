// Requires a disposable local fixture with a 31-day completion, 8-day rejection,
// a 2-day completion and an old in-progress order, in that order.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const base = new URL(process.env.BASE_URL || "http://127.0.0.1:5173");
assert.equal(base.hostname, "127.0.0.1");
assert.ok(process.env.DEMO_PASSWORD);
(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || puppeteer.executablePath(),
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    async function login() {
      await page.goto(new URL("/login/logistics", base).href);
      await page.type("#username", "admin");
      await page.type("#password", process.env.DEMO_PASSWORD);
      await Promise.all([
        page.waitForNavigation(),
        page.click("#login-form button"),
      ]);
    }
    await login();
    const ids = async (...expected) =>
      page.waitForFunction(
        (expected) =>
          Array.from(document.querySelectorAll(".order"), (e) =>
            Number(e.dataset.id),
          )
            .sort()
            .join(",") === expected,
        {},
        expected.join(","),
      );
    await ids(3, 4);
    await page.select("#scope", "history");
    await ids(1, 2);
    await page.click("#retention");
    await page.waitForSelector("#retention-form");
    assert.ok(
      await page.$eval("dialog", (x) => x.scrollWidth <= x.clientWidth),
    );
    assert.equal(await page.$eval("#completed-days", (x) => x.value), "30");
    assert.equal(await page.$eval("#rejected-days", (x) => x.value), "7");
    await page.evaluate(() => {
      const field = document.querySelector("#completed-days");
      field.value = "1";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.ok(await page.$eval("#save-retention", (x) => x.disabled));
    await page.click("#preview");
    await page.waitForSelector("#save-retention:enabled");
    assert.match(
      await page.$eval("#retention-preview", (x) => x.textContent),
      /归档共 3 单/,
    );
    await page.click("#save-retention");
    await ids(1, 2, 3);
    await Promise.all([page.waitForNavigation(), page.click("#logout")]);
    await page.setViewport({ width: 1440, height: 900 });
    await login();
    await ids(4);
    await page.click("#retention");
    await page.waitForSelector("#retention-form");
    assert.equal(await page.$eval("#completed-days", (x) => x.value), "1");
    assert.deepEqual(errors, []);
    console.log(
      "PASS: desktop and mobile, history, admin preview, save, reload, pending order retained",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
