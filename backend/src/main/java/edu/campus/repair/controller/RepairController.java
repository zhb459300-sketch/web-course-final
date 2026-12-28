package edu.campus.repair.controller;

import edu.campus.repair.manage.ImageManage;
import edu.campus.repair.manage.RepairManage;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.io.IOException;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.*;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1")
public class RepairController {
  public record Credentials(
      @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{3,60}") String username,
      @NotBlank @Size(max = 100) String currentPassword,
      @NotNull @Size(max = 72) String newPassword) {}

  @PatchMapping("/accounts/me/credentials")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void credentials(@Valid @RequestBody Credentials body, HttpServletRequest request) {
    csrf(request);
    manage.changeCredentials(
        actor(request), body.username(), body.currentPassword(), body.newPassword());
    request.getSession().invalidate();
  }

  private final RepairManage manage;

  private final ImageManage images;

  public RepairController(RepairManage manage, ImageManage images) {
    this.manage = manage;
    this.images = images;
  }

  public record Login(
      @NotBlank @Size(max = 60) String username, @NotBlank @Size(max = 100) String password) {}

  public record NewOrder(
      @NotBlank @Size(max = 100) String title,
      @NotBlank @Size(max = 2000) String description,
      @NotBlank String category,
      @Min(1) @Max(15) int building,
      @Pattern(regexp = "[1-4]0[0-5]") @NotBlank String room) {}

  public record Review(
      boolean approved,
      Instant deadlineAt,
      int durationMinutes,
      boolean emergency,
      @NotBlank @Size(max = 2000) String note) {}

  public record Assignment(@Positive long workerId) {}

  public record Note(@NotBlank @Size(max = 2000) String note) {}

  public record Confirmation(boolean resolved, @NotBlank @Size(max = 2000) String note) {}

  public record Evaluation(@Min(1) @Max(5) int rating, @NotBlank @Size(max = 1000) String note) {}

  public record NewAccount(
      @Pattern(regexp = "[a-zA-Z0-9_-]{3,60}") @NotBlank String username,
      @Size(min = 12, max = 72) @NotBlank String password,
      @NotBlank @Size(max = 80) String name,
      @NotBlank String role,
      @NotNull @Size(max = 30) String skill,
      @Min(1) @Max(15) int building) {}

  private Map<String, Object> actor(HttpServletRequest request) {
    var session = request.getSession(false);
    if (session == null || session.getAttribute("uid") == null)
      throw RepairManage.fail(HttpStatus.UNAUTHORIZED, "请先登录");
    var a = manage.account((long) session.getAttribute("uid"));
    if (a == null) throw RepairManage.fail(HttpStatus.UNAUTHORIZED, "账号不存在");
    return a;
  }

  private void csrf(HttpServletRequest request) {
    var s = request.getSession(false);
    if (s == null
        || s.getAttribute("csrf") == null
        || !Objects.equals(s.getAttribute("csrf"), request.getHeader("X-CSRF-Token")))
      throw RepairManage.fail(HttpStatus.FORBIDDEN, "请求验证失效，请刷新页面");
  }

  @GetMapping("/auth/csrf")
  public Map<String, String> csrfToken(HttpSession session) {
    if (session.getAttribute("csrf") == null)
      session.setAttribute("csrf", UUID.randomUUID().toString());
    return Map.of("token", (String) session.getAttribute("csrf"));
  }

  @PostMapping("/auth/{portal}/sessions")
  public Map<String, Object> login(
      @PathVariable String portal, @Valid @RequestBody Login body, HttpServletRequest request) {
    csrf(request);
    if (!Set.of("user", "logistics").contains(portal))
      throw RepairManage.fail(HttpStatus.NOT_FOUND, "登录入口不存在");
    var a = manage.login(body.username(), body.password(), portal);
    request.changeSessionId();
    request.getSession().setAttribute("uid", RepairManage.number(a, "id"));
    return a;
  }

  @GetMapping("/auth/session")
  public Map<String, Object> current(HttpServletRequest r) {
    return actor(r);
  }

  @DeleteMapping("/auth/session")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void logout(HttpServletRequest r) {
    csrf(r);
    r.getSession().invalidate();
  }

  @GetMapping("/workers")
  public Object workers(HttpServletRequest r) {
    return manage.workers(actor(r));
  }

  @PostMapping("/accounts")
  @ResponseStatus(HttpStatus.CREATED)
  public Object account(@Valid @RequestBody NewAccount b, HttpServletRequest r) {
    csrf(r);
    return Map.of(
        "id",
        manage.createAccount(
            actor(r), b.username(), b.password(), b.name(), b.role(), b.skill(), b.building()));
  }

