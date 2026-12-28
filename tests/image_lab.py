"""Disposable local image lab. Run from repository root on Windows with MySQL 8 and Java 17."""

import argparse
import hashlib
import importlib.util
import json
import os
import secrets
import shutil
import socket
import subprocess as sp
import tempfile
import threading
import time
import urllib.request as http
from contextlib import ExitStack
from io import BytesIO
from pathlib import Path

import psutil
from image_samples import M, boundaries
from PIL import Image

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("result_dir", type=Path, help="New local results folder")
parser.add_argument(
    "fixtures",
    type=Path,
    nargs="?",
    help="Optional sample directory. Default: generate in memory.",
)
parser.add_argument(
    "--release",
    action="store_true",
    help="Check orientation, progress UI and production image settings",
)
parser.add_argument(
    "--rounds",
    type=int,
    default=20,
    choices=range(1, 21),
    help="Batches per size and concurrency",
)
parser.add_argument(
    "--candidate",
    action="store_true",
    help="Expect half-size large images and enable gated batches",
)
parser.add_argument(
    "--ui", action="store_true", help="Run the Chrome draft and retry scenarios"
)
parser.add_argument(
    "--restore",
    action="store_true",
    help="Restore a local backup into a second disposable database",
)
mode = parser.add_mutually_exclusive_group()
mode.add_argument(
    "--functional", action="store_true", help="Skip serial and load benchmarks"
)
mode.add_argument(
    "--load-only", action="store_true", help="Skip serial and boundary scenarios"
)
args = parser.parse_args()
if args.release:
    args.candidate = True
if args.load_only and not args.candidate:
    parser.error("Load batches are only enabled for the candidate build")
if not __debug__:
    parser.error("This test uses assertions. Run without -O")
bin = Path(os.environ["MYSQL_BIN"])
jdk = Path(os.environ["JAVA_HOME"]) / "bin"
out = args.result_dir.resolve()
out.mkdir(parents=True, exist_ok=False)
fixtures = args.fixtures
jar = Path(os.environ.get("IMAGE_JAR", "backend/target/campus-repair-0.1.0.jar"))


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


dbport, api, ui = port(), port(), port()
pwd = secrets.token_hex(16)
env = dict(
    os.environ,
    MYSQL_PWD=pwd,
    DB_USER="root",
    DB_PASSWORD=pwd,
    DB_URL=f"jdbc:mysql://127.0.0.1:{dbport}/campus_test?serverTimezone=UTC",
    SEED_DEMO="true",
    DEMO_PASSWORD=secrets.token_hex(12),
    PORT=str(api),
    SERVER_ADDRESS="127.0.0.1",
    BACKEND_URL=f"http://127.0.0.1:{api}",
    FRONTEND_PORT=str(ui),
    BASE_URL=f"http://127.0.0.1:{ui}",
    COOKIE_SECURE="false",
)


def run(args, **kwargs):
    return sp.run(args, env=env, check=True, **kwargs)


def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        proc.wait(timeout=10)


