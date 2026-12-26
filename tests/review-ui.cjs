// Deterministic race: return statistics only after the reviewer has typed.
// All business requests use local fixtures, including in --published mode.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const puppeteer = require("puppeteer");

async function run() {
  const published = process.argv.includes("--published");
  const origin = published ? "https://cqhisbigsb.cn" : "https://ui.invalid";
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || puppeteer.executablePath(),
    headless: true,
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let role, status, holdStats, releaseStats, holdDetail, releaseDetail;
    let details, saved, failOnce;
    const fixture = (id) => ({
      id,
      title: "测试工单 " + id,
      category: "电气",
      building: 1,
      room: "101",
      status: id === 1 ? status : "PENDING_REVIEW",
      events: [],
      attachments: [],
      duration_minutes: 30,
    });
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.protocol === "data:") return req.continue();
      const route = url.pathname;
      if (["/workspace", "/app.js", "/style.css"].includes(route)) {
        if (published && url.origin === origin && req.method() === "GET")
          return req.continue();
        return req.respond({
          contentType:
            route === "/workspace"
              ? "text/html; charset=utf-8"
              : route === "/app.js"
                ? "text/javascript"
                : "text/css",
          body: fs.readFileSync(
            path.join(
              __dirname,
              "../frontend",
              route === "/workspace" ? "index.html" : route,
            ),
          ),
        });
      }
      const json = (data, code = 200) =>
        req.respond({
          status: code,
          contentType: "application/json",
          body: JSON.stringify(data),
        });
      switch (route) {
        case "/favicon.ico":
          return req.respond({ status: 204 });
        case "/api/v1/auth/csrf":
          return json({ token: "mock" });
        case "/api/v1/auth/session":
          return json({ id: 7, name: "审核员", role });
        case "/api/v1/statistics":
          if (holdStats) {
            holdStats = false;
            releaseStats = () => json([{ status: "PENDING_REVIEW", total: 2 }]);
            return;
          }
          return json([{ status: "PENDING_REVIEW", total: 1 }]);
        case "/api/v1/work-orders":
          return json(
            url.searchParams.get("status") ? [fixture(1), fixture(2)] : [],
          );
        case "/api/v1/work-orders/1":
        case "/api/v1/work-orders/2": {
          details++;
          const item = fixture(Number(route.slice(-1)));
          if (holdDetail) {
            holdDetail = false;
            releaseDetail = () => json({ ...item, title: "过期响应" });
            return;
          }
          return json(item);
        }
        case "/api/v1/work-orders/1/reviews":
          if (failOnce) {
            failOnce = false;
            return json({ message: "审核失败，请重试" }, 400);
          }
          saved = JSON.parse(req.postData());
          status = saved.approved ? "PENDING_ASSIGNMENT" : "REJECTED";
          return json({}, 201);
        default:
          errors.push(route);
          return json({}, 404);
      }
    });
    // Wait for API responses to be consumed, without relying on unrelated
    // connections (e.g. favicon requests during mobile viewport changes).
    await page.evaluateOnNewDocument(() => {
      const fetchOriginal = window.fetch;
      window.pending = 0;
      window.fetch = async (...args) => {
        window.pending++;
        const response = await fetchOriginal(...args);
        const read = response.text.bind(response);
        response.text = () => read().finally(() => window.pending--);
        return response;
      };
    });
    const settle = () => page.waitForFunction(() => window.pending === 0);
    const clickOrder = (id) => page.click('[data-id="' + id + '"]');
    async function verifyDraft() {
      const draft = await page.evaluate(() => {
        const form = document.querySelector("#review");
        return [window.original === form, ...new FormData(form).values()];
      });
      assert.deepEqual(draft, [
        true,
        "2030-06-01T12:30",
        "47",
        "on",
        "保留审核意见",
      ]);
    }
    for (let i = 0; i < 10; i++) {
      const mobile = i % 2 === 0;
      await page.setViewport(
        mobile
          ? { width: 390, height: 844, isMobile: true }
          : { width: 1440, height: 1000, isMobile: false },
      );
      role = i % 4 < 2 ? "MANAGER" : "ADMIN";
      status = "PENDING_REVIEW";
      details = 0;
      saved = null;
      await page.goto(origin + "/workspace");
      await page.waitForSelector("#stats .stat");
      holdStats = true;
      await page.select("#status", "PENDING_REVIEW");
      await page.waitForSelector('[data-id="1"]');
      await clickOrder(1);
      await page.waitForSelector("#review");
      const deadline = await page.evaluate(() => {
        const form = (window.original = document.querySelector("#review"));
        form.elements.deadline.value = "2030-06-01T12:30";
        form.elements.minutes.value = "47";
        form.elements.emergency.click();
        form.elements.note.value = "";
        return new Date(form.elements.deadline.value).toISOString();
      });
      await page.type("#review textarea", "保留审核意见");
      await releaseStats();
      await page.waitForFunction(
        () => document.querySelector("#stats strong").textContent === "2",
      );
      await settle();
      await verifyDraft();
      assert.equal(details, 1, "statistics caused a second detail request");
      await page.click("#refresh");
      await settle();
      await clickOrder(1);
      await settle();
      await verifyDraft();
      const approve = i % 3 !== 0;
      const button = '#review button[value="' + (approve ? "yes" : "no") + '"]';
      failOnce = true;
      await page.click(button);
      await page.waitForFunction(() =>
        document.querySelector("#toast").textContent.includes("审核失败"),
      );
      await verifyDraft();
      await page.click(button);
      await page.waitForSelector("#review", { hidden: true });
      await settle();
      assert.deepEqual(saved, {
        approved: approve,
        deadlineAt: deadline,
        durationMinutes: 47,
        emergency: true,
        note: "保留审核意见",
      });
      assert.equal(
        await page.$eval("#detail .badge", (el) => el.textContent),
        approve ? "待领取" : "已驳回",
      );
    }
    // A delayed response for B should not override a newer A -> B selection.
    holdDetail = true;
    await clickOrder(2);
    await page.waitForFunction(() => window.pending === 1);
    await clickOrder(1);
    await clickOrder(2);
    await page.waitForSelector("#review");
    await releaseDetail();
    await settle();
    assert.equal(
      await page.$eval("#detail h2", (el) => el.textContent),
      "测试工单 2",
    );
    // A reviewer starts typing *after* refresh starts, before its response arrives.
    holdDetail = true;
    await page.click("#refresh");
    await page.waitForFunction(
      () =>
        window.pending === 1 &&
        document.querySelector("#stats strong").textContent === "1",
    );
    await page.type("#review textarea", "不能覆盖");
    const edited = await page.$eval("#review textarea", (el) => el.value);
    assert.ok(edited.includes("不能覆盖"));
    await releaseDetail();
    await settle();
    assert.equal(
      await page.$eval("#review textarea", (el) => el.value),
      edited,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS: 10 delayed statistics trials, mobile and desktop, admin and manager, draft preservation, retries, decisions, stale responses",
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
