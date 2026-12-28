"""Run a packed plugin under a fresh local DSH web profile. Requires psutil."""
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tarfile
import tempfile
import threading
import time

import psutil


def instrument(plugin, cadence=False):
    # Patch only the unpacked test copy. Fail loudly if the measured boundaries move.
    def edit(name, changes):
        file = plugin / name
        text = file.read_text("utf8")
        for old, new in changes:
            if text.count(old) != 1:
                raise RuntimeError(f"Probe boundary changed: {old}")
            text = text.replace(old, new)
        file.write_text("import { trace, io } from './probe.mjs'\n" + text, encoding="utf8")

    (plugin / "probe.mjs").write_bytes(Path(__file__).with_name("dsh-probe.mjs").read_bytes())
    if cadence:
        with (plugin / "probe.mjs").open("a", encoding="utf8") as probe:
            probe.write("\nwatchCadence()\n")
    edit("library-index.js", [
        ("async function stamp(", "function stamp(file) { return io(() => fileStamp(file)) }\nasync function fileStamp("),
        ("function readBuffer(", "function readBuffer(...args) { return io(() => rawBuffer(...args)) }\nfunction rawBuffer("),
    ])
    if "resource:async" in (plugin / "index.js").read_text("utf8"):
        # The TS build shortens callback parameter names. Match just the
        # registration, preserving both its async callback and the DSH context.
        edit("index.js", [
            ("resource:async", "resource:trace(async"),
            ('}),"readkit: library api"', ')}),"readkit: library api"'),
        ])
    else:
        edit("index.js", [
            ("resource: async (request) => {", "resource: trace(async (request) => {"),
            ("    },\n  }), 'readkit: library api'", "    }),\n  }), 'readkit: library api'"),
        ])


def prepare(root, package, probe=False, browser=False, python=None):
    web = root / "home/profiles/web"
    plugin = web / "node_modules/dsh-readkit"
    plugin.mkdir(parents=True)
    with tarfile.open(package) as archive:
        for item in archive:
            if item.isfile() and item.name.startswith("package/"):
                item.name = item.name[8:]
                archive.extract(item, plugin, filter="data")
    if probe:
        instrument(plugin, probe == "cadence")
    (web / "package.json").write_text(json.dumps({
        "name": "dsh-profile-web", "private": True,
        "dependencies": {"dsh-readkit": "file:" + package.as_posix()},
        "dsh": {"profile": {"bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-readkit"]}}
    }), encoding="utf8")
    (web / "cordis.yml").write_text("[]\n")
    library = root / "books"
    (web / "cordis.patch.yml").write_text(json.dumps([{"id": "readkit", "config": {
        "python": python or "missing-python-only-for-test", "library": str(library)}}]))
    toc = [dict(no=i+1, title="Chapter", file=f"{i}.md", chars=40000) for i in range(6)]
    body = "\n\n".join(["山谷河流" * 50] * 200) if browser else "山谷河流" * 10000
    for i in range(12):
        name = f"book{i}"
        book = library / name
        (book / "chapters").mkdir(parents=True)
        (book / "00_meta.json").write_text(json.dumps(dict(book=name, toc=toc, chapters=6, chars=240000)))
        for ch in toc:
            (book / "chapters" / ch["file"]).write_text(
                "# Chapter\n\n" + body + f"\nneedle {name} {ch['no']}", encoding="utf8")
    return library


@contextmanager
def connect(proc, library, probe=False):
    for line in proc.stdout:
        match = re.search(r"127[.]0[.]0[.]1:(\d+)/[?]token=([\w-]+)", line)
        if match:
            break
    else:
        raise RuntimeError("Startup failed")
    threading.Thread(target=lambda: sum(1 for _ in proc.stdout), daemon=True).start()
    port = int(match[1])
    origin = f"http://127.0.0.1:{port}"
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    conn.request("GET", "/?token="+match[2])
    res = conn.getresponse()
    cookie = res.getheader("Set-Cookie").split(";")[0]
    res.read()
    conn.close()
    times = {}

    def request(url, data=None, client=conn, samples=None):
        start = time.monotonic()
        client.request("GET" if data is None else "POST", "/readkit/api/"+url,
                     None if data is None else json.dumps(data),
                     {"Cookie": cookie, "Origin": origin, "Content-Type": "application/json"})
        response = client.getresponse()
        headers = time.monotonic()
        body = response.read()
        received = time.monotonic()
        assert response.status == 200, (url, response.status)
        result = json.loads(body)
        end = time.monotonic()
        route = url.split("?")[0]
        if samples is None:
            times.setdefault(route, []).append((end-start)*1000)
        else:
            metrics = dict(route=route, total=(end-start)*1000, body=(received-headers)*1000,
                           parse=(end-received)*1000)
            if probe:
                metrics.update(json.loads(response.getheader("X-Readkit-Probe")))
                metrics["outside"] = (headers-start)*1000-metrics["host"]
            samples.append(metrics)
        return result

    assert Path(request("books")["library"]) == library
    conn.close()  # The peer host can take longer to start than the keep-alive timeout.
    try:
        request.reset = conn.close
        request.library = library
        request.browser = dict(origin=origin, cookie=cookie)
        request.connection = lambda: http.client.HTTPConnection("127.0.0.1", port, timeout=20)
        yield request, times
    finally:
        conn.close()


