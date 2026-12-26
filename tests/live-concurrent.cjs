// Authorized course demo only. Writes real data. Never replay a failed POST.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const origin = "https://cqhisbigsb.cn";
const [mode, batch, first, last] = process.argv.slice(2);
assert.match(batch || "", /^[a-z0-9-]{5,30}$/);
const dir = "docs/test-results/" + batch;
fs.mkdirSync(dir, { recursive: true });
const demo = process.env.LIVE_TEST_PASSWORD;
const accounts = JSON.parse(process.env.REPAIR_TEST_USERS);
assert.ok(
  demo &&
    accounts.length === 30 &&
    new Set(accounts.map((c) => c.username)).size === 30,
);
delete process.env.REPAIR_TEST_USERS;
delete process.env.LIVE_TEST_PASSWORD;
const now = () => new Date().toISOString();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const save = (name, data) =>
  fs.writeFileSync(dir + "/" + name, JSON.stringify(data, null, 2) + "\n");
const clients = [];
async function login(username, password = demo, user = false) {
  let cookie = "",
    token = "";
  async function request(
    path,
    method = "GET",
    body,
    expected = 200,
    measurement,
  ) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (method !== "GET") headers["X-CSRF-Token"] = token;
    if (body) headers["Content-Type"] = "application/json";
    const t = performance.now();
    if (measurement) measurement.start = +t.toFixed(2);
    const response = await fetch(origin + "/api/v1" + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    for (const set of response.headers.getSetCookie())
      if (set.startsWith("JSESSIONID=")) cookie = set.split(";")[0];
    const text = await response.text();
    if (measurement)
      Object.assign(measurement, {
        code: response.status,
        ms: +(performance.now() - t).toFixed(2),
      });
    assert.equal(response.status, expected, path + " HTTP " + response.status);
    return text ? JSON.parse(text) : null;
  }
  token = (await request("/auth/csrf")).token;
  const me = await request(
    "/auth/" + (user ? "user" : "logistics") + "/sessions",
    "POST",
    { username, password },
  );
  const client = {
    id: me.id,
    role: me.role,
    building: me.building,
    get: (path) => request(path),
    post: (path, body, measurement) =>
      request(path, "POST", body, 201, measurement),
    logout: () => request("/auth/session", "DELETE", null, 204),
  };
  clients.push(client);
  return client;
}
async function pool(items, width, task) {
  const results = [];
  for (let i = 0; i < items.length; i += width) {
    const group = await Promise.allSettled(
      items.slice(i, i + width).map((item, j) => task(item, i + j)),
    );
    const error = group.find((x) => x.status === "rejected");
    if (error) throw error.reason;
    results.push(...group.map((x) => x.value));
  }
  return results;
}
async function createAccounts() {
  const path = dir + "/created.json";
  const result = fs.existsSync(path)
    ? JSON.parse(fs.readFileSync(path))
    : { started: now(), created: [] };
  const admin = await login("admin");
  assert.equal(admin.role, "ADMIN");
  for (let i = result.created.length; i < 30; i++) {
    const { id } = await admin.post("/accounts", {
      ...accounts[i],
      role: "USER",
      name: "并发实验用户" + (i + 1),
      skill: "",
      building: (i % 15) + 1,
    });
    result.created.push({ slot: i + 1, id });
    save("created.json", result);
    if ((i + 1) % 5 === 0) console.log("Created", i + 1);
  }
  const users = await loginUsers();
  assert.ok(users.every((u, i) => u.id === result.created[i].id));
  result.verified = users.length;
  result.finished = now();
  save("created.json", result);
  console.log("USER login verified", result.verified);
}
async function loginUsers() {
  const users = await pool(accounts, 3, (c) =>
    login(c.username, c.password, true),
  );
  assert.ok(users.every((x) => x.role === "USER"));
  assert.equal(new Set(users.map((x) => x.id)).size, 30);
  return users;
}
async function stats(m) {
  return Object.fromEntries(
    (await m.get("/statistics")).map((s) => [s.status, s.total]),
  );
}
const pathOf = (item) => "/work-orders/" + item.id;
const prefix = "[" + batch + " ";
const title = (item) =>
  prefix +
  "R" +
  item.round +
  " N" +
  item.size +
  " U" +
  (item.slot + 1) +
  "] 并发报修实验";
