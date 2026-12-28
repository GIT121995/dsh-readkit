"""Compare CLI imports on synthetic PDFs. Requires PyMuPDF, psutil and local RapidOCR."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

import psutil
import pymupdf as pdf


def sample(file, kinds):
    with pdf.open() as doc:
        for i, kind in enumerate(kinds):
            page = doc.new_page(width=360, height=480)
            if kind == "T":
                page.insert_text((20, 40), f"Section {i}", fontsize=20)
                for j in range(12):
                    page.insert_text((20, 80 + j * 24), f"Valley {i} river {j} flows through the hills.")
            else:
                with pdf.open() as image:
                    source = image.new_page(width=360, height=480)
                    source.insert_text((25, 100), f"Mountain trail {i}", fontsize=30)
                    pix = source.get_pixmap(dpi=300)
                    page.insert_image(page.rect, stream=pix.tobytes("png"))
        doc.save(file, deflate=True)


def run(script, file, out, mode):
    # Block optional modules only inside the disposable CLI process.
    code = """import sys, runpy
sys.argv.pop(0)
if sys.argv[1] == 'missing':
    sys.modules['rapidocr'] = None
elif sys.argv[1] == 'no-pdf':
    sys.modules['pymupdf'] = None
sys.argv[1] = 'ingest'
runpy.run_path(sys.argv[0], run_name='__main__')
"""
    start = time.perf_counter()
    log = out.with_suffix(".log")
    log.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen([sys.executable, "-c", code, script, mode, file, "--out", out],
                            env=dict(os.environ, PYTHONUTF8="1",
                                     READKIT_OCR_ENGINE="off" if mode == "off" else "rapidocr"),
                            stdout=subprocess.DEVNULL, stderr=log.open("wb"))
    worker = psutil.Process(proc.pid)
    peak = 0
    while proc.poll() is None:
        try:
            mem = worker.memory_info()
            peak = max(peak, getattr(mem, "peak_wset", mem.rss))
        except psutil.NoSuchProcess:
            break
        time.sleep(.01)
    proc.wait()
    err = log.read_text("utf8", errors="replace")
    book = out / file.stem
    if mode in ("missing", "off", "no-pdf"):
        reason = "pymupdf" if mode == "no-pdf" else "NO_TEXT"
        assert proc.returncode and reason in err and not book.exists(), err
        result = reason
    else:
        assert not proc.returncode, err
        meta = json.loads((book / "00_meta.json").read_text("utf8"))
        assert bool(meta["extract"].get("ocr")) == (file.stem == "scan"), meta
        result = (meta, [(book / "chapters" / c["file"]).read_bytes() for c in meta["toc"]])
    print(file.stem, mode, out.name, round((time.perf_counter()-start)*1000), "ms",
          round(peak/2**20, 1), "MiB", result if isinstance(result, str) else
          [len(b) for b in result[1]], flush=True)
    return result


with TemporaryDirectory() as tmp:
    root = Path(tmp)
    old = root / "base.py"
    old.write_bytes(subprocess.check_output(["git", "show", "172c131:readkit/readkit.py"]))
    for name, kinds in [("text", "T"*24), ("mixed", "TST"*4), ("scan", "SS")]:
        file = root / (name + ".pdf")
        sample(file, kinds)
        for mode in (["missing", "off", "ocr"] if name == "scan" else
                     ["no-pdf", "ocr"] if name == "text" else ["ocr"]):
            for i in range(3):
                out = root / f"{name}-{mode}-{i}"
                a = run(old, file, out / "base", mode)
                b = run("readkit/readkit.py", file, out / "current", mode)
                assert a == b, (name, mode, i)
