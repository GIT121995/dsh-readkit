# readkit 引擎（dsh-readkit 内置）

**简体中文** | [English](README.md)

把任何格式的书，变成**能检索、能逐章读、能追进度**的本地库。

不是"AI 读完给你讲"，而是"AI 把书摊开，你翻到哪页它陪到哪页"。

本目录是 [dsh-readkit](../README.zh.md) 的内置引擎，也可以单独作为命令行工具使用。

---

## 安装

```powershell
pip install pymupdf python-docx beautifulsoup4
```

## 三步上手

```powershell
cd <仓库目录>\readkit

# 1. 入库（自动识别格式）
python readkit.py ingest "C:\path\to\书.epub"

# 2. 生成学习文件（全书地图 / 题库 / 日志）
python readkit.py init "library/书名"

# 3. 看该读哪章
python readkit.py next "library/书名"
```

然后打开 `STUDY.md`，照那个循环走。

---

## 支持格式

| 格式 | 提取器 | 说明 |
|---|---|---|
| `.epub` | 直接解析 spine | 章节边界最准，首选 |
| `.pdf` | PyMuPDF | 文本层提取；扫描版自动 OCR（推荐 RapidOCR；Windows 内置 OCR、macOS Apple Vision 与 Tesseract 作备选）；书签切章并记录来源页码；双栏先左后右；自动去页眉页脚 |
| `.docx` | python-docx + XML 兜底 | 表格、文本框都能拿到 |
| `.txt` `.md` | 自动识别编码 | utf-8 / gb18030 / big5 |
| `.html` `.htm` | BeautifulSoup | |
| `.mobi` `.azw3` `.fb2` | MuPDF | 效果不如 epub，建议先转 epub |

## 命令

| 命令 | 作用 |
|---|---|
| `ingest <文件> [--out library] [--min-chars 800]` | 提取 + 切章 + 出统计 |
| `toc <书>` | 列章节、字数与来源页码（PDF 书签章节） |
| `stat <书>` | 字数、章数、token 估算、警告 |
| `search <书> "正则" [-C 2] [--max 40]` | **全书检索，带上下文** |
| `show <书> <章号\|标题片段> [--head N] [--lang zh]` | 打印一章（可截断）；`--lang zh` 打印该章就绪译文，无译文时报错 |
| `init <书>` | 生成 INDEX.md / question_bank.md / reading_log.md / notes/ |
| `progress <书>` | ✅/⬜ 看读到哪了 |
| `next <书>` | 下一章是哪个 |
| `feynman <书> [章]` | **生成费曼讲稿**（默认下一章未读的） |
| `render <pdf> [--pages 1-14]` | **PDF → 页面 PNG**，交给多模态模型直接读（扫描版 PDF 在 ingest 时也会自动 OCR） |
| `translate init <书> <章>` | 建立译文草稿记录，返回源文件、段落数、哈希与术语表（JSON） |
| `translate publish <书> <章> --file <译文.md> [--glossary-file <术语表.md>]` | 校验段落对齐并发布译文，可同时更新术语表（JSON） |
| `translate list <书>` | 列出译文状态、段落数与 `stale`（JSON） |
| `illustrate init <书> <章> [--title ...] [--mode story\|explainer] [--style deco-silhouette]` | 新建插图本版本（`05-v1`、`05-v2`…）与 draft meta（JSON） |
| `illustrate publish <书> <版本> --file <页面.html> [--figures N] [--title ...]` | 校验单文件 HTML 并发布插图本（JSON） |
| `illustrate list <书>` | 列出所有插图本版本（JSON） |

`search` 是最常用的——**带着问题去书里找，比让 AI 通读一遍准得多**，因为返回的是原文。

`translate` / `illustrate` 子命令向 stdout 输出一个 JSON 对象，失败以非零退出并在 stderr 说明；`show` 仍直接打印文本。

## 输出结构

