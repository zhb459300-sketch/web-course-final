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
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewport({ width: 1440, height: 1000 });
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
    await page.waitForSelector("[data-building]");
    assert.equal((await page.$$("[data-building]")).length, 15);
    await page.screenshot({
      path: "docs/screenshots/building-picker.png",
      fullPage: true,
    });
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    await page.waitForSelector('[data-building="15"]');
    await page.click('[data-building="15"]');
    assert.equal((await page.$$("[data-room]")).length, 24);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.screenshot({
      path: "docs/screenshots/room-picker-mobile.png",
      fullPage: true,
    });
    await page.click('[data-room="300"]');
    assert.equal(
      await page.$eval("#create [name=building]", (e) => e.value),
      "15",
    );
    assert.equal(
      await page.$eval("#create [name=room]", (e) => e.value),
      "300",
    );
    assert.match(
      await page.$eval("#create [name=room]", (e) => e.textContent),
      /楼道/,
    );
    await page.type("#create [name=title]", "三层楼道照明故障");
    await page.type(
      "#create [name=description]",
      "导航流程测试，楼道灯具不亮。",
    );
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/work-orders") &&
        r.request().method() === "POST",
    );
    await page.click("#create button");
    assert.equal((await response).status(), 201);
    await page.waitForFunction(() =>
      document.querySelector("#detail").textContent.includes("3 层楼道"),
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS: default building map, 24 locations, mobile layout, corridor submission and location display.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
