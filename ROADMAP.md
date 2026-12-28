# ReadKit roadmap

[中文详细路线图与任务清单](ROADMAP.zh.md) · [评测设计](docs/benchmark.zh.md) · [Changelog](CHANGELOG.md) · [Visual reading and comics · ideas in Chinese](docs/ideas.zh.md) · [Development handbook (Chinese)](DEVELOPMENT.zh.md)

ReadKit follows the DSH lifecycle. Keep reading, search, retelling and revision history available offline. Use the DSH model only on explicit request. Preserve the existing library, Agent tools and Python CLI.

**Release status** Version `0.7.0` includes chapter retelling and progressive PDF import. See the [changelog](CHANGELOG.md) for the actual scope and the [release checklist](HANDOFF.zh.md) for verification and limitations. The current implementation checks an opening excerpt. The live-model review and the full holdout evaluation are still outstanding.

## Evidence and feedback proposals

These design milestones include work outside the frozen release. The initial twelve-case offline benchmark is documented in the [evaluation plan](docs/benchmark.zh.md).

| Stage | Work | Exit criterion |
|---|---|---|
| dev.1 · Implemented | RK-020 and part of RK-024 | Save and inspect offline versions, check quotes against the opening excerpt, flag incomplete coverage and reject stale writes |
| dev.2 · Proposed | RK-030, RK-031, RK-021 | Record the prefix baseline on 12 cases, isolate pure functions and locate repeated passages in the same source revision |
| dev.3 | RK-022–024 | Retrieve relevant passages anywhere in a chapter and verify each displayed quote against both the submitted excerpt and original source |
| dev.4 | RK-025–027 | Distinguish contradictions from omissions, ask a focused follow-up when useful and withhold unsupported conclusions |
| dev.5 | RK-029, RK-028 | Inspect context and return to the draft at narrow and full widths. Defer automatic diffs if needed |
| Release candidate | RK-030, RK-032 | Evaluate a frozen holdout, review real DSH model responses, test a packaged upgrade and restore to a new directory |

Exact quotation does not establish that an interpretation is correct. Measure retrieval, citation integrity, answer coverage and human-rated support separately. Keep the existing excerpt strategy if retrieval does not improve. Withhold unverified automatic judgments. Data loss blocks release.

## After v0.7.0

| Milestone | Reader outcome | Decision |
|---|---|---|
| 0.7.1 · RK-033–034 | Reliable long sessions and revision comparisons | Maintain strict TypeScript checks and compatible JS output |
| 0.8.0 · RK-035–037 | Mixed reading adapts to explicit preferences and vocabulary history | Compare against fixed ratios with matched reading material and difficulty |
| 0.8.x · RK-038–039 | Revisit concepts in context | Test delayed recall separately from word exposure and comprehension |
| 0.9 beta · RK-040–044 | Search selected books and return to sources | Measure indexing needs before adding SQLite. Exercise OCR, migration, long sessions and model failures |
| 1.0 · RK-045–046 | Upgrade, recover and keep reading offline | Publish compatibility and recovery guidance backed by historical library fixtures |

## Delivered milestones

### v0.5.3 · Library integrity

- [x] RK-001–006. Protect existing books, stage imports, handle concurrent name collisions, share the library path and count only current chapters.
- [x] RK-007–009. Offline backup and restore, bundled-library warning and regression tests.
- [x] RK-010. Verify the new GitHub Actions matrix on Windows and Linux.
- [x] RK-011. Run the release checklist and record the packaged DSH smoke test.

### v0.6.0 · Reading experience

- [x] RK-012–015. Resume from the shelf, mark individual chapters as read, restore paragraph positions and remember per-book reading preferences.
- [x] RK-016. Show a recent book and separate counts for reading and notes.
- [x] RK-017–019. Group narrow mode controls, separate text rendering components and measure long chapter performance.
- [x] Persist reading progress through DSH in the local library. Verify a restart and restore to a different directory.
