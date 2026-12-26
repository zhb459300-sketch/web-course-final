// Mock all API requests. --published reads just the three public frontend files.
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
  const errors = [];
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setRequestInterception(true);
    let role = "WORKER";
    let order = {
      id: 52,
      title: "楼道灯 <测试>",
      description: "开关接触不良",
      building: 15,
      room: "400",
      category: "电气",
      status: "PENDING_ASSIGNMENT",
      events: [],
      attachments: [],
      assignee_id: null,
      duration_minutes: 10,
    };
    let conflict = false,
      claims = 0,
      submitted;
    page.on("request", async (req) => {
      const url = new URL(req.url());
      const route = url.pathname;
      const json = (data, status = 200) =>
        req.respond({
          status,
          contentType: "application/json",
          body: JSON.stringify(data),
        });
      if (["/workspace", "/style.css", "/app.js"].includes(route)) {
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
      if (route === "/favicon.ico") return req.respond({ status: 204 });
      const api = route.replace("/api/v1", "");
      if (api === "/auth/csrf") return json({ token: "test" });
      if (api === "/auth/session")
        return json({ id: 7, name: "测试", building: 2, role });
      if (api === "/statistics") return json([]);
      if (api === "/dispatch-plan")
        return json([
          {
            name: "维修员",
            sequence:
              order.status === "PENDING_ASSIGNMENT"
                ? [
                    {
                      id: 52,
                      finish: new Date(),
                      travelMinutes: 25,
                      slackMinutes: 5,
                    },
                  ]
                : [],
          },
        ]);
      if (api === "/work-orders" && req.method() === "POST") {
        submitted = JSON.parse(req.postData());
        order = { ...order, ...submitted, id: 53, status: "PENDING_REVIEW" };
        return json({ id: 53 }, 201);
      }
      if (api === "/work-orders")
        return json(order.status === "TAKEN" ? [] : [order]);
      if (api === "/work-orders/" + order.id) return json(order);
      if (api === "/work-orders/52/acceptances" && req.method() === "POST") {
        claims++;
        if (conflict) {
          order.status = "TAKEN";
          return json({ message: "已被领取" }, 403);
        }
        order.status = "IN_PROGRESS";
        order.assignee_id = 7;
        return json({}, 201);
      }
      if (api === "/work-orders/52/repair-records" && req.method() === "POST") {
        order.status = "PENDING_CONFIRMATION";
        return json({}, 201);
      }
      errors.push(route);
      return json({}, 404);
    });
    const open = async () => {
      await page.goto(origin + "/workspace");
      await page.waitForSelector("[data-id]");
    };
    const click = async (selector) => {
      await page.waitForSelector(selector, { visible: true });
      await page.click(selector);
    };
    const content = (selector) => page.$eval(selector, (el) => el.textContent);
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    await open();
    await click("#plan");
    await page.waitForSelector("[data-plan-id]");
    assert.match(await content("dialog"), /楼道灯 <测试>/);
    assert.match(await content("dialog"), /15 号楼 · 4 层楼道/);
    assert.ok(
      await page.$eval("dialog", (el) => el.scrollWidth <= el.clientWidth),
    );
    await click("[data-plan-id]");
    await page.waitForSelector("#accept");
    assert.equal(await page.$("#photo-form"), null);
    await page.evaluate(() => {
      const button = document.querySelector("#accept");
      button.click();
      button.click();
    });
    await page.waitForSelector("#complete");
    assert.equal(claims, 1);
    assert.ok(await page.$("#photo-form"));
    await page.type("#complete textarea", "更换开关");
    await click("#complete button");
    await page.waitForSelector("#complete", { hidden: true });
    assert.equal(order.status, "PENDING_CONFIRMATION");
    await click("#plan");
    await page.waitForSelector("dialog[open]");
    assert.match(await content("dialog"), /当前记录位置 · 15 号楼/);
    await page.setViewport({ width: 1366, height: 900 });
    order.status = "ASSIGNED";
    await open();
    await click("[data-id]");
    await click("#accept");
    await page.waitForSelector("#complete");
    assert.equal(claims, 2);
    order.status = "PENDING_ASSIGNMENT";
    order.assignee_id = null;
    conflict = true;
    await open();
    await click("[data-id]");
    await click("#accept");
    await page.waitForSelector("#accept", { hidden: true });
    await page.waitForSelector("[data-id]", { hidden: true });
    assert.match(await content("#detail"), /不可领取/);
    role = "MANAGER";
    order.status = "PENDING_ASSIGNMENT";
    await open();
    await click("#plan");
    await click("[data-plan-id]");
    await page.waitForSelector("#detail h2");
    assert.equal(await page.$("#accept"), null);
    role = "USER";
    order.status = "REJECTED";
    await open();
    await page.evaluate(() =>
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent === "我的报修")
        .click(),
    );
    await click("[data-id]");
    await click("#resubmit");
    assert.equal(await page.$("#photo-form"), null);
    await page.type("#create textarea", "，请复查");
    await click("#create button");
    await page.waitForSelector('[data-id="53"]');
    assert.deepEqual(submitted, {
      title: "楼道灯 <测试>",
      building: 15,
      room: "400",
      category: "电气",
      description: "开关接触不良，请复查",
    });
    assert.deepEqual(errors, []);
    console.log(
      "PASS: mobile recommendations, claim, double click, photos, repair, location, rework, stale claim, manager view, resubmission",
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
