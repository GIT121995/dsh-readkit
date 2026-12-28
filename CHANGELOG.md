# Changelog

## 0.7.1 · Reader fixes after rc.1 · Unreleased

- **Immersive reading.** The reader keeps the top paragraph and the position within it when the sidebar expands or contracts, including when you leave with Escape. Longer and shorter lines can put a different word at the top.
- **Chapter headings.** In the original view, a standalone Markdown title can replace a generated part number. The chapter heading appears once, and section headings are styled separately. Search and bookmarks still use the original text.

- **沉浸阅读**　进入沉浸、点击退出或按 Esc 返回侧栏时，按段落和段内进度恢复。换行变化后，首行文字可能略有不同。
- **章节标题**　原文阅读页优先用独立的 Markdown 一级标题替代自动生成的部分编号，去掉重复标题，分开排版小标题和正文。搜索与书签仍使用原文位置。

## 0.7.1-rc.1 · Reading position and recovery · Unreleased

This local release candidate updates the reader without changing the library format, DSH integration or runtime dependencies. It has not been published to npm or GitHub.

- **Local search.** Rapid, equal-size chapter edits could leave old results on Linux when both writes shared a timestamp. Search now rereads recently changed files.
- **Continue reading.** Reopening the panel after a clock correction keeps the most recently read book first.
- **Keep your place.** Switching between the original, parallel view and a current, aligned Chinese translation follows the paragraph. If the translation is too short to scroll that far, returning to the original restores the previous position until you scroll again. An empty study view no longer resets progress.
- **Recover after an interruption.** Continuous scrolling now saves about every 1.5 seconds. The existing save about 250 ms after scrolling stops still applies. Background throttling or an abrupt exit can leave the last movements unsaved.
- **Protect pending changes.** A stale window stops submitting after a conflict and preserves pending progress based on a newer library revision. Copy unsaved drafts before refreshing. Offline changes from separate windows are not merged.

### Upgrade and rollback

Finish imports and generation, close DSH and stop other writers. Back up the external library and verify a restore in a separate directory before testing. To roll back, save the candidate library separately, reinstall 0.7.0 and restore its pre-upgrade snapshot into a new directory. Later edits remain in the separate backup. No automatic merge is performed.

### 中文更新说明 · 本地候选版，尚未发布

本版沿用现有书库格式、DSH 接口及运行时依赖。适用于从 0.7.0 升级验证。

- **本地搜索**　修复 Linux 上连续等长改写章节时，两次写入时间戳相同导致仍搜到旧内容的问题。
- **继续阅读**　刷新面板后即使系统时间回拨，最近阅读仍指向最后打开的书。
- **模式切换**　原文、对照和已对齐且未过期的中文译文之间按段落定位。短译文无法滚到同一位置时，返回原文仍保留原段落，主动滚动后才更新。未生成正文的学习页不再把进度重置到章首。
- **意外退出**　连续滚动时约每 1.5 秒保存一次，停滚后仍在约 250 毫秒时保存。后台节流或突然退出仍可能丢失最后一次保存后的滚动。
- **多窗口冲突**　旧窗口会保留基于较新书库版本的待写进度，冲突后停止提交。刷新旧窗口前请先复制未保存的草稿。不同窗口的离线更改不会自动合并。

升级前先结束导入和生成，关闭 DSH 和其他写入程序，备份外部书库并在新目录验证恢复。回退时单独备份候选版期间的记录，装回 0.7.0，再将升级前的快照恢复到另一目录。新版期间的修改保留在独立备份里。

[候选版验收与发布清单](docs/release-0.7.1-rc.1.zh.md) · [English guide](README.md) · [中文安装与恢复指南](README.zh.md)

## v0.7.0 · Retelling and progressive PDF import

See the [release checklist](HANDOFF.zh.md) for validation scope and known limitations.

### Before upgrading

- Finish imports and generation, close DSH and stop other writers. Back up the library and restore it to a new directory outside the plugin before replacing the installed package. See [backup and restore](README.md#offline-backup-and-restore) or the [Chinese guide](README.zh.md).
- Keep the previous version, configuration and verified backup. To roll back, back up new work separately, reinstall the older plugin and restore its original snapshot to another directory. Later edits are not merged automatically. Do not use an older writer to recover a newer transaction.
- If you use a custom engine directory, update it with the plugin. Python 3.10+ is still required for the standalone CLI, backup and restore, PDF handling, OCR and some complex imports and searches.

### Reading and importing

- Switch reading modes after opening a bookmark or search result. The initial jump still targets the original text.
- Retell chapters offline and save multiple versions with the book. Request DSH model feedback and expand verified quotes in the original text.
- Preview original PDF pages while a scan is processed. Return to the shelf to resume interrupted work. Close completed previews to reclaim temporary files. Published chapters remain available.
- Import text and supported HTML, EPUB and DOCX files locally without starting Python. Preserve common Word content controls and nonempty short pages in EPUBs made entirely of short entries.
- Keep Word layout XML and hidden web comments out of imported text. Preserve ruby annotations. A document with no readable text is rejected.
- Preserve existing per-book reading record extensions and maintain recent-book ordering during clock corrections within a panel.

### Reliability and limitations

- Validate pending changes and recovery copies before rolling back book removal or publishing translations and illustrated editions. Preserve recovery files when a conflict is detected.
- Keep the existing DSH integration and local library format. No new runtime npm dependencies. Reading and plain keyword search remain available without a model.
- Retelling checks use the first 200 paragraphs at most, capped at 24,000 UTF-16 code units. Later evidence may be missed. Matching a quote does not validate a model’s interpretation. Live-model feedback has not passed independent review.
- Complex PDF reading order and rotated text still need visual review. Image-only pages in mixed PDFs may be omitted. Backup copies are unencrypted and exclude original files outside the library and browser-only preferences.

## v0.6.0 · Reading in DSH

- Resume a chapter from the shelf, restore its paragraph after reflow, and remember reading mode and study preferences per edition.
- Mark chapters read or undo the mark at the end of a chapter. Note counts and CLI study progress remain separate.
- Save reading records under the configured library in `.readkit/reading.json`. Restore them with a library backup. Stale windows cannot overwrite a newer saved revision.
- Group text and study modes on narrow panels. Reuse paragraph and translation components during unrelated UI updates.
- No additional service or sign-in is required. Use a single DSH host for each library and close it before offline backup or restore.

## v0.5.3

- Import into a temporary directory and publish complete books under distinct names. Reimporting no longer replaces any previous edition. This uses extra disk space for each copy.
- Use the configured library for both panel and Agent imports. Upgrade custom Python engines together with the plugin to support --report-id.
- Ignore notes for missing chapters when calculating shelf progress.
- Warn when the library lives inside the plugin. Add offline backup and restore commands with a file inventory and checksum verification.

### Verification

An isolated DSH 0.3.0-rc.2 web profile upgraded from the 0.5.2 package to 0.5.3. The synthetic library retained its chapter translation, bookmark, notes, vocabulary and graded FSRS card. A fresh DeepSeek lookup succeeded through the DSH credential service. Chromium checked English and Chinese reading at 380 px and immersive mode using the panel harness.

### Release checklist

- [x] Run the Windows/Linux CI matrix.
- [x] Install a local package in an isolated DSH profile, with a disposable pre-upgrade library. Check that existing books, study history, bookmarks and translations still open.
- [x] Test both import paths, a scanned PDF with and without OCR, same-name failures, backup and restore into a fresh directory.
- [x] Check both languages in docked and fullscreen layouts. Verify model-off reading and one live model action using approved test material.
- [x] Review package contents, version and release notes before tagging.
