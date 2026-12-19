# readkit 引擎（dsh-readkit 内置）

把任何格式的书，变成**能检索、能逐章读、能追进度**的本地库。

不是"AI 读完给你讲"，而是"AI 把书摊开，你翻到哪页它陪到哪页"。

本目录是 [dsh-readkit](../README.md) 的内置引擎，也可以单独作为命令行工具使用。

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
| `.pdf` | PyMuPDF | 自动去页眉页脚；扫描版会报警 |
| `.docx` | python-docx + XML 兜底 | 表格、文本框都能拿到 |
| `.txt` `.md` | 自动识别编码 | utf-8 / gb18030 / big5 |
| `.html` `.htm` | BeautifulSoup | |
| `.mobi` `.azw3` `.fb2` | MuPDF | 效果不如 epub，建议先转 epub |

## 命令

| 命令 | 作用 |
|---|---|
| `ingest <文件> [--out library] [--min-chars 800]` | 提取 + 切章 + 出统计 |
| `toc <书>` | 列章节和字数 |
| `stat <书>` | 字数、章数、token 估算、警告 |
| `search <书> "正则" [-C 2] [--max 40]` | **全书检索，带上下文** |
| `show <书> <章号\|标题片段> [--head N]` | 打印一章（可截断） |
| `init <书>` | 生成 INDEX.md / question_bank.md / reading_log.md / notes/ |
| `progress <书>` | ✅/⬜ 看读到哪了 |
| `next <书>` | 下一章是哪个 |
| `feynman <书> [章]` | **生成费曼讲稿**（默认下一章未读的） |
| `render <pdf> [--pages 1-14]` | **扫描版 → 页面 PNG**，交给多模态模型直接读 |

`search` 是最常用的——**带着问题去书里找，比让 AI 通读一遍准得多**，因为返回的是原文。

## 输出结构

```
library/<书名>/
  00_meta.json        # 来源、字数、章节表、警告
  chapters/
    01_前言.md
    02_第一章_记忆术的基础.md
    ...
  INDEX.md            # 全书地图（读的时候自己长出来）
  notes/
    02_第一章_记忆术的基础.md
  question_bank.md    # 自测题库
  reading_log.md      # 阅读日志
```

`notes/` 里有 `NN_*.md` 就算这章读过了，`progress` 靠这个追踪。

## 扫描版 PDF：不做 OCR

```powershell
python readkit.py render "扫描版.pdf" --pages 1-14
```

把每页渲染成 PNG，然后**直接让多模态模型看图转写**，写成 md 再 `ingest`。

为什么不用 OCR 引擎（RapidOCR / Tesseract / PaddleOCR）：

| | OCR 引擎 | 模型直接看图 |
|---|---|---|
| 表格 | 拍平成文本流，行列关系丢失 | 保留行列 |
| 版式（多栏、页眉页脚） | 按检测框顺序拼接，经常串行 | 按语义读 |
| 图注 / 圈注 / 箭头 | 基本丢失 | 能描述 |
| 依赖 | 要装引擎、修 C++ 运行库、模型下不动就崩 | 零依赖 |
| 成本 | 本地免费，慢 | 按图计费 |

14 页这种量级，看图又准又省事。几百页的书，先用 `render --pages 3` 只读目录，
再按需读需要的那几章——**和检索式读书一个逻辑：不读完，只读该读的。**

## 调参

- **切章太碎/太粗**：`ingest --min-chars 400` 合并更积极；`--max-chars 20000` 让每章更小（便于一次读一章）。
- **PDF 双栏串行**：PyMuPDF 按块输出，串行时改用 `page.get_text("blocks")` 排序——需要时我改。
- **公式/图表丢失**：纯文本提取拿不到图。技术书建议保留原 PDF，看图和公式时回原文对照。

## 设计原则

1. **原文优先**：`search` 返回原文，不是摘要——摘要会衰减，原文不会。
2. **章节落盘**：记忆不在上下文里，在磁盘上。新开一个会话，读 `INDEX.md` 就能接着读，不用重读全书。
3. **一次一章**：`--max-chars` 保证每章能一次读完，避免上下文太长导致后半段质量下降。
