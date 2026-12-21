# readkit Illustrated Editions · Components and Layout Manual

**English** | [简体中文](components.md)

Use together with `page.html` (skeleton) and `example.html` (complete example). The template directory is read-only: copy the CSS and SVG you need into a staged HTML file in the workspace; the finished product must be a **self-contained single-file HTML** page.

## 1. Strict publication validation rules

Before publishing, confirm that the finished page satisfies all of the following (otherwise `readkit_illustrate publish` rejects it):

- A single HTML file, UTF-8, containing `<html` (case-insensitive), with a total size of at most 8 MiB.
- No script tags and no link URLs beginning with `javascript`; no iframe, object, or embed elements.
- No external resources: no `src` or `href` may point to an external protocol or a protocol-relative (double-slash) address; CSS must not use import rules.
- No external fonts, external images, or external stylesheets; use only system font stacks, and embed bitmaps only as data URIs.
- Mark illustrations with `<figure>` and give them a Chinese `<figcaption>`; SVG must have `role="img"` and a title/description.
- All SVG `id` values within the same page must be unique (prefix them with `s1-`, `s2-`, etc.).

## 2. Layout and design tokens

CSS variables in `page.html` and `example.html`:

| Variable | Value | Purpose |
|---|---|---|
| `--paper` | `#f4ecda` | Page paper color |
| `--paper-deep` | `#e9dcc2` | Background color outside the SVG |
| `--cream` | `#fbf6ea` | Frame lining |
| `--ink` | `#1f261f` | Primary text |
| `--ink-2` | `#4a4b3f` | Secondary text |
| `--ink-3` | `#6d6a58` | Captions and notes |
| `--navy` | `#22384d` | Silhouettes and accent color |
| `--wine` | `#8a2e2a` | Wine-red emphasis |
| `--gold` | `#a9853f` | Gold lines and glow |
| `--rule` | `#c8b58e` | Divider lines |

Font stacks (system fonts only):

```css
--serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif;
--kai:"Kaiti SC","STKaiti","KaiTi","楷体","FangSong",serif;
```

Reading rhythm:

- Body text `18px / 1.95`, column width `700px`; the first paragraph may use a KaiTi drop cap.
- Chapter titles `clamp(25px, 3.4vw, 36px)`, letter spacing `.14em`; captions `12.5px`, letter spacing `.14em`.
- Illustration width `min(100%, 860px)`, cover illustration width `min(100%, 900px)`, `viewBox="0 0 900 540"`.
- Narrow-screen breakpoints: `720px` (tighter font sizes, titles, and chapter headers) and `420px` (tighter cover title and subtitle).
- Print: `@page { size: A4; margin: 14mm }`, cover `break-after: page`, illustrations and captions `break-inside: avoid`, `print-color-adjust: exact`.

## 3. Page structure

```html
<main class="book">
  <section class="cover" aria-labelledby="cover-title">
    <p class="eyebrow">读 书 库 · 插 图 本</p>
    <h1 id="cover-title">标题</h1>
    <div class="cover-rule" aria-hidden="true"><span></span><i>◆</i><span></span></div>
    <p class="sub">副题</p>
    <figure class="cover-art">
      <div class="frame"> ...封面 SVG... </div>
      <figcaption>封面 · 中文图注</figcaption>
    </figure>
  </section>
  <article class="chapter" aria-labelledby="chapter-title">
    <header class="chapter-head">
      <div class="ch-num" aria-hidden="true">壹</div>
      <div class="ch-text">
        <h2 id="chapter-title">章节标题</h2>
        <p class="ch-kicker">来源说明</p>
      </div>
    </header>
    <div class="prose"> ...正文段落... </div>
    <figure class="art">
      <div class="frame"> ...场景 SVG... </div>
      <figcaption><span class="no">插图一</span><span class="cap">中文图注</span></figcaption>
    </figure>
  </article>
  <footer class="colophon"> ...说明... </footer>
</main>
```

Illustrations may be inserted between any two body paragraphs, but must not interrupt a sentence or a paragraph. In `story` mode, each source paragraph corresponds to one `<p>`; preserve single line breaks within a block with `<br>` or `white-space: pre-wrap`.

## 4. Reusable SVG components

All of the following snippets are used on a canvas with `viewBox="0 0 900 540"`; when adding them to the finished product, add a consistent prefix to the `id` values of all gradients, clips, and components (such as `s1-gear`).

### 4.1 Frame and corner ornaments

