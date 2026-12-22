# readkit 演示资产

这套目录给 README、发布页和社交媒体提供一套**干净、可复现**的演示内容。录制只使用本目录的 `library/clockkeeper` 临时副本，不读取任何用户的真实书库、DSH 会话或账号数据。

## 目录内容

| 路径 | 作用 |
|---|---|
| `library/clockkeeper/` | 原创演示书 *The Clockkeeper's Dusk*：英文原章、ready 中文译文、ready `01-v1` 插图本 |
| `library/.readkit/` | 预生成学习缓存（查词与 annotate/mixed 生成）和示例词本 |
| `demo.json` | 录制约定（bookId、章号、查词词、等级、比例、插图本版本） |
| `media/` | 中英两版 GIF 与首帧海报 PNG |
| `storyboard.md` | 八步分镜、字幕、时间与隐私检查清单 |
| `page/` | 演示展示壳：真实插件面板 + 步骤字幕 + 结束卡 |
| `harness/` | fake DSH 服务、宿主 API bridge、PNG/GIF 编码辅助 |
| `vendor/` | 录制用的 React、gifenc 与许可证说明（非插件运行依赖） |
| `record-demo.mjs` | 从仓库内独立重录两版 GIF 的入口 |

`demo/` 不在 npm 包的 `files` 列表中；它是仓库里的演示资产，不随插件包发布。

## 重新录制

要求：

- Node.js 20+
- Playwright + Chromium（未随仓库打包）。可以使用参数、环境变量或 Node 能解析到的安装：

```sh
npm install playwright
npx playwright install chromium
```

- 不需要 ffmpeg、gifski、ImageMagick：GIF 由 `vendor/gifenc.esm.js` 编码，字体用页面内置的系统字体；录制不需要真实模型、API key 或 TTS。
- 只有修改演示书并重新校验译文/插图本时，才需要 Python 3.10+ 与 `readkit/readkit.py`。

常用命令（在仓库根目录运行）：

```sh
# 重录中文 + 英文两版
node demo/record-demo.mjs

# 只录一版
node demo/record-demo.mjs --locale zh
node demo/record-demo.mjs --locale en

# 指定本机 Playwright 模块
node demo/record-demo.mjs --playwright <path-to>/node_modules/playwright/index.mjs

# 重新生成演示书的 .readkit 缓存/词本，然后录制
node demo/record-demo.mjs --warm-cache

# 保存每一步的截图证据
node demo/record-demo.mjs --evidence <dir>

# 查看全部参数
node demo/record-demo.mjs --help
```

`DEMO_PLAYWRIGHT` 环境变量等价于 `--playwright`。脚本默认总是把 `demo/library` 复制到 `demo/.tmp/` 下的临时目录再挂载；基线书库和 `.readkit` 缓存不会被录制过程修改。临时目录默认清理；`--keep-temp` 保留以便调试，`.tmp/` 已在 `.gitignore` 中。

`--warm-cache` 通过真实宿主 API 与确定性 fake LLM 重新生成 `library/.readkit/learning-cache.json` 和 `learning.json`，并写回基线。这也是当前演示书缓存的生成方式；录制时页面所有点击都命中缓存，不调用 fake LLM 的 stream。

## 真实与演示的边界

**真实的部分**

- `client.js` 渲染的右侧栏读书库面板：书架、阅读器（六模式 rail、顶部动作区、外观弹层）、中文译文切换、查词卡、学习/混读表单、插图本 iframe。
- 仓库的 `index.js` / `learning.js` 宿主路由与文件读取。
- `demo/library/clockkeeper` 里的书、译文、插图本与缓存键。

**演示壳/假服务**

- 外层 1200×720 展示壳、步骤讲解栏、结束卡是 `page/` 里专门为演示搭的；它是干净的展示页面，**不是 DSH 真实窗口的录屏**，不出现真实 DSH 会话/用户名/路径。
- 只有 DSH 的可选服务（LLM、默认模型、TTS、locale）由 `harness/fake-dsh.mjs` 提供，不访问网络、不调用真实模型或真实 TTS。
- 查词、annotate、mixed 结果来自预生成缓存；GIF 展示 UI 与工作流，不代表真实模型的延迟或实时调用。

## 演示内容与来源

