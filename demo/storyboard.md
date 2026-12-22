# readkit 演示 GIF 分镜

这份分镜对应仓库里的两版演示动画：

- `media/readkit-demo.zh.gif`：中文界面 + 中文字幕；
- `media/readkit-demo.en.gif`：English UI + English captions。

两版都使用同一套演示书和预生成内容，画布 1200×720；中文版约 13.66 秒，英文版约 13.97 秒。当前编码器逐帧写完整画布（不做透明增量），避免停留帧残留上一场景的旧像素。

## 展示方式

- 左侧是**真实的 readkit 插件面板**：由仓库的 `client.js` 渲染，走真实的 `index.js` / `learning.js` 宿主路由；阅读器、查词卡、学习视图和插图本 iframe 都来自插件本身。
- 右侧是演示壳的讲解栏，顶部有 `readkit` 品牌条和“离线演示 · 预生成缓存 / Offline demo · pre-generated cache”标识。
- 这不是 DSH 整个窗口的录屏，而是一个干净的展示壳；不出现真实 DSH 会话、用户名、路径、浏览器标签或系统任务栏。
- 演示只用 `demo/library/clockkeeper` 的临时副本和 fake DSH 服务；LLM/TTS 不调用真实模型，点击操作全部命中预生成缓存。

## 演示素材

- 书：`demo/library/clockkeeper`，书名 *The Clockkeeper's Dusk*，第 1 章 *Dusk at the Clock Tower*。
- 英文原章 6 段；中文译文 6 段（标题《钟楼上的黄昏》）；插图本 `illustrated/01-v1`，4 幅原创内联 SVG（封面 + 3 个场景）。
- 查词词：`pendulum`，来自第 4 段原句 “That day the wind was strong, and the pendulum hung motionless in midair.”
- 词本示例卡：`dusk`、`apprentice`、`hairspring`。
- 故事与插图来自仓库自有的 `readkit/illustrate/templates/example.html`（原创短篇《守钟人的黄昏》），不是用户书库或第三方版权内容。

## 七步分镜

| # | 时间（约） | 中文标题 / English title | 画面与动作 |
|---|---|---|---|
| 01 | 0–0.98s | 打开演示书 / Open the demo book | 右侧栏展示 demo 书库；左侧真实面板列出 *The Clockkeeper's Dusk*，打开这本书。 |
| 02 | 0.98–3.12s | 英文原章 / English chapter | 打开第 1 章，左侧进入真实阅读器，原文逐段显示；顶部保留“离线演示 · 预生成缓存”。 |
| 03 | 3.12–4.30s | 中文译文 / Chinese translation | 切到“纯中文翻译”模式，左侧显示 6 段对齐译文《钟楼上的黄昏》。 |
| 04 | 4.30–6.44s | 双击查词 / Double-click pendulum | 回到英文并通过真实阅读器选中 `pendulum`；词卡弹出，展示音标、释义、例句（英文版附对应中文翻译）、记忆法和“加入生词本”。中文版释义为中文，英文版为英文。 |
| 05 | 6.44–10.03s | 中英混读 / Mixed reading | 打开学习视图，选择 mixed、等级 B1、比例 12%；先后展示 **中混英（zh-en）** 与 **英混中（en-zh）** 两个方向的缓存结果与替换标记。 |
| 06 | 10.03–12.08s | 原创插图本 / Illustrated edition | 在阅读面板内打开 `01-v1` 插图本 iframe，滚动到原创钟楼封面 SVG，展示暖纸底色与 Art Deco 剪影。 |
| 07 | 12.08–13.66s | 开始使用 / Try it yourself | 结束卡：`readkit`、“读一本书，查一个词，学会一门语言。”、安装命令 `dsh plugin --profile web add dsh-readkit`、GitHub 仓库地址与本地优先/功能标签。 |

时间按中文版的实际字幕切换点；两版时长接近（中文 13.66 s / 英文 13.97 s），英文版各场景起止略有 ±0.4s 差异。两版都从“书架”开始，首帧即可读到演示主题，末帧给出安装入口。

## 画面字幕与标识（实际文案）

- 顶部品牌：`readkit` · 中文版 `DSH 读书库插件` / 英文版 `Reading library for DSH`。
- 顶部状态：`离线演示 · 预生成缓存` / `Offline demo · pre-generated cache`；语言标识 `中文` / `EN`。
- 步骤标题（中 / 英）：
  1. `打开演示书` / `Open the demo book`
  2. `英文原章` / `English chapter`
  3. `中文译文` / `Chinese translation`
  4. `双击 pendulum` / `Double-click pendulum`
  5. `中英混读` / `Mixed reading`
  6. `原创插图本` / `Illustrated edition`
  7. `开始使用` / `Try it yourself`
- 完整步骤说明与结束卡副标题可在 `page/demo.js` 的 `COPY` 中查看；两版 API 交互一致，只是界面语言、字幕语言和 layout 换行不同。

## 隐私检查清单

- 只用 `demo/library/clockkeeper` 的**临时副本**录制；不挂载、不读取用户的真实书库。
- 录制页不包含真实的 DSH 会话列表、对话内容、工作区/书库路径、用户名、浏览器标签、通知或任务栏。
- 演示书、字幕、页面标题和结束卡不出现本机绝对路径、邮箱、token、Cookie、API key 或真实书名。
- 不使用商业封面/插图；只使用项目自身原创故事与 SVG，页脚已去掉模板发布说明。
- 录制只为演示服务提供 fake DSH 服务；LLM/TTS 无真实调用，点击命中预生成缓存；结束卡和顶部都明确标注“离线演示/预生成缓存”。
- 改动 GIF 或页面后重新检查首帧、中段和结束卡；不要用模糊/打码来掩盖真实敏感内容——敏感内容不应出现在演示库里。
- 改动完成后运行独立验收（结构、缓存命中、隐私扫描、GIF 抽帧目检）再提交。

## 重录

详见 `README.md`。最短命令是在仓库根目录运行：

```sh
node demo/record-demo.mjs
```

默认重录中文和英文两版，输出到 `demo/media/`；缓存的生成/刷新用 `--warm-cache`。
