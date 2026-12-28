#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
readkit —— 多格式书籍提取 / 切章 / 检索工具

    python readkit.py ingest <文件> [--out library] [--min-chars 800]
    python readkit.py toc    <书目录>
    python readkit.py stat   <书目录>
    python readkit.py search <书目录> "正则" [-C 2] [--max 40]
    python readkit.py show   <书目录> <章节号|标题片段> [--head 4000]
    python readkit.py init   <书目录>

支持 pdf / epub / docx / txt / md / html / mobi / azw3 / fb2
输出结构：
    library/<书名>/
        00_meta.json
        chapters/01_标题.md
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
import zipfile
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# ---------------------------------------------------------------- 模式

ZERO_WIDTH = dict.fromkeys(map(ord, "\u200b\u200c\u200d\ufeff\u00ad"), None)
SENT_END = "。！？；：”’」』）〕】…—.?!:;)]}"

# 强标题：几乎可以确定是章节标题
STRONG_MARK = re.compile(
    r"^\s*(?:"
    r"第[一二三四五六七八九十百千零〇两0-9]{1,6}[章节回篇卷部集]"
    r"|(?:Chapter|CHAPTER|Part|PART)\s*[0-9IVXLC]+"
    r"|#{1,4}\s"
    r"|(?:序章|序言|前言|引言|导言|楔子|后记|附录|结语|尾声|跋|目录|参考文献|致谢)"
    r")"
)
# 弱标题：有序号但更可能是列表项，需额外条件才当章节
WEAK_MARK = re.compile(r"^\s*(?:[0-9]{1,2}[、.．]\s*|[（(][0-9一二三四五六七八九十]{1,2}[)）]\s*)\S")

PDF_LIKE = {".pdf", ".txt", ".md", ".markdown", ".mobi", ".azw3", ".fb2"}
JUNK_TITLE = {"", "未知", "无标题", "未命名", "untitled", "unknown", "untitled document"}


# ---------------------------------------------------------------- 文本清洗

def clean_text(s: str) -> str:
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    s = s.translate(ZERO_WIDTH)
    s = unicodedata.normalize("NFC", s)
    s = s.replace("\u3000", " ").replace("\xa0", " ")
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    s = re.sub(r"[ \t]{2,}", " ", s)
    return s.strip()


def merge_lines(text: str, cjk: bool = True) -> str:
    """把 PDF / TXT 里被硬换行切断的句子接回来（按空行分块）。"""
    blocks = re.split(r"\n\s*\n", text)
    out = []
    for b in blocks:
        lines = [ln.strip() for ln in b.split("\n") if ln.strip()]
        if not lines:
            continue
        joined = lines[0]
        for nxt in lines[1:]:
            if joined and joined[-1] in SENT_END:
                joined += "\n" + nxt
            elif STRONG_MARK.match(nxt) or WEAK_MARK.match(nxt):
                joined += "\n" + nxt
            else:
                joined += ("" if cjk else " ") + nxt
        out.append(joined)
    return "\n\n".join(out)


def strip_running_heads(pages: list[str], ratio: float = 0.35) -> list[str]:
    """去掉 PDF 每页重复出现的页眉 / 页脚 / 页码。"""
    if len(pages) < 8:
        return pages
    from collections import Counter

    cand: Counter = Counter()
    for p in pages:
        lines = [ln.strip() for ln in p.split("\n") if ln.strip()]
        for ln in lines[:2] + lines[-2:]:
            if 0 < len(ln) <= 40:
                cand[ln] += 1
    drop = {ln for ln, c in cand.items() if c / len(pages) >= ratio}
    if not drop:
        return pages
    return [
        "\n".join(ln for ln in p.split("\n") if ln.strip() not in drop) for p in pages
    ]


# ---------------------------------------------------------------- 提取器

def _pdf_blocks(layer) -> list[dict]:
    """把 layer.extractBLOCKS() 规整成坐标 + 文本 + 是否图片块。"""
    out = []
    for b in layer.extractBLOCKS():
        if len(b) < 7:
            continue
        out.append(
            {
                "x0": float(b[0]),
                "y0": float(b[1]),
                "x1": float(b[2]),
                "y1": float(b[3]),
                "text": str(b[4] or "").strip(),
                "image": int(b[6]) != 0,
            }
        )
    return out


def _is_two_column(text_blocks: list[dict], width: float) -> bool:
    """判断是否为真正的双栏页。

    除了左右各 >=2 个文本块、纵向有重叠、中间有栏间空隙外，还要求两栏
    文字各占全页 >=25%、合计 >=60%，且左右各至少 2 个较完整文本块。
    这样单栏页中少量页边/图标碎片不会触发整页重排。
    """
    mid = width / 2
    left = [b for b in text_blocks if b["x1"] <= mid]
    right = [b for b in text_blocks if b["x0"] >= mid]
    if len(left) < 2 or len(right) < 2:
        return False
    if max(b["x1"] for b in left) >= min(b["x0"] for b in right):
        return False
    total_chars = sum(len(b["text"]) for b in text_blocks)
    if total_chars <= 0:
        return False
    left_chars = sum(len(b["text"]) for b in left)
    right_chars = sum(len(b["text"]) for b in right)
    if left_chars < 0.25 * total_chars or right_chars < 0.25 * total_chars:
        return False
    if left_chars + right_chars < 0.60 * total_chars:
        return False
    if sum(1 for b in left if len(b["text"]) >= 20) < 2:
        return False
    if sum(1 for b in right if len(b["text"]) >= 20) < 2:
        return False
    left_span = max(b["x1"] for b in left) - min(b["x0"] for b in left)
    right_span = max(b["x1"] for b in right) - min(b["x0"] for b in right)
    if left_span < 0.25 * width or right_span < 0.25 * width:
        return False
    for lb in left:
        for rb in right:
            if min(lb["y1"], rb["y1"]) > max(lb["y0"], rb["y0"]):
                return True
    return False


def _two_column_page_text(blocks: list[dict], width: float) -> str:
    """双栏页：以全宽块分带，每带先左栏后右栏，栏内自上而下。"""
    mid = width / 2

    def is_full_width(b: dict) -> bool:
        return b["x0"] < mid < b["x1"]

    def column_texts(band: list[dict]) -> list[str]:
        left = sorted(
            (b for b in band if not b["image"] and b["text"] and b["x1"] <= mid),
            key=lambda b: (b["y0"], b["x0"]),
        )
        right = sorted(
            (b for b in band if not b["image"] and b["text"] and b["x0"] >= mid),
            key=lambda b: (b["y0"], b["x0"]),
        )
        return [b["text"] for b in left + right]

    parts: list[str] = []
    band: list[dict] = []
    for b in sorted(blocks, key=lambda b: (b["y0"], b["x0"])):
        if is_full_width(b):
            parts.extend(column_texts(band))
            band = []
            if b["text"] and not b["image"]:
                parts.append(b["text"])
        else:
            band.append(b)
    parts.extend(column_texts(band))
    return "\n\n".join(parts)


_PAGE_NUMBER_RE = re.compile(r"^[\-–—]?\s*\d{1,4}\s*[\-–—]?$")


def _pdf_text_lines(layer, page_no: int) -> list[tuple[int, str, float]]:
    """收集一页的文本行 (页码, 文本, 字号)；行内字号按字符数加权。"""
    out: list[tuple[int, str, float]] = []
    for block in layer.extractDICT().get("blocks", []):
        if block.get("type", 0) != 0:
            continue
        for line in block.get("lines", []):
            spans = line.get("spans", [])
            chunks = [str(s.get("text", "")) for s in spans]
            text = "".join(chunks).strip()
            if not text:
                continue
            chars = sum(len(c) for c in chunks)
            if chars:
                size = sum(
                    float(s.get("size", 0)) * len(c) for s, c in zip(spans, chunks)
                ) / chars
            else:
                size = max((float(s.get("size", 0)) for s in spans), default=0.0)
            out.append((page_no, text, size))
    return out


def _looks_like_page_number(text: str) -> bool:
    t = text.strip()
    if not t:
        return True
    if _PAGE_NUMBER_RE.fullmatch(t):
        return True
    if re.fullmatch(r"\d{1,4}\s*/\s*\d{1,4}", t):
        return True
    return (
        re.fullmatch(r"(?i)(?:page|p\.?)\s*\d{1,4}(?:\s*/\s*\d{1,4})?", t) is not None
    )


def _font_heading_outline(lines) -> list[list]:
    """无书签 PDF：按字体大小识别标题行，生成伪书签 [层级, 标题, 物理页码]。

    正文字号按字符数加权；字号 >= 正文*1.15 的短行（<=80 字）作为候选，
    排除纯页码与跨页重复的行（页眉/页脚）。字号四舍五入到 0.5 后从大到小
    映射为层级。
    """
    if not lines:
        return []
    chars_by_size: dict[float, int] = {}
    for _pno, text, size in lines:
        chars_by_size[size] = chars_by_size.get(size, 0) + len(text)
    total_chars = sum(chars_by_size.values())
    if total_chars <= 0:
        return []
    body_size = sum(sz * n for sz, n in chars_by_size.items()) / total_chars
    if body_size <= 0:
        return []

    pages_by_text: dict[str, set[int]] = {}
    for page_no, text, _size in lines:
        key = re.sub(r"\s+", " ", text).strip()
        pages_by_text.setdefault(key, set()).add(page_no)
    repeated = {k for k, ps in pages_by_text.items() if len(ps) >= 2}

    threshold = body_size * 1.15
    candidates: list[tuple[int, str, float]] = []
    for page_no, text, size in lines:
        if size < threshold:
            continue
        t = re.sub(r"\s+", " ", text).strip()
        if not t or len(t) > 80:
            continue
        if _looks_like_page_number(t) or t in repeated:
            continue
        candidates.append((page_no, t, size))
    if len(candidates) < 2:
        return []

    def bucket(size: float) -> float:
        return math.floor(size * 2 + 0.5) / 2

    sizes = sorted({bucket(s) for _, _, s in candidates}, reverse=True)
    level_of = {s: i + 1 for i, s in enumerate(sizes)}
    return [[level_of[bucket(s)], t, p] for p, t, s in candidates]


# ---------------------------------------------------------------- 扫描版 PDF OCR

OCR_ENGINE_ENV = "READKIT_OCR_ENGINE"
OCR_SUPPORTED_ENGINES = ("rapidocr", "windows", "vision", "tesseract")
OCR_OFF_VALUES = ("off", "none", "0")
OCR_DPI = {"windows": 250, "rapidocr": 150, "tesseract": 300, "vision": 200}
_OCR_WORD_CHAR = re.compile(r"[A-Za-z0-9\u4e00-\u9fff]")
_OCR_PAGE_NO = re.compile(r"^[\-–—]?\s*\d{1,4}\s*[\-–—]?$")


def _ocr_auto_order() -> list[str]:
    """各平台默认引擎链：Windows 高精度 RapidOCR 优先，macOS 用系统 Vision。"""
    if sys.platform == "win32":
        return ["rapidocr", "windows", "tesseract"]
    if sys.platform == "darwin":
        return ["vision", "rapidocr", "tesseract"]
    return ["rapidocr", "tesseract"]


def _ocr_warn_unknown(token: str) -> None:
    print(
        f"⚠️  忽略未知的 OCR 引擎 {token!r}"
        f"（支持：{', '.join(OCR_SUPPORTED_ENGINES)}）",
        file=sys.stderr,
    )


def _ocr_choice() -> str:
    """把 READKIT_OCR_ENGINE 规整为 "auto" / "off" / 逗号引擎链。

    off / none / 0 关闭；auto 用平台默认顺序；其余按逗号或空白切成引擎链，
    忽略大小写；未知 token 警告后忽略，没有有效 token 时退回 auto。
    """
    raw = (os.environ.get(OCR_ENGINE_ENV) or "auto").strip()
    if not raw:
        return "auto"
    low = raw.lower()
    if low in OCR_OFF_VALUES:
        return "off"
    if low == "auto":
        return "auto"
    engines: list[str] = []
    for token in re.split(r"[,\s]+", raw):
        t = token.strip().lower()
        if not t:
            continue
        if t in OCR_SUPPORTED_ENGINES:
            engines.append(t)
        elif t == "auto":
            engines.extend(_ocr_auto_order())
        else:
            _ocr_warn_unknown(token)
    if not engines:
        return "auto"
    return ",".join(engines)


def _ocr_engine_order(choice: str | None = None) -> list[str]:
    """把引擎选择展开成有序引擎列表；off / none / 0 返回空列表。"""
    raw = _ocr_choice() if choice is None else str(choice or "").strip()
    if not raw:
        raw = "auto"
    low = raw.lower()
    if low in OCR_OFF_VALUES:
        return []
    if low == "auto":
        return _ocr_auto_order()
    engines: list[str] = []
    for token in re.split(r"[,\s]+", raw):
        t = token.strip().lower()
        if not t:
            continue
        if t in OCR_SUPPORTED_ENGINES:
            engines.append(t)
        elif t == "auto":
            engines.extend(_ocr_auto_order())
        else:
            _ocr_warn_unknown(token)
    return engines or _ocr_auto_order()


