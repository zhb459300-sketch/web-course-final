"""Summarize local lab logs without exposing filenames, credentials or individual order IDs."""

import csv
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path


def summarize(values):
    a = sorted(values)
    n = len(a)
    return (
        {
            "n": n,
            "p50": a[math.ceil(0.5 * n) - 1],
            "p95": a[math.ceil(0.95 * n) - 1],
            "max": a[-1],
        }
        if a
        else {}
    )


def group(rows):
    return dict(
        ms=summarize([x["ms"] for x in rows]),
        status=dict(Counter(x["code"] for x in rows)),
        inputBytes=rows[0]["size"],
        outputBytes=rows[0]["stored"],
    )


def main(folder, sources):
    folder.mkdir(parents=True, exist_ok=True)
    loads = defaultdict(list)
    batches = {}
    result = {"runs": []}
    for source in sources:
        events = [
            json.loads(line)
            for line in (source / "result.jsonl").read_text().splitlines()
        ]
        run = {"sha256": events[0]["sha256"]}
        result["runs"].append(run)
        stats = [x for x in events if x["kind"] == "monitor"]
        if stats:
            run["samples"] = {
                "heapMiB": summarize([x["heap"] for x in stats]),
                "rssMiB": summarize([x["rss"] for x in stats]),
                "cpuPctOfTwoCores": summarize([x["cpu"] for x in stats]),
                "pagefileGrowthMiB": max(x["swapDelta"] for x in stats),
                "minAvailableMiB": min(x["available"] for x in stats),
                "statisticsMs": summarize([x["probe"] for x in stats]),
                "statisticsHTTP": dict(Counter(x["status"] for x in stats)),
                "gcSecondsLast": float(stats[-1]["gc"]),
                "fullGCLast": int(stats[-1]["full"]),
            }
        serial = defaultdict(list)
        by_batch = defaultdict(list)
        for x in events:
            kind = x["kind"]
            if kind == "case":
                run.setdefault("cases", {})[x["label"]] = [x["code"], x["shape"]]
            elif kind == "upload":
                if x["phase"] == "serial" or x.get("label") == "building":
                    serial[x["label"]].append(x)
                if "/" in x["phase"]:
                    by_batch[x["phase"]].append(x)
            elif kind == "batch":
                k = (x["n"], x["label"], x["index"])
                assert k not in batches, "overlapping batches"
                requests = by_batch["/".join(map(str, k))]
                assert (
                    len(requests) == k[0]
                    and len({a["order"] for a in requests}) == k[0]
                )
                assert Counter(a["code"] for a in requests) == Counter(x["codes"])
                batches[k] = (len(result["runs"]), requests)
                loads[k[:2]].extend(requests)
            elif kind in (
                "audit",
                "loadEnd",
                "restore",
                "workflow",
                "loadStart",
                "readError",
            ):
                run[kind] = {
                    k: v
                    for k, v in x.items()
                    if k not in ("kind", "completed", "rejected")
                }
        if serial:
            run["pictures"] = {k: group(v) for k, v in serial.items()}
            run["serialDecoded"] = sum(x["kind"] == "read" for x in events)
        if (source / "ui.json").exists():
            run["browser"] = json.loads((source / "ui.json").read_text())["checks"]
        run["batches"] = sum(x["kind"] == "batch" for x in events)
    result["load"] = {
        f"{n}/{label}": group(data) for (n, label), data in sorted(loads.items())
    }
    with (folder / "batches.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(
            [
                "run",
                "users",
                "sample",
                "batch",
                "created",
                "p50_ms",
                "p95_ms",
                "max_ms",
                "latencies_ms_sorted",
            ]
        )
        for (n, label, i), (j, rows) in sorted(batches.items()):
            times = sorted(x["ms"] for x in rows)
            stats = summarize(times)
            writer.writerow(
                [
                    j,
                    n,
                    label,
                    i,
                    sum(x["code"] == 201 for x in rows),
                    stats["p50"],
                    stats["p95"],
                    stats["max"],
                    " ".join(map(str, times)),
                ]
            )
    (folder / "summary.json").write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf8"
    )
    print(len(batches), "batches,", sum(len(v) for v in loads.values()), "uploads")


if __name__ == "__main__":
    main(Path(sys.argv[1]), list(map(Path, sys.argv[2:])))