```html
<rect x="22" y="22" width="856" height="496" fill="none" stroke="#a9853f" stroke-width="3"/>
<rect x="10" y="10" width="880" height="520" fill="none" stroke="#c8b58e" stroke-width="1.5"/>
<g fill="none" stroke="#a9853f" stroke-width="2.5" stroke-linecap="square">
  <path d="M34 70 V 34 H 70"/>
  <path d="M830 34 H 866 V 70"/>
  <path d="M34 470 V 506 H 70"/>
  <path d="M830 506 H 866 V 470"/>
</g>
<g fill="#a9853f">
  <circle cx="34" cy="34" r="3"/>
  <circle cx="866" cy="34" r="3"/>
  <circle cx="34" cy="506" r="3"/>
  <circle cx="866" cy="506" r="3"/>
</g>
```

### 4.2 Setting sun and radial rays

```html
<g stroke="#a9853f" stroke-width="2" opacity=".35">
  <line x1="650" y1="180" x2="650" y2="62"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(30 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(60 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(90 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(120 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(150 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(180 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(210 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(240 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(270 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(300 650 180)"/>
  <line x1="650" y1="180" x2="650" y2="62" transform="rotate(330 650 180)"/>
</g>
<circle cx="650" cy="180" r="64" fill="#d9a765"/>
<circle cx="650" cy="180" r="94" fill="none" stroke="#a9853f" stroke-width="1.5" opacity=".4"/>
```

### 4.3 Layered hills and town roofs

```html
<path d="M22 366 C 140 322 250 344 360 334 C 470 324 560 300 670 322 C 760 340 820 336 878 320 L878 518 L22 518 Z"
      fill="#8b9a8d" opacity=".42"/>
<g fill="#40566a" opacity=".55">
  <rect x="120" y="392" width="70" height="58"/>
  <polygon points="112,392 155,362 198,392"/>
  <rect x="200" y="378" width="56" height="72"/>
  <polygon points="192,378 228,350 264,378"/>
  <rect x="270" y="400" width="90" height="50"/>
  <polygon points="262,400 315,368 368,400"/>
</g>
<path d="M22 486 C 160 458 300 478 450 468 C 590 458 730 482 878 462 L878 518 L22 518 Z" fill="#16252c"/>
<g fill="#d9a765">
  <rect x="92" y="462" width="9" height="13"/>
  <rect x="138" y="472" width="9" height="13"/>
  <rect x="240" y="474" width="8" height="12"/>
</g>
```

### 4.4 Clock-tower silhouette

```html
<g>
  <rect x="404" y="226" width="92" height="242" fill="#22384d"/>
  <polygon points="450,142 512,228 388,228" fill="#16252c"/>
  <rect x="446" y="112" width="8" height="36" fill="#a9853f"/>
  <circle cx="450" cy="106" r="7" fill="#a9853f"/>
  <rect x="392" y="228" width="116" height="10" fill="#a9853f" opacity=".85"/>
  <circle cx="450" cy="292" r="34" fill="#f4ecda" stroke="#a9853f" stroke-width="4"/>
  <circle cx="450" cy="292" r="27" fill="none" stroke="#c8b58e" stroke-width="1.5"/>
  <path d="M450 292 V 270 M450 292 L 470 302" fill="none" stroke="#22384d" stroke-width="4" stroke-linecap="round"/>
  <circle cx="450" cy="292" r="4" fill="#8a2e2a"/>
  <rect x="438" y="352" width="24" height="46" rx="12" fill="#16252c"/>
  <rect x="444" y="360" width="12" height="26" fill="#d9a765" opacity=".8"/>
</g>
```

### 4.5 Character silhouettes (reusable groups)

Place the components in `<defs>`, then position them with `<use href="#your-prefix-walker" transform="translate(x y) scale(k)"/>`. Use only page-local anchors in `href` (`#` plus an `id`); do not write file paths or external addresses.

