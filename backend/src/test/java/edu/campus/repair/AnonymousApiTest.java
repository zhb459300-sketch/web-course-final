package edu.campus.repair;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:anonymous;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "spring.datasource.username=sa",
      "spring.datasource.password=",
      "spring.datasource.hikari.connection-init-sql=",
      "app.seed-demo=false"
    })
@AutoConfigureMockMvc
class AnonymousApiTest {
  @Autowired MockMvc mvc;
  @Autowired org.springframework.jdbc.core.JdbcTemplate db;

  @Test
  void everyProtectedReadRejectsAnonymous() throws Exception {
    for (String path :
        List.of(
            "/auth/session",
            "/workers",
            "/work-orders",
            "/work-orders/1",
            "/work-orders/1/assignment-suggestions",
            "/dispatch-plan",
            "/statistics",
            "/order-retention",
            "/attachments/00000000-0000-0000-0000-000000000000"))
      mvc.perform(get("/api/v1" + path)).andExpect(status().isUnauthorized());
  }

  @Test
  void anonymousCsrfTokenDoesNotAuthorizeAnyBusinessWrite() throws Exception {
    var result = mvc.perform(get("/api/v1/auth/csrf")).andExpect(status().isOk()).andReturn();
    var session = (MockHttpSession) result.getRequest().getSession();
    String token = (String) session.getAttribute("csrf");
    List<MockHttpServletRequestBuilder> requests =
        List.of(
            put("/api/v1/order-retention").content("{\"completedDays\":30,\"rejectedDays\":7}"),
            post("/api/v1/accounts")
                .content(
                    "{\"username\":\"intruder\",\"password\":\"Password-123456\",\"name\":\"x\",\"role\":\"ADMIN\",\"skill\":\"\",\"building\":1}"),
            patch("/api/v1/accounts/me/credentials")
                .content(
                    "{\"username\":\"intruder\",\"currentPassword\":\"123456\",\"newPassword\":\"654321\"}"),
            post("/api/v1/work-orders")
                .content(
                    "{\"title\":\"x\",\"description\":\"x\",\"category\":\"电气\",\"building\":1,\"room\":\"101\"}"),
            post("/api/v1/work-orders/1/reviews")
                .content("{\"approved\":true,\"durationMinutes\":30,\"note\":\"x\"}"),
            post("/api/v1/work-orders/1/assignments").content("{\"workerId\":1}"),
            post("/api/v1/work-orders/1/acceptances"),
            post("/api/v1/work-orders/1/repair-records").content("{\"note\":\"x\"}"),
            post("/api/v1/work-orders/1/confirmations")
                .content("{\"resolved\":true,\"note\":\"x\"}"),
            post("/api/v1/work-orders/1/evaluations").content("{\"rating\":5,\"note\":\"x\"}"));
    for (var request : requests)
      mvc.perform(
              request
                  .session(session)
                  .header("X-CSRF-Token", token)
                  .contentType("application/json"))
          .andExpect(status().isUnauthorized());
    mvc.perform(
            multipart("/api/v1/work-orders/1/attachments")
                .file(new MockMultipartFile("file", "x.png", "image/png", new byte[] {1}))
                .session(session)
                .header("X-CSRF-Token", token))
        .andExpect(status().isUnauthorized());
    assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM accounts", Integer.class));
    assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM work_orders", Integer.class));
    assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM order_events", Integer.class));
    assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM attachments", Integer.class));
  }

  @Test
  void forgedIdentityHeadersDoNotAuthenticate() throws Exception {
    mvc.perform(
            get("/api/v1/statistics")
                .header("Authorization", "Bearer admin")
                .header("X-User-Id", "1")
                .header("X-Role", "ADMIN")
                .param("uid", "1"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void logoutCannotBeUsedToAuthenticateAnonymousSession() throws Exception {
    var result = mvc.perform(get("/api/v1/auth/csrf")).andReturn();
    var session = (MockHttpSession) result.getRequest().getSession();
    String token = (String) session.getAttribute("csrf");
    mvc.perform(delete("/api/v1/auth/session").session(session).header("X-CSRF-Token", token))
        .andExpect(status().isNoContent());
    mvc.perform(get("/api/v1/work-orders")).andExpect(status().isUnauthorized());
  }
}
