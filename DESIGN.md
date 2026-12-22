# readkit reading panel — design record

Status: built in the `readkit-dsh` plugin, December 2026.
Sources: `PRODUCT.md`, `.impeccable/surfaces/readkit-panel.md`, and the shipped
`client.js` / `index.js` / `studio.js` / `illustrator.js`.

## World

**A single reading desk.** The chapter page is the main object; the panel does
not open chats or nested settings forms to get things done. The shelf, book
contents, reader, illustrated edition, wordbook and review are one view stack
inside the same right-sidebar panel. Translation, illustrated editions and
Ask AI produce their result here, in place, and keep the reader's position.

**Read mode.** The default reading surface is a warm paper page with ink text,
a serif column and generous leading; the whole panel chrome shares that paper
ground instead of leaving bright white bars around it. Three more grounds are
one click away in Appearance: white, eye-care green and warm near-black night.
Chrome uses the same themed tokens as the paper, a single accent marks active
modes and primary actions (oxblood on paper/white, forest green on green,
warm rose on night); gold and navy appear in marks, lookup and the paper
illustration language. Five text sizes and five paragraph gaps are adjustable
in the same popover and remembered on the device.

The reader's primary actions — Ask AI and Make/View illustrated edition — sit
in a fixed action bar directly under the mode rail, above the scrolling body,
so they are seen before the text and remain available while reading. The
illustrated edition itself is still a separate versioned HTML page (sandboxed
iframe), not artwork embedded into the reading paragraphs.

The original direction is pinned by the user's brief: 整个布局需要重新优化 /
一个面板内搞定所有 / 混读也是 HTML，参考本地 mixread 页面. A later pass
added the user's feedback: 背景色多集中 纸黄色 还要有个 白色 夜间模式 绿色 /
这两个为什么不放上面 / 文本完全没有分段了 / 支持调节字体大小和段落间距.
The local `mixread-local` page and `readkit/illustrate/templates/page.html`
supplied the paper palette, serif reading type and underlined term marks.

## Tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--rk-accent` | `#8a2e2a` | `#d79a90` | ribbon, active mode, primary action |
| `--rk-paper` | `#f4ecda` | `#1d1b17` | reading ground |
| `--rk-paper-2` | `#fbf6ea` | `#221f1a` | raised paper / quiet ground |
| `--rk-paper-ink` | `#1f261f` | `#e9e0cd` | body text |
| `--rk-paper-ink-2` | `#4a4b3f` | `#c9bfa9` | secondary text |
| `--rk-paper-ink-3` | `#6d6a58` | `#9e9481` | captions, meta |
| `--rk-rule` | `#c8b58e` | `#544a3a` | hairlines, running rules |
| `--rk-gold` | `#a9853f` | `#c5a46b` | marks and accents |
| `--rk-navy` | `#22384d` | `#9ab2c8` | illustrative / example text |
| `--rk-mark-bg` | `rgba(169,133,63,.16)` | `rgba(197,164,107,.16)` | study marks |
| `--rk-hit-bg` | `rgba(226,170,60,.38)` | `rgba(201,160,86,.32)` | search hit |
| `--rk-selection` | `rgba(169,133,63,.32)` | `rgba(197,164,107,.30)` | text selection |

Chrome colors come from DSH's `--dsw-alias-*` tokens and fall back to neutral
values when the host does not provide them, and every theme overrides those
tokens on `.rk-root` so panel chrome and popovers follow the same ground.
`color-scheme` is switched per theme. The reading type stack is Noto Serif SC
/ Source Han Serif SC / Songti SC / STSong / SimSun / Georgia; controls use the
host's system sans stack.

| Theme (`data-readkit-theme`) | Panel / chrome ground | Reading paper | Body ink | Accent |
|---|---|---|---|---|
| `paper` (default light) | `#f1e6d1` | `#f4ecda` | `#1f261f` | `#8a2e2a` |
| `white` | `#ffffff` | `#ffffff` | `#1c1c1c` | `#8a2e2a` |
| `green` | `#d6e7d3` | `#d9ead6` | `#1d3126` | `#2f5f46` |
| `night` | `#1a1713` | `#1d1b17` | `#e9e0cd` | `#d79a90` |