def read_cycle(request, cycles, dense=False):
    name, no = f"book{cycles%12}", cycles//12%6+1
    ch = request(f"chapter?id={name}&no={no}")
    assert ch["text"].endswith(f"needle {name} {no}")
    if dense:
        found = request(f"search?id={name}&q=%E5%B1%B1")
        assert found["total"] == 60000 and found["truncated"]
        assert len(found["results"]) == 100 and all(hit["match"] == "山" for hit in found["results"])
        return name, no, ch
    found = request(f"search?id={name}&q=needle")
    assert found["total"] == 6
    assert [hit["no"] for hit in found["results"]] == list(range(1, 7))
    return name, no, ch


def cadence_search(request, seconds, reverse):
    """Compare a no-op through DSH with a real warm search on the same connection."""
    empty, search = "__empty", "search?id=book11&q=needle"
    for _ in range(24):
        assert request(search)["total"] == 6
    order = [empty, search, search, empty]
    if reverse:
        order = [search if route == empty else empty for route in order]
    observed = 0
    for phase, route in enumerate([None, *order]):
        checkpoint = request("__ticks")
        start = time.monotonic()
        samples = []
        if route is None:
            time.sleep(seconds)
            request.reset()
        while route and time.monotonic() - start < seconds:
            sent = time.monotonic()
            result = request(route, samples=samples)
            row = samples[-1]
            row["sent"] = (sent-start)*1000
            assert (result == {} if route == empty else result["total"] == 6)
            # Bound request rate on the no-op, without counting this in latency.
            if route == empty:
                time.sleep(.003)
        time.sleep(.025)
        ticks = request("__ticks")
        observed += len(ticks["polls"])
        # Count only overlap inside the route. Time waiting in the host queue
        # is outside these bounds and cannot be attributed from this clock.
        slow = [row for row in samples if row["total"] >= 10]
        overlap = sum(any(a < row["start"] + row["host"] and b > row["start"]
                          for a, b in ticks["polls"]) for row in slow)
        print(json.dumps(dict(phase=phase, route=route or "idle", hostStart=checkpoint["at"],
                              hostEnd=ticks["at"], gaps=ticks["gaps"], polls=ticks["polls"],
                              slow10=len(slow), overlap10=overlap, samples=samples)), flush=True)
    if not observed:
        raise RuntimeError("No DSH pollWatches timer observed. Check the host version and HMR settings.")


