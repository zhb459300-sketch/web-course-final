// Writes eight labelled orders per round on the authorized course demo.
// No request interception, UI substitution, deletion or retry of business writes.
const fs = require("node:fs");
const puppeteer = require("puppeteer");
const assert = require("node:assert/strict");
const base = "https://cqhisbigsb.cn";
const password = process.env.LIVE_TEST_PASSWORD;
const [mode, batch, from, to] = process.argv.slice(2);
if (
  !password ||
  mode !== "--create-live-orders" ||
  !/^[A-Za-z0-9-]{4,30}$/.test(batch) ||
  !Number.isInteger(+from) ||
  !Number.isInteger(+to) ||
  +from < 1 ||
  +to > 10 ||
  +to < +from
)
  throw Error(
    "Set LIVE_TEST_PASSWORD; pass --create-live-orders BATCH FIRST LAST (1..10)",
  );
const dir = "docs/test-results/" + batch;
fs.mkdirSync(dir, { recursive: true });
const travel = (a, b) =>
  5 *
  (Math.abs(Math.floor((a - 1) / 5) - Math.floor((b - 1) / 5)) +
    Math.abs(((a - 1) % 5) - ((b - 1) % 5)));
const iso = () => new Date().toISOString();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const order = (id) => "/work-orders/" + id;
const techs = ["general", "plumber", "electrician"];
const pct = (values, p) =>
  [...values].sort((a, b) => a - b)[
    Math.max(0, Math.ceil(values.length * p) - 1)
  ] ?? null;
