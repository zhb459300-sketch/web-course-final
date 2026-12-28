const app = document.querySelector("#app");
const statuses = {
  PENDING_REVIEW: "待审核",
  PENDING_ASSIGNMENT: "待领取",
  ASSIGNED: "待接单",
  IN_PROGRESS: "维修中",
  PENDING_CONFIRMATION: "待确认",
  COMPLETED: "已完成",
  REJECTED: "已驳回",
};
const roles = {
  USER: "报修用户",
  MANAGER: "后勤调度",
  WORKER: "维修人员",
  ADMIN: "系统管理员",
};
const actions = {
  CREATE: "提交报修",
  APPROVE: "审核通过",
  REJECT: "审核驳回",
  ASSIGN: "派单",
  ACCEPT: "接单",
  COMPLETE: "维修完成",
  CONFIRM: "确认完成",
  REWORK: "申请返修",
  EVALUATE: "用户评价",
};
let token = "",
  me = null,
  selected = null,
  page = 1,
  archived = false,
  filter = "",
  rows = [];
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const date = (s) =>
  s ? new Date(s).toLocaleString("zh-CN", { hour12: false }) : "—";
function toast(message) {
  const t = document.querySelector("#toast");
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => t.classList.remove("show"), 4200);
}
async function api(path, method = "GET", body) {
  const options = { method, credentials: "same-origin", headers: {} };
  if (method !== "GET") {
    options.headers["X-CSRF-Token"] = token;
    if (body !== undefined) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
  }
  const res = await fetch("/api/v1" + path, options);
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("服务返回异常，请稍后重试");
  }
  if (!res.ok) {
    if (res.status === 401 && location.pathname === "/workspace") {
      location.href = "/login/user";
    }
    const error = new Error(data?.message || "请求失败");
    error.status = res.status;
    throw error;
  }
  return data;
}
function checkPhoto(file) {
  if (!file?.size) throw new Error("请选择非空的 JPEG 或 PNG 图片");
  if (file.size > 5 * 1024 * 1024)
    throw new Error("图片超过 5 MB，请压缩后再上传");
  if (
    file.type &&
    !["image/png", "image/jpeg", "image/jpg"].includes(file.type)
  )
    throw new Error("请先将图片转换为 JPEG 或 PNG 格式");
}