def _brief_reason(exc: Exception, limit: int = 180) -> str:
    text = re.sub(r"\s+", " ", str(exc) or "").strip()
    return (text or exc.__class__.__name__)[:limit]


def _clean_ocr_page(text: str) -> str:
    """OCR 页文本清理：丢掉纯符号行与孤立页码，其余行原样保留。"""
    lines: list[str] = []
    for raw in str(text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        ln = raw.strip()
        if not ln:
            continue
        if not _OCR_WORD_CHAR.search(ln):
            continue  # 没有任何字母/数字/汉字的纯符号行
        if _OCR_PAGE_NO.fullmatch(ln):
            continue  # 孤立页码
        lines.append(ln)
    return "\n".join(lines)


def _ocr_windows_pdf(doc) -> list[str]:
    """用 Windows 自带 WinRT OCR（win_ocr.ps1）识别每一页，250dpi 渲染。"""
    if _scan is None:
        return _windows_batch(doc)
    pages = []
    for number, page in enumerate(doc, 1):
        text = _checkpoint("windows", number)
        if text is None:
            text = _windows_batch([page])[0]
            _scan_page("windows", number, text)
        pages.append(text)
    return pages


def _windows_batch(doc):
    if sys.platform != "win32":
        raise RuntimeError("Windows OCR 仅支持 Windows")
    script = Path(__file__).resolve().parent / "win_ocr.ps1"
    if not script.is_file():
        raise RuntimeError(f"缺少 OCR 脚本：{script.name}")

    with tempfile.TemporaryDirectory(prefix="readkit-ocr-") as tmp:
        tmpdir = Path(tmp)
        images: list[str] = []
        for page_no, page in enumerate(doc, 1):
            pix = page.get_pixmap(dpi=OCR_DPI["windows"])
            img = tmpdir / f"page-{page_no:04d}.png"
            pix.save(str(img))
            images.append(str(img))

        input_json = tmpdir / "pages.json"
        output_json = tmpdir / "ocr.json"
        input_json.write_text(
            json.dumps(images, ensure_ascii=False), encoding="utf-8"
        )
        cmd = [
            "powershell.exe",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(script),
            "-InputJson",
            str(input_json),
            "-OutputJson",
            str(output_json),
        ]
        kwargs: dict = {
            "capture_output": True,
            "timeout": 240,
            "text": True,
            "errors": "replace",
        }
        if sys.platform == "win32":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            proc = subprocess.run(cmd, **kwargs)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError("Windows OCR 超时（240s）") from exc
        except OSError as exc:
            raise RuntimeError(f"无法启动 powershell.exe：{_brief_reason(exc)}") from exc
        if proc.returncode != 0:
            detail = re.sub(
                r"\s+", " ", (proc.stderr or proc.stdout or "").strip()
            )[:180]
            raise RuntimeError(
                f"Windows OCR 失败（退出码 {proc.returncode}）：{detail or '无错误输出'}"
            )
        if not output_json.is_file():
            raise RuntimeError("Windows OCR 没有生成结果文件")
        try:
            data = json.loads(output_json.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            raise RuntimeError(
                f"Windows OCR 结果无法解析：{_brief_reason(exc)}"
            ) from exc
        if isinstance(data, dict):
            data = [data]
        if not isinstance(data, list):
            raise RuntimeError("Windows OCR 输出格式错误")

    pages = [""] * len(images)
    for item in data:
        if not isinstance(item, dict):
            continue
        try:
            page_no = int(item.get("page"))
        except (TypeError, ValueError):
            continue
        if 1 <= page_no <= len(images):
            pages[page_no - 1] = str(item.get("text") or "")
    return pages


def _continuous_print(page):
    # A tiny grayscale preview protects clear gutters and faint pages. Release
    # decoded image data before loading the OCR models, even for long scans.
    import pymupdf
    try:
        pix = page.get_pixmap(matrix=pymupdf.Matrix(90/page.rect.width, 90/page.rect.width),
                              colorspace=pymupdf.csGRAY)
        center = pix.samples[pix.width//2::pix.width]
        return sum(v < 220 for v in center) >= len(center)/6
    finally:
        pymupdf.TOOLS.store_shrink(100)


def _rapidocr_detection_limit(doc) -> int | None:
    """Only cap detection on pages that retain at least 736 pixels across."""
    limit = 1152
    for i in range(doc.page_count):
        page = doc[i]
        rect = page.rect
        short, long = sorted((rect.width, rect.height))
        # Keep the original small-image upscaling for the entire document if
        # any page is small or unusually narrow.
        if short * OCR_DPI["rapidocr"] < 736 * 72 or short * 1280 < long * 736:
            return None
        if limit == 1152 and (short * limit < long * 736 or not _continuous_print(page)):
            limit = 1280
    return limit


def _rapidocr_create_engine(threads: int, detection_limit: int | None):
    """在需要识别时才导入并创建 RapidOCR 引擎。"""
    from rapidocr import RapidOCR

    params = {
        "EngineConfig.onnxruntime.intra_op_num_threads": int(threads),
        "Rec.rec_batch_num": 3,
        "Global.use_cls": False,
        "Global.log_level": "error",
    }
    if detection_limit:
        params["Det.limit_type"] = "max"
        params["Det.limit_side_len"] = detection_limit
    return RapidOCR(params=params)


def _ocr_reading_order(lines, boxes, width):
    """Restore column order only with a clear gutter and two substantial columns."""
    if len(lines) < 12 or boxes is None or len(boxes) != len(lines):
        return lines
    left, right = [], []
    for text, box in zip(lines, boxes):
        xs = [p[0] for p in box]
        lo, hi = min(xs), max(xs)
        if lo < width / 2 < hi:
            return lines
        column = left if hi <= width / 2 else right
        column.append((text, lo, hi, box[0][1]))
    for column in (left, right):
        if sum(len(t) >= 10 and b-a >= width/4 for t, a, b, _ in column) < 6:
            return lines
    if min(r[1] for r in right) - max(l[2] for l in left) < .04 * width:
        return lines
    if max(left[0][3], right[0][3]) >= min(left[-1][3], right[-1][3]):
        return lines
    return [row[0] for row in left + right]


def _rapidocr_page_text(engine, page) -> str:
    pix = page.get_pixmap(dpi=OCR_DPI["rapidocr"])
    # RapidOCR accepts BGR arrays. Keep pix alive while viewing its RGB buffer.
    import cv2
    import numpy as np

    rgb = np.frombuffer(pix.samples_mv, dtype=np.uint8).reshape(pix.height, pix.width, 3)
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    del rgb, pix
    # Release decoded scans before the model allocates its working buffers.
    import pymupdf
    pymupdf.TOOLS.store_shrink(100)
    result = engine(bgr)
    lines = getattr(result, "txts", None) or []
    lines = _ocr_reading_order(lines, getattr(result, "boxes", None), bgr.shape[1])
    return "\n".join(str(t) for t in lines if t)


def _ocr_rapidocr_pdf(doc) -> list[str]:
    """逐页复用同一个引擎，避免每个进程加载模型及取消后遗留工作进程。"""
    if not doc.page_count:
        return []
    try:
        engine = _rapidocr_create_engine(max(1, min(2, os.cpu_count() or 1)), _rapidocr_detection_limit(doc))
    except ImportError as exc:
        raise RuntimeError(
            "RapidOCR 不可用（pip install rapidocr onnxruntime）："
            + _brief_reason(exc)
        ) from exc
    except Exception as exc:
        raise RuntimeError(f"RapidOCR 初始化失败：{_brief_reason(exc)}") from exc

    # RapidOCR imports OpenCV. Avoid competing page preprocessing and ONNX
    # pools in the import process. Restore the caller's setting on failure too.
    cv = sys.modules.get("cv2")
    previous = cv.getNumThreads() if cv is not None else 1
    try:
        if previous > 1:
            cv.setNumThreads(1)
        pages: list[str] = []
        for page_no, page in enumerate(doc, 1):
            try:
                value = _checkpoint("rapidocr", page_no)
                if value is None:
                    value = _rapidocr_page_text(engine, page)
                    _scan_page("rapidocr", page_no, value)
                pages.append(value)
            except Exception as exc:
                raise RuntimeError(
                    f"RapidOCR 第 {page_no} 页识别失败：{_brief_reason(exc)}"
                ) from exc
        return pages
    finally:
        if previous > 1:
            cv.setNumThreads(previous)


def _tesseract_language(exe: str) -> str:
    """选 Tesseract 语言：READKIT_TESSERACT_LANG 覆盖，否则 chi_sim+eng > chi_sim > eng > 首个。"""
    override = (os.environ.get("READKIT_TESSERACT_LANG") or "").strip()
    if override:
        return override
    try:
        proc = subprocess.run(
            [exe, "--list-langs"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("Tesseract 不可用：--list-langs 超时") from exc
    except OSError as exc:
        raise RuntimeError(
            f"Tesseract 不可用：无法执行 --list-langs：{_brief_reason(exc)}"
        ) from exc
    if proc.returncode != 0:
        detail = re.sub(
            r"\s+", " ", (proc.stderr or proc.stdout or "").strip()
        )[:180]
        raise RuntimeError(
            "Tesseract 不可用：--list-langs 失败"
            f"（退出码 {proc.returncode}）：{detail or '无错误输出'}"
        )
    langs: list[str] = []
    for text in (proc.stdout or "", proc.stderr or ""):
        for line in text.splitlines():
            t = line.strip()
            if not t or ":" in t or " " in t:
                continue
            if re.fullmatch(r"[A-Za-z0-9_.\-]+", t) and t not in langs:
                langs.append(t)
    if "chi_sim" in langs and "eng" in langs:
        return "chi_sim+eng"
    for single in ("chi_sim", "eng"):
        if single in langs:
            return single
    return langs[0] if langs else "eng"


def _ocr_tesseract_pdf(doc) -> list[str]:
    """用 Tesseract（300dpi）逐页识别；缺二进制/失败抛异常。"""
    exe = shutil.which("tesseract")
    if not exe:
        raise RuntimeError(
            "Tesseract 不可用：未找到 tesseract 可执行文件"
            "（安装 tesseract-ocr，或用 READKIT_OCR_ENGINE 选择其他引擎）"
        )
    lang = _tesseract_language(exe)

    pages: list[str] = []
    with tempfile.TemporaryDirectory(prefix="readkit-tess-") as tmp:
        tmpdir = Path(tmp)
        for page_no, page in enumerate(doc, 1):
            saved = _checkpoint("tesseract", page_no)
            if saved is not None:
                pages.append(saved)
                continue
            img = tmpdir / f"page-{page_no:04d}.png"
            try:
                page.get_pixmap(dpi=OCR_DPI["tesseract"]).save(str(img))
            except Exception as exc:
                raise RuntimeError(
                    f"Tesseract 第 {page_no} 页渲染失败：{_brief_reason(exc)}"
                ) from exc
            cmd = [exe, str(img), "stdout", "-l", lang, "--psm", "3"]
            kwargs: dict = {
                "capture_output": True,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
                "timeout": 120,
            }
            if sys.platform == "win32":
                kwargs["creationflags"] = getattr(
                    subprocess, "CREATE_NO_WINDOW", 0
                )
            try:
                proc = subprocess.run(cmd, **kwargs)
            except subprocess.TimeoutExpired as exc:
                raise RuntimeError(
                    f"Tesseract 第 {page_no} 页识别超时（120s）"
                ) from exc
            except OSError as exc:
                raise RuntimeError(
                    f"无法启动 tesseract：{_brief_reason(exc)}"
                ) from exc
            if proc.returncode != 0:
                detail = re.sub(
                    r"\s+", " ", (proc.stderr or proc.stdout or "").strip()
                )[:180]
                raise RuntimeError(
                    f"Tesseract 第 {page_no} 页识别失败"
                    f"（退出码 {proc.returncode}）：{detail or '无错误输出'}"
                )
            pages.append(proc.stdout or "")
            _scan_page("tesseract", page_no, pages[-1])
    return pages


def _ocr_vision_pdf(doc) -> list[str]:
    """macOS 系统 Vision（PyObjC）逐页 OCR，200dpi；仅 darwin 可用。

    没有安装 PyObjC 或识别失败时抛异常，由引擎链继续回退到下一个引擎。
    """
    if sys.platform != "darwin":
        raise RuntimeError("macOS Vision 仅支持 macOS")
    try:
        from Foundation import NSURL
        from Quartz import (
            CGImageSourceCreateImageAtIndex,
            CGImageSourceCreateWithURL,
        )
        from Vision import (
            VNImageRequestHandler,
            VNRecognizeTextRequest,
            VNRequestTextRecognitionLevelAccurate,
        )
    except Exception as exc:
        raise RuntimeError(
            "macOS Vision 不可用（pip install pyobjc-framework-Vision "
            "pyobjc-framework-Quartz）：" + _brief_reason(exc)
        ) from exc

    desired = ["zh-Hans", "zh-Hant", "en-US"]
    languages = list(desired)
    try:
        supported = (
            VNRecognizeTextRequest
            .supportedRecognitionLanguagesForTextRecognitionLevel_error_(
                VNRequestTextRecognitionLevelAccurate, None
            )
        )
        if isinstance(supported, tuple):
            supported = supported[0] if supported else None
        if supported:
            supported_set = {str(item) for item in supported}
            common = [lang for lang in desired if lang in supported_set]
            if common:
                languages = common
    except Exception:
        pass  # 支持语言查询失败时用默认列表

    pages: list[str] = []
    with tempfile.TemporaryDirectory(prefix="readkit-vision-") as tmp:
        tmpdir = Path(tmp)
        for page_no, page in enumerate(doc, 1):
            saved = _checkpoint("vision", page_no)
            if saved is not None:
                pages.append(saved)
                continue
            img = tmpdir / f"page-{page_no:04d}.png"
            try:
                page.get_pixmap(dpi=OCR_DPI["vision"]).save(str(img))
            except Exception as exc:
                raise RuntimeError(
                    f"macOS Vision 第 {page_no} 页渲染失败：{_brief_reason(exc)}"
                ) from exc
            try:
                url = NSURL.fileURLWithPath_(str(img))
                source = CGImageSourceCreateWithURL(url, None)
                if source is None:
                    raise RuntimeError("无法创建图片源")
                cg_image = CGImageSourceCreateImageAtIndex(source, 0, None)
                if cg_image is None:
                    raise RuntimeError("无法解码页面图片")

                request = VNRecognizeTextRequest.alloc().init()
                request.setRecognitionLevel_(
                    VNRequestTextRecognitionLevelAccurate
                )
                request.setUsesLanguageCorrection_(True)
                request.setRecognitionLanguages_(languages)
                handler = VNImageRequestHandler.alloc().initWithCGImage_options_(
                    cg_image, None
                )
                outcome = handler.performRequests_error_([request], None)
                if isinstance(outcome, tuple):
                    ok = outcome[0] if outcome else True
                    err = outcome[1] if len(outcome) > 1 else None
                else:
                    ok, err = outcome, None
                if ok is False or err is not None:
                    raise RuntimeError(f"Vision 识别请求失败：{err}")

                lines: list[str] = []
                for observation in request.results() or []:
                    candidates = observation.topCandidates_(1)
                    if candidates:
                        lines.append(str(candidates[0].string()))
                pages.append("\n".join(lines))
                _scan_page("vision", page_no, pages[-1])
            except Exception as exc:
                raise RuntimeError(
                    f"macOS Vision 第 {page_no} 页识别失败：{_brief_reason(exc)}"
                ) from exc
    return pages


def _ocr_pdf(doc) -> tuple[list[str] | None, dict]:
    """扫描版 PDF 逐页 OCR。

    返回 (pages, info)：引擎成功且识别到文字时 pages 为各页文本、info 含
    {"ocr": {...}}；引擎不可用/失败或识别为空时 pages 为 None、info 含
    {"ocr_error": "..."}；READKIT_OCR_ENGINE=off 时返回 (None, {})。
    引擎成功但 0 字时不换下一个引擎（避免空白扫描页耗时翻倍）。
    """
    engines = _ocr_engine_order()
    if not engines:
        return None, {}

    runners = {
        "windows": _ocr_windows_pdf,
        "rapidocr": _ocr_rapidocr_pdf,
        "tesseract": _ocr_tesseract_pdf,
        "vision": _ocr_vision_pdf,
    }
    errors: list[str] = []
    for engine in engines:
        runner = runners[engine]
        try:
            _scan_status(engine)
            raw_pages = runner(doc)
        except Exception as exc:
            errors.append(f"{engine} OCR 不可用：{_brief_reason(exc)}")
            continue
        pages = [_clean_ocr_page(p) for p in raw_pages]
        if len(pages) < doc.page_count:
            pages += [""] * (doc.page_count - len(pages))
        elif len(pages) > doc.page_count:
            pages = pages[: doc.page_count]
        chars = sum(len(p) for p in pages)
        if chars == 0:
            return None, {"ocr_error": f"{engine} OCR 未识别到文字"}
        info = {
            "engine": engine,
            "pages": doc.page_count,
            "text_pages": sum(1 for p in pages if p),
            "chars": chars,
            "dpi": OCR_DPI[engine],
        }
        return pages, {"ocr": info}
    return None, {"ocr_error": "；".join(errors) or "没有可用的 OCR 引擎"}


# Private to the panel ingest subprocess. Only atomically completed pages
# are reusable after a timeout or a host restart.
_scan = None


def _scan_write(name, value):
    if _scan is None:
        return
    tmp = _scan / (name + ".part")
    tmp.unlink(missing_ok=True)
    with tmp.open("x", encoding="utf8") as stream:
        json.dump(value, stream, ensure_ascii=False)
    tmp.replace(_scan / name)


def _scan_status(stage, done=0):
    if _scan is not None:
        _scan_write("progress.json", dict(stage=stage, done=done, total=_scan_total, pid=os.getpid()))


def _checkpoint(engine, number):
    if _scan is None:
        return None
    saved = _scan / f"{engine}-{number}.json"
    if saved.is_symlink():
        raise ValueError("Invalid checkpoint")
    try:
        text = json.loads(saved.read_text("utf8"))
    except (FileNotFoundError, ValueError):
        return None
    if isinstance(text, str):
        _scan_status(engine, number)
        return text
    return None


def _scan_page(engine, number, text):
    if _scan is not None:
        _scan_write(f"{engine}-{number}.json", text)
        _scan_status(engine, number)


def _preview(page):
    import pymupdf
    zoom = min(5, 1600 / max(page.rect.width, page.rect.height, 1))
    return page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom)).tobytes("png")


def _queued_preview(folder: Path, pages: int) -> bool:
    # The panel writes first.png atomically before the queue record.
    image = folder / "first.png"
    marker = folder / "queued.json"
    if not marker.is_file() or marker.is_symlink() or image.is_symlink():
        return False
    try:
        info = json.loads(marker.read_text("utf8"))
        if (not isinstance(info, dict) or info.get("total") != pages
                or not image.is_file() or info.get("imageBytes") != image.stat().st_size):
            return False
        with image.open("rb") as stream:
            return stream.read(8) == b"\x89PNG\r\n\x1a\n"
    except (OSError, ValueError):
        return False


def extract_pdf(path: Path) -> tuple[str, dict]:
    import pymupdf

    with pymupdf.open(path) as doc:
        if _scan is not None:
            global _scan_total
            _scan_total = len(doc)
            if not _scan_total or doc.needs_pass:
                raise ValueError("无法预览空白或加密 PDF")
            if not _queued_preview(_scan, _scan_total):
                tmp = _scan / "first.part"
                tmp.unlink(missing_ok=True)
                with tmp.open("xb") as stream:
                    stream.write(_preview(doc[0]))
                tmp.replace(_scan / "first.png")
                pymupdf.TOOLS.store_shrink(100)
            _scan_status("extract")
            # Only discard the legacy copy after the new image is available.
            for name in ("queued.json", "queued.png"):
                try:
                    (_scan / name).unlink(missing_ok=True)
                except OSError:
                    pass
        return _extract_pdf(doc, pymupdf.TEXTFLAGS_TEXT)


def _extract_pdf(doc, flags: int) -> tuple[str, dict]:
    try:
        outline = doc.get_toc() or []
    except Exception:
        outline = []
    original_outline = outline
    # 原始书签有效条目不足 2 时，尝试从字体大小识别标题（伪书签）。
    valid_outline = sum(
        len(v) for v in _outline_level_entries(outline, doc.page_count).values()
    )
    detect_headings = valid_outline < 2
    font_lines: list[tuple[int, str, float]] = []
    pages, empty, two_column = [], 0, 0
    for page_no, page in enumerate(doc, 1):
        # Reuse one text-only display extraction for layout, body and headings.
        # The default dict mode would also copy embedded image bytes.
        layer = page.get_textpage(flags=flags)
        blocks = _pdf_blocks(layer)
        text_blocks = [b for b in blocks if not b["image"] and b["text"]]
        if _is_two_column(text_blocks, page.rect.width):
            t = _two_column_page_text(blocks, page.rect.width)
            two_column += 1
        else:
            t = layer.extractText()
        if len(t.strip()) < 20:
            empty += 1
        pages.append(t)
        if detect_headings:
            font_lines.extend(_pdf_text_lines(layer, page_no))
        del layer
    total = len(pages)
    chars = sum(len(p) for p in pages)
    info = {
        "extractor": "pymupdf",
        "pages": total,
        "chars_per_page": round(chars / max(total, 1), 1),
        "empty_pages": empty,
        "scanned": (empty / max(total, 1) > 0.5) or (chars / max(total, 1) < 80),
        "outline_entries": len(outline),
        "two_column_pages": two_column,
    }
    if detect_headings:
        pseudo = _font_heading_outline(font_lines)
        info["detected_headings"] = len(pseudo)
        if pseudo:
            outline = pseudo
    if info["scanned"]:
        ocr_pages, ocr_info = _ocr_pdf(doc)
        if ocr_info.get("ocr"):
            # 用 OCR 文本替换文本层并重算统计；保留 scanned=true，
            # 丢弃按字体大小生成的伪书签（扫描页没有可信的文字层）。
            if ocr_pages is not None:
                pages = ocr_pages
            info["ocr"] = ocr_info["ocr"]
            ocr_chars = sum(len(p) for p in pages)
            info["chars_per_page"] = round(ocr_chars / max(total, 1), 1)
            info["empty_pages"] = sum(1 for p in pages if len(p.strip()) < 20)
            info.pop("detected_headings", None)
            if detect_headings:
                outline = original_outline
        elif ocr_info.get("ocr_error"):
            info["ocr_error"] = ocr_info["ocr_error"]
    pages = strip_running_heads(pages)
    text = "\n\n".join(pages)
    text = re.sub(r"(?m)^\s*\d{1,4}\s*$", "", text)  # 孤立页码
    # 供 cmd_ingest 做书签切章；物理页序与 pages 一一对应，写入元数据前弹出。
    info["_outline"] = outline
    info["_page_texts"] = [
        re.sub(r"(?m)^\s*\d{1,4}\s*$", "", p).strip() for p in pages
    ]
    return text, info


def _html_to_text(soup) -> str:
    """把 HTML 转成"每个块元素一段"的纯文本，先抹平源码里的换行。"""
    from bs4.element import Comment, Declaration, Doctype, ProcessingInstruction

    # Keep ruby annotations, but never convert comments into visible text.
    hidden = (Comment, Declaration, Doctype, ProcessingInstruction)
    lines = (re.sub(r"\s+", " ", text).strip() for text in (soup.body or soup).find_all(string=True)
             if not isinstance(text, hidden))
    return "\n\n".join(filter(None, lines))


def extract_epub(path: Path) -> tuple[str, dict]:
    """直接解析 EPUB 的 spine，保住原始章节边界。"""
    from bs4 import BeautifulSoup

    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        container = z.read("META-INF/container.xml").decode("utf-8", "ignore")
        m = re.search(r'full-path="([^"]+)"', container)
        opf_path = m.group(1) if m else next(n for n in names if n.endswith(".opf"))
        opf = BeautifulSoup(z.read(opf_path).decode("utf-8", "ignore"), "xml")
        base = opf_path.rsplit("/", 1)[0] + "/" if "/" in opf_path else ""

        manifest = {
            it.get("id"): (it.get("href"), it.get("media-type", ""))
            for it in opf.find_all("item")
        }
        spine = [r.get("idref") for r in opf.find_all("itemref")] or list(manifest)

        parts, short = [], []
        for idref in spine:
            href, mtype = manifest.get(idref, (None, ""))
            if not href or "html" not in mtype:
                continue
            full = (base + href).replace("//", "/")
            try:
                raw = z.read(full)
            except KeyError:
                continue
            soup = BeautifulSoup(raw.decode("utf-8", "ignore"), "html.parser")
            for tag in soup(["script", "style", "nav"]):
                tag.decompose()
            title = (soup.title.string or "").strip() if soup.title else ""
            h = soup.find(re.compile(r"^h[1-3]$"))
            if h:
                title = h.get_text(" ", strip=True) or title
            if title.strip().lower() in JUNK_TITLE:
                title = ""
            txt = _html_to_text(soup)
            if title:
                txt = "\n".join(ln for ln in txt.split("\n") if ln.strip() != title)
            if txt.strip():
                page = f"# {title}\n\n{txt}" if title and not txt.startswith(title) else txt
                (parts if len(txt) >= 120 else short).append(page)

    parts = parts or short
    return "\n\n".join(parts), {"extractor": "epub-spine", "spine_items": len(spine), "kept": len(parts)}


def extract_docx(path: Path) -> tuple[str, dict]:
    """段落 + 表格 + 文本框都要拿到，很多 DOCX 正文在表格里。"""
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    d = docx.Document(str(path))
    # Expose visible runs and paragraphs inside content controls in memory.
    from docx.oxml.ns import qn
    contexts = {qn("w:" + tag) for tag in ("body", "p", "tc", "sdtContent")}
    for control in reversed(d.element.xpath(".//w:sdt")):
        parent = control.getparent()
        content = control.find(qn("w:sdtContent"))
        if content is not None and parent.tag in contexts:
            for child in list(content):
                control.addprevious(child)
            parent.remove(control)
    blocks: list[str] = []
    heads = 0

    def heading_level(p) -> int:
        style = (p.style.name or "").lower()
        if style.startswith("heading") or style.startswith("标题"):
            lvl = re.sub(r"\D", "", style)
            return min(int(lvl or 1), 4)
        return 0

    def emit_para(p):
        nonlocal heads
        t = p.text.strip()
        if not t:
            return
        lvl = heading_level(p)
        if lvl:
            heads += 1
            blocks.append("#" * lvl + " " + t)
        else:
            blocks.append(t)

    def emit_table(tb):
        rows = []
        for row in tb.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            dedup = []
            for c in cells:
                if not dedup or dedup[-1] != c:
                    dedup.append(c)
            if any(dedup):
                rows.append(" | ".join(dedup))
        if rows:
            blocks.append("\n".join(rows))

    try:
        for item in d.iter_inner_content():
            if isinstance(item, Paragraph):
                emit_para(item)
            elif isinstance(item, Table):
                emit_table(item)
    except AttributeError:  # python-docx 太老
        for p in d.paragraphs:
            emit_para(p)
        for tb in d.tables:
            emit_table(tb)

    text = "\n\n".join(blocks)
    extractor = "python-docx"

    # 兜底：文本框 / 艺术字 / SmartArt 不在上面的 API 里，直接扫 XML
    if len(text) < 500:
        alt = []
        # Read text nodes only. Serialised XML can confuse w:tabs and w:tc
        # with w:t. Count nested text-box paragraphs only once.
        for para in d.element.xpath(".//w:p[not(ancestor::w:p)]"):
            frag = "".join(node.text or "" for node in para.iter(qn("w:t"))).strip()
            if frag:
                alt.append(frag)
        if len("\n".join(alt)) > len(text):
            text = "\n\n".join(alt)
            extractor = "python-docx+xml"

    return text, {"extractor": extractor, "headings": heads}


def extract_html(path: Path) -> tuple[str, dict]:
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(path.read_text(encoding="utf-8", errors="ignore"), "html.parser")
    for tag in soup(["script", "style", "nav", "footer"]):
        tag.decompose()
    return _html_to_text(soup), {"extractor": "bs4"}


def extract_plain(path: Path) -> tuple[str, dict]:
    for enc in ("utf-8-sig", "utf-8", "gb18030", "big5"):
        try:
            return path.read_text(encoding=enc), {"extractor": f"text/{enc}"}
        except (UnicodeDecodeError, LookupError):
            continue
    return path.read_bytes().decode("utf-8", "ignore"), {"extractor": "text/ignore"}


def extract_other(path: Path) -> tuple[str, dict]:
    import pymupdf

    doc = pymupdf.open(path)
    pages = [p.get_text("text") for p in doc]
    return "\n\n".join(pages), {"extractor": "pymupdf-fallback", "pages": len(pages)}


EXTRACTORS = {
    ".pdf": extract_pdf,
    ".epub": extract_epub,
    ".docx": extract_docx,
    ".html": extract_html,
    ".htm": extract_html,
    ".xhtml": extract_html,
    ".txt": extract_plain,
    ".md": extract_plain,
    ".markdown": extract_plain,
    ".mobi": extract_other,
    ".azw3": extract_other,
    ".fb2": extract_other,
}


# ---------------------------------------------------------------- 扫描版：渲染成图

PAGE_DIR = Path(__file__).resolve().parent / "pages"


def _parse_pages(spec: str, total: int) -> list[int]:
    """'1-5,9' -> [0,1,2,3,4,8]（0 基）"""
    if not spec:
        return list(range(total))
    out: list[int] = []
    for part in spec.split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            out.extend(range(int(a) - 1, min(int(b), total)))
        elif part:
            out.append(int(part) - 1)
    return [p for p in out if 0 <= p < total]


def render_pdf(path: Path, pages: str = "", long_side: int = 2400,
               out: str = "", crop: int = 1) -> list[Path]:
    """把扫描页渲染成 PNG，交给多模态模型直接读——不做 OCR。"""
    import pymupdf

    doc = pymupdf.open(path)
    total = doc.page_count
    todo = _parse_pages(pages, total)
    outdir = Path(out) if out else PAGE_DIR / safe_name(path.stem)
    outdir.mkdir(parents=True, exist_ok=True)

    made: list[Path] = []
    for i in todo:
        page = doc[i]
        scale = max(page.rect.width, page.rect.height) or 1.0
        zoom = min(6.0, max(1.0, long_side / scale))
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom))
        f = outdir / f"p{i + 1:03d}.png"
        pix.save(str(f))
        made.append(f)
        print(f"  第 {i + 1:>3} 页 -> {f}  {pix.width}x{pix.height}  "
              f"{f.stat().st_size / 1048576:.2f} MB")
    return made


def cmd_render(args):
    path = Path(args.file).expanduser()
    if not path.exists():
        sys.exit(f"文件不存在：{path}")
    if getattr(args, "preview", False):
        import pymupdf
        with pymupdf.open(path) as doc:
            with (Path(args.out) / "page.png").open("xb") as output:
                output.write(_preview(doc[int(args.pages)-1]))
            print(len(doc))
        return
    made = render_pdf(path, pages=args.pages, long_side=args.long_side, out=args.out)
    if not made:
        sys.exit("没有渲染出任何页，检查 --pages")
    d = made[0].parent
    print(f"\n✅ {len(made)} 页 -> {d}")
    print("   下一步：让模型直接读这些图（不用 OCR），转写成 md 后 ingest")


# ---------------------------------------------------------------- 切章

def _isolate_headings(text: str) -> str:
    """把可能和正文粘在一起的标题行独立成段。"""
    out = []
    for ln in text.split("\n"):
        lead = ln.strip()
        if lead and len(lead) <= 60 and (STRONG_MARK.match(lead) or WEAK_MARK.match(lead)):
            out.extend(["", lead, ""])
        else:
            out.append(ln)
    return "\n".join(out)


def split_chapters(text: str, min_chars: int = 800, max_chars: int = 60_000):
    """按标题切章；不够可靠就按长度切；过大的章再切分。"""
    text = _isolate_headings(text)
    blocks = [b.strip() for b in re.split(r"\n\s*\n", text) if b.strip()]
    if not blocks:
        return []

    def is_head(b: str, strong_only: bool) -> bool:
        return "\n" not in b and len(b) <= 60 and bool(
            STRONG_MARK.match(b) or (not strong_only and WEAK_MARK.match(b))
        )

    strong = [i for i, b in enumerate(blocks) if is_head(b, True)]
    weak = [i for i, b in enumerate(blocks) if is_head(b, False)]

    cuts = []
    if len(strong) >= 3:
        cuts = strong
    elif len(weak) >= 5:
        gaps = [b - a for a, b in zip(weak, weak[1:])]
        if gaps and sum(gaps) / len(gaps) > 800:  # 平均间距够大，才信弱标题
            cuts = weak

    chapters: list[tuple[str, str]] = []
    if cuts:
        if cuts[0] > 0:
            pre = "\n\n".join(blocks[: cuts[0]])
            if len(pre) >= 300:
                chapters.append(("前言", pre))
        for k, ci in enumerate(cuts):
            end = cuts[k + 1] if k + 1 < len(cuts) else len(blocks)
            title = blocks[ci].lstrip("#").strip() or f"第 {k + 1} 节"
            body = "\n\n".join(blocks[ci + 1 : end]).strip()
            if body:
                chapters.append((title, body))
    if not chapters:  # 没有可靠标题：按长度切
        buf, size, n = [], 0, 0
        for b in blocks:
            buf.append(b)
            size += len(b)
            if size >= 15_000:
                n += 1
                chapters.append((f"第 {n} 部分", "\n\n".join(buf)))
                buf, size = [], 0
        if buf:
            n += 1
            chapters.append((f"第 {n} 部分", "\n\n".join(buf)))

    # 合并过小的章
    merged: list[tuple[str, str]] = []
    for title, body in chapters:
        if merged and len(body) < min_chars:
            pt, pb = merged[-1]
            merged[-1] = (pt, f"{pb}\n\n{title}\n\n{body}")
        else:
            merged.append((title, body))

    # 切分过大的章
    final: list[tuple[str, str]] = []
    for title, body in merged:
        if len(body) <= max_chars:
            final.append((title, body))
            continue
        buf, size, part = [], 0, 1
        for p in body.split("\n\n"):
            buf.append(p)
            size += len(p)
            if size >= max_chars * 0.7:
                final.append((f"{title}・{part}", "\n\n".join(buf)))
                buf, size, part = [], 0, part + 1
        if buf:
            final.append((f"{title}・{part}" if part > 1 else title, "\n\n".join(buf)))
    return final


def _outline_level_entries(
    outline, page_count: int
) -> dict[int, list[tuple[int, int, str]]]:
    """把书签规整为 {层级: [(页码, 原序, 标题)]}，只保留有效条目。"""
    by_level: dict[int, list[tuple[int, int, str]]] = {}
    for idx, item in enumerate(outline or []):
        try:
            level = int(item[0])
            title = str(item[1] or "").strip()
            page = int(item[2])
        except (TypeError, ValueError, IndexError):
            continue
        if level < 1 or not (1 <= page <= page_count):
            continue
        if title.lower() in JUNK_TITLE:
            continue
        by_level.setdefault(level, []).append((page, idx, title))
    return by_level


def _outline_max_chapter_pages(entries, page_count: int) -> int:
    """同页书签合并成组后，返回最长的单章页数跨度。"""
    starts: list[int] = []
    for page, _idx, _title in sorted(entries, key=lambda e: (e[0], e[1])):
        if not starts or starts[-1] != page:
            starts.append(page)
    if not starts:
        return 0
    longest = 0
    for k, start in enumerate(starts):
        end = starts[k + 1] - 1 if k + 1 < len(starts) else page_count
        longest = max(longest, end - start + 1)
    return longest


def _pdf_outline_entries(outline, page_count: int) -> list[tuple[int, int, str]]:
    """选切章层级；返回按页码排序的 (页码, 原序, 标题)。

    从最浅且有效条目 >=2 的层级开始。若该层存在单章跨越 >= 全书页数 50%
    （某一章吞掉大半本书），且存在更深的可用层级（有效条目 >=2），则下钻到
    下一可用层级并重复检查；否则保持该层。
    """
    by_level = _outline_level_entries(outline, page_count)
    levels = [lv for lv in sorted(by_level) if len(by_level[lv]) >= 2]
    if not levels:
        return []
    chosen = levels[0]
    for deeper in levels[1:]:
        if _outline_max_chapter_pages(by_level[chosen], page_count) * 2 < page_count:
            break
        chosen = deeper
    return sorted(by_level[chosen], key=lambda e: (e[0], e[1]))


def split_pdf_chapters(
    pages: list[str],
    outline,
    min_chars: int = 800,
    max_chars: int = 60_000,
) -> list[tuple[str, str, str]]:
    """按 PDF 书签切章，页码为 1 基物理页。

    返回 [(标题, 正文, "起始页-结束页"), ...]。书签章节不按 min_chars 合并
    （两章的小 PDF 仍保留两章）；超过 max_chars 时沿用段落切分，并保留同一页段。
    """
    page_texts = [merge_lines(clean_text(str(p or ""))) for p in pages]
    total = len(page_texts)
    if not total:
        return []
    entries = _pdf_outline_entries(outline, total)
    if len(entries) < 2:
        return []

    def join_pages(lo: int, hi: int) -> str:
        if hi < lo:
            return ""
        return "\n\n".join(t for t in page_texts[lo - 1:hi] if t).strip()

    def span(lo: int, hi: int) -> str:
        return f"{lo}-{hi}"

    chapters: list[tuple[str, str, str]] = []
    # 同一页上可能有多个同层级书签；合并为一章，标题按顺序去重保留，避免丢标题。
    groups: list[tuple[int, list[str]]] = []
    for page_no, _idx, title in entries:
        if groups and groups[-1][0] == page_no:
            groups[-1][1].append(title)
        else:
            groups.append((page_no, [title]))

    first_page = groups[0][0]
    if first_page > 1:
        pre = join_pages(1, first_page - 1)
        if len(pre) >= 200:
            chapters.append(("前言", pre, span(1, first_page - 1)))

    for k, (start, titles) in enumerate(groups):
        end = groups[k + 1][0] - 1 if k + 1 < len(groups) else total
        if end < start:
            continue
        body = join_pages(start, end)
        if not body:
            continue
        unique = list(dict.fromkeys(t.strip() for t in titles if t.strip()))
        title = " / ".join(unique) or f"第 {k + 1} 节"
        chapters.append((title, body, span(start, end)))

    final: list[tuple[str, str, str]] = []
    for title, body, pages_str in chapters:
        if len(body) <= max_chars:
            final.append((title, body, pages_str))
            continue
        buf, size, part = [], 0, 1
        for p in body.split("\n\n"):
            buf.append(p)
            size += len(p)
            if size >= max_chars * 0.7:
                final.append((f"{title}・{part}", "\n\n".join(buf), pages_str))
                buf, size, part = [], 0, part + 1
        if buf:
            final.append(
                (
                    f"{title}・{part}" if part > 1 else title,
                    "\n\n".join(buf),
                    pages_str,
                )
            )
    return final


def split_ocr_chapters(
    page_texts: list[str], max_chars: int = 60_000
) -> list[tuple[str, str, str]]:
    """OCR 扫描版按页切章：标题「第 N 页」、页码范围「N-N」。

    跳过去掉字母/数字/汉字后不足 2 字的页；单页超过 max_chars 时按段落
    切成「第 N 页・part」，保留同一页段（与 split_pdf_chapters 一致）。
    """
    chapters: list[tuple[str, str, str]] = []
    for page_no, raw in enumerate(page_texts or [], 1):
        body = clean_text(str(raw or ""))
        # 英文页用空格连接被硬换行切断的行（中文页直接拼接）。
        is_zh = detect_language(body) == "zh"
        body = merge_lines(body, cjk=is_zh)
        if len(_OCR_WORD_CHAR.findall(body)) < 2:
            continue
        title = f"第 {page_no} 页"
        span = f"{page_no}-{page_no}"
        if len(body) <= max_chars:
            chapters.append((title, body, span))
            continue
        buf, size, part = [], 0, 1
        for p in body.split("\n\n"):
            buf.append(p)
            size += len(p)
            if size >= max_chars * 0.7:
                chapters.append((f"{title}・{part}", "\n\n".join(buf), span))
                buf, size, part = [], 0, part + 1
        if buf:
            final_title = f"{title}・{part}" if part > 1 else title
            chapters.append((final_title, "\n\n".join(buf), span))
    return chapters


def safe_name(s: str, limit: int = 40) -> str:
    s = re.sub(r'[\\/:*?"<>|\r\n\t]', " ", s).strip()
    s = re.sub(r"\s+", "_", s)
    return (s[:limit] or "untitled").strip("_")


def polish_titles(chapters: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """修掉元数据污染出来的烂标题。"""
    out = []
    for i, (t, b) in enumerate(chapters, 1):
        t = t.strip()
        if t.lower() in JUNK_TITLE:
            head = b[:1500]
            if any(k in head for k in ("图书在版编目", "ISBN", "版权所有", "CIP")):
                t = "版权与内容提要"
            elif i == 1:
                t = "扉页"
            else:
                first = next((ln for ln in b.split("\n") if ln.strip()), "")
                t = first[:24] if 0 < len(first) <= 24 else f"第 {i} 段"
        out.append((t, b))
    return out


# ---------------------------------------------------------------- 子命令

def cmd_ingest(args):
    global _scan
    if not getattr(args, "progressive", False):
        return _ingest(args)
    folder = Path(args.file).parent
    if (folder.parent != Path(args.out) / ".readkit" / "imports"
            or not re.fullmatch(r"job-[A-Za-z0-9_-]{6}", folder.name) or folder.is_symlink()):
        raise ValueError("Invalid job")
    ticket = json.loads((folder / "scan.json").read_text("utf8"))
    if ticket.get("id") != folder.name or ticket.get("name") != Path(args.file).name:
        raise ValueError("Invalid ticket")
    # A process may briefly outlive DSH. An OS lock dies with its owner.
    with (folder / "worker.lock").open("a+b") as lock:
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        source = Path(args.file)
        fingerprint = folder / "source.sha256"
        with source.open("rb") as data:
            hasher = hashlib.sha256()
            while block := data.read(256 * 1024):
                hasher.update(block)
            digest = hasher.hexdigest()
        if fingerprint.exists():
            if fingerprint.read_text("ascii") != digest:
                raise ValueError("PDF 已更改，请重新上传")
        else:
            tmp = folder / "source.part"
            tmp.unlink(missing_ok=True)
            with tmp.open("x", encoding="ascii") as stream:
                stream.write(digest)
            tmp.replace(fingerprint)
        _scan = folder
        try:
            receipt = folder / "publish.json"
            if receipt.is_file():
                name = json.loads(receipt.read_text("utf8"))
                if Path(name).name != name or name in (".", ".."):
                    raise ValueError("Invalid receipt")
                meta = Path(args.out) / name / "00_meta.json"
                if meta.exists() and json.loads(meta.read_text("utf8")).get("source") == args.file:
                    print("READKIT_ID=" + json.dumps(name))
                    return
            return _ingest(args)
        finally:
            _scan = None


def _ingest(args):
    src = Path(args.file).expanduser()
    if not src.exists():
        sys.exit(f"文件不存在：{src}")
    ext = src.suffix.lower()
    fn = EXTRACTORS.get(ext)
    if not fn:
        sys.exit(f"暂不支持的格式 {ext}；可用：{', '.join(sorted(EXTRACTORS))}")

    print(f"读取 {src.name}  ({src.stat().st_size / 1048576:.2f} MB) ...")
    raw, info = fn(src)
    text = clean_text(raw)
    if ext in PDF_LIKE:
        text = merge_lines(text)
    # PDF 提取器附带的切章数据只在本次入库使用，不写进元数据。
    outline = info.pop("_outline", None)
    page_texts = info.pop("_page_texts", None)

    warnings = []
    ocr_used = info.get("ocr")
    if info.get("scanned") and not ocr_used:
        warnings.append(
            "疑似扫描版（每页文字极少）：用 render 转成图片，让模型直接读"
        )
    if ocr_used:
        warnings.append(
            f"已用 OCR 识别扫描页（{ocr_used.get('engine', '')}）"
            f"：{ocr_used.get('text_pages', 0)}/{ocr_used.get('pages', 0)} 页有字"
        )
    if len(text) < 500:
        warnings.append("提取到的文字极少，检查是否加密 / 图片版 / 提取失败")

    page_ranges: list[str] | None = None
    chapters: list[tuple[str, str]] | None = None
    if ext == ".pdf" and outline and page_texts:
        bookmarked = split_pdf_chapters(
            page_texts, outline, min_chars=args.min_chars, max_chars=args.max_chars
        )
        if bookmarked:
            chapters = [(t, b) for t, b, _ in bookmarked]
            page_ranges = [p for _, _, p in bookmarked]
    if chapters is None and ext == ".pdf" and ocr_used and page_texts:
        ocr_chapters = split_ocr_chapters(page_texts, max_chars=args.max_chars)
        if ocr_chapters:
            chapters = [(t, b) for t, b, _ in ocr_chapters]
            page_ranges = [p for _, _, p in ocr_chapters]
    if chapters is None:
        chapters = split_chapters(text, min_chars=args.min_chars, max_chars=args.max_chars)
    chapters = polish_titles(chapters)
    if not chapters or not any(body.strip() for _, body in chapters):
        sys.exit("NO_TEXT: 没有提取到可读文字，请检查文件或 OCR 配置")

    # Stage below a private parent so neither the shelf nor a failed import
    # can see a partially written book. Rename stays on the same filesystem.
    library = Path(args.out)
    staging = library / ".readkit" / "imports"
    staging.mkdir(parents=True, exist_ok=True)
    title = re.sub(r"\.{2,}", "_", safe_name(src.stem)).strip(". ") or "untitled"
    with tempfile.TemporaryDirectory(dir=staging) as tmp:
        pending = Path(tmp) / "book"
        chdir = pending / "chapters"
        chdir.mkdir(parents=True)
        index = []
        for i, (ctitle, body) in enumerate(chapters, 1):
            fname = f"{i:02d}_{safe_name(ctitle)}.md"
            (chdir / fname).write_text(f"# {ctitle}\n\n{body}\n", encoding="utf-8")
            entry = {"no": i, "title": ctitle, "file": fname, "chars": len(body)}
            if page_ranges is not None:
                entry["pages"] = page_ranges[i - 1]
            index.append(entry)

        meta = {
            "source": str(src),
            "book": title,
            "format": ext.lstrip("."),
            "extract": info,
            "chars": len(text),
            "chapters": len(index),
            "avg_chars": round(len(text) / max(len(index), 1)),
            "warnings": warnings,
            "toc": index,
        }

        version = 1
        while True:
            name = title if version == 1 else f"{title} ({version})"
            out = library / name
            if not os.path.lexists(out):
                meta["book"] = name
                meta["keptBoth"] = version > 1
                (pending / "00_meta.json").write_text(
                    json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                try:
                    # Concurrent winners publish non-empty directories. A rename
                    # cannot replace one, even if both writers saw a free name.
                    _scan_write("publish.json", name)
                    pending.rename(out)
                    break
                except OSError:
                    if not os.path.lexists(out):
                        raise
            version += 1

    if version > 1:
        print(f"同名书已保留，本次另存为 {name}")
    title = name
    print(f"\n✅ {title}")
    print(f"   格式 {ext[1:]} · 提取器 {info.get('extractor')}")
    print(f"   总字数 {len(text):,} · 切出 {len(index)} 章 · 平均 {meta['avg_chars']:,} 字/章")
    if info.get("pages"):
        print(f"   页数 {info['pages']} · 每页 {info['chars_per_page']} 字 · 空页 {info['empty_pages']}")
    for w in warnings:
        print(f"   ⚠️  {w}")
    print(f"   输出 {out}")
    print("\n   章节目录（前 25 条）：")
    for c in index[:25]:
        print(f"   {c['no']:>3}. {c['title'][:38]:<40} {c['chars']:>8,}")
    if len(index) > 25:
        print(f"   ... 其余 {len(index) - 25} 章见 00_meta.json")
    if args.report_id:
        print("READKIT_ID=" + json.dumps(name))
    return out


def load_meta(book: Path) -> dict:
    f = book / "00_meta.json"
    if not f.exists():
        sys.exit(f"不是 readkit 书目录（缺 00_meta.json）：{book}")
    return json.loads(f.read_text(encoding="utf-8"))


def cmd_toc(args):
    meta = load_meta(Path(args.book))
    print(f"{meta['book']}  ·  {meta['chars']:,} 字  ·  {meta['chapters']} 章\n")
    for c in meta["toc"]:
        pages = c.get("pages")
        suffix = f"  第 {pages} 页" if pages else ""
        print(f"{c['no']:>3}. {c['title'][:50]:<52} {c['chars']:>8,}  {c['file']}{suffix}")


def cmd_stat(args):
    meta = load_meta(Path(args.book))
    chars = [c["chars"] for c in meta["toc"]] or [0]
    info = meta["extract"]
    print(f"书名   {meta['book']}")
    print(f"来源   {meta['source']}")
    print(f"格式   {meta['format']}  ({info.get('extractor')})")
    if "outline_entries" in info:
        print(f"书签   {info['outline_entries']} 条")
    if "two_column_pages" in info:
        print(f"双栏页 {info['two_column_pages']} 页")
    print(f"字数   {meta['chars']:,}   章数 {meta['chapters']}")
    print(f"最长   {max(chars):,} 字   最短 {min(chars):,} 字   中位 {sorted(chars)[len(chars)//2]:,} 字")
    print(f"约合   {round(meta['chars'] * 0.7 / 1000)}k–{round(meta['chars'] * 1.0 / 1000)}k tokens（中文粗估）")
    for w in meta["warnings"]:
        print(f"⚠️  {w}")


def cmd_search(args):
    book = Path(args.book)
    meta = load_meta(book)
    pat = re.compile(args.pattern, re.I)
    hits, shown = 0, 0
    for c in meta["toc"]:
        path = book / "chapters" / c["file"]
        if not path.exists():
            continue
        lines = path.read_text(encoding="utf-8").split("\n")
        for i, ln in enumerate(lines):
            if not pat.search(ln):
                continue
            hits += 1
            if shown >= args.max:
                continue
            lo, hi = max(0, i - args.C), min(len(lines), i + args.C + 1)
            print(f"\n[{c['no']:02d} {c['title'][:30]}] 第 {i + 1} 行")
            for j in range(lo, hi):
                print(f" {'»' if j == i else ' '} {lines[j][:200]}")
            shown += 1
    print(f"\n共命中 {hits} 处，显示 {min(shown, args.max)} 处")


def cmd_show(args):
    book = Path(args.book)
    meta = load_meta(book)
    target = find_chapter(meta, args.which)
    lang = getattr(args, "lang", "") or ""
    if lang:
        if lang != "zh":
            sys.exit(f"不支持的 --lang：{lang}（目前只支持 zh）")
        manifest = load_translation_manifest(book)
        record = (manifest.get("chapters") or {}).get(str(target["no"]))
        if not isinstance(record, dict) or record.get("status") != "ready":
            sys.exit(f"第 {target['no']} 章还没有已发布的 ready 译文：{target['title']}")
        translation_file = translation_dir(book) / Path(
            str(record.get("file") or target["file"])
        ).name
        if not translation_file.is_file():
            sys.exit(f"译文文件不存在：{translation_file}")
        text = translation_file.read_text(encoding="utf-8")
    else:
        text = (book / "chapters" / target["file"]).read_text(encoding="utf-8")
    if args.head and len(text) > args.head:
        print(text[: args.head])
        print(f"\n...（本章共 {len(text):,} 字，已截断）")
    else:
        print(text)


TEMPLATES = {
    "INDEX.md": """# {book} · 全书地图

> 全书唯一"进过脑子"的部分。每读完一章补一行，不抄原文。

## 一句话
这本书要解决的问题是：____
作者给的答案是：____

## 章节
| # | 标题 | 这章解决了什么 | 我的态度 |
|---|---|---|---|
{rows}

## 核心概念（我自己的话）
-

## 我的疑问 / 不同意
-
""",
    "question_bank.md": """# 自测题库

> 规则：先自己答，再看答案。答不上的标 ❌，一周后重做。

## 第 1 章
- [ ] Q：
  - 我的答案：
  - 原文 / 正确答案（第几章）：
""",
    "reading_log.md": """# 阅读日志

| 日期 | 读到 | 花了多久 | 一句收获 |
|---|---|---|---|
""",
}


def cmd_init(args):
    book = Path(args.book)
    meta = load_meta(book)
    rows = "\n".join(f"| {c['no']} | {c['title'][:30]} |  |  |" for c in meta["toc"])
    for name, tpl in TEMPLATES.items():
        f = book / name
        if f.exists():
            print(f"跳过（已存在）{name}")
            continue
        f.write_text(
            tpl.replace("{book}", meta["book"]).replace("{rows}", rows), encoding="utf-8"
        )
        print(f"创建 {name}")
    (book / "notes").mkdir(exist_ok=True)
    print("创建 notes/")


def _note_index(book: Path) -> set[int]:
    """笔记即视为读过；讲稿则要求真写过内容，空模板不算。"""
    nd = book / "notes"
    done = set()
    if not nd.exists():
        return done
    for f in nd.glob("*.md"):
        m = re.match(r"(\d+)", f.name)
        if not m:
            continue
        n = int(m.group(1))
        if "_讲稿_" in f.name:
            txt = f.read_text(encoding="utf-8")
            body = txt.split("## 3 分钟版", 1)[-1].split("## 类比", 1)[0]
            if len(body.strip()) > 50:
                done.add(n)
        else:
            done.add(n)
    return done


def cmd_progress(args):
    book = Path(args.book)
    meta = load_meta(book)
    done = _note_index(book)
    nos = {c["no"] for c in meta["toc"]}
    for c in meta["toc"]:
        print(
            f"{'✅' if c['no'] in done else '⬜'} {c['no']:>3}. "
            f"{c['title'][:44]:<46} {c['chars']:>7,}"
        )
    print(f"\n已读 {len(done & nos)}/{meta['chapters']} 章")


def cmd_next(args):
    book = Path(args.book)
    meta = load_meta(book)
    done = _note_index(book)
    for c in meta["toc"]:
        if c["no"] not in done:
            print(f"下一章：{c['no']:02d} · {c['title']}  ({c['chars']:,} 字)")
            print(f"{book / 'chapters' / c['file']}")
            return
    print("全部读完 🎉  该做全书复盘了")


FEYNMAN_TPL = """# 第 {no} 章讲稿 · {title}

> 三条禁令：① 不许用原文措辞 ② 术语必须先用大白话解释 ③ 必须有一个自己的类比
> 违反任意一条 = 这章还没懂，回去重读。

## 3 分钟版（讲给一个没读过这本书的人）

## 类比 / 我自己的例子（书里的不算）

## 我预计听众会问的三个问题
1.
2.
3.

## 我卡住的地方（这里才是这章对我的价值）

## 讲完之后：听众自己举出的新例子
"""


def cmd_feynman(args):
    book = Path(args.book)
    meta = load_meta(book)
    target = None
    if args.which:
        if args.which.isdigit():
            target = next((c for c in meta["toc"] if c["no"] == int(args.which)), None)
        if target is None:
            target = next((c for c in meta["toc"] if args.which in c["title"]), None)
    if target is None:
        done = _note_index(book)
        target = next((c for c in meta["toc"] if c["no"] not in done), None)
    if target is None:
        sys.exit("全部读完了，没有待讲的章节")

    f = book / "notes" / f"{target['no']:02d}_讲稿_{safe_name(target['title'], 24)}.md"
    if f.exists():
        print(f"讲稿已存在：{f}")
    else:
        f.parent.mkdir(exist_ok=True)
        f.write_text(
            FEYNMAN_TPL.format(no=target["no"], title=target["title"]), encoding="utf-8"
        )
        print(f"已生成讲稿：{f}")

    print(f"\n原文：{book / 'chapters' / target['file']}")
    print(f"本章 {target['chars']:,} 字\n")
    print("── 三条禁令 ──")
    print("  ① 不许用原文措辞（出现就是背下来了）")
    print("  ② 术语第一次出现必须用大白话解释")
    print("  ③ 必须有一个自己的类比 / 例子\n")
    print("── 验收判据 ──")
    print("  讲完，听众能自己举出一个你没举过的例子 → 真懂")
    print("  听众只能点头说'有道理'            → 你只是讲得顺")
    print("\n写完 / 录音转文字后，把讲稿发给我，我按判据挑漏洞。")


# ---------------------------------------------------------------- 译文与插图本

TITLE_LINE = re.compile(r"^#\s+(.*)$")
CJK_CHAR = re.compile(r"[\u4e00-\u9fff]")
LATIN_CHAR = re.compile(r"[A-Za-z]")
KANA_CHAR = re.compile(r"[\u3040-\u30ff]")
EDITION_NAME = re.compile(r"^(\d{2,})-v(\d+)$")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_path(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(256 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def iso_now() -> str:
    return datetime.datetime.now().astimezone().isoformat()


def parse_markdown_parts(text: str) -> tuple:
    """按契约 1.1 切分：首行 # 标题 + 空行分隔的段落块。"""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if text.startswith("\ufeff"):
        text = text[1:]
    text = text.strip()
    if not text:
        return None, []
    lines = text.split("\n")
    title = None
    match = TITLE_LINE.match(lines[0].strip())
    if match:
        title = match.group(1).strip()
        lines = lines[1:]
    body = "\n".join(lines)
    blocks = [block.strip() for block in re.split(r"\n\s*\n", body) if block.strip()]
    return title, blocks


def detect_language(text: str) -> str:
    cjk = len(CJK_CHAR.findall(text))
    latin = len(LATIN_CHAR.findall(text))
    kana = len(KANA_CHAR.findall(text))
    if cjk >= 20 and cjk >= latin and kana < 10:
        return "zh"
    return "other"


def find_chapter(meta: dict, key: str) -> dict:
    target = None
    if key.isdigit():
        target = next((c for c in meta["toc"] if c["no"] == int(key)), None)
    if target is None:
        target = next((c for c in meta["toc"] if key in c["title"]), None)
    if target is None:
        sys.exit(f"找不到章节：{key}")
    return target


def translation_dir(book: Path) -> Path:
    return book / "translations" / "zh"


def translation_manifest_path(book: Path) -> Path:
    return translation_dir(book) / "00_translation.json"


def load_translation_manifest(book: Path, strict: bool = True) -> dict:
    path = translation_manifest_path(book)
    recover_publication(path.parent)
    empty = {"targetLang": "zh", "chapters": {}}
    if not path.exists():
        return empty
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        if strict:
            sys.exit(f"译文 manifest 已损坏，无法读取：{path}（{exc}）")
        return empty
    if not isinstance(data, dict):
        if strict:
            sys.exit(f"译文 manifest 格式错误：{path}")
        return empty
    if not isinstance(data.get("chapters"), dict):
        if strict:
            sys.exit(f"译文 manifest 缺少 chapters 对象：{path}")
        data["chapters"] = {}
    data["targetLang"] = "zh"
    return data


def json_bytes(data: dict) -> bytes:
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def _rename_publication(source: Path, target: Path) -> None:
    """Briefly tolerate open Windows handles. Never replace a competing journal."""
    for delay in (0.01, 0.02, 0.04, 0.08, 0.16, None):
        try:
            source.rename(target)
            return
        except OSError as exc:
            if (delay is None or getattr(exc, "winerror", None) not in (5, 32, 33)
                    or os.path.lexists(target)):
                raise
            time.sleep(delay)


def recover_publication(directory: Path) -> None:
    """A pending manifest still in the job means no commit took place."""
    job = directory / ".publish-v1"
    if not os.path.lexists(job):
        return
    _check_copy_path(job)
    plan = job / "plan.json"
    _check_copy_path(plan)
    records = json.loads(plan.read_text("utf-8"))
    if not isinstance(records, list) or not 1 <= len(records) <= 2:
        sys.exit("发布恢复记录无效")
    marker = job / "manifest.json"
    _check_copy_path(marker)
    name, previous, published = json.loads(marker.read_text("utf-8"))
    if name not in ("00_translation.json", "meta.json", "manifest.json"):
        sys.exit("发布清单名称无效")
    manifest = directory / name
    actual = None
    if os.path.lexists(manifest):
        _check_copy_path(manifest)
        actual = sha256_path(manifest)
    commit = job / "commit"
    pending = os.path.lexists(commit)
    for entry in job.iterdir():
        _check_copy_path(entry)
        if len(records) == 1 and entry.name in ("old1", "new1"):
            sys.exit("发布恢复记录无效")
        if not entry.is_file() or not re.fullmatch(r"(?:plan\.json|manifest\.json|commit|(?:old|new)[01])", entry.name):
            sys.exit("发布恢复记录无效")
    if actual != (previous if pending else published) or (pending and sha256_path(commit) != published):
        sys.exit("发布清单已变化，请保留恢复目录")
    restore, seen = [], set()
    for i, record in enumerate(records):
        if not isinstance(record, list) or len(record) != 3:
            sys.exit("发布恢复记录无效")
        name, before, after = record
        if any(not isinstance(h, str) or not re.fullmatch("[a-f0-9]{64}", h)
               for h in ([after] if before is None else [before, after])):
            sys.exit("发布恢复记录无效")
        if (not isinstance(name, str) or re.search(r"[\\/:\x00]", name) or name.lower() in seen
                or not (name.endswith(".md") or name == "index.html")):
            sys.exit("发布恢复路径无效")
        seen.add(name.lower())
        target = directory / name
        current = None
        if os.path.lexists(target):
            _check_copy_path(target)
            current = sha256_path(target)
        if pending and current == before:
            continue
        if current != after or current is None:
            sys.exit(f"发布恢复冲突，请保留现场：{target}")
        if pending:
            old = job / f"old{i}" if before is not None else None
            if old is not None and (not old.is_file() or sha256_path(old) != before):
                sys.exit("发布恢复副本损坏")
            restore.append((old, target))
    for old, target in restore:
        if old is None:
            target.unlink()
        else:
            os.replace(old, target)
    # Detach before deleting. A second exit during cleanup cannot reverse a commit.
    with tempfile.TemporaryDirectory(dir=directory, prefix=".publishing-") as temp:
        _rename_publication(job, Path(temp) / "finished")


def publish_files(files: dict[Path, bytes]) -> None:
    """Prepare all siblings before exposing the journal. Publish the manifest last."""
    directory = next(iter(files)).parent
    directory.mkdir(parents=True, exist_ok=True)
    recover_publication(directory)
    targets = list(files)
    if len(targets) > 3 or any(p.parent != directory or p.is_symlink() for p in targets):
        raise ValueError("发布路径无效")
    with tempfile.TemporaryDirectory(dir=directory, prefix=".publishing-") as temp:
        staged = Path(temp)
        (staged / "commit").write_bytes(files[targets[-1]])
        if len(targets) == 1:
            os.replace(staged / "commit", targets[0])
            return
        manifest = targets[-1]
        if manifest.name not in ("00_translation.json", "meta.json", "manifest.json"):
            raise ValueError("发布清单名称无效")
        (staged / "manifest.json").write_bytes(json_bytes([
            manifest.name, sha256_path(manifest) if manifest.exists() else None,
            sha256_bytes(files[manifest]),
        ]))
        records = []
        for i, target in enumerate(targets[:-1]):
            if not (target.name.endswith(".md") or target.name == "index.html"):
                raise ValueError("发布路径无效")
            before = None
            if target.exists():
                old = staged / f"old{i}"
                shutil.copyfile(target, old)
                before = sha256_path(old)
            (staged / f"new{i}").write_bytes(files[target])
            records.append([target.name, before, sha256_bytes(files[target])])
        (staged / "plan.json").write_bytes(json_bytes(records))
        job = directory / ".publish-v1"
        _rename_publication(staged, job)
        try:
            for i, target in enumerate(targets[:-1]):
                os.replace(job / f"new{i}", target)
            os.replace(job / "commit", targets[-1])
        except OSError:
            recover_publication(directory)
            raise
        try:
            _rename_publication(job, staged)
        except OSError:
            pass  # Already committed. A later access can retry cleanup.


def write_json(path: Path, data: dict) -> None:
    publish_files({path: json_bytes(data)})


def emit_json(data: dict) -> None:
    print(json.dumps(data, ensure_ascii=False))


def cmd_translate(args):
    action = args.action
    book = Path(args.book).expanduser().resolve()
    meta = load_meta(book)

    if action == "list":
        manifest = load_translation_manifest(book)
        items = []
        for key, record in (manifest.get("chapters") or {}).items():
            if not isinstance(record, dict):
                continue
            no = record.get("no")
            if no is None:
                try:
                    no = int(key)
                except (TypeError, ValueError):
                    continue
            file_name = str(record.get("file") or "")
            source = book / "chapters" / Path(file_name).name if file_name else None
            stale = True
            if source is not None and source.exists():
                try:
                    stale = record.get("sourceHash") != sha256_path(source)
                except OSError:
                    stale = True
            current = next((c for c in meta["toc"] if c["no"] == no), None)
            items.append({
                "chapter": no,
                "title": (current or {}).get("title", record.get("title", "")),
                "titleZh": record.get("titleZh", ""),
                "status": record.get("status", "draft"),
                "blocks": record.get("blocks", 0),
                "stale": stale,
                "file": file_name,
            })
        items.sort(key=lambda item: item["chapter"])
        emit_json({"targetLang": "zh", "chapters": items})
        return

    key = str(getattr(args, "chapter", "") or "")
    if not key:
        sys.exit(f"translate {action} 需要 chapter 参数")
    chapter = find_chapter(meta, key)
    no = chapter["no"]
    source_name = Path(str(chapter["file"])).name
    source_file = book / "chapters" / source_name
    if not source_file.exists():
        sys.exit(f"章节文件不存在：{source_file}")
    source_bytes = source_file.read_bytes()
    try:
        source_text = source_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        sys.exit(f"章节文件不是有效的 UTF-8：{source_file}（{exc}）")
    source_blocks = parse_markdown_parts(source_text)[1]
    source_hash = sha256_bytes(source_bytes)
    target_file = translation_dir(book) / source_name
    manifest_file = translation_manifest_path(book)
    glossary_file = translation_dir(book) / "_glossary.md"

    if action == "init":
        manifest = load_translation_manifest(book)
        chapters = manifest.setdefault("chapters", {})
        existing = chapters.get(str(no))
        if not isinstance(existing, dict):
            existing = None
        existing_summary = None
        if existing is not None:
            existing_summary = {
                "status": existing.get("status", "draft"),
                "titleZh": existing.get("titleZh", ""),
                "blocks": existing.get("blocks", 0),
                "translatedAt": existing.get("translatedAt", ""),
            }
        if existing is None:
            record = {
                "no": no,
                "file": source_name,
                "title": chapter["title"],
                "titleZh": "",
                "sourceHash": source_hash,
                "translationHash": "",
                "blocks": len(source_blocks),
                "status": "draft",
                "createdAt": iso_now(),
                "translatedAt": "",
            }
        elif existing.get("status") == "ready":
            # ready 记录不降级，也不改写它的哈希/块数，否则会丢失“过时”判断。
            record = existing
        else:
            record = {
                "no": no,
                "file": source_name,
                "title": chapter["title"],
                "titleZh": existing.get("titleZh", ""),
                "sourceHash": source_hash,
                "translationHash": existing.get("translationHash", ""),
                "blocks": len(source_blocks),
                "status": "draft",
                "createdAt": existing.get("createdAt") or iso_now(),
                "translatedAt": existing.get("translatedAt", ""),
            }
        chapters[str(no)] = record
        manifest["targetLang"] = "zh"
        if record.get("status") != "ready":
            write_json(manifest_file, manifest)
        glossary_text = ""
        if glossary_file.exists():
            try:
                glossary_text = glossary_file.read_text(encoding="utf-8")
            except Exception:
                glossary_text = ""
        emit_json({
            "ok": True,
            "book": book.name,
            "chapter": no,
            "title": chapter["title"],
            "sourceFile": str(source_file),
            "sourceBlocks": len(source_blocks),
            "sourceChars": len(source_text),
            "sourceHash": source_hash,
            "targetLang": "zh",
            "targetVersion": sha256_path(target_file) if target_file.is_file() else "missing",
            "targetFile": str(target_file),
            "manifest": str(manifest_file),
            "glossary": str(glossary_file),
            "glossaryText": glossary_text,
            "existing": existing_summary,
        })
        return

    if action == "publish":
        file_arg = str(getattr(args, "file", "") or "")
        if not file_arg:
            sys.exit("translate publish 需要 --file 参数（译文 Markdown 绝对路径）")
        input_file = Path(file_arg).expanduser()
        if not input_file.is_file():
            sys.exit(f"译文文件不存在：{input_file}")
        translation_bytes = input_file.read_bytes()
        try:
            translation_text = translation_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            sys.exit(f"译文文件不是有效的 UTF-8：{input_file}（{exc}）")
        title_zh, translation_blocks = parse_markdown_parts(translation_text)
        if not title_zh:
            sys.exit("译文缺少标题：第一行必须是 `# 中文标题`")
        if len(translation_blocks) != len(source_blocks):
            sys.exit(
                f"段落未对齐：译文 {len(translation_blocks)} 段，原文 {len(source_blocks)} 段；"
                "译文段落必须与原文一一对应（不合并、不拆分）"
            )
        if any(not block.strip() for block in translation_blocks):
            sys.exit("译文存在空段落")
        glossary_bytes = None
        glossary_arg = str(getattr(args, "glossary_file", "") or "")
        if glossary_arg:
            glossary_source = Path(glossary_arg).expanduser()
            if not glossary_source.is_file():
                sys.exit(f"术语表文件不存在：{glossary_source}")
            glossary_bytes = glossary_source.read_bytes()
            try:
                glossary_bytes.decode("utf-8")
            except UnicodeDecodeError as exc:
                sys.exit(f"术语表文件不是有效的 UTF-8：{glossary_source}（{exc}）")
        manifest = load_translation_manifest(book)
        chapters = manifest.setdefault("chapters", {})
        existing = chapters.get(str(no))
        if not isinstance(existing, dict):
            existing = None
        created_at = (existing or {}).get("createdAt") or iso_now()
        translation_hash = sha256_bytes(translation_bytes)
        record = {
            "no": no,
            "file": source_name,
            "title": chapter["title"],
            "titleZh": title_zh,
            "sourceHash": source_hash,
            "translationHash": translation_hash,
            "blocks": len(source_blocks),
            "status": "ready",
            "createdAt": created_at,
            "translatedAt": iso_now(),
        }
        # 所有校验都在上面完成；校验失败时不会动已有 ready 译文或记录。
        expected = getattr(args, "expect_source_hash", None)
        if expected and (source_hash != expected or sha256_path(source_file) != expected):
            sys.exit("翻译期间原文已变化，请刷新后重试")
        version = getattr(args, "expect_target_version", None)
        if version and version != (sha256_path(target_file) if target_file.is_file() else "missing"):
            sys.exit("翻译期间译文已变化，请刷新后重试")
        chapters[str(no)] = record
        manifest["targetLang"] = "zh"
        files = {target_file: translation_bytes}
        if glossary_bytes is not None:
            files[glossary_file] = glossary_bytes
        files[manifest_file] = json_bytes(manifest)
        publish_files(files)
        emit_json({
            "ok": True,
            "chapter": no,
            "title": chapter["title"],
            "titleZh": title_zh,
            "blocks": len(source_blocks),
            "targetFile": str(target_file),
            "sourceHash": source_hash,
            "translationHash": translation_hash,
            "manifest": str(manifest_file),
        })
        return

    sys.exit(f"未知 translate 操作：{action}")


def illustration_meta(book: Path, edition: str) -> tuple:
    if not EDITION_NAME.match(edition):
        sys.exit(f"非法版本号：{edition}（应形如 05-v1）")
    root = (book / "illustrated").resolve()
    edition_dir = (root / edition).resolve()
    try:
        edition_dir.relative_to(root)
    except ValueError:
        sys.exit(f"非法版本号：{edition}")
    recover_publication(edition_dir)
    meta_path = edition_dir / "meta.json"
    if not meta_path.is_file():
        sys.exit(f"插图本版本不存在：{edition}")
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception as exc:
        sys.exit(f"插图本 meta 已损坏：{meta_path}（{exc}）")
    if not isinstance(data, dict):
        sys.exit(f"插图本 meta 格式错误：{meta_path}")
    return edition_dir, meta_path, data


def validate_illustration_html(html: str) -> None:
    lower = html.lower()
    if "<html" not in lower:
        sys.exit("HTML 缺少 <html> 根标签")
    for token in ("<script", "javascript:", "<iframe", "<object", "<embed"):
        if token in lower:
            sys.exit(f"HTML 禁止包含 {token}")
    if re.search(r"@import\b", html, re.I):
        sys.exit("HTML 禁止使用 CSS @import")
    for match in re.finditer(
        r"\b(?:src|href)\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s>]+))",
        html,
        re.I | re.S,
    ):
        value = next((group for group in match.groups() if group is not None), "").strip()
        if value.lower().startswith(("http://", "https://", "//")):
            sys.exit(f"HTML 禁止外链资源：{value}")
    if re.search(r"url\(\s*['\"]?\s*(?:https?:)?//", html, re.I):
        sys.exit("HTML 禁止使用外链 url() 资源")


def cmd_illustrate(args):
    action = args.action
    book = Path(args.book).expanduser().resolve()
    meta = load_meta(book)
    template_dir = Path(__file__).resolve().parent / "illustrate" / "templates"

    if action == "list":
        editions = []
        root = book / "illustrated"
        if root.is_dir():
            for entry in root.iterdir():
                if not entry.is_dir():
                    continue
                if EDITION_NAME.fullmatch(entry.name) and not entry.is_symlink():
                    recover_publication(entry)
                meta_file = entry / "meta.json"
                if not meta_file.is_file():
                    continue
                try:
                    data = json.loads(meta_file.read_text(encoding="utf-8"))
                except Exception:
                    continue
                if isinstance(data, dict):
                    editions.append(data)

        def sort_key(item: dict):
            try:
                chapter_no = int(item.get("chapterNo", 0))
            except (TypeError, ValueError):
                chapter_no = 0
            match = re.search(r"-v(\d+)$", str(item.get("edition", "")))
            version = int(match.group(1)) if match else 0
            return chapter_no, version

        editions.sort(key=sort_key)
        emit_json({"editions": editions})
        return

    if action == "init":
        key = str(getattr(args, "chapter", "") or "")
        if not key:
            sys.exit("illustrate init 需要 chapter 参数")
        chapter = find_chapter(meta, key)
        no = chapter["no"]
        chapter_file = book / "chapters" / Path(str(chapter["file"])).name
        if not chapter_file.is_file():
            sys.exit(f"章节文件不存在：{chapter_file}")
        chapter_bytes = chapter_file.read_bytes()
        try:
            chapter_text = chapter_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            sys.exit(f"章节文件不是有效的 UTF-8：{chapter_file}（{exc}）")
        chapter_hash = sha256_bytes(chapter_bytes)
        mode = args.mode or "story"
        if mode not in ("story", "explainer"):
            sys.exit("mode 只接受 story 或 explainer")
        style = args.style or "deco-silhouette"
        title = args.title if args.title not in (None, "") else chapter["title"]

        manifest = load_translation_manifest(book, strict=False)
        record = (manifest.get("chapters") or {}).get(str(no))
        if not isinstance(record, dict):
            record = None
        source_file = chapter_file
        used_translation = False
        if record is not None and record.get("status") == "ready":
            translated_name = Path(str(record.get("file") or chapter["file"])).name
            candidate = translation_dir(book) / translated_name
            if candidate.is_file():
                source_file = candidate
                used_translation = True
        if used_translation:
            text_source = "translation"
            text_lang = "zh"
            source_rel = f"translations/zh/{source_file.name}"
        else:
            if detect_language(chapter_text) != "zh":
                sys.exit(
                    f"第 {no} 章没有就绪的中文译文，且原文不是中文；"
                    "请先用 translate init/publish（或 readkit_translate）翻译并发布"
                )
            text_source = "original"
            text_lang = "zh"
            source_rel = f"chapters/{chapter_file.name}"
        source_hash = sha256_path(source_file)

        root = book / "illustrated"
        versions = []
        if root.is_dir():
            pattern = re.compile(rf"^{no:02d}-v(\d+)$")
            for entry in root.iterdir():
                if entry.is_dir():
                    match = pattern.match(entry.name)
                    if match:
                        versions.append(int(match.group(1)))
        version = max(versions, default=0) + 1
        edition = f"{no:02d}-v{version}"
        edition_dir = root / edition
        edition_dir.mkdir(parents=True, exist_ok=True)
        stamp = iso_now()
        data = {
            "edition": edition,
            "chapterNo": no,
            "chapterTitle": chapter["title"],
            "title": title,
            "mode": mode,
            "style": style,
            "textLang": text_lang,
            "textSource": text_source,
            "sourceFile": source_rel,
            "sourceHash": source_hash,
            "chapterHash": chapter_hash,
            "status": "draft",
            "figures": 0,
            "htmlBytes": 0,
            "createdAt": stamp,
            "updatedAt": stamp,
        }
        write_json(edition_dir / "meta.json", data)
        emit_json({
            "ok": True,
            "book": book.name,
            "chapter": no,
            "chapterTitle": chapter["title"],
            "edition": edition,
            "editionDir": str(edition_dir),
            "title": title,
            "mode": mode,
            "style": style,
            "textLang": text_lang,
            "textSource": text_source,
            "sourceFile": str(source_file),
            "sourceHash": source_hash,
            "chapterHash": chapter_hash,
            "status": "draft",
            "templateDir": str(template_dir),
        })
        return

    if action == "publish":
        edition = str(getattr(args, "edition", "") or "")
        if not edition:
            sys.exit("illustrate publish 需要 edition 参数")
        file_arg = str(getattr(args, "file", "") or "")
        if not file_arg:
            sys.exit("illustrate publish 需要 --file 参数（HTML 绝对路径）")
        edition_dir, meta_file, data = illustration_meta(book, edition)
        html_source = Path(file_arg).expanduser()
        if not html_source.is_file():
            sys.exit(f"HTML 文件不存在：{html_source}")
        html_bytes = html_source.read_bytes()
        if len(html_bytes) == 0:
            sys.exit("HTML 文件为空")
        if len(html_bytes) > 8 * 1024 * 1024:
            sys.exit("HTML 文件超过 8 MiB 上限")
        try:
            html_text = html_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            sys.exit(f"HTML 文件不是有效的 UTF-8：{html_source}（{exc}）")
        if html_text.startswith("\ufeff"):
            html_text = html_text[1:]
        validate_illustration_html(html_text)

        figures_arg = getattr(args, "figures", None)
        if figures_arg is not None:
            if figures_arg < 0:
                sys.exit("--figures 必须是非负整数")
            figures = figures_arg
        else:
            figures = len(re.findall(r"<figure", html_text, re.I))

        chapter_no = data.get("chapterNo")
        chapter = next((c for c in meta["toc"] if c["no"] == chapter_no), None)
        if chapter is None:
            sys.exit(f"版本关联的原章节不存在：{chapter_no}")
        chapter_path = book / "chapters" / Path(str(chapter["file"])).name
        if not chapter_path.is_file():
            sys.exit(f"原章节文件不存在：{chapter_path}")
        chapter_hash = sha256_path(chapter_path)

        source_rel = str(data.get("sourceFile") or "").replace("\\", "/")
        if not source_rel:
            sys.exit("版本 meta 缺少 sourceFile")
        source_path = (book / source_rel).resolve()
        try:
            source_path.relative_to(book)
        except ValueError:
            sys.exit(f"版本 sourceFile 越界：{source_rel}")
        if not source_path.is_file():
            sys.exit(f"版本源文本不存在：{source_rel}")
        source_hash = sha256_path(source_path)

        title_arg = getattr(args, "title", None)
        title = title_arg if title_arg not in (None, "") else data.get("title", "")
        updated = dict(data)
        updated.update({
            "status": "ready",
            "figures": figures,
            "htmlBytes": len(html_bytes),
            "updatedAt": iso_now(),
            "title": title,
            "chapterHash": chapter_hash,
            "sourceHash": source_hash,
        })
        # 校验全部通过后才落盘，失败不会把已有 ready 版本改坏。
        if ((data.get("chapterHash") and chapter_hash != data["chapterHash"])
                or (data.get("sourceHash") and source_hash != data["sourceHash"])):
            sys.exit("插图生成期间原文或译文已变化，请重新生成")
        publish_files({edition_dir / "index.html": html_bytes, meta_file: json_bytes(updated)})
        emit_json({
            "ok": True,
            "book": book.name,
            "edition": edition,
            "status": "ready",
            "figures": figures,
            "htmlBytes": len(html_bytes),
            "title": title,
            "meta": str(meta_file),
        })
        return

    sys.exit(f"未知 illustrate 操作：{action}")


def _check_copy_path(path: Path) -> None:
    # Path.is_junction only exists on Python 3.12+. Reject directory junctions
    # before resolving the source, including on Python 3.10 and 3.11.
    import stat
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or (os.name == "nt" and
            info.st_reparse_tag == stat.IO_REPARSE_TAG_MOUNT_POINT):
        sys.exit(f"请先移出链接目录或文件：{path}")


def library_snapshot(root: Path) -> dict:
    """Inventory regular files and empty directories without following links."""
    # Windows TEMP may use an 8.3 alias. Walk from the canonical parent so
    # ordinary descendants don't look like links when resolve expands it.
    _check_copy_path(root)
    root = root.resolve(strict=True)
    entries = {}
    for directory, dirs, files in os.walk(root, onerror=lambda error: sys.exit(str(error))):
        for name in dirs + files:
            item = Path(directory) / name
            if item.is_symlink() or item.resolve() != item.absolute():
                sys.exit(f"请先移出链接目录或文件：{item}")
            if not item.is_dir() and not item.is_file():
                sys.exit(f"不支持的书库文件：{item}")
            entries[item.relative_to(root).as_posix()] = None if item.is_dir() else sha256_path(item)
    return entries


def cmd_copy_library(args):
    """Offline directory backup/restore. Never merge into an existing library."""
    restore = args.cmd == "restore"
    src = Path(args.source).expanduser()
    _check_copy_path(src)
    src = src.resolve(strict=True)
    dest = Path(args.destination).expanduser().absolute()
    if os.path.lexists(dest) or dest.resolve().is_relative_to(src):
        sys.exit("目标必须是源目录之外的新目录，请勿覆盖现有书库或备份")
    source = src / "library" if restore else src
    if not source.is_dir() or source.is_symlink():
        sys.exit("书库目录不存在或为链接")
    if restore:
        manifest_path = src / "manifest.json"
        _check_copy_path(manifest_path)
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except ValueError:
            sys.exit("备份清单损坏")
        if (not isinstance(manifest, dict) or manifest.get("format") != "readkit-backup-v1"
                or not isinstance(manifest.get("entries"), dict)):
            sys.exit("不支持的备份格式")
        expected = manifest["entries"]
        if library_snapshot(source) != expected:
            sys.exit("备份校验失败")
    else:
        if not (source / ".readkit").is_dir() and not any(source.glob("*/00_meta.json")):
            sys.exit("未找到 ReadKit 书库数据")
        expected = library_snapshot(source)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        pending = Path(tmp) / "pending"
        copied = pending if restore else pending / "library"
        shutil.copytree(source, copied, symlinks=True)
        if library_snapshot(copied) != expected or library_snapshot(source) != expected:
            sys.exit("复制期间数据发生变化，请关闭书库后重试")
        if not restore:
            (pending / "manifest.json").write_text(json.dumps({
                "format": "readkit-backup-v1", "entries": expected
            }, ensure_ascii=False, indent=2), encoding="utf-8")
        if os.path.lexists(dest):
            sys.exit("目标已存在")
        pending.rename(dest)
    print(f"{args.cmd} OK: {dest}")


def edition_command(args):
    """Serialize with Node across processes. Only remove a positively dead owner."""
    book = Path(args.book).expanduser().resolve()
    lock = book / ".edition-write-v1"
    token = str(os.getpid()) + "-" + os.urandom(12).hex()
    if os.path.lexists(lock):
        _check_copy_path(lock)
        names = list(lock.iterdir())
        if names:
            owner = names[0]
            if len(names) != 1 or not re.fullmatch(r"[1-9][0-9]{0,9}-[a-f0-9]{24}", owner.name):
                sys.exit("书库写锁无效，请保留现场")
            pid = int(owner.name.split("-")[0])
            if pid > 2147483647:
                sys.exit("书库写锁无效，请保留现场")
            if os.name == "nt":
                import ctypes
                kernel = ctypes.WinDLL("kernel32", use_last_error=True)
                kernel.OpenProcess.restype = ctypes.c_void_p
                handle = kernel.OpenProcess(0x100000, False, pid)
                dead = not handle and ctypes.get_last_error() == 87
                if handle:
                    kernel.CloseHandle(ctypes.c_void_p(handle))
            else:
                dead = False
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    dead = True
            if not dead:
                sys.exit("其他进程正在写入此书，请稍后重试")
            owner.unlink()
        lock.rmdir()
    tmp = Path(tempfile.mkdtemp(dir=book, prefix=".publishing-"))
    try:
        (tmp / token).touch(exist_ok=False)
        os.rename(tmp, lock)
        try:
            args.func(args)
        finally:
            # Detach the occupied lock before cleaning up its private contents.
            os.rename(lock, tmp)
    finally:
        if tmp.is_dir():
            (tmp / token).unlink(missing_ok=True)
            tmp.rmdir()


def main():
    p = argparse.ArgumentParser(prog="readkit", description="多格式书籍提取 / 切章 / 检索")
    sub = p.add_subparsers(dest="cmd", required=True)

    for command, help_text in [("backup", "离线备份书库"), ("restore", "校验并恢复书库到新目录")]:
        copy = sub.add_parser(command, help=help_text)
        copy.add_argument("source")
        copy.add_argument("destination")
        copy.set_defaults(func=cmd_copy_library)

    a = sub.add_parser("ingest", help="提取并切章")
    a.add_argument("file")
    a.add_argument("--out", default="library")
    a.add_argument("--progressive", action="store_true", help=argparse.SUPPRESS)
    a.add_argument("--report-id", action="store_true", help="输出已发布书籍的 JSON 标识")
    a.add_argument("--min-chars", type=int, default=800)
    a.add_argument("--max-chars", type=int, default=60_000)
    a.set_defaults(func=cmd_ingest)

    for name, fn, hlp in [
        ("toc", cmd_toc, "列出章节"),
        ("stat", cmd_stat, "统计信息"),
        ("init", cmd_init, "生成 INDEX / 题库 / 日志模板"),
        ("progress", cmd_progress, "看读到哪了"),
        ("next", cmd_next, "下一章该读哪"),
    ]:
        s = sub.add_parser(name, help=hlp)
        s.add_argument("book")
        s.set_defaults(func=fn)

    s = sub.add_parser("search", help="全书正则检索")
    s.add_argument("book")
    s.add_argument("pattern")
    s.add_argument("-C", type=int, default=1, help="上下文行数")
    s.add_argument("--max", type=int, default=30, help="最多显示多少处")
    s.set_defaults(func=cmd_search)

    s = sub.add_parser("show", help="打印一章")
    s.add_argument("book")
    s.add_argument("which", help="章节号或标题片段")
    s.add_argument("--head", type=int, default=0, help="只打印前 N 字")
    s.add_argument("--lang", default="", help="打印已发布译文，例如 --lang zh")
    s.set_defaults(func=cmd_show)

    s = sub.add_parser("feynman", help="生成费曼讲稿（默认下一章未读的）")
    s.add_argument("book")
    s.add_argument("which", nargs="?", default="", help="章节号或标题片段，可省略")
    s.set_defaults(func=cmd_feynman)

    s = sub.add_parser("render", help="扫描版 PDF -> 页面 PNG（交给多模态模型直接读）")
    s.add_argument("file")
    s.add_argument("--pages", default="", help="如 1-14 或 2,5,9，默认全部")
    s.add_argument("--long-side", type=int, default=2400, help="长边像素数，默认 2400")
    s.add_argument("--out", default="", help="输出目录")
    s.add_argument("--preview", action="store_true", help=argparse.SUPPRESS)
    s.set_defaults(func=cmd_render)

    s = sub.add_parser("translate", help="译文：init / publish / list")
    ts = s.add_subparsers(dest="action", required=True)

    t = ts.add_parser("init", help="登记待译章节并返回原文段落与当前术语表")
    t.add_argument("book")
    t.add_argument("chapter", help="章节号或标题片段")
    t.set_defaults(func=cmd_translate)

    t = ts.add_parser("publish", help="校验段落对齐并发布译文")
    t.add_argument("book")
    t.add_argument("chapter", help="章节号或标题片段")
    t.add_argument("--file", required=True, help="译文 Markdown 绝对路径")
    t.add_argument("--expect-source-hash", help="仅当原文版本匹配时发布")
    t.add_argument("--expect-target-version", help="仅当目标译文版本匹配时发布")
    t.add_argument("--glossary-file", default="", help="可选：术语表 Markdown 绝对路径")
    t.set_defaults(func=cmd_translate)

    t = ts.add_parser("list", help="列出译文状态与是否过时")
    t.add_argument("book")
    t.set_defaults(func=cmd_translate)

    s = sub.add_parser("illustrate", help="插图本：init / publish / list")
    isub = s.add_subparsers(dest="action", required=True)

    t = isub.add_parser("init", help="创建新的插图本草稿版本")
    t.add_argument("book")
    t.add_argument("chapter", help="章节号或标题片段")
    t.add_argument("--title", default=None, help="插图本标题")
    t.add_argument("--mode", default="story", help="story 或 explainer")
    t.add_argument("--style", default="deco-silhouette", help="样式名")
    t.set_defaults(func=cmd_illustrate)

    t = isub.add_parser("publish", help="校验 HTML 并发布为就绪版本")
    t.add_argument("book")
    t.add_argument("edition", help="版本号，例如 05-v1")
    t.add_argument("--file", required=True, help="单文件 HTML 绝对路径")
    t.add_argument("--figures", type=int, default=None, help="插图数量（默认统计 <figure>）")
    t.add_argument("--title", default=None, help="可选：更新标题")
    t.set_defaults(func=cmd_illustrate)

    t = isub.add_parser("list", help="列出插图本版本")
    t.add_argument("book")
    t.set_defaults(func=cmd_illustrate)

    args = p.parse_args()
    if args.func in (cmd_translate, cmd_illustrate) or (args.func == cmd_show and args.lang):
        edition_command(args)
    else:
        args.func(args)


if __name__ == "__main__":
    main()
