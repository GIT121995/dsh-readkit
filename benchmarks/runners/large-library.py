"""Synthetic local imports alongside real DSH reads. See DEVELOPMENT.zh.md."""
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import math
import os
from pathlib import Path
import runpy
import sys
import tempfile
import time
from zipfile import ZipFile, ZIP_STORED

import psutil

dsh = runpy.run_path(str(Path(__file__).with_name("dsh-soak.py")))


def epub(file, chapters=320):
    with ZipFile(file, "w", ZIP_STORED) as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr("META-INF/container.xml", '<container><rootfile full-path="book.opf"/></container>')
        items, spine = [], []
        for i in range(chapters):
            page = f'<html><body><h1>Valley {i}</h1><p>MarkPage{i:04d}</p>' + (
                '<p>' + '小路蜿蜒穿过山谷，溪水缓缓流入远方的河流。' * 10 + '</p>') * 100
            z.writestr(f"{i}.xhtml", page + "</body></html>")
            items.append(f'<item id="s{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>')
            spine.insert(0, f'<itemref idref="s{i}"/>')
        z.writestr("book.opf", '<package><manifest>' + ''.join(items) + '</manifest><spine>'
                   + ''.join(spine) + '</spine></package>')


def word(file):
    from docx import Document
    doc = Document()
    for i in range(100):
        doc.add_heading(f"Valley {i}", level=1)
        doc.add_paragraph(f"MarkPage{i:04d}")
        for _ in range(30):
            doc.add_paragraph("河水绕过村庄，村庄的东边是高山。" * 30)
    doc.save(file)


def page_lines(i):
    return [f"第{i+1}页第{row+1}行 山谷中的河流缓缓穿过村庄，沿岸分布着树林和稻田。" for row in range(28)]


def pdf(file, pages, scan):
    import pymupdf
    with pymupdf.open() as doc:
        for i in range(pages):
            with pymupdf.open() as image:
                page = (image if scan else doc).new_page(width=540, height=740)
                page.insert_text((26, 40), f"MarkPage{i:04d}", fontsize=18)
                for row, text in enumerate(page_lines(i)):
                    page.insert_text((26, 72 + row * 23), text, fontsize=13, fontname="china-s")
                if scan:
                    pix = page.get_pixmap(dpi=140)
                    doc.new_page(width=540, height=740).insert_image(page.rect, pixmap=pix)
        doc.save(file, deflate=True)


def upload(request, file, progressive=False):
    config = request.browser
    client = http.client.HTTPConnection(config["origin"].split("//")[1], timeout=900)
    try:
        client.request("POST", "/readkit/api/import?name=" + file.name + ("&async=1" if progressive else ""), file.read_bytes(), {
            "Origin": config["origin"], "Cookie": config["cookie"], "Content-Type": "application/octet-stream"})
        response = client.getresponse()
        return response.status, json.loads(response.read())
    finally:
        client.close()


def exercise(host, request, file, expected):
    samples = []
    peak = python_peak = 0
    start = time.monotonic()
    request.reset()
    with ThreadPoolExecutor(max_workers=1) as pool:
        job = pool.submit(upload, request, file)
        while not job.done():
            before = time.monotonic()
            dsh["read_cycle"](request, len(samples))
            samples.append((time.monotonic() - before) * 1000)
            rss = host.memory_info().rss
            py = 0
            for worker in host.children(recursive=True):
                try:
                    size = worker.memory_info().rss
                    rss += size
                    if worker.name().lower().startswith("python"):
                        py += size
                except psutil.NoSuchProcess:
                    pass
            peak = max(peak, rss)
            python_peak = max(python_peak, py)
            time.sleep(.05)
        status, result = job.result()
    elapsed = time.monotonic() - start
    assert status == 200 and result["ok"], (status, result)
    book = result["book"]
    assert book["id"] == file.stem
    folder = request.library / book["id"]
    meta = json.loads((folder / "00_meta.json").read_text("utf8"))
    scan = file.stem == "Scan"
    if scan:
        assert "OCR_USED" in book["warnings"] and meta["extract"]["ocr"]["text_pages"] == expected
        assert book["chapters"] == expected
    else:
        query = request("search?id=" + file.stem + "&q=MarkPage")
        # A PDF page heading also remains in the original page text.
        copies = 2 if file.suffix == ".pdf" else 1
        assert query["total"] == copies * expected, (book, query["total"])
        assert book["chapters"] == expected
        if file.suffix != ".pdf":
            assert not python_peak
        for n, chapter in enumerate(meta["toc"]):
            index = expected - 1 - n if file.suffix == ".epub" else n
            text = (folder / "chapters" / chapter["file"]).read_text("utf8")
            assert text.count(f"MarkPage{index:04d}") == copies
            if file.suffix == ".pdf":
                assert all(f"第{n+1}页第{i}行" in text for i in range(1, 29))
    assert book["chars"] > 500 * expected, book
    # Full chapter checks may outlast the HTTP keep-alive interval.
    # Reopen before the next read, never retry an import.
    request.reset()
    for no in (1, book["chapters"]):
        assert request(f"chapter?id={file.stem}&no={no}")["text"].strip()
    print(json.dumps(dict(book=book, bytes=file.stat().st_size, seconds=round(elapsed, 2),
                          reads=len(samples), pairP95=round(sorted(samples)[math.ceil(.95*len(samples))-1], 2),
                          peakMiB=round(peak/2**20, 1), pythonMiB=round(python_peak/2**20, 1))), flush=True)


def main():
    cli = Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js"
    os.environ["READKIT_OCR_ENGINE"] = "rapidocr"
    with tempfile.TemporaryDirectory(prefix="rk-large-") as tmp:
        root = Path(tmp)
        if "--scan" in sys.argv:
            pdf(root / "Scan.pdf", 24, True)
            files = [("Scan.pdf", 24)]
        else:
            epub(root / "Reverse.epub")
            word(root / "Word.docx")
            pdf(root / "Text.pdf", 240, False)
            files = [("Reverse.epub", 320), ("Word.docx", 100), ("Text.pdf", 240)]
        with dsh["launch"](Path(sys.argv[1]).resolve(), cli, python=sys.executable) as (host, request, _):
            for name, count in files:
                exercise(host, request, root / name, count)
            if "--scan" not in sys.argv:
                bad = root / "Reverse.epub"
                bad.write_bytes(b"invalid")
                status, result = upload(request, bad)
                assert status == 400 and not result["ok"]
                request.reset()
                assert request("search?id=Reverse&q=MarkPage")["total"] == 320
            for _ in range(100):
                if not list((request.library / ".readkit/imports").iterdir()):
                    break
                time.sleep(.1)
            else:
                raise AssertionError("Staging not cleared")
            request.reset()
            assert len(request("books")["books"]) == 12 + len(files)
            print(json.dumps(dict(verified=True, staging=0)), flush=True)


if __name__ == "__main__":
    main()
