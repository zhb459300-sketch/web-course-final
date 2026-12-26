package edu.campus.repair;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.campus.repair.data.dao.RepairDao;
import edu.campus.repair.manage.RepairManage;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:repair;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "spring.datasource.username=sa",
      "spring.datasource.hikari.connection-init-sql=",
      "spring.datasource.password=",
      "app.seed-demo=true",
      "app.demo-password=Test-Only-Password-2026"
    })
@AutoConfigureMockMvc
class WorkflowTest {
  @Test
  void corridorLocationValidation() {
    long id = m.create(user, "楼道灯", "三层楼道照明故障", "电气", 15, "300");
    assertEquals("300", m.detail(id, user).get("room"));
    assertThrows(Exception.class, () -> m.create(user, "错误位置", "测试", "电气", 1, "500"));
    assertThrows(Exception.class, () -> m.create(user, "错误房间", "测试", "电气", 1, "106"));
  }

  @Test
  void credentialsValidationAndLogin() {
    var admin = m.login("admin", "Test-Only-Password-2026", "logistics");
    String username = "account_test";
    m.createAccount(admin, username, "Initial-Password-2026", "测试账号", "USER", "", 1);
    var person = m.login(username, "Initial-Password-2026", "user");
    assertThrows(
        Exception.class, () -> m.changeCredentials(person, "account_new", "wrong", "654321"));
    assertThrows(
        Exception.class,
        () -> m.changeCredentials(person, "student", "Initial-Password-2026", "654321"));
    m.changeCredentials(person, "account_new", "Initial-Password-2026", "654321");
    assertThrows(Exception.class, () -> m.login(username, "Initial-Password-2026", "user"));
    var changed = m.login("account_new", "654321", "user");
    m.changeCredentials(changed, "account_final", "654321", "");
    assertNotNull(m.login("account_final", "654321", "user"));
  }

  @Autowired RepairManage m;
  @Autowired RepairDao dao;
  @Autowired MockMvc mvc;
  @Autowired org.springframework.jdbc.core.JdbcTemplate db;
  Map<String, Object> user, manager, worker;

  @BeforeEach
  void setup() {
    user = m.login("student", "Test-Only-Password-2026", "user");
    manager = m.login("logistics", "Test-Only-Password-2026", "logistics");
    worker = m.login("electrician", "Test-Only-Password-2026", "logistics");
  }

  private long aged(String status, int days) {
    long id = m.create(user, "历史工单", "测试归档", "电气", 2, "205");
    db.update(
        "UPDATE work_orders SET status=?, updated_at=?, created_at=? WHERE id=?",
        status,
        Timestamp.from(Instant.now().minus(Duration.ofDays(days))),
        Timestamp.from(Instant.now().minus(Duration.ofDays(100))),
        id);
    return id;
  }

  @Test
  @org.springframework.transaction.annotation.Transactional
  void retentionSeparatesClosedOrdersAndRespectsOwnership() {
    var admin = m.login("admin", "Test-Only-Password-2026", "logistics");
    long completed = aged("COMPLETED", 31);
    long rejected = aged("REJECTED", 8);
    long fresh = aged("COMPLETED", 29);
    long recentRejection = aged("REJECTED", 6);
    db.update("UPDATE work_orders SET assignee_id=? WHERE id=?", worker.get("id"), completed);
    for (var state :
        List.of(
            "PENDING_REVIEW",
            "PENDING_ASSIGNMENT",
            "ASSIGNED",
            "IN_PROGRESS",
            "PENDING_CONFIRMATION")) aged(state, 90);
    var archived = m.orders(user, 1, 30, "", true);
    assertEquals(
        List.of(rejected, completed),
        archived.stream().map(row -> RepairManage.number(row, "id")).toList());
    assertEquals(1, m.orders(worker, 1, 30, "", true).size());
    assertEquals(2, m.stats(manager, true).size());
    assertEquals(1, m.orders(manager, 1, 30, "COMPLETED", true).size());
    var current = m.orders(manager, 1, 100, "", false);
    assertTrue(current.stream().anyMatch(row -> RepairManage.number(row, "id") == fresh));
    assertTrue(current.stream().anyMatch(row -> RepairManage.number(row, "id") == recentRejection));
    assertFalse(current.stream().anyMatch(row -> RepairManage.number(row, "id") == completed));
    long other = m.createAccount(admin, "other_owner", "Other-User-2026", "其他用户", "USER", "", 1);
    assertTrue(m.orders(m.account(other), 1, 30, "", true).isEmpty());
    assertEquals(2L, m.previewRetention(admin, 15, 5).get("archivedCompleted"));
    assertEquals(30, m.previewRetention(admin, null, null).get("completedDays"));
    m.setRetention(admin, 60, 20);
    assertTrue(m.orders(admin, 1, 30, "", true).isEmpty());
    m.setRetention(admin, 1, 1);
    assertEquals(4, m.orders(admin, 1, 100, "", true).size());
    m.evaluate(completed, user, 5, "评价后仍归档");
    assertEquals(4, m.orders(admin, 1, 100, "", true).size());
    assertNotNull(dao.findEvaluation(completed));
    assertThrows(
        org.springframework.web.server.ResponseStatusException.class,
        () -> m.attachment(completed, user, "later", "image/png"));
  }

