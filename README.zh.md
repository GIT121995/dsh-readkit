# dsh-readkit · 读书工具

**简体中文** | [English](README.md)

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-readkit.svg)](https://www.npmjs.com/package/dsh-readkit)
[![dsh](https://img.shields.io/badge/DSH-plugin-5BE7F0.svg)](https://github.com/deepseek-ai/deepseek-harness)

把书变成**可检索的章节**，按费曼法陪你读——不是让 AI 把书读完讲给你听。

![dsh-readkit 演示：读一本书，查词，双向混读，看插图本](https://cdn.jsdelivr.net/gh/GIT121995/dsh-readkit@v0.4.0/demo/media/readkit-demo.zh.gif)

除了读原文，还可以让 Agent 在对话里把外文章节译成简体中文（原文 / 中外对照 / 纯中文翻译三模式），或把一章做成单文件自包含的插图本。学习层还可以在阅读器里按等级生成难词注释或中英混读，并用生词本、FSRS 复习和 Anki/CSV 导出管理词汇。

`dsh-readkit` 是 DeepSeek Harness 插件：提供 `readkit`、`readkit_pages`、`readkit_translate`、`readkit_illustrate` 四个模型工具、`readkit-translate` / `readkit-illustrate` 两个运行时技能，以及右侧栏「读书库」面板。学习层（查词/发音、生词本、FSRS 复习、难词注释和中英混读）复用 DSH 的 `llm` / `agentDefaultModel` / `textToSpeech` 服务，不另填 API Key。书库保存在本地磁盘，检索和阅读原文不经过模型、不占上下文；查词和生成只有在你点击时才调用模型。

## 安装

要求：DeepSeek Harness `0.3.0-rc.2`、Python 3.10+、`pnpm`（DSH 插件管理依赖）。

```sh
# 从 npm 安装
dsh plugin --profile web add dsh-readkit

# 或从 GitHub 安装
dsh plugin --profile web add git+https://github.com/GIT121995/dsh-readkit.git

# 安装 readkit 的 Python 依赖
pip install pymupdf python-docx beautifulsoup4

# 扫描版 PDF 推荐：RapidOCR，高精度跨平台 OCR 引擎
pip install rapidocr onnxruntime

# 可选：macOS 系统 OCR（Apple Vision，经 PyObjC）
pip install pyobjc-framework-Vision pyobjc-framework-Quartz

# 可选备选引擎：Tesseract（用系统包管理器安装，例如 brew install tesseract tesseract-lang）
```

重启 `dsh web` 后，右侧栏出现「读书库」面板（学习层同样需要重启到新的 Host/客户端进程后生效）。插件自带 `readkit/` 引擎；默认书库在 `readkit/library/`，可以用配置里的 `root` / `library` 指向自己的目录。

通过 npm 安装时，插件包目录可能随升级被替换，建议把 `library` 配置到独立目录（例如 `D:\books\library`），避免书库和阅读进度丢失。

## 提供的工具

**`readkit`** — 一个工具，八种动作：

| action | 作用 |
|---|---|
| `ingest` | 把 PDF / EPUB / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2 入库并切章 |
| `toc` / `stat` | 列章节与来源页码（PDF 书签章节）、看字数与 token 估算 |
| `search` | 全书正则检索，返回**原文 + 所在章节 + 行号** |
| `show` | 打印一章（默认截断 8000 字）；可选 `lang: "zh"` 读该章就绪译文，没有译文时报错而不是回退原文 |
| `progress` / `next` | 读到哪了、下一章是哪章 |
| `feynman` | 生成费曼讲稿模板（三条禁令 + 验收判据） |

**`readkit_pages`** — 把 PDF 页面渲染成 PNG，返回图片的绝对路径，由多模态模型直接看图转录。这条看图路径仍然保留（能保住表格、目录层级、版式）；同时 `ingest` 也会对扫描版 PDF 自动做 OCR。

**PDF 支持** — 文字型 PDF 用 PyMuPDF 文本层提取；有书签/目录时按书签层级切章（取最浅且至少含 2 条有效书签的层级，若该层单章覆盖全书 ≥50% 页数则自动下钻到更深层级），同一页开始的书签合并为一章并保留全部标题；无可用书签时先按文本字号/字体大小识别标题切章（过滤页眉页脚与页码），再回退到原有标题/长度切章。书签或字号切出的章节记录 1 基物理页范围（如 `12-30`），可在目录、阅读器顶部和 `readkit toc` 看到来源页码；双栏页面按先左栏、后右栏整理。

扫描版 PDF 在入库时会自动 OCR。可用环境变量 `READKIT_OCR_ENGINE` 选择引擎（默认 `auto`）：Windows 的 `auto` 顺序为 `rapidocr,windows,tesseract`；macOS 为 `vision,rapidocr,tesseract`；其他系统为 `rapidocr,tesseract`。RapidOCR 是推荐的高精度跨平台引擎（`pip install rapidocr onnxruntime`）；Windows 内置 OCR（WinRT，经 Windows PowerShell 5.1 调用）只作为快速但准确率较低的备选；macOS 的 Apple Vision 走系统框架（`pip install pyobjc-framework-Vision pyobjc-framework-Quartz`）；Tesseract 可用系统包安装（例如 `brew install tesseract tesseract-lang`），`READKIT_TESSERACT_LANG` 可覆盖语言列表。`READKIT_OCR_ENGINE` 可以写单个引擎（`rapidocr|windows|vision|tesseract`），也可以写逗号分隔的优先级链（如 `rapidocr,tesseract`、`vision,rapidocr`）；不可用或失败的引擎按链回退，未知 token 会给出警告并忽略。`off`（以及 `none`/`0`）关闭 OCR，保持旧行为：0 章拒绝导入。RapidOCR 会在 CPU 上按页块并行识别，但大书仍可能耗时数分钟（63 页可能数分钟）；面板导入和 `readkit ingest` 最长允许 30 分钟（`IMPORT_TIMEOUT = 1_800_000` 毫秒）。OCR 结果记录在 `meta.extract.ocr`（`engine`、`pages`、`text_pages`、`chars`、`dpi`）；没有可用书签时按页切章，标题为「第 N 页」并保留来源页码。OCR 成功导入会给出 `OCR_USED` 提示。所有引擎都不可用、被关闭或没有识别到文字时保留原有警告（`meta.extract.ocr_error` 记录原因），`readkit_pages` 仍可渲染页面 PNG 交给多模态模型；只有 0 章时才以 `NO_TEXT` 明确失败并清理空书。

**`readkit_translate`** — 把外文章节译成简体中文，按段落对齐后落盘（参数：`action`、`book`、`chapter`、`file`、`glossaryFile`）：

| action | 作用 |
|---|---|
| `init` | 读取源章、写 draft 记录，返回源文件、段落数、哈希、术语表与已有译文信息 |
| `publish` | 校验标题、段落数与空段后写入译文并更新 manifest；可同时用 `glossaryFile` 更新术语表 |
| `list` | 列出各章译文状态、段落数与 `stale`（原章变化后为 true） |

**`readkit_illustrate`** — 把一章做成单文件 HTML 插图本，版本化落盘（参数：`action`、`book`、`chapter`、`edition`、`file`、`title`、`mode`、`style`、`figures`）：

| action | 作用 |
|---|---|
| `init` | 新建版本（`05-v1`、`05-v2`…），返回版本号、源文本类型与模板目录；`mode` 只接受 `story` / `explainer` |
| `publish` | 校验单文件 HTML 后写入 `index.html` 并置为就绪；`figures` 省略时统计 `<figure` 出现次数 |
| `list` | 列出所有版本（含 draft）及状态 |

两个工具调用内置引擎，返回与 `readkit.py` 一致的 JSON 文本。生成由 Agent 在普通对话中完成：新对话加载运行时技能 `readkit-translate` / `readkit-illustrate`，按技能与模板写暂存文件后调用 `publish`。

## 右侧栏「读书库」面板

刷新页面后，右侧栏出现「读书库」卡片。点开后：

- **书架**：每本书一行，显示 `已读/总章数` 和进度条；每本书右侧有**移除书籍**按钮，确认后删除书库内副本（含章节、译文、插图本、笔记、书签），**不会删除原始文件**
- **目录**：点书名展开章节，✅/⬜ 标已读，右侧是字数；PDF 书签章节并列显示来源页码（如「第 12-30 页」）
- **原文**：点章节直接在面板里读，**不经过模型、不占上下文、不花 token**；PDF 书签章节在阅读器顶部显示来源页码
- **上一章 / 下一章**：顶部和章尾都提供切换按钮，首尾章按钮自动禁用
- **书签**：阅读器中一键添加/移除当前章节书签（记录阅读位置）；目录视图列出书签，点击跳回对应章节和位置
- **全书搜索与跳转**：目录视图输入关键词检索全书，结果带章节、行号和上下文；点击结果直接打开对应章节并滚动高亮到匹配文字。章节文本在首次打开书后缓存在内存中，重复搜索只扫内存
- **返回目录定位**：点「← 目录」返回时，目录自动滚动到并高亮刚才读的章节
- **问问 AI**：在某一章点「问问 AI」，在当前工作区新建一个对话并发送“帮读这一章”的提示；新对话用 `readkit` 工具按需读取原文，不把整章塞进提示
- **译文三模式**：章节有就绪且段落对齐的译文后，阅读器出现「原文 / 中外对照 / 纯中文翻译」切换；对照逐段成对，纯中文只显示译文。段落数对不上时不提供对照并给出提示，原文变化导致译文过期时也会提示
- **译成中文**：外文章节没有译文时显示该按钮，沿用「问问 AI」的新对话机制，提示里带 `readkit-translate`、书目录和章号；生成完成后点刷新查看译文
- **插图本**：没有插图本时显示「做成插图本」，已有就绪版本时显示「看插图本」。已有版本在面板内用带 `sandbox` 的 iframe 只读展示，也可在新标签页打开；目录会标记已有插图本的章节
- **刷新**：新对话生成完成后点刷新按钮，重新拉取章节译文与插图本列表
- **添加书籍**：点面板右上角「添加书籍」，选择本地 EPUB / PDF / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2（≤ 50 MB）
  - Host 端保存临时文件并调用 `readkit.py ingest`，成功后自动刷新书架、展开新书
  - 导入失败和扫描版 PDF 等提示按界面语言显示在面板里
  - 扫描版/纯图片 PDF 会自动 OCR；OCR 成功时导入提示里带 `OCR_USED`。只有切出 0 章（OCR 不可用、被关闭或未识别到文字）时才返回明确错误（`NO_TEXT`）并清理刚创建的空书目录，不会在书架留下 0 章书；仍可先用 `readkit_pages` 或 `render` 渲染页面，转录成 Markdown 后再导入
  - 同名书再次导入会覆盖原有章节

书架、目录和原文来自只读接口 `GET /readkit/api/{books,book,chapter}`，直接读 `library/` 下的文件。全书搜索走 `GET /readkit/api/search?id=<书名>&q=<关键词>`，书签走 `GET / POST / DELETE /readkit/api/bookmarks`，书签保存在 `<library>/.readkit/bookmarks.json`。添加书籍走 `POST /readkit/api/import?name=<文件名>`，移除书籍走 `POST / DELETE /readkit/api/remove?id=<书名>`；两者都需要当前 Web 登录态。

面板仍以“看和翻”为主；学习层的查词和生成只有在你明确点击时才调用 DSH 模型；讲解、判卷、出题仍然留在对话里。

译文与插图本都是派生文件。**书签和搜索始终按原文定位**：译文阅读模式下不显示书签按钮，点击搜索命中会切回原文模式高亮；原文与 `chapters/` 永不被改动。

## 译文与插图本

### 工作流

在面板点「译成中文」/「做成插图本」，或直接在对话里说“把第 5 章译成中文”“把第 5 章做成插图本”。生成由 Agent 在普通对话中完成：

1. **读正文**：`readkit` 的 `show` 读原章；读就绪译文用 `lang: "zh"`（CLI：`show ... --lang zh`）。大章调大 `head` 读全。
2. **翻译**（外文章节）：`readkit_translate` 的 `init` 取源文件、段落数与术语表；在工作区写暂存 Markdown（首行 `# 中文标题`，正文块与原文段落一一对应）；`publish` 校验段落对齐后落盘。术语表通过 `publish` 的 `glossaryFile` 更新。
3. **插图本**：外文先用 `readkit-translate` 技能译好并发布（没有译文时 `illustrate init` 会报错）；`readkit_illustrate` 的 `init` 返回 `edition`、`textLang`、`sourceFile` 与 `templateDir`；按 `page.html` / `example.html` / `components.md` 在工作区写单文件 HTML（`story` 或 `explainer`），`publish` 校验后落盘。
4. 回到面板点**刷新**即可查看。重复做插图本会得到新版本（`05-v2`…），不覆盖旧版本。

### 存储结构

```text
library/<书名>/
  00_meta.json
  chapters/                         # 原文，永不改动
  translations/
    zh/
      00_translation.json           # manifest：status、titleZh、blocks、sourceHash、translationHash…
      _glossary.md                  # 可选术语表
      05_<章节名>.md                 # 与源章节同名的译文
  illustrated/
    05-v1/
      index.html                    # 单文件插图本
      meta.json                     # edition、title、mode、style、textSource、sourceHash、chapterHash、status、figures…
    05-v2/ …
```

### 接口与安全

- 章节接口 `GET /readkit/api/chapter`：保留 `{no,title,chars,text}`，新增 `language`、`blocks`、`translation`；`translation` 含 `title`、`status`、`blocks`、`aligned`、`stale` 等，缺失或损坏时为 `null`。
- 插图本接口：`GET /readkit/api/illustrated?id=<书名>` 列出就绪版本与查看 URL；`GET /readkit/editions?id=<书名>&edition=<版本>` 只读返回 HTML，响应带 `Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`，拒绝路径穿越、草稿版本与非法输入。
- 译文发布校验：文件存在、首行有标题、译文块数等于当前原文块数、全部块非空；失败不会覆盖已有就绪译文或记录。
- 插图本发布校验：非空、≤ 8 MiB、含 `<html`；禁止 `<script`、`javascript:`、`<iframe`、`<object`、`<embed`；禁止外部 `src`/`href`（`http(s)://` 或 `//`）与 CSS `@import`。失败不写 `index.html`、不置就绪，旧版本不受影响。
- 生成的 HTML 视为不可信内容：只读路由带 CSP，面板内用 `sandbox` iframe 展示；脚本本身也会被发布校验拒绝。
- 两个新工具与 `readkit` 一样只调用本地 `readkit.py`；书库只读接口拒绝路径穿越，不会读取书库外文件。

### 技能与模板

- `readkit-translate` 技能：`readkit/translate/SKILL.md`（何时用、流程、段落对齐与术语表、失败重试与汇报）。
- `readkit-illustrate` 技能：`readkit/illustrate/SKILL.md`（`story` / `explainer`、模板用法、视觉一致性与安全边界）。
- 模板套件：`readkit/illustrate/templates/page.html`（骨架）、`example.html`（原创完整示例）、`components.md`（SVG 与版式组件）。
- 两个技能在插件加载时注册到 DSH 技能服务，新对话可按技能名加载。
- 运行时加载英文 `SKILL.en.md`；中文参考保留在 `SKILL.md`。

## 学习层：查词、发音与学习阅读

读书库吸收了本地混读插件的学习闭环，并把“难词注释 / 中英混读”做成面板内的学习阅读模式。**不新增模型工具或技能**（仍是上面的 4 个工具、2 个技能）；模型和语音复用 DSH Host 的服务，**不需要另填 API Key**，也不读取 mixread 的 key 或启动它的服务。

学习层提示词为英文优先；释义与难词注释跟随界面语言（中文界面为中文，其余界面为英文）。中英混读可选两个方向：中文底本+英文替换（默认），或英文底本+中文替换（使用英文原章）。

### 查词、发音、生词本与复习

- **查词**：在原文 `<pre>` 中双击/选中一个英文词或短语，或在学习视图点标记，弹出词卡：音标、词性、释义（跟随界面语言）、例句、例句释义、口诀。查词结果按单词小写和解释语言缓存，同一个词在同一种语言下不重复调用模型；可在词卡里把词加入生词本。
- **发音**：优先调用 DSH Host 的 `textToSpeech` 服务，把 PCM 包装为 WAV 并缓存到 `<library>/.readkit/tts/`；服务不可用、未就绪或合成失败时自动回退浏览器 `speechSynthesis`（完全失败时不阻断查词）。
- **生词本**：查词时可一键收藏；按英文词去重，支持删除、持久化与导出。保存时记录来源书/章、原句和例句。
- **FSRS-4.5 复习**：面板内“复习”按到期时间列出最多 30 张卡，正面用例句挖空目标词（不直接显示答案），点“显示答案”后显示英文、保存时的释义（跟随查词时的解释语言）、例句、口诀和四档评分（重来/困难/一般/简单）及间隔预览；统计到期数、新词数和下一到期时间。首次评分 1 也计一次 lapse（相对 mixread 的简化差异）。
- **导出**：生词本可导出 Anki（`#separator:tab`、`#html:true`、`#deck:readkit 生词`）和 CSV；均带 UTF-8 BOM，字段做 HTML/CSV 转义。CSV 中以 `=`、`+`、`-`、`@` 开头的字段会自动加 `'` 前缀，避免被电子表格当作公式执行。导出只读，不调用模型。
- **生词/复习入口**：面板顶部常驻“生词本 / 复习”按钮，关闭后回到原来的书架/章节/阅读位置。旧书签与搜索仍只按原文定位，不会被学习数据改写。

### 难词注释与中英混读

在章节阅读器点“学习”打开：

- **难词注释**（英文原书）：按所选等级只给超纲词/短语加标记：中文界面用 `[[原词|中文释义]]`，其余界面用 `[[原词|English gloss]]`；原文一字不改；Host 会校验去掉标记后与原文逐字一致，不合格的块回退为原文块并提示。
- **中混英**：中文底本；优先使用本章就绪的中文译文，没有就绪译文时若是中文原书则用原书；不修改原文或译文文件；按等级与替换比例把部分中文实词替换为 `[[English|原中文]]`；还原标记后必须与底本中文逐字一致。英文原书没有中文译文时需先翻译。
- **英混中**：英文原章底本（不使用中文译文）；按所选等级与比例把部分英文实词替换为中文，标记为 `[[中文|original English]]`；还原标记后必须与英文底本逐字一致。中文原章没有英文底本，不提供该方向；两种底本都可用时两个方向都可选，默认中混英。
- **等级与比例**：等级 A2（入门）/ B1（进阶）/ B2（中高）/ C1（高级）/ 高考 / 四级 / 六级 / 考研，默认 B1；混读比例 5%–30%，默认 12%，两个混读方向都使用（注释忽略比例）。
- **缓存与失败处理**：模型按源文件内容哈希缓存结果（原文/译文变了自动失效）；难词注释结果再按解释语言区分缓存，混读结果按方向区分缓存；按约 1500 字分组、组间并发最多 2、每组最多重试 2 次。模型输出漂移、格式不对或没有替换时，校验失败的块回退底本；混读整章 0 替换则报错且不缓存。部分回退会在界面显示警告。
- **只有点击才生成**：打开学习视图只读取配置；只有点“生成”才调用模型。查词同样只由双击/点击触发。

### 数据、接口与安全

- 学习数据只写 `<library>/.readkit/`（`<library>` 是书库根目录，与各书目录并列；不写进书目录，也不动 `chapters/`、`translations/`、`illustrated/`）：`learning.json`（生词与 FSRS 状态）、`learning-cache.json`（查词/生成缓存与 TTS 索引）、`tts/<sha256>.wav`。旧 `bookmarks.json` 和旧书签不受影响；原文不改。
- 新 HTTP 接口：`GET/POST/DELETE /readkit/api/learning`，用 `action=config|lookup|vocab|review|generate|tts|export` 分发；不改变 `/readkit/api` 的旧接口。
- 校验与安全：拒绝路径穿越、非法书章、非法方法、非法输入和超大请求体；模型输出只当文本渲染（不执行其中的 HTML/脚本），导出做转义并对 CSV 公式注入加前缀防护；不把上游模型/语音服务的原始错误文本返回浏览器，避免凭据或内部堆栈泄露；服务缺失时插件仍能加载。
- 并发安全：生词/复习/缓存写采用进程内按文件串行化加临时文件重命名，避免并发请求丢更新。
- 生词数据 fail-closed：`learning.json` 缺失时视为空生词本；已存在但损坏或读取失败时返回错误并保留原文件，不会在一次新增词时用空数据覆盖旧生词；缓存解析损坏可安全重建。

### DSH 服务依赖与验证状态

- **模型**：使用 DSH Host 可选服务 `llm` 的 `llm.stream`，provider/model 取自 `agentDefaultModel.currentSelection()`；调用前通过 `resolveModelInfo` 读取模型元数据并选择最低支持的推理强度（DeepSeek 为 `off`），避免默认 high 推理占满输出上限而拿不到正文。不把 llm/agentDefaultModel 加入必需 inject；没有服务时 config 显示不可用，查词/生成给出清晰错误。模型调用成本计入 DSH 的模型用量/计费；插件不另配密钥，也不直接调用外部模型 HTTP。
- **语音**：使用 DSH Host 可选服务 `textToSpeech` 的 snapshot/resolve/synthesize；provider 需要 ready，仅接受 pcm-s16le 并在 Host 包装 WAV；不可用时回退浏览器 speechSynthesis。
- **验证状态与限制**：Host 代码更新需在 DSH 中重新应用本插件（Plugin Manager 或重启 `dsh web`）后才会生效；只刷新浏览器只会加载新的客户端脚本。本实例已重新应用插件并验证真实 `llm`（deepseek-official / deepseek-flash）查词与真实章节中英混读生成成功；当前实例未提供 `textToSpeech` 服务，发音回退浏览器 speechSynthesis。其余验收使用与 DSH 服务契约一致的测试替身（假 llm/agentDefaultModel/textToSpeech），在本地演示书库上跑通学习层，不用测试替身访问真实网络。

## 配置

```yaml
- id: readkit
  name: dsh-readkit
  config:
    python: python
    # root: D:\books\readkit-engine   # 含 readkit.py 的目录；默认是插件自带的 readkit/
    # library: D:\books\library        # 默认 <root>/library
```

- `root`：含 `readkit.py` 的目录；默认是插件包内的 `readkit/`
- `python`：Python 解释器名或绝对路径，默认 `python`
- `library`：书库目录；默认 `<root>/library`

## 命令行引擎

插件内置的 `readkit.py` 也可以单独使用，完整命令和输出结构见 [readkit/README.zh.md](readkit/README.zh.md)；读书协议见 [readkit/STUDY.zh.md](readkit/STUDY.zh.md)；译文与插图本技能见 [readkit/translate/SKILL.md](readkit/translate/SKILL.md)、[readkit/illustrate/SKILL.md](readkit/illustrate/SKILL.md)。

常用命令：

```powershell
python readkit/readkit.py ingest "C:\path\to\book.epub"
python readkit/readkit.py next library/书名
python readkit/readkit.py show library/书名 5
python readkit/readkit.py search library/书名 "关键词"
python readkit/readkit.py show library/书名 5 --lang zh
python readkit/readkit.py feynman library/书名 5
python readkit/readkit.py render "扫描版.pdf" --pages 1-14
```

译文与插图本：

```powershell
python readkit/readkit.py translate init    library/书名 5
python readkit/readkit.py translate publish library/书名 5 --file C:\path\to\zh-05.md
python readkit/readkit.py translate list    library/书名
python readkit/readkit.py illustrate init    library/书名 5 --mode story
python readkit/readkit.py illustrate publish library/书名 05-v1 --file C:\path\to\book-05.html
python readkit/readkit.py illustrate list    library/书名
```

新命令向 stdout 输出 JSON。

## 设计约束

- **检索优先**：`search` 返回原文而不是摘要，因为摘要会衰减、原文不会。
- **一次一章**：`show` 默认截断，避免把整本书塞进上下文导致后半段质量下降。
- **文件系统是书架**：章节落盘在 `library/<书名>/chapters/`，新会话读 `INDEX.md` 就能接着读。
- **派生文件不动原文**：译文与插图本分别落在 `translations/` 与 `illustrated/`，原文 `chapters/` 永远只读；书签、搜索仍按原文定位。

## 限制

- 插件只负责调用本地 `readkit.py`；工具本身不含解析逻辑，`root` 配错会直接报错。
- 扫描版 PDF 会自动 OCR，但识别结果可能有少量错误；需要保留版式或表格时仍可用 `readkit_pages` 渲染页面 PNG 交给模型逐页看图，页数多时按需选页（`pages` 参数），不要整本渲染。
- 加密 PDF、纯图片 DOCX 可能提取不到文字，`ingest` 会给出警告。
- 译文与插图本目前只支持单章、简体中文（`zh`）；没有整本批量、PDF 导出或生图 API。
- 译文/插图本的生成在「新对话」里进行：面板只发起对话，不轮询结果，完成后需要点刷新；模型调用成本计入该对话。学习层的查词/注释/混读则通过 DSH Host 的模型服务在点击时直接调用，成本计入 DSH 模型用量，没有自动重试；插件不读取外部 API Key。
- 原文变化（重新入库或手动编辑）后译文/插图本会被判定为过期（`stale`），需要重译或重做并重新发布；插图本每次重新生成开新版本，旧版本保留。
- 书签与搜索仍按原文定位；译文模式下不显示书签按钮，搜索命中会切回原文模式。
- 学习层只支持单章：难词注释和英混中需要非中文原章；中混英需要本章就绪中文译文或中文原书；不预生成、不后台轮询，生成和查词都只在用户操作时发生。真实 DSH 模型已验证；`textToSpeech` 不可用时回退浏览器语音；自动化验收使用契约替身。
- 书库 GET 接口只读且不允许路径穿越；上传接口要求 Web 登录态，文件名只保留 basename、扩展名走白名单，临时文件保存在 `root/.imports/` 并在入库后清理。学习层新增的写接口只写 `<library>/.readkit/`，同样不允许路径穿越和非法输入。
- 服务默认只监听 `127.0.0.1`；如果把 host 改成局域网地址，这些接口也会一起暴露。
- 插件依赖本机 `python`（Python 3.10+）和 `pymupdf`、`python-docx`、`beautifulsoup4`；扫描版 PDF 推荐 `rapidocr` + `onnxruntime`，Windows 内置 OCR、Tesseract 和 macOS Apple Vision（`pyobjc-framework-Vision` + `pyobjc-framework-Quartz`）为可选引擎/备选。

## License

本项目采用 **MITNC-1.0（MIT + NO CLAUDE）**，source-available（非 OSI 开源许可）。详见 [LICENSE](LICENSE)，背景见 [the-shop/mitnc](https://github.com/the-shop/mitnc)。
