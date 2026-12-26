// Authorized live experiment. Creates two labelled orders through the visible UI.
const p = require("puppeteer"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
(async () => {
  const password = process.env.LIVE_TEST_PASSWORD;
  if (!password) throw Error("Set LIVE_TEST_PASSWORD");
  const base = "https://cqhisbigsb.cn",
    browser = await p.launch({
      headless: true,
      executablePath: process.env.CHROME_PATH || p.executablePath(),
    });
  const errors = [],
    out = { created: [], checks: [] };
  fs.mkdirSync("docs/test-results", { recursive: true });
  async function login(username, portal) {
    const c = await browser.createBrowserContext(),
      page = await c.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.PATCHED_VIEW) {
      await page.setRequestInterception(true);
      page.on("request", (r) => {
        if (r.url() === base + "/app.js")
          r.respond({
            status: 200,
            contentType: "text/javascript",
            body: fs.readFileSync("frontend/app.js", "utf8"),
          });
        else r.continue();
      });
    }
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(base + "/login/" + portal, { waitUntil: "networkidle0" });
    await page.type("#username", username);
    await page.type("#password", password);
    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle0" }),
      page.click("#login-form button"),
    ]);
    return page;
  }
  async function waitPost(page, suffix, action) {
    console.log("UI action", suffix);
    const r = page.waitForResponse(
      (r) => r.url().endsWith(suffix) && r.request().method() === "POST",
    );
    r.catch(() => {});
    await action();
    const res = await r;
    assert.equal(res.status(), 201, await res.text());
  }
  async function open(page, id) {
    await page.goto(base + "/workspace", { waitUntil: "networkidle0" });
    await page.waitForSelector(`[data-id="${id}"]`);
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll("button")).find(
        (x) => x.textContent === "\u6211\u7684\u62a5\u4fee",
      );
      if (b) b.click();
    });
    await page.click(`[data-id="${id}"]`);
    await page.waitForFunction(
      (id) =>
        document.querySelector("#detail").textContent.includes("工单 #" + id),
      {},
      id,
    );
  }
  try {
    const u = await login("student", "user");
    if (process.env.RESUME_UI) out.created = [22, 23];
    for (let i = 0; i < (process.env.RESUME_UI ? 0 : 2); i++) {
      await u.click("#new-order");
      await u.click(`[data-building="${i ? 15 : 1}"]`);
      await u.click(`[data-room="${i ? "400" : "101"}"]`);
      await u.type(
        "#create [name=title]",
        `[网页实验] ${i ? "同意并完成" : "驳回案例"} ${Date.now()}`,
      );
      await u.type(
        "#create [name=description]",
        "授权网页流程测试，虚构故障。",
      );
      const response = u.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/work-orders") &&
          r.request().method() === "POST",
      );
      await u.click("#create button");
      const result = await (await response).json();
      out.created.push(result.id);
      await u.waitForFunction(() => !document.querySelector("dialog").open);
    }
    const m = await login("logistics", "logistics");
    if (!process.env.RESUME_UI) {
      await open(m, out.created[0]);
      await waitPost(m, `/${out.created[0]}/reviews`, () =>
        m.click('#review button[value="no"]'),
      );
      out.checks.push("管理员页面驳回成功");
      await open(m, out.created[1]);
      await waitPost(m, `/${out.created[1]}/reviews`, () =>
        m.click('#review button[value="yes"]'),
      );
      out.checks.push("管理员页面审核通过");
    } else out.checks.push("续测已有审核通过和驳回工单22、23");
    const w = await login("general", "logistics");
    await w.click("#plan");
    await w.waitForSelector("dialog[open]");
    if (!process.env.RESUME_UI)
      assert.match(
        await w.$eval("dialog", (el) => el.textContent),
        new RegExp(String(out.created[1])),
      );
    await w.screenshot({
      path: "docs/test-results/ui-recommendations.png",
      fullPage: true,
    });
    const target = `[data-plan-id="${out.created[1]}"]`;
    assert.ok(await w.$(target), "推荐列表缺少测试工单的查看入口");
    await w.click(target);
    await w.waitForSelector("#detail h2");
    assert.ok(await w.$("#accept"), "待领取工单缺少接单按钮");
    assert.equal(await w.$("#photo-form"), null);
    await waitPost(w, `/${out.created[1]}/acceptances`, () =>
      w.click("#accept"),
    );
    await w.waitForSelector("#complete");
    assert.ok(await w.$("#photo-form"));
    await w.type("#complete textarea", "网页验证完成维修");
    await waitPost(w, `/${out.created[1]}/repair-records`, () =>
      w.click("#complete button"),
    );
    out.checks.push("维修人员页面推荐与接单完成");
    await open(u, out.created[1]);
    await u.waitForSelector("#confirm");
    await u.type("#confirm textarea", "网页确认问题已解决");
    await waitPost(u, `/${out.created[1]}/confirmations`, () =>
      u.click('#confirm button[value="yes"]'),
    );
    await u.waitForSelector("#evaluate");
    await u.type("#evaluate textarea", "网页评价测试");
    await waitPost(u, `/${out.created[1]}/evaluations`, () =>
      u.click("#evaluate button"),
    );
    out.checks.push("用户页面确认和评价");
    await u.setViewport({ width: 390, height: 844, isMobile: true });
    await u.goto(base + "/workspace", { waitUntil: "networkidle0" });
    await u.waitForSelector("[data-building]");
    assert.equal(
      await u.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    out.checks.push("手机楼栋页无横向溢出");
    assert.deepEqual(errors, []);
    out.errors = errors;
    out.patchedFrontend = !!process.env.PATCHED_VIEW;
    console.log(JSON.stringify(out));
  } catch (e) {
    console.error("UI failure", e);
    out.failure = e.message;
    for (const page of await browser.pages()) {
      await page
        .screenshot({
          path:
            "docs/test-results/failure-" +
            (await browser.pages()).indexOf(page) +
            ".png",
          fullPage: true,
        })
        .catch(() => {});
    }
    throw e;
  } finally {
    fs.writeFileSync(
      "docs/test-results/live-ui.json",
      JSON.stringify(out, null, 2),
    );
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