def repeat_search(host, request, label, run, count, seconds, resume=False):
    """Same checkpoints in fresh, serial hosts. Do not attribute the whole tree to the plugin."""
    def sample(phase):
        root = host.memory_info()
        children = 0
        for child in host.children(recursive=True):
            try:
                children += child.memory_info().rss
            except psutil.NoSuchProcess:
                pass
        # Windows exposes the host process high-water mark even if it
        # occurred before the first successful HTTP request.
        row = dict(label=label, run=run, phase=phase,
                   hostMiB=round(root.rss/2**20, 2), treeMiB=round((root.rss+children)/2**20, 2))
        if hasattr(root, "peak_wset"):
            row["hostPeakMiB"] = round(root.peak_wset/2**20, 2)
        print(json.dumps(row), flush=True)

    sample("shelf")
    for cycle in range(24):
        read_cycle(request, cycle)
        if cycle in (0, 11, 23):
            sample(f"cycle{cycle+1}")
    request.reset()
    # Fixed deadlines keep the total idle window at 10s even when enumerating
    # children is slow. A single endpoint can miss a late working-set drop.
    idle = time.monotonic()
    for second in (1, 3, 5, 8, 10):
        time.sleep(max(0, idle + second - time.monotonic()))
        sample(f"idle{second}")

    # Resume mode includes the reconnect and first query. Keep timing separate from
    # memory collection, comparison of results and writing the report.
    samples = []
    starts = []
    i = 0
    warmup = 0 if resume else 24
    while seconds or i < warmup + count:
        # Client monotonic clock only. Include inter-request assertions and
        # scheduling gaps in cadence analysis, but not in response times.
        if i >= warmup:
            start = time.monotonic()
            if starts and seconds and start - starts[0] >= seconds:
                break
            starts.append(start)
        result = request("search?id=book11&q=needle", samples=samples)
        assert result["total"] == 6 and len(result["results"]) == 6
        for no, match in enumerate(result["results"], 1):
            assert (match["no"], match["line"], match["match"]) == (no, 4, "needle")
        if i + 1 == warmup:
            samples.clear()
        i += 1
    ms = [round(row["total"], 3) for row in samples]
    # Keep the same uninstrumented plugin. Time to headers includes both the
    # local socket and host processing. Preserve per-request alignment.
    # Assign by unrounded start, so a response spanning the boundary
    # belongs to exactly one window. Compute only after the last request.
    split = sum(t - starts[0] < 2 for t in starts) if resume else None
    print(json.dumps(dict(label=label, run=run, phase="repeat", ms=ms, warmup=warmup, splitAt2s=split,
                          startMs=[round((t-starts[0])*1000, 3) for t in starts],
                          headersMs=[round(s["total"]-s["body"]-s["parse"], 3) for s in samples],
                          bodyMs=[round(s["body"], 3) for s in samples],
                          parseMs=[round(s["parse"], 3) for s in samples],
                          p95=sorted(ms)[math.ceil(.95*len(ms))-1])), flush=True)
    sample("afterSearch")