```
library/<书名>/
  00_meta.json        # 来源、字数、章节表（PDF 书签章节带 pages 来源页段）、警告
  chapters/
    01_前言.md
    02_第一章_记忆术的基础.md
    ...
  translations/       # 译文（派生文件，不改原文）
    zh/
      00_translation.json   # 译文 manifest
      _glossary.md          # 可选术语表
      05_<章节名>.md         # 与源章节同名的译文
  illustrated/        # 插图本（派生文件）
    05-v1/
      index.html            # 单文件自包含 HTML
      meta.json             # 版本元数据
  INDEX.md            # 全书地图（读的时候自己长出来）
  notes/
    02_第一章_记忆术的基础.md
  question_bank.md    # 自测题库
  reading_log.md      # 阅读日志
```

`notes/` 里有 `NN_*.md` 就算这章读过了，`progress` 靠这个追踪。

## 译文（translate）

目标语言固定为简体中文（`zh`），一章一个译文文件，路径为 `translations/zh/<章节文件名>`；原文 `chapters/` 永远不动。

### 段落切分与对齐

- 读入文本后去掉 BOM、统一换行为 `\n`、去首尾空白。
- 第一个非空行若以 `#` 加至少一个空白开头，记为标题并从正文移除；否则没有标题、保留全文。
- 正文按一个或多个空行切块，每块 trim、丢弃空块；块内保留原始单换行，`blocks` 就是这些块。
- 译文文件第一行必须是 `# 中文标题`；标题后的块数必须等于**当前原文**块数且全部非空，否则 `publish` 失败，已有就绪译文和记录不受影响。

### 译文文件格式

```markdown
# 中文标题

第一段译文。

第二段译文。
```

### 发布、过期与读取

- `translate init` 只读源章并写 manifest 的 draft 记录（不写译文）；已有 `ready` 记录时不会降级。
- `translate publish` 成功后把暂存文件复制为 `translations/zh/<章节文件名>`，更新 manifest 为 `ready`，记录 `titleZh`、`blocks`、`sourceHash`、`translationHash`、`translatedAt`；传 `--glossary-file` 时复制为 `translations/zh/_glossary.md`。
- `translate list` 的 `stale` 按 `manifest.sourceHash != 当前章节文件 sha256` 计算；原章变化后需要按新原文重译并重新发布。
- `show <书> <章> --lang zh` 读取就绪译文并沿用 `--head` 的截断方式；没有就绪译文时非零退出并说明，不会静默回退原文。

### manifest

`translations/zh/00_translation.json`：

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

### 示例

```powershell
# 1. 读原章并建立草稿记录，拿到 sourceBlocks、sourceFile、glossaryText
python readkit.py translate init library/书名 5

# 2. 在工作区写好 C:\work\zh-05.md（首行 # 中文标题，段落一一对应）
# 3. 发布；如需更新术语表，先把完整术语表写到 C:\work\glossary.md
python readkit.py translate publish library/书名 5 --file C:\work\zh-05.md --glossary-file C:\work\glossary.md

# 4. 检查状态与过期；读译文
python readkit.py translate list library/书名
python readkit.py show library/书名 5 --lang zh
```

面向 Agent 的触发条件、质量要求、失败重试与汇报，见 [translate/SKILL.md](translate/SKILL.md)。

## 插图本（illustrate）

把一章做成**单文件自包含 HTML**（内联 CSS 与内联 SVG，无脚本、无外链），每个版本独立存放，重复生成不覆盖旧版本。模式：

- `story`（默认）：收录该章完整中文正文 + 3–5 幅原创内联 SVG 场景（短章可少）。
- `explainer`：概念图、时间线、对照卡等图解，配少量准确引文。

### 源文本选择

- 该章有 `ready` 译文 → 使用译文（`textSource: "translation"`）；
- 否则原章按中文字符占比判定为中文 → 使用原文（`textSource: "original"`）；
- 否则报错，要求先用 `readkit-translate` 技能翻译并发布。

