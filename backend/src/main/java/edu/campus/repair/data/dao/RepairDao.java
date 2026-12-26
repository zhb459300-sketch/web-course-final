package edu.campus.repair.data.dao;

import java.sql.Timestamp;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

@Repository
public class RepairDao {
  public int updateCredentials(long id, String username, String hash) {
    return update("UPDATE accounts SET username=?,password_hash=? WHERE id=?", username, hash, id);
  }

  private final JdbcTemplate db;

  public RepairDao(JdbcTemplate db) {
    this.db = db;
  }

  /** Non-destructive upgrade for v0.1 databases; old orders have unknown rooms. */
  public void ensureRoomColumn() {
    db.execute(
        (org.springframework.jdbc.core.ConnectionCallback<Void>)
            c -> {
              boolean found = false;
              try (var columns =
                  c.getMetaData().getColumns(c.getCatalog(), null, "work_orders", null)) {
                while (columns.next())
                  if ("room".equalsIgnoreCase(columns.getString("COLUMN_NAME"))) found = true;
              }
              if (!found)
                try (var statement = c.createStatement()) {
                  statement.executeUpdate(
                      "ALTER TABLE work_orders ADD COLUMN room VARCHAR(3) NULL");
                }
              return null;
            });
  }

  private List<Map<String, Object>> query(String sql, Object... args) {
    return db.queryForList(sql, args);
  }

  private Map<String, Object> one(String sql, Object... args) {
    var rows = query(sql, args);
    return rows.isEmpty() ? null : rows.get(0);
  }

  private int update(String sql, Object... args) {
    return db.update(sql, args);
  }

  private long insert(String sql, Object... args) {
    var key = new GeneratedKeyHolder();
    db.update(
        c -> {
          var s = c.prepareStatement(sql, new String[] {"id"});
          for (int i = 0; i < args.length; i++) s.setObject(i + 1, args[i]);
          return s;
        },
        key);
    return Objects.requireNonNull(key.getKey()).longValue();
  }

  public Map<String, Object> findAccountIdByUsername(Object... args) {
    return one("SELECT id FROM accounts WHERE username=?", args);
  }

  public int seedAccount(Object... args) {
    return update(
        "INSERT INTO accounts(username,password_hash,name,role,skill,building)"
            + " VALUES(?,?,?,?,?,?)",
        args);
  }

  public Map<String, Object> findAccountByUsername(Object... args) {
    return one("SELECT * FROM accounts WHERE username=?", args);
  }

  public Map<String, Object> findPublicAccount(Object... args) {
    return one("SELECT id,username,name,role,skill,building FROM accounts WHERE id=?", args);
  }

  public long insertAccount(Object... args) {
    return insert(
        "INSERT INTO accounts(username,password_hash,name,role,skill,building) VALUES(?,?,?,?,?,?)",
        args);
  }

  public List<Map<String, Object>> listPublicWorkers(Object... args) {
    return query(
        "SELECT id,name,skill,building FROM accounts WHERE role='WORKER' ORDER BY id", args);
  }

  public List<Map<String, Object>> listEvents(Object... args) {
    return query(
        "SELECT e.*,a.name AS actor_name FROM order_events e JOIN accounts a ON a.id=e.actor_id"
            + " WHERE order_id=? ORDER BY e.id",
        args);
  }

  public List<Map<String, Object>> listAttachments(Object... args) {
    return query("SELECT id,content_type FROM attachments WHERE order_id=?", args);
  }

  public int insertEvent(Object... args) {
    return update("INSERT INTO order_events(order_id,actor_id,action,note) VALUES(?,?,?,?)", args);
  }

  public long insertOrder(Object... args) {
    return insert(
        "INSERT INTO"
            + " work_orders(owner_id,title,description,category,building,room,status,deadline_at,duration_minutes)"
            + " VALUES(?,?,?,?,?,?,'PENDING_REVIEW',?,30)",
        args);
  }

  public int updateOrderState1(Object... args) {
    return update(
        "UPDATE work_orders SET"
            + " status=?,deadline_at=?,duration_minutes=?,emergency=?,updated_at=CURRENT_TIMESTAMP"
            + " WHERE id=?",
        args);
  }

  public List<Map<String, Object>> assignedQueue(Object... args) {
    return query(
        "SELECT * FROM work_orders WHERE assignee_id=? AND status IN ('ASSIGNED','IN_PROGRESS')"
            + " ORDER BY deadline_at,id",
        args);
  }

  public List<Map<String, Object>> findWorkersBySkill(Object... args) {
    return query("SELECT * FROM accounts WHERE role='WORKER' AND (skill=? OR skill='综合')", args);
  }

  public List<Map<String, Object>> listWorkers(Object... args) {
    return query("SELECT * FROM accounts WHERE role='WORKER' ORDER BY id", args);
  }

  public List<Map<String, Object>> pendingBySkill(Object... args) {
    return query(
        "SELECT * FROM work_orders WHERE status='PENDING_ASSIGNMENT' AND (category=? OR ?='综合')",
        args);
  }

