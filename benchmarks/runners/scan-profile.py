"""Serial, import-only DSH samples. Use the same synthetic PDF for all packages."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import argparse
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import time

import psutil

library = runpy.run_path(str(Path(__file__).with_name("large-library.py")))


distance = runpy.run_path(str(Path(__file__).with_name("ocr-quality.py")))["distance"]


def memory(proc):
    host = proc.memory_info().rss
    python = 0
    for child in proc.children(recursive=True):
        try:
            size = child.memory_info().rss
            if child.name().lower().startswith("python"):
                python += size
            else:
                host += size
        except psutil.NoSuchProcess:
            continue
    return host, python


def measure(package, file, pages, settle):
    cli = Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js"
    with library["dsh"]["launch"](package, cli, python=sys.executable) as (host, request, _):
        time.sleep(settle)
        idle, _ = memory(host)
        samples = []
        start = time.monotonic()
        with ThreadPoolExecutor(max_workers=1) as pool:
            job = pool.submit(library["upload"], request, file)
            while not job.done():
                samples.append((*memory(host), time.monotonic()-start))
                time.sleep(.1)
            status, result = job.result()
        elapsed = time.monotonic()-start
        assert status == 200 and result["ok"], (status, result)
        book = result["book"]
        assert "OCR_USED" in book["warnings"] and book["chapters"] == pages
        folder = request.library / book["id"]
        meta = json.loads((folder / "00_meta.json").read_text("utf8"))
        assert meta["extract"]["ocr"]["text_pages"] == len(meta["toc"]) == pages
        digest = sha256()
        errors = reference = 0
        for i, c in enumerate(meta["toc"], 1):
            data = (folder / "chapters" / c["file"]).read_bytes()
            assert c["no"] == i and len(data) > 500
            digest.update(len(data).to_bytes(8, "big"))
            digest.update(data)
            # Compare the imported body, excluding ReadKit's generated heading.
            title, body = data.decode("utf8").split("\n", 1)
            assert title.removesuffix("\r") == f"# 第 {i} 页"
            expected = f"MarkPage{i-1:04d}" + "".join(library["page_lines"](i-1))
            expected = "".join(expected.split())
            reference += len(expected)
            errors += distance(expected, "".join(body.split()))
        # The HTTP response can reach the client just before the handler's finally.
        for _ in range(100):
            if not list((request.library / ".readkit/imports").iterdir()):
                break
            time.sleep(.1)
        else:
            raise AssertionError("Staging not cleared")
        mib = lambda n: round(n/2**20, 2)
        early = [(h, p, t) for h, p, t in samples if t <= 15]
        h, p, t = max(early, key=lambda row: row[0]+row[1])
        startup = dict(tree=mib(h+p), host=mib(h), python=mib(p), seconds=round(t, 2))
        peak_host, peak_python, when = max(samples, key=lambda row: row[0]+row[1])
        print(json.dumps(dict(package=package.name, pages=pages, seconds=round(elapsed, 2),
            settle=settle, startup=startup, peakAt=round(when, 2), atPeak=dict(host=mib(peak_host), python=mib(peak_python)),
            samples=len(samples), idle=mib(idle), host=mib(max(h for h, p, _ in samples)),
            python=mib(max(p for h, p, _ in samples)), tree=mib(peak_host+peak_python),
            chars=book["chars"], reference=reference, edits=errors, cer=round(errors/reference, 6),
            digest=digest.hexdigest())), flush=True)
        return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pages", type=int)
    parser.add_argument("packages", nargs="+", type=Path)
    parser.add_argument("--reverse", action="store_true", help="run in reverse, compare to first package")
    parser.add_argument("--settle", type=int, default=3, help="idle seconds before upload")
    args = parser.parse_args()
    os.environ["READKIT_OCR_ENGINE"] = "rapidocr"
    with tempfile.TemporaryDirectory() as tmp:
        file = Path(tmp) / "Scan.pdf"
        count = args.pages
        library["pdf"](file, count, True)
        packages = reversed(args.packages) if args.reverse else args.packages
        errors = [measure(p.resolve(), file, count, args.settle) for p in packages]
        if args.reverse:
            errors.reverse()
        assert all(n <= errors[0] for n in errors), errors
