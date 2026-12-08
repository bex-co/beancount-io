# w4 · m65 — Smart Import takes the bank CSV you actually have

**Worker:** worker1 **Goal:** a newcomer's bank export imports on the free CSV path whatever its date spelling or extra columns, and a file Smart Import can't read is refused at once with a reason. **Status:** todo (t001–t003, t005–t007 done)

**Severity:** minor each, but together they close the free path to most bank exports at a newcomer's first import. **Estimate:** ~2½h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Smart Import reads the common bank date spellings and takes day or month order from the column (w5/1481) — **DONE** | 60m | — |
| [t002](./done/t002.md) | A recognized header with extra columns, or a trailing `,` or `;`, imports on the free path (w5/1446) — **DONE** | 45m | — |
| [t003](./done/t003.md) | Unreadable image types are refused when picked, and a refused file can be chosen again once fixed (w5/1480, w5/1313) — **DONE** | 50m | — |
| [t004](./t004.md) | Production check after the dashboard deploy | 20m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t002, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 20m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 40m | t005 |
| [t008](./t008.md) | Closeout | 15m | t004, t007 |

## Definition of done

- Month-first, day-first, dotted and slash-year bank CSVs reach Preview with every row valid and canonical dates, with no AI call; an all-ambiguous file names the order it used and lets the reader switch it; a column proving both orders is refused with the value named.
- A CSV with the four columns plus a `Balance` column, or a trailing `,` or `;`, reaches Preview on the free path; an extra currency, direction or amount column is refused with the column named.
- HEIC, TIFF and SVG are refused in the page before any upload; a server refusal of the format doesn't say "try again"; a file refused as too large can be chosen again once fixed, on Smart Import and Upload Receipt.
- Tests fail on the pre-fix code, dashboard gates pass, and the fixtures behave this way on production.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 1, 2026-12-07, verified against `main` at `011d08d83` and routed to w4 by the user via `/pmx`. It promotes four w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1481.md](./source-w5-1481.md), [source-w5-1446.md](./source-w5-1446.md), [source-w5-1480.md](./source-w5-1480.md) and [source-w5-1313.md](./source-w5-1313.md).
- **Evidence:** failures on the shipped production surface: w5/1481 (2026-12-06), w5/1446 (2026-12-05), w5/1480 (2026-12-06) and w5/1313 (2026-12-01). Causes re-verified in source on 2026-12-07: the date check is one `YYYY-MM-DD` regex (`csv-validator.ts:12`), and a header is recognized only with exactly four fields (`csv-validator.ts:586-602`). The page itself promises "Supports CSV, PDF, OFX, and image files". How often imports fail in real use is not known here: `import_failed` and `import_completed` are tracked in analytics, which this session could not read.
- **Goal linkage:** **A2 — Frictionless onboarding.** Importing a bank statement is one of the first things a newcomer does; the feeling is the relief of the first import going in, instead of a refusal with no way forward but retyping or paying for AI.
- **Expected outcome:** after the deploy, a newcomer whose bank writes `08/25/2026` or adds a `Balance` column imports it for free in one pass, and an iPhone photo is refused at once with what to upload instead. Analytics' `import_failed` share should fall against the two weeks before.
- **Why now:** w4/m61 just changed this same flow (a refused import keeps its mapping), and w5 closed w5/1277 today (Configure flags accounts not open on a row's date, `e98c891cf`). Reading AI was considered instead and rejected: a Free plan's monthly AI allowance (20,000 tokens) covers only a few statements, the model would retype every amount, and AI faces the same day/month ambiguity. Adoption surface is included because the change alters what the upload copy promises in 15 languages.

## Scope and dedupe

w5/1277 (accounts not open on a row's date) was part of the brainstorm candidate and is already done in w5 (`e98c891cf`). Smart Import's other open w5 notes stay in w5.
