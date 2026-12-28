"""Measure real RapidOCR through the Agent with a disposable multi-page scan.

Run from the repo root with local PyMuPDF, RapidOCR weights, ONNX Runtime
and psutil. Only the fixture engine's reported CPU count is set to four.
"""
from contextlib import suppress
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

import psutil
import pymupdf

LONG = "--long" in sys.argv
PAGES = 120 if LONG else 12
BASE = "9856fb2" if LONG else "cf95797"

AGENT = """
import { existsSync } from 'node:fs'
import { apply } from './index.js'
const [root, library, python, file] = process.argv.slice(1)
const tools = {}
apply({ tools: { register(t) { tools[t.name] = t } }, effect(fn) { fn() },
  webServer: { register() {} } }, { root, library, python })
const controller = new AbortController()
const timer = setInterval(() => { if (existsSync(library + '.abort')) controller.abort() }, 20)
try {
  await tools.readkit.execute({ action: 'ingest', file }, { signal: controller.signal })
} catch (error) {
  if (!controller.signal.aborted) throw error
  process.exitCode = 2
} finally {
  clearInterval(timer)
}
"""


def sample(path):
    with pymupdf.open() as doc:
        for i in range(PAGES):
            with pymupdf.open() as image:
                page = image.new_page(width=360, height=480)
                page.insert_text((25, 100), f"Mountain trail {i+1}", fontsize=30)
                if LONG:
                    for row in range(8):
                        page.insert_text((25, 145+row*36), f"River valley route {row+1} mile {i+1}",
                                         fontsize=18, color=(0.1, 0.2, 0.6))
                pix = page.get_pixmap(dpi=150)
                doc.new_page(width=360, height=480).insert_image(page.rect, pixmap=pix)
        doc.save(path, deflate=True)


def measure(engine, out, file, cancel):
    start = time.monotonic()
    seen = set()
    peak = count = 0
    sent = timed_out = False
    with subprocess.Popen(["node", "--input-type=module", "-e", AGENT, engine,
                           out, sys.executable, file], stdin=subprocess.DEVNULL,
                          cwd=engine, env=dict(os.environ, READKIT_OCR_ENGINE="rapidocr")) as proc:
        node = psutil.Process(proc.pid)
        while proc.poll() is None:
            if time.monotonic() - start > (1800 if LONG else 120):
                timed_out = True
                proc.kill()
                break
            try:
                children = [p for p in node.children(recursive=True)
                            if p.name().lower().startswith("python")]
                seen.update(children)
                rss = sum(p.memory_info().rss for p in children)
                count = max(count, len(children))
                peak = max(peak, rss)
                if cancel and not sent and rss > (500 if not LONG and engine.name == "base" else 280)*2**20:
                    out.with_suffix(".abort").touch()
                    sent = True
            except psutil.NoSuchProcess:
                pass
            time.sleep(.05)
    elapsed = time.monotonic() - start
    alive = [p for p in seen if p.is_running()]
    _, left = psutil.wait_procs(alive, timeout=3)
    for p in left:
        with suppress(psutil.NoSuchProcess):
            p.kill()
            p.wait(timeout=10)
    print(engine.name, out.name, round(elapsed, 2), "s", round(peak/2**20, 1), "MiB",
          count, "processes", len(alive), "survivors", len(left), "forced stops", round(time.monotonic()-start-elapsed, 2),
          "s drain", flush=True)
    if timed_out:
        raise TimeoutError(out)
    if engine.name == "current" or not cancel:
        assert not left
    if cancel:
        assert sent and proc.returncode == 2 and not list(out.rglob("*"))
        if engine.name == "current":
            assert not alive
        return
    assert proc.returncode == 0
    book = out / file.stem
    meta = json.loads((book / "00_meta.json").read_text("utf8"))
    assert meta["extract"]["ocr"]["text_pages"] == PAGES and len(meta["toc"]) == PAGES
    return meta, [(book / "chapters" / c["file"]).read_bytes() for c in meta["toc"]]


with TemporaryDirectory() as tmp:
    root = Path(tmp)
    file = root / "scan.pdf"
    sample(file)
    base, current = root / "base", root / "current"
    for folder, source in [
        (base, subprocess.check_output(["git", "show", BASE + ":readkit/readkit.py"])),
        (current, Path("readkit/readkit.py").read_bytes()),
    ]:
        folder.mkdir()
        # Keep the host code stable throughout the run, including cancellation.
        manifest = (subprocess.check_output(["git", "show", BASE + ":package.json"])
                    if folder == base else Path("package.json").read_bytes())
        for name in ["package.json", *json.loads(manifest)["files"]]:
            if name != "package.json" and not name.endswith(".js"):
                continue
            data = (subprocess.check_output(["git", "show", BASE + ":" + name])
                    if folder == base else Path(name).read_bytes())
            (folder / name).write_bytes(data)
        (folder / "readkit.py").write_bytes(source.replace(b"\r\n", b"\n").replace(b"import os\n",
            b"import os\nos.cpu_count = lambda: 4\n", 1))
    measure(base, base / "cancel", file, True)
    if "--baseline-only" not in sys.argv:
        measure(current, current / "cancel", file, True)
        for i in range(3):
            a = measure(base, base / str(i), file, False)
            b = measure(current, current / str(i), file, False)
            assert a == b
