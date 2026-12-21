# readkit 插图本 · 组件与版式手册

**简体中文** | [English](components.en.md)

配合 `page.html`（骨架）与 `example.html`（完整示例）使用。模板目录只读：把需要的 CSS 与 SVG 复制进工作区暂存 HTML，成品必须是**单文件自包含**页面。

## 1. 发布校验硬规则

发布前请确认成品满足以下全部条件（否则 `readkit_illustrate publish` 会拒绝）：

- 单个 HTML 文件，UTF-8，含 `<html`（大小写不敏感），总大小不超过 8 MiB。
- 无脚本标签、无 `javascript` 开头的链接地址；无 iframe、object、embed 嵌入元素。
- 无外部资源：任何 `src`、`href` 不得指向外部协议或双斜杠开头的地址；CSS 不得使用导入规则。
- 无外部字体、外部图片、外链样式表；字体只用系统字体栈，位图只能以 data 地址内嵌。
- 插图用 `<figure>` 标记并配中文 `<figcaption>`；SVG 带 `role="img"` 与标题/描述。
- 同一页面内所有 SVG 的 `id` 唯一（按 `s1-`、`s2-` 等加前缀）。

## 2. 版式与设计令牌

`page.html` 与 `example.html` 的 CSS 变量：

| 变量 | 值 | 用途 |
|---|---|---|
| `--paper` | `#f4ecda` | 页面纸色 |
| `--paper-deep` | `#e9dcc2` | SVG 外底色 |
| `--cream` | `#fbf6ea` | 画框内衬 |
| `--ink` | `#1f261f` | 主文字 |
| `--ink-2` | `#4a4b3f` | 次级文字 |
| `--ink-3` | `#6d6a58` | 图注、说明 |
| `--navy` | `#22384d` | 剪影、重点色 |
| `--wine` | `#8a2e2a` | 酒红强调 |
| `--gold` | `#a9853f` | 金色线条、光晕 |
| `--rule` | `#c8b58e` | 分隔线 |

字体栈（只用系统字体）：

```css
--serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif;
--kai:"Kaiti SC","STKaiti","KaiTi","楷体","FangSong",serif;
```

阅读节奏：

- 正文 `18px / 1.95`，栏宽 `700px`；首段可用一个楷体首字下沉。
- 章节标题 `clamp(25px, 3.4vw, 36px)`，字距 `.14em`；图注 `12.5px`，字距 `.14em`。
- 插图宽 `min(100%, 860px)`，封面插画宽 `min(100%, 900px)`，`viewBox="0 0 900 540"`。
- 窄屏断点：`720px`（字号、标题、章节头收紧）与 `420px`（封面标题与副题收紧）。
- 打印：`@page { size: A4; margin: 14mm }`，封面 `break-after: page`，插图与图注 `break-inside: avoid`，`print-color-adjust: exact`。

## 3. 页面结构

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

插图可以插在任意两个正文段落之间，但不要打断一个句子或一个段落。`story` 模式下每个原文段落对应一个 `<p>`；块内单换行用 `<br>` 或 `white-space: pre-wrap` 保留。

## 4. 可复用 SVG 组件

以下片段都放在 `viewBox="0 0 900 540"` 的画布内使用；放到成品里时，给所有渐变、裁剪与组件的 `id` 加上统一前缀（如 `s1-gear`）。

### 4.1 画框与角饰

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

### 4.2 落日与放射纹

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

### 4.3 层叠山丘与城镇屋顶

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

### 4.4 钟楼剪影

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

### 4.5 人物剪影（可复用组）

把组件放在 `<defs>` 里，再用 `<use href="#你的前缀-walker" transform="translate(x y) scale(k)"/>` 摆放。`href` 只写页内锚点（`#` 加 id），不要写文件路径或外部地址。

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

人物特征（帽形、衣长、围裙、道具）一旦定下，全页统一；用不同 `scale` 表示远近，别每幅图换一种画法。

### 4.6 齿轮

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

### 4.7 吊灯与光晕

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

### 4.8 夜空、星点与声波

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

### 4.9 云与飞鸟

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

## 5. story 模式

- 收录本次源文本的**完整中文正文**：中文原书用原文；外文用就绪译文。逐段对应，不改写、不删节、不新增情节。
- 一般配 3–5 幅原创内联 SVG 场景（短章可少），另可加一幅封面。每幅图都要有中文图注，图注是原创说明，不能冒充正文。
- 插图放在相关段落之间，不打断句子；每段原文一个 `<p>`，块内换行用 `<br>` 保留。
- 封面可放标题、副题与封面插画；页尾可放“完”与来源说明。
- 正文来自 `readkit show`（译文用 `--lang zh`）或 `init` 返回的 `sourceFile`；不要把正文改写成摘要或解说。

## 6. explainer 模式

用图解帮助理解，配少量逐字准确的引文；不要求照录全文，但概括必须忠于原文，不能编造观点或数据。通常 3–5 个 `<figure>` 图解：概念卡、时间线、对照卡、流程图等。

可加进 `<style>` 的轻量版式：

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

用法示例：

- **概念卡栅格**：三到四张卡片，每张一个概念 + 一句大白话解释。
- **时间线**：用有序列表按事件先后排列，每条一行，注明出处段落。
- **对照卡**：左右两栏分别放“原文说的 / 容易误解的”或两种观点。
- **关键引文**：用 `<blockquote>` 放逐字原文，后接出处说明。
- 每个图解块包在 `<figure>` 里，`<figcaption>` 写中文图注。

## 7. 一致性清单

开工前写一份简短的“视觉设定”（可放在工作区草稿里，不必进成品）：

| 项目 | 设定示例 |
|---|---|
| 配色 | 纸色底、深蓝剪影、金色点缀、少量酒红 |
| 字体 | 正文宋体栈；标题楷体或宋体加字距 |
| 人物甲 | 圆顶帽、及膝外套、旧皮箱 |
| 人物乙 | 短发、围裙、随身齿轮或画板 |
| 场景 | 钟楼、石阶、暖色吊灯、黄昏到夜晚 |
| 光线 | 前段黄昏暖光；后段夜色与窗灯 |

跨图保持一致：同一角色的帽形/衣长/道具不换；同一场景的地标与门窗位置不跳动；时间推进（黄昏→入夜）要有过渡。不要临摹现成插画，不使用真实品牌标志；人物用剪影或几何化造型即可。

## 8. 发布前检查

- [ ] 采用正确源文本：`story` 用完整正文；外文先有就绪译文
- [ ] 单文件、含 `<html`、UTF-8、viewport、小于 8 MiB
- [ ] 无脚本、无嵌入对象、无外部资源、无外部字体、无导入规则
- [ ] 插图都包在 `<figure>` 内，有中文图注与 SVG 标题/描述，`id` 唯一
- [ ] 正文已做 HTML 转义；不把书中的字面量变成可执行内容或触发校验失败
- [ ] 配色、人物、场景前后一致；窄屏与打印样式可用
- [ ] 工作区暂存 HTML 通过 `readkit_illustrate publish`，同一 `edition` 重试，不重复 `init`
