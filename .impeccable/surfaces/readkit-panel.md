# Surface brief — Readkit reading panel

- **Scope:** the entire `dsh-readkit` sidebar panel: shelf, book/chapter navigation, reader, study (mixed/annotation) reading, illustration viewer, wordbook/review, ask-AI popup, in-panel job states, full-screen immersion.
- **Mode:** Read (the reading surface is a document with a calm column; standard web controls in the frame, following Operate conventions).
- **Audience / job:** DSH Web readers reading local books in a narrow right sidebar or full screen, often reading English with Chinese help. They read for understanding, look up words, switch reading modes, and ask the model for help; they should never be moved to another chat session or lose their place.
- **Success:** The reader sees the chapter and its modes first, with quiet controls; translation, illustration and ask-AI run visibly in the panel; every mode (原文 / 中外对照 / 纯中文 / 中混英 / 英混中 / 难词注释) is directly reachable; immersion is a real full-screen reading state; mixed reading feels like a paper page, not a form.
- **Must keep:** existing library data, file formats, tools, readkit.py behavior, DSH services; Chinese/English locales; all existing features; no new external resources; theme compatibility with DSH light/dark; four reader grounds (paper default, white, green, night) with per-device text-size/paragraph-gap preferences.
- **Explicit brief (pinned):** "整个布局需要重新优化"；"一个面板内搞定所有"；"翻译、插图、问问 AI 不再新开会话/切页面"；"中混英 / 英混中按钮要有"；"沉浸式阅读模式要有"；"混读也是 html，优化复刻体验"，以本机 `mixread-local` 的阅读页为参照；"生成插图本很慢，怎么优化"；"背景色多集中 纸黄色 还要有个 白色 夜间模式 绿色"；"这两个为什么不放上面，一下子都注意不到"（问问 AI、做成插图本）；"文本完全没有分段了"；"全挤在一起，然后支持调节字体大小和段落间距"。

## Direction contract

**THESIS:** A single reading desk, not a set of nested admin cards or chat launchers. The chapter page is the hero; a compact mode rail and a fixed top action bar serve it, and every generation lands in the same panel. The category default it refuses is the settings-form-plus-list panel that treats reading as another task UI.

**OWN-WORLD:** A warm paper reading plane that now extends into the panel chrome, ink text, a single ribbon accent (oxblood on paper/white, forest green on green, warm rose on night), fine running rules and serif reading type; standard DSH-style sans controls with clear state colours. Alternative grounds are crisp white, eye-care green and warm near-black. It reads as a printed book page held inside a precise reading tool, and in dark mode as the same page at night. Its signature is the mode rail, the fixed top action bar (问问 AI / 插图本) and the chapter ribbon (reading position and next/prev) anchored over the page.

**STORY:** The reader opens a book, sees chapter list with progress and markers, enters a chapter and reads in a chosen mode; if a foreign chapter needs Chinese they see a "译成中文" action that runs in place; "中混英/英混中/难词注释" sit next to the reading modes; "问问 AI" opens a panel-internal chat sheet with the chapter as context; "做成插图本" runs in place with visible stages; "沉浸阅读" expands the panel to full screen and keeps the same document.

**FIRST VIEWPORT:** Docked (~360–520 px): a slim top bar (back, book/chapter context, bookmark, Appearance, immersion), the horizontally scrollable mode rail, then a fixed top action bar (问问 AI, Make/View illustrated edition, Refresh), the chapter opener (chapter number, serif title, source pages / word count / translation status) and the reading column with generous line-height and padding. The primary AI actions are above the body, not hidden at the bottom, and the top bar's Appearance popover switches the whole panel among paper/white/green/night and adjusts five text sizes and paragraph gaps. Full screen: the reading column centers at a comfortable measure, the top bar remains slim, and the empty sides are quiet ground rather than decoration.

**FORM:** Single-panel reading workspace with view stack (shelf → book → reader → illustration; wordbook/review as peer views), themed grounds (paper default, white, green, night) for original / bilingual / Chinese / mixed / annotation reading, and in-panel popovers for Appearance, Ask AI and job progress. seed: none (pinned) — "整个布局需要重新优化"、"一个面板内搞定所有"、"混读也是html，优化复刻体验" (mixread-local reference) pin the single-panel, paper-reading direction whole.

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance".

## Open decisions

- The exact set of overflow actions in the densest (docked 360 px) layout is left to implementation; primary modes and ask-AI must remain directly visible.
- Illustration preview while a job runs: stage progress is required; progressive insertion of individual figures is optional.
- Illustration job supports the default `story` mode; `explainer` stays on the existing skill path.
