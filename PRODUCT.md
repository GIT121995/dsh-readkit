# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Plugin boundary

ReadKit runs inside DSH and follows its lifecycle. DSH supplies the sidebar, fullscreen, locale, model selection, credentials, speech and local request handling. A user installs one plugin. Reading, search and progress work offline. Keep long-lived records in the local library and include them in library backups. Do not require a separate server, background daemon, database service, cloud account or sync service.

## Users

DeepSeek Harness Web users who read local books from the right-hand sidebar, often Chinese readers of English books. They read in a narrow docked panel or an expanded/full-screen panel, switch between original, Chinese translation, bilingual and study modes, look up words, and occasionally ask the model to translate a chapter, make an illustrated edition, or explain a passage. The build brief was for all of these to happen in one panel without opening or switching to a separate chat session.

## Product Purpose

`dsh-readkit` adds a local reading library to DeepSeek Harness: import and read EPUB/PDF/DOCX/TXT/MD/HTML/MOBI/AZW3/FB2 books, show Chinese translations and bilingual views, create illustrated chapter editions, and support vocabulary learning with lookup, pronunciation, wordbook, FSRS review and Anki/CSV export. Success means the reader can pick a book, read and understand a chapter, and invoke the model for help without leaving the panel.

## Positioning

Local-first reading inside the agent harness: the library, originals, translations, illustrated editions and learning data live on the local disk, while generation and speech reuse the Harness's own model and speech services. The reading panel works without a model for original text and only calls the model on an explicit action; translations, illustrated editions, mixed reading and ask-AI are all delivered in the same panel and window.

## Operating Context

- Runs as a DeepSeek Harness plugin; the panel is a tab in the right sidebar.
- Book library is a local directory (default `readkit/library/`, configurable).
- Docked sidebar is the normal reading width; the sidebar can expand to full screen. The user explicitly asked for an immersive reading mode again and for everything to work in one panel.
- Chapters are Markdown blocks with 1-based chapter numbers and optional source page ranges; PDFs may be scanned and OCR'd.
- The panel uses DSH's `llm`, `agentDefaultModel` and `textToSpeech` services; there is no separate API key in this plugin.
- The design brief for this build was: redesign the whole layout; run translation, illustrated editions and ask-AI in-panel instead of creating a new session and navigating; give mixed reading/word-gloss reading the paper-like reading experience the user referenced from the local mixread page; leave one panel to handle everything. A follow-up from the same user added: make the paper ground dominate the panel and also offer white, night and green; move Ask AI and illustrated-edition actions above the text so they are immediately visible; fix paragraph breaks; and allow adjusting text size and paragraph gap.
- Existing mixed reading and word-gloss results are cached derived files; translations are paragraph-aligned Markdown; illustrated editions are single-file self-contained HTML (no scripts, no external resources) under the book's `illustrated/` directory.

## Capabilities and Constraints

- Tools: `readkit`, `readkit_pages`, `readkit_translate`, `readkit_illustrate`; runtime skills `readkit-translate` and `readkit-illustrate`. Existing tool/skill contracts and on-disk file formats should remain compatible unless this redesign explicitly changes the panel flow.
- Panel: bookshelf with add/remove, chapter view, full-book search, bookmarks, original/parallel/Chinese reading, study modes (word glosses, mixed Chinese-English in both directions), word lookup and pronunciation, wordbook, FSRS review, Anki/CSV export, illustrated-edition iframe viewer.
- Scanned PDFs are OCR'd automatically with optional engines (RapidOCR, Windows built-in, macOS Apple Vision, Tesseract); an import can take minutes and the import timeout is 30 minutes.
- Import limit: 50 MB per file; illustrated HTML limit: 8 MiB, single file, inline CSS/SVG only, no `<script>`, no `iframe`/`object`/`embed`, no `http(s)://` or protocol-relative resources, no `@import`, no external fonts.
- Translation requires one paragraph per source block and a Chinese title line; publishing is validated by `readkit.py`.
- The panel must work in both DSH light and dark themes and at docked and full-screen widths.
- No new npm dependencies or external web resources are required for this redesign. Existing Python/optional OCR dependencies are unchanged.

## Brand Commitments

- Name: `dsh-readkit` / 「读书库」.
- Voice: concise Chinese-first UI with an English locale; neutral, reader-focused, no hype.
- The user named the local `mixread-local` reading page as the craft reference for mixed reading; the redesigned reading surface should reproduce that quiet, paper-like reading experience rather than a generic card list.
- The product must not open separate chat sessions or new windows for translation, illustrated editions or ask-AI after this redesign; the user explicitly asked for "一个面板内搞定所有".

## Evidence on Hand

- `README.md`, `README.zh.md`, `readkit/README*.md`, `readkit/STUDY*.md` describe current behavior.
- `demo/media/readkit-demo.en.gif` and `readkit-demo.zh.gif`; `demo/page/` demo page.
- Local mixread reference: `C:\Users\User\Desktop\dsh\mixread-local` (including `shot-page.png`, `docs/demo-reader.png`); `C:\Users\User\Desktop\dsh\readkit\library` contains real test books.
- Existing black-box harnesses: `_readkit_features_verify`, `_readkit_mixread_verify`, `_readkit_translate_illustrate_verify` in `C:\Users\User\Desktop\dsh`.
- No external brand assets, pricing or customer claims are part of this product.

## Product Principles

1. One panel, one window: every reading and generation action stays inside the reading panel; navigation back and forth never loses the reader's place.
2. Reading comes first: the chapter surface stays quiet and legible; controls are compact and never compete with the text.
3. Local ownership: originals and derived files belong to the reader's library; nothing is uploaded or rewritten silently.
4. On-demand, visible work: model calls happen only on explicit actions, show their progress and cost in place, and fail with a recoverable message.
5. Never strand the reader: every action has a visible way back, a readable error, and a working state for mouse and keyboard.

## Accessibility & Inclusion

- Support light and dark DSH themes, visible keyboard focus, keyboard chapter navigation and Escape to close transient surfaces.
- Reading text must meet comfortable contrast and measure in docked and full-screen widths; interactive targets need clear labels and disabled reasons.
- The panel must remain usable in a narrow right sidebar (about 360 CSS px) and at a wide full-screen width without horizontal scrolling of the page.

## Assumptions (explicit brief, not separately interviewed)

- Primary readers are DeepSeek Harness Web users; mobile/native apps are not part of this surface.
- The model used for in-panel translation, ask-AI and illustration is the DSH default model selected by the user; there is no separate model picker in the panel.
- In-panel ask-AI is scoped to the current chapter (plus optional current selection), not to the whole library or tool execution; the existing agent conversation remains available separately in DSH.
- The illustrated-edition in-panel pipeline targets the default `story` mode; the existing agent skill path remains responsible for other modes such as `explainer`.
- The mixed-reading experience should be rendered inside the panel (not an external page), while giving the same paper-like reading feel as the local mixread reference.