中文判定：统计 CJK 汉字、拉丁字母与日文假名；`cjk >= 20 && cjk >= latin && kana < 10` 记为 `zh`，否则为 `other`。

### 版本与 meta

- `illustrate init` 生成 `<两位以上章节号>-v<版本号>`，如 `05-v1`、`1187-v1`；同章再次 init 生成 `v2`，旧版本保留。默认 `mode=story`、`style=deco-silhouette`、标题为原章标题。
- `init` 返回 `edition`、`editionDir`、`chapter`、`chapterTitle`、`title`、`mode`、`style`、`textLang`、`textSource`、`sourceFile`、`sourceHash`、`chapterHash` 与 `templateDir`（指向 `readkit/illustrate/templates`）。
- 版本目录含 `index.html` 与 `meta.json`；meta 记录 `edition`、`chapterNo`、`chapterTitle`、`title`、`mode`、`style`、`textLang`、`textSource`、`sourceFile`、`sourceHash`、`chapterHash`、`status`、`figures`、`htmlBytes` 与时间。
- 过期判断：`meta.chapterHash` 或 `meta.sourceHash` 与当前文件哈希不一致（或 `sourceFile` 不存在）即为 `stale`。

### 发布校验

`illustrate publish` 检查：

- 非空、总大小 ≤ 8 MiB、含 `<html`（大小写不敏感）；
- 禁止 `<script`、`javascript:`、`<iframe`、`<object`、`<embed`；
- 禁止外部资源：`src`/`href` 指向 `http://`、`https://` 或 `//`；禁止 CSS `@import`；
- 通过后复制为 `<版本目录>/index.html`，meta 置 `ready`，写 `figures`（参数优先，否则统计 `<figure` 次数）、`htmlBytes`、`updatedAt` 与当前 `chapterHash`/`sourceHash`。
- 失败不写 `index.html`、不置 `ready`；已有 ready 版本不受影响。

### 模板套件

`illustrate/templates/`：

- `page.html`：单文件骨架（封面 / 章节 / 插图占位、窄栏响应式、打印样式）。
- `example.html`：原创短篇《守钟人的黄昏》的完整示例，含 4 幅内联 SVG 插图（封面 + 3 幅场景），可直接通过发布校验。
- `components.md`：可复用 SVG 装饰、画框、人物剪影、齿轮与版式说明。

### 示例

```powershell
python readkit.py illustrate init library/书名 5 --mode story
# 用返回的 edition、templateDir 在工作区写 C:\work\book-05.html
python readkit.py illustrate publish library/书名 05-v1 --file C:\work\book-05.html
python readkit.py illustrate list library/书名
```

面向 Agent 的流程、视觉一致性与安全边界，见 [illustrate/SKILL.md](illustrate/SKILL.md)。

## PDF 切章、来源页码与双栏顺序

- **文本层**：文字型 PDF 用 PyMuPDF 文本层提取，自动清理页眉页脚。
- **书签切章**：有可用书签/目录时，按书签层级切章——取最浅且至少含 2 条有效书签的层级；若该层单章覆盖全书 ≥50% 页数（例如浅层只有 Contents 一个书签吞掉整书），自动下钻到下一可用层级。取每个书签起始页到下一书签前一页为章节；同一页开始的书签合并为一章并保留全部标题；首个书签前的正文足够长时作为「前言」。
- **无书签时的字号切章**：没有可用书签时，用 PyMuPDF 文本行字号识别标题（明显大于正文字号、去掉重复页眉页脚和纯页码），按字号分级切章；没有可识别标题再回退到原有标题/长度规则。
- **来源页码**：书签切出的章节在 `00_meta.json` 的 `toc[]` 中带 `pages` 字段（1 基 PDF 物理页，形如 `"12-30"`）；`readkit toc`、面板目录和阅读器顶部都显示来源页码。
- **双栏阅读顺序**：双栏页面按「先左栏、后右栏、栏内自上而下」整理；单栏页面保持原顺序。

