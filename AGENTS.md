# ReadKit development

- Follow the [development handbook](DEVELOPMENT.zh.md) for package and runtime budgets. Run npm run size before committing. For performance-sensitive changes, compare npm run perf and the relevant browser or host measurements against the previous version.
- This is a local DSH plugin. Use the existing DSH host, UI, model and credential services. Do not add standalone servers, daemons, database services, cloud sync or separate accounts. Store durable reading data under the configured library.

- Keep the DSH panel, Agent and standalone Python engine compatible. Document any change to the interface between them in both READMEs.
- Reproduce bugs with temporary fixtures before fixing them. Never run destructive scenarios against a personal library.
- Treat original books, notes, translations and review history as user data. Stage imports on the destination filesystem. Never remove a published directory to handle a failed import.
- Keep reading and local search usable offline. Use model doubles in automated tests. Report which checks actually used a live host or model.
- Supply Chinese and English strings for panel changes. Check the narrow sidebar and immersive layouts.
- Before committing, run npm run check and npm test from the repository root with Node 22+ and Python 3.10+ on PATH. For panel or host changes also run the independent one-panel suite when available.
- Before release, verify an upgrade on a disposable copy of an older library, exercise backup and restore, and smoke-test the packaged plugin in an isolated DSH profile. Do not publish during development.
