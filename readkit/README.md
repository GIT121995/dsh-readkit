# readkit engine (bundled with dsh-readkit)

**English** | [简体中文](README.zh.md)

Turn books in any format into a **searchable, chapter-by-chapter readable, progress-tracking** local library.

It's not "the AI reads the book and explains it to you"; it's "the AI spreads the book open, and stays with you on whatever page you turn to."

This directory is the built-in engine of [dsh-readkit](../README.md), and can also be used standalone as a command-line tool.

---

## Installation

```powershell
pip install pymupdf python-docx beautifulsoup4
```

## Three-step quick start

```powershell
cd <仓库目录>\readkit

# 1. Ingest (format detected automatically)
python readkit.py ingest "C:\path\to\书.epub"

# 2. Generate study files (book map / question bank / log)
python readkit.py init "library/书名"

# 3. See which chapter to read
python readkit.py next "library/书名"
```

Then open `STUDY.md` and follow that loop.

---

## Supported formats

| Format | Extractor | Notes |
|---|---|---|
| `.epub` | parse the spine directly | most accurate chapter boundaries; preferred |
| `.pdf` | PyMuPDF | text-layer extraction; automatic OCR for scanned PDFs (RapidOCR recommended; Windows built-in OCR, macOS Apple Vision and Tesseract as fallbacks); bookmark chapters with source pages; left-then-right two-column order; strips headers/footers |
| `.docx` | python-docx + XML fallback | extracts tables and text boxes too |
| `.txt` `.md` | automatic encoding detection | utf-8 / gb18030 / big5 |
| `.html` `.htm` | BeautifulSoup | |
| `.mobi` `.azw3` `.fb2` | MuPDF | worse than epub; convert to epub first |

## Commands

