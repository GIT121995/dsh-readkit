# Changelog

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
