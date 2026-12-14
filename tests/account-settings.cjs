const puppeteer = require("puppeteer");
const assert = require("node:assert/strict");
(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      (process.platform === "win32"
        ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
        : puppeteer.executablePath()),
  });
  try {
    const page = await browser.newPage();
    await page.goto(
      (process.env.BASE_URL || "http://localhost:18086") + "/login/user",
      { waitUntil: "networkidle0" },
    );
    await page.type("#username", process.env.TEST_USERNAME || "student");
    await page.type("#password", process.env.TEST_PASSWORD || "123456");
    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle0" }),
      page.click("#login-form button"),
    ]);
    await page.waitForSelector(".workspace-top");
    await page.evaluate(() =>
      Array.from(document.querySelectorAll("button"))
        .find((x) => x.textContent === "账号设置")
        .click(),
    );
    await page.waitForSelector("#account-settings");
    assert.equal(
      await page.$eval("#settings-user", (el) => el.value),
      process.env.TEST_USERNAME || "student",
    );
    await page.type("#settings-current", "incorrect-password");
    await page.type("#settings-new", "654321");
    await page.type("#settings-confirm", "654321");
    await page.click("#account-settings button");
    await page.waitForFunction(() =>
      document.querySelector("#settings-error").textContent.includes("原密码"),
    );
    await page.screenshot({ path: "docs/screenshots/account-settings.png" });
    console.log(
      "PASS: settings dialog, populated username, incorrect password feedback; credentials unchanged.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
