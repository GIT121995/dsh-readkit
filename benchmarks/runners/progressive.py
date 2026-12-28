"""Live DSH progressive PDF test, isolated library only."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import time

m = runpy.run_path(str(Path(__file__).with_name("large-library.py")))
dsh = m["dsh"]


def disk(folder, phase):
    # Logical bytes, independent of the filesystem's allocation unit.
    sizes = {}
    for item in folder.rglob("*"):
        try:
            if item.is_file():
                sizes[item.name] = item.stat().st_size
        except FileNotFoundError:
            pass  # A temporary file can be renamed during a snapshot.
    result = dict(phase=phase, files=len(sizes), total=sum(sizes.values()),
                  pdf=sum(n for name, n in sizes.items() if name.lower().endswith(".pdf")),
                  png=sum(n for name, n in sizes.items() if name.endswith(".png")),
                  checkpoints=sum(n for name, n in sizes.items() if name.startswith("rapidocr-")))
    print(json.dumps(result), flush=True)
    return result


def worker(host, staged):
    for child in host.children(recursive=True):
        argv = child.cmdline()
        if "--progressive" in argv and str(staged) in argv:
            return child
    raise AssertionError("expected disposable ingest process")


def wait_for(request, state, minimum=0):
    deadline = time.monotonic()+120
    while time.monotonic() < deadline:
        job, = request("scans")["jobs"]
        if job["state"] == state and job["done"] >= minimum:
            return job
        time.sleep(.25)
    raise TimeoutError(job)


def queued(request, file):
    other = file.with_name("Second.pdf")
    m["pdf"](other, 2, False)
    start = time.monotonic()
    status, result = m["upload"](request, other, True)
    assert status == 202
    second = result["job"]["id"]
    while time.monotonic()-start < 30:
        rows = request("scans")["jobs"]
        job = next(row for row in rows if row["id"] == second)
        if job.get("stage") == "queued":
            assert job["total"] == 2 and job["done"] == 0
            client = request.connection()
            client.request("GET", f"/readkit/api/scan?id={second}&page=1",
                           headers={"Cookie": request.browser["cookie"]})
            response = client.getresponse()
            assert response.status == 200 and response.read().startswith(b"\x89PNG")
            client.close()
            print("queued first page", round(time.monotonic()-start, 3), flush=True)
            folder = request.library/".readkit/imports"/second
            image = folder/"first.png"
            disk(folder, "queued")
            return second, image.stat().st_mtime_ns if image.exists() else None
        time.sleep(.2)
    raise TimeoutError(job)


def recovery(package, cli, file):
    root = file.parent
    library = dsh["prepare"](root, package, python=sys.executable)
    with dsh["serve"](root, cli, library) as (host, request, _):
        status, result = m["upload"](request, file, True)
        assert status == 202
        job = result["job"]["id"]
        folder = library/".readkit/imports"/job
        action = f"import?scan={job}&action="
        wait_for(request, "running", 1)
        checkpoint = folder/"rapidocr-1.json"
        saved = checkpoint.stat().st_mtime_ns
        child = worker(host, folder/file.name)
        child.kill()
        child.wait(timeout=10)
        wait_for(request, "failed")
        disk(folder, "failed")
        assert request(action+"retry", {})["ok"]
        wait_for(request, "running", 2)
        child = worker(host, folder/file.name)
        assert saved == checkpoint.stat().st_mtime_ns
    # DSH is gone. Terminate only the identified temporary adapter if orphaned.
    if child.is_running():
        child.kill()
        child.wait(timeout=10)
    with dsh["serve"](root, cli, library) as (_, request, _):
        wait_for(request, "interrupted", 2)
        disk(folder, "interrupted")
        second = folder/"rapidocr-2.json"
        saved_second = second.stat().st_mtime_ns
        assert request(action+"retry", {})["ok"]
        assert wait_for(request, "ready")["book"] == "Scan"
        assert saved == checkpoint.stat().st_mtime_ns
        assert saved_second == second.stat().st_mtime_ns
        disk(folder, "recovered")
        ticket = folder/"scan.json"
        data = json.loads(ticket.read_text("utf8"))
        del data["book"]
        ticket.write_text(json.dumps(data), "utf8")
        assert wait_for(request, "ready")["book"] == "Scan"
        assert len(list(library.glob("Scan*"))) == 1
        assert request(action+"clear", {})["ok"]
        assert not folder.exists() and not disk(folder.parent, "cleared")["files"]
        assert request("chapter?id=Scan&no=1")["text"]
        print("failure, retry, interruption, resume, receipt and cleanup verified")


def main(package, pages, duration):
    cli = Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js"
    os.environ["READKIT_OCR_ENGINE"] = "rapidocr"
    with tempfile.TemporaryDirectory() as root:
        file = Path(root)/"Scan.pdf"
        m["pdf"](file, pages, True)
        if "--recover" in sys.argv:
            return recovery(package, cli, file)
        browser = "--browser" in sys.argv
        with dsh["launch"](package, cli, python=sys.executable, browser=browser) as (host, request, times):
            if browser:
                script = Path(__file__).resolve().parents[2]/"tests/browser/soak.mjs"
                subprocess.run(["node", str(script)], check=True, text=True,
                    input=json.dumps(dict(request.browser, duration=1, file=str(file),
                                          interrupt="--interrupt" in sys.argv,
                                          screenshot=str(package.with_suffix(".png")))))
                if "--interrupt" in sys.argv:
                    state = wait_for(request, "running", 1)
                    child = worker(host, request.library/".readkit/imports"/state["id"]/file.name)
                    child.kill()
                    child.wait(timeout=10)
                    wait_for(request, "failed")
                    assert request("import?scan="+state["id"]+"&action=clear", {})["ok"]
                return
            start = time.monotonic()
            status, result = m["upload"](request, file, True)
            assert status == 202 and result["ok"], (status, result)
            job = result["job"]["id"]
            print(json.dumps(dict(accepted=round(time.monotonic()-start, 3))), flush=True)
            second, image_time = queued(request, file) if "--queue" in sys.argv else (None, None)
            cycles = peak = done = 0
            first = text = published = None
            report = excluded = 0
            previous = start
            while True:
                now = time.monotonic()
                if now-previous > 15:
                    excluded += now-previous
                previous = now
                elapsed = now-start-excluded
                if published is None:
                    state = next(row for row in request("scans")["jobs"] if row["id"] == job)
                    assert state["id"] == job and state["state"] in ("running", "ready"), state
                    assert state["done"] >= done
                    done = state["done"]
                    if not first and state["total"]:
                        client = request.connection()
                        client.request("GET", f"/readkit/api/scan?id={job}&page=1",
                                       headers={"Cookie": request.browser["cookie"]})
                        response = client.getresponse()
                        image = response.read()
                        client.close()
                        assert response.status == 200 and image.startswith(b"\x89PNG"), (response.status, image[:120])
                        first = round(time.monotonic()-start, 3)
                    if done and not text:
                        page = request(f"scan?id={job}&page=1&text=1")["text"]
                        assert "MarkPage0000" in "".join(page.split()), page
                        text = round(time.monotonic()-start, 3)
                    if state["state"] == "ready":
                        published = round(time.monotonic()-start, 3)
                        assert state["book"] == "Scan" and done == pages
                        assert request("book?id=Scan")["chapters"] == pages
                        for i in range(1, pages+1):
                            body = request(f"chapter?id=Scan&no={i}")["text"]
                            expected = f"MarkPage{i-1:04d}" + "".join(m["page_lines"](i-1))
                            assert "".join(body.split("\n", 1)[1].split()) == "".join(expected.split()), i
                        imports = request.library/".readkit/imports"
                        disk(imports/job, "published")
                        assert request(f"import?scan={job}&action=clear", {})["ok"]
                        if second:
                            assert wait_for(request, "ready")["book"] == "Second"
                            disk(imports/second, "published-after-queue")
                            if image_time is not None:
                                assert image_time == (imports/second/"first.png").stat().st_mtime_ns
                                assert not (imports/second/"queued.png").exists()
                                assert not (imports/second/"queued.json").exists()
                            assert request(f"import?scan={second}&action=clear", {})["ok"]
                        assert not request("scans")["jobs"]
                        assert not disk(imports, "cleared")["files"]
                if first:
                    dsh["read_cycle"](request, cycles)
                    cycles += 1
                peak = max(peak, sum(p.memory_info().rss for p in [host, *host.children(recursive=True)])/2**20)
                end = elapsed >= duration and published is not None
                if elapsed >= report or end:
                    print(json.dumps(dict(seconds=round(elapsed, 2), first=first, text=text, done=done,
                        published=published, cycles=cycles, peak=round(peak, 2), excluded=excluded)), flush=True)
                    report += 30
                    times.clear()
                if end:
                    break
                if elapsed > max(duration, 1800)+60:
                    raise TimeoutError()
                time.sleep(3 if first and duration else .25)


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(), int(sys.argv[2]), int(sys.argv[3]))