  @GetMapping("/work-orders")
  public Object orders(
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "30") int size,
      @RequestParam(required = false) String status,
      @RequestParam(defaultValue = "false") boolean archived,
      HttpServletRequest r) {
    if (page < 1 || page > 10000 || size < 1 || size > 100)
      throw RepairManage.fail(HttpStatus.BAD_REQUEST, "分页参数无效");
    return manage.orders(actor(r), page, size, status, archived);
  }

  @PostMapping("/work-orders")
  @ResponseStatus(HttpStatus.CREATED)
  public Object create(@Valid @RequestBody NewOrder b, HttpServletRequest r) {
    csrf(r);
    return Map.of(
        "id",
        manage.create(actor(r), b.title(), b.description(), b.category(), b.building(), b.room()));
  }

  @GetMapping("/work-orders/{id}")
  public Object detail(@PathVariable long id, HttpServletRequest r) {
    return manage.detail(id, actor(r));
  }

  @PostMapping("/work-orders/{id}/reviews")
  @ResponseStatus(HttpStatus.CREATED)
  public void review(@PathVariable long id, @Valid @RequestBody Review b, HttpServletRequest r) {
    csrf(r);
    manage.review(
        id, actor(r), b.approved(), b.deadlineAt(), b.durationMinutes(), b.emergency(), b.note());
  }

  @GetMapping("/work-orders/{id}/assignment-suggestions")
  public Object suggestions(@PathVariable long id, HttpServletRequest r) {
    return manage.suggestions(id, actor(r));
  }

  @GetMapping("/dispatch-plan")
  public Object plan(HttpServletRequest r) {
    return manage.dispatchPlan(actor(r));
  }

  @PostMapping("/work-orders/{id}/assignments")
  @ResponseStatus(HttpStatus.CREATED)
  public void assign(
      @PathVariable long id, @Valid @RequestBody Assignment b, HttpServletRequest r) {
    csrf(r);
    RepairManage.role(actor(r), "MANAGER", "ADMIN");
    throw RepairManage.fail(HttpStatus.CONFLICT, "现已改为维修人员自主接单，请查看推荐顺序");
  }

  @PostMapping("/work-orders/{id}/acceptances")
  @ResponseStatus(HttpStatus.CREATED)
  public void accept(@PathVariable long id, HttpServletRequest r) {
    csrf(r);
    manage.accept(id, actor(r));
  }

  @PostMapping("/work-orders/{id}/repair-records")
  @ResponseStatus(HttpStatus.CREATED)
  public void complete(@PathVariable long id, @Valid @RequestBody Note b, HttpServletRequest r) {
    csrf(r);
    manage.complete(id, actor(r), b.note());
  }

  @PostMapping("/work-orders/{id}/confirmations")
  @ResponseStatus(HttpStatus.CREATED)
  public void confirm(
      @PathVariable long id, @Valid @RequestBody Confirmation b, HttpServletRequest r) {
    csrf(r);
    manage.confirm(id, actor(r), b.resolved(), b.note());
  }

  @PostMapping("/work-orders/{id}/evaluations")
  @ResponseStatus(HttpStatus.CREATED)
  public void evaluate(
      @PathVariable long id, @Valid @RequestBody Evaluation b, HttpServletRequest r) {
    csrf(r);
    manage.evaluate(id, actor(r), b.rating(), b.note());
  }

  @GetMapping("/statistics")
  public Object statistics(
      @RequestParam(defaultValue = "false") boolean archived, HttpServletRequest r) {
    return manage.stats(actor(r), archived);
  }

  @GetMapping("/order-retention")
  public Object retention(
      @RequestParam(required = false) Integer completedDays,
      @RequestParam(required = false) Integer rejectedDays,
      HttpServletRequest r) {
    return manage.previewRetention(actor(r), completedDays, rejectedDays);
  }

  public record Retention(int completedDays, int rejectedDays) {}

  @PutMapping("/order-retention")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void setRetention(@RequestBody Retention body, HttpServletRequest r) {
    csrf(r);
    manage.setRetention(actor(r), body.completedDays(), body.rejectedDays());
  }

  @PostMapping("/work-orders/{id}/attachments")
  @ResponseStatus(HttpStatus.CREATED)
  public Object upload(
      @PathVariable long id, @RequestParam MultipartFile file, HttpServletRequest r)
      throws IOException {
    csrf(r);
    return Map.of("id", images.upload(id, file, actor(r)));
  }

  @GetMapping("/attachments/{id}")
  public ResponseEntity<FileSystemResource> image(@PathVariable String id, HttpServletRequest r) {
    Path path = images.find(id, actor(r));
    boolean jpeg = path.toString().endsWith(".jpg");
    return ResponseEntity.ok()
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .contentType(jpeg ? MediaType.IMAGE_JPEG : MediaType.IMAGE_PNG)
        .body(new FileSystemResource(path));
  }

  @RestControllerAdvice
  public static class Errors {
    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<?> business(ResponseStatusException e) {
      return ResponseEntity.status(e.getStatusCode())
          .body(Map.of("message", Objects.requireNonNullElse(e.getReason(), "请求失败")));
    }

    @ExceptionHandler({
      MethodArgumentNotValidException.class,
      org.springframework.http.converter.HttpMessageNotReadableException.class,
      org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class
    })
    ResponseEntity<?> invalid(Exception e) {
      return ResponseEntity.badRequest().body(Map.of("message", "请求字段不完整或格式不正确"));
    }

    @ExceptionHandler(org.springframework.web.multipart.MaxUploadSizeExceededException.class)
    ResponseEntity<?> large(Exception e) {
      return ResponseEntity.status(413).body(Map.of("message", "上传图片不得超过 5MB"));
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<?> unknown(Exception e) {
      org.slf4j.LoggerFactory.getLogger(Errors.class).error("Request failed", e);
      return ResponseEntity.internalServerError().body(Map.of("message", "服务暂时无法处理，请稍后重试"));
    }
  }
}
