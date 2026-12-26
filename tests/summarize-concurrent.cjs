// Offline only. Aggregate successful batches and verify actual request overlap.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const dir = process.argv[2];
const records = fs
  .readdirSync(dir)
  .filter((f) => /^round-\d\d\.json$/.test(f))
  .map((f) => JSON.parse(fs.readFileSync(dir + "/" + f)));
const rounds = records.filter((r) => r.status === "complete");
assert.ok(rounds.length);
const items = rounds.flatMap((r) => r.items);
const probes = rounds.flatMap((r) => r.probes);
const distinct = (key) => new Set(items.map((o) => o[key])).size;
assert.equal(distinct("id"), rounds.length * 30);
assert.equal(distinct("owner"), 30);
function summarize(samples) {
  const nums = samples.sort((a, b) => a - b);
  const quantile = (p) => nums[Math.ceil(p * nums.length) - 1];
  return {
    n: nums.length,
    median: quantile(0.5),
    p95: quantile(0.95),
    max: quantile(1),
  };
}
function simultaneous(samples) {
  return Math.max(
    ...samples.map(
      (s) =>
        samples.filter((x) => x.start <= s.start && x.start + x.ms > s.start)
          .length,
    ),
  );
}
const stats = {
  rounds: rounds.length,
  orders: items.length,
  firstId: Math.min(...items.map((o) => o.id)),
  lastId: Math.max(...items.map((o) => o.id)),
  buildings: distinct("building"),
  bySize: [],
};
for (const size of [5, 10, 15]) {
  for (const type of ["create", "review"]) {
    const waves = rounds.map((r) =>
      r.items.filter((o) => o.size === size).map((o) => o[type]),
    );
    assert.ok(
      waves.every((w) => w.length === size && w.every((x) => x.code === 201)),
    );
    stats.bySize.push({
      size,
      type,
      ...summarize(waves.flat().map((o) => o.ms)),
      wavesFullyOverlapping: waves.filter((w) => simultaneous(w) === size)
        .length,
    });
  }
}
const overlap = rounds.flatMap((r) =>
  [
    [5, 10],
    [10, 15],
  ].map(([prior, n]) =>
    simultaneous(
      r.items
        .filter((o) => o.size === prior || o.size === n)
        .map((o) => (o.size === prior ? o.review : o.create)),
    ),
  ),
);
stats.overlap = {
  combinedWaves: overlap.length,
  at15: overlap.filter((n) => n === 15).length,
  at25: overlap.filter((n) => n === 25).length,
  max: Math.max(...overlap),
};
stats.probes = {
  total: probes.length,
  versions: [...new Set(probes.map((p) => p.version))],
  twoRequests: probes.filter((p) => p.details === 2).length,
  twoRenders: probes.filter((p) => p.renderCount === 2).length,
  lost: probes.filter((p) => p.retained === false && p.replaced).length,
  errors: probes.filter((p) => p.error).length,
  preserved: probes.filter((p) => p.retained).length,
};
stats.completed = items.filter((x) => x.final === "COMPLETED").length;
stats.recommendationsComplete = rounds.filter((r) => r.allRecommended).length;
stats.incompleteRounds = records
  .filter((r) => r.status !== "complete")
  .map((r) => r.round);
stats.reviewUiPassed =
  !stats.incompleteRounds.length &&
  rounds.every(
    (r) =>
      r.probes.length === 3 &&
      r.probes.every(
        (p) =>
          p.details === 1 &&
          p.renderCount === 1 &&
          !p.replaced &&
          p.retained === true &&
          !p.error,
      ),
  );
console.log(JSON.stringify(stats, null, 2));
if (process.argv.includes("--verify") && !stats.reviewUiPassed)
  process.exitCode = 1;
