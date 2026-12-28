# dsh-readkit · Reading Tools

**English** | [简体中文](README.zh.md)

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-readkit.svg)](https://www.npmjs.com/package/dsh-readkit)
[![dsh](https://img.shields.io/badge/DSH-plugin-5BE7F0.svg)](https://github.com/deepseek-ai/deepseek-harness)

Turn books into **searchable chapters** and read them with the Feynman method — not letting the AI read the whole book and summarize it for you.

![dsh-readkit demo: open the reading library, switch the Appearance themes, look up a word, learn with mixed reading and an illustrated edition](https://cdn.jsdelivr.net/gh/GIT121995/dsh-readkit@v0.5.2/demo/media/readkit-demo.en.gif)

Beyond reading the original text, you can translate a foreign-language chapter into Simplified Chinese directly inside the same Reading library panel (original / parallel / Chinese-only), make an illustrated edition, or ask AI about the current chapter. The reader exposes six first-class modes — original, parallel, Chinese-only, mixed Chinese-English, mixed English-Chinese and word annotations — in a warm paper serif layout, with an Appearance control (paper default, white, night or green; five text sizes and five paragraph gaps) and one-click immersive full screen. You can still have the Agent translate or illustrate a chapter in the conversation with the runtime skills. The learning layer can also generate word glosses or mixed reading, and manage vocabulary with a wordbook, FSRS review and Anki/CSV export.

`dsh-readkit` is a DeepSeek Harness plugin: it provides four model tools (`readkit`, `readkit_pages`, `readkit_translate`, `readkit_illustrate`), two runtime skills (`readkit-translate` / `readkit-illustrate`), and a "Reading library" panel in the right sidebar. In-panel translation, illustrated editions and Ask AI all reuse DSH's default model service inside the same panel, without opening a new conversation. The learning layer (word lookup/pronunciation, wordbook, FSRS review, word glosses and mixed Chinese-English) reuses DSH's `llm` / `agentDefaultModel` / `textToSpeech` services, with no separate API key to fill in. The book library is stored on local disk; search and reading the original text do not go through the model and do not consume context; word lookup, questions, translation, illustrated editions and learning generation only call the model when you click.

## Installation

Requires DeepSeek Harness `0.3.0-rc.2` and `pnpm` for DSH plugin management.

These requirements apply to `0.7.0` and `0.7.1-rc.1`. Version 0.6.0 still requires Python for text imports.

**0.7.1 release candidate** saves progress about every 1.5 seconds during continuous scrolling and about 250 ms after scrolling stops. Switching between aligned original, parallel and Chinese views keeps your place. An empty study view preserves your last reading position. A crash can still lose movement since the last save. If two windows conflict, copy any unsaved drafts before refreshing the older window.

- **Without Python** you can import TXT, MD, Markdown and standard UTF-8 HTML, EPUB and DOCX in the panel or through the Agent, read existing books, inspect the table of contents and statistics, search for plain keywords, check progress, find the next chapter, create Feynman drafts and save retellings offline. Text imports try UTF-8, GB18030 and Big5 in order. If all fail, convert the file to UTF-8 to avoid silent data loss.
- **Agent search** also handles literal alternatives such as `river|valley` and escaped metacharacters such as `C\+\+` locally. Individual terms can use line anchors, as in `^river$|valley$`. A single outer group is supported, for example `^(river|valley)$` or `(?:river|valley)$`. Literal text may surround the group, as in `^Chapter (1|2) end$`. In that case line anchors must be outside the group. These patterns support printable ASCII and U+4E00–U+9FFF, at most 16 nonempty terms and 512 characters including escapes. A single bracketed set of up to 16 ASCII letters, digits or U+4E00–U+9FFF characters such as `^[AaB]` also works locally with optional line anchors and literal text on either side. Single ranges `[A-Z]`, `[a-z]` and `[0-9]` work the same way, for example `^Part [0-9]$`. Ascending digit subranges such as `[1-9]` also work. You can combine up to three of those ranges in one set with an optional trailing underscore, as in `[A-Za-z0-9_]`. The set can repeat a fixed or bounded number of times from 1 through 8, for example `^Part [0-9]{1,3}$`. Panel search still treats punctuation literally.
- **Compatibility** Node.js reads standard ZIP archives with EPUB spine entries and DOCX headings, paragraphs and simple tables, including vertical merges with consistent column spans. Local decoding covers HTML 4 entities, printable ASCII punctuation and common HTML 5 symbols such as `&Integral;`, `&check;` and `&OpenCurlyQuote;`. Common Word content controls are supported. If all EPUB body pages are short, nonempty text is kept in spine order. Text boxes, some tracked changes, nested tables, irregular merges and unsupported entities may require Python. Selected members have a combined 32 MiB inflated limit. Fallback checks the declared size of the entire archive. Corrupt, encrypted, ZIP64 and undecodable documents may fail directly.
- **Python 3.10+ remains required** for other formats, PDF rendering, OCR, other Agent regular expressions, and the standalone CLI including backup and restore. Install the dependencies for the formats you need.
- **Translations and illustrations** use Node.js for initialization, validation, publication and recovery. Generation uses the host model. `readkit_translate` and `readkit_illustrate` list drafts as well as published editions. Illustrations use a ready Chinese translation or a Chinese original.
- **PDF imports** share one active job and four waiting slots per plugin instance across the panel and Agent. The 30-minute timeout includes waiting. PyMuPDF reads the text layer first. Only documents classified as scans trigger optional OCR. Mixed documents can omit image-only pages. The panel opens the original pages after upload. Turn pages, jump or zoom even while queued. Switch to provisional text as each scanned page finishes. Search and chapters become available after the whole book is saved.
- **Resuming PDF imports** — Keep DSH running. You can close the panel and return to the shelf to check progress. Resume a failed or interrupted job to reuse finished pages with the same OCR engine. Uploaded PDFs, previews and checkpoints stay under `.readkit/imports/` in your library. Close a finished preview to free those files and keep the published chapters. Discarding a failed job removes its files and progress. Agent and CLI imports still wait for completion.

**Before installing** choose a library path outside the plugin directory. Back up existing libraries and test the restore before upgrading or reinstalling. Choose one installation command below. The default npm package is the published version so check the installed version.

```sh
# Install from npm
dsh plugin --profile web add dsh-readkit

# Or install from GitHub
dsh plugin --profile web add git+https://github.com/GIT121995/dsh-readkit.git

# Optional for text-only reading. Install Python packages for other formats as needed.
pip install pymupdf python-docx beautifulsoup4 lxml

# Recommended for scanned PDFs: RapidOCR, a high-accuracy cross-platform OCR engine
pip install rapidocr onnxruntime

# Optional macOS system OCR: Apple Vision via PyObjC
pip install pyobjc-framework-Vision pyobjc-framework-Quartz

# Optional fallback engine: Tesseract (install with your system package manager,
# for example: brew install tesseract tesseract-lang)
```

After restarting `dsh web`, click the "Reading library" button under any conversation's composer to open the panel in the right sidebar (the learning layer likewise takes effect only after restarting into the new Host/client processes). The plugin ships with the `readkit/` engine; the default book library is at `readkit/library/`, and the `root` / `library` config values can point to your own directories.

When installed via npm, the plugin package directory may be replaced during upgrades, so it is recommended to configure `library` to a separate directory (for example `D:\books\library`) to avoid losing the book library and reading progress.

### First launch and FAQ

**Where do I set the library?** Stop DSH and edit `cordis.patch.yml` in the Web profile directory. Create it from this example if missing. Update `config.library` on an existing `id: readkit` entry or append the entry to the list. Keep other entries intact. Leave the plugin’s own bundled patch untouched.

```yaml
- id: readkit
  config:
    library: "D:/books/library"
```

Use your absolute library path and restart `dsh web`. The default `root` is the bundled `readkit` engine directory and `python` defaults to `python`. Leave both unchanged when moving only the library.

- **Why is the shelf empty?** New libraries start empty. For an existing library, choose the parent of the book folders containing `00_meta.json` and restart `dsh web`. Restore a backup before opening it as a library.
- **Why can I preview a scan but not search it?** Full-text search requires the completed book. Check image-only pages in mixed PDFs, rotated text and complex columns against the original.
- **What if saving conflicts?** Copy unsaved work before reloading a stale window. For a recovery conflict, stop all writers and preserve the whole library including hidden directories and journals.

## Provided tools

**`readkit`** — one tool, eight actions:

| action | Purpose |
|---|---|
| `ingest` | Ingest and split into chapters: PDF / EPUB / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2 |
| `toc` / `stat` | List chapters and source pages (bookmark chapters in PDFs), word count and token estimate |
| `search` | Full-book regular expression search, returning **the original text + chapter + line number** |
| `show` | Print one chapter (truncated to 8000 characters by default); optional `lang: "zh"` reads that chapter's ready translation, and raises an error instead of falling back to the original when no translation exists |
| `progress` / `next` | Where you are and which chapter is next |
| `feynman` | Generate a Feynman explanation draft template (three prohibitions + acceptance criteria) |

**`readkit_pages`** — renders PDF pages to PNG and returns absolute image paths so a multimodal model can transcribe by viewing the images directly. This path is still available for scanned pages and preserves tables, table-of-contents hierarchy and layout; `ingest` also runs OCR on scanned PDFs automatically.

**PDF support** — Text PDFs are extracted from the PyMuPDF text layer. When bookmarks/outline entries are available, chapters follow the bookmark hierarchy (the shallowest level with at least two valid entries; if one chapter at that level covers at least 50% of the pages, the next deeper level is used instead), and entries starting on the same page are merged into one chapter with their titles kept in order. Without usable bookmarks, ingestion detects headings by font size (ignoring running headers/footers and page numbers) before falling back to the original heading/length splitter. Bookmark or font-size chapters record a 1-based physical page range (for example `12-30`), shown as source pages in the table of contents, at the top of the reader, and in `readkit toc`. Two-column pages are ordered left column then right column.

Scanned PDFs are OCR'd automatically during ingestion. `READKIT_OCR_ENGINE` selects the engine (default `auto`): on Windows `auto` tries the chain `rapidocr,windows,tesseract`; on macOS `vision,rapidocr,tesseract`; on other systems `rapidocr,tesseract`. RapidOCR is the recommended high-accuracy cross-platform engine (`pip install rapidocr onnxruntime`); Windows built-in OCR (WinRT, called through Windows PowerShell 5.1) is only a fast fallback with lower accuracy; Apple Vision on macOS uses system frameworks (`pip install pyobjc-framework-Vision pyobjc-framework-Quartz`); Tesseract can be installed with a system package (for example `brew install tesseract tesseract-lang`), and `READKIT_TESSERACT_LANG` overrides its language list. Set `READKIT_OCR_ENGINE` to a single engine (`rapidocr|windows|vision|tesseract`) or a comma-separated priority chain such as `rapidocr,tesseract` or `vision,rapidocr`; unavailable or failed engines fall back down the chain, and unknown tokens are warned about and ignored. `off` (also `none`/`0`) disables OCR and keeps the old behaviour where scanned PDFs that yield zero chapters are rejected. RapidOCR reuses one engine across pages in a single process with up to two ONNX intra-op threads. Large scans can take several minutes. The panel and Agent allow 30 minutes including queue time. OCR results are recorded in `meta.extract.ocr` (`engine`, `pages`, `text_pages`, `chars`, `dpi`); with no usable bookmarks, scanned pages are split page by page with titles like `第 N 页` and keep their source page ranges. A successful OCR import shows an `OCR_USED` notice. If every engine is unavailable, disabled, or recognizes no text, the old warnings are kept (`meta.extract.ocr_error` records the reasons) and `readkit_pages` still renders page PNGs for a multimodal model; importing a scanned PDF that yields zero chapters fails explicitly (`NO_TEXT`) without changing existing books.

**`readkit_translate`** — translates a foreign-language chapter into Simplified Chinese, aligns it by paragraph and writes it to disk (parameters: `action`, `book`, `chapter`, `file`, `glossaryFile`):

| action | Purpose |
|---|---|
| `init` | Reads the source chapter and writes a draft record, returning the source file, paragraph count, hashes, glossary and existing translation information |
| `publish` | Validates the title, paragraph count and empty paragraphs, then writes the translation and updates the manifest; the glossary can also be updated via `glossaryFile` |
| `list` | Lists each chapter's translation status, paragraph count and `stale` (true after the source chapter changes) |

**`readkit_illustrate`** — turns a chapter into a single-file HTML illustrated edition, versioned on disk (parameters: `action`, `book`, `chapter`, `edition`, `file`, `title`, `mode`, `style`, `figures`):

| action | Purpose |
|---|---|
| `init` | Creates a new edition (`05-v1`, `05-v2`, …), returning the edition id, source text type and template directory; `mode` only accepts `story` / `explainer` |
| `publish` | Validates the single-file HTML, writes `index.html` and marks it ready; when `figures` is omitted, counts `<figure` occurrences |
| `list` | Lists all editions (including drafts) and their status |

Both tools invoke the built-in engine and return JSON text consistent with `readkit.py`. In a conversation, the Agent generates by loading the runtime skill `readkit-translate` / `readkit-illustrate`, writing a staging file with the skill and templates, then calling `publish`. Clicking "Translate to Chinese" / "Make illustrated edition" in the Reading library panel runs the same validation and publish flow directly inside the panel using DSH's default model, without opening a new conversation (see below).

## "Reading library" panel in the right sidebar

Open the panel with the "Reading library" button under any conversation's composer (the plugin also registers "Reading library" as a right-sidebar tab type). The shelf, table of contents, reader, illustrated editions, wordbook and review all live in this one panel without opening a new conversation or leaving the page. Inside:

- **Single-panel view stack**: shelf → table of contents → reader → illustrated edition / wordbook / review all push and pop in the same panel; the slim top bar provides back, chapter navigation, bookmark, Appearance and immersive actions, and the reader is no longer nested under a book row. At 360–520px dock width and in full screen, the shelf, contents, reader, illustrated edition and Ask popup have no page-level horizontal overflow
- **Continue reading** opens the most recently visited chapter directly from the shelf. Back still opens the contents. The reader restores the paragraph and offset when available, with scroll percentage as a fallback. Search and bookmark targets take priority.
- **Reading and notes** are separate. Choose **Mark as read** at the end of a chapter or undo it there. The shelf bar counts explicit marks, not scroll events. Note counts, CLI progress and Agent study records keep their existing rules.
- **Retell** opens a chapter exercise. Explain the main idea in your own words and choose **Save version**. Each version holds up to 4,000 UTF-16 code units. Reopen to revise the latest text and expand earlier versions to compare. Unsaved drafts live only in the current panel. Saving works offline and leaves notes and completion marks unchanged.
- **Check with AI** sends your text and the start of the chapter to the default DSH model only on request. Checks cover up to 200 blocks and 24,000 UTF-16 code units, with a notice for partial coverage. Expand a paragraph number to see the original. The plugin checks exact quotes against the cited passage. Readers should still assess the interpretation. Feedback lasts until the exercise closes.
- The panel uses `POST /readkit/api/retell` with `list`, `save` or `check` and the chapter response’s `sourceHash`. Saving requires the current version count as `base`. Stale sources or versions return 409. Offline backups include `<library>/<book>/.readkit/retell/<no>-<sourceHash>.json`. Removing a book removes its versions. Agent tools and Python commands are unchanged.
- **Local reading records** are saved by the existing DSH plugin in `<library>/.readkit/reading.json`. Each edition keeps its latest chapter, paragraph offset, read marks, reading mode and study preferences. The file travels with an offline library backup. The browser caches pending changes and imports earlier browser-only progress on the next visit to that book. If two windows edit the same book, reload the stale window after the conflict warning. No separate service or account is required.
- **Shelf**: one row per book, showing `read/total chapters` and a progress bar; each book has a **Remove book** button that, after confirmation, deletes the library copy (chapters, translations, illustrated editions, notes, bookmarks) without deleting the original file
- **Table of contents**: click a book title to expand chapters; ✅/⬜ marks read status and the word count is on the right; PDF bookmark chapters also show their source pages (for example "p. 12-30")
- **Original text**: click a chapter to read it directly in the panel — **it does not go through the model, does not consume context, and does not spend tokens**; PDF bookmark chapters show their source pages at the top of the reader
- **Previous / next chapter**: switch buttons are provided at both the top and the end of a chapter; the buttons are automatically disabled at the first/last chapter
- **Bookmarks**: add/remove a bookmark for the current chapter in one click in the reader (records the reading position); the table-of-contents view lists bookmarks, and clicking one jumps back to the corresponding chapter and position
- **Full-book search and jump**: enter keywords in the table-of-contents view to search the whole book; results carry chapter, line number and context; clicking a result opens that chapter and scrolls to and highlights the matched text. Search caches up to three recent books with an estimated 8 MiB combined text and line-index budget. Larger books are searched in batches and reloaded on demand. Searches check file identity, size and timestamps to refresh edited chapters. The shelf caches summaries and draft completion flags in memory and reads current progress on each visit.
- **Return to the TOC position**: when you click "← Table of contents" to go back, the table of contents automatically scrolls to and highlights the chapter you were reading
- **Six reading modes**: the reader's first-class mode rail shows "Original / Parallel / Chinese-only / Chinese + English / English + Chinese / Word glosses"; unavailable modes are disabled with a reason (for example, for an English chapter without a translation, Parallel, Chinese-only and Chinese + English say to translate first; a Chinese original offers only Original and Chinese + English). Parallel and Chinese-only require a ready, paragraph-aligned translation; mismatched paragraph counts disable parallel with a hint, and a stale translation is flagged
- **Appearance and typography**: the top-bar "Appearance" button offers four backgrounds — paper (default), white, night and green. The whole panel (top bar, mode rail, action bar, sheets and popovers) and the reading paper follow together; with a dark host and no explicit choice it defaults to night. Five text sizes and five paragraph gaps can be chosen, and the choice is kept on this device. Body text is split on source blank-line blocks (CRLF included), so a chapter is no longer squashed into one paragraph; very short source blocks may become separate paragraphs
- **Top action bar**: directly under the mode rail is a fixed row with Ask AI, Make/View illustrated edition and Refresh. It stays visible while the body scrolls, at 360/520px and in immersive reading (Refresh is hidden in immersive)
- **Ask AI**: click "Ask AI" in the top action bar to open a bottom chat sheet in the same panel without leaving the chapter, opening a new conversation or changing the URL. It automatically asks "Help me read this chapter" in the current UI language and sends the current chapter's original text, ready translation and your selected excerpt (if any) as untrusted book data; SSE streams the answer (common Markdown is rendered safely as headings, lists, bold text, code and more). Follow-ups, stop, retry, clear and Esc all work; closing preserves the reading mode and position. The chat is not persisted and is released when you leave the reader
- **Translate to Chinese**: shown separately above the body for foreign-language chapters without a ready translation (or when a stale translation needs re-translating; never grouped with the mode buttons). Clicking starts an in-panel job showing stage, paragraph progress and a Cancel button; when it finishes the panel refreshes automatically and switches to the translation. It runs `translate init → model chunk translation → translate publish` without opening a new conversation
- **Illustrated edition**: the top action bar shows "Make illustrated edition" when none exists, or "View illustrated edition" when a ready edition exists; the edition is a separate versioned HTML page shown read-only in a `sandbox` iframe inside the panel, not embedded into the reading paragraphs. In-panel generation uses an accelerated pipeline: the template, CSS and body layout are fixed by the plugin; the model only returns a style plan and one inline SVG per figure (cover + 2–5 scenes), with up to 3 figures generated in parallel and a retry only for the failed figure; the result is validated by `illustrate publish`. On completion the new edition opens inside the panel. Existing editions can also be opened in a new tab; the table of contents marks chapters that have an illustrated edition
- **Immersive reading**: the "Immersive reading" button uses DSH's right-sidebar fullscreen mode; it keeps the slim chapter bar, the six-mode rail and the top action bar while hiding bookmarks/refresh and other chrome. ←/→ switch chapters; arrows are ignored while typing or while the dialog is open; Esc closes a dialog first and then exits. Leaving the reader exits fullscreen. It remains the same panel
- **Refresh**: translations and illustrated editions generated in the panel refresh automatically; Refresh is only needed after external changes (for example generation done by an Agent in the conversation)
- **Add book**: click "Add book" in the top-right corner of the panel and choose a local EPUB / PDF / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2 (≤ 50 MB)
  - The Host stages the upload locally. Node.js imports plain text and standard HTML, EPUB and DOCX files. The command `readkit.py ingest` handles other formats. After success the shelf refreshes and opens the new book.
  - Import failures and scanned-PDF hints are shown in the panel in the UI language
  - A scanned/image-only PDF is OCR'd automatically; when OCR succeeds, the import carries an `OCR_USED` notice. Only when extraction yields zero chapters (OCR unavailable, disabled, or no text recognized) is it rejected with an explicit `NO_TEXT` error without changing existing books; you can still transcribe it with `readkit_pages` / `render` to Markdown and import that instead
  - The panel, Agent and CLI save duplicate names as separate books such as Book (2). Existing chapters, translations and study records stay with the original.

The shelf, table of contents and original text come from the read-only API `GET /readkit/api/{books,book,chapter}`, which reads files under `library/` directly. Full-book search uses `GET /readkit/api/search?id=<book name>&q=<keyword>`, bookmarks use `GET / POST / DELETE /readkit/api/bookmarks` and are stored in `<library>/.readkit/bookmarks.json`. Adding a book uses `POST /readkit/api/import?name=<file name>`, removing one uses `POST / DELETE /readkit/api/remove?id=<book name>`; both require the current Web login session.

Shelf, table of contents, search and word lookup do not go through the model. Translation, illustrated editions, Ask AI and learning generation call DSH's default model through the Host only when you explicitly click, without opening a new conversation; explanations, grading and quizzes still stay in the conversation.

Translations and illustrated editions are derived files. **Bookmarks and search are always located by the original text**: the bookmark button is hidden in translation reading mode, and clicking a search hit switches back to original mode to highlight it; the original text and `chapters/` are never modified.

## Translations and illustrated editions

### Workflow

Clicking "Translate to Chinese" / "Make illustrated edition" in the panel runs the whole flow inside the panel and refreshes automatically when it finishes. To have the Agent do it in the conversation instead, or to make an `explainer` illustrated edition (the in-panel path currently supports `story` only), use the Agent workflow below — you can also simply say "translate chapter 5 into Chinese" / "make chapter 5 an illustrated edition" in the conversation:

1. **Read the text**: use `readkit`'s `show` to read the original chapter; to read a ready translation use `lang: "zh"` (CLI: `show ... --lang zh`). For large chapters, increase `head` to read it all.
2. **Translate** (foreign-language chapters): `readkit_translate`'s `init` gets the source file, paragraph count and glossary; write a staging Markdown file in the workspace (first line `# Chinese title`, body blocks corresponding one-to-one to the source paragraphs); `publish` validates paragraph alignment and writes it to disk. Update the glossary via `glossaryFile` in `publish`.
3. **Illustrated edition**: for foreign text, first translate and publish with the `readkit-translate` skill (`illustrate init` raises an error when there is no translation); `readkit_illustrate`'s `init` returns `edition`, `textLang`, `sourceFile` and `templateDir`; write a single-file HTML in the workspace following `page.html` / `example.html` / `components.md` (`story` or `explainer`), and `publish` validates it and writes it to disk.
4. When the Agent finishes, go back to the panel and click **Refresh** if needed to view it. Making an illustrated edition again creates a new edition (`05-v2`…), without overwriting old editions.

### Storage layout

```text
library/<book name>/
  00_meta.json
  chapters/                         # original text, never modified
  translations/
    zh/
      00_translation.json           # manifest: status, titleZh, blocks, sourceHash, translationHash…
      _glossary.md                  # optional glossary
      05_<chapter name>.md          # translation with the same name as the source chapter
  illustrated/
    05-v1/
      index.html                    # single-file illustrated edition
      meta.json                     # edition, title, mode, style, textSource, sourceHash, chapterHash, status, figures…
    05-v2/ …
```

Publication backs up files and replaces the manifest last. After interruption, readers can use the prior edition. Translation initialization or another publish recovers the affected journal. This plugin and bundled CLI share `.edition-write-v1` per book. Retry a busy writer later. Avoid concurrent writes from older versions or other devices. On conflict stop writing and preserve the entire book including `.publish-v1`. See `docs/host-api.md`.

### Skills and templates

- `readkit-translate` skill: `readkit/translate/SKILL.en.md` (when to use, workflow, paragraph alignment and glossary, failure retry and reporting).
- `readkit-illustrate` skill: `readkit/illustrate/SKILL.en.md` (`story` / `explainer`, template usage, visual consistency and security boundaries).
- Template kit: `readkit/illustrate/templates/page.html` (skeleton), `example.html` (complete original example), `components.md` (SVG and layout components; English manual: `components.en.md`).
- Both skills are registered with the DSH skill service when the plugin loads and can be loaded by name in a conversation; in-panel generation does not need to load a skill first.
- Runtime loads the English `SKILL.en.md`; the Chinese reference remains `SKILL.md`.

## Learning layer: word lookup, pronunciation and study reading

The Reading library absorbs the learning loop of the local mixed-reading plugin and turns "word glosses / mixed Chinese-English" into a study reading mode inside the panel. **No new model tools or skills are added** (still the 4 tools and 2 skills above); models and speech reuse DSH Host services, **no separate API key is needed**, and it does not read mixread's key or start its services.

Learning prompts are English-first; definitions and word glosses follow the UI language (Chinese in the Chinese UI, English otherwise). Mixed reading is available in two directions: Chinese base with English replacements (the default), or English base with Chinese replacements from the English original chapter.

### Word lookup, pronunciation, wordbook and review

- **Word lookup**: double-click/select an English word or phrase in the reader's original body, or click a marker in the Chinese + English / English + Chinese / Word glosses views, to open a word card: phonetic transcription, part of speech, definition in the UI language, example sentence, example sentence translation and mnemonic. Lookup results are cached by lowercase word and language, so the same word in the same language does not call the model a second time; you can add the word to the wordbook from the card.
- **Pronunciation**: prefers DSH Host's `textToSpeech` service, wraps PCM as WAV and caches it in `<library>/.readkit/tts/`; when the service is unavailable, not ready or synthesis fails, it automatically falls back to browser `speechSynthesis` (a total failure does not block word lookup).
- **Wordbook**: one-click save while looking up a word; deduplicated by English word, supporting deletion, persistence and export. Saving records the source book/chapter, original sentence and example sentence.
- **FSRS-4.5 review**: "Review" in the panel lists up to 30 cards ordered by due time; the front cloze-deletes the target word in the example sentence (without revealing the answer directly); after clicking "Show answer" it shows the English word, the saved definition (in the language used when looking it up), example sentence, mnemonic and four rating buttons (Again / Hard / Good / Easy) plus interval previews; statistics cover due count, new word count and next due time. The first rating of 1 also counts as one lapse (a simplification compared with mixread).
- **Export**: the wordbook can be exported to Anki (`#separator:tab`, `#html:true`, `#deck:readkit 生词`) and CSV; both carry a UTF-8 BOM, and fields are HTML/CSV escaped. In CSV, fields starting with `=`, `+`, `-`, `@` are automatically prefixed with `'` to prevent spreadsheets from executing them as formulas. Export is read-only and does not call the model.
- **Wordbook / review entry**: the "Wordbook / Review" buttons at the top of the shelf open peer views in the same panel and return to the shelf. Old bookmarks and search are still located only by the original text and are not rewritten by learning data.

### Word glosses and mixed Chinese-English reading

Choose "Chinese + English" / "English + Chinese" / "Word glosses" directly in the reader's mode rail (they are first-class buttons, no longer hidden behind a "Study" entry):

- **Word glosses** (English originals): at the selected level, only out-of-vocabulary words/phrases get `[[original word|Chinese definition]]` in the Chinese UI or `[[original word|English definition]]` in other UIs, with the original text unchanged character for character; the Host verifies that removing the markers yields the original text character for character, and blocks that fail fall back to the original block with a warning.
- **Mixed Chinese-English (中混英)**: Chinese base text; prefers the chapter's ready Chinese translation; if there is no ready translation and the book is originally Chinese, uses the original book; does not modify the original or translation files; replaces some Chinese content words with `[[English|original Chinese]]` according to level and replacement ratio; after restoring the markers it must be character-for-character identical to the Chinese base text. English originals without a Chinese translation must be translated first.
- **Mixed English-Chinese (英混中)**: English base text from the English original chapter (a ready Chinese translation is not used); replaces some English content words with Chinese using `[[中文|original English]]` according to the selected level and ratio; after restoring the markers it must be character-for-character identical to the English base text. Chinese original chapters have no English base and do not offer this direction; both directions are selectable when their base text is available, and 中混英 remains the default.
- **Levels and ratio**: levels A2 (elementary) / B1 (intermediate) / B2 (upper-intermediate) / C1 (advanced) / Gaokao / CET-4 / CET-6 / Kaoyan (postgraduate entrance exam), default B1; mixed-reading ratio 5%–30%, default 12% (applies to both mixed directions; word glosses ignore the ratio).
- **Caching and failure handling**: the model caches results by source-file content hash (invalidated automatically when the original/translation changes); word-gloss results are additionally separated by explanation language, and mixed-reading results by direction; grouped into chunks of about 1500 characters, with at most 2 concurrent groups and at most 2 retries per group. If the model output drifts, is badly formatted or makes no replacements, blocks that fail validation fall back to the base text; if a mixed-reading chapter has 0 replacements, an error is raised and nothing is cached. Partial fallback shows a warning in the UI.
- **Generation only on click**: choosing a mode only reads configuration and cache; the content area shows a Generate entry, and the model is called only when you click "Generate". Changing the level/ratio/direction does not regenerate automatically. Word lookup is likewise triggered only by double-click/click.

Under the library’s `.readkit/` directory, `learning.json` stores words and review history, `learning-cache.json` stores generated entries and the speech index, and `tts/` holds audio files. Offline backups include all three.

### DSH service dependencies and verification status

- **Model**: uses the optional DSH Host service `llm`'s `llm.stream`, with provider/model taken from `agentDefaultModel.currentSelection()`; before calling, `resolveModelInfo` reads model metadata and selects the lowest supported reasoning effort (DeepSeek is `off`), to avoid the default high reasoning consuming the entire output budget and leaving no body text. llm/agentDefaultModel are not added to required inject; when the service is missing, config shows unavailable and lookup/generation give a clear error. Word lookup, learning generation and in-panel Ask AI / translation / illustrated editions all reuse this optional service. Model call cost is counted in DSH model usage/billing; the plugin does not configure its own key and does not directly call external model HTTP.
- **Speech**: uses the optional DSH Host service `textToSpeech`'s snapshot/resolve/synthesize; the provider must be ready, only accepts pcm-s16le and wraps WAV in the Host; when unavailable it falls back to browser speechSynthesis.
- **Verification status and limitations**: Host code changes take effect only after re-applying this plugin in DSH (Plugin Manager or restart `dsh web`); refreshing only the browser loads only the new client script. This instance has re-applied the plugin and verified that real `llm` (deepseek-official / deepseek-flash) word lookup, real chapter mixed Chinese-English generation and in-panel Ask AI streaming over SSE succeed; it also verified the four appearance grounds, text size / paragraph gap, the top action bar and CRLF paragraph splitting (light host, with automatic night checked through `body[data-ds-dark-theme]`). The current instance does not provide the `textToSpeech` service, so pronunciation falls back to browser speechSynthesis. In-panel translation/illustrated-edition jobs, the 360–520px layouts and the rest of the learning checks are accepted with test doubles consistent with the DSH service contract (fake llm/agentDefaultModel/textToSpeech), while translation and illustrated-edition publishing use the real `readkit.py`; test doubles never access the real network. The independent acceptance suite `_readkit_onepanel_verify` now has 77 checks (static 11 / host 25 / ui 41), all passing in this pass.

## Configuration

```yaml
- id: readkit
  name: dsh-readkit
  config:
    python: python
    # root: D:\books\readkit-engine   # directory containing readkit.py; defaults to the readkit/ bundled with the plugin
    # library: D:\books\library        # default <root>/library
```

- `root`: directory containing `readkit.py`; defaults to the `readkit/` inside the plugin package
- `python`: Python interpreter name or absolute path, default `python`
- `library`: book library directory; default `<root>/library`

## Command-line engine

The plugin's built-in `readkit.py` can also be used standalone; for full commands and output structure see [readkit/README.md](readkit/README.md); for the reading protocol see [readkit/STUDY.md](readkit/STUDY.md); for the translation and illustrated edition skills see [readkit/translate/SKILL.en.md](readkit/translate/SKILL.en.md), [readkit/illustrate/SKILL.en.md](readkit/illustrate/SKILL.en.md).

## Design constraints

- **Search first**: `search` returns the original text rather than a summary, because summaries decay and the original does not.
- **One chapter at a time**: `show` truncates by default, to avoid stuffing a whole book into the context and degrading the quality of later parts.
- **The file system is the bookshelf**: chapters are written to `library/<book name>/chapters/`, and a new conversation can read `INDEX.md` and continue reading.
- **Derived files do not touch the original**: translations and illustrated editions go to `translations/` and `illustrated/` respectively; the original `chapters/` is always read-only; bookmarks and search are still located by the original text.

## Limitations

- The plugin is only responsible for invoking the local `readkit.py`; the tool itself contains no parsing logic, and a wrong `root` raises an error directly.
- Scanned PDFs are OCR'd automatically, but recognition may contain errors; for pages where layout or tables must be preserved, `readkit_pages` renders page PNGs for the model to view directly — when there are many pages, select pages as needed (the `pages` parameter) instead of rendering the whole book.
- Encrypted PDFs and image-only DOCX files may yield no extractable text; `ingest` gives a warning.
- Translations and illustrated editions currently support single chapters and Simplified Chinese (`zh`) only; there is no whole-book batching, PDF export or image-generation API.
- Translation, illustrated editions and Ask AI call DSH's default model inside the panel without opening a new conversation. Chat is not persisted; translation/illustrated-edition jobs live only in the Host process (cleaned up 30 minutes after completion, in-flight jobs are lost when the Host restarts) and the panel refreshes automatically when they finish. Model cost is counted in DSH usage; the plugin does not read external API keys.
- The in-panel illustrated-edition path supports `story` only; `explainer` still uses the `readkit-illustrate` skill in the conversation. Each SVG is generated separately by the model and quality depends on it; a failed SVG retries only itself, and if it still fails the whole job fails without creating a ready edition.
- When the original changes (re-ingested or manually edited), translations/illustrated editions are marked stale (`stale`) and must be re-translated or redone and republished; each regeneration of an illustrated edition opens a new edition while old editions are kept.
- Bookmarks and search are still located by the original text; the bookmark button is hidden in translation mode, and a search hit switches back to original mode.
- Reading appearance (background, text size, paragraph gap) is kept in this browser's localStorage and is not synced across devices/accounts; clearing site storage returns to the default paper ground and standard size. Paragraphs follow the source blank-line blocks and the source text is not rewritten; very short blocks may become separate paragraphs.
- The learning layer supports single chapters only: word glosses and Mixed English-Chinese (英混中) need a non-Chinese original chapter; Mixed Chinese-English (中混英) needs a ready Chinese translation of the chapter or a Chinese original book; there is no pre-generation and no background polling — generation and lookup happen only on user action. Real DSH models have been verified; pronunciation falls back to browser speech when `textToSpeech` is unavailable; automated acceptance uses contract test doubles.
- Book library GET endpoints are read-only and do not allow path traversal; the upload endpoint requires the Web login session, the file name keeps only the basename, extensions go through a whitelist, and the Host stages text, HTML, EPUB and DOCX uploads in `<library>/.readkit/imports/` and other uploads in `root/.imports/`. It cleans up both after ingestion. The learning layer's new write endpoints only write `<library>/.readkit/`, likewise disallowing path traversal and invalid input.
- The service listens only on `127.0.0.1` by default; if you change host to a LAN address, these endpoints are exposed as well.
- PDF uses pymupdf. The Python fallback uses python-docx for Word, beautifulsoup4 for HTML and EPUB, and lxml for EPUB. `rapidocr` + `onnxruntime` are recommended for scanned PDFs, while Windows built-in OCR, Tesseract and macOS Apple Vision (`pyobjc-framework-Vision` + `pyobjc-framework-Quartz`) are optional engines/fallbacks.

## Model calls and local writes

Each DSH plugin context runs up to 3 model calls and queues 24 more. Queue time counts toward the timeout. Identical lookup or study requests share generation until the last caller disconnects. An adapter that ignores cancellation keeps its slot until it settles.

Panel cancellation ends when the commit begins. The bundled `translate publish` accepts `--expect-source-hash` and `--expect-target-version` to reject stale writes.

## Development and build

DSH loads the shipped JavaScript. Edit `src/*.ts` for parsers, imports, storage and basic reading tools. The matching root JS files are generated. Edit `ui/client.js` and `ui/*.ts` for the panel. The build combines them and uses Terser to generate the root `client.js`. Build tools are not shipped with the plugin. On Node 22+ run `npm ci --prefix tools/ts --ignore-scripts` once, then `npm run build`, `npm run check`, `npm test` and `npm run size`. Full tests require Python 3.10+. Commit the sources and generated JS together for direct Git installs.

## Offline backup and restore

Close DSH and other writers first. Replace the source library path with your actual path. Both destinations must be new directories outside their sources.

Run these commands from the plugin root. Backup and restore require Python 3.10+ without OCR or document parsing packages.

```sh
python readkit/readkit.py backup "D:/books/library" "D:/backups/readkit-01"
python readkit/readkit.py restore "D:/backups/readkit-01" "D:/books/restored"
```

**Upgrades, reinstalls and rollback**

1. Finish imports and generation, then stop all writers. If your books are inside the plugin directory, restore the backup to a new external directory first. Changing `library` does not move books. Keep the pre-upgrade backup, version and configuration.
2. After installation, point `library` at the external copy and restart `dsh web`. Check books, text, progress, notes and reviews. If the shelf is empty, check the path before importing again.
3. To roll back, back up the newer library separately. Reinstall the previous version and restore its pre-upgrade backup to another new directory. Switch `library` to that copy. Later changes do not merge automatically. Keep older writers away from newer libraries and pending recovery journals.

Backups include hidden library files, notes, translations and learning records. Restore checks the file inventory and SHA-256 hashes and refuses existing destinations. Verify the restored copy before pointing the DSH library setting to it. Protect these unencrypted copies. External originals and browser preferences are separate. If using a custom root, update readkit.py alongside the plugin for the new import protocol.

Book removal stages affected progress, bookmarks and learning cache files under `.readkit/removal-v1`. The next shelf or state access retries rollback before the book move or cleanup after it. Conflicts with external edits preserve the recovery directory and block affected writes. Stop writing and keep the library and recovery directory together before checking backups. This coordinates one host and does not guarantee recovery from power loss or concurrent external writers.

Select the actual library or backup directory. Source symlinks and Windows directory junctions are rejected. Damaged bookmarks block bookmark operations and book removal with HTTP 500. Unsupported vocabulary formats or unreadable word records block vocabulary and review writes. Keep the original files before recovering from a verified copy.

## License

This project uses **MITNC-1.0 (MIT + NO CLAUDE)**, source-available (not an OSI open-source license). See [LICENSE](LICENSE) for details, and [the-shop/mitnc](https://github.com/the-shop/mitnc) for background.