def exercise(host, request, times, duration, interval=.25):
    start = time.monotonic()
    previous = start
    excluded = 0
    cycles = updates = peak = 0
    last_update = {}
    report = 60
    while True:
        name, no, ch = read_cycle(request, cycles)
        if cycles % 13 == 0:
            books = request("books")["books"]
            assert len(books) == 12
            book = next(b for b in books if b["id"] == name)
            if name in last_update:
                assert book["reading"]["updated"] == last_update[name]
            request("reading", dict(id=name, readingKey=book["readingKey"],
                    base=(book.get("reading") or {}).get("updated", 0),
                    state=dict(last=no, updated=cycles+1, positions={}, completed=[no],
                               mode="original", ratio=15, level="B2")))
            ref = dict(id=name, no=no, sourceHash=ch["sourceHash"])
            count = len(request("retell", dict(ref, action="list"))["versions"])
            saved = request("retell", dict(ref, action="save", base=count, text=f"version {cycles}"))
            assert len(saved["versions"]) == count+1
            last_update[name] = cycles+1
            updates += 1
        cycles += 1
        rss = sum(p.memory_info().rss for p in [host, *host.children(recursive=True)])/2**20
        peak = max(peak, rss)
        now = time.monotonic()
        # Never count a suspended machine or an unusually long stall as active testing.
        if now-previous > 5:
            excluded += now-previous
        previous = now
        elapsed = now-start-excluded
        if elapsed >= report or elapsed >= duration or cycles == 1:
            print(json.dumps(dict(seconds=round(elapsed, 2), excluded=round(excluded, 2), cycles=cycles, updates=updates,
                  rss=round(rss, 2), peak=round(peak, 2),
                  p95={k: round(sorted(v)[math.ceil(.95*len(v))-1], 2) for k, v in times.items()})), flush=True)
            times.clear()
            if elapsed >= duration:
                break
            report = int(elapsed//60+1)*60
        time.sleep(interval)


@contextmanager
def launch(package, cli, probe=False, browser=False, python=None):
    with tempfile.TemporaryDirectory(prefix="rk-dsh-") as tmp:
        root = Path(tmp)
        library = prepare(root, package, probe, browser, python)
        with serve(root, cli, library, probe) as session:
            yield session


@contextmanager
def serve(root, cli, library, probe=False):
    preload = ["--import", Path(__file__).with_name("dsh-clock.mjs").resolve().as_uri()] if probe == "cadence" else []
    with subprocess.Popen(["node", *preload, cli, "web", "--no-open", "--host", "127.0.0.1", "--port", "0"],
                          cwd=root, env=dict(os.environ, DSH_HOME=str(root/"home")),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                          encoding="utf8", errors="replace") as proc:
        try:
            with connect(proc, library, probe) as (request, times):
                request.browser["client"] = str(root / "home/profiles/web/node_modules/dsh-readkit/client.js")
                yield psutil.Process(proc.pid), request, times
        finally:
            proc.terminate()
            proc.wait(timeout=12)


def browse(host, request, times, duration):
    # Only the child test gets the disposable profile cookie, never argv or a log.
    script = Path(__file__).resolve().parents[2] / "tests/browser/soak.mjs"
    with subprocess.Popen(["node", script], stdin=subprocess.PIPE, text=True, encoding="utf8") as child:
        try:
            child.stdin.write(json.dumps(dict(request.browser, duration=duration)))
            child.stdin.close()
            start = time.monotonic()
            report = cycles = peak = 0
            while child.poll() is None:
                if time.monotonic() - start > duration + 150:
                    raise TimeoutError("Browser soak stalled")
                read_cycle(request, cycles, cycles % 5 == 0)
                cycles += 1
                rss = sum(p.memory_info().rss for p in [host, *host.children(recursive=True)]) / 2**20
                peak = max(peak, rss)
                elapsed = time.monotonic() - start
                if elapsed >= report:
                    print(json.dumps(dict(kind="host", seconds=round(elapsed, 2), cycles=cycles,
                                          rss=round(rss, 2), peak=round(peak, 2))), flush=True)
                    report += 60
                    times.clear()
                time.sleep(.3)
            if child.returncode:
                raise RuntimeError("Browser run failed")
            books = request("books")["books"]
            saved = [b["reading"]["positions"] for b in books if b.get("reading")]
            positions = [p for row in saved for p in row.values()]
            assert positions and all(0 < p["ratio"] <= 1 for p in positions)
            print(json.dumps(dict(kind="verified", saved=len(saved), positions=len(positions),
                                  cycles=cycles, peak=round(peak, 2))), flush=True)
        finally:
            if child.poll() is None:
                child.terminate()


def compare(base, candidate):
    # Same synthetic books, different DSH_HOME. Alternate who goes first,
    # including for each individual book on successive 12-book passes.
    for run in range(4):
        for _, _, times in (base, candidate):
            times.clear()
        for i in range(12 if not run else 240):
            order = (base, candidate) if (i+i//12) % 2 else (candidate, base)
            for _, request, _ in order:
                read_cycle(request, i)
        if run:
            for label, (_, _, times) in zip(("base", "candidate"), (base, candidate)):
                print(json.dumps(dict(run=run, package=label, **{
                    k: [round(sorted(v)[math.ceil(p*len(v))-1], 2) for p in (.5, .95, .99, 1)]
                    for k, v in times.items()})), flush=True)


def profile(request, count, label, run, dense=False, block=0):
    def worker(n):
        client = request.connection()
        samples = []
        try:
            for i in range(count + 12):
                if i == 12:
                    samples.clear()
                read_cycle(lambda url: request(url, client=client, samples=samples), i + 3*n, dense)
            return samples
        finally:
            client.close()

    with ThreadPoolExecutor(max_workers=4) as pool:
        for batch in pool.map(worker, range(4)):
            for row in batch:
                print(json.dumps(dict(package=label, run=run, block=block, **{
                    k: round(v, 3) if isinstance(v, float) else v for k, v in row.items()})), flush=True)


def summarize(file):
    with open(file, encoding="utf-8-sig") as stream:
        rows = [json.loads(line) for line in stream]
    if len(rows) != 4800:
        raise ValueError(f"Expected 4800 paired samples, got {len(rows)}")
    for route in ("chapter", "search"):
        paired = {}
        run_p99 = {}
        for label in ("base", "candidate"):
            samples = [r for r in rows if r["package"] == label and r["route"] == route]
            times = []
            for run in (1, 2, 3):
                group = sorted(r["total"] for r in samples if r["run"] == run)
                if len(group) != 400:
                    raise ValueError(f"Incomplete group: {route} {label} {run}")
                times.append([round(group[i], 2) for i in (199, 379, 395, 399)])
            run_p99[label] = [row[2] for row in times]
            if "block" in rows[0]:
                blocks = []
                for run in range(1, 4):
                    for block in range(1, 5):
                        group = sorted(r["total"] for r in samples if r["run"] == run and r["block"] == block)
                        if len(group) != 100:
                            raise ValueError(f"Incomplete block: {route} {label} {run} {block}")
                        blocks.append(group[98])
                paired[label] = blocks
            tail = sorted(samples, key=lambda r: r["total"])[-12:]
            fields = ("total", "body", "parse")
            if "host" in samples[0]:
                fields += ("io", "other", "busy", "lag", "outside")
            print(json.dumps(dict(route=route, package=label, p50_p95_p99_max=times,
                                  slowest12={k: round(statistics.median(r[k] for r in tail), 2)
                                             for k in fields})))
        if paired:
            # Adjacent blocks expose direction changes hidden by aggregate P99.
            changes = [b-a for a, b in zip(paired["base"], paired["candidate"])]
            # Odd blocks start with the baseline. Compare both orders separately.
            by_order = {label: round(statistics.median(changes[i::2]), 3)
                        for i, label in enumerate(("baseFirst", "candidateFirst"))}
            medians = {label: statistics.median(values) for label, values in run_p99.items()}
            print(json.dumps(dict(route=route, p99Median=medians,
                                  faster=sum(x < 0 for x in changes), **by_order,
                                  blocks=len(changes), medianP99Delta=round(statistics.median(changes), 3))))


if __name__ == "__main__":
    if sys.argv[1] == "--summary":
        summarize(sys.argv[2])
        sys.exit(0)
    if sys.argv[1] == "--cadence":
        import argparse
        parser = argparse.ArgumentParser(description="Time isolated DSH polling and hot searches")
        parser.add_argument("package", type=Path)
        parser.add_argument("seconds", type=int, choices=range(1, 31))
        parser.add_argument("--reverse", action="store_true")
        parser.add_argument("--interval", type=int, default=0)
        parser.add_argument("--cli", type=Path)
        options = parser.parse_args(sys.argv[2:])
        if options.interval and not 100 <= options.interval <= 2000:
            parser.error("interval must be 100–2000 ms or 0 for the host default")
        cli = options.cli or Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js"
        os.environ["READKIT_TEST_POLL_MS"] = str(options.interval)
        with launch(options.package.resolve(), cli.resolve(), "cadence") as (_, request, _):
            cadence_search(request, options.seconds, options.reverse)
        sys.exit(0)
    if sys.argv[1] == "--repeat":
        import argparse
        parser = argparse.ArgumentParser(description="Serial ABBA searches on unmodified DSH packages")
        parser.add_argument("base", type=Path)
        parser.add_argument("candidate", type=Path)
        parser.add_argument("cli", nargs="?", type=Path)
        parser.add_argument("--interleave", action="store_true",
                            help="interleave four launches of the identical candidate as a time control")
        parser.add_argument("--resume", action="store_true",
                            help="time from first reconnect after idle and mark the first two seconds")
        window = parser.add_mutually_exclusive_group()
        window.add_argument("--samples", type=int, default=180)
        window.add_argument("--seconds", type=int, choices=range(1, 31))
        options = parser.parse_args(sys.argv[2:])
        if options.resume and (not options.seconds or options.seconds <= 2):
            parser.error("--resume requires --seconds greater than 2")
        if not 1 <= options.samples <= 30000:
            parser.error("samples must be 1–30000 per launch")
        cli = options.cli or Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js"
        # Two AB and two BA comparisons. Each label has the same mean
        # launch position. The control reuses the exact candidate archive.
        packages = {"A": ("base", options.base.resolve()),
                    "B": ("candidate", options.candidate.resolve()),
                    "C": ("control", options.candidate.resolve())}
        rounds = ("ACB", "BCA", "CBA", "ABC") if options.interleave else ("AB", "BA")
        for run, order in enumerate(rounds, 1):
            for code in order:
                label, package = packages[code]
                with launch(package, cli.resolve()) as (host, request, _):
                    repeat_search(host, request, label, run, options.samples, options.seconds, options.resume)
        sys.exit(0)
    steady = sys.argv[1] == "--steady"
    browser = sys.argv[1] == "--browser"
    paired = sys.argv[1] == "--compare"
    # Bare measurements keep both packaged plugins intact. Collect the
    # optional route breakdown separately to avoid timing the probe itself.
    both = sys.argv[1] in ("--tails", "--dense", "--bare", "--bare-dense")
    probe = sys.argv[1] in ("--tails", "--dense", "--profile")
    args = sys.argv[2:] if paired or both or probe or browser or steady else sys.argv[1:]
    cli = (Path(args[2]).resolve() if len(args) > 2 else
           Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js")
    with launch(Path(args[0]).resolve(), cli, probe, browser) as first:
        if browser:
            browse(*first, int(args[1]))
        elif both:
            with launch(Path(args[1]).resolve(), cli, probe) as second:
                hosts = [("base", first), ("candidate", second)]
                for run in range(1, 4):
                    for block in range(4):
                        for label, host in (hosts if block % 2 == 0 else reversed(hosts)):
                            profile(host[1], 25, label, run, sys.argv[1].endswith("dense"), block+1)
        elif probe:
            profile(first[1], int(args[1]), "single", 1)
        elif paired:
            with launch(Path(args[1]).resolve(), cli) as second:
                compare(first, second)
        else:
            exercise(*first, int(args[1]), 3 if steady else .25)
