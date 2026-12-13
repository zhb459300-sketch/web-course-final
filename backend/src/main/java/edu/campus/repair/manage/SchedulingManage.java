package edu.campus.repair.manage;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;

/** Non-preemptive EDF with a bounded, deadline-safe nearest-job promotion. */
@Service
public class SchedulingManage {
  public record Job(long id, Instant deadline, int minutes, int building, boolean emergency) {}

  public record Step(long id, Instant finish, long slackMinutes, int travelMinutes) {}

  public int travel(int a, int b) {
    if (a < 1 || a > 15 || b < 1 || b > 15)
      throw new IllegalArgumentException("Building must be 1..15");
    return (Math.abs((a - 1) / 5 - (b - 1) / 5) + Math.abs((a - 1) % 5 - (b - 1) % 5)) * 5;
  }

  public List<Step> simulate(List<Job> jobs, Instant available, int location) {
    List<Step> out = new ArrayList<>();
    Instant time = available;
    int pos = location;
    for (var j : jobs) {
      int t = travel(pos, j.building());
      time = time.plusSeconds((t + j.minutes()) * 60L);
      out.add(new Step(j.id(), time, Duration.between(time, j.deadline()).toMinutes(), t));
      pos = j.building();
    }
    return out;
  }

  public List<Job> plan(List<Job> input, Instant available, int location) {
    List<Job> edf = new ArrayList<>(input);
    edf.sort(
        Comparator.comparing(Job::emergency)
            .reversed()
            .thenComparing(Job::deadline)
            .thenComparingLong(Job::id));
    List<Job> result = new ArrayList<>();
    int pos = location;
    Instant time = available;
    while (!edf.isEmpty()) {
      int pick = 0;
      if (!edf.get(0).emergency()
          && simulate(edf, time, pos).stream().allMatch(s -> s.slackMinutes() >= 10)) {
        int best = travel(pos, edf.get(0).building());
        for (int i = 1; i < edf.size(); i++) {
          int distance = travel(pos, edf.get(i).building());
          if (distance >= best) continue;
          List<Job> trial = new ArrayList<>(edf);
          var candidate = trial.remove(i);
          trial.add(0, candidate);
          if (simulate(trial, time, pos).stream().allMatch(s -> s.slackMinutes() >= 10)) {
            pick = i;
            best = distance;
          }
        }
      }
      var next = edf.remove(pick);
      time = time.plusSeconds((travel(pos, next.building()) + next.minutes()) * 60L);
      pos = next.building();
      result.add(next);
    }
    return result;
  }
}