A user choice is stored in `localStorage` under `readkit.theme`; with no stored
choice a dark host (`body[data-ds-dark-theme]`) maps to `night`, otherwise to
`paper`. An explicit choice wins over the host attribute. Text size and
paragraph gap use five steps, default to the middle step, set `--rk-font-scale`
and `--rk-para-gap` on the root, expose `data-readkit-font-scale` /
`data-readkit-paragraph-gap`, and persist under `readkit.fontScale` /
`readkit.paragraphGap`.

## Layout

- **Root**: `[data-readkit-panel]` with `[data-readkit-view]` in
  `shelf | book | reader | illustration | wordbook | review` and
  `[data-readkit-immersive-state="on|off"]`, plus `data-readkit-theme`
  (`paper|white|night|green`) and the active font/gap scales as data
  attributes. The panel fills its host container, has a column flex layout,
  and never allows horizontal overflow.
- **Shelf**: one line per book: serif title, read/total meta, thin progress
  rule and a restrained danger-ghost Remove. Appearance, wordbook, review and
  Add book sit in the shelf bar. Import warnings and removal errors stay inline.
- **Book**: back/context bar, search field, bookmarks list and chapter rows
  with checkbox, source-page meta, word count and illustrated-edition marker.
- **Reader**: slim top bar (back, book/chapter context, previous/next,
  bookmark, Appearance and Immersive reading) → horizontal six-mode rail →
  fixed top action bar (Ask AI, Make/View illustrated edition, Refresh) → jobs
  → paper scroll with the chapter opener, translation cue, body and end
  navigation. There is no bottom duplicate of the primary actions; the reader
  is no longer nested under the shelf row.
- **Appearance**: a top-bar popover (accessible name 阅读外观 / Appearance)
  with a 2×2 background picker, five-step text size and five-step paragraph
  gap. It is available in shelf, book and reader bars, closes on Escape or an
  outside click, and never creates a session or model call.
- **Paragraphs and type**: the original body is split on blank-line blocks with
  CRLF support (`/(?:\r?\n[ \t]*){2,}/g`) while retaining raw-text character
  offsets for search highlights. Body size is
  `calc(var(--rk-prose-base) * var(--rk-font-scale))` (responsive base
  18/17/16.5/19px) and paragraph margin is `var(--rk-para-gap)`.
- **Reading width**: the measure is capped around 700px and centered; at
  360–520px the column tightens its padding, the mode rail scrolls
  horizontally if needed, and controls wrap without page-level overflow.
  Full screen centers the same measure instead of stretching paragraphs.
- **Ask AI**: a bottom sheet inside the root overlay, with a chapter title,
  message list, composer and Clear/Stop/Retry/Send controls. It never changes
  the URL or the reading state.
- **Jobs**: a slim in-reader strip shows stage, progress bar, count and
  Cancel; a completed translation re-renders the chapter, a completed
  illustrated edition opens the edition view.
- **Lookup**: a small paper-toned card anchored to the chapter bottom; term
  marks are real buttons with keyboard focus and an accessible name.
- **Illustrated edition**: the existing edition renders in a sandboxed iframe
  with a title, source link and a separate New tab action. The iframe cannot
  run scripts.

## Controls and state rules

- The six reading modes are always first-class buttons. Unavailable modes are
  disabled with a visible title/aria reason (for example an English chapter
  with no translation disables Parallel, Chinese-only and Chinese + English;
  a Chinese original enables only Original and Chinese + English). The legacy
  `[data-readkit-mode]` markers are kept on the original/bilingual/Chinese
  buttons.
- Study modes are selected but never generated by selection alone. The
  study form has level, ratio (except annotations) and an explicit Generate
  action; the result is serif paper text with real word-mark buttons.
- Translation is a separate cue above the body (not a member of the mode
  rail) and is absent when a current ready translation exists. A stale
  translation offers re-translation. The job runs in the panel and reports
  stage, paragraph progress and cancellation.
