# ReadKit 0.7.1 发布清单

本版沿用原有 DSH 接口和书库格式，未新增运行时依赖。[更新记录](CHANGELOG.md) · [安装与升级](README.zh.md) · [English](README.md)

- 冻结代码为 `2358dc3`，正式包仅调整版本号及双语 README 中的候选版字样。原始记录见[首次预检](docs/preflight-0.7.1.zh.md)、[阅读复测](docs/reader-fix-0.7.1.zh.md)和[冻结验收](docs/freeze-0.7.1.zh.md)。这些报告中的发布状态仅代表当次测试。
- `dsh-readkit-0.7.1.tgz` 为 252,391 字节，46 个文件。SHA-256 为 `55537dab488c4807d726aafbbfea1315c58041bff92a92624685c6302d39ef6f`。发布前逐字节比较重建归档和冻结包，发布后复核 npm 与 GitHub 下载。
- 真实 DSH Web 安装后核对了客户端脚本。隔离样书验证切书续读、两种沉浸退出、草稿恢复和双窗口冲突，宿主重启后核对阅读位置及四稿复述。连续阅读 1,802 秒，1,414 轮，恢复 72/72 个位置。未调用付费模型。
- 远端验收要求 Windows 和 Ubuntu 的 Python 3.10、3.13 矩阵与 Chromium 阅读任务全部通过。升级前备份外部书库并验证恢复，回退时保留新版记录副本。

# ReadKit 0.7.0 历史清单

**正式版范围**　包含书签和搜索跳转后手动切换阅读模式的修复。模型反馈仅供参考，核对范围限于章首片段，不提供全章理解评分。

[版本说明](CHANGELOG.md) · [安装与常见问题](README.zh.md) · [英文说明](README.md) · [开发手册](DEVELOPMENT.zh.md) · [发布判据](ROADMAP.zh.md) · [评测方案](docs/benchmark.zh.md)

## 冻结范围

- [x] `package.json` 的包名为 `dsh-readkit`，版本为 `0.7.0`。未改依赖、构建工具锁文件、DSH 接口或默认配置。随包无 npm 依赖，工具版本锁定在 `tools/ts`。
- [x] 正式归档 46 项、251,388 字节（245.5 KiB），解包 752.2 KiB，面板 162.4 KiB。SHA-256 为 `7e5c299824b98667be4001e56aaf016e186aab60de6163b50c28e72f1e30a7d1`。
- [x] 与冻结包相比只有 client.js 改变。书签和搜索进入后五种非原文模式的中英文浏览器回归通过，独立面板 77/77。此前 20 分 02 秒长测覆盖 12 本书和 72 个章节位置，未在修复后重复长测。
- [x] 解包后通过包名导入宿主，核对 `./client` 注册、`./locale/zh.json`、`./locale/en.json` 和 `./icon`。确认补丁及随包引擎、OCR 脚本、技能模板齐全。
- [x] 在临时 DSH_HOME 用真实 DSH Web 0.3.0-rc.2 和独立 pnpm store 离线安装本地包。首次无覆盖配置，空书架、包内书库提示、无待处理导入。默认 `root` 指向随包 readkit，默认 `library` 是其下的 library，默认解释器为 `python`。
- [x] 仅覆盖 `config.library`，在原路径识别 v0.6.0 合成旧库且文件不变。新目录恢复后读到 66%，更新至 83%，卸载重装后仍为 83%。旧版本从升级前快照恢复到另一目录仍为 66%。两份书库均匹配各自备份。
- [x] v0.5.2、v0.5.3、v0.6.0 升级与回退演练通过。`019390b` 的 dev.1 原始写入器生成首版复述，新版保留原文及时间戳，拒绝过期覆盖，备份恢复后两版均可读。
- [x] Windows Node 24.14.0 通过 117 项，Python 3.14.2 通过 47 项、跳过 2 项链接测试。中英文浏览器阅读和独立面板 77 项通过。WSL2 Ubuntu 解包定向回归使用 Node 24.23.0 和 Python 3.12.3，通过 42 和 33 项，跳过 Windows 句柄专属测试。

## 发布边界与复核

- [ ] 真实模型反馈未做完整留出集和独立人工盲评。12 例离线对照中，章首策略覆盖 10 个有依据案例中的 5 个，另 2 个信息不足案例不计入该比率。实验策略没有接入运行时。不得宣称全章核对、理解评分或学习效果已经验收。后续按路线图补评。
- [ ] 在[发布 PR](https://github.com/GIT121995/dsh-readkit/pull/3) 核对 Node 22、Windows 和 Linux、Python 3.10 与 3.13 及浏览器检查。Windows 插图测试按真实路径核对临时目录，兼容 8.3 短路径。发布后复核 npm 归档。
- [x] 已核对版本、归档摘要和回退副本。修复版通过 npm run check、npm test、npm run size，真实 DSH Web 已加载新版面板。

## 数据保护与回退

先结束导入和生成，关闭 DSH 和其他写入者。对实际书库根目录离线备份并在插件外的新目录验证。切换路径不会移动书籍。重装后先检查路径和旧数据，再继续写入。回退时另存新版书库，恢复旧快照，勿在原库降级或让新旧写入者共用目录。v0.6.0 不能查看新版复述，新旧记录不会自动合并。

发生冲突时停止写入，保留书库、`.edition-write-v1`、`.publish-v1`、`.readkit/removal-v1` 及导入检查点。未验证物理断电或跨机器同时写入。混合 PDF、复杂分栏和旋转文字须对照原页。搜索长尾只随常规回归监测。

## 复验入口

从仓库根目录运行 `npm run build`、`npm run check`、`npm test`、`npm run size`。按[开发手册](DEVELOPMENT.zh.md)配置浏览器，运行 `node tests/browser/reading.mjs`。旧库演练需对应历史标签及 dev.1 提交。

```sh
node benchmarks/runners/upgrade.mjs --older --dev1
node benchmarks/runners/retell.mjs
npm pack --ignore-scripts
python -B benchmarks/runners/reinstall.py dsh-readkit-0.7.0.tgz
```

实包和证据存于本机 `../readkit-builds/stage31/`。上批连续测试、跨平台备份、异常中断和 19 份文档的记录见 `../readkit-builds/stage30/`。原逐批交接可通过 `git show de9e94c:HANDOFF.zh.md` 查阅。维护源码前先读 [AGENTS.md](AGENTS.md) 和[面板边界](ui/MIGRATION.zh.md)，修改 TS 后同步提交生成物。
