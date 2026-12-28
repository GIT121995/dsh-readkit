# Changelog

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
