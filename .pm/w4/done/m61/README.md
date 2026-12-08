# w4 · m61 — A refused or interrupted import keeps your mapping

**Worker:** worker1 **Goal:** someone importing a bank CSV who hits one bad row, or clicks away by mistake, fixes that row instead of uploading and re-mapping the whole statement. **Status:** done

**Severity:** major (a refusal or a stray click discards every import choice; nothing wrong is saved). **Estimate:** ~2h of implementation, ~1½h of closing tasks. Dashboard only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | A refused import returns to Configure with every choice intact (w5/1276) — **DONE** | 45m | — |
| [t002](./done/t002.md) | Back, sidebar links and reload ask before discarding a configured import (w5/1311) — **DONE** | 60m | t001 |
| [t003](./done/t003.md) | Record `import_completed` and `import_failed` in Google Analytics — **DONE** | 20m | t001 |
| [t004](./done/t004.md) | Adoption surface — **DONE** | 15m | t002, t003 |
| [t005](./done/t005.md) | Simplify — **DONE** | 20m | t004 |
| [t006](./done/t006.md) | Test coverage — **DONE** | 40m | t004 |
| [t007](./done/t007.md) | Closeout — **DONE** | 15m | t006 |

## Definition of done

- A ledger refusal of a Smart Import batch leaves the reader on Configure with every row, source, currency, target and selection intact, and the server's message shown once beside the Import button. Correcting the bad row and pressing Import imports the rest without a new upload.
- While an import holds work to lose, browser Back, sidebar links, **Upload Different File** and reload ask first. A language change, the empty upload step, an untouched CSV and a successful import leave without asking. A session that ends elsewhere keeps the draft.
- `import_completed` and `import_failed` reach GA, carry no ledger content (taxonomy §4), and are documented in `dashboard/docs/event-taxonomy.md`.
- Rendered workflow tests fail on the pre-fix code, and dashboard gates pass.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w4` candidate 3, 2026-12-06, verified against `main` at `774ca3992` and routed to w4 by the user via `/pmx`. It promotes two w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1276.md](./source-w5-1276.md) and [source-w5-1311.md](./source-w5-1311.md).
- **Evidence:** failures on the shipped production surface. w5/1276 was found 2026-11-28: one refused row discards the whole configured import. w5/1311 was found 2026-12-01: Back, a sidebar link or a reload discards it with no warning, while five other dashboard drafts already ask. Both causes re-verified in source on 2026-12-06. How often imports run is not yet measurable (no import event exists); t003 adds that.
- **Goal linkage:** **A2 — Frictionless onboarding.** Importing a first bank statement is one of a newcomer's first writes. The moment is the first import; the feeling is moving from redoing every choice to fixing the one row.
- **Expected outcome:** within two weeks of shipping, GA shows sessions where `import_failed` is followed by `import_completed`: readers whose import was refused finish it in the same sitting.
- **Why now:** these are the newcomer's first ledger writes, the `dashboard-qa` routine keeps finding work loss in this flow, and without t003 we cannot see Smart Import's use at all. Adoption surface is included because the refusal and leave prompt are copy a user reads in 15 languages.

## Scope and dedupe

[w5/1277](../../../w5/done/1277.md) (Configure accepts any account with no notice), [w5/1313](../../blocked/m65/source-w5-1313.md) (re-choosing a fixed oversized file) and [w5/1412](../../blocked/m62/source-w5-1412.md) stay separate in w5. The leave guard is an in-session web-page guard, not the mobile draft recovery across app restarts that `.pm/DO_NOT_DO.md` rules out.
