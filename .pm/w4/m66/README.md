# w4 · m66 — What you write is never silently lost

**Worker:** worker1 **Goal:** when a write can't land as the reader expects (the target changed or was deleted elsewhere, the session ended, another tab saved), the reader keeps what they typed and is told what happened; and an export always saves the ledger as it is now. **Status:** todo (t001–t005, t007–t009 done; t006 and t010 wait on the production deploy)

**Severity:** minor (w5/1292 is major: a stale file reported as a successful export). **Estimate:** ~3¼h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Journal Export always reads the ledger as it is now (w5/1292) — **DONE** | 25m | — |
| [t002](./done/t002.md) | Saving one New Entry tab keeps the other tabs' drafts (w5/1301) — **DONE** | 50m | — |
| [t003](./done/t003.md) | Saving a file deleted elsewhere keeps the draft and offers to save it as a new file (w5/1396) — **DONE** | 45m | — |
| [t004](./done/t004.md) | Deleting an entry that changed elsewhere says so and offers Reload (w5/1397) — **DONE** | 35m | — |
| [t005](./done/t005.md) | An ended session keeps what was typed on Query, Ledger Settings, Ask, Overview's Ask box and Upload Files (w5/1441) — **DONE** | 45m | — |
| [t006](./t006.md) | Production check after the dashboard deploy | 25m | t001, t002, t003, t004, t005 |
| [t007](./done/t007.md) | Adoption surface — **DONE** | 15m | t001, t002, t003, t004, t005 |
| [t008](./done/t008.md) | Simplify — **DONE** | 20m | t007 |
| [t009](./done/t009.md) | Test coverage — **DONE** | 40m | t007 |
| [t010](./t010.md) | Closeout | 15m | t006, t009 |

## Definition of done

- A second Journal export after an outside change saves the current ledger.
- Saving one New Entry tab keeps every other tab's draft.
- Saving or refreshing a file deleted elsewhere keeps the draft and offers to save it as a new file.
- Deleting an entry changed elsewhere closes the confirmation and offers Reload, with no generic "could not be found".
- An ended session leaves Query, Ledger Settings, Ask, Overview's Ask box and Upload Files in place with the input kept and a signed-out notice.
- Tests fail on the pre-fix code, dashboard gates pass, and each repro shows the fixed behaviour on production.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 2, 2026-12-07, verified against `main` at `011d08d83` and routed to w4 by the user via `/pmx`. It promotes five w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1292.md](./source-w5-1292.md), [source-w5-1301.md](./source-w5-1301.md), [source-w5-1396.md](./source-w5-1396.md), [source-w5-1397.md](./source-w5-1397.md) and [source-w5-1441.md](./source-w5-1441.md).
- **Evidence:** a user report of 2026-11-01 (w3-routine/650: "a false 'out of date' after every save reads as data loss to a new user") set the bar this class is held to. Five failures on the shipped production surface between 2026-12-01 and 12-05 show the same harm on other paths, and each is a "gap in" an earlier fix (w4/234, w2/123 and w4/256, w3-routine/642, w5/1167): the class has been fixed piecemeal, one path at a time.
- **Goal linkage:** **A2 — Frictionless onboarding.** The feeling is safety: a newcomer who loses a half-typed transaction, or sees a stale export reported as a success, stops trusting the app with their books.
- **Expected outcome:** after the deploy, nothing a reader types or exports is silently discarded or stale on these paths; each refusal says what happened and how to keep the work.
- **Why now:** w5 closed two of the brainstorm's seven notes today (w5/1230, every write now ends in the shared refresh; w5/1248, New Entry's notes appear in the Journal), which leaves the paths where a write can't land. Adoption surface is included because the change adds user-facing notices in 15 languages.

## Scope and dedupe

w5/1230 and w5/1248 were part of the brainstorm candidate and are already done in w5. [w5/1414](../../w5/1414.md) (Refresh drops focus) stays in w5.
