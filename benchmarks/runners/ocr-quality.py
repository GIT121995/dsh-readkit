"""Compare two readkit.py engines on identical dense raster pages, without model calls."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

import psutil
import pymupdf


def fixture(file):
    paragraphs = [
        "春天的河水沿着石桥向东流去，岸边的柳树刚刚抽出新芽，远处传来清亮的鸟鸣。",
        "工人先记录仪表上的温度和压力，再检查管道接头，确认一切正常后才能开启阀门。",
        "图书馆每天上午九点开门，读者可以在二楼查阅资料，也可以到院子里安静地读书。",
        "太阳落山以后，山谷中的气温逐渐下降，观察员按照顺序整理当天收集的气象数据。",
        "为了了解土壤含水量的变化，研究人员每隔三天取样一次，并将结果绘制成曲线图。",
        "铁路穿过平原和丘陵，列车驶入隧道之前，窗外还能看到田野上一排排整齐的房屋。",
    ]
    pages = []
    with pymupdf.open() as doc:
        for n in range(6):
            rows = []
            with pymupdf.open() as source:
                page = source.new_page(width=540, height=740)
                for i in range(36):
                    row = f"{n+1}{i+1:02d} " + paragraphs[(i+n) % len(paragraphs)]
                    rows.append(row)
                    page.insert_text((18, 30+i*19), row, fontname="china-s", fontsize=12-n%3,
                                     color=(0, 0, .35) if i % 4 == 0 else (0, 0, 0))
                pix = page.get_pixmap(dpi=140 if n < 3 else 110)
                dest = doc.new_page(width=540, height=740)
                dest.insert_image(dest.rect, pixmap=pix)
            pages.append("".join(rows))
        doc.save(file, deflate=True)
    return pages


def complex_fixture(file):
    """Column order, small footnotes and low-contrast print, all rasterized."""
    lines = [
        "大雨过后，河面逐渐恢复平静。",
        "测量人员沿着小路返回村庄。",
        "清晨的阳光越过远处的山峰。",
        "记录员将结果填写在表格中。",
        "月末水位比去年同期略低。",
        "研究小组核对每一份原始记录。",
    ]
    pages = []
    with pymupdf.open() as doc:
        for mode in ("columns", "footnotes", "contrast"):
            with pymupdf.open() as source:
                page = source.new_page(width=540, height=740)
                rows = []
                def put(x, y, text, size, shade=0):
                    rows.append(text)
                    page.insert_text((x, y), text, fontname="china-s",
                                     fontsize=size, color=(shade,)*3)
                if mode == "columns":
                    # Gold reading order runs down the left column first.
                    for col in range(2):
                        for i in range(20):
                            put(20+260*col, 48+i*32, f"{col+1}{i:02d} " + lines[(i+col)%6], 12)
                elif mode == "footnotes":
                    for i in range(16):
                        put(24, 50+i*32, f"{i+1:02d} " + lines[i%6] + lines[(i+1)%6], 13)
                    page.draw_line((24, 578), (435, 578))
                    for i in range(5):
                        put(24, 600+i*20, f"注释{i+1} " + lines[i] + lines[(i+2)%6], 8)
                else:
                    for i in range(24):
                        put(24, 44+i*27, f"{i+1:02d} " + lines[i%6] + lines[(i+3)%6],
                            12, .52+.09*(i//8))
                pix = page.get_pixmap(dpi=120)
                dest = doc.new_page(width=540, height=740)
                dest.insert_image(dest.rect, pixmap=pix)
                pages.append(rows)
        doc.save(file, deflate=True)
    return pages


def distance(a, b):
    # Unit cost insertion, deletion and substitution, with only one prior row.
    prev = list(range(len(b)+1))
    for i, x in enumerate(a, 1):
        row = [i]
        for j, y in enumerate(b, 1):
            row.append(min(prev[j]+1, row[-1]+1, prev[j-1]+(x != y)))
        prev = row
    return prev[-1]


def run(engine, file):
    module = runpy.run_path(engine)
    with pymupdf.open(file) as doc:
        assert all(not page.get_text().strip() for page in doc)
        pages = module["_ocr_rapidocr_pdf"](doc)
    print(json.dumps(pages))


def measure(engine, file, expected, complex_pages=False):
    start = time.monotonic()
    with subprocess.Popen([sys.executable, __file__, "--worker", engine, file],
                          stdout=subprocess.PIPE, text=True, encoding="utf8") as child:
        proc = psutil.Process(child.pid)
        peak = 0
        while True:
            try:
                peak = max(peak, proc.memory_info().rss)
                result, _ = child.communicate(timeout=.1)
                break
            except subprocess.TimeoutExpired:
                if time.monotonic()-start > 900:
                    child.kill()
                    raise TimeoutError(engine)
            except psutil.NoSuchProcess:
                result, _ = child.communicate()
                break
        assert child.returncode == 0
    elapsed = time.monotonic()-start
    actual = json.loads(result.strip().splitlines()[-1])
    assert len(actual) == len(expected) and all(x.strip() for x in actual)
    compact = lambda s: "".join(s.split())
    details = {}
    if complex_pages:
        # Also compare exact recognized lines independent of column order.
        from collections import Counter
        details["exactLines"] = [
            sum((Counter(map(compact, rows)) & Counter(map(compact, page.splitlines()))).values())
            for rows, page in zip(expected, actual)]
        # Also count rows present even if OCR splits a line into several boxes.
        details["intactRows"] = [
            sum(compact(row) in compact(page) for row in rows)
            for rows, page in zip(expected, actual)]
        expected = ["".join(rows) for rows in expected]
        details["missingCharacters"] = [
            sum((Counter(compact(a)) - Counter(compact(b))).values())
            for a, b in zip(expected, actual)]
        details["extraCharacters"] = [
            sum((Counter(compact(b)) - Counter(compact(a))).values())
            for a, b in zip(expected, actual)]
        details["reference"] = [len(compact(s)) for s in expected]
        details["layouts"] = ["columns", "footnotes", "contrast"]
    edits = [distance(compact(a), compact(b)) for a, b in zip(expected, actual)]
    chars = sum(len(compact(s)) for s in expected)
    print(json.dumps(dict(engine=str(engine), seconds=round(elapsed, 2), peakMiB=round(peak/2**20, 2),
                          chars=chars, edits=edits, **details, cer=round(sum(edits)/chars, 6),
                          digest=hashlib.sha256(json.dumps(actual).encode()).hexdigest())), flush=True)
    return edits


if __name__ == "__main__":
    if sys.argv[1] == "--worker":
        run(*sys.argv[2:])
    else:
        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "dense.pdf"
            complex_pages = sys.argv[1] == "--complex"
            expected = complex_fixture(file) if complex_pages else fixture(file)
            engines = sys.argv[2:] if complex_pages else sys.argv[1:]
            assert engines
            results = [measure(engine, file, expected, complex_pages) for engine in engines]
            # Cropping and batch padding can change text even when CER improves.
            for errors in results[1:]:
                if complex_pages:
                    assert all(a <= b for a, b in zip(errors, results[0])), results
                else:
                    assert sum(errors) <= sum(results[0]), results
