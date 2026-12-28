# dsh-readkit · 读书工具

**简体中文** | [English](README.md)

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-readkit.svg)](https://www.npmjs.com/package/dsh-readkit)
[![dsh](https://img.shields.io/badge/DSH-plugin-5BE7F0.svg)](https://github.com/deepseek-ai/deepseek-harness)

把书变成**可检索的章节**，按费曼法陪你读——不是让 AI 把书读完讲给你听。

![dsh-readkit 演示：打开读书库，切换外观主题，查词、混读并查看插图本](https://cdn.jsdelivr.net/gh/GIT121995/dsh-readkit@v0.5.2/demo/media/readkit-demo.zh.gif)

除了读原文，你可以在同一个「读书库」面板里直接译成中文（原文 / 中外对照 / 纯中文）、做成插图本、就当前章节问问 AI；阅读器提供原文、中外对照、纯中文、中混英、英混中、难词注释六个一级阅读模式，纸感衬线版式，顶栏「外观」可切换纸黄（默认）/ 白色 / 夜间 / 绿色背景并调节字号与段落间距，还可一键进入沉浸式全屏。也可以在对话里让 Agent 用技能完成翻译或插图本。学习层还可以在阅读器里按等级生成难词注释或中英混读，并用生词本、FSRS 复习和 Anki/CSV 导出管理词汇。

`dsh-readkit` 是 DeepSeek Harness 插件：提供 `readkit`、`readkit_pages`、`readkit_translate`、`readkit_illustrate` 四个模型工具、`readkit-translate` / `readkit-illustrate` 两个运行时技能，以及右侧栏「读书库」面板。面板内的翻译、插图本和「问问 AI」都在同一面板里直接复用 DSH 的默认模型服务，不新建会话。学习层（查词/发音、生词本、FSRS 复习、难词注释和中英混读）复用 DSH 的 `llm` / `agentDefaultModel` / `textToSpeech` 服务，不另填 API Key。书库保存在本地磁盘，检索和阅读原文不经过模型、不占上下文；查词、提问、翻译、插图本和学习生成只有在你点击时才调用模型。

## 安装

基础环境为 DeepSeek Harness `0.3.0-rc.2` 与 DSH 插件管理所需的 `pnpm`。

以下要求适用于 `0.7.0` 和 `0.7.1-rc.1`。使用 0.6.0 时，文本导入仍需 Python。

**0.7.1 候选版**　连续滚动时每隔约 1.5 秒保存进度，停滚后仍在约 250 毫秒时保存。切换已对齐的原文、对照和中文译文时保留阅读段落，空白学习页不会覆盖正文位置。异常退出仍可能丢失最后一次保存后的滚动。遇到多窗口冲突时先保留草稿，再刷新旧窗口核对进度。

- **不需要 Python**　面板与 Agent 导入 TXT、MD、Markdown 和常规 UTF-8 HTML、EPUB、DOCX，阅读已有书籍、目录、统计、普通关键词搜索、进度、下一章、生成费曼讲稿和离线复述。文本导入按 UTF-8、GB18030、Big5 顺序尝试解码。都失败时请先转换为 UTF-8，避免静默丢字。
- **Agent 搜索**　也能在本地处理 `山谷|溪流` 这样的多选词和 `C\+\+` 这样的转义元字符。每个词可带行首或行尾限定，如 `^山谷$|溪流$`，也支持一层外部分组，如 `^(山谷|溪流)$` 或 `(?:山谷|溪流)$`。分组两侧可以有固定文本，如 `^第(5|12|三)章$`，此时行首行尾限定只能写在分组外。此类表达式限可打印 ASCII 与 U+4E00–U+9FFF 汉字，最多 16 个非空词，含转义符共 512 字符以内。单个方括号字符集（如 `^[山河]`）也可本地匹配，限 16 个 ASCII 字母、数字或上述汉字，可带行首和行尾限定及前后字面文本。也支持单个范围 `[A-Z]`、`[a-z]` 或 `[0-9]`，如 `^第[0-9]章$`。也支持 `[1-9]` 等升序数字子范围。同一字符集内可组合最多三个上述范围，末尾可加下划线，例如 `[A-Za-z0-9_]`。字符集可带 1～8 次的固定或有界重复，如 `^第[0-9]{1,3}章$`。面板搜索仍按字面匹配。
- **兼容范围**　Node.js 读取普通 ZIP 中的 EPUB 书脊与 DOCX 段落、标题和简单表格，支持列跨度一致的纵向合并。可本地解析 HTML 4 实体、可打印 ASCII 标点，以及 `&Integral;`、`&check;`、`&OpenCurlyQuote;` 等常用 HTML 5 出版符号。支持常见 Word 内容控件。EPUB 正文全是短页时按书脊顺序保留非空正文。文本框、部分修订、嵌套表格、不规则合并和其他未支持的实体可能需要 Python。压缩包中读取的条目解压后合计最多 32 MiB，兼容路径按全包声明的解压大小检查。损坏、加密、ZIP64 和无法解码的文档可能直接报错。
- **仍需 Python 3.10+**　其他格式入库、PDF 渲染、OCR、其他 Agent 正则检索、独立 CLI（含备份恢复）。按所用格式安装对应依赖。
- **翻译与插图**　面板和 Agent 通过 Node.js 初始化、校验、发布和恢复，生成仍使用宿主模型。`readkit_translate` 和 `readkit_illustrate` 的 `list` 返回 JSON，含草稿。插图优先使用已就绪的中文译文，否则需要中文原文。
- **PDF 导入**　每个插件实例的面板与 Agent 共享 1 个执行名额和 4 个等待名额，30 分钟超时包含等待。PyMuPDF 先提取文字层，整本判为扫描版才尝试可选 OCR。混合文档中的纯图片页可能缺字。面板上传完成后自动打开原页，可翻页、跳页、放大，已识别的页可切换为文字。排队期间也可预览。识别文字未经最终清理，整书完成后才可搜索和按章阅读。
- **继续导入**　保持 DSH 运行即可关闭面板。重开书架查看进度，遇到失败或中断时点“继续导入”，同一引擎可复用已完成页。上传的 PDF、预览和识别进度暂存在书库的 `.readkit/imports/`。完成后点“关闭预览”释放这些文件，正式章节保留。失败时点“丢弃”会清除暂存和进度。Agent 与 CLI 仍等待导入完成。

**首次安装前**　准备一个位于插件目录之外的书库目录。已有书库请先按下方步骤备份，确认副本可恢复后再升级或重装。以下安装命令任选其一，npm 默认安装已发布版本，安装后请核对实际版本。

```sh
# 从 npm 安装
dsh plugin --profile web add dsh-readkit

# 或从 GitHub 安装
dsh plugin --profile web add git+https://github.com/GIT121995/dsh-readkit.git

# 只读纯文本可跳过以下步骤，其他格式按需安装
pip install pymupdf python-docx beautifulsoup4 lxml

# 扫描版 PDF 推荐：RapidOCR，高精度跨平台 OCR 引擎
pip install rapidocr onnxruntime

# 可选：macOS 系统 OCR（Apple Vision，经 PyObjC）
pip install pyobjc-framework-Vision pyobjc-framework-Quartz

# 可选备选引擎：Tesseract（用系统包管理器安装，例如 brew install tesseract tesseract-lang）
```

重启 `dsh web` 后，在任意对话的输入框下方点「读书库」即可在右侧栏打开面板（学习层同样需要重启到新的 Host/客户端进程后生效）。插件自带 `readkit/` 引擎；默认书库在 `readkit/library/`，可以用配置里的 `root` / `library` 指向自己的目录。

通过 npm 安装时，插件包目录可能随升级被替换，建议把 `library` 配置到独立目录（例如 `D:\books\library`），避免书库和阅读进度丢失。

### 首次启动与常见问题

**如何指定书库？** 关闭 DSH，编辑 Web 配置目录下的 `cordis.patch.yml`。没有该文件时可按下面的示例创建。已有 `id: readkit` 时只修改其 `config.library`，没有时向列表追加这一项。保留其他配置，不要编辑插件安装目录内的同名文件。

```yaml
- id: readkit
  config:
    library: "D:/books/library"
```

把路径换成实际书库绝对路径，再重启 `dsh web`。`root` 默认指向随包的 `readkit` 引擎目录，`python` 默认是 `python`。只切换书库时无需改动这两项。

- **书架为空？** 新库首次启动为空属正常。已有书库请选包含各本书目录的上级目录，书目录内应有 `00_meta.json`。切换后重启 `dsh web`。不要把备份根目录当作书库，先按下方说明恢复。
- **预览能打开，为什么还搜不到正文？** 扫描件须等整本识别完成才能全文搜索。混排 PDF 的纯图片页、竖排文字及复杂分栏可能提取不全，请对照原页。
- **保存冲突怎么办？** 先保留未提交内容，再刷新过期窗口。遇到恢复冲突时停止写入，保留整库和隐藏目录，勿直接删除日志。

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

扫描版 PDF 在入库时会自动 OCR。可用环境变量 `READKIT_OCR_ENGINE` 选择引擎（默认 `auto`）：Windows 的 `auto` 顺序为 `rapidocr,windows,tesseract`；macOS 为 `vision,rapidocr,tesseract`；其他系统为 `rapidocr,tesseract`。RapidOCR 是推荐的高精度跨平台引擎（`pip install rapidocr onnxruntime`）；Windows 内置 OCR（WinRT，经 Windows PowerShell 5.1 调用）只作为快速但准确率较低的备选；macOS 的 Apple Vision 走系统框架（`pip install pyobjc-framework-Vision pyobjc-framework-Quartz`）；Tesseract 可用系统包安装（例如 `brew install tesseract tesseract-lang`），`READKIT_TESSERACT_LANG` 可覆盖语言列表。`READKIT_OCR_ENGINE` 可以写单个引擎（`rapidocr|windows|vision|tesseract`），也可以写逗号分隔的优先级链（如 `rapidocr,tesseract`、`vision,rapidocr`）；不可用或失败的引擎按链回退，未知 token 会给出警告并忽略。`off`（以及 `none`/`0`）关闭 OCR，保持旧行为：0 章拒绝导入。RapidOCR 在单进程内逐页复用一个引擎，ONNX 算子内线程最多 2 个。长扫描件可能耗时数分钟。面板和 Agent 导入限时 30 分钟，含排队时间。OCR 结果记录在 `meta.extract.ocr`（`engine`、`pages`、`text_pages`、`chars`、`dpi`）；没有可用书签时按页切章，标题为「第 N 页」并保留来源页码。OCR 成功导入会给出 `OCR_USED` 提示。所有引擎都不可用、被关闭或没有识别到文字时保留原有警告（`meta.extract.ocr_error` 记录原因），`readkit_pages` 仍可渲染页面 PNG 交给多模态模型；只有 0 章时才以 `NO_TEXT` 明确失败并清理空书。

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

两个工具调用内置引擎，返回与 `readkit.py` 一致的 JSON 文本。在对话里由 Agent 生成时，加载运行时技能 `readkit-translate` / `readkit-illustrate`，按技能与模板写暂存文件后调用 `publish`；在读书库面板点「译成中文」「做成插图本」则直接在面板内调用 DSH 默认模型并走同一套校验/落盘流程，不新建会话（见下文）。

## 右侧栏「读书库」面板

在任意对话的输入框下方点「读书库」按钮打开面板（插件同时把「读书库」注册为右侧栏标签类型）。书架、目录、阅读器、插图本、生词本、复习都在这一个面板内切换，不新建会话、不跳页。点开后：

- **单面板视图栈**：书架 → 目录 → 阅读器 → 插图本 / 生词本 / 复习 都在同一个面板里进出；顶部 slim bar 提供返回、章节切换、书签、阅读外观和沉浸入口，阅读器不再嵌在书行下面；360–520px 停靠宽度和全屏下书架/目录/阅读器/插图本/Ask 弹窗均无页面级横向溢出
- **继续阅读**：打开过章节后，书架上方显示最近一本书。点击可直接回到正文，返回时仍可查看目录。优先恢复段落和段内位置，无法匹配时按滚动比例恢复。搜索与书签跳转优先。
- **读完与笔记**：在章末点击“标记为读完”，再次点击可以撤销。书架进度条统计手动标记的章节，旁边单列有笔记的章节数。翻到章末不会自动标记。已有笔记、CLI 的 progress 和 Agent 的学习记录保持原有规则。
- **复述本章**。在阅读页点「复述」，用自己的话写下本章重点，点「保存这一版」。每版最多 4,000 个 UTF-16 代码单元。重新打开可接着修改，展开历史版本可对照旧稿。未保存的草稿只在当前面板内暂存。保存不调用模型，也不改变笔记或读完标记。
- **AI 核对原文**。仅点击核对时，插件才将当前复述和本章开头最多 200 段、合计最多 24,000 个 UTF-16 代码单元的原文交给 DSH 默认模型。截断时会提示。点击段号可展开原文。插件校验引文是否出现在该段，模型的解读仍需自行判断。反馈只在本次打开的复述窗口显示。
- 面板通过 `POST /readkit/api/retell`（`list`、`save`、`check`）读取版本、保存和核对。使用章节接口返回的 `sourceHash` 绑定原文，保存时用 `base` 指定已有版本数。原文或版本冲突返回 409。历史保存在 `<library>/<book>/.readkit/retell/<no>-<sourceHash>.json`，随离线备份恢复，移除书籍时一并删除。Agent 与 Python 命令保持兼容。
- **本地阅读记录**：DSH 插件将每本书的最近章节、段落位置、读完标记、阅读模式和混读设置写入 `<library>/.readkit/reading.json`。换端口、清空浏览器缓存或恢复离线书库备份后，仍可从书库继续阅读。浏览器暂存待写入的更改，旧开发版仅存于浏览器的记录在下次打开对应书籍时迁入书库。两个窗口同时修改同一本书时，较旧的窗口会提示刷新。无需额外启动服务或注册账号。
- **书架**：每本书一行，显示 `已读/总章数` 和进度条；每本书右侧有**移除书籍**按钮，确认后删除书库内副本（含章节、译文、插图本、笔记、书签），**不会删除原始文件**
- **目录**：点书名展开章节，✅/⬜ 标已读，右侧是字数；PDF 书签章节并列显示来源页码（如「第 12-30 页」）
- **原文**：点章节直接在面板里读，**不经过模型、不占上下文、不花 token**；PDF 书签章节在阅读器顶部显示来源页码
- **上一章 / 下一章**：顶部和章尾都提供切换按钮，首尾章按钮自动禁用
- **书签**：阅读器中一键添加/移除当前章节书签（记录阅读位置）；目录视图列出书签，点击跳回对应章节和位置
- **全书搜索与跳转**：目录视图输入关键词检索全书，结果带章节、行号和上下文；点击结果直接打开对应章节并滚动高亮到匹配文字。最多缓存最近搜索的 3 本书，正文和行索引的合计估算上限为 8 MiB。超过预算的书分批搜索，下次按需重读。每次搜索都检查章节的文件标识、大小和时间戳，识别到变动时重新读取对应章节。书架只在内存中缓存目录摘要和讲稿完成状态，打开时重新读取进度。
- **返回目录定位**：点「← 目录」返回时，目录自动滚动到并高亮刚才读的章节
- **六种阅读模式**：阅读器顶部的一级模式栏提供「原文 / 中外对照 / 纯中文 / 中混英 / 英混中 / 难词注释」；不可用的模式会禁用并说明原因（例如英文原章没有译文时，中外对照、纯中文、中混英会提示先译成中文；中文原章只开放原文与中混英）。有就绪且段落对齐的译文才启用对照/纯中文；段落数对不上时不提供对照并给出提示，原文变化导致译文过期时也会提示
- **阅读外观与排版**：顶栏「外观」按钮提供纸黄（默认）、白色、夜间、绿色四套背景；切换时整个面板（顶栏、模式栏、动作区、弹层）与阅读纸面一起跟随，宿主暗色且尚未手动选择时自动用夜间。可调 5 档字号与 5 档段落间距，选择保存在本机。正文按源文件的空行分段（兼容 CRLF），不会再把整章挤成一段；极短句可能按源文件的块各自成段
- **顶部动作区**：模式栏下方固定一行「问问 AI」「做成插图本 / 看插图本」和刷新；正文滚动时也一直可见，360/520px 与沉浸模式均保留（沉浸时隐藏刷新）
- **译成中文**：只在外文章节没有就绪译文（或译文已过期需要重译）时单独出现在正文上方（不与模式按钮挤在一排）；点击后在面板内启动翻译任务，显示阶段、段落进度和取消按钮，完成后自动刷新并切到译文模式。它走 `translate init → 模型分块翻译 → translate publish`，全程不新建会话
- **插图本**：顶部动作区在没有插图本时显示「做成插图本」，已有就绪版本时显示「看插图本」；插图本以独立版本 HTML 在面板内 iframe 只读展示，不内嵌进正文段落。面板内生成走加速流水线：模板、CSS 和正文排版由插件固定，模型只产出风格规划与每幅单独的 SVG（封面 + 2–5 幅场景），最多 3 幅并行，失败只重试对应那一幅，最后经 `illustrate publish` 校验落盘；完成后直接在面板内打开新版本，不新建会话。已有版本也可在新标签页打开；目录会标记已有插图本的章节
- **问问 AI**：点击顶部动作区的「问问 AI」，会在面板内打开底部对话弹窗，不离开章节、不新建会话、不改 URL；弹窗自动用当前界面语言问“帮读这一章”，把当前章原文、就绪译文（以及选中的选段，若有）作为不可信书文数据交给模型，并以 SSE 流式显示回答（常用 Markdown 以标题/列表/粗体等安全元素渲染）。支持追问、停止、重试、清空和 Esc 关闭；关闭后阅读位置与模式不变。对话不持久化，离开阅读器即释放
- **沉浸阅读**：阅读器顶部的「沉浸阅读」按钮调用 DSH 右侧栏的全屏模式；保留 slim 章节栏、六种模式栏和顶部动作区，隐藏书签、刷新等无关 chrome。←/→ 翻章，输入或弹窗中不误触翻章，Esc 先关弹窗再退出；离开阅读器时自动退出全屏。整个阅读器始终是同一个面板
- **刷新**：面板内生成的译文/插图本会自动刷新；只有外部改动（例如在对话里让 Agent 生成）后才需要点刷新重新拉取
- **添加书籍**：点面板右上角「添加书籍」，选择本地 EPUB / PDF / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2（≤ 50 MB）
  - Host 在本地暂存文件。纯文本与常规 HTML、EPUB、DOCX 由 Node.js 入库，其他格式调用 `readkit.py ingest`。成功后自动刷新书架、展开新书
  - 导入失败和扫描版 PDF 等提示按界面语言显示在面板里
  - 扫描版/纯图片 PDF 会自动 OCR；OCR 成功时导入提示里带 `OCR_USED`。只有切出 0 章（OCR 不可用、被关闭或未识别到文字）时才返回明确错误（`NO_TEXT`），已有书籍不受影响，不会在书架留下 0 章书；仍可先用 `readkit_pages` 或 `render` 渲染页面，转录成 Markdown 后再导入
  - 同名书自动另存为《书名 (2)》《书名 (3)》等，旧版及其笔记、译文和学习记录保留。面板、Agent 和 CLI 都使用此策略。

书架、目录和原文来自只读接口 `GET /readkit/api/{books,book,chapter}`，直接读 `library/` 下的文件。全书搜索走 `GET /readkit/api/search?id=<书名>&q=<关键词>`，书签走 `GET / POST / DELETE /readkit/api/bookmarks`，书签保存在 `<library>/.readkit/bookmarks.json`。添加书籍走 `POST /readkit/api/import?name=<文件名>`，移除书籍走 `POST / DELETE /readkit/api/remove?id=<书名>`；两者都需要当前 Web 登录态。

阅读原文、翻页、搜索、查词不经过模型；翻译、插图本、问问 AI 和学习生成都只在你明确点击后，通过 Host 端复用 DSH 默认模型，不新建会话；讲解、判卷、出题仍然留在对话里。

译文与插图本都是派生文件。**书签和搜索始终按原文定位**：译文阅读模式下不显示书签按钮，点击搜索命中会切回原文模式高亮；原文与 `chapters/` 永不被改动。

## 译文与插图本

### 工作流

在面板点「译成中文」/「做成插图本」时，面板内直接完成整个流程，完成后自动刷新；如果要让 Agent 在对话里代做，或要做 `explainer` 插图本（面板内只支持 `story`），则按下面的 Agent 流程（也可以直接在对话里说“把第 5 章译成中文”“把第 5 章做成插图本”）：

1. **读正文**：`readkit` 的 `show` 读原章；读就绪译文用 `lang: "zh"`（CLI：`show ... --lang zh`）。大章调大 `head` 读全。
2. **翻译**（外文章节）：`readkit_translate` 的 `init` 取源文件、段落数与术语表；在工作区写暂存 Markdown（首行 `# 中文标题`，正文块与原文段落一一对应）；`publish` 校验段落对齐后落盘。术语表通过 `publish` 的 `glossaryFile` 更新。
3. **插图本**：外文先用 `readkit-translate` 技能译好并发布（没有译文时 `illustrate init` 会报错）；`readkit_illustrate` 的 `init` 返回 `edition`、`textLang`、`sourceFile` 与 `templateDir`；按 `page.html` / `example.html` / `components.md` 在工作区写单文件 HTML（`story` 或 `explainer`），`publish` 校验后落盘。
4. Agent 完成后回到面板，必要时点**刷新**查看。重复做插图本会得到新版本（`05-v2`…），不覆盖旧版本。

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

发布先保存旧文件，最后替换清单。中断后，面板仍可读取旧版。再次初始化译文或发布对应版本时会恢复或清理。新版插件和随包 CLI 通过书目录下的 `.edition-write-v1` 互斥，遇忙请稍后重试。不要并行使用旧版或其他设备写入同一本书。发生冲突请停写并保留完整书目录，含 `.publish-v1`。详见 `docs/host-api.zh.md`。

### 技能与模板

- `readkit-translate` 技能：`readkit/translate/SKILL.md`（何时用、流程、段落对齐与术语表、失败重试与汇报）。
- `readkit-illustrate` 技能：`readkit/illustrate/SKILL.md`（`story` / `explainer`、模板用法、视觉一致性与安全边界）。
- 模板套件：`readkit/illustrate/templates/page.html`（骨架）、`example.html`（原创完整示例）、`components.md`（SVG 与版式组件）。
- 两个技能在插件加载时注册到 DSH 技能服务，对话中可按技能名加载；面板内直接生成无需先加载技能。
- 运行时加载英文 `SKILL.en.md`；中文参考保留在 `SKILL.md`。

## 学习层：查词、发音与学习阅读

读书库吸收了本地混读插件的学习闭环，并把“难词注释 / 中英混读”做成面板内的学习阅读模式。**不新增模型工具或技能**（仍是上面的 4 个工具、2 个技能）；模型和语音复用 DSH Host 的服务，**不需要另填 API Key**，也不读取 mixread 的 key 或启动它的服务。

学习层提示词为英文优先；释义与难词注释跟随界面语言（中文界面为中文，其余界面为英文）。中英混读可选两个方向：中文底本+英文替换（默认），或英文底本+中文替换（使用英文原章）。

### 查词、发音、生词本与复习

- **查词**：在阅读器的原文正文中双击/选中一个英文词或短语，或在中混英/英混中/难词注释视图点标记，弹出词卡：音标、词性、释义（跟随界面语言）、例句、例句释义、口诀。查词结果按单词小写和解释语言缓存，同一个词在同一种语言下不重复调用模型；可在词卡里把词加入生词本。
- **发音**：优先调用 DSH Host 的 `textToSpeech` 服务，把 PCM 包装为 WAV 并缓存到 `<library>/.readkit/tts/`；服务不可用、未就绪或合成失败时自动回退浏览器 `speechSynthesis`（完全失败时不阻断查词）。
- **生词本**：查词时可一键收藏；按英文词去重，支持删除、持久化与导出。保存时记录来源书/章、原句和例句。
- **FSRS-4.5 复习**：面板内“复习”按到期时间列出最多 30 张卡，正面用例句挖空目标词（不直接显示答案），点“显示答案”后显示英文、保存时的释义（跟随查词时的解释语言）、例句、口诀和四档评分（重来/困难/一般/简单）及间隔预览；统计到期数、新词数和下一到期时间。首次评分 1 也计一次 lapse（相对 mixread 的简化差异）。
- **导出**：生词本可导出 Anki（`#separator:tab`、`#html:true`、`#deck:readkit 生词`）和 CSV；均带 UTF-8 BOM，字段做 HTML/CSV 转义。CSV 中以 `=`、`+`、`-`、`@` 开头的字段会自动加 `'` 前缀，避免被电子表格当作公式执行。导出只读，不调用模型。
- **生词/复习入口**：书架顶部的「生词本 / 复习」按钮打开同级视图，都在同一个面板内切换，返回书架；旧书签与搜索仍只按原文定位，不会被学习数据改写。

### 难词注释与中英混读

在章节阅读器的阅读模式栏直接选择「中混英 / 英混中 / 难词注释」打开（它们是一级按钮，不再藏在“学习”入口里）：

- **难词注释**（英文原书）：按所选等级只给超纲词/短语加标记：中文界面用 `[[原词|中文释义]]`，其余界面用 `[[原词|English gloss]]`；原文一字不改；Host 会校验去掉标记后与原文逐字一致，不合格的块回退为原文块并提示。
- **中混英**：中文底本；优先使用本章就绪的中文译文，没有就绪译文时若是中文原书则用原书；不修改原文或译文文件；按等级与替换比例把部分中文实词替换为 `[[English|原中文]]`；还原标记后必须与底本中文逐字一致。英文原书没有中文译文时需先翻译。
- **英混中**：英文原章底本（不使用中文译文）；按所选等级与比例把部分英文实词替换为中文，标记为 `[[中文|original English]]`；还原标记后必须与英文底本逐字一致。中文原章没有英文底本，不提供该方向；两种底本都可用时两个方向都可选，默认中混英。
- **等级与比例**：等级 A2（入门）/ B1（进阶）/ B2（中高）/ C1（高级）/ 高考 / 四级 / 六级 / 考研，默认 B1；混读比例 5%–30%，默认 12%，两个混读方向都使用（注释忽略比例）。
- **缓存与失败处理**：模型按源文件内容哈希缓存结果（原文/译文变了自动失效）；难词注释结果再按解释语言区分缓存，混读结果按方向区分缓存；按约 1500 字分组、组间并发最多 2、每组最多重试 2 次。模型输出漂移、格式不对或没有替换时，校验失败的块回退底本；混读整章 0 替换则报错且不缓存。部分回退会在界面显示警告。
- **只有点击才生成**：选择模式只读取配置和缓存，内容区显示生成入口；只有点「生成」才调用模型；切换等级/比例/方向不会自动重新生成。查词同样只由双击/点击触发。

生词和复习记录存入书库 `.readkit/learning.json`，生成缓存和语音索引存入 `learning-cache.json`，语音文件位于 `tts/`。这些文件均包含在本地书库备份中。

### DSH 服务依赖与验证状态

- **模型**：使用 DSH Host 可选服务 `llm` 的 `llm.stream`，provider/model 取自 `agentDefaultModel.currentSelection()`；调用前通过 `resolveModelInfo` 读取模型元数据并选择最低支持的推理强度（DeepSeek 为 `off`），避免默认 high 推理占满输出上限而拿不到正文。不把 llm/agentDefaultModel 加入必需 inject；没有服务时 config 显示不可用，查词/生成给出清晰错误。查词、学习生成以及面板内「问问 AI」/翻译/插图本都复用同一套可选服务；模型调用成本计入 DSH 的模型用量/计费；插件不另配密钥，也不直接调用外部模型 HTTP。
- **语音**：使用 DSH Host 可选服务 `textToSpeech` 的 snapshot/resolve/synthesize；provider 需要 ready，仅接受 pcm-s16le 并在 Host 包装 WAV；不可用时回退浏览器 speechSynthesis。
- **验证状态与限制**：Host 代码更新需在 DSH 中重新应用本插件（Plugin Manager 或重启 `dsh web`）后才会生效；只刷新浏览器只会加载新的客户端脚本。本实例已重新应用插件并验证真实 `llm`（deepseek-official / deepseek-flash）查词、章节中英混读和面板内「问问 AI」SSE 增量输出；还实测了阅读外观四套背景、字号/段距、顶部动作区和 CRLF 正文分段（浅色宿主，另通过 `body[data-ds-dark-theme]` 验证自动夜间）。当前实例未提供 `textToSpeech` 服务，发音回退浏览器 speechSynthesis。面板内翻译/插图本任务、360–520px 布局以及学习层其余链路使用与 DSH 服务契约一致的测试替身（假 llm/agentDefaultModel/textToSpeech）验收，翻译与插图本落盘走真实 `readkit.py`，不用测试替身访问真实网络。独立验收套件 `_readkit_onepanel_verify` 现为 77 项（static 11 / host 25 / ui 41），本轮全部通过。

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
- 翻译、插图本和「问问 AI」在面板内直接调用 DSH 默认模型，不新建会话；对话不持久化，翻译/插图本 job 只保存在 Host 进程内（完成后 30 分钟清理，Host 重启会丢失运行中的任务），完成后面板自动刷新。模型调用成本计入 DSH 模型用量；插件不读取外部 API Key。
- 面板内插图本只支持 `story` 模式，`explainer` 仍通过对话里的 `readkit-illustrate` 技能生成；每幅 SVG 由模型单独产生，质量取决于模型；某幅 SVG 校验失败只重试该幅，重试后仍失败则整个任务失败且不产生 ready 版本。
- 原文变化（重新入库或手动编辑）后译文/插图本会被判定为过期（`stale`），需要重译或重做并重新发布；插图本每次重新生成开新版本，旧版本保留。
- 书签与搜索仍按原文定位；译文模式下不显示书签按钮，搜索命中会切回原文模式。
- 阅读外观（背景、字号、段落间距）保存在当前浏览器的 localStorage 中，不随账号跨设备同步；清除站点存储会回到默认纸黄和标准字号。正文分段跟随源文件的空行块，不重写原文；源文件中的极短块可能各自成段。
- 学习层只支持单章：难词注释和英混中需要非中文原章；中混英需要本章就绪中文译文或中文原书；不预生成、不后台轮询，生成和查词都只在用户操作时发生。真实 DSH 模型已验证；`textToSpeech` 不可用时回退浏览器语音；自动化验收使用契约替身。
- 书库 GET 接口只读且不允许路径穿越；上传接口要求 Web 登录态，文件名只保留 basename、扩展名走白名单，纯文本、HTML、EPUB 和 DOCX 上传暂存于 `<library>/.readkit/imports/`，其他格式暂存于 `root/.imports/`，入库结束后清理。学习层新增的写接口只写 `<library>/.readkit/`，同样不允许路径穿越和非法输入。
- 服务默认只监听 `127.0.0.1`；如果把 host 改成局域网地址，这些接口也会一起暴露。
- PDF 使用 pymupdf。兼容引擎读取 DOCX 使用 python-docx，读取 HTML 和 EPUB 使用 beautifulsoup4，EPUB 还需 lxml。扫描版 PDF 推荐 `rapidocr` + `onnxruntime`，Windows 内置 OCR、Tesseract 和 macOS Apple Vision（`pyobjc-framework-Vision` + `pyobjc-framework-Quartz`）为可选引擎/备选。

## 模型任务与本地写入

每个 DSH 插件上下文最多同时执行 3 次模型调用，另有 24 个排队位置。等待时间计入超时。相同的查词或学习请求共享生成，最后一个请求断开后才取消。模型适配器如果忽略取消，占用的名额会保留到调用结束。

面板提交开始后无法取消。随包 CLI 的 `translate publish` 可用 `--expect-source-hash` 和 `--expect-target-version` 拒绝过期写入。

## 开发与构建

运行插件只需要发布包中的 JavaScript。修改解析器、导入、存储和基础阅读工具时，编辑仓库的 `src/*.ts`，根目录同名 JS 由构建生成。面板源码位于 `ui/client.js` 和 `ui/*.ts`，构建时合并后用 Terser 压缩为根目录的 `client.js`。只修改源码，构建工具不随插件安装。开发环境使用 Node 22+，首次执行 `npm ci --prefix tools/ts --ignore-scripts`。修改后执行 `npm run build`、`npm run check`、`npm test` 和 `npm run size`。完整测试需要 Python 3.10+。提交源码和对应的 JS 产物，保证从 Git 安装也能直接加载。

## 离线备份与恢复

关闭 DSH 和所有写入书库的工具。将第一条命令中的书库路径改成实际路径。两个目标目录都必须是新目录，且不能位于源目录中。

在插件根目录运行以下命令。备份恢复只需 Python 3.10+，无需安装 OCR 或文档解析库。

```sh
python readkit/readkit.py backup "D:/books/library" "D:/backups/readkit-01"
python readkit/readkit.py restore "D:/backups/readkit-01" "D:/books/restored"
```

**升级、重装与回退**

1. 等待导入或生成结束，关闭所有写入者。若旧库在插件目录里，先把备份恢复到外部新目录。仅修改 `library` 不会搬迁旧书。记录原版本和配置，保留升级前备份。
2. 升级或重装后，确认 `library` 指向外部副本，重启 `dsh web`。抽查书目、正文、阅读位置、笔记和复习记录。空书架先核对路径，避免重复导入。
3. 回退时先单独备份新版书库，安装原版本，用升级前的备份恢复到另一新目录，再切换 `library`。新版新增记录不会自动合并。勿让旧版写入新版书库或处理未完成的恢复日志。

备份包含书库内的隐藏目录、笔记、译文和学习记录。恢复时会校验文件清单与 SHA-256，拒绝覆盖已有目录。确认恢复结果后，将 DSH 的 library 配置指向恢复目录。备份是未加密的本地副本，请妥善保管。书库外的原始文件和浏览器偏好需另行保存。自定义 root 时请同步更新 readkit.py，旧引擎不支持新的导入参数。

移除书籍前，插件在书库的 `.readkit/removal-v1` 暂存受影响的阅读进度、书签和学习缓存。下次访问书架或这些记录时，未提交的删除会尝试恢复，已提交的删除会继续清理。如果发现外部修改冲突，插件会保留恢复目录并阻止相关写入。请停止写入并保留书库和恢复目录，再核对备份。此机制仅协调同一宿主内的操作，不保证断电或跨进程并发安全。

请直接指定实际书库或备份目录，源目录不能是符号链接或 Windows 目录联接。书签文件损坏时，书签接口和移除书籍会返回 500。生词本包含无法识别的记录或不兼容的版本时，写入也会被拒绝。请先保留原文件，再从已校验的副本恢复。

## License

本项目采用 **MITNC-1.0（MIT + NO CLAUDE）**，source-available（非 OSI 开源许可）。详见 [LICENSE](LICENSE)，背景见 [the-shop/mitnc](https://github.com/the-shop/mitnc)。
