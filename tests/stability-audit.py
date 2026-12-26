"""Read back only this batch's order details. Never update orders or settings."""

from collections import Counter
from datetime import datetime, timezone
import importlib.util
import json
from pathlib import Path
import re
import sys

spec = importlib.util.spec_from_file_location("workflow", Path(__file__).with_name("live-workflow.py"))
workflow = importlib.util.module_from_spec(spec)
spec.loader.exec_module(workflow)


def audit(batch):
    assert re.fullmatch(r"[A-Za-z0-9-]{4,30}", batch)
    folder = Path("docs/test-results") / batch
    rounds = [json.loads(p.read_text("utf-8")) for p in sorted(folder.glob("*-R??.json"))]
    expected = {}
    for run in rounds:
        assert run["tag"].startswith(batch + "-R")
        for row in run["orders"]:
            assert row["id"] not in expected
            expected[row["id"]] = (run["tag"], row)
    assert expected
    manager = workflow.Client("logistics", "logistics")
    seen = set()
    pages = []
    out = []
    for page in range(1, 1001):
        rows = manager.call(f"/work-orders?page={page}&size=30")
        pages.append(len(rows))
        for row in rows:
            assert row["id"] not in seen, "duplicate id across pages"
            seen.add(row["id"])
            if batch + "-R" in row["title"]:
                assert row["id"] in expected, "untracked test order"
        if len(rows) < 30:
            break
    assert set(expected) <= seen
    for identity, (tag, row) in sorted(expected.items()):
        item = manager.call(f"/work-orders/{identity}")
        assert tag in item["title"]
        assert (item["room"], item["building"]) == (row["room"], row["building"])
        actions = [e["action"] for e in item["events"]]
        if row["kind"] == "reject":
            status, sequence = "REJECTED", ["CREATE", "REJECT"]
        else:
            status = "COMPLETED"
            sequence = ["CREATE", "APPROVE", "ACCEPT", "COMPLETE"]
            if row["kind"] == "loose-far":
                sequence.extend(["REWORK", "ACCEPT", "COMPLETE"])
            sequence.extend(["CONFIRM", "EVALUATE"])
        assert item["status"] == status and sequence == actions, identity
        out.append({"id": identity, "status": status, "events": actions})
    assert all(not plan["sequence"] for plan in manager.call("/dispatch-plan"))
    stats = {r["status"]: r["total"] for r in manager.call("/statistics")}
    assert sum(stats.values()) == len(seen)
    manager.call("/auth/session", "DELETE", expected=204)
    positions = {}
    for name in ["general", "plumber", "electrician"]:
        worker = workflow.Client(name, "logistics")
        positions[name] = worker.me["building"]
        worker.call("/auth/session", "DELETE", expected=204)
    result = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "batch": batch, "orderCounts": dict(Counter(x["status"] for x in out)),
        "siteStatusCounts": stats, "pageSizes": pages, "distinctOrders": len(seen),
        "workerBuildings": positions, "recommendationsEmpty": True,
    }
    print(json.dumps(result))
    result["orders"] = out
    (folder / "audit.json").write_text(json.dumps(result, indent=2) + "\n", "utf-8")


if __name__ == "__main__":
    audit(sys.argv[1])
