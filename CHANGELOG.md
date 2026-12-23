# Changelog

## Unreleased · v0.5.3 candidate

- Import into a temporary directory and publish complete books under distinct names. Reimporting no longer replaces any previous edition. This uses extra disk space for each copy.
- Use the configured library for both panel and Agent imports. Upgrade custom Python engines together with the plugin to support --report-id.
- Ignore notes for missing chapters when calculating shelf progress.
- Warn when the library lives inside the plugin. Add offline backup and restore commands with a file inventory and checksum verification.

### Release checklist

- [ ] Run the Windows/Linux CI matrix.
- [ ] Install a local package in an isolated DSH profile, with a disposable pre-upgrade library. Check that existing books, study history, bookmarks and translations still open.
- [ ] Test both import paths, a scanned PDF with and without OCR, same-name failures, backup and restore into a fresh directory.
- [ ] Check both languages in docked and fullscreen layouts. Verify model-off reading and one live model action using approved test material.
- [ ] Review package contents, version and release notes before tagging.