## 扫描版 PDF：自动 OCR

扫描版/纯图片 PDF 在 `ingest` 时缺少文本层会自动 OCR。可用环境变量 `READKIT_OCR_ENGINE` 选择引擎（默认 `auto`）：

- **Windows `auto`**：`rapidocr,windows,tesseract`——先用 RapidOCR（推荐的高精度跨平台引擎，`pip install rapidocr onnxruntime`），再试 Windows 内置 OCR（WinRT，经 Windows PowerShell 5.1 调用，快速但准确率较低），最后 Tesseract。
- **macOS `auto`**：`vision,rapidocr,tesseract`——先用 Apple Vision 系统 OCR（`pip install pyobjc-framework-Vision pyobjc-framework-Quartz`），再试 RapidOCR，最后 Tesseract。
- **其他系统 `auto`**：`rapidocr,tesseract`。
- **引擎选择**：`READKIT_OCR_ENGINE` 可以写单个引擎（`rapidocr|windows|vision|tesseract`），也可以写逗号分隔的优先级链（如 `rapidocr,tesseract`、`vision,rapidocr`）；不可用或失败的引擎按链回退，未知 token 会在 stderr 警告并忽略。`off`（以及 `none`、`0`）关闭 OCR，保持旧行为：0 章拒绝导入。
- **Tesseract**：用系统包管理器安装（例如 `brew install tesseract tesseract-lang`）；`READKIT_TESSERACT_LANG` 可覆盖语言列表（否则依次优先 `chi_sim+eng`、`chi_sim`、`eng` 或首个可用语言）。
- **耗时**：RapidOCR 会在 CPU 上按页块并行识别，但大书（例如 63 页）仍可能耗时数分钟；面板导入和 `readkit ingest` 最长允许 30 分钟（`IMPORT_TIMEOUT = 1_800_000` 毫秒）。
- **结果**：`00_meta.json` 记录 `extract.ocr`（`engine`、`pages`、`text_pages`、`chars`、`dpi`）；没有可用书签时按页切章，标题为「第 N 页」并保留来源页码；OCR 成功导入会给出 `OCR_USED` 提示。
- **回退**：引擎链中所有引擎都不可用或失败时保留原有警告（`extract.ocr_error` 记录原因），0 章时 `ingest` 仍失败；引擎跑完但未识别到文字时会写 `extract.ocr_error` 并停止后续尝试。

需要保留版式时，渲染给多模态模型的路径仍然保留：

```powershell
python readkit.py render "扫描版.pdf" --pages 1-14
```

把每页渲染成 PNG，然后**直接让多模态模型看图转写**，写成 md 再 `ingest`。面板导入 0 章（纯图片）PDF 会返回 `NO_TEXT` 错误并清理刚创建的空书目录，需要先按上面的方式渲染转写，或安装/切换 OCR 引擎（RapidOCR、macOS 的 Apple Vision 或 Tesseract）。

## 调参

- **切章太碎/太粗**：`ingest --min-chars 400` 合并更积极；`--max-chars 20000` 让每章更小（便于一次读一章）。
- **书架清理**：读书库面板中每本书有“移除书籍”按钮（带确认），只删除书库内的副本与派生文件并保留原始文件；扫描版 PDF 在 OCR 后仍切出 0 章（引擎不可用、被关闭或未识别到文字）时会以 `NO_TEXT` 拒绝。
- **公式/图表丢失**：纯文本提取拿不到图。技术书建议保留原 PDF，看图和公式时回原文对照。

## 设计原则

1. **原文优先**：`search` 返回原文，不是摘要——摘要会衰减，原文不会。
2. **章节落盘**：记忆不在上下文里，在磁盘上。新开一个会话，读 `INDEX.md` 就能接着读，不用重读全书。
3. **一次一章**：`--max-chars` 保证每章能一次读完，避免上下文太长导致后半段质量下降。
