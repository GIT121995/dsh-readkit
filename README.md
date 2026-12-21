# dsh-readkit · 读书工具

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-readkit.svg)](https://www.npmjs.com/package/dsh-readkit)
[![dsh](https://img.shields.io/badge/DSH-plugin-5BE7F0.svg)](https://github.com/deepseek-ai/deepseek-harness)

把书变成**可检索的章节**，按费曼法陪你读——不是让 AI 把书读完讲给你听。

`dsh-readkit` 是 DeepSeek Harness 插件：提供 `readkit`、`readkit_pages` 两个模型工具和右侧栏「读书库」面板。书库保存在本地磁盘，检索和阅读原文不经过模型、不占上下文。

## 安装

要求：DeepSeek Harness `0.3.0-rc.2`、Python 3.10+、`pnpm`（DSH 插件管理依赖）。

```sh
# 从 npm 安装
dsh plugin --profile web add dsh-readkit

# 或从 GitHub 安装
dsh plugin --profile web add git+https://github.com/GIT121995/dsh-readkit.git

# 安装 readkit 的 Python 依赖
pip install pymupdf python-docx beautifulsoup4
```

重启 `dsh web` 后，右侧栏出现「读书库」面板。插件自带 `readkit/` 引擎；默认书库在 `readkit/library/`，可以用配置里的 `root` / `library` 指向自己的目录。

通过 npm 安装时，插件包目录可能随升级被替换，建议把 `library` 配置到独立目录（例如 `D:\books\library`），避免书库和阅读进度丢失。

## 提供的工具

**`readkit`** — 一个工具，八种动作：

| action | 作用 |
|---|---|
| `ingest` | 把 PDF / EPUB / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2 入库并切章 |
| `toc` / `stat` | 列章节、看字数与 token 估算 |
| `search` | 全书正则检索，返回**原文 + 所在章节 + 行号** |
| `show` | 打印一章（默认截断 8000 字） |
| `progress` / `next` | 读到哪了、下一章是哪章 |
| `feynman` | 生成费曼讲稿模板（三条禁令 + 验收判据） |

**`readkit_pages`** — 把扫描版 PDF 渲染成 PNG，返回图片的绝对路径，由模型直接看图转录。**不做 OCR**：表格、目录层级、版式都保得住。

## 右侧栏「读书库」面板

刷新页面后，右侧栏出现「读书库」卡片。点开后：

- **书架**：每本书一行，显示 `已读/总章数` 和进度条
- **目录**：点书名展开章节，✅/⬜ 标已读，右侧是字数
- **原文**：点章节直接在面板里读，**不经过模型、不占上下文、不花 token**
- **上一章 / 下一章**：顶部切换相邻章节，首尾章按钮自动禁用
- **返回目录定位**：点「← 目录」返回时，目录自动滚动到并高亮刚才读的章节
- **问问 AI**：在某一章点「问问 AI」，在当前工作区新建一个对话并发送“帮读这一章”的提示；新对话用 `readkit` 工具按需读取原文，不把整章塞进提示
- **添加书籍**：点面板右上角「添加书籍」，选择本地 EPUB / PDF / DOCX / TXT / Markdown / HTML / MOBI / AZW3 / FB2（≤ 50 MB）
  - Host 端保存临时文件并调用 `readkit.py ingest`，成功后自动刷新书架、展开新书
  - 导入失败和扫描版 PDF 等提示按界面语言显示在面板里
  - 同名书再次导入会覆盖原有章节

书架、目录和原文来自只读接口 `GET /readkit/api/{books,book,chapter}`，直接读 `library/` 下的文件。添加书籍走 `POST /readkit/api/import?name=<文件名>`，需要当前 Web 登录态。

面板除添加书籍外只做“看和翻”，讲解、判卷、出题仍然留在对话里。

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

插件内置的 `readkit.py` 也可以单独使用，完整命令和输出结构见 [readkit/README.md](readkit/README.md)；读书协议见 [readkit/STUDY.md](readkit/STUDY.md)。

常用命令：

```powershell
python readkit/readkit.py ingest "C:\path\to\book.epub"
python readkit/readkit.py next library/书名
python readkit/readkit.py show library/书名 5
python readkit/readkit.py search library/书名 "关键词"
python readkit/readkit.py feynman library/书名 5
python readkit/readkit.py render "扫描版.pdf" --pages 1-14
```

## 设计约束

- **检索优先**：`search` 返回原文而不是摘要，因为摘要会衰减、原文不会。
- **一次一章**：`show` 默认截断，避免把整本书塞进上下文导致后半段质量下降。
- **文件系统是书架**：章节落盘在 `library/<书名>/chapters/`，新会话读 `INDEX.md` 就能接着读。

## 限制

- 插件只负责调用本地 `readkit.py`；工具本身不含解析逻辑，`root` 配错会直接报错。
- 扫描页渲染后需要模型逐页看图，页数多时按需选页（`pages` 参数），不要整本渲染。
- 加密 PDF、纯图片 DOCX 可能提取不到文字，`ingest` 会给出警告。
- 书库 GET 接口只读且不允许路径穿越；上传接口要求 Web 登录态，文件名只保留 basename、扩展名走白名单，临时文件保存在 `root/.imports/` 并在入库后清理。
- 服务默认只监听 `127.0.0.1`；如果把 host 改成局域网地址，这些接口也会一起暴露。
- 插件依赖本机 `python`（Python 3.10+）和 `pymupdf`、`python-docx`、`beautifulsoup4`。

## License

本项目采用 **MITNC-1.0（MIT + NO CLAUDE）**，source-available（非 OSI 开源许可）。详见 [LICENSE](LICENSE)，背景见 [the-shop/mitnc](https://github.com/the-shop/mitnc)。