```html
<defs>
  <g id="sil-walker">
    <circle cx="0" cy="-86" r="13"/>
    <path d="M-13 -78 Q 0 -86 13 -78 Q 17 -56 12 -38 L-12 -38 Q -17 -56 -13 -78 Z"/>
    <path d="M-11 -38 L-4 -38 L-5 -2 L-13 -2 Z"/>
    <path d="M4 -38 L11 -38 L13 -2 L5 -2 Z"/>
    <path d="M13 -70 Q 26 -52 22 -30" fill="none" stroke="#0d1519" stroke-width="7" stroke-linecap="round"/>
    <path d="M-13 -70 Q -27 -54 -23 -32" fill="none" stroke="#0d1519" stroke-width="7" stroke-linecap="round"/>
  </g>
  <g id="sil-elder">
    <circle cx="0" cy="-80" r="14"/>
    <path d="M-14 -72 Q 0 -82 14 -72 Q 20 -50 16 -32 L-16 -32 Q -20 -50 -14 -72 Z"/>
    <path d="M-13 -32 L-4 -32 L-5 -2 L-14 -2 Z"/>
    <path d="M4 -32 L13 -32 L15 -2 L6 -2 Z"/>
    <path d="M16 -64 Q 32 -50 30 -30" fill="none" stroke="#0d1519" stroke-width="7" stroke-linecap="round"/>
  </g>
  <g id="sil-child">
    <circle cx="0" cy="-58" r="11"/>
    <path d="M-10 -50 Q 0 -58 10 -50 Q 13 -34 9 -22 L-9 -22 Q -13 -34 -10 -50 Z"/>
    <path d="M-8 -22 L-3 -22 L-4 -2 L-10 -2 Z"/>
    <path d="M3 -22 L8 -22 L10 -2 L4 -2 Z"/>
  </g>
</defs>
<g fill="#0d1519">
  <use href="#sil-walker" transform="translate(300 460)"/>
  <use href="#sil-elder" transform="translate(380 456) scale(.92)"/>
  <use href="#sil-child" transform="translate(440 452)"/>
</g>
```

Once character features (hat shape, garment length, apron, props) are fixed, keep them consistent across the whole page; use different `scale` values to indicate distance, and do not switch to a different drawing style for each illustration.

### 4.6 Gears

```html
<defs>
  <g id="gear">
    <circle r="26" fill="none" stroke="#a9853f" stroke-width="7"/>
    <circle r="8" fill="#a9853f"/>
    <g stroke="#a9853f" stroke-width="6">
      <line x1="0" y1="-26" x2="0" y2="-36"/>
      <line x1="0" y1="-26" x2="0" y2="-36" transform="rotate(45)"/>
      <line x1="0" y1="-26" x2="0" y2="-36" transform="rotate(90)"/>
      <line x1="0" y1="-26" x2="0" y2="-36" transform="rotate(135)"/>
      <line x1="0" y1="-26" x2="0" y2="-36" transform="rotate(180)"/>
      <line x1="0" y1="-26" x2="0" y2="-36" transform="rotate(225)"/>
      <line x1="0" y1="-26" x2="0" y2="-36" transform="rotate(270)"/>
      <line x1="0" y1="-26" x2="0" y2="-36" transform="rotate(315)"/>
    </g>
  </g>
</defs>
<use href="#gear" transform="translate(700 190) scale(1.5)"/>
<use href="#gear" transform="translate(620 280) scale(.9)"/>
```

### 4.7 Hanging lamp and glow

```html
<defs>
  <radialGradient id="lamp-glow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#e9be7c" stop-opacity=".8"/>
    <stop offset=".55" stop-color="#d9a765" stop-opacity=".3"/>
    <stop offset="1" stop-color="#d9a765" stop-opacity="0"/>
  </radialGradient>
</defs>
<circle cx="450" cy="230" r="240" fill="url(#lamp-glow)"/>
<line x1="450" y1="22" x2="450" y2="86" stroke="#a9853f" stroke-width="3"/>
<path d="M410 86 H 490 L 520 132 H 380 Z" fill="#a9853f"/>
<path d="M384 132 H 516" stroke="#22384d" stroke-width="5"/>
<circle cx="450" cy="146" r="13" fill="#f6e3b6"/>
```

### 4.8 Night sky, stars, and sound waves

```html
<g fill="#f4ecda" opacity=".8">
  <circle cx="120" cy="90" r="2.5"/>
  <circle cx="300" cy="110" r="2.5"/>
  <circle cx="540" cy="130" r="2.5"/>
  <circle cx="790" cy="70" r="2"/>
  <circle cx="830" cy="180" r="2"/>
</g>
<g fill="none" stroke="#e9be7c" opacity=".6">
  <circle cx="450" cy="250" r="90" stroke-width="2"/>
  <circle cx="450" cy="250" r="130" stroke-width="1.8" opacity=".7"/>
  <circle cx="450" cy="250" r="175" stroke-width="1.5" opacity=".5"/>
</g>
```

### 4.9 Clouds and birds

```html
<g fill="#fbf6ea" opacity=".8">
  <path d="M120 128 q 28 -24 58 -10 q 24 -20 54 -4 q 28 -6 38 12 h -150 z"/>
  <path d="M700 96 q 22 -18 46 -8 q 20 -16 44 -2 q 24 -2 32 10 h -122 z" opacity=".7"/>
</g>
<g fill="none" stroke="#2c3a33" stroke-width="2" stroke-linecap="round" opacity=".8">
  <path d="M250 170 q 9 -9 18 0 q 9 -9 18 0"/>
  <path d="M296 146 q 7 -7 14 0 q 7 -7 14 0"/>
</g>
```

