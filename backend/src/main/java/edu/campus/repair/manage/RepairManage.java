package edu.campus.repair.manage;

import edu.campus.repair.data.dao.RepairDao;
import jakarta.annotation.PostConstruct;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RepairManage {
  @Transactional
  public void changeCredentials(
      Map<String, Object> actor, String username, String currentPassword, String newPassword) {
    var locked = dao.lockAccount(number(actor, "id"));
    if (!passwords.matches(currentPassword, (String) locked.get("password_hash")))
      throw fail(HttpStatus.BAD_REQUEST, "原密码不正确");
    var duplicate = dao.findAccountIdByUsername(username);
    if (duplicate != null && number(duplicate, "id") != number(actor, "id"))
      throw fail(HttpStatus.CONFLICT, "该账号已被使用");
    if (!newPassword.isEmpty()
        && (newPassword.length() < 6
            || newPassword.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72
            || newPassword.isBlank())) throw fail(HttpStatus.BAD_REQUEST, "新密码须为至少6个字符且不超过72字节");
    try {
      dao.updateCredentials(
          number(actor, "id"),
          username,
          newPassword.isEmpty()
              ? (String) locked.get("password_hash")
              : passwords.encode(newPassword));
    } catch (org.springframework.dao.DuplicateKeyException e) {
      throw fail(HttpStatus.CONFLICT, "该账号已被使用");
    }
  }

  private final RepairDao dao;
  private final SchedulingManage scheduler;
  private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder();

  @Value("${app.seed-demo}")
  boolean seed;

  @Value("${app.demo-password}")
  String demoPassword;

  public RepairManage(RepairDao dao, SchedulingManage scheduler) {
    this.dao = dao;
    this.scheduler = scheduler;
  }

  public static ResponseStatusException fail(HttpStatus status, String message) {
    return new ResponseStatusException(status, message);
  }

  public static long number(Map<String, Object> m, String key) {
    return ((Number) m.get(key)).longValue();
  }

  public static Instant instant(Object value) {
    return ((Timestamp) value).toInstant();
  }

  public static void role(Map<String, Object> actor, String... allowed) {
    if (actor == null) throw fail(HttpStatus.UNAUTHORIZED, "请先登录");
    if (!Arrays.asList(allowed).contains(actor.get("role")))
      throw fail(HttpStatus.FORBIDDEN, "当前角色无权操作");
  }

  @PostConstruct
  public void seed() {
    dao.ensureRoomColumn();
    if (!seed) return;
    if (demoPassword.length() < 12)
      throw new IllegalStateException("DEMO_PASSWORD must contain at least 12 characters");
    for (String[] a :
        new String[][] {
          {"student", "演示报修用户", "USER", "", "1"},
          {"logistics", "后勤调度员", "MANAGER", "", "1"},
          {"electrician", "电气维修员", "WORKER", "电气", "1"},
          {"general", "综合维修员", "WORKER", "综合", "8"},
          {"plumber", "水务维修员", "WORKER", "水务", "2"},
          {"admin", "系统管理员", "ADMIN", "", "1"}
        }) {
      if (dao.findAccountIdByUsername(a[0]) == null)
        dao.seedAccount(
            a[0], passwords.encode(demoPassword), a[1], a[2], a[3], Integer.parseInt(a[4]));
    }
  }

  public Map<String, Object> login(String username, String password, String portal) {
    var account = dao.findAccountByUsername(username);
    if (account == null || !passwords.matches(password, (String) account.get("password_hash")))
      throw fail(HttpStatus.UNAUTHORIZED, "账号或密码错误");
    boolean user = "USER".equals(account.get("role"));
    if (user != portal.equals("user")) throw fail(HttpStatus.FORBIDDEN, "请使用对应的登录入口");
    account.remove("password_hash");
    return account;
  }

  public Map<String, Object> account(long id) {
    return dao.findPublicAccount(id);
  }

  @Transactional
  public long createAccount(
      Map<String, Object> actor,
      String username,
      String password,
      String name,
      String role,
      String skill,
      int building) {
    role(actor, "ADMIN");
    if (!Set.of("USER", "MANAGER", "WORKER", "ADMIN").contains(role)
        || ("WORKER".equals(role) && !Set.of("电气", "水务", "综合").contains(skill)))
      throw fail(HttpStatus.BAD_REQUEST, "角色或维修技能无效");
    if (dao.findAccountIdByUsername(username) != null) throw fail(HttpStatus.CONFLICT, "账号已存在");
    return dao.insertAccount(username, passwords.encode(password), name, role, skill, building);
  }

  public List<Map<String, Object>> workers(Map<String, Object> actor) {
    role(actor, "MANAGER", "ADMIN");
    return dao.listPublicWorkers();
  }

  private Map<String, Object> raw(long id, boolean lock) {
    var order = dao.findOrder(id, lock);
    if (order == null) throw fail(HttpStatus.NOT_FOUND, "工单不存在");
    return order;
  }

  public Map<String, Object> accessible(long id, Map<String, Object> actor) {
    if (actor == null) throw fail(HttpStatus.UNAUTHORIZED, "请先登录");
    var order = raw(id, false);
    String role = (String) actor.get("role");
    if (role.equals("USER") && number(order, "owner_id") != number(actor, "id"))
      throw fail(HttpStatus.FORBIDDEN, "无权查看此工单");
    if (role.equals("WORKER")
        && !Objects.equals(order.get("assignee_id"), actor.get("id"))
        && !("PENDING_ASSIGNMENT".equals(order.get("status"))
            && order.get("assignee_id") == null
            && ("综合".equals(actor.get("skill"))
                || actor.get("skill").equals(order.get("category")))))
      throw fail(HttpStatus.FORBIDDEN, "无权查看此工单");
    return order;
  }

  public List<Map<String, Object>> orders(
      Map<String, Object> actor, int page, int size, String status, boolean archived) {
    if (actor == null) throw fail(HttpStatus.UNAUTHORIZED, "请先登录");
    return dao.listOrders(
        "USER".equals(actor.get("role")) ? number(actor, "id") : null,
        "WORKER".equals(actor.get("role")) ? number(actor, "id") : null,
        status,
        page,
        size,
        retention().cutoffs(),
        archived);
  }

  public Map<String, Object> detail(long id, Map<String, Object> actor) {
    var order = accessible(id, actor);
    order.put("events", dao.listEvents(id));
    order.put("attachments", dao.listAttachments(id));
    return order;
  }

  private void event(long id, Map<String, Object> actor, String action, String note) {
    dao.insertEvent(id, actor.get("id"), action, note);
  }

  @Transactional
  public long create(
      Map<String, Object> actor,
      String title,
      String description,
      String category,
      int building,
      String room) {
    role(actor, "USER");
    if (building < 1 || building > 15 || room == null || !room.matches("[1-4]0[0-5]"))
      throw fail(HttpStatus.BAD_REQUEST, "楼栋或房间无效");
    if (!Set.of("电气", "水务").contains(category)) throw fail(HttpStatus.BAD_REQUEST, "故障分类无效");
    long id =
        dao.insertOrder(
            actor.get("id"),
            title,
            description,
            category,
            building,
            room,
            Timestamp.from(Instant.now().plusSeconds(24 * 3600)));
    event(id, actor, "CREATE", "提交报修；截止时间待后勤审核确认");
    return id;
  }

  @Transactional
  public void review(
      long id,
      Map<String, Object> actor,
      boolean approved,
      Instant deadline,
      int minutes,
      boolean emergency,
      String note) {
    role(actor, "MANAGER", "ADMIN");
    var w = raw(id, true);
    expect(w, "PENDING_REVIEW");
    if (approved
        && (deadline == null || !deadline.isAfter(Instant.now()) || minutes < 1 || minutes > 480))
      throw fail(HttpStatus.BAD_REQUEST, "请设置未来的截止时间和 1～480 分钟预计工时");
    dao.updateOrderState1(
        approved ? "PENDING_ASSIGNMENT" : "REJECTED",
        approved ? Timestamp.from(deadline) : w.get("deadline_at"),
        approved ? minutes : w.get("duration_minutes"),
        emergency,
        id);
    event(id, actor, approved ? "APPROVE" : "REJECT", note);
  }

  private void expect(Map<String, Object> w, String state) {
    if (!state.equals(w.get("status"))) throw fail(HttpStatus.CONFLICT, "工单状态已变化，请刷新后重试");
  }

  private SchedulingManage.Job job(Map<String, Object> w) {
    return new SchedulingManage.Job(
        number(w, "id"),
        instant(w.get("deadline_at")),
        ((Number) w.get("duration_minutes")).intValue(),
        ((Number) w.get("building")).intValue(),
        Boolean.TRUE.equals(w.get("emergency")));
  }

  private Map<String, Object> suggestion(Map<String, Object> w, Map<String, Object> worker) {
    var queue = dao.assignedQueue(worker.get("id"));
    Instant available = Instant.now();
    int location = ((Number) worker.get("building")).intValue();
    List<SchedulingManage.Job> waiting = new ArrayList<>();
    // An active repair is not interrupted. Existing assigned jobs remain in committed EDF order.
    for (var q : queue)
      if ("IN_PROGRESS".equals(q.get("status"))) {
        available = available.plusSeconds(((Number) q.get("duration_minutes")).longValue() * 60);
        location = ((Number) q.get("building")).intValue();
      }
    for (var q : queue) if ("ASSIGNED".equals(q.get("status"))) waiting.add(job(q));
    // New tasks are appended to existing commitments; EDF/nearby ordering is applied to pending
    // recommendations.
    var committed = scheduler.simulate(waiting, available, location);
    if (!committed.isEmpty()) {
      available = committed.get(committed.size() - 1).finish();
      location = waiting.get(waiting.size() - 1).building();
    }
    var step = scheduler.simulate(List.of(job(w)), available, location).get(0);
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("workerId", worker.get("id"));
    out.put("name", worker.get("name"));
    out.put("finish", step.finish());
    out.put("slackMinutes", step.slackMinutes());
    out.put("travelMinutes", step.travelMinutes());
    out.put(
        "safe",
        step.slackMinutes() >= 10 && committed.stream().allMatch(s -> s.slackMinutes() >= 10));
    out.put("reason", "技能匹配；保留已接任务；含路程和预计工时；安全缓冲 10 分钟");
    return out;
  }

  public List<Map<String, Object>> suggestions(long id, Map<String, Object> actor) {
    role(actor, "MANAGER", "ADMIN");
    var w = raw(id, false);
    expect(w, "PENDING_ASSIGNMENT");
    var list = new ArrayList<Map<String, Object>>();
    for (var worker : dao.findWorkersBySkill(w.get("category"))) list.add(suggestion(w, worker));
    list.sort(
        Comparator.<Map<String, Object>, Boolean>comparing(x -> (Boolean) x.get("safe"))
            .reversed()
            .thenComparingLong(x -> ((Number) x.get("travelMinutes")).longValue()));
    return list;
  }

  public List<Map<String, Object>> dispatchPlan(Map<String, Object> actor) {
    role(actor, "MANAGER", "ADMIN", "WORKER");
    List<Map<String, Object>> out = new ArrayList<>();
    for (var worker : dao.listWorkers()) {
      if ("WORKER".equals(actor.get("role")) && number(worker, "id") != number(actor, "id"))
        continue;
      var pending = dao.pendingBySkill(worker.get("skill"), worker.get("skill"));
      var active = dao.committedQueue(worker.get("id"));
      Instant start = Instant.now();
      int loc = ((Number) worker.get("building")).intValue();
      for (var task : active) {
        start =
            start.plusSeconds(
                (scheduler.travel(loc, ((Number) task.get("building")).intValue())
                        + ((Number) task.get("duration_minutes")).intValue())
                    * 60L);
        loc = ((Number) task.get("building")).intValue();
      }
      var sequence = scheduler.plan(pending.stream().map(this::job).toList(), start, loc);
      out.add(
          Map.of(
              "workerId",
              worker.get("id"),
              "name",
              worker.get("name"),
              "sequence",
              scheduler.simulate(sequence, start, loc),
              "note",
              "建议顺序；不修改已分配任务；正式派单时重新校验"));
    }
    return out;
  }

  @Transactional
  public void assign(long id, Map<String, Object> actor, long workerId) {
    role(actor, "MANAGER", "ADMIN");
    var worker = dao.lockAccount(workerId);
    if (worker == null || !"WORKER".equals(worker.get("role")))
      throw fail(HttpStatus.BAD_REQUEST, "维修人员无效");
    var w = raw(id, true);
    expect(w, "PENDING_ASSIGNMENT");
    if (!"综合".equals(worker.get("skill")) && !worker.get("skill").equals(w.get("category")))
      throw fail(HttpStatus.BAD_REQUEST, "维修技能不匹配");
    var advice = suggestion(w, worker);
    if (!Boolean.TRUE.equals(advice.get("safe")))
      throw fail(HttpStatus.CONFLICT, "此安排缺少安全缓冲，请后勤协调人员或重新审核时限");
    dao.updateOrderState2(workerId, id);
    event(
        id,
        actor,
        "ASSIGN",
        worker.get("name")
            + "；预计完成 "
            + advice.get("finish")
            + "；余量 "
            + advice.get("slackMinutes")
            + " 分钟");
  }

  @Transactional
  public void accept(long id, Map<String, Object> actor) {
    role(actor, "WORKER");
    dao.lockAccountId(actor.get("id"));
    var w = raw(id, true);
    if ("PENDING_ASSIGNMENT".equals(w.get("status")) && w.get("assignee_id") == null) {
      if (!"综合".equals(actor.get("skill")) && !actor.get("skill").equals(w.get("category")))
        throw fail(HttpStatus.FORBIDDEN, "维修技能不匹配");
    } else {
      accessible(id, actor);
      expect(w, "ASSIGNED");
    }
    if (dao.findActiveOrder(actor.get("id")) != null)
      throw fail(HttpStatus.CONFLICT, "请先完成当前正在维修的工单");
    dao.claimOrder(actor.get("id"), id);
    event(id, actor, "ACCEPT", "维修人员接单");
  }

  @Transactional
  public void complete(long id, Map<String, Object> actor, String note) {
    role(actor, "WORKER");
    var w = raw(id, true);
    accessible(id, actor);
    expect(w, "IN_PROGRESS");
    dao.updateOrderState4(id);
    dao.updateWorkerLocation(w.get("building"), actor.get("id"));
    event(id, actor, "COMPLETE", note);
  }

  @Transactional
  public void confirm(long id, Map<String, Object> actor, boolean resolved, String note) {
    role(actor, "USER");
    var w = raw(id, true);
    accessible(id, actor);
    expect(w, "PENDING_CONFIRMATION");
    // Rework re-enters the queue and does not interrupt another active repair.
    dao.updateOrderState5(resolved ? "COMPLETED" : "ASSIGNED", id);
    event(id, actor, resolved ? "CONFIRM" : "REWORK", note);
  }

  @Transactional
  public void evaluate(long id, Map<String, Object> actor, int rating, String note) {
    role(actor, "USER");
    var w = raw(id, true);
    accessible(id, actor);
    expect(w, "COMPLETED");
    if (dao.findEvaluation(id) != null) throw fail(HttpStatus.CONFLICT, "已提交评价");
    event(id, actor, "EVALUATE", rating + " 星：" + note);
  }

  public List<Map<String, Object>> stats(Map<String, Object> actor, boolean archived) {
    role(actor, "MANAGER", "ADMIN");
    return dao.countByStatus(retention().cutoffs(), archived);
  }

  private record Retention(int completedDays, int rejectedDays) {
    Retention {
      if (completedDays < 1 || completedDays > 3650 || rejectedDays < 1 || rejectedDays > 3650)
        throw fail(HttpStatus.BAD_REQUEST, "保留期限须为 1 至 3650 天");
    }

    RepairDao.Cutoffs cutoffs() {
      Instant now = Instant.now();
      return new RepairDao.Cutoffs(
          Timestamp.from(now.minus(Duration.ofDays(completedDays))),
          Timestamp.from(now.minus(Duration.ofDays(rejectedDays))));
    }
  }

  private Retention retention() {
    var row = dao.retention();
    return new Retention((int) number(row, "completed_days"), (int) number(row, "rejected_days"));
  }

  public Map<String, Object> previewRetention(
      Map<String, Object> actor, Integer completedDays, Integer rejectedDays) {
    role(actor, "ADMIN");
    var saved = retention();
    var proposed =
        new Retention(
            completedDays == null ? saved.completedDays() : completedDays,
            rejectedDays == null ? saved.rejectedDays() : rejectedDays);
    var totals = new HashMap<String, Long>();
    for (var row : dao.countByStatus(proposed.cutoffs(), true))
      totals.put((String) row.get("status"), number(row, "total"));
    return Map.of(
        "completedDays",
        proposed.completedDays(),
        "rejectedDays",
        proposed.rejectedDays(),
        "archivedCompleted",
        totals.getOrDefault("COMPLETED", 0L),
        "archivedRejected",
        totals.getOrDefault("REJECTED", 0L));
  }

  @Transactional
  public void setRetention(Map<String, Object> actor, int completedDays, int rejectedDays) {
    role(actor, "ADMIN");
    var policy = new Retention(completedDays, rejectedDays);
    dao.setRetention(policy.completedDays(), policy.rejectedDays());
  }

  @Transactional
  public void attachment(long orderId, Map<String, Object> actor, String id, String type) {
    role(actor, "USER", "WORKER");
    raw(orderId, true);
    var w = accessible(orderId, actor);
    if (Set.of("COMPLETED", "REJECTED").contains(w.get("status")))
      throw fail(HttpStatus.CONFLICT, "已结束的工单不能再上传图片");
    if ("WORKER".equals(actor.get("role"))
        && !Objects.equals(w.get("assignee_id"), actor.get("id")))
      throw fail(HttpStatus.FORBIDDEN, "请先接单再上传维修图片");
    dao.insertAttachment(id, orderId, type);
  }

  public Map<String, Object> attachment(String id, Map<String, Object> actor) {
    var a = dao.findAttachment(id);
    if (a == null) throw fail(HttpStatus.NOT_FOUND, "图片不存在");
    accessible(number(a, "order_id"), actor);
    return a;
  }
}