const closed = (s) =>
  Object.keys(s).every((k) => ["COMPLETED", "REJECTED"].includes(k));
async function openPage(browser, mobile) {
  const p = await browser.newPage();
  p.setDefaultTimeout(8000);
  await p.setViewport(
    mobile
      ? { width: 390, height: 844, isMobile: true }
      : { width: 1440, height: 900 },
  );
  await p.goto(origin + "/login/logistics");
  await p.waitForSelector("#login-form");
  await p.type("#username", "logistics");
  await p.type("#password", demo);
  await Promise.all([p.waitForNavigation(), p.click("#login-form button")]);
  await p.waitForSelector("#stats .stat");
  return p;
}
// Observe the unmodified production UI. Never submit the draft.
async function inspectDraft(p, id) {
  await p.goto(origin + "/workspace", { waitUntil: "domcontentloaded" });
  await p.waitForSelector("#stats .stat");
  const version = await p.evaluate(async () => {
    const bytes = await (
      await fetch("/app.js", { cache: "no-cache" })
    ).arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), (x) =>
      x.toString(16).padStart(2, "0"),
    )
      .join("")
      .slice(0, 12);
  });
  let details = 0;
  const counter = (req) => {
    if (req.url().endsWith("/api/v1/work-orders/" + id)) details++;
  };
  p.on("request", counter);
  try {
    const result = await p.evaluate(
      (id) =>
        new Promise((resolve, reject) => {
          const orders = document.querySelector("#orders"),
            panel = document.querySelector("#detail");
          let initial,
            clickedAt,
            shownAt,
            statsAt,
            renderCount = 0;
          const timer = setTimeout(() => finish(true), 6000);
          const list = new MutationObserver(() => {
            const row = orders.querySelector('[data-id="' + id + '"]');
            if (!row) return;
            list.disconnect();
            clickedAt = performance.now();
            row.click();
          });
          const stats = new MutationObserver(() => {
            statsAt = performance.now();
            stats.disconnect();
          });
          const detail = new MutationObserver(() => {
            const f = panel.querySelector("#review");
            if (!f) return;
            renderCount++;
            if (initial) return;
            initial = f;
            shownAt = performance.now();
            f.elements.note.value = "并发测试，不提交此草稿";
            f.elements.minutes.value = "47";
            f.elements.emergency.checked = true;
            setTimeout(() => finish(false), 400);
          });
          function finish(timeout) {
            clearTimeout(timer);
            for (const o of [list, stats, detail]) o.disconnect();
            if (timeout) return reject(new Error("form observation timeout"));
            const f = panel.querySelector("#review");
            resolve({
              renderCount,
              replaced: !initial.isConnected,
              retained:
                f?.elements.note.value === "并发测试，不提交此草稿" &&
                f?.elements.minutes.value === "47" &&
                f?.elements.emergency.checked,
              statsAfterClickMs: statsAt
                ? Math.round(statsAt - clickedAt)
                : null,
              firstFormMs: Math.round(shownAt - clickedAt),
            });
          }
          list.observe(orders, { childList: true });
          stats.observe(document.querySelector("#stats"), { childList: true });
          detail.observe(panel, { childList: true });
          const status = document.querySelector("#status");
          status.value = "PENDING_REVIEW";
          status.dispatchEvent(new Event("change", { bubbles: true }));
        }),
      id,
    );
    return { id, version, details, ...result };
  } finally {
    p.off("request", counter);
  }
}
async function checkItem(client, item, m, workers) {
  const x = await client.get(pathOf(item));
  assert.ok(
    x.title === title(item) &&
      x.owner_id === item.owner &&
      x.building === item.building &&
      x.room === item.room &&
      x.category === item.category &&
      x.assignee_id === workers[item.worker].id &&
      x.status === "COMPLETED" &&
      x.duration_minutes === item.minutes,
    "order mismatch #" + item.id,
  );
  assert.equal(
    x.events.map((e) => e.action).join(","),
    "CREATE,APPROVE,ACCEPT,COMPLETE,CONFIRM",
  );
  assert.equal(x.events[1].actor_id, m.id);
  assert.equal(x.events[1].note, title(item) + " 模拟通过");
  assert.equal(x.events[4].actor_id, item.owner);
}
async function finish(items, users, m, workers) {
  // One job at a time per technician. Return to the original building last.
  await pool(workers, 3, async (w, index) => {
    const queue = items.filter((o) => o.worker === index);
    for (const o of queue) {
      const path = pathOf(o);
      const state = await m.get(path);
      assert.ok(
        state.owner_id === o.owner &&
          state.title === title(o) &&
          state.status === "PENDING_ASSIGNMENT",
      );
      await w.post(path + "/acceptances");
      await w.post(path + "/repair-records", {
        note: "并发实验模拟维修，无实际耗时",
      });
      await users[o.slot].post(path + "/confirmations", {
        resolved: true,
        note: "报修实验结束",
      });
      await checkItem(users[o.slot], o, m, workers);
      o.final = "COMPLETED";
    }
    assert.equal((await w.get("/auth/session")).building, w.building);
  });
}
async function run(m) {
  assert.ok(mode === "--run" || mode === "--audit");
  const users = await loginUsers();
  const workers = await pool(["electrician", "plumber", "general"], 3, (n) =>
    login(n),
  );
  assert.ok(workers.every((w) => w.role === "WORKER"));
  if (mode === "--audit") return audit(m, users, workers);
  assert.ok(
    Number.isInteger(+first) &&
      Number.isInteger(+last) &&
      +first >= 1 &&
      +last <= 20 &&
      +first <= +last,
  );
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || puppeteer.executablePath(),
  });
  try {
    const page = await openPage(browser, +first % 2 === 0);
    for (let round = +first; round <= +last; round++) {
      const name = "round-" + String(round).padStart(2, "0") + ".json";
      const before = await stats(m);
      assert.ok(closed(before), "active work found, stop");
      const mobile = round % 2 === 0;
      await page.setViewport(
        mobile
          ? { width: 390, height: 844, isMobile: true }
          : { width: 1440, height: 900, isMobile: false },
      );
      const r = {
        round,
        mobile,
        started: now(),
        before,
        items: [],
        probes: [],
        status: "running",
      };
      fs.writeFileSync(dir + "/" + name, JSON.stringify(r), { flag: "wx" });
      let previous = [];
      const record = () => save(name, r);
      try {
        for (const size of [5, 10, 15, 0]) {
          const start = r.items.length;
          const next = Array.from({ length: size }, (_, j) => {
            const index = start + j,
              slot = (index + round - 1) % 30,
              worker = index % 3;
            return {
              round,
              size,
              slot,
              owner: users[slot].id,
              worker,
              category: worker === 1 ? "水务" : "电气",
              building:
                index >= 27
                  ? workers[worker].building
                  : ((index + round) % 15) + 1,
              room: String((((round + index) % 4) + 1) * 100 + (index % 6)),
              minutes: 10 + index,
              create: {},
              review: {},
            };
          });
          r.items.push(...next);
          const deadlineAt = new Date(Date.now() + 86400000).toISOString();
          // Issue one wave with up to 15 new reporters while the same reviewer
          // approves the preceding wave of distinct, verified orders.
          await pool([...next, ...previous], 25, async (o, k) => {
            if (k < size) {
              const result = await users[o.slot].post(
                "/work-orders",
                {
                  title: title(o),
                  description: "授权模拟并发报修，非真实故障，无需现场处理。",
                  category: o.category,
                  building: o.building,
                  room: o.room,
                },
                o.create,
              );
              assert.ok(Number.isSafeInteger(result.id));
              o.id = result.id;
            } else {
              await m.post(
                pathOf(o) + "/reviews",
                {
                  approved: true,
                  durationMinutes: o.minutes,
                  emergency: false,
                  deadlineAt,
                  note: title(o) + " 模拟通过",
                },
                o.review,
              );
            }
          });
          record();
          if (size) {
            const pending = await m.get(
              "/work-orders?status=PENDING_REVIEW&size=100",
            );
            for (const item of next) {
              assert.ok(
                pending.some(
                  (row) =>
                    row.id === item.id &&
                    row.title === title(item) &&
                    row.owner_id === item.owner,
                ),
              );
            }
            assert.equal(new Set(next.map((x) => x.id)).size, size);
            try {
              r.probes.push({
                size,
                ...(await inspectDraft(page, next[0].id)),
              });
            } catch (e) {
              r.probes.push({ size, error: e.name });
              console.error("probe", round, size, e.message);
            }
            record();
          }
          previous = next;
        }
        const mid = await stats(m);
        assert.equal(mid.PENDING_ASSIGNMENT, 30);
        assert.equal(mid.PENDING_REVIEW || 0, 0);
        assert.equal(new Set(r.items.map((x) => x.owner)).size, 30);
        const plan = (await workers[2].get("/dispatch-plan"))[0].sequence.map(
          (s) => s.id,
        );
        assert.equal(plan.length, 30);
        assert.ok(r.items.every((o) => plan.includes(o.id)));
        r.allRecommended = true;
        await finish(r.items, users, m, workers);
        r.after = await stats(m);
        assert.ok(closed(r.after));
        assert.equal(r.after.COMPLETED, before.COMPLETED + 30);
        // Finish the remaining rounds but never report a lost draft as success.
        r.reviewUiPassed =
          r.probes.length === 3 &&
          r.probes.every(
            (p) =>
              p.details === 1 &&
              p.renderCount === 1 &&
              !p.replaced &&
              p.retained === true &&
              !p.error,
          );
        if (!r.reviewUiPassed) {
          console.error("Review UI failed in round", round);
          process.exitCode = 1;
        }
        r.status = "complete";
      } finally {
        r.finished = now();
        record();
        console.log(
          now(),
          "round",
          round,
          r.status,
          "created",
          r.items.filter((x) => x.id).length,
          "approved",
          r.items.filter((x) => x.review.code === 201).length,
          "drafts",
          r.probes.map((x) => x.error || [x.details, x.retained]),
        );
      }
      if (round < +last) await delay(750);
    }
    await Promise.all([page.waitForNavigation(), page.click("#logout")]);
  } finally {
    await browser.close();
  }
}
async function audit(m, users, workers) {
  const rounds = fs
    .readdirSync(dir)
    .filter((f) => /^round-\d\d\.json$/.test(f))
    .map((f) => JSON.parse(fs.readFileSync(dir + "/" + f)));
  const items = rounds.flatMap((r) => r.items);
  const ids = new Set(items.map((o) => o.id));
  assert.equal(ids.size, items.length);
  const seen = new Set();
  const counts = await pool(users, 4, async (u, i) => {
    const rows = (await u.get("/work-orders?size=100")).filter((x) =>
      x.title.startsWith(prefix),
    );
    assert.equal(rows.length, rounds.length);
    for (const row of rows) {
      assert.ok(
        !seen.has(row.id) &&
          ids.has(row.id) &&
          row.owner_id === u.id &&
          row.status === "COMPLETED",
      );
      seen.add(row.id);
    }
    return rows.length;
  });
  assert.equal(seen.size, ids.size);
  await pool(items, 5, (o) => checkItem(m, o, m, workers));
  const report = {
    time: now(),
    rounds: rounds.length,
    distinct: seen.size,
    perReporter: counts,
    verifiedEvents: items.length * 5,
    site: await stats(m),
    positions: workers.map((w) => w.building),
    emptyPlans: (await m.get("/dispatch-plan")).every(
      (p) => !p.sequence.length,
    ),
  };
  save("audit.json", report);
  console.log(report);
}
async function main() {
  if (mode === "--create-30-users") return createAccounts();
  const m = await login("logistics");
  assert.equal(m.role, "MANAGER");
  console.log("Site state", await stats(m));
  if (mode === "--check") return;
  return run(m);
}
main()
  .catch((err) => {
    console.error(
      err.message,
      err.stack
        ?.split("\n")
        .filter((line) => line.includes("live-concurrent.cjs"))
        .join("\n"),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool(clients, 4, (c) =>
      c.logout().catch(() => console.log("logout incomplete")),
    );
  });
