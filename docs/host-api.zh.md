# 宿主接口说明

## 接口与安全

- 章节接口 `GET /readkit/api/chapter`：保留 `{no,title,chars,text}`，新增 `language`、`blocks`、`translation`；`translation` 含 `title`、`status`、`blocks`、`aligned`、`stale` 等，缺失或损坏时为 `null`。
- 插图本接口：`GET /readkit/api/illustrated?id=<书名>` 列出就绪版本与查看 URL；`GET /readkit/editions?id=<书名>&edition=<版本>` 只读返回 HTML，响应带 `Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`，拒绝路径穿越、草稿版本与非法输入。
- 译文发布校验：文件存在、首行有标题、译文块数等于当前原文块数、全部块非空；失败不会覆盖已有就绪译文或记录。
- 插图本发布校验：非空、≤ 8 MiB、含 `<html`；禁止 `<script`、`javascript:`、`<iframe`、`<object`、`<embed`；禁止外部 `src`/`href`（`http(s)://` 或 `//`）与 CSS `@import`。失败不写 `index.html`、不置就绪，旧版本不受影响。
- 生成的 HTML 视为不可信内容：只读路由带 CSP，面板内用 `sandbox` iframe 展示；脚本本身也会被发布校验拒绝。
- 翻译和插图的初始化与发布复用宿主 TypeScript 实现。书库只读接口拒绝路径穿越，不会读取书库外文件。
- 面板内 AI 接口：`POST /readkit/api/studio?action=ask` 用 SSE 流式返回问答（不落盘、不建会话）；`POST ?action=translate` / `?action=illustrate` 启动 Host 进程内的 job，`GET ?action=job&id=` 轮询阶段/进度，`POST ?action=cancel` 取消；job 不持久化，完成/失败后 30 分钟清理，Host 重启会丢失运行中的任务。上游错误只回短文本，不透露凭据或堆栈
- 面板内插图本的模型只产出规划 JSON 与单幅内联 SVG；模板、CSS 和正文装配由 `illustrator.js` 完成，单幅 SVG 经严格校验（拒绝 script/外链/事件属性/危险元素，ID 唯一）后才进入 HTML，最终由宿主发布器校验；最多 3 幅并行，失败只重试失败的那一幅

## 数据、接口与安全

- 学习数据只写 `<library>/.readkit/`（`<library>` 是书库根目录，与各书目录并列；不写进书目录，也不动 `chapters/`、`translations/`、`illustrated/`）：`learning.json`（生词与 FSRS 状态）、`learning-cache.json`（查词/生成缓存与 TTS 索引）、`tts/<sha256>.wav`。旧 `bookmarks.json` 和旧书签不受影响；原文不改。
- 新 HTTP 接口：`GET/POST/DELETE /readkit/api/learning`，用 `action=config|lookup|vocab|review|generate|tts|export` 分发；不改变 `/readkit/api` 的旧接口。
- 校验与安全：拒绝路径穿越、非法书章、非法方法、非法输入和超大请求体；模型输出只当文本渲染（不执行其中的 HTML/脚本），导出做转义并对 CSV 公式注入加前缀防护；不把上游模型/语音服务的原始错误文本返回浏览器，避免凭据或内部堆栈泄露；服务缺失时插件仍能加载。
- 并发安全：生词/复习/缓存写采用进程内按文件串行化加临时文件重命名，避免并发请求丢更新。
- 生词数据 fail-closed：`learning.json` 缺失时视为空生词本；已存在但损坏或读取失败时返回错误并保留原文件，不会在一次新增词时用空数据覆盖旧生词；缓存解析损坏可安全重建。
