package edu.campus.repair;

import static org.junit.jupiter.api.Assertions.*;

import edu.campus.repair.manage.SchedulingManage;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

class SchedulingManageTest {
  @Test
  void gridDistances() {
    assertEquals(0, new SchedulingManage().travel(1, 1));
    assertEquals(5, new SchedulingManage().travel(1, 6));
    assertEquals(20, new SchedulingManage().travel(1, 5));
    assertEquals(30, new SchedulingManage().travel(1, 15));
    assertEquals(25, new SchedulingManage().travel(5, 6));
    assertThrows(IllegalArgumentException.class, () -> new SchedulingManage().travel(16, 1));
  }

  final SchedulingManage s = new SchedulingManage();
  final Instant now = Instant.parse("2026-12-12T01:00:00Z");

  @Test
  void nearbyTaskCanMoveAheadWithSafeDeadlines() {
    var a = new SchedulingManage.Job(1, now.plusSeconds(120 * 60), 20, 2, false);
    var b = new SchedulingManage.Job(2, now.plusSeconds(180 * 60), 10, 1, false);
    assertEquals(
        List.of(2L, 1L),
        s.plan(List.of(a, b), now, 1).stream().map(SchedulingManage.Job::id).toList());
  }

  @Test
  void deadlinePressurePreventsNearbyPromotion() {
    var a = new SchedulingManage.Job(1, now.plusSeconds(40 * 60), 20, 2, false);
    var b = new SchedulingManage.Job(2, now.plusSeconds(180 * 60), 10, 1, false);
    assertEquals(1, s.plan(List.of(a, b), now, 1).get(0).id());
  }

  @Test
  void emergencyCannotBeDelayedForNearbyTask() {
    var a = new SchedulingManage.Job(1, now.plusSeconds(240 * 60), 20, 2, true);
    var b = new SchedulingManage.Job(2, now.plusSeconds(180 * 60), 10, 1, false);
    assertEquals(1, s.plan(List.of(a, b), now, 1).get(0).id());
  }

  @Test
  void impossibleDeadlineIsVisible() {
    var a = new SchedulingManage.Job(1, now.plusSeconds(10 * 60), 20, 2, false);
    assertTrue(s.simulate(List.of(a), now, 1).get(0).slackMinutes() < 0);
  }
}
