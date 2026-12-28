"""Offline PDF text-layer comparison. No production parser or new dependency.

Run create and compare on the PyMuPDF development machine. Run extract on
a machine with pdftotext, sharing only this disposable fixture directory.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

CASES = ("plain", "cjk", "columns", "grid", "outline", "font", "hyphen")
MODES = {"default": [], "layout": ["-layout"], "raw": ["-raw"]}
PAGES = 8


def create(folder):
    import pymupdf as pdf

    folder.mkdir()
    for case in CASES:
        with pdf.open() as doc:
            for n in range(1, PAGES + 1):
                page = doc.new_page(width=600, height=800)
                page.insert_text((50, 34), "ReadKit sample", fontsize=9)
                if case == "font" and n % 2:
                    page.insert_text((50, 70), f"Topic {n}", fontsize=20)
                for i in range(12):
                    y = 100 + i * 42
                    if case == "columns":
                        # Interleaved storage order, two distinct reading columns.
                        for x, side in [(40, "West"), (330, "East")]:
                            # Offset the stream order to keep the two columns
                            # in different text blocks even at identical y.
                            row = (i + 6) % 12 if case == "columns" and side == "East" else i
                            page.insert_text((x, 100 + row * 42),
                                             f"{side} lane {n}.{row}: the old bridge over the river.", fontsize=10)
                    elif case == "cjk":
                        page.insert_text((50, y), f"第{n}页第{i}行，春天的河水流过石桥。沿岸有一排柳树。", fontname="china-s")
                    elif case == "hyphen":
                        page.insert_text((50, y), f"Page {n}, line {i}: Readers describe a well-\nknown example of inter-\nnational cooperation.", fontsize=9)
                    else:
                        page.insert_text((50, y), f"Page {n}, line {i}: A pair of boats passed under the old bridge at noon.")
                page.insert_text((295, 775), str(n))
            if case == "outline":
                doc.set_toc([[1, f"Part {n}", n] for n in range(1, PAGES, 2)])
            doc.save(folder / f"{case}.pdf", deflate=True)


def extract(folder):
    for case in CASES:
        subprocess.run(["pdftotext", "-bbox-layout", str(folder / f"{case}.pdf"),
                        str(folder / f"{case}.xhtml")], check=True, timeout=30)
        for name, flags in MODES.items():
            data = subprocess.check_output(["pdftotext", "-enc", "UTF-8", *flags,
                                            str(folder / f"{case}.pdf"), "-"], timeout=30)
            (folder / f"{case}-{name}.txt").write_bytes(data)


def positioned(path, engine):
    """Test the existing column heuristic with Poppler line coordinates."""
    for page in ET.parse(path).iterfind(".//{*}page"):
        width = float(page.attrib["width"])
        blocks = []
        for line in page.iterfind(".//{*}line"):
            x0, x1, y0, y1 = (float(line.attrib[k]) for k in ("xMin", "xMax", "yMin", "yMax"))
            text = " ".join(w.text or "" for w in line.iterfind("{*}word"))
            blocks.append(dict(x0=x0, x1=x1, y0=y0, y1=y1, text=text, image=False))
        if engine._is_two_column(blocks, width):
            yield engine._two_column_page_text(blocks, width)
        else:
            yield "\n".join(b["text"] for b in blocks)


def compare(folder):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from readkit import readkit as engine

    def compact(text):
        return "".join(text.split())

    for case in CASES:
        _, info = engine.extract_pdf(folder / f"{case}.pdf")
        ref = info["_page_texts"]
        assert len(ref) == PAGES and not info["scanned"]
        if case == "columns":
            assert info["two_column_pages"] == PAGES
        outline = info["_outline"]
        chapters = engine.split_pdf_chapters(ref, outline)
        result = dict(case=case, pages=len(ref), columns=info["two_column_pages"],
                      bookmarks=info["outline_entries"], detected=info.get("detected_headings", 0))
        for mode in (*MODES, "bbox"):
            if mode == "bbox":
                pages = list(positioned(folder / f"{case}.xhtml", engine))
            else:
                pages = (folder / f"{case}-{mode}.txt").read_text("utf8").split("\f")
            if pages and not pages[-1].strip():
                pages.pop()
            assert len(pages) == len(ref)
            pages = [re.sub(r"(?m)^\s*\d{1,4}\s*$", "", p).strip()
                     for p in engine.strip_running_heads(pages)]
            # Reuse the reference outline only to isolate the impact of changed
            # body text. Plain output itself contains no bookmark or font data.
            result[mode] = dict(exact=sum(a == b for a, b in zip(pages, ref)),
                                compact=sum(compact(a) == compact(b) for a, b in zip(pages, ref)),
                                with_reference_outline=(engine.split_pdf_chapters(pages, outline) == chapters
                                                        if chapters else None))
        print(json.dumps(result))


if __name__ == "__main__":
    tasks = {"create": create, "extract": extract, "compare": compare}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=tasks)
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    tasks[args.task](args.folder.resolve())