- Appearance is a device-local preference, not book data: background
  (`readkit.theme`), text scale (`readkit.fontScale`) and paragraph gap
  (`readkit.paragraphGap`). With no explicit theme, a dark host maps to
  `night` and a light host to `paper`; an explicit choice always wins. Missing
  storage or a failed write falls back silently and never blocks reading. The
  popover focus starts on the active background; Escape closes it before any
  immersive exit, and outside clicks close it.
- Ask AI, Make/View illustrated edition and Refresh live in the fixed top
  action bar under the mode rail. Refresh is hidden in immersive reading while
  Ask AI and illustrated-edition actions stay available. The illustration
  action shows the ready edition's View label, otherwise the Make label.
- Ask AI is context-scoped to the chapter, with the ready translation and an
  optional selection. The answer streams over SSE and common Markdown is
  rendered with React elements (headings, lists, bold, inline code, code
  blocks, quotes, rules), never `innerHTML`. Focus is trapped in the dialog;
  Escape closes it first.
- Immersive reading uses `sidebarRight.enterFullscreen()` /
  `exitFullscreen()` when available and syncs `isFullscreen()`; it keeps the
  chapter bar, mode rail and top action bar, hides bookmarks/refresh and
  unrelated chrome, maps
  ←/→ to chapter navigation and exits on Escape. Leaving the reader exits
  fullscreen.
- No in-panel AI path calls `sessions.create`, `uiWorkspace.openSession` or
  changes the page URL. The panel still works with only the old `sidebarRight`
  host shape (fullscreen and locale services are guarded).

## Accessibility and motion

- Focus-visible outlines use the oxblood accent; buttons expose
  `aria-pressed`, `aria-busy`, titles and labels; job strips expose a
  progressbar; Ask is a labelled modal dialog with a focus trap; keyboard
  arrows do not navigate while typing or while the dialog/appearance popover
  is open. The appearance trigger and popover have accessible names; the four
  background choices are a radio group and the size/gap steppers expose
  labelled buttons and live values.
- Motion is limited to the sheet entrance and short state transitions; it is
  disabled by the host's reduced-motion preference. Overflow uses internal
  scroll containers. Measured body/secondary/caption contrast is above 5:1 on
  all four grounds; the automated checks cover 360/520px overflow for each
  ground and a dark-host switch.

## Verification and finish review

- Black-box acceptance tree `_readkit_onepanel_verify`: **77/77** after the
  final `client.js` change (static 11, host 25, ui 41), including real
  `readkit.py` translate/illustrate publish, SSE streaming, 360/520px
  overflow, all four appearance grounds, 5-step text size/paragraph gap,
  CRLF paragraphs, the top action bar, search-highlight offsets and legacy
  host regressions. Old host suites: features 24/24, mixread 75/75,
  translate/illustrate 16/16. The separate search/bookmark jump wiring fix
  (`no` in the jump object) is covered by the search-highlight check; the
  suite's read-only bookmark probe confirmed a 0.5 scroll ratio is restored.
- Real DSH 3080 instance after re-applying `include:readkit`: opened the
  Reading library through the composer's 读书库 dock, followed the real
  shelf → chapter path in the one-panel reader, and observed real Ask AI SSE
  deltas arriving in separate steps. A later pass verified in the same real
  panel the four appearance grounds, 5-level text size and paragraph gap,
  persistence after reload, the automatic light/dark switch through
  `body[data-ds-dark-theme]`, the fixed top action bar at 360 / wide
  widths, and the CRLF chapter rendering 431 source blocks as separate
  paragraphs. Screenshots and live probe scripts are kept with the task
  record, not in the package.
- Finish verdict: **accepted for the one-panel reading design, including the
  appearance/action-bar/paragraph follow-up**. Known
  limits: the README demo GIFs still show the previous panel layout and were
  not re-recorded in this build; the in-panel illustrated-edition path
  supports `story` only (`explainer` stays on the skill path); the Ask answer
  renderer covers the common Markdown subset and keeps unknown syntax as
  plain text; the panel works on the supported DSH right-sidebar surface and
  has not been run in macOS host apps.