async function round(no) {
  const tag = batch + "-R" + String(no).padStart(2, "0");
  const file = dir + "/" + tag + ".json";
  const r = {
    round: no,
    tag,
    started: iso(),
    ui: no % 2 ? "desktop" : "mobile",
    orders: [],
    checks: [],
    plans: [],
    errors: [],
    http: {},
    status: "running",
  };
  fs.writeFileSync(file, JSON.stringify(r), { flag: "wx" });
  const save = () => fs.writeFileSync(file, JSON.stringify(r, null, 2) + "\n");
  const stage = (s) => {
    r.stage = s;
    save();
    console.log(iso(), tag, s);
  };
  function check(label, ok) {
    r.checks.push({ label, pass: !!ok });
    if (!ok) console.warn(tag, "FAILED", label);
  }
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || puppeteer.executablePath(),
  });
  const people = {},
    times = [],
    postTimes = [],
    planTimes = [];
  async function login(name) {
    const context = await browser.createBrowserContext();
    const p = await context.newPage();
    p.setDefaultTimeout(12000);
    await p.setViewport(
      no % 2
        ? { width: 1440, height: 1000 }
        : { width: 390, height: 844, isMobile: true },
    );
    p.on("pageerror", (err) => r.errors.push("page:" + err.name));
    p.on("requestfailed", (req) => {
      if (req.url().includes("/api/v1/"))
        r.errors.push(req.failure()?.errorText || "network");
    });
    p.on("response", (resp) => {
      const path = new URL(resp.url()).pathname;
      if (!path.startsWith("/api/v1/")) return;
      const status = resp.status();
      r.http[status] = (r.http[status] || 0) + 1;
      if (status >= 500) r.errors.push("http:" + status);
      const t = resp.timing();
      if (t && t.receiveHeadersEnd >= 0) {
        const ms = Math.round(t.receiveHeadersEnd);
        times.push(ms);
        if (path.endsWith("/dispatch-plan")) planTimes.push(ms);
        if (resp.request().method() === "POST") postTimes.push(ms);
      }
    });
    await p.goto(
      base + "/login/" + (name === "student" ? "user" : "logistics"),
    );
    await p.waitForSelector("#login-form");
    await p.type("#username", name);
    await p.type("#password", password);
    await Promise.all([
      p.waitForNavigation({ waitUntil: "domcontentloaded" }),
      p.click("#login-form button"),
    ]);
    await p.waitForSelector(name === "student" ? "[data-building]" : "#page");
    await p.waitForFunction(() =>
      document.querySelector("#page")?.textContent.includes("1"),
    );
    const token = await p.evaluate(
      async () => (await (await fetch("/api/v1/auth/csrf")).json()).token,
    );
    async function api(path, method = "GET", body, expected = 200) {
      const result = await p.evaluate(
        async (path, method, body, token) => {
          const res = await fetch("/api/v1" + path, {
            method,
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-Token": token,
            },
            body: body === null ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
          });
          const text = await res.text();
          return {
            status: res.status,
            value: text && res.ok ? JSON.parse(text) : null,
          };
        },
        path,
        method,
        body ?? null,
        token,
      );
      if (expected === null) return result.status;
      assert.equal(
        result.status,
        expected,
        method + " " + path + " returned " + result.status,
      );
      return result.value;
    }
    const me = await api("/auth/session");
    people[name] = {
      name,
      p,
      api,
      me,
      post: (path, body, status = 201) => api(path, "POST", body, status),
    };
  }
  async function uiPost(p, path, button) {
    const [response] = await Promise.all([
      p.waitForResponse(
        (res) =>
          res.url() === base + "/api/v1" + path &&
          res.request().method() === "POST",
      ),
      p.click(button),
    ]);
    assert.equal(
      response.status(),
      201,
      "UI " + path + " " + response.status(),
    );
    if (path === "/work-orders") return (await response.json()).id;
  }
  function remember(id, kind, building, room, category) {
    assert.ok(Number.isInteger(id) && !r.orders.some((x) => x.id === id));
    const item = { id, kind, building, room, category };
    r.orders.push(item);
    save();
    return item;
  }
  async function onDetail(p, id, selector) {
    await p.waitForFunction(
      (id, selector) =>
        document.querySelector("#detail .order-meta span")?.textContent ===
          "工单 #" + id && !!document.querySelector(selector),
      {},
      id,
      selector,
    );
  }
  try {
    stage("fresh-login");
    for (const name of ["student", "logistics", ...techs, "admin"])
      await login(name);
    const {
      student: u,
      logistics: m,
      plumber: water,
      electrician: elec,
      general: g,
      admin: a,
    } = people;
    const positions = async () =>
      Object.fromEntries(
        await Promise.all(
          techs.map(async (key) => [
            key,
            (await people[key].api("/auth/session")).building,
          ]),
        ),
      );
    r.startBuildings = await positions();
    // The final job brings general back. The two competitors must start together.
    assert.equal(
      r.startBuildings.general,
      r.startBuildings.plumber,
      "different starting positions",
    );
    const G = r.startBuildings.general,
      E = r.startBuildings.electrician;
    const stats = await m.api("/statistics");
    assert.ok(
      stats.every((x) => ["COMPLETED", "REJECTED"].includes(x.status)),
      "existing unfinished work; stopped",
    );
    const beforeCount = stats.reduce((sum, x) => sum + x.total, 0);
    const retention = await a.api("/order-retention");
    const preview = await a.api(
      "/order-retention?completedDays=1&rejectedDays=1",
    );
    check(
      "retention-preview",
      preview.completedDays === 1 &&
        preview.rejectedDays === 1 &&
        (await a.api("/order-retention")).completedDays ===
          retention.completedDays,
    );
    check(
      "map-layout",
      await u.p.evaluate(
        () =>
          document.querySelectorAll("[data-building]").length === 15 &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const target = (start, offset) =>
      Array.from({ length: 15 }, (_, i) => i + 1).filter((b) => b !== start)[
        (no - 1 + offset) % 14
      ];
    const far = target(G, 0),
      room =
        no % 2
          ? String(((no % 4) + 1) * 100)
          : String(((no % 4) + 1) * 100 + (no % 5) + 1);
    const title = (kind) => "[稳定性实验 " + tag + "] " + kind;
    const description = "虚构故障，仅用于授权的多轮功能测试。";
    const detail = (item) => u.api(order(item.id));
    const checkRecord = async (item, state) => {
      const x = await detail(item);
      assert.ok(
        x.title.includes(tag) && x.id === item.id,
        "not a current test order",
      );
      check(
        item.kind + "-" + state,
        x.status === state &&
          x.building === item.building &&
          x.room === item.room &&
          x.category === item.category,
      );
      return x;
    };
    async function uiReview(item, approve) {
      await Promise.all([
        m.p.waitForResponse((res) =>
          res.url().startsWith(base + "/api/v1/statistics?"),
        ),
        m.p.select("#status", "PENDING_REVIEW"),
      ]);
      const sel = '[data-id="' + item.id + '"]';
      await m.p.waitForSelector(sel);
      // The list renders before statistics and a possible selection refresh.
      // Avoid clicking through a still-rendering filter in the full workflow.
      await pause(400);
      await m.p.click(sel);
      await onDetail(m.p, item.id, "#review");
      await m.p.$eval("#review [name=minutes]", (el) => (el.value = "5"));
      await m.p.$eval(
        "#review textarea",
        (el, ok) => (el.value = ok ? "实验通过" : "实验驳回，模拟信息不全"),
        approve,
      );
      await uiPost(
        m.p,
        order(item.id) + "/reviews",
        '#review button[value="' + (approve ? "yes" : "no") + '"]',
      );
      await m.p.waitForSelector("#review", { hidden: true });
      await checkRecord(item, approve ? "PENDING_ASSIGNMENT" : "REJECTED");
    }
    async function create(kind, b, cat, minutes, emergency = false) {
      const location = String(((no % 4) + 1) * 100 + (r.orders.length % 5) + 1);
      const { id } = await u.post("/work-orders", {
        title: title(kind),
        building: b,
        room: location,
        description,
        category: cat,
      });
      const item = remember(id, kind, b, location, cat);
      await m.post(order(id) + "/reviews", {
        approved: true,
        deadlineAt: new Date(Date.now() + minutes * 60000).toISOString(),
        durationMinutes: 5,
        emergency,
        note: "模拟审核通过，仅作算法对照",
      });
      await checkRecord(item, "PENDING_ASSIGNMENT");
      return item;
    }
    async function compare(scenario, w, A, B, expected) {
      const start = (await w.api("/auth/session")).building;
      const plans = await Promise.all(
        techs.map(async (key) => {
          const who = people[key];
          const p = (await who.api("/dispatch-plan"))[0];
          const ids = p.sequence.map((s) => s.id);
          const match = key === "general" || who.me.skill === A.category;
          check(
            scenario + "-" + key + "-eligibility",
            p.workerId === who.me.id &&
              (match
                ? ids.length === 2 && ids.includes(A.id) && ids.includes(B.id)
                : ids.length === 0),
          );
          let pos = (await who.api("/auth/session")).building,
            last = null;
          for (const step of p.sequence) {
            const item = [A, B].find((x) => x.id === step.id);
            assert.ok(item, "unexpected order in plan");
            const t = travel(pos, item.building),
              finish = Date.parse(step.finish);
            check(
              scenario + "-" + key + "-travel-" + item.id,
              step.travelMinutes === t && Number.isFinite(finish),
            );
            if (last !== null)
              check(
                scenario + "-" + key + "-finish-" + item.id,
                finish - last === (t + 5) * 60000,
              );
            pos = item.building;
            last = finish;
          }
          return { key, steps: p.sequence };
        }),
      );
      const steps = plans.find((p) => p.key === w.name).steps,
        actual = steps.map((x) => x.id);
      const pass = JSON.stringify(actual) === JSON.stringify(expected);
      check(scenario + "-ordering", pass);
      r.plans.push({
        scenario,
        worker: w.name,
        start,
        near: B.id,
        far: A.id,
        expected,
        actual,
        pass,
        steps,
      });
      save();
    }
    async function finish(item, w) {
      const id = item.id,
        path = order(id);
      const x = await checkRecord(item, "IN_PROGRESS");
      assert.equal(x.assignee_id, w.me.id);
      item.worker = w.name;
      item.from = (await w.api("/auth/session")).building;
      await w.post(path + "/repair-records", {
        note: "实验模拟维修完成，无实际耗时",
      });
      check(
        "location-" + id,
        (await w.api("/auth/session")).building === item.building,
      );
      await checkRecord(item, "PENDING_CONFIRMATION");
      await u.post(path + "/confirmations", {
        resolved: true,
        note: "模拟确认",
      });
      await u.post(path + "/evaluations", {
        rating: 5,
        note: "稳定性实验评价",
      });
      await checkRecord(item, "COMPLETED");
      save();
    }
    async function take(item, w) {
      await w.post(order(item.id) + "/acceptances");
      await finish(item, w);
    }
    stage("ui-reject-resubmit");
    await u.p.click('[data-building="' + far + '"]');
    await u.p.click('[data-room="' + room + '"]');
    await u.p.type("#create [name=title]", title("报修"));
    await u.p.select("#create [name=category]", "水务");
    await u.p.type("#create textarea", description);
    const bad = remember(
      await uiPost(u.p, "/work-orders", "#create button"),
      "reject",
      far,
      room,
      "水务",
    );
    await onDetail(u.p, bad.id, "#detail h2");
    await uiReview(bad, false);
    check(
      "reject-unclaimable",
      [403, 409].includes(
        await g.post(order(bad.id) + "/acceptances", null, null),
      ),
    );
    await u.p.click("#refresh");
    await onDetail(u.p, bad.id, "#resubmit");
    await u.p.click("#resubmit");
    check(
      "resubmit-prefill",
      (await u.p.$eval("#create textarea", (el) => el.value)) === description,
    );
    await u.p.type("#create [name=title]", " 补充重提");
    const A = remember(
      await uiPost(u.p, "/work-orders", "#create button"),
      "loose-far",
      far,
      room,
      "水务",
    );
    await onDetail(u.p, A.id, "#detail h2");
    await uiReview(A, true);
    stage("loose-race");
    const B = await create("loose-near", G, "水务", 1800);
    await compare("loose", g, A, B, [B.id, A.id]);
    const race = await Promise.all(
      [water, g].map((w) => w.post(order(B.id) + "/acceptances", null, null)),
    );
    r.race = { codes: race };
    const exclusive =
      race.filter((c) => c === 201).length === 1 &&
      race.every((c) => [201, 403, 409].includes(c));
    check("one-winner", exclusive);
    assert.ok(exclusive, "unexpected race outcome");
    const winner = [water, g][race.indexOf(201)];
    r.race.winner = winner.name;
    check(
      "single-active-order",
      (await winner.post(order(A.id) + "/acceptances", null, null)) === 409,
    );
    await finish(B, winner);
    stage("ui-claim-rework-evaluate");
    await g.p.click("#plan");
    const open = '[data-plan-id="' + A.id + '"]';
    await g.p.waitForSelector(open);
    check(
      "plan-location-title",
      await g.p.$eval(
        open,
        (b, tag, far) =>
          b.parentElement.textContent.includes(tag) &&
          b.parentElement.textContent.includes(far + " 号楼"),
        tag,
        far,
      ),
    );
    await g.p.click(open);
    await onDetail(g.p, A.id, "#accept");
    check("no-upload-before-claim", !(await g.p.$("#photo-form")));
    A.worker = "general";
    A.from = G;
    const path = order(A.id);
    for (const again of [false, true]) {
      await uiPost(g.p, path + "/acceptances", "#accept");
      await onDetail(g.p, A.id, "#complete");
      check("upload-while-active-" + again, !!(await g.p.$("#photo-form")));
      await g.p.type(
        "#complete textarea",
        again ? "模拟返修完成" : "模拟首次维修完成",
      );
      await uiPost(g.p, path + "/repair-records", "#complete button");
      await g.p.waitForSelector("#complete", { hidden: true });
      check(
        "ui-location-" + again,
        (await g.api("/auth/session")).building === far,
      );
      await u.p.click("#refresh");
      await onDetail(u.p, A.id, "#confirm");
      await u.p.type("#confirm textarea", again ? "恢复正常" : "模拟申请返修");
      await uiPost(
        u.p,
        path + "/confirmations",
        '#confirm button[value="' + (again ? "yes" : "no") + '"]',
      );
      if (!again) {
        await checkRecord(A, "ASSIGNED");
        await g.p.click("#refresh");
        await onDetail(g.p, A.id, "#accept");
      }
    }
    await onDetail(u.p, A.id, "#evaluate");
    await u.p.type("#evaluate textarea", "模拟评价");
    await uiPost(u.p, path + "/evaluations", "#evaluate button");
    await u.p.waitForSelector("#evaluate", { hidden: true });
    check(
      "repeat-evaluation",
      (await u.post(
        path + "/evaluations",
        { rating: 5, note: "模拟重复评价" },
        null,
      )) === 409,
    );
    const events = (await checkRecord(A, "COMPLETED")).events.map(
      (x) => x.action,
    );
    check(
      "ui-event-sequence",
      events.join(",") ===
        "CREATE,APPROVE,ACCEPT,COMPLETE,REWORK,ACCEPT,COMPLETE,CONFIRM,EVALUATE",
    );
    for (const [scenario, w, pos, offset, cat] of [
      ["tight", water, G, 6, "水务"],
      ["emergency", elec, E, 3, "电气"],
    ]) {
      stage(scenario);
      const destination = target(pos, offset);
      const remote = await create(
        scenario + "-far",
        destination,
        cat,
        scenario === "tight" ? travel(pos, destination) + 17 : 360,
        scenario === "emergency",
      );
      const near = await create(
        scenario + "-near",
        pos,
        cat,
        scenario === "tight" ? 420 : 180,
      );
      await compare(scenario, w, remote, near, [remote.id, near.id]);
      if (scenario === "tight") {
        const slack = r.plans
          .at(-1)
          .steps.find((s) => s.id === remote.id).slackMinutes;
        check("tight-buffer", slack >= 10 && slack < 15);
      }
      await take(remote, w);
      await take(near, w);
    }
    stage("return-and-audit");
    await take(await create("return", G, "水务", 300), g);
    for (const x of r.orders) {
      const final = await checkRecord(x, x === bad ? "REJECTED" : "COMPLETED");
      x.status = final.status;
      const actions = final.events.map((e) => e.action);
      check(
        "event-count-" + x.id,
        actions.filter((k) => k === "ACCEPT").length ===
          (x === bad ? 0 : x === A ? 2 : 1) &&
          actions.filter((k) => k === "EVALUATE").length ===
            (x === bad ? 0 : 1),
      );
    }
    r.endBuildings = await positions();
    check(
      "return-positions",
      JSON.stringify(r.startBuildings) === JSON.stringify(r.endBuildings),
    );
    const after = await m.api("/statistics");
    check(
      "count-delta",
      after.reduce((sum, x) => sum + x.total, 0) === beforeCount + 8,
    );
    check(
      "empty-queue",
      (await m.api("/dispatch-plan")).every((p) => !p.sequence.length),
    );
    check(
      "no-unfinished",
      after.every((x) => ["COMPLETED", "REJECTED"].includes(x.status)),
    );
    for (const who of Object.values(people))
      await who.api("/auth/session", "DELETE", null, 204);
    check("browser-and-http", !r.errors.length);
    r.status = r.checks.every((c) => c.pass) ? "passed" : "failed";
  } catch (e) {
    r.status = "interrupted";
    r.failure = e.name;
    throw e;
  } finally {
    r.finished = iso();
    r.timing = {
      measured: times.length,
      p50: pct(times, 0.5),
      p95: pct(times, 0.95),
      max: pct(times, 1),
      postP95: pct(postTimes, 0.95),
      planP95: pct(planTimes, 0.95),
    };
    save();
    console.log(tag, r.status, r.checks.length, r.http, r.timing);
    await browser.close();
  }
}
(async () => {
  for (let n = +from; n <= +to; n++) {
    await round(n);
    if (n < +to) await pause(1600);
  }
})().catch((err) => {
  console.error(
    err.message,
    err.stack
      .split("\n")
      .filter((s) => s.includes("live-stability.cjs"))
      .join("\n"),
  );
  process.exitCode = 1;
});
