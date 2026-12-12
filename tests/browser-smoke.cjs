// Run against a disposable MySQL instance: DEMO_PASSWORD=... BASE_URL=http://localhost:8080 node tests/browser-smoke.cjs
const puppeteer = require("puppeteer");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
(async () => {
  const password = process.env.DEMO_PASSWORD;
  if (!password)
    throw new Error("Set DEMO_PASSWORD for the disposable test instance");
  const base = process.env.BASE_URL || "http://127.0.0.1:8080";
  const browser = await puppeteer.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      (process.platform === "win32"
        ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
        : puppeteer.executablePath()),
    args: ["--no-sandbox"],
  });
  const errors = [];
  const screenshots = path.resolve("docs/screenshots");
  fs.mkdirSync(screenshots, { recursive: true });
  try {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(base, { waitUntil: "networkidle0" });
    assert.match(await page.$eval("h1", (x) => x.textContent), /校园/);
    await page.screenshot({
      path: path.join(screenshots, "home-desktop.png"),
      fullPage: true,
    });
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    await page.screenshot({
      path: path.join(screenshots, "home-mobile.png"),
      fullPage: true,
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.goto(base + "/login/user", { waitUntil: "networkidle0" });
    await page.screenshot({
      path: path.join(screenshots, "user-login.png"),
      fullPage: true,
    });
    await page.type("#username", "student");
    await page.type("#password", password);
    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle0" }),
      page.click("#login-form button"),
    ]);
    await page.waitForSelector("#new-order");
    await page.click("#new-order");
    await page.type("#create [name=title]", "教学楼走廊照明故障");
    await page.type(
      "#create [name=description]",
      "一楼走廊灯具无法正常点亮，请安排检查。",
    );
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/work-orders") &&
        r.request().method() === "POST",
    );
    await page.click("#create button");
    const created = await (await response).json();
    const id = created.id;
    assert.ok(id);
    await page.waitForFunction(() => !document.querySelector("dialog").open);
    await page.waitForSelector("#detail h2");
    await page.waitForFunction(
      () => !document.querySelector("#toast").classList.contains("show"),
    );
    await page.screenshot({
      path: path.join(screenshots, "user-workspace.png"),
      fullPage: true,
    });
    async function call(p, endpoint, method = "GET", body) {
      return p.evaluate(
        async ({ endpoint, method, body }) => {
          const csrf = await (await fetch("/api/v1/auth/csrf")).json();
          const r = await fetch("/api/v1" + endpoint, {
            method,
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-Token": csrf.token,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          const t = await r.text();
          return { status: r.status, data: t ? JSON.parse(t) : null };
        },
        { endpoint, method, body },
      );
    }
    const staffContext = await browser.createBrowserContext();
    const staff = await staffContext.newPage();
    staff.on("pageerror", (e) => errors.push(e.message));
    await staff.setViewport({ width: 1440, height: 1000 });
    await staff.goto(base + "/login/logistics", { waitUntil: "networkidle0" });
    await staff.screenshot({
      path: path.join(screenshots, "logistics-login.png"),
      fullPage: true,
    });
    assert.equal(
      (
        await call(staff, "/auth/logistics/sessions", "POST", {
          username: "student",
          password,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await call(staff, "/auth/logistics/sessions", "POST", {
          username: "logistics",
          password,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call(staff, `/work-orders/${id}/reviews`, "POST", {
          approved: true,
          deadlineAt: new Date(Date.now() + 86400000).toISOString(),
          durationMinutes: 20,
          emergency: false,
          note: "现场信息完整，安排电气维修。",
        })
      ).status,
      201,
    );
    const choices = await call(
      staff,
      `/work-orders/${id}/assignment-suggestions`,
    );
    assert.equal(choices.status, 200);
    assert.ok(choices.data[0].safe);
    const workerId = choices.data[0].workerId;
    assert.equal(
      (
        await call(staff, `/work-orders/${id}/assignments`, "POST", {
          workerId,
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await call(staff, `/work-orders/${id}/assignments`, "POST", {
          workerId,
        })
      ).status,
      409,
    );
    await staff.goto(base + "/workspace", { waitUntil: "networkidle0" });
    await staff.waitForSelector("[data-id]");
    await staff.click(`[data-id="${id}"]`);
    await staff.waitForSelector("#detail h2");
    await staff.screenshot({
      path: path.join(screenshots, "logistics-workspace.png"),
      fullPage: true,
    });
    const workerContext = await browser.createBrowserContext();
    const worker = await workerContext.newPage();
    await worker.goto(base + "/login/logistics", { waitUntil: "networkidle0" });
    assert.equal(
      (
        await call(worker, "/auth/logistics/sessions", "POST", {
          username: "plumber",
          password,
        })
      ).status,
      200,
    );
    assert.equal((await call(worker, `/work-orders/${id}`)).status, 403);
    await call(worker, "/auth/session", "DELETE");
    assert.equal(
      (
        await call(worker, "/auth/logistics/sessions", "POST", {
          username: "electrician",
          password,
        })
      ).status,
      200,
    );
    assert.equal(
      (await call(worker, `/work-orders/${id}/acceptances`, "POST")).status,
      201,
    );
    assert.equal(
      (
        await call(worker, `/work-orders/${id}/repair-records`, "POST", {
          note: "检查并更换损坏灯具，照明恢复正常。",
        })
      ).status,
      201,
    );
    const photo = await page.$("input[type=file]");
    await photo.uploadFile(path.join(screenshots, "home-mobile.png"));
    const uploaded = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/work-orders/${id}/attachments`) &&
        r.request().method() === "POST",
    );
    await page.click("#photo-form button");
    assert.equal((await uploaded).status(), 201);
    assert.equal(
      (
        await call(page, `/work-orders/${id}/confirmations`, "POST", {
          resolved: true,
          note: "灯已恢复正常，感谢。",
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await call(page, `/work-orders/${id}/evaluations`, "POST", {
          rating: 5,
          note: "处理及时，满意。",
        })
      ).status,
      201,
    );
    assert.equal(
      (await call(page, `/work-orders/${id}`)).data.status,
      "COMPLETED",
    );
    assert.equal((await call(page, "/statistics")).status, 403);
    const detail = (await call(page, `/work-orders/${id}`)).data;
    assert.equal(detail.attachments.length, 1);
    // A different logged-in student must not access the first student's order or image.
    await call(staff, "/auth/session", "DELETE");
    await call(staff, "/auth/logistics/sessions", "POST", {
      username: "admin",
      password,
    });
    const username = "smoke_" + Date.now();
    assert.equal(
      (
        await call(staff, "/accounts", "POST", {
          username,
          password,
          name: "权限测试用户",
          role: "USER",
          skill: "",
          building: 1,
        })
      ).status,
      201,
    );
    const otherContext = await browser.createBrowserContext();
    const other = await otherContext.newPage();
    await other.goto(base + "/login/user", { waitUntil: "networkidle0" });
    await call(other, "/auth/user/sessions", "POST", { username, password });
    assert.equal((await call(other, `/work-orders/${id}`)).status, 403);
    assert.equal(
      (await call(other, `/attachments/${detail.attachments[0].id}`)).status,
      403,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS: desktop/mobile UI, full MySQL workflow, CSRF login, role/ownership checks, image upload, duplicate assignment, account creation.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