async function uploadPhoto(id, file, form) {
  checkPhoto(file);
  const data = new FormData();
  data.append("file", file);
  const status = document.createElement("div");
  status.className = "upload-status";
  status.setAttribute("role", "status");
  const label = document.createElement("span");
  label.textContent = "准备上传图片…";
  const meter = document.createElement("progress");
  meter.max = 100;
  meter.setAttribute("aria-label", "图片上传进度");
  status.append(label, meter);
  form.append(status);
  form.setAttribute("aria-busy", "true");
  const actions =
    form
      .closest("#detail")
      ?.querySelectorAll("#complete button:enabled, #confirm button:enabled") ||
    [];
  actions.forEach((button) => (button.disabled = true));
  try {
    return await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/v1/work-orders/${id}/attachments`);
      xhr.setRequestHeader("X-CSRF-Token", token);
      xhr.responseType = "json";
      xhr.timeout = 90000;
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable || !event.total) return;
        meter.value = Math.floor((event.loaded / event.total) * 100);
        label.textContent = `正在上传图片 · ${meter.value}%`;
      };
      xhr.upload.onload = () => {
        meter.removeAttribute("value");
        label.textContent = "图片已传输，正在处理…";
      };
      xhr.onload = () => {
        if (xhr.status === 201 && xhr.response?.id)
          return resolve(xhr.response);
        if (xhr.status === 401) location.href = "/login/user";
        reject(
          new Error(
            xhr.response?.message ||
              (xhr.status === 413
                ? "图片超过 5 MB，请压缩后再上传"
                : "上传失败，请稍后重试"),
          ),
        );
      };
      xhr.onerror =
        xhr.onabort =
        xhr.ontimeout =
          () =>
            reject(new Error("连接中断或超时，请查看工单图片后再决定是否补传"));
      xhr.send(data);
    });
  } finally {
    actions.forEach((button) => (button.disabled = false));
    form.removeAttribute("aria-busy");
    status.remove();
  }
}
function safe(handler) {
  return async (e) => {
    e?.preventDefault();
    const b =
      e?.submitter ||
      (e?.currentTarget?.matches("#accept, #plan") ? e.currentTarget : null);
    if (b) b.disabled = true;
    try {
      await handler(e);
    } catch (err) {
      toast(err.message);
    } finally {
      if (b) b.disabled = false;
    }
  };
}
function home() {
  setTimeout(() => {
    const section = document.createElement("section");
    section.className = "card";
    section.style.marginTop = "24px";
    section.innerHTML =
      '<h2>实验校园地图 · 15 栋楼</h2><p class="hint">3 行 × 5 列，上下左右相连；相邻楼栋等距，暂设通行 5 分钟。每栋 4 层，每层 5 间房。</p><div style="display:grid;grid-template-columns:repeat(5,1fr);gap:12px">' +
      Array.from(
        { length: 15 },
        (_, i) =>
          `<div class="notice" style="text-align:center;margin:0">${i + 1} 号楼</div>`,
      ).join("") +
      '</div><p class="hint">房间：101～105、201～205、301～305、401～405</p>';
    app.append(section);
  }, 0);
  app.innerHTML = `<section class="hero"><div><div class="eyebrow">A BETTER CAMPUS, TOGETHER</div><h1>校园的小问题，<br>一起<em>好好解决。</em></h1><p>从一盏不亮的灯，到一处漏水的龙头。让每一次报修有回应，让每一项维修有进展。</p><div class="actions"><a class="button" href="/login/user">我要报修 &nbsp; ↗</a><a class="button secondary" href="/login/logistics">后勤人员登录</a></div><p class="hint">手机提交 · 进度可查 · 结果可追溯</p></div><div class="scene" aria-label="校园楼宇示意图"><div class="label">OUR CAMPUS / 我们共同维护</div><div class="campus"><div class="building"><div class="windows"></div></div><div class="building"><div class="windows"></div></div><div class="building"><div class="windows"></div></div></div><div class="floating"><i class="dot"></i><div><b>每一份反馈，都在让校园变得更好。</b><br><span class="muted">从报修到完成，全流程协同服务</span></div></div></div></section><div class="section-head"><h2>把复杂留给系统，把方便留给你。</h2><span class="eyebrow">HOW IT WORKS</span></div><section class="cards"><article class="card"><span class="num">01 / 发现问题</span><h3>随手报修，清楚表达</h3><p>选择楼栋和故障类型，上传现场照片，快速提交维修需求。</p></article><article class="card"><span class="num">02 / 协同处理</span><h3>有序派单，就近服务</h3><p>优先保障截止时间，时间允许时就近安排，匹配专业维修人员。</p></article><article class="card"><span class="num">03 / 确认结果</span><h3>进度透明，放心交付</h3><p>查看维修记录，确认问题解决，留下你的使用评价。</p></article></section>`;
}
function login() {
  const portal = location.pathname.endsWith("/logistics")
    ? "logistics"
    : "user";
  const staff = portal === "logistics";
  app.innerHTML = `<div class="login-layout"><div class="login-copy"><div class="eyebrow">${staff ? "CAMPUS OPERATIONS" : "YOUR CAMPUS, YOUR CARE"}</div><h1>${staff ? "让每一张工单，<br>都有妥善的安排。" : "发现问题，<br>剩下的交给我们。"}</h1><p class="muted">${staff ? "面向后勤管理人员、维修人员与系统管理员。使用后勤账号进入对应工作台。" : "面向校园师生。登录后提交设施报修，随时了解处理进度。"}</p><a class="hint" href="/login/${staff ? "user" : "logistics"}">${staff ? "我是报修用户" : "我是后勤人员"} → 切换入口</a></div><form id="login-form" class="login-card"><div class="eyebrow">WELCOME BACK</div><h2>${staff ? "后勤登录" : "报修用户登录"}</h2><p class="hint">请使用管理员提供的账号登录</p><label for="username">账号</label><input id="username" name="username" autocomplete="username" required maxlength="60"><label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="100"><button class="full">登录工作台 →</button><p class="hint">为保护报修信息，请勿与他人共享账号。</p></form></div>`;
  document.querySelector("#login-form").onsubmit = safe(async (e) => {
    const f = new FormData(e.target);
    await api("/auth/" + portal + "/sessions", "POST", Object.fromEntries(f));
    location.href = "/workspace";
  });
}
async function workspace() {
  me = await api("/auth/session");
  const manager = ["ADMIN", "MANAGER"].includes(me.role);
  app.innerHTML = `<div class="workspace-top"><div><div class="eyebrow">SERVICE WORKSPACE / ${roles[me.role]}</div><h1>${esc(me.name)}，你好。</h1><span class="muted">${me.role === "USER" ? "每一个问题，都值得被认真对待。" : "从待办到完成，让校园服务有条不紊。"}</span></div><div class="actions" style="margin-top:0">${me.role === "USER" ? '<button id="new-order">＋ 提交报修</button>' : ""}${manager || me.role === "WORKER" ? '<button id="plan" class="secondary">查看推荐工单</button>' : ""}<button id="logout" class="secondary small">退出登录</button></div></div><div id="stats" class="stats"></div><div class="work-grid"><div><div class="toolbar"><select id="status" aria-label="筛选工单状态"><option value="">全部状态</option>${Object.entries(
    statuses,
  )
    .map(([k, v]) => `<option value="${k}">${v}</option>`)
    .join(
      "",
    )}</select><button id="refresh" class="secondary small">刷新</button><span class="hint">按紧急程度与截止时间排列</span></div><div id="orders" class="orders"></div><div class="pager"><button id="prev" class="secondary small">上一页</button><span id="page"></span><button id="next" class="secondary small">下一页</button></div></div><aside id="detail" class="detail"><div class="empty">选择一条工单，查看处理详情。</div></aside></div><dialog id="modal"></dialog>`;
  if (me.role === "ADMIN") {
    const retention = document.createElement("button");
    retention.id = "retention";
    retention.className = "secondary small";
    retention.textContent = "工单归档设置";
    retention.onclick = safe(retentionSettings);
    document.querySelector(".workspace-top .actions").prepend(retention);
    const b = document.createElement("button");
    b.textContent = "创建账号";
    b.className = "secondary";
    b.onclick = createAccount;
    document.querySelector(".workspace-top .actions").prepend(b);
  }
  const settings = document.createElement("button");
  settings.textContent = "账号设置";
  settings.className = "secondary small";
  settings.onclick = accountSettings;
  document.querySelector(".workspace-top .actions").append(settings);
  document.querySelector("#logout").onclick = safe(async () => {
    await api("/auth/session", "DELETE");
    location.href = "/";
  });
  document
    .querySelector("#new-order")
    ?.addEventListener("click", () => campusPicker());
  document.querySelector("#plan")?.addEventListener("click", safe(showPlan));
  const toolbar = document.querySelector(".toolbar");
  toolbar.insertAdjacentHTML(
    "afterbegin",
    `
    <select id="scope" aria-label="工单范围">
      <option value="current">当前工单</option>
      <option value="history">历史归档</option>
    </select>`,
  );
  document.querySelector("#scope").onchange = safe(async (e) => {
    resetScope(e.target.value === "history");
    await loadOrders();
  });
  document.querySelector("#refresh").onclick = safe(() =>
    refreshOrders(selected),
  );
  document.querySelector("#status").onchange = safe(async (e) => {
    filter = e.target.value;
    page = 1;
    await loadOrders();
  });
  document.querySelector("#prev").onclick = safe(async () => {
    if (page > 1) {
      page--;
      await loadOrders();
    }
  });
  document.querySelector("#next").onclick = safe(async () => {
    if (rows.length === 30) {
      page++;
      await loadOrders();
    }
  });
  await loadOrders();
  if (me.role === "USER") {
    const map = document.createElement("section");
    map.id = "campus-picker";
    document.querySelector(".work-grid").before(map);
    const mine = document.createElement("button");
    mine.textContent = "我的报修";
    mine.className = "secondary small";
    mine.onclick = () => {
      document.querySelector("#campus-picker").hidden = true;
      document.querySelector(".work-grid").hidden = false;
    };
    document.querySelector(".workspace-top .actions").prepend(mine);
    campusPicker();
  }
}
function resetScope(history) {
  archived = history;
  selected = null;
  document.querySelector("#detail").innerHTML =
    '<div class="empty">选择一条工单，查看处理详情。</div>';
  document.querySelector("#scope").value = archived ? "history" : "current";
  filter = document.querySelector("#status").value = "";
  page = 1;
  for (const option of document.querySelectorAll("#status option")) {
    option.hidden =
      archived && !["", "COMPLETED", "REJECTED"].includes(option.value);
  }
  document.querySelector(".toolbar .hint").textContent = archived
    ? "按结束时间从新到旧排列"
    : "按紧急程度与截止时间排列";
}
let listRequest = 0,
  detailRequest = 0;
// Filtering and paging must never re-render a form opened while statistics load.
async function loadOrders() {
  const request = ++listRequest;
  const result = await api(
    `/work-orders?page=${page}&size=30&status=${encodeURIComponent(filter)}&archived=${archived}`,
  );
  if (request !== listRequest) return;
  rows = result;
  document.querySelector("#page").textContent = "第 " + page + " 页";
  document.querySelector("#prev").disabled = page === 1;
  document.querySelector("#next").disabled = rows.length < 30;
  document.querySelector("#orders").innerHTML = rows.length
    ? rows
        .map(
          (w) =>
            `<article class="order ${selected === w.id ? "active" : ""}" data-id="${w.id}" tabindex="0" role="button"><div class="order-meta"><span>REPAIR / #${String(w.id).padStart(4, "0")}</span><span class="badge ${w.emergency ? "danger" : ""}">${w.emergency ? "紧急 · " : ""}${statuses[w.status] || esc(w.status)}</span></div><h3>${esc(w.title)}</h3><div class="order-meta"><span>${w.building} 号楼 · ${esc(w.category)} · ${esc(w.owner_name)}</span><span>截止 ${date(w.deadline_at)}</span></div></article>`,
        )
        .join("")
    : archived
      ? '<div class="empty">暂无符合条件的历史工单。</div>'
      : '<div class="empty">当前没有工单。<br><span class="hint">已结束较久的工单可在「历史归档」中查找。</span></div>';
  document.querySelectorAll("[data-id]").forEach((el) => {
    el.onclick = safe(() => detail(Number(el.dataset.id), true));
    el.onkeydown = (e) => {
      if (e.key === "Enter") el.click();
    };
  });
  if (["MANAGER", "ADMIN"].includes(me.role)) {
    const stats = await api("/statistics?archived=" + archived);
    if (request !== listRequest) return;
    document.querySelector("#stats").innerHTML = stats
      .map(
        (s) =>
          `<div class="stat">${statuses[s.status]}<strong>${s.total}</strong></div>`,
      )
      .join("");
  }
}
async function refreshOrders(id) {
  await Promise.all([loadOrders(), id && selected === id ? detail(id) : null]);
}
function modal(html) {
  const m = document.querySelector("#modal");
  m.innerHTML =
    html +
    '<div class="actions"><button id="close-modal" class="secondary small">关闭</button></div>';
  document.querySelector("#close-modal").onclick = () => m.close();
  m.showModal();
  return m;
}
function locationLabel(room) {
  return room?.endsWith("00") ? `${room[0]} 层楼道` : `${room || "未记录"} 室`;
}
function campusPicker(building) {
  const panel = document.querySelector("#campus-picker");
  panel.hidden = false;
  document.querySelector(".work-grid").hidden = true;
  if (!building) {
    panel.innerHTML =
      '<div class="section-head"><div><div class="eyebrow">SELECT A BUILDING</div><h2>选择报修楼栋</h2><p class="hint">先找到所在楼栋，再选择房间或楼道。</p></div></div><div class="campus-grid">' +
      Array.from(
        { length: 15 },
        (_, i) =>
          `<button class="building-tile" data-building="${i + 1}"><span class="eyebrow">BUILDING ${String(i + 1).padStart(2, "0")}</span><strong>${i + 1} 号楼</strong><span>4 层 · 20 间房</span></button>`,
      ).join("") +
      "</div>";
    panel
      .querySelectorAll("[data-building]")
      .forEach(
        (b) => (b.onclick = () => campusPicker(Number(b.dataset.building))),
      );
  } else {
    panel.innerHTML =
      `<div class="section-head"><div><div class="eyebrow">SELECT A LOCATION</div><h2>${building} 号楼 · 选择报修位置</h2></div><button id="back-buildings" class="secondary small">← 返回楼栋</button></div>` +
      Array.from(
        { length: 4 },
        (_, f) =>
          `<section class="card floor-card"><h3>${f + 1} 层</h3><div class="room-grid">${Array.from({ length: 5 }, (_, r) => `<button class="secondary" data-room="${f + 1}0${r + 1}">${f + 1}0${r + 1} 室</button>`).join("")}<button data-room="${f + 1}00">${f + 1} 层楼道</button></div></section>`,
      ).join("");
    panel.querySelector("#back-buildings").onclick = () => campusPicker();
    panel
      .querySelectorAll("[data-room]")
      .forEach((b) => (b.onclick = () => newOrder(building, b.dataset.room)));
  }
}
function newOrder(building, room, previous) {
  const m = modal(
    `<div class="eyebrow">NEW REPAIR</div><h2>提交设施报修</h2><form id="create"><label>故障标题</label><input name="title" maxlength="100" required placeholder="例如：走廊照明灯不亮"><div class="inline"><div><label>故障分类</label><select name="category"><option>电气</option><option>水务</option></select></div><div><label>所在楼栋</label><input name="building" type="number" min="1" max="15" value="1" required></div></div><label>房间（首位为楼层）</label><select name="room">${Array.from({ length: 4 }, (_, f) => Array.from({ length: 5 }, (_, r) => `<option>${f + 1}0${r + 1}</option>`).join("")).join("")}</select><label>详细描述</label><textarea name="description" required maxlength="2000"></textarea><label>现场图片（可选，PNG/JPEG，最大 5MB）</label><input name="photo" type="file" accept="image/png,image/jpeg"><p class="hint">如涉及漏电、火情等紧急危险，请同时联系学校应急值班人员。</p><button class="full">提交报修</button></form>`,
  );
  const buildingInput = document.querySelector("#create [name=building]");
  buildingInput.value = building;
  buildingInput.type = "hidden";
  buildingInput.parentElement.querySelector("label").textContent =
    `报修位置：${building} 号楼`;
  const roomInput = document.querySelector("#create [name=room]");
  roomInput.innerHTML = `<option value="${esc(room)}">${locationLabel(room)}</option>`;
  roomInput.setAttribute("aria-label", "已选择的报修位置");
  if (previous) {
    m.querySelector("h2").textContent = "修改后重新报修";
    const form = m.querySelector("#create");
    for (const key of ["title", "category", "description"])
      form.elements.namedItem(key).value = previous[key];
    form.querySelector("button").textContent = "提交为新工单";
    form.querySelector(".hint").textContent =
      "原工单将保留，图片需重新选择。如涉及紧急危险，请同时联系学校应急值班人员。";
  }
  document.querySelector("#create").onsubmit = safe(async (e) => {
    const f = new FormData(e.target);
    const photo = f.get("photo");
    if (photo?.name) checkPhoto(photo);
    const result = await api("/work-orders", "POST", {
      title: f.get("title"),
      description: f.get("description"),
      category: f.get("category"),
      building: Number(f.get("building")),
      room: f.get("room"),
    });
    resetScope(false);
    selected = result.id;
    document.querySelector("#campus-picker").hidden = true;
    document.querySelector(".work-grid").hidden = false;
    if (photo?.size) {
      try {
        await uploadPhoto(result.id, photo, e.target);
      } catch (err) {
        toast("工单已创建，图片上传失败：" + err.message);
        m.close();
        await refreshOrders(result.id);
        return;
      }
    }
    m.close();
    toast("报修已提交");
    await refreshOrders(result.id);
  });
}
function hasReviewDraft() {
  const form = document.querySelector("#review");
  return (
    form &&
    Array.from(form.querySelectorAll("input, textarea")).some((field) =>
      field.type === "checkbox"
        ? field.checked !== field.defaultChecked
        : field.value !== field.defaultValue,
    )
  );
}
async function detail(id, reveal = false) {
  const panel = document.querySelector("#detail");
  if (selected === id && hasReviewDraft()) {
    if (reveal) panel.scrollIntoView({ block: "nearest" });
    return;
  }
  const request = ++detailRequest;
  if (selected !== id) panel.textContent = "正在加载工单…";
  selected = id;
  // Check again after the network round trip: the reviewer may have started typing.
  const canRender = () =>
    request === detailRequest && selected === id && !hasReviewDraft();
  let w;
  try {
    w = await api("/work-orders/" + id);
  } catch (err) {
    if (!canRender()) return;
    selected = null;
    document.querySelector("#detail").textContent = [403, 404].includes(
      err.status,
    )
      ? "工单已不可查看，请刷新列表。"
      : "加载失败，请重新选择工单。";
    throw err;
  }
  if (!canRender()) return;
  document
    .querySelectorAll("[data-id]")
    .forEach((el) =>
      el.classList.toggle("active", Number(el.dataset.id) === id),
    );
  const manager = ["ADMIN", "MANAGER"].includes(me.role);
  const canUpload =
    (me.role === "USER" && !["COMPLETED", "REJECTED"].includes(w.status)) ||
    (me.role === "WORKER" &&
      w.status === "IN_PROGRESS" &&
      w.assignee_id === me.id);
  let controls = "";
  if (me.role === "USER" && w.status === "REJECTED")
    controls = '<button id="resubmit">修改后重新报修</button>';
  if (manager && w.status === "PENDING_REVIEW") {
    controls = `<form id="review"><h3>审核与时限设置</h3><label>完成截止时间</label><input name="deadline" type="datetime-local" required value="${localTime(new Date(Date.now() + 24 * 3600e3))}"><label>预计维修时长（分钟）</label><input name="minutes" type="number" min="1" max="480" value="30" required><label><input name="emergency" type="checkbox"> 安全紧急故障（同时人工协调）</label><label>审核说明</label><textarea name="note" maxlength="2000" required>信息完整，安排维修。</textarea><div class="actions"><button name="approve" value="yes">审核通过</button><button name="approve" value="no" class="secondary">驳回</button></div></form>`;
  }
  if (
    me.role === "WORKER" &&
    ["PENDING_ASSIGNMENT", "ASSIGNED"].includes(w.status)
  )
    controls = '<button id="accept">接单并开始维修</button>';
  if (me.role === "WORKER" && w.status === "IN_PROGRESS")
    controls =
      '<form id="complete"><h3>提交维修结果</h3><textarea name="note" required maxlength="2000" placeholder="记录原因与处理方式"></textarea><button class="full">维修完成，提交确认</button></form>';
  if (me.role === "USER" && w.status === "PENDING_CONFIRMATION")
    controls =
      '<form id="confirm"><h3>维修结果确认</h3><textarea name="note" required maxlength="2000" placeholder="请描述实际结果"></textarea><div class="actions"><button name="resolved" value="yes">问题已解决</button><button name="resolved" value="no" class="secondary">申请返修</button></div></form>';
  if (
    me.role === "USER" &&
    w.status === "COMPLETED" &&
    !w.events.some((e) => e.action === "EVALUATE")
  )
    controls =
      '<form id="evaluate"><h3>服务评价</h3><select name="rating"><option value="5">5 星 · 非常满意</option><option value="4">4 星 · 满意</option><option value="3">3 星 · 一般</option><option value="2">2 星 · 待改进</option><option value="1">1 星 · 不满意</option></select><textarea name="note" required maxlength="1000" placeholder="说说你的感受"></textarea><button class="full">提交评价</button></form>';
  document.querySelector("#detail").innerHTML =
    `<div class="order-meta"><span>工单 #${id}</span><span class="badge">${statuses[w.status]}</span></div><h2>${esc(w.title)}</h2><p class="description">${esc(w.description)}</p><dl><dt>设施位置</dt><dd>${w.building} 号楼 · ${locationLabel(w.room)} / ${esc(w.category)}</dd><dt>完成截止</dt><dd>${date(w.deadline_at)}${w.status === "PENDING_REVIEW" ? "（待审核）" : ""}</dd><dt>预计维修</dt><dd>${w.duration_minutes} 分钟</dd><dt>提交时间</dt><dd>${date(w.created_at)}</dd></dl>${w.emergency ? '<div class="notice error">安全紧急工单，请后勤同步人工协调。</div>' : ""}<div class="photos">${w.attachments.map((a) => `<a href="/api/v1/attachments/${a.id}" target="_blank" rel="noopener"><img alt="工单现场图片" loading="lazy" decoding="async" src="/api/v1/attachments/${a.id}"></a>`).join("")}</div>${canUpload ? '<form id="photo-form"><label>补充现场 / 维修图片（PNG/JPEG，最大 5 MB）</label><input name="file" type="file" required accept="image/png,image/jpeg"><button class="secondary small" style="margin-top:8px">上传图片</button></form>' : ""}${controls ? "<section>" + controls + "</section>" : ""}<section><h3>处理时间线</h3>${w.events.map((e) => `<div class="event"><b>${actions[e.action] || esc(e.action)} · ${esc(e.actor_name)}</b><p>${esc(e.note)}</p><time>${date(e.created_at)}</time></div>`).join("")}</section>`;
  if (reveal)
    document.querySelector("#detail").scrollIntoView({ block: "nearest" });
  document
    .querySelector("#resubmit")
    ?.addEventListener("click", () => newOrder(w.building, w.room, w));
  const submit = (selector, action, body) => {
    const form = document.querySelector(selector);
    if (form)
      form.onsubmit = safe(async (e) => {
        await api(
          `/work-orders/${id}/${action}`,
          "POST",
          body(new FormData(e.target), e.submitter),
        );
        if (selector === "#review") form.remove();
        if (action === "repair-records") me.building = w.building;
        toast("操作成功");
        await refreshOrders(id);
      });
  };
  submit("#review", "reviews", (f, b) => ({
    approved: b.value === "yes",
    deadlineAt: new Date(f.get("deadline")).toISOString(),
    durationMinutes: Number(f.get("minutes")),
    emergency: f.get("emergency") === "on",
    note: f.get("note"),
  }));
  submit("#complete", "repair-records", (f) => ({ note: f.get("note") }));
  submit("#confirm", "confirmations", (f, b) => ({
    resolved: b.value === "yes",
    note: f.get("note"),
  }));
  submit("#evaluate", "evaluations", (f) => ({
    rating: Number(f.get("rating")),
    note: f.get("note"),
  }));
  document.querySelector("#accept")?.addEventListener(
    "click",
    safe(async () => {
      try {
        await api(`/work-orders/${id}/acceptances`, "POST");
      } catch (err) {
        if (![403, 404, 409].includes(err.status)) throw err;
        if (selected === id && err.status !== 409) {
          selected = null;
          document.querySelector("#detail").textContent =
            "工单已不可领取，请选择其他工单。";
        }
        await refreshOrders(id);
        throw err;
      }
      toast("已接单，请在维修完成后提交结果");
      await refreshOrders(id);
    }),
  );
  const pf = document.querySelector("#photo-form");
  if (pf)
    pf.onsubmit = safe(async (e) => {
      const input = pf.elements.namedItem("file");
      const file = input.files[0];
      if (pf.hasAttribute("aria-busy")) return;
      const uploaded = await uploadPhoto(id, file, pf);
      toast("图片已上传");
      // Keep notes, focus and any newly chosen file intact while a photo is in flight.
      if (selected !== id || !pf.isConnected) return;
      const link = document.createElement("a");
      link.href = "/api/v1/attachments/" + encodeURIComponent(uploaded.id);
      link.target = "_blank";
      link.rel = "noopener";
      const image = document.createElement("img");
      image.src = link.href;
      image.alt = "工单现场图片";
      link.append(image);
      panel.querySelector(".photos").append(link);
      if (input.files[0] === file) pf.reset();
    });
}
function localTime(d) {
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
async function showPlan() {
  const plans = await api("/dispatch-plan");
  // Resolve titles and locations in batches without changing the server's order.
  const ids = new Set(plans.flatMap((p) => p.sequence.map((s) => s.id)));
  const pending = new Map();
  for (let n = 1; n <= Math.ceil(ids.size / 100); n++) {
    const batch = await api(
      `/work-orders?page=${n}&size=100&status=PENDING_ASSIGNMENT`,
    );
    for (const w of batch) pending.set(w.id, w);
    if (batch.length < 100) break;
  }
  function step(s) {
    const w = pending.get(s.id);
    if (!w) return `<li>工单 #${s.id} · 状态已变化，请重新查看推荐</li>`;
    return `<li style="overflow-wrap:anywhere"><b>#${s.id} · ${esc(w.title)}</b><br>
      ${w.building} 号楼 · ${esc(locationLabel(w.room))} · ${esc(w.category)}${w.emergency ? " · 紧急" : ""}<br>
      预计完成 ${date(s.finish)}<br>路程 ${s.travelMinutes} 分钟 / 余量 ${s.slackMinutes} 分钟 ${s.slackMinutes < 10 ? "⚠ 需要后勤协调" : ""}<br>
      <button class="secondary small" data-plan-id="${s.id}">查看工单</button></li>`;
  }
  const m = modal(
    '<div class="eyebrow">EDF + NEARBY</div><h2>推荐接单顺序</h2>' +
      (me.role === "WORKER"
        ? `<p>当前记录位置 · ${me.building} 号楼</p>`
        : "") +
      '<p class="hint">紧急故障优先，其余按截止时间安排。时间充足时优先就近维修。维修人员可在详情中接单。</p>' +
      plans
        .map(
          (p) =>
            `<h3>${esc(p.name)}</h3>${p.sequence.length ? '<ol class="plan-list">' + p.sequence.map(step).join("") + "</ol>" : '<p class="hint">暂无匹配的待领取工单。</p>'}`,
        )
        .join(""),
  );
  for (const b of m.querySelectorAll("[data-plan-id]"))
    b.onclick = safe(async () => {
      m.close();
      if (archived) {
        resetScope(false);
        await loadOrders();
      }
      await detail(Number(b.dataset.planId), true);
    });
}
async function retentionSettings() {
  const settings = await api("/order-retention");
  const m = modal(`
    <h2>工单归档设置</h2>
    <p>工单结束后，在当前列表保留以下天数。到期后可在「历史归档」中查看。</p>
    <form id="retention-form">
      <div class="inline">
        <div><label for="completed-days">确认完成后（天）</label>
        <input id="completed-days" name="completedDays" type="number" min="1" max="3650" required value="${settings.completedDays}"></div>
        <div><label for="rejected-days">审核驳回后（天）</label>
        <input id="rejected-days" name="rejectedDays" type="number" min="1" max="3650" required value="${settings.rejectedDays}"></div>
      </div>
      <p class="hint">可设 1 至 3650 天。未结束的工单不受影响。调长天数可让符合条件的历史工单回到当前列表。</p>
      <div class="notice" id="retention-preview" role="status"></div>
      <p class="hint">保存后立即生效，工单、图片、评价和处理记录均保留。</p>
      <div class="actions"><button type="button" class="secondary" id="preview">预览归档数量</button>
      <button id="save-retention" disabled>保存设置</button></div>
    </form>`);
  const form = m.querySelector("#retention-form");
  const summary = form.querySelector("#retention-preview");
  const save = form.querySelector("#save-retention");
  const values = () => ({
    completedDays: form.elements.completedDays.valueAsNumber,
    rejectedDays: form.elements.rejectedDays.valueAsNumber,
  });
  let preview;
  function show(data, label) {
    preview = data;
    summary.textContent = `${label}共 ${data.archivedCompleted + data.archivedRejected} 单，其中已完成 ${data.archivedCompleted} 单，已驳回 ${data.archivedRejected} 单。`;
  }
  show(settings, "当前归档");
  form.oninput = () => {
    preview = null;
    save.disabled = true;
    summary.textContent = "请先预览新设置下的归档数量。";
  };
  form.querySelector("#preview").onclick = safe(async () => {
    if (!form.reportValidity()) return;
    const params = new URLSearchParams(values());
    try {
      const data = await api("/order-retention?" + params);
      if (params.toString() !== new URLSearchParams(values()).toString())
        return;
      show(data, "保存后预计归档");
      save.disabled = false;
    } catch (error) {
      summary.textContent = error.message;
    }
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = values();
    if (
      save.disabled ||
      !preview ||
      body.completedDays !== preview.completedDays ||
      body.rejectedDays !== preview.rejectedDays
    )
      return;
    save.disabled = true;
    try {
      await api("/order-retention", "PUT", body);
    } catch (error) {
      summary.textContent = error.message;
      save.disabled = !preview;
      return;
    }
    m.close();
    resetScope(archived);
    toast("归档设置已保存");
    await safe(loadOrders)();
  };
}
try {
  token = (await api("/auth/csrf")).token;
  if (location.pathname === "/workspace") await workspace();
  else if (location.pathname.startsWith("/login/")) login();
  else home();
} catch (err) {
  app.innerHTML =
    '<div class="empty">服务暂时不可用，请检查后端及数据库后刷新页面。</div>';
  toast(err.message);
}

function createAccount() {
  const m = modal(
    `<div class="eyebrow">ACCOUNT MANAGEMENT</div><h2>创建账号</h2><form id="account-form"><label>账号（3～60 位字母、数字、下划线或连字符）</label><input name="username" pattern="[a-zA-Z0-9_-]{3,60}" required><label>姓名</label><input name="name" maxlength="80" required><label>初始密码（12～72 字符）</label><input name="password" type="password" minlength="12" maxlength="72" required autocomplete="new-password"><label>角色</label><select name="role"><option value="USER">报修用户</option><option value="WORKER">维修人员</option><option value="MANAGER">后勤调度</option><option value="ADMIN">管理员</option></select><label>维修技能（仅维修人员生效）</label><select name="skill"><option>电气</option><option>水务</option><option>综合</option></select><label>初始位置楼栋</label><input name="building" type="number" min="1" max="15" value="1" required><button class="full">创建账号</button></form>`,
  );
  document.querySelector("#account-form").onsubmit = safe(async (e) => {
    const body = Object.fromEntries(new FormData(e.target));
    body.building = Number(body.building);
    await api("/accounts", "POST", body);
    m.close();
    toast("账号已创建，请安全地告知使用者");
  });
}

function accountSettings() {
  const m = modal(
    `<h2 id="settings-title">账号设置</h2><p class="hint">修改后请重新登录。</p><form id="account-settings"><label for="settings-user">登录账号</label><input id="settings-user" name="username" value="${esc(me.username)}" pattern="[a-zA-Z0-9_-]{3,60}" maxlength="60" required autocomplete="username"><p class="hint">3～60 位字母、数字、下划线或连字符</p><label for="settings-current">原密码</label><input id="settings-current" name="currentPassword" type="password" required maxlength="100" autocomplete="current-password"><label for="settings-new">新密码</label><input id="settings-new" name="newPassword" type="password" minlength="6" maxlength="72" autocomplete="new-password" placeholder="不修改密码则留空"><label for="settings-confirm">确认新密码</label><input id="settings-confirm" name="confirmPassword" type="password" maxlength="72" autocomplete="new-password"><p id="settings-error" role="alert" class="hint" style="color:var(--red)"></p><button class="full">保存修改</button></form>`,
  );
  m.setAttribute("aria-labelledby", "settings-title");
  document.querySelector("#account-settings").onsubmit = safe(async (e) => {
    const f = Object.fromEntries(new FormData(e.target));
    const error = document.querySelector("#settings-error");
    error.textContent = "";
    if (f.newPassword !== f.confirmPassword) {
      error.textContent = "两次输入的新密码不一致";
      return;
    }
    if (f.username === me.username && !f.newPassword) {
      error.textContent = "请修改账号或填写新密码";
      return;
    }
    const portal = me.role === "USER" ? "user" : "logistics";
    try {
      await api("/accounts/me/credentials", "PATCH", {
        username: f.username,
        currentPassword: f.currentPassword,
        newPassword: f.newPassword,
      });
    } catch (err) {
      error.textContent = err.message;
      return;
    }
    location.href = "/login/" + portal;
  });
}
