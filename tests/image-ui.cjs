// Use only with the local, disposable MySQL lab in image_lab.py.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const puppeteer = require("puppeteer");
const {
  BASE_URL: base,
  DEMO_PASSWORD: password,
  IMAGE_FIXTURE: photo,
  IMAGE_OUTPUT: output,
} = process.env;
assert.equal(new URL(base).hostname, "127.0.0.1");
const images = [],
  checks = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const progress = process.env.CHECK_UPLOAD_PROGRESS === "1";

async function scenario(browser, width) {
  const contexts = [];
  async function login(account, role) {
    const ctx = await browser.createBrowserContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    await page.setViewport({
      width,
      height: 900,
      isMobile: width < 600,
      hasTouch: width < 600,
    });
    await page.goto(base + "/login/" + role);
    await page.type("#username", account);
    await page.type("#password", password);
    await Promise.all([
      page.waitForNavigation(),
      page.click("#login-form button"),
    ]);
    await page.waitForSelector("#scope");
    return page;
  }
  async function loaded(p, n) {
    await p.waitForFunction(
      (count) => {
        const imgs = Array.from(
          document.querySelectorAll("#detail .photos img"),
        );
        return (
          imgs.length === count &&
          imgs.every(
            (im) =>
              im.complete &&
              im.naturalWidth === 640 &&
              im.naturalHeight === 480,
          )
        );
      },
      {},
      n,
    );
  }
  const account = width < 600 ? "images13" : "images14";
  const student = await login(account, "user");
  let disconnect = true,
    creates = 0;
  await student.setRequestInterception(true);
  student.on("request", async (req) => {
    if (req.method() === "POST" && req.url().endsWith("/work-orders"))
      creates++;
    if (disconnect && req.url().endsWith("/attachments")) {
      disconnect = false;
      if (progress) await sleep(650);
      return req.abort("internetdisconnected");
    }
    return req.continue();
  });
  await student.waitForSelector('[data-building="1"]');
  await student.click('[data-building="1"]');
  await student.click('[data-room="101"]');
  await student.type("#create [name=title]", "Photo flow " + width);
  await student.type("#create [name=description]", "Local image test");
  await (await student.$("#create [name=photo]")).uploadFile(photo);
  const created = student.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/work-orders"),
  );
  const twice = (p) =>
    p.evaluate(() => {
      const b = document.querySelector(
        "dialog[open] #create button, #photo-form button",
      );
      b.click();
      b.click();
    });
  await twice(student);
  if (progress)
    await student.waitForSelector("#create .upload-status progress", {
      visible: true,
    });
  const id = (await (await created).json()).id;
  await student.waitForSelector("#photo-form");
  assert.match(
    await student.$eval("#toast", (e) => e.textContent),
    /工单已创建，图片上传失败/,
  );
  assert.equal(creates, 1);
  const row = '[data-id="' + id + '"]';
  const counts = [];
  async function upload(p, n, selector) {
    const url = "/work-orders/" + id + "/attachments";
    let count = 0;
    await p.setRequestInterception(true);
    const intercept = async (req) => {
      if (req.url().endsWith(url)) {
        count++;
        await sleep(650);
      }
      return req.continue();
    };
    p.removeAllListeners("request");
    p.on("request", intercept);
    await (await p.$("#photo-form input")).uploadFile(photo);
    const response = p.waitForResponse((r) => r.url().endsWith(url));
    await twice(p);
    if (progress) {
      await p.waitForSelector("#photo-form .upload-status progress", {
        visible: true,
      });
      if (selector)
        assert.ok(
          await p.$("#complete button:disabled, #confirm button:disabled"),
        );
    }
    if (selector) await p.type(selector, "keep this draft");
    const res = await response;
    assert.equal(res.status(), 201);
    images.push({ order: id, key: (await res.json()).id });
    await loaded(p, n);
    if (progress) {
      assert.equal(await p.$(".upload-status"), null);
      assert.equal(
        await p.$("#complete button:disabled, #confirm button:disabled"),
        null,
      );
    }
    assert.equal(count, 1);
    counts.push(count);
    if (selector)
      return p.$eval(selector, (e) => e.value === "keep this draft");
  }
  await upload(student, 1);
  const manager = await login("logistics", "logistics");
  await manager.waitForSelector(row);
  await manager.click(row);
  await loaded(manager, 1);
  await manager.click("#review [value=yes]");
  await manager.waitForSelector("#review", { hidden: true });
  const worker = await login("electrician", "logistics");
  await worker.waitForSelector(row);
  await worker.click(row);
  await loaded(worker, 1);
  await worker.click("#accept");
  await worker.waitForSelector("#complete");
  const repairDraft = await upload(worker, 2, "#complete textarea");
  if (!repairDraft) await worker.type("#complete textarea", "reentered");
  await worker.click("#complete button");
  await worker.waitForSelector("#complete", { hidden: true });
  await student.click(row);
  await student.waitForSelector("#confirm");
  await loaded(student, 2);
  const confirmDraft = await upload(student, 3, "#confirm textarea");
  if (!confirmDraft) await student.type("#confirm textarea", "reentered");
  await student.click("#confirm [value=yes]");
  await student.waitForSelector("#evaluate");
  await loaded(student, 3);
  checks.push({
    width,
    creates,
    counts,
    repairDraft,
    confirmDraft,
    offlineRetry: true,
    progress,
    complete: true,
  });
  for (const c of contexts) await c.close();
}

(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH,
  });
  try {
    for (const width of [1366, 390]) await scenario(browser, width);
    console.log(checks);
    fs.writeFileSync(output, JSON.stringify({ images, checks }));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
