# 单面板 TypeScript 迁移边界

第二十四批以 `6639c74` 为基线。[ui/client.js](client.js) 从 1,556 行减至 20 行，仅保留 DSH 加载工厂、React 绑定和构建插入点。业务逻辑在严格 TypeScript 中维护。

## 构建和作用域

DSH 只加载根目录 `client.js`。[reader.mjs](../tools/ts/reader.mjs) 按 [tsconfig.json](tsconfig.json) 顺序将 28 份严格 TS 的产物插入同一个 `factory(require)` 的 `INSERT READER HERE`。工厂提供同一 React 实例、`h` 和 Hook。浏览器不导入 Node 模块，也没有新增运行时依赖。修改源码后用 `npm run build` 完整生成入口。

- [learning.ts](learning.ts) 负责选词、标记、完形填空、词条归一化和对话历史。服务地址和语音回退也在此处。宿主初始化后才提供 `readActiveLocale`，请求时重新读语言。
- [labels.ts](labels.ts) 校验中英文键一致。[preferences.ts](preferences.ts) 管存储与主题，[styles.ts](styles.ts) 和 [icons.ts](icons.ts) 保存静态样式和图标。`history.ts` 调用时再读偏好和模式，脚本初始化期间不能提前调用。
- [controls.ts](controls.ts) 管外观菜单、返回按钮和任务条。[markdown.ts](markdown.ts) 和 [sheets.ts](sheets.ts) 管问答、焦点和复述。[vocabulary.ts](vocabulary.ts) 管生词及复习，旧卡只要求 `en`，可选展示字段允许缺失或为 null。
- [reader-controls.ts](reader-controls.ts) 管续读、插图只读视图和模式栏，模式列表同时用于历史校验。进度、段落、视口、请求、正文和扫描任务仍由原来的六个模块负责。

## 第二十三批迁移范围

- [library.ts](library.ts) 包含 `ShelfView` 和 `BookView`，共用删除请求。成功后才清理对应历史。目录和阅读器复用目录、书签与插图响应检查。检索仍有 300 ms 防抖，换词和退出目录都会取消旧 GET。
- [chapter.ts](chapter.ts) 的 `useChapter` 管章节、目录、书签和插图加载。缓存只留当前书最后一个可读章节，插图返回时重新验证。换章后旧 GET 不能覆盖新章，已经提交的书签写入仍可完成。
- [ask.ts](ask.ts) 的 `useChapterAsk` 管选区、SSE 解码、会话、终止和焦点。换章时重置对话并废弃旧令牌，重试保留最后一条用户问题。
- [study.ts](study.ts) 的 `useChapterStudy` 按章号和学习方向保存成功结果。只读正文不创建空的章节会话。切换模式只查配置，生成仍由用户触发。卸载和换章会使旧请求失效。
- [viewport.ts](viewport.ts) 的 `useReaderViewport` 在绘制前恢复位置。搜索命中、书签和本地进度依次优先。离开前提交滚动位置，激活下一章时清理旧引用。
  - 阅读模式偏好与最后实际滚动的正文模式可以不同。原文、对照与未过期且对齐的中文译文之间按段落切换，换算独立标题占用的子元素。跨模式缺少可靠对应关系时按比例恢复，磁盘上的段号仍是原视图的子元素索引。
  - 未生成正文的学习页不记录位置。恢复时若短译文已滚到底，保留原位置，直到读者实际滚动。回归见 `tests/browser/reading.mjs` 的多轮切换、重载及章末用例。
- [history.ts](history.ts) 从外部读入的进度按字段校验。每次记录替换整个位置条目，提交时复制索引以固定该次快照。若改为就地修改条目，须同步调整快照复制逻辑。

## 第二十四批迁移范围

- [reader.ts](reader.ts) 的 `ReaderView` 组合正文、键盘、查词、复述和学习工具。按书复用阅读器，换章时由各会话清理旧请求。`chapterPayload` 在入口校验段落，学习工具与正文共用同一份文本。
- [navigation.ts](navigation.ts) 的 `useNavigation` 管视图栈和每本书的历史。按 `view` 收窄参数，阅读器必须携带书、章和跳转位置。插图完成时再检查当前视图，避免把用户带回已离开的章节。
- [jobs.ts](jobs.ts) 的 `useStudioJobs` 分开管理翻译和插图的令牌、定时器及重试参数。取消向宿主发送请求，关闭仅停止追踪。关闭或卸载后到达的旧响应不能重新打开插图本。上传和 OCR 继续由原有钩子管理。
- [panel.ts](panel.ts) 组合侧栏、沉浸模式和各视图。[module.ts](module.ts) 只声明实际消费的 DSH 能力，注册原有文案、标签和插槽。

## 第二十五批维护边界

[reader.ts](reader.ts) 从 898 行减至 448 行。`ReaderView` 持有书和章节上下文，派生可用模式并组合正文和工具条。下面三个模块继续由同一工厂加载，未新增 React 根节点、网络请求或宿主入口。

- [lookup.ts](lookup.ts) 管选区去重、释义、词条保存和弹窗。只有就绪状态携带完整词条和保存进度。换章重置选区，旧查询同时检查章号、挂载状态和请求序号，已提交的生词保存可以结束。
- [reader-keys.ts](reader-keys.ts) 在捕获阶段处理快捷键。Esc 依次处理复述、问答、查词和沉浸，外观菜单打开时由菜单接管。输入、组合输入、带修饰键或弹层打开时不翻章。
- [study-view.ts](study-view.ts) 只在学习模式渲染统计、控件和正文，复用 [study.ts](study.ts) 的会话和请求。英混中按标记提示查英文，其他模式按可见词查词。

面板文案参数限制为 `LabelKey`。宿主返回的动态阶段名先查字典，再回退到排队文案。历史模式、学习等级、主题、复习评分和保存警告均有有限取值。扫描列表逐项校验，历史完成凭据缺少完成数时按总页数恢复。无效列表项不进入渲染，也不清理宿主任务。

## 回归约束

| 状态 | 谁负责 | 必须保持的行为 |
| --- | --- | --- |
| 章节、目录、书签 GET | `useChapter` 和 `readerRequest` | 组件 key 按书，不按章。换章复用组件，清理旧 GET 后才可应用新结果 |
| 进度与视口 | `useNavigation` 的 `histories`、`readingHistory`、`useReaderViewport` | `readingKey` 和版本号决定磁盘进度。滚动位置按章节记录，换章前保存。保存任务不能和 GET 一起取消 |
| 选词、混读、问答 | 当前章会话与 `ReaderView` | `history.sessions` 按章隔离，问答流有自己的取消控制器。切换模式不应自动请求模型 |
| 翻译、插图 | `useStudioJobs` 持有每类任务、定时器和令牌 | 按 `bookId:no` 过滤，忽略旧令牌响应。取消、停止轮询与文件提交是不同状态，完成后只刷新对应结果 |
| 上传与 OCR | `useBookImport`、`useScans` 和宿主 | 视图退出停止轮询，重挂载从宿主重新发现作业。不能自动重传 PDF 或清除原件 |

每次迁移都在仓库根目录执行 `npm run build`、`npm run check`、`npm test`、`node tests/browser/reading.mjs`、`node tests/browser/study.mjs`、`node tests/browser/chapters.mjs`、`node tests/browser/jobs.mjs` 和 `npm run size`，并复跑独立单面板验收。纯函数先用固定输入对比旧输出。若触及 TS 注入点，核对顶层同名绑定、初始化顺序、安装包文件清单和额外请求。