  public List<Map<String, Object>> committedQueue(Object... args) {
    return query(
        "SELECT * FROM work_orders WHERE assignee_id=? AND status IN"
            + " ('ASSIGNED','IN_PROGRESS') ORDER BY CASE WHEN status='IN_PROGRESS' THEN 0"
            + " ELSE 1 END,deadline_at,id",
        args);
  }

  public Map<String, Object> lockAccount(Object... args) {
    return one("SELECT * FROM accounts WHERE id=? FOR UPDATE", args);
  }

  public int updateOrderState2(Object... args) {
    return update(
        "UPDATE work_orders SET status='ASSIGNED',assignee_id=?,updated_at=CURRENT_TIMESTAMP WHERE"
            + " id=?",
        args);
  }

  public Map<String, Object> lockAccountId(Object... args) {
    return one("SELECT id FROM accounts WHERE id=? FOR UPDATE", args);
  }

  public Map<String, Object> findActiveOrder(Object... args) {
    return one("SELECT id FROM work_orders WHERE assignee_id=? AND status='IN_PROGRESS'", args);
  }

  public int updateOrderState3(Object... args) {
    return update(
        "UPDATE work_orders SET status='IN_PROGRESS',updated_at=CURRENT_TIMESTAMP WHERE id=?",
        args);
  }

  public int updateOrderState4(Object... args) {
    return update(
        "UPDATE work_orders SET status='PENDING_CONFIRMATION',updated_at=CURRENT_TIMESTAMP WHERE"
            + " id=?",
        args);
  }

  public int updateOrderState5(Object... args) {
    return update("UPDATE work_orders SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", args);
  }

  public Map<String, Object> findEvaluation(Object... args) {
    return one("SELECT id FROM order_events WHERE order_id=? AND action='EVALUATE'", args);
  }

  public Map<String, Object> retention() {
    return one("SELECT completed_days,rejected_days FROM order_retention WHERE id=1");
  }

  public void setRetention(int completed, int rejected) {
    update(
        "UPDATE order_retention SET completed_days=?,rejected_days=? WHERE id=1",
        completed,
        rejected);
  }

  // End states have no later status transitions. Their updated_at is the confirmation/rejection
  // time. Evaluations and photos are separate records and do not restart either window.
  private static final String ARCHIVED =
      "((w.status='COMPLETED' AND w.updated_at<=?) OR (w.status='REJECTED' AND w.updated_at<=?))";

  public record Cutoffs(Timestamp completed, Timestamp rejected) {}

  private String scope(boolean archived) {
    return archived ? ARCHIVED : "NOT " + ARCHIVED;
  }

  public List<Map<String, Object>> countByStatus(Cutoffs cutoffs, boolean archived) {
    return query(
        "SELECT w.status,COUNT(*) AS total FROM work_orders w WHERE "
            + scope(archived)
            + " GROUP BY w.status",
        cutoffs.completed(),
        cutoffs.rejected());
  }

  public int insertAttachment(Object... args) {
    return update("INSERT INTO attachments(id,order_id,content_type) VALUES(?,?,?)", args);
  }

  public Map<String, Object> findAttachment(Object... args) {
    return one("SELECT * FROM attachments WHERE id=?", args);
  }

  public Map<String, Object> findOrder(long id, boolean lock) {
    return one("SELECT * FROM work_orders WHERE id=?" + (lock ? " FOR UPDATE" : ""), id);
  }

  public List<Map<String, Object>> listOrders(
      Long ownerId,
      Long assigneeId,
      String status,
      int page,
      int size,
      Cutoffs cutoffs,
      boolean archived) {
    String sql =
        "SELECT w.*, a.name AS owner_name, b.name AS assignee_name FROM work_orders w JOIN accounts"
            + " a ON a.id=w.owner_id LEFT JOIN accounts b ON b.id=w.assignee_id WHERE "
            + scope(archived);
    List<Object> args = new ArrayList<>();
    args.add(cutoffs.completed());
    args.add(cutoffs.rejected());
    if (ownerId != null) {
      sql += " AND owner_id=?";
      args.add(ownerId);
    }
    if (assigneeId != null) {
      sql +=
          " AND (assignee_id=? OR (status='PENDING_ASSIGNMENT' AND assignee_id IS NULL AND"
              + " (category=(SELECT skill FROM accounts WHERE id=?) OR (SELECT skill FROM accounts"
              + " WHERE id=?)='综合')))";
      args.add(assigneeId);
      args.add(assigneeId);
      args.add(assigneeId);
    }
    if (status != null && !status.isBlank()) {
      sql += " AND status=?";
      args.add(status);
    }
    sql +=
        archived
            ? " ORDER BY w.updated_at DESC,w.id DESC LIMIT ? OFFSET ?"
            : " ORDER BY emergency DESC,deadline_at,id LIMIT ? OFFSET ?";
    args.add(size);
    args.add((page - 1) * size);
    return query(sql, args.toArray());
  }

  public int claimOrder(Object... args) {
    return update(
        "UPDATE work_orders SET assignee_id=?,status='IN_PROGRESS',updated_at=CURRENT_TIMESTAMP"
            + " WHERE id=?",
        args);
  }

  public int updateWorkerLocation(Object... args) {
    return update("UPDATE accounts SET building=? WHERE id=?", args);
  }
}