## 5. story mode

- Include the **complete Chinese body text** of this source text: use the source for a Chinese original, and the ready translation for a foreign text. Align paragraph by paragraph; do not rewrite, abridge, or add plot.
- Usually include 3–5 original inline SVG scenes (short chapters may use fewer), and optionally add a cover illustration. Every illustration must have a Chinese caption; captions are original descriptions and must not impersonate the body text.
- Place illustrations between relevant paragraphs without interrupting sentences; use one `<p>` per source paragraph and preserve line breaks within a block with `<br>`.
- The cover may show the title, subtitle, and cover illustration; the footer may show “完” (“End”) and a source note.
- The body text comes from `readkit show` (for a translation, use `--lang zh`) or from the `sourceFile` returned by `init`; do not rewrite the body into a summary or commentary.

## 6. explainer mode

Use diagrams to aid understanding, with a small number of verbatim, accurate quotations. Full reproduction is not required, but summaries must be faithful to the source and must not invent claims or data. Typically use 3–5 `<figure>` diagrams: concept cards, timelines, comparison cards, flowcharts, and so on.

Lightweight styles that can be added to `<style>`:

```css
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;margin:0 auto 28px;max-width:860px}
.cards article{padding:18px 20px;background:var(--cream);border:1px solid var(--rule);border-top:3px solid var(--gold)}
.cards h3{margin:0 0 6px;font-size:18px;letter-spacing:.08em}
.cards p{margin:0;font-size:14px;line-height:1.8;color:var(--ink-2)}
.timeline{list-style:none;margin:0 auto 28px;padding:0;max-width:760px;counter-reset:step}
.timeline li{position:relative;padding:0 0 18px 38px;border-left:2px solid var(--rule)}
.timeline li::before{counter-increment:step;content:counter(step);position:absolute;left:-15px;top:0;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--navy);color:var(--cream);font-size:12px}
.compare{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:0 auto 28px;max-width:860px}
.compare article{padding:18px 20px;background:var(--cream);border:1px solid var(--rule)}
@media (max-width:720px){.compare{grid-template-columns:1fr}}
@media print{.cards,.timeline,.compare{break-inside:avoid}}
```

Usage examples:

- **Concept card grid**: three or four cards, each with one concept and a plain-language explanation.
- **Timeline**: use an ordered list arranged in chronological order, one item per line, with the source paragraph noted.
- **Comparison cards**: two columns, respectively containing “what the source says / what is easily misunderstood”, or two viewpoints.
- **Key quotations**: use `<blockquote>` for verbatim source text, followed by a source note.
- Wrap each diagram block in `<figure>` and put a Chinese caption in `<figcaption>`.

## 7. Consistency checklist

Before starting, write a short “visual spec” (it may live in a workspace draft; it does not have to go into the finished product):

| Item | Example setting |
|---|---|
| Palette | Paper-colored background, deep-blue silhouettes, gold accents, a little wine red |
| Fonts | Song typeface stack for body text; KaiTi or Song for headings with added letter spacing |
| Character A | Dome hat, knee-length coat, worn leather suitcase |
| Character B | Short hair, apron, carrying a gear or drawing board |
| Scene | Clock tower, stone steps, warm hanging lamp, dusk to night |
| Lighting | Warm dusk light in the earlier section; night and window lights later |

Keep consistency across illustrations: the same character's hat shape, garment length, and props do not change; the landmarks and the positions of doors and windows in the same scene do not jump; the passage of time (dusk → nightfall) needs a transition. Do not trace existing illustrations or use real brand logos; silhouettes or geometric forms are enough for characters.

## 8. Pre-publication check

- [ ] Use the correct source text: `story` uses the complete text; foreign texts have a ready translation first
- [ ] Single file containing `<html`, UTF-8, viewport, under 8 MiB
- [ ] No scripts, embedded objects, external resources, external fonts, or import rules
- [ ] All illustrations are wrapped in `<figure>`, have Chinese captions and SVG title/description, and have unique `id` values
- [ ] The body text is HTML-escaped; no literal from the book becomes executable content or causes validation failure
- [ ] Palette, characters, and scenes are consistent throughout; narrow-screen and print styles work
- [ ] The staged HTML in the workspace passes `readkit_illustrate publish`; retry with the same `edition`, without repeatedly running `init`