| Command | What it does |
|---|---|
| `ingest <文件> [--out library] [--min-chars 800]` | extract + split chapters + output statistics |
| `toc <书>` | list chapters, character counts and source pages (bookmark chapters in PDFs) |
| `stat <书>` | character count, chapter count, token estimate, warnings |
| `search <书> "正则" [-C 2] [--max 40]` | **full-book search with context** |
| `show <书> <章号\|标题片段> [--head N] [--lang zh]` | print one chapter (optionally truncated); `--lang zh` prints that chapter's ready translation, and errors if there is none |
| `init <书>` | generate INDEX.md / question_bank.md / reading_log.md / notes/ |
| `progress <书>` | ✅/⬜ see how far you have read |
| `next <书>` | which chapter is next |
| `feynman <书> [章]` | **generate a Feynman explanation** (defaults to the next unread chapter) |
| `render <pdf> [--pages 1-14]` | **PDF → page PNGs**, for a multimodal model to read directly (scanned PDFs are also OCR'd automatically at ingest) |
| `translate init <书> <章>` | create a translation draft record; returns source file, block count, hashes, and glossary (JSON) |
| `translate publish <书> <章> --file <译文.md> [--glossary-file <术语表.md>]` | validate paragraph alignment and publish the translation; can update the glossary at the same time (JSON) |
| `translate list <书>` | list translation status, block counts, and `stale` (JSON) |
| `illustrate init <书> <章> [--title ...] [--mode story\|explainer] [--style deco-silhouette]` | create a new illustrated edition version (`05-v1`, `05-v2`…) and draft meta (JSON) |
| `illustrate publish <书> <版本> --file <页面.html> [--figures N] [--title ...]` | validate the single-file HTML and publish the illustrated edition (JSON) |
| `illustrate list <书>` | list all illustrated edition versions (JSON) |

`search` is the most-used command — **looking things up in the book with a question in hand is far more accurate than having the AI read the whole thing**, because it returns the original text.

`translate` / `illustrate` subcommands print a JSON object to stdout; on failure they exit non-zero and explain on stderr. `show` still prints plain text.

## Output structure

```
library/<书名>/
  00_meta.json        # source, character count, chapter table (bookmark chapters carry pages), warnings
  chapters/
    01_前言.md
    02_第一章_记忆术的基础.md
    ...
  translations/       # translations (derived files; originals never modified)
    zh/
      00_translation.json   # translation manifest
      _glossary.md          # optional glossary
      05_<章节名>.md         # translation with the same name as the source chapter
  illustrated/        # illustrated editions (derived files)
    05-v1/
      index.html            # single-file self-contained HTML
      meta.json             # edition metadata
  INDEX.md            # book map (grows as you read)
  notes/
    02_第一章_记忆术的基础.md
  question_bank.md    # self-test question bank
  reading_log.md      # reading log
```

`notes/` containing `NN_*.md` means the chapter has been read; `progress` tracks progress from that.

## Translations (translate)

The target language is fixed to Simplified Chinese (`zh`), with one translation file per chapter at `translations/zh/<章节文件名>`; the original `chapters/` is never modified.

### Paragraph splitting and alignment

- After reading the text, strip the BOM, normalize line endings to `\n`, and trim leading/trailing whitespace.
- If the first non-empty line starts with `#` followed by at least one whitespace character, treat it as the title and remove it from the body; otherwise there is no title and the full text is kept.
- Split the body into blocks on one or more blank lines; trim each block and drop empty blocks; preserve original single newlines within a block; `blocks` are these blocks.
- The first line of the translation file must be `# 中文标题`; the number of blocks after the title must equal the number of blocks in the **current original** and all blocks must be non-empty, otherwise `publish` fails and existing ready translations and records remain unaffected.

### Translation file format

```markdown
# 中文标题

第一段译文。

第二段译文。
```

### Publishing, staleness, and reading

- `translate init` only reads the source chapter and writes a draft record to the manifest (it does not write a translation); an existing `ready` record is never downgraded.
- After `translate publish` succeeds, the staged file is copied to `translations/zh/<章节文件名>`, the manifest is updated to `ready`, and `titleZh`, `blocks`, `sourceHash`, `translationHash`, and `translatedAt` are recorded; when `--glossary-file` is passed, the file is copied to `translations/zh/_glossary.md`.
- `translate list` computes `stale` as `manifest.sourceHash != sha256 of the current chapter file`; after the source chapter changes, retranslate from the new source and publish again.
- `show <书> <章> --lang zh` reads the ready translation and applies `--head` truncation the same way; if there is no ready translation it exits non-zero with an explanation and never silently falls back to the original.

### manifest

`translations/zh/00_translation.json`:

```json
{
  "targetLang": "zh",
  "chapters": {
    "5": {
      "no": 5,
      "file": "05_章节文件名.md",
      "title": "原章标题",
      "titleZh": "中文章节名",
      "sourceHash": "<sha256 hex>",
      "translationHash": "<sha256 hex>",
      "blocks": 42,
      "status": "ready",
      "createdAt": "...",
      "translatedAt": "..."
    }
  }
}
```

### Example

```powershell
# 1. Read the source chapter and create the draft record; get sourceBlocks, sourceFile, glossaryText
python readkit.py translate init library/书名 5

# 2. Write C:\work\zh-05.md in the workspace (first line # 中文标题, paragraphs one-to-one)
# 3. Publish; to update the glossary, first write the full glossary to C:\work\glossary.md
python readkit.py translate publish library/书名 5 --file C:\work\zh-05.md --glossary-file C:\work\glossary.md

# 4. Check status and staleness; read the translation
python readkit.py translate list library/书名
python readkit.py show library/书名 5 --lang zh
```

For Agent-facing trigger conditions, quality requirements, retry-on-failure, and reporting, see [translate/SKILL.en.md](translate/SKILL.en.md).

## Illustrated editions (illustrate)

Turn a chapter into a **single-file self-contained HTML** (inline CSS and inline SVG, no scripts, no external links); each version is stored separately, and repeated generation never overwrites older versions. Modes:

- `story` (default): includes the chapter's complete Chinese body text + 3–5 original inline SVG scenes (fewer for short chapters).
- `explainer`: diagrams such as concept maps, timelines, and comparison cards, with a small number of accurate quotations.

### Source text selection

- If the chapter has a `ready` translation → use the translation (`textSource: "translation"`);
- otherwise, if the original chapter is judged Chinese by the proportion of Chinese characters → use the original (`textSource: "original"`);
- otherwise error, requiring it to be translated and published with the `readkit-translate` skill first.

Chinese detection: count CJK ideographs, Latin letters, and Japanese kana; `cjk >= 20 && cjk >= latin && kana < 10` means `zh`, otherwise `other`.

### Versions and meta

- `illustrate init` generates `<two-or-more-digit chapter number>-v<version>`, such as `05-v1` and `1187-v1`; init again on the same chapter creates `v2` and keeps older versions. Defaults: `mode=story`, `style=deco-silhouette`, and the title is the original chapter title.
- `init` returns `edition`, `editionDir`, `chapter`, `chapterTitle`, `title`, `mode`, `style`, `textLang`, `textSource`, `sourceFile`, `sourceHash`, `chapterHash`, and `templateDir` (pointing to `readkit/illustrate/templates`).
- The version directory contains `index.html` and `meta.json`; meta records `edition`, `chapterNo`, `chapterTitle`, `title`, `mode`, `style`, `textLang`, `textSource`, `sourceFile`, `sourceHash`, `chapterHash`, `status`, `figures`, `htmlBytes`, and timestamps.
- Staleness: if `meta.chapterHash` or `meta.sourceHash` differs from the current file hash (or `sourceFile` does not exist), it is `stale`.

### Publish validation

`illustrate publish` checks:

- Non-empty, total size ≤ 8 MiB, contains `<html` (case-insensitive);
- Forbids `<script`, `javascript:`, `<iframe`, `<object`, `<embed`;
- Forbids external resources: `src`/`href` pointing to `http://`, `https://`, or `//`; forbids CSS `@import`;
- On success, copies to `<版本目录>/index.html`, sets meta to `ready`, and writes `figures` (the argument takes precedence; otherwise count `<figure` occurrences), `htmlBytes`, `updatedAt`, and the current `chapterHash`/`sourceHash`.
- On failure, does not write `index.html` and does not set `ready`; existing ready versions remain unaffected.

### Template kit

`illustrate/templates/`:

- `page.html`: single-file skeleton (cover / chapters / illustration placeholders, narrow-column responsive layout, print styles).
- `example.html`: a complete example of the original short story *The Clockkeeper's Dusk*, with 4 inline SVG illustrations (cover + 3 scenes); it passes publish validation directly.
- `components.md`: reusable SVG ornaments, frames, character silhouettes, gears, and layout guidance.

### Example

```powershell
python readkit.py illustrate init library/书名 5 --mode story
# Use the returned edition and templateDir to write C:\work\book-05.html in the workspace
python readkit.py illustrate publish library/书名 05-v1 --file C:\work\book-05.html
python readkit.py illustrate list library/书名
```

For the Agent-facing workflow, visual consistency, and security boundaries, see [illustrate/SKILL.en.md](illustrate/SKILL.en.md).

## PDF chapters, source pages and column order

- **Text layer**: text PDFs are extracted from the PyMuPDF text layer; running headers and footers are cleaned automatically.
- **Bookmark chapters**: when a PDF has a usable bookmark outline, `ingest` splits chapters along the bookmark hierarchy — it picks the shallowest level with at least two valid entries, and if one chapter at that level covers at least 50% of the pages (for example a shallow Contents entry swallowing the whole book) it descends to the next usable level. Each chapter runs from its start page to the page before the next bookmark; bookmarks that start on the same page are merged into one chapter with their titles kept in order. Body text before the first bookmark becomes a preface chapter when it is long enough. Without usable bookmarks, ingestion detects headings by font size (lines clearly larger than the body size, ignoring running headers/footers and page numbers) and splits by those; with no recognizable headings it falls back to the original heading/length splitting rules.
- **Source pages**: bookmark chapters carry a `pages` field in `toc[]` in `00_meta.json` (1-based physical PDF pages, e.g. `"12-30"`); `readkit toc`, the panel's table of contents and the top of the reader all show the source pages.
- **Two-column order**: two-column pages are ordered left column, then right column, top to bottom within each column; single-column pages keep their original order.

## Scanned PDFs: automatic OCR

Scanned/image-only PDFs are OCR'd automatically during `ingest` when the text layer is missing. `READKIT_OCR_ENGINE` selects the engine (default `auto`):

- **Windows `auto`**: `rapidocr,windows,tesseract` — RapidOCR first (the recommended high-accuracy cross-platform engine, `pip install rapidocr onnxruntime`), then Windows built-in OCR (WinRT, called through Windows PowerShell 5.1 — a fast fallback with lower accuracy), then Tesseract.
- **macOS `auto`**: `vision,rapidocr,tesseract` — Apple Vision system OCR first (`pip install pyobjc-framework-Vision pyobjc-framework-Quartz`), then RapidOCR, then Tesseract.
- **Other systems `auto`**: `rapidocr,tesseract`.
- **Engine selection**: set `READKIT_OCR_ENGINE` to a single engine (`rapidocr|windows|vision|tesseract`) or a comma-separated priority chain such as `rapidocr,tesseract` or `vision,rapidocr`; unavailable or failed engines fall back down the chain, and unknown tokens are warned about on stderr and ignored. `off` (also `none` or `0`) disables OCR and keeps the old behaviour, where a scanned PDF that yields zero chapters is rejected.
- **Tesseract**: install it with your system package manager (for example `brew install tesseract tesseract-lang`); `READKIT_TESSERACT_LANG` overrides the language list (otherwise `chi_sim+eng`, then `chi_sim`, `eng`, or the first available language).
- **Speed**: RapidOCR OCRs page chunks in parallel on CPU, but a large scanned book (for example 63 pages) can still take several minutes; panel imports and `readkit ingest` allow up to 30 minutes (`IMPORT_TIMEOUT = 1_800_000` ms).
- **Result**: `00_meta.json` records `extract.ocr` (`engine`, `pages`, `text_pages`, `chars`, `dpi`); with no usable bookmarks the OCR text is split page by page with titles like `第 N 页` and source page ranges; a successful OCR import returns an `OCR_USED` notice.
- **Fallback**: if every engine in the chain is unavailable or fails, extraction keeps its original warnings (`extract.ocr_error` records the reasons), and `ingest` still fails on zero chapters. An engine that runs but recognizes no text records `extract.ocr_error` and stops the chain.

The render path to a multimodal model is still available for pages where layout matters:

```powershell
python readkit.py render "扫描版.pdf" --pages 1-14
```

Render each page to PNG, then **have a multimodal model read the images and transcribe them directly**, write it as markdown, and `ingest` it. When the panel imports an image-only PDF that yields zero chapters, it returns a `NO_TEXT` error and removes the empty book directory; render and transcribe it first, or check the OCR engine (RapidOCR, Apple Vision on macOS, or Tesseract).

## Tuning

- **Chapters too fragmented/too coarse**: `ingest --min-chars 400` merges more aggressively; `--max-chars 20000` makes each chapter smaller (easier to read one chapter at a time).
- **Bookshelf cleanup**: in the reading panel each book has a Remove book button (with confirmation) that deletes only the library copy, including derived files, and keeps the original file; a scanned PDF that still yields zero chapters (OCR unavailable, disabled, or no text recognized) is rejected with `NO_TEXT`.
- **Formulas/figures lost**: plain-text extraction cannot get images. For technical books, keep the original PDF and refer back to it for figures and formulas.

## Design principles

1. **Original text first**: `search` returns the original text, not a summary — summaries decay; originals do not.
2. **Chapters persisted to disk**: memory lives on disk, not in the context. Open a new session, read `INDEX.md`, and continue without rereading the whole book.
3. **One chapter at a time**: `--max-chars` keeps each chapter readable in one pass, avoiding long contexts that degrade quality in the second half.