- 故事《守钟人的黄昏》与其中 4 幅原创内联 SVG（封面 + 3 个场景）来自本仓库自有的 `readkit/illustrate/templates/example.html`。
- 英文原章是这个项目自有故事的英文重述，中文译文直接使用项目自有示例的 6 段原文；插图本基于同一示例的 CSS/SVG 改造，并使用真实 `readkit.py translate publish` / `illustrate publish` 发布。
- 未使用任何商业书封面、外部图片、真实用户书、个人批注或第三方版权文本。
- 演示书没有模板发布说明残留；页脚是演示书库的中性署名。

## GIF 输出

| 文件 | 说明 |
|---|---|
| `media/readkit-demo.zh.gif` | 中文 UI + 中文字幕；1200×720，61 帧，25.3 s，4,872,701 B（4.65 MB） |
| `media/readkit-demo.en.gif` | English UI + English captions；1200×720，60 帧，26.6 s，4,795,349 B（4.57 MB） |
| `media/readkit-demo.zh.png` / `.en.png` | 首帧海报（可作为封面图） |

当前成片中文版约 25.3 秒，英文版约 26.6 秒；比旧版多了「阅读外观」四套背景（纸黄、白色、绿色、夜间）的实际切换与字号/段距展示，并改用新的六模式 rail、学习表单、顶部动作区和插图本入口。编码器现在对每个 distinct 帧写完整帧 + 每帧 256 色调色板，不再使用透明增量帧；这消除了停留帧里上一场景的旧像素残影，代价是两版各约 4.6–4.9 MB。录制使用 30ms 采样间隔，并利用 `MAX_GIF_BYTES` 在写盘前拒绝任何超过 5 MiB 的 GIF——GitHub 的 Camo 图片代理只代理 5 MiB 以下的图片，超过会返回 404。重新录制时编码器/调色板或布局可能带来少量字节和时长变化，以实际输出为准。分镜和字幕见 `storyboard.md`。

## 隐私与维护

- 永远不要把这里的 `library` 指向真实书库；演示脚本只会从本目录复制。新增演示书时使用原创或公版内容，并重新检查生成物。
- 个人路径、用户名、token、邮箱、真实书名不得进入页面/缓存/媒体。提交前对 `demo/**` 做文本扫描并抽帧目检。
- 不要为了展示隐私信息而只靠打码：私密书籍应放在库外，而不是放进录制库。
- 演示页面的 `page/` 不加载真实 DSH 外壳；`harness/` 不连接外网或真实模型。
- 录制脚本的所有依赖在 `vendor/` 或外部 Playwright；不修改插件运行代码。

## 主 README 嵌入

主 [README.md](../README.md) 已嵌入英文版 GIF，主 [README.zh.md](../README.zh.md) 已嵌入中文版 GIF，位置在开头的一句话简介之后。两处使用 Markdown 图片语法指向 jsDelivr CDN 的绝对地址；GitHub 会把外部图片重写为自己的 Camo 代理地址，因此即使 `raw.githubusercontent.com` 被当前网络拦截、jsDelivr 直连受限，GitHub 页面仍能显示（本机已实测 Camo 返回与本地同字节的 GIF）。若以后移动媒体路径或更换图床，需要同步两处 README。npm 页面渲染 Markdown 图片时不经过 GitHub Camo；若用户网络同时拦截 jsDelivr，npm 页可能看不到图，当前优先保证 GitHub 展示。当前图片 URL 固定到 `v0.5.2`（与对应 release tag 一致），避免命中旧缓存；下次更新 GIF 时要同步修改这里的 tag，并保持两个 GIF 都小于 GitHub Camo 的 5 MiB 限制。当前嵌入代码：

英文 `README.md`：

```md
![dsh-readkit demo: open the reading library, switch the Appearance themes, look up a word, learn with mixed reading and an illustrated edition](https://cdn.jsdelivr.net/gh/GIT121995/dsh-readkit@v0.5.2/demo/media/readkit-demo.en.gif)
```

中文 `README.zh.md`：

```md
![dsh-readkit 演示：打开读书库，切换外观主题，查词、混读并查看插图本](https://cdn.jsdelivr.net/gh/GIT121995/dsh-readkit@v0.5.2/demo/media/readkit-demo.zh.gif)
```