  @Test
  @org.springframework.transaction.annotation.Transactional
  void onlyAdminCanPreviewAndSaveRetentionSettings() throws Exception {
    var session = new MockHttpSession();
    session.setAttribute("csrf", "test");
    String endpoint = "/api/v1/order-retention";
    String policy = "{\"completedDays\":60,\"rejectedDays\":10}";
    for (var actor : List.of(user, manager, worker)) {
      session.setAttribute("uid", RepairManage.number(actor, "id"));
      mvc.perform(get(endpoint).session(session)).andExpect(status().isForbidden());
      mvc.perform(
              put(endpoint)
                  .session(session)
                  .header("X-CSRF-Token", "test")
                  .contentType("application/json")
                  .content(policy))
          .andExpect(status().isForbidden());
    }
    var admin = m.login("admin", "Test-Only-Password-2026", "logistics");
    session.setAttribute("uid", RepairManage.number(admin, "id"));
    mvc.perform(put(endpoint).session(session).contentType("application/json").content(policy))
        .andExpect(status().isForbidden());
    for (String invalid : List.of("{}", "{\"completedDays\":1,\"rejectedDays\":3651}"))
      mvc.perform(
              put(endpoint)
                  .session(session)
                  .header("X-CSRF-Token", "test")
                  .contentType("application/json")
                  .content(invalid))
          .andExpect(status().isBadRequest());
    mvc.perform(
            put(endpoint)
                .session(session)
                .header("X-CSRF-Token", "test")
                .contentType("application/json")
                .content(policy))
        .andExpect(status().isNoContent());
    mvc.perform(get(endpoint).session(session))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.completedDays").value(60))
        .andExpect(jsonPath("$.rejectedDays").value(10));
  }

  @Test
  void directClaimAndRecommendation() {
    long id = m.create(user, "自主接单", "测试推荐领取", "电气", 15, "405");
    m.review(id, manager, true, Instant.now().plusSeconds(60), 30, false, "短时限仍可领取");
    assertFalse(m.dispatchPlan(worker).isEmpty());
    assertEquals("PENDING_ASSIGNMENT", m.detail(id, worker).get("status"));
    m.accept(id, worker);
    assertEquals("IN_PROGRESS", m.detail(id, worker).get("status"));
    var general = m.login("general", "Test-Only-Password-2026", "logistics");
    assertThrows(Exception.class, () -> m.accept(id, general));
    m.complete(id, worker, "处理完成");
    assertEquals(
        15, ((Number) m.account(RepairManage.number(worker, "id")).get("building")).intValue());
    m.confirm(id, user, true, "确认");
  }

  @Test
  void fullWorkflowAndDuplicateProtection() {
    long id = m.create(user, "灯不亮", "一楼走廊照明故障", "电气", 1, "101");
    m.review(id, manager, true, Instant.now().plusSeconds(86400), 20, false, "确认");
    m.assign(id, manager, RepairManage.number(worker, "id"));
    assertThrows(Exception.class, () -> m.assign(id, manager, RepairManage.number(worker, "id")));
    m.accept(id, worker);
    m.complete(id, worker, "更换灯具");
    m.confirm(id, user, false, "仍不亮");
    m.accept(id, worker);
    m.complete(id, worker, "修复线路");
    m.confirm(id, user, true, "已恢复");
    m.evaluate(id, user, 5, "满意");
    assertThrows(Exception.class, () -> m.evaluate(id, user, 5, "重复"));
    assertEquals("COMPLETED", m.detail(id, user).get("status"));
    assertEquals(10, ((java.util.List<?>) m.detail(id, user).get("events")).size());
  }

  @Test
  void rolesAndDataOwnershipAreEnforced() {
    long id = m.create(user, "漏水", "水龙头滴水", "水务", 2, "101");
    assertThrows(
        Exception.class,
        () -> m.review(id, user, true, Instant.now().plusSeconds(86400), 20, false, "越权"));
    assertThrows(Exception.class, () -> m.detail(id, worker));
    assertThrows(Exception.class, () -> m.login("student", "Test-Only-Password-2026", "logistics"));
    m.review(id, manager, true, Instant.now().plusSeconds(86400), 20, false, "确认");
    assertThrows(Exception.class, () -> m.assign(id, manager, RepairManage.number(worker, "id")));
  }

  @Test
  void unsafeDeadlineCannotBeAssigned() {
    long id = m.create(user, "紧急灯具", "照明故障", "电气", 2, "101");
    m.review(id, manager, true, Instant.now().plusSeconds(60), 30, false, "紧迫");
    assertThrows(Exception.class, () -> m.assign(id, manager, RepairManage.number(worker, "id")));
  }

  @Test
  void restAuthenticationValidationAndCsrf() throws Exception {
    mvc.perform(get("/api/v1/work-orders")).andExpect(status().isUnauthorized());
    mvc.perform(
            post("/api/v1/auth/user/sessions")
                .contentType("application/json")
                .content("{\"username\":\"student\",\"password\":\"Test-Only-Password-2026\"}"))
        .andExpect(status().isForbidden());
    var result = mvc.perform(get("/api/v1/auth/csrf")).andExpect(status().isOk()).andReturn();
    var session = (MockHttpSession) result.getRequest().getSession();
    String token = (String) session.getAttribute("csrf");
    mvc.perform(
            post("/api/v1/auth/user/sessions")
                .session(session)
                .header("X-CSRF-Token", token)
                .contentType("application/json")
                .content("{\"username\":\"student\",\"password\":\"Test-Only-Password-2026\"}"))
        .andExpect(status().isOk());
    mvc.perform(
            post("/api/v1/work-orders")
                .session(session)
                .header("X-CSRF-Token", token)
                .contentType("application/json")
                .content(
                    "{\"title\":\"\",\"description\":\"x\",\"category\":\"电气\",\"building\":1}"))
        .andExpect(status().isBadRequest());
    mvc.perform(get("/api/v1/statistics").session(session)).andExpect(status().isForbidden());
  }
}