with (
    tempfile.TemporaryDirectory(prefix="image-lab-", dir=out) as tmp,
    ExitStack() as stack,
):
    d = Path(tmp)
    uploads = d / "uploads"
    env.update(UPLOAD_DIR=str(uploads))
    os.environ.update(
        BASE_URL=env["BACKEND_URL"], LIVE_TEST_PASSWORD=env["DEMO_PASSWORD"]
    )
    os.environ.pop("RESUME_REPORT", None)
    spec = importlib.util.spec_from_file_location(
        "workflow", Path(__file__).with_name("live-workflow.py")
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    Client = module.Client
    root = env["BACKEND_URL"] + "/api/v1"
    assert root.startswith("http://127.0.0.1:")
    mysql = [
        bin / "mysqld.exe",
        "--no-defaults",
        "--datadir=" + str(d / "db"),
        "--mysqlx=0",
        "--bind-address=127.0.0.1",
        f"--port={dbport}",
        "--innodb-buffer-pool-size=32M",
        "--console",
    ]
    run(mysql + ["--initialize-insecure"], stdout=sp.DEVNULL, stderr=sp.PIPE)
    init = d / "init.sql"
    init.write_text(
        f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{pwd}';\nCREATE DATABASE campus_test;\n"
    )
    server = sp.Popen(
        mysql + ["--init-file=" + str(init)], stdout=sp.DEVNULL, stderr=sp.DEVNULL
    )
    stack.callback(stop, server)
    opts = ["--no-defaults", "-uroot", "-h127.0.0.1", "-P" + str(dbport)]

    def sql(query):
        return (
            run(
                [bin / "mysql.exe", *opts, "campus_test", "-N"],
                input=query.encode(),
                stdout=sp.PIPE,
                stderr=sp.PIPE,
            )
            .stdout.decode()
            .strip()
        )

    for n in range(90):
        try:
            print("MySQL", sql("SELECT VERSION();"), flush=True)
            break
        except sp.CalledProcessError:
            if server.poll() is not None or n == 89:
                raise
            time.sleep(0.3)

    def shutdown():
        run([bin / "mysqladmin.exe", *opts, "shutdown"])
        server.wait(timeout=12)

    stack.callback(shutdown)
    schema = Path("backend/src/main/resources/schema.sql").read_text("utf8")
    try:
        sql(schema)
    except sp.CalledProcessError as e:
        print(e.stderr)
        raise
    logfile = stack.enter_context((out / "java.log").open("wb"))
    app = sp.Popen(
        [
            jdk / "java.exe",
            "-Xmx256m",
            "-XX:ActiveProcessorCount=2",
            "-XX:MaxMetaspaceSize=160m",
            "-Xlog:gc",
            "-jar",
            jar,
        ],
        env=env,
        stdout=logfile,
        stderr=sp.STDOUT,
    )
    stack.callback(stop, app)
    proxy = sp.Popen(
        ["node", os.environ.get("IMAGE_FRONTEND_SERVER", "tools/frontend-dev.cjs")],
        env=env,
    )
    stack.callback(stop, proxy)
    for i in range(100):
        try:
            if (
                http.urlopen(env["BASE_URL"] + "/api/v1/auth/csrf", timeout=2).status
                == 200
            ):
                break
        except OSError:
            if app.poll() is not None or i == 99:
                print((out / "java.log").read_text(errors="replace")[-1600:])
                raise
            time.sleep(0.3)

    def create(u):
        return u.call(
            "/work-orders",
            "POST",
            dict(
                title="Image test",
                description="Local synthetic image",
                category="电气",
                building=1,
                room="101",
            ),
            201,
        )["id"]

    start = time.monotonic()

    def elapsed():
        return round(time.monotonic() - start, 3)

    log = stack.enter_context((out / "result.jsonl").open("w", encoding="utf8"))
    lock = threading.Lock()

    def emit(kind, **data):
        with lock:
            print(
                json.dumps(dict(sec=elapsed(), kind=kind, **data)), file=log, flush=True
            )

    emit("build", sha256=hashlib.sha256(jar.read_bytes()).hexdigest())
    u = Client("student", "user")
    m = Client("logistics", "logistics")
    w = Client("electrician", "logistics")
    watch = Client("logistics", "logistics")
    oid = create(u)
    phase = "startup"
    stopping = threading.Event()
    halt = []

    def monitor():
        proc = psutil.Process(app.pid)
        proc.cpu_percent()
        swap = psutil.swap_memory().used
        high = busy = 0
        while not stopping.is_set():
            tick = time.monotonic()
            try:
                gc = (
                    sp.check_output([jdk / "jstat.exe", "-gc", str(app.pid)], timeout=4)
                    .decode()
                    .splitlines()
                )
                fields = dict(zip(gc[0].split(), gc[1].split()))
                heap = (
                    sum(
                        float(fields[k].replace(",", "."))
                        for k in ["S0U", "S1U", "EU", "OU"]
                    )
                    / 1024
                )
                cpu = proc.cpu_percent() / 2
                avail = psutil.virtual_memory().available / M
                growth = (psutil.swap_memory().used - swap) / M
                free = shutil.disk_usage(d).free / M
                probe = time.monotonic()
                status = watch.call("/statistics", expected=None)
                delay = round(1000 * (time.monotonic() - probe), 1)
                emit(
                    "monitor",
                    phase=phase,
                    cpu=cpu,
                    heap=round(heap, 1),
                    rss=round(proc.memory_info().rss / M),
                    available=round(avail),
                    swapDelta=round(growth),
                    diskFree=round(free),
                    gc=fields["GCT"],
                    full=fields["FGC"],
                    probe=delay,
                    status=status,
                )
                high = high + 1 if heap > 230.4 else 0
                busy = busy + 1 if cpu >= 95 else 0
                for flag, reason in [
                    (high >= 3, "heap"),
                    (busy >= 30, "cpu"),
                    (avail < 150, "memory"),
                    (growth > 300, "swap"),
                    (free < 4096, "disk"),
                    (delay > 3000 or status != 200, "probe"),
                ]:
                    if flag and reason not in halt:
                        halt.append(reason)
                        print("STOP", reason)
            except Exception as e:
                if not stopping.is_set():
                    halt.append(type(e).__name__)
                    print("monitor:", str(e)[:180])
                return
            stopping.wait(max(0, 1 + tick - time.monotonic()))

    monitor_thread = threading.Thread(target=monitor, daemon=True)
    monitor_thread.start()
    stack.callback(monitor_thread.join, 8)
    stack.callback(stopping.set)

    def upload(client, order, label, data, gate=None):
        png = data.startswith(b"\x89PNG")
        ext = label if label in ("heic", "gif") else ("png" if png else "jpeg")
        boundary = secrets.token_hex(18)
        body = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.{ext}"\r\nContent-Type: image/{ext}\r\n\r\n'.encode()
            + data
            + f"\r\n--{boundary}--\r\n".encode()
        )
        req = http.Request(
            f"{root}/work-orders/{order}/attachments",
            data=body,
            headers={
                "Content-Type": "multipart/form-data; boundary=" + boundary,
                "X-CSRF-Token": client.token,
            },
        )
        if gate:
            gate.wait(timeout=10)
        begin = time.monotonic()
        key = None
        try:
            with client.op.open(req, timeout=60) as r:
                code = r.status
                key = json.load(r)["id"]
        except http.HTTPError as e:
            code = e.code
            e.close()
        except OSError:
            code = 0
        ms = round((time.monotonic() - begin) * 1000, 1)
        file = next(uploads.glob(key + ".*"), None) if key else None
        emit(
            "upload",
            phase=phase,
            label=label,
            order=order,
            code=code,
            ms=ms,
            key=key,
            size=len(data),
            stored=file.stat().st_size if file else 0,
        )
        return code, key

    def verify(client, key, expected=None):
        with client.op.open(f"{root}/attachments/{key}", timeout=30) as r:
            raw = r.read()
            with Image.open(BytesIO(raw)) as image:
                image.load()
                assert r.headers.get_content_type() == Image.MIME[image.format]
                assert raw == next(uploads.glob(key + ".*")).read_bytes()
                if expected:
                    assert image.size == expected
                return image.size

    from image_samples import SAMPLES, samples

    fixtures_map = (
        dict(samples())
        if fixtures is None
        else {
            f"{ext}-{size:g}": (fixtures / f"{ext}-{size:g}").read_bytes()
            for ext, _, _, size in SAMPLES
        }
    )
    phase = "serial"
    if not args.functional and not args.load_only:
        for label, data in fixtures_map.items():
            if halt:
                break
            expected = Image.open(BytesIO(data)).size
            limit = 6_000_000 if args.release and label.startswith("jpg") else 4_000_000
            if args.candidate and expected[0] * expected[1] > limit:
                expected = tuple((x + 1) // 2 for x in expected)
            for i in range(10):
                if halt:
                    break
                code, key = upload(u, oid, label, data)
                if code != 201:
                    halt.append("serial-upload")
                    break
                try:
                    shape = verify(m, key, expected)
                except http.HTTPError as e:
                    emit("readError", label=label, code=e.code)
                    halt.append("read failure")
                    break
                emit("read", label=label, shape=shape)
            print(elapsed(), label, i + 1, code)
    if not args.load_only and not halt:
        phase = "boundary"
        for label, data, expected in boundaries():
            if halt:
                break
            code, key = upload(u, oid, label, data)
            shape = verify(m, key) if key else None
            emit("case", label=label, expected=expected, code=code, shape=shape)
            print(label, code, shape)
            if label == "portrait" and shape != (180, 320):
                print("WARN: EXIF orientation not preserved")
                if args.release:
                    halt.append("wrong EXIF orientation")
            if args.release and label == "portrait" and key:
                with Image.open(uploads / (key + ".jpg")) as photo:
                    assert not photo.getexif()
                    assert photo.getpixel((150, 25))[0] > 200
                    assert photo.getpixel((25, 25))[0] < 60
            if code != expected:
                print("WARN: unexpected HTTP status", label, "expected", expected)
                if args.candidate:
                    halt.append("boundary regression")
        from PIL import ImageDraw

        image = Image.new("RGB", (4000, 3000), "skyblue")
        drawing = ImageDraw.Draw(image)
        for x in range(0, 4000, 240):
            for y in range(200, 3000, 360):
                drawing.rectangle(
                    (x, y, x + 140, y + 170), fill="grey", outline="white", width=8
                )
        from image_samples import encode

        if not halt:
            code, key = upload(u, oid, "building", encode(image, quality=90))
            assert code == 201
            emit("building", shape=verify(m, key))
    import datetime

    if halt:
        raise SystemExit("Stopped before workflow: " + ",".join(halt))
    phase = "workflow"
    admin = Client("admin", "logistics")
    clients = []
    orders = []
    for i in range(15):
        name = f"images{i:02}"
        admin.call(
            "/accounts",
            "POST",
            dict(
                username=name,
                password=env["DEMO_PASSWORD"],
                name=name,
                role="USER",
                skill="",
                building=1,
            ),
            201,
        )
        client = Client(name, "user")
        clients.append(client)
        orders.append(create(client))

    sample = fixtures_map["jpg-0.0976562"]
    owner = clients[0]
    job = create(owner)
    route = f"/work-orders/{job}"
    code, first = upload(owner, job, "report", sample)
    assert code == 201
    assert verify(m, first) == (640, 480)
    deadline = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=1)

    def review(job, approved):
        m.call(
            f"/work-orders/{job}/reviews",
            "POST",
            dict(
                approved=approved,
                deadlineAt=deadline.isoformat(),
                durationMinutes=15,
                emergency=False,
                note="Local check",
            ),
            201,
        )

    review(job, True)
    w.call(route + "/acceptances", "POST", expected=201)
    assert verify(w, first) == (640, 480)
    code, second = upload(w, job, "repair", fixtures_map["png-1"])
    assert code == 201 and first != second
    assert verify(owner, second) == (1280, 720)
    w.call(route + "/repair-records", "POST", {"note": "Done"}, 201)
    owner.call(route + "/confirmations", "POST", {"resolved": True, "note": "OK"}, 201)
    assert upload(owner, job, "closed", sample)[0] == 409
    rejected = create(owner)
    assert upload(owner, rejected, "report", sample)[0] == 201
    review(rejected, False)
    assert upload(owner, rejected, "rejected", sample)[0] == 409
    sql(
        f"UPDATE work_orders SET updated_at=NOW()-INTERVAL 60 DAY WHERE id IN ({job},{rejected})"
    )
    assert {x["id"] for x in owner.call("/work-orders?archived=true")} == {
        job,
        rejected,
    }
    assert verify(owner, second) == (1280, 720)
    emit("workflow", completed=job, rejected=rejected, archived=2)
    print("workflow OK", elapsed())

    def load():
        from concurrent.futures import ThreadPoolExecutor

        def batch(n, label, i):
            global phase
            phase = f"{n}/{label}/{i}"
            gate = threading.Barrier(n)
            with ThreadPoolExecutor(n) as pool:
                futures = [
                    pool.submit(upload, c, k, label, fixtures_map[label], gate)
                    for c, k in zip(clients[:n], orders[:n])
                ]
                codes = [f.result()[0] for f in futures]
            emit("batch", n=n, label=label, index=i, codes=codes)
            print(elapsed(), phase, codes)
            if any(code != 201 for code in codes):
                halt.append("upload failure")
            if app.poll() is not None or "OutOfMemoryError" in (
                out / "java.log"
            ).read_text(errors="ignore"):
                halt.append("JVM failure")

        done = int(os.environ.get("IMAGE_SKIP_BATCHES", "0"))
        assert 0 <= done < 9 * args.rounds
        if not args.functional:
            emit("loadStart", skipped=done)
            for n in (5, 10, 15):
                for label in ("jpg-1", "jpg-3", "jpg-4.9"):
                    for i in range(1, args.rounds + 1):
                        if halt:
                            break
                        if done:
                            done -= 1
                            continue
                        batch(n, label, i)
                        time.sleep(1)
            emit("loadEnd", stop=halt.copy())
            print("load ended", halt)

    def audit():
        global phase
        phase = "audit"
        stopping.set()
        monitor_thread.join(8)
        rows = sql("SELECT id,order_id,content_type FROM attachments ORDER BY id")
        db = {
            k: (int(order), mime)
            for k, order, mime in (line.split() for line in rows.splitlines())
        }
        files = {f.stem: f for f in uploads.iterdir()}
        records = [
            json.loads(line) for line in (out / "result.jsonl").read_text().splitlines()
        ]
        accepted = {
            row["key"]: row["order"]
            for row in records
            if row["kind"] == "upload" and row["code"] == 201
        }
        missing = len(db.keys() - files.keys())
        extra = len(files.keys() - db.keys())
        wrong = sum(db.get(k, (0,))[0] != order for k, order in accepted.items())
        emit(
            "audit",
            files=len(files),
            rows=len(db),
            missing=missing,
            extra=extra,
            wrong=wrong,
            accepted=len(accepted),
            bytes=sum(f.stat().st_size for f in files.values()),
        )
        print("audit", len(db), len(files), missing, extra, wrong)
        if args.restore:
            import tarfile

            dump = run(
                [
                    bin / "mysqldump.exe",
                    *opts,
                    "--single-transaction",
                    "--no-tablespaces",
                    "campus_test",
                ],
                stdout=sp.PIPE,
                stderr=sp.PIPE,
            ).stdout
            sql("CREATE DATABASE restored")
            run([bin / "mysql.exe", *opts, "restored"], input=dump, stderr=sp.PIPE)
            assert rows == sql(
                "SELECT id,order_id,content_type FROM restored.attachments ORDER BY id"
            )
            backup = d / "backup.tar"
            with tarfile.open(backup, "w") as tar:
                for k in db:
                    tar.add(files[k], arcname=files[k].name)
            restored = d / "restored"
            restored.mkdir()
            with tarfile.open(backup) as tar:
                for k in db:
                    target = restored / files[k].name
                    with (
                        tar.extractfile(target.name) as source,
                        target.open("wb") as dest,
                    ):
                        shutil.copyfileobj(source, dest)
                    assert (
                        hashlib.sha256(target.read_bytes()).digest()
                        == hashlib.sha256(files[k].read_bytes()).digest()
                    )
            emit("restore", verified=len(db))
            print("restore OK", len(db))
        assert not (missing or extra or wrong) and len(accepted) == len(db)

    def run_ui():
        env["CHECK_UPLOAD_PROGRESS"] = "1" if args.release else "0"
        fixture = d / "synthetic.jpg"
        fixture.write_bytes(fixtures_map["jpg-0.0976562"])
        env.update(IMAGE_FIXTURE=str(fixture), IMAGE_OUTPUT=str(out / "ui.json"))
        run(["node", "tests/image-ui.cjs"])

    if args.ui and not halt:
        phase = "ui"
        run_ui()
        ui_report = json.loads((out / "ui.json").read_text())
        for item in ui_report["images"]:
            emit("upload", phase=phase, code=201, **item)
        if args.candidate and not all(
            c["repairDraft"] and c["confirmDraft"] for c in ui_report["checks"]
        ):
            halt.append("lost draft")
    if not args.functional and args.candidate and not halt:
        load()
    audit()
    if halt:
        raise SystemExit("Stopped: " + ",".join(halt))
