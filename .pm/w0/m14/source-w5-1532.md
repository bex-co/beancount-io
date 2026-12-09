# Smart Import crashes the browser tab on a 20,000-row bank CSV (815 KB), well under the "up to 10 MB" the page promises. 10,000 rows take 8.4 s to reach Preview and 5,000 rows take 3.8 s, because Preview mounts an editable row for every transaction

**Severity:** major. The tab dies with no message, so a year of a busy account cannot be imported at all. **Owner:** `dashboard` (client only; no API change). **Estimate:** 45–60 minutes. Cause partly unverified (not profiled). **A2:** the upload copy says "Supports CSV, PDF, OFX, and image files up to 10 MB", and a 10 MB CSV holds over 100,000 rows.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-07, verifying `d5d8e7811` (w4/m65). Served from a local production build of HEAD `5f5e89def` and from production `https://beancount.io`. Isolated headless Chromium 153 (chrome-headless-shell) and headless Google Chrome, at 1440×1000, signed in as the QA owner, on the disposable `mcp-agent-eval` ledger. Preview only: every mutation and AI call was aborted, and nothing was imported.

## Repro

Upload a `Date,Payee,Description,Amount` CSV of synthetic rows (`2026-01-01,Payee 0,Item 0,-0.00` …) on `/ledger/<owner>/<ledger>/import`. Time from choosing the file until Preview stops changing:

| Rows (size) | Result |
| --- | --- |
| 5,000 (197 KB) | Preview, "5,000 Valid", after 3.8 s |
| 10,000 (390 KB) | Preview, "10,000 Valid", after 8.4 s |
| 20,000 (815 KB) | **Page crashed** (Playwright `page crashed`). The same happens in headless Chrome and on production, within about 20 s. |
| 60,000 (2.5 MB) | Page crashed |

Parsing is not the slow part: the 2-row fixtures reach Preview in about 0.26 s through the same parser.

## Cause

- `dashboard/src/features/importer/components/steps/preview/import-preview-table.tsx:188-195` renders one `EditablePreviewRow` per parsed row, with no paging or virtualization. Each row holds editable cells and their error state, so the DOM and React tree grow with the file until the renderer runs out of memory. This is the likely cause; the crash was not profiled.
- `file-upload.tsx:51-53` checks only the 10 MB byte size. Nothing limits the number of rows.

## Fix

- Preview renders a bounded window of rows: virtualize the table, or page it (for example 100 rows per page with errors first). The counts and Continue still cover every row.
- Configure and Import must also stay responsive with that many rows. Check them, and check whatever the import request accepts.
- If some row count cannot be imported in one pass, refuse the file at once with that limit named, rather than crashing.

## Acceptance

- [ ] A 20,000-row CSV reaches Preview in under 2 s on a desktop browser with "20,000 Valid", and does not crash.
- [ ] A 60,000-row CSV either previews or is refused with a message naming the row limit. The tab never crashes.
- [ ] Editing or deleting a row on a later page still updates the counts.
- [ ] A render test pins that Preview mounts a bounded number of rows for a large file. The dashboard gates pass.

**Dedupe:** searched `.pm/**` for virtualization, "large CSV", thousands or 10,000 rows, "Page crashed" and out of memory. The virtualization items are BQL results (w3-routine/631) and diffs (w3-routine/119); none covers Smart Import Preview. This is not a regression of `d5d8e7811`: production, which predates it, crashes the same way.
