package edu.campus.repair;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.campus.repair.data.dao.RepairDao;
import edu.campus.repair.manage.RepairManage;
import java.time.Instant;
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
  Map<String, Object> user, manager, worker;

  @BeforeEach
  void setup() {
    user = m.login("student", "Test-Only-Password-2026", "user");
    manager = m.login("logistics", "Test-Only-Password-2026", "logistics");
    worker = m.login("electrician", "Test-Only-Password-2026", "logistics");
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
