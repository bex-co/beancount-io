# rt-\* ledger

Findings carried from one routine run to the next. The rules are in
[`contract.md`](contract.md#ledger): read your section before discovering,
finish a Deferred entry before hunting new ones, and write what you hand to
another routine under that routine's heading.

Format: `- YYYY-MM-DD <path or symbol> — <finding>; <why deferred or skipped>`,
newest first.

## rt-abstraction-improver

### Deferred

### Skipped

- 2026-11-19 ledger `RequestScopedGiteaClientFactory`/`IGiteaClientFactory` (`foundation/clients/gitea-client-factory.ts`) — one-product factory shape, but ~30 test files stub `getPublicApiClient` (one pins its args) and `scripts/verify-rustledger.ts` monkey-patches it; seam is load-bearing for tests, blast radius ~40 files.
- 2026-11-19 ledger `ILedgerGeneratedFileWriter`/`ILedgerEntryWriter` (zero refs outside their defining service files) — live narrow contracts in the backend-v2 donor (workflows consume both, `composition/layers.ts` wires both); ledger copies are transplant fidelity, removing them diverges the transplant for no behavioral gain.

## rt-abstraction-police

### Deferred

### Skipped

- 2026-11-26 dashboard `reports/account` → `journal/*` (7 imports), `reports/overview` → `journal-table`/`entry-context-dialog`/`ai-agent QuickAskInput` — account report deliberately embeds the journal's table/filters/pagination and the overview embeds the journal table + quick-ask; moving journal display into `common/` churns both features with no bug or drift hazard; below the value bar.
- 2026-11-26 dashboard `oauth/*` → `auth/*` forms/hooks (`consent-steps`, identity/mobile consent pages) — consent flow deliberately reuses auth's login/register/OTP forms; same-domain sharing, no duplicated rule; moving to `common/` reduces no coupling.
- 2026-11-26 dashboard `ledger-data/.../collaborators-section` → `collaboration/*` row/dialog/types — settings page deliberately composes collaborator management UI; single consumer, no drift; below the value bar.
- 2026-11-26 dashboard `user-settings/.../oidc-section` → `auth/lib/oidc-error` (`oidcErrorKey`) — one-line shared map lookup used identically by auth login page; no disagreement, single isolated cleanup below the threshold; left in place.
- 2026-11-26 backend-v2 handlers reading `layers.database.models` (`admin-api-handler`, `git-proxy-handler`, `oidc-route`, `stripe-webhook-handler`) + workflows importing `@/server/api/identity|authorization` — longstanding transport plumbing; `Identity` matches the pass-identity-as-input rule, and restructuring model access into services is out of routine scope with no proven boundary bug.
- 2026-11-26 mobile `app/` routes — thin, mount screens from `src/screens/`; no screen logic in `app/`, no violation.
- 2026-11-26 repo-wide cross-package import grep (`mobile|dashboard|cli|backend-v2|ledger|deploy|skills` across all `src/`) — zero hits; nothing to fix.

## rt-dead-code-removal

### Deferred

- 2026-11-19 backend-v2 expired TEMPORARY `__Host-authSess` retirement shim (`src/server/middleware/orphaned-host-cookie-middleware.ts`, mounted in `src/server/start-server.ts:114-127`, test in `src/server/middleware/__tests__/orphaned-host-cookie-middleware.test.ts`) — marked safe-to-delete after 2026-10-21; confirm no stranded-window tokens remain, then delete shim + mount + test. 2026-11-20 re-check: still mounted and reachable on every production request (not dead code); default JWT lifetime is 365 days (`config.ts:527`), so stranded tokens may still be valid — the repo alone cannot prove the window is empty.
- 2026-11-19 ledger `getUserApiClient` on `IGiteaClientFactory`/`RequestScopedGiteaClientFactory` (`backend-cluster/ledger/src/foundation/clients/gitea-client-factory.ts`) — zero callers in ledger (every service uses `getPublicApiClient`), but the method is live in the backend-v2 donor (`ledger-workflow.ts` ×4, `commits-service.ts` ×2 per 2026-11-20 re-check); decide transplant fidelity vs removal.

### Skipped

- 2026-11-24 cli sweep re-confirmation — vulture min-confidence-100 clean, ruff F401/F841 clean, `if False`/`while False` and commented-out `def`/`class`/`import` markers clean (3 prose false positives); only live item was the Deferred engine `infer_date_format`, shipped this run.
- 2026-11-20 cli vulture min-confidence-100 on Python 3.12.16 — clean over `src/cli`, `src/bea_engine`, `src/fava` (parses the three PEP-695 files vulture skipped on 3.11); ruff F401/F841 clean tree-wide; closes the 2026-11-18 Deferred vulture entry.
- 2026-11-20 vulture min-confidence-100 over `skills/` and the root support scripts (`check-agent-guidance`, `ci-check`, `check-bex-blueprint`, `scan-secrets`) — clean; single-file scan of `scripts/skills/test_beancount_skills.py` flags the `pattern` arg of the `load_tests` protocol hook, but the whole-dir scan is clean and unittest requires the 3-arg signature; false positive.
- 2026-11-20 marker sweeps with zero hits — `if False`/`while False` (`cli/src`), `if (false)` (`dashboard`/`mobile`/`backend-v2`/`ledger` src), commented-out `def`/`class`/`import`/`export`, "no longer used/dead code" markers.
- 2026-11-19 knip-clean with installed deps (mobile incl. production knip + graphql-operations-check, dashboard, ledger, backend-v2) — zero hits; cli ruff F401/F841 clean tree-wide and vulture min-confidence-100 clean on every file it can parse.
- 2026-11-19 cli `ask/agent.py`, `api/client.py`, `bea_engine/importing.py` (vulture-unparseable on 3.11, PEP 695 syntax) — manual occurrence sweep: every top-level symbol has exactly one use; nothing dead.
- 2026-11-19 `scripts/skills/test_beancount_skills.py` (vulture-unparseable f-string) — single-occurrence names are all `Test*` classes found by unittest discovery plus the `load_tests` protocol hook; nothing dead.
- 2026-11-19 vulture `setUpClass(cls)` unused-variable hits (8× in `scripts/skills/test_verify_*.py`) — `cls` is signature-required for the unittest classmethod override; false positives, left in place.

## rt-dup-unifier

### Deferred


### Skipped

- 2026-12-01 dashboard StackDateBalanceChart inline currency sort (primary-first, then alphabetical) vs `sortUsdFirst` (primary-first, data order elsewhere) — real ordering difference but no documented intent for legend order and no test pins it; changing it is a behavior change no test pins (STOP), left as-is.
- 2026-12-01 backend-v2 `foundation/fava/Api.ts` vs `features/gitea/client/gitea-api.ts` — both swagger-typescript-api generated files for different APIs sharing the generator's runtime; generated output is regenerated, never hand-edited.
- 2026-12-01 mobile form-screen `getStyles` (open-account/add-budget/create-ledger) + gift-icon pair + collaborator table pair — style boilerplate / different artwork (51px hand-gift vs 50px gift box) / deliberately composed settings embed; no shared-logic bug, below the value bar.
- 2026-12-01 dashboard new-directive-dialog forms (open-account/note/balance/transaction) — only RHF boilerplate + submit shell still shared after `usePendingSubmit`/`useReportDirty`/`useEntryWrite` were factored; unifying the rest needs render-prop abstractions, more complex than the copies.

- 2026-11-27 ledger ScaledDecimal family (`scaleOf`/`fromSource`/`normalizeEnginePerUnit` across `journal-running-balance.ts`, `time-clamp.ts`, `source-slice.ts`) — deliberately different precision models (Coefficient@40 + Decimal-context emulation vs Amount@28 per-op rounding, recently pinned by w31/117); unifying needs a numeric-tower abstraction, and the exponent-guard drift (`Math.max(...,0)` only in time-clamp) has no proven intent either way.
- 2026-11-27 ledger service `loadSnapshot` tails (`ledger-data-service`/`ledger-finance-service`/`ledger-journal-service`/`ledger-account-service` parse+`deriveReportAccounts`+`formatFiscalYearEnd` core) — same skeleton but per-service extras (managedPrices/managedPricePaths/unrealized/title); parameterizing needs config, more complex than the copies.
- 2026-11-27 ledger BQL scanner skeletons (`bql-from-fold` vs `bql-from-inner-tables` quote-scan loops; `bql-select-aliases` `scan` vs `window-from-guard` `topLevelWindowCall`) — same-family loops with different middles; extraction needs callbacks, more complex than the copies.
- 2026-11-27 ledger service-layer `splitTopLevel` variants (`bql-select-aliases` exported string/comment-aware no-trim copy, `bql-expression-typer` 2-arg separator copy) vs the guards' trim-and-drop-empties copy unified this run — deliberately different split semantics; unifying needs mode flags.
- 2026-11-27 ledger `directive-filter` directive-accounts vs `journal-running-balance` `nonPostingAccounts` — deliberate split (the former covers the `transaction` case, the latter is non-posting-only by name).
- 2026-11-27 ledger guard prologues (blank-literals + block-comment strip + SELECT test + alias-shadow set across composite/date-arithmetic/id-column/string-concat/group-by/mixed guards) — a few stable lines each, below the value bar.
- 2026-11-27 ledger `OPTION_LINE_RE` vs `PLUGIN_LINE_RE` — deliberately different directives sharing a documented structure (optional config group only in the latter); regexes differ by design.
- 2026-11-27 ledger intra-file repeats (`gitea-api.ts`, `ledger-journal-service.ts`, `source-slice.ts`, `window-from-guard.ts` self-clones) + test golden tables — repetition within one file, not two copies; below the value bar.
- 2026-11-21 twin pairs already guarded, verified this run: `include_glob` (`test_include_glob_preflight.py` runs both `check_glob` copies over the same inputs), `expand_path` (`test_unresolved_home_paths.py` params both modules with identical messages), `fold_account` (`test_turkish_case_fold.py` imports both), `single_line` (`test_bidi_controls_are_escaped.py` compares both), `decode_error_message` (`test_bom_ledger.py` compares both) — agree today, nothing to add.
- 2026-11-20 `cli/src/bea_engine/*` vs `cli/src/cli/*` twin re-compare — every pair agrees or is deliberately adapted, no non-deliberate drift: `amounts` shared patterns identical (`_ZERO_DIVISOR`, `_NOT_ARITHMETIC`, `JSON_FLOAT_MARKER`); `display_width`/`pad` identical; `include_glob` identical; `csv_mapper` deliberately split (engine extraction vs frontend inference); `paths` `_DESCRIPTOR` identical, `expand_path` identical, `descriptor_number`/`held_descriptor`/`refuse_too_long_name` frontend-only by design; `ledger/text` `fold_account`/`regex_reads_otherwise` logic identical, `single_line` identical modulo the frontend's shared `_escape_controls` alias, `decode_error_message` identical modulo the `UTF8_BOM` import source; `write`/`query` vs `output` `CACHE_ENV`/`not_a_load_cache`/`same_file` identical, `refuse_cache_over_ledger` deliberately adapted to each side's members source. Closes the 2026-11-17 Deferred comparison.
- 2026-11-19 mobile `filterLedgers` (`components/ledger-drawer/drawer-ledgers.ts` generic vs `screens/ledger-selection/discovery-store.ts`) — identical 3-line wrappers over the shared `ledgerMatchesQuery`; unifying saves nothing and would drag drawer imports into the discovery screen; below the value bar.
- 2026-11-19 dashboard `toIntervalEnum` (`features/ledger-data/budget/budget-chart-card.tsx` vs `budget-history-table.tsx`) — 4 identical lines, `Object.values`-driven so no missed-edit hazard; below the value bar.
- 2026-11-18 cli `bea_engine`/`cli` mirror pairs (`amounts`, `csv_mapper`, `paths`, `display_width`, `include_glob`, `ledger/text`, `protocol`/`query`/`write` vs `output`, `write` vs `launch`/`provision`, `managed_price_cache` vs `update`) — Deferred comparison done: identical or deliberately adapted (engine handles ENAMETOOLONG at point of use; descriptor/long-name helpers are frontend-only; convention vote lives only in the engine extraction copy); no non-deliberate drift.
- 2026-11-18 cli `list.py` `_account/_currency/_type/_plain_command` factories — differ by one filter option each; parameterizing needs config objects, more complex than the copies.
- 2026-11-18 cli `report.py` per-command bodies — Typer command definitions differing per report; shared parts already factored (`_ask`/`_emit_json`/`_csv_output`).
- 2026-11-18 cli `add.py` balance/price `_write` blocks — differ in request name and post-handling; unification needs mode flags.
- 2026-11-18 cli `cloud/ledger/app.py` vs `init.py` `--module`/`--property-name` options — shared option spelling, but help-text drift is cosmetic, below the value bar.
- 2026-11-18 cli `provision.py` vs `utils.py` lock tails — different locks (provision timeout/announce vs simple exclusive); shared unlock tail is six stable lines.
- 2026-11-18 cli `agent_guidance.py` templates — template text overlap, not logic.
- 2026-11-18 `bea_engine/query.py` `GuardedShell` vs `PreciseShell` — deliberately different shells; shared one-liners already delegate to module helpers.
- 2026-11-18 `bea_engine/reader.py` `list_*` functions and `updating.py`/`main.py`/`managed_load.py`/`models.py`/`report.py` small pairs — same-signature skeletons or option declarations; parameterizing needs dispatch/mode abstractions.
- 2026-11-17 mobile `ledger-guard.tsx` settings button ×3 — `settings-entry.test.ts` asserts the source appears three times.
- 2026-11-17 dashboard `use-local-storage-state.ts` vs `use-session-storage-state.ts` — merging needs a storage parameter plus a cross-tab-sync mode flag, more complex than the copies.

## rt-flaky-test-fixer

### Deferred

- 2026-12-03 cli load-cache identity wobble remainder (`test_load_cache_overlapping_write` control, `test_load_cache_outside_ledger_directory` second-read, `test_load_cache_new_includes` closure, `test_load_cache_documents` variants, `test_managed_load_cache` second-read/disable-variable, `test_doctor_roundtrip_load_cache` own-cache) — fail intermittently on filesystems where an unchanged file's mtime reads differ across processes (proven 0.5–1.2ms backward jumps on this 9p mount): upstream `input_hash` exact-mtime validity (third-party, cannot fix) and `_changed_since` snapshot-vs-postload straddle within one load (fixture settling cannot cover it); this run shipped the bea-side digest identity plus `test_load_cache_written_by_stock_tools` fixture settling.

### Skipped

- 2026-12-03 ledger `rustledger-worker-pool` (12 tests), `pattern-complexity` (53), `stock-syntax-errors` (856) — 20/20 green each on current code; worker-pool fake-timer tests restore with `useRealTimers` at the end (leaks only if an assertion already failed), no flake proven.
- 2026-11-22 cli `example --seed 1` with unbounded default range (`test_closed_stdout_replayed_output`, `test_captured_termination_reaches_child`) — seed 1 verified clean in-process across 9 month-end date-ends spanning 2 years, and seeds 2–400 clean for the current range; wall-clock drift is speculation, no proof of flake.
- 2026-11-22 cli refusal-path `example` invocations (json refusal, `--version`, misplaced-global, inverted/short ranges, destination-guard conflict, expanding-path refusal) — all raise before `capture_native` runs, so the unseeded RNG never executes; cannot flake on it.
- 2026-11-22 dashboard `report-read-retry.test.tsx` Cash-Flow retry failure (CI run 44900982238, commit 7e5f7238) — mid-branch failure in code the same branch was rewriting (`collectCashAccounts` assetsHierarchy crash); later commits on that branch fixed it and the branch merged green; never a same-commit red-to-green, not a flake.
- 2026-11-20 dashboard budget focus suites (`budget-update-focus` 20/20, `budget-search-focus` 20/20) plus `ledger-group-flyout` 10/10 on the post-aac0a0086 version, `create-file-stay-focus` 10/10 (20ms settle sleep holds), and BQL `bql/pages/index` 10/10 (c0b711467 auto-run-settle fix holds); no flake, nothing to change.
- 2026-11-20 cli `test_query_shell_hangup.py` (12 tests) 10/10 green; now runnable (python3.12 + uv present), supersedes the unrunnable half of the 2026-11-19 cli pty/signal entry — the interrupt-contract half fails deterministically for an environmental reason, handed to `rt-logic-bugfixer` as Deferred.
- 2026-11-19 mobile 19 timer-adjacent suites (`token-manager`, `foreground-refresh`, `invalidate-persistence`, `ledger-write`, `entry-write`, `use-single-entry-write`, `write-during-refresh`, `map-in-batches`, `second-link`, `authorization-completion`, `chart-accessibility`, `invalidate-ledger`, `root-field-selections`, `unsaved-edits-link`, `settle-within`, `user-avatar`, `editor-recovery`, `retry-reuses-upload`, `receipt-cancel`) — 20/20 green each in isolation (incl. under full-suite load); full `test:unit` gate green twice (5227 passed, 1 skipped).
- 2026-11-19 dashboard `ledger-collection.test.tsx` — 400ms sleeps settle a 250ms debounce; 10/10 green; assertions hold even if the debounce lands late.
- 2026-11-19 dashboard `gallery-url-search.test.tsx` — 350ms sleeps settle a 300ms debounce behind a minimum-length gate; short queries never fetch by construction, not by timing.
- 2026-11-19 ledger `entries-concurrent-write.test.ts` — sequential mocked-HTTP assertions, no timing; 10/10 green; `--detectOpenHandles` clean.
- 2026-11-19 cli pty/signal suites (`test_query_shell_hangup`, `test_native_interrupt_is_silent`) — unrunnable in this sandbox (requires-python >=3.12; system has 3.11, no uv, interpreter download blocked); not examined. 2026-11-20 update: toolchain now present, so both halves examined — hangup green 10/10 (see 2026-11-20 entry), interrupt-contract deterministically red on a libedit-readline `^C`-echo difference (see rt-logic-bugfixer Deferred).
- 2026-11-18 `dashboard/.../react-echarts` dir siblings (`client-lifecycle`, `client-legend-state`, `runtime`, `chart-empty`, `lazy-chart-error`) — 20/20 green in-suite on the fix commit; no flake, nothing to change.

- 2026-11-18 `mobile/.../date-format.test.ts` "formats thousands of dates quickly" (<300ms) — inner op measures 9–58ms; 20/20 green, margin too wide to call a flake.
- 2026-11-18 `mobile/.../select-trial-balance.test.ts` min-of-5 build timing — already hardened (min across repeats); 20/20 green.
- 2026-11-18 `mobile/.../authorization-launcher.test.ts` 20ms browser-open gate — correct path settles in microtasks; 30/30 green, not reproducible as a flake.
- 2026-11-18 `mobile/.../default-options.test.ts`, `today-watcher.test.ts`, `bounded-discovery.test.ts` — 50ms settles / wall-clock bounds with wide margins; 20/20 green each.
- 2026-11-18 dashboard `ledger-group-flyout`, `diff-viewer`, `react-native-bridge`, `prefetch`, `use-write-outcome-cache`, `locale-preload-recovery` timing tests — 10/10 green each in isolation.
- 2026-11-18 `ledger/.../pad-recheck.test.ts` + `balance-error-dates.test.ts` (<1000ms perf asserts) — inner ops measure 19–45ms; full ledger unit gate green (223 suites / 3466 tests).
- 2026-11-18 `ledger/.../lock.test.ts`, `healthz.test.ts`, `managed-price-feed.test.ts` — fake timers with restore, or no competing timing path; green.

## rt-logic-bugfixer

### Deferred
- 2026-11-26 dashboard `budgetGroupDirection` vs mobile `groupDirection` on a `"-0"` history entry — dashboard's leading `startsWith("-")` reads income (-1) while mobile's `isZeroDecimal` skip + `budgetDirection(-0)` reads expense (1); same "newest entry that has a sign decides" contract, no documented intent for sign-less negative zero, and UI writers never emit it (`budgetAmountForAccount` returns unsigned `"0"`); needs an intent call plus a reachability proof before either twin is touched.
- 2026-11-21 dashboard declared `cash-flow-role: "cash"` under Income/Expenses roots — `isCashAccountByMembership`/rows follow the five-root gate, but `BalanceSheetData` serves no income/expense hierarchy so there is no closing snapshot (liabilities/equity added this run); engine accumulates them. Needs a server field or a scope call; still open. 2026-11-21 re-check: still blocked — the dashboard server is only a proxy and the closings need a backend API field (cross-package STOP).
- 2026-11-20 cli `test_interrupt_contract.py` (3 tests) + `test_native_interrupt_is_silent.py::test_ctrl_c_during_a_forwarded_program_exits_130_silently` (2 params) — deterministic 10/10 FAIL in this sandbox, green in CI: sandbox python is libedit-readline, so ETX during `input()` raises KeyboardInterrupt in-process with no line-discipline `^C` echo (probe: exit by SIGINT, no `^C` on screen) while `_noise()` pins the echo; the exit-130 half of the USAGE.md carve-out holds — needs an intent call on whether the echo pin is backend-specific over-pinning (w3/388, w5/273).

### Skipped

- 2026-12-04 cli zero-divisor scans vs stock C-parser crash oracle (`bea_engine/amounts.py` + `cli/amounts.py` twins) — 418-case differential fuzz over comma/grouped/paren/unary divisors incl. 3000-deep nesting: zero missed crashes, nothing stock parses cleanly is refused; misgrouped commas (`0,5`) get the zero-divisor message where stock reports "Invalid number format" (message-only, both refuse); twins identical.
- 2026-12-04 cli `split_total_price` call-site sweep (`write.py`/`models.py`/`adding.py`/`report.py`) — every caller passes parser-validated lines, fast-path misreads unreachable by construction; the `@@`-judged-as-typed probe path is covered by the shed-digit fix this run.
- 2026-12-04 dashboard `currencyMinorDigits` vs mobile `currencyMinorUnits` ISO twin — 162-code battery agrees everywhere; CLF/UYW/UYI fall back to source-driven on dashboard (exact at ledger-written scales); no behavioral divergence. The one real gap found (exponent-notation digit counts) shipped this run.
- 2026-12-04 mobile `tx-category` (`matchCategory` outermost-segment rule, `comparableCurrency`, `isEquityConversion`) + `account-root` — modeled against docblocks and pins (w21/211, w21/818); every derived edge matches a documented choice; no divergence.
- 2026-12-03 mobile close-day siblings of this run's `budgetHasEnded` fix — `closedBefore` (Home listing), `closedBeforeDate` (Add-form date gate) and `isOpenOn` (same-day entries) intentionally still treat the close day as live; only the Update button moved to `<=`, matching CLI/backend/dashboard. A same-day Add-form submit degrades to the server refusal with reason+remedy, as dashboard Add does.
- 2026-12-03 mobile `single-flight`/`settle-within`/`suggestion-utils` two-posting/`calendar-date`/`plural` survey — every derived edge matches a docblock or pin; the one divergence found (close-day Update) shipped this run.
- 2026-12-03 ledger `interval-series` getPrev/getNext/`resolveInterval`/`saturate` vs vendored Fava `util/date.py` — quarter/month/week/day steps, fiscal-year/quarter begins, complete-vs-window boundaries and the year-10000 saturation all match; dashboard `i18n/plural.ts` has no no-Intl fallback so the mobile plural `many` fix stays single-package; `pt-PT`-style tags never reach the builtin (`pickSupportedLocale` matches bare `languageCode`).
- 2026-12-02 entry-accounts `ordersByOrdinal` + discrepancy `ordersByDiscrepancyPosition` — modeled every ORDER BY spelling against stock beanquery 0.2.0 and the pinned engine: unsigned bare ints are positional (leading zeros count, `00` is 0, both error at 0/out-of-range), signed/float spellings are constants both answer, qualified `e.accounts`/`entries.accounts` error on both; shipped the out-of-range rescue as this run's two findings. `ORDER BY +N` is an engine syntax error where stock answers, `ORDER BY N.M` an engine constant where stock parse-errors: engine-grammar gaps with no in-repo fix.
- 2026-12-02 entry-accounts `stockAccounts` pad branch — the oracle fixture carries no pad, but stock `get_entry_accounts` returns both pad accounts (probed 0.2.0) exactly as the port does, and IN-widening plus fills re-verified on a date-shuffled ledger (engine ids match directive indices); no divergence.
- 2026-12-02 dashboard `formatFiscalPeriod`/`fiscalPeriodStart` vs Fava `FiscalYear`/`FiscalQuarter` (13-date × 8-FYE battery) — agree wherever Fava computes; Fava's `get_prev` throws on year-0 begins while the dashboard total functions return them, but every caller absorbs that through a null fallback (`intervalStart` → latest date); no behavior change possible.
- 2026-12-02 backend-v2 `budget-account-check` vs CLI `budget_currency_bounds`/`_unopened_budget_account` twins (w1/443, w1/444) — union-of-allowed-currencies rule, single-vs-multi-open messages and nearest-opened suggestions agree; examined, no divergence.
- 2026-12-02 backend-v2 `entry-write-race`/`rename-write-race` + mobile `account-close-dates`/`suggestion-utils`/`account-search`/`calendar-date`/`settle-within` survey — thin wrappers or heavily pinned units; every derived edge matches a docblock or past pin; no divergence to prove.
- 2026-12-01 ledger `fiscal-year.ts` + directive-filter `getFiscalPeriod`/`substitute` (w31/211) — modeled against the vendored Fava `date.py`: `fiscalYearOf`/`getFiscalPeriod`/`substitute` agree on every probed edge (02-28 leap day, month >12 offsets, quarter paths); the 1–24 month clamp is `bea`'s deliberate w5/809 refusal, not a divergence; no bug.
- 2026-12-01 ledger balance-tolerance siblings of the pad-tolerance multiplier fix (this run) — engine's own balance verdicts agree with stock on the probed multiplier cases (mult 10 passes a 0.005 gap with no pad; mult 0.0 pads it), and the transaction-balance precheck plus the total-rounding recheck already thread `scanToleranceMultiplier`; only `dropPaddingWithinTolerance` hardcoded 0.5.
- 2026-12-01 cli `treeify.py` delegation guards (`_decide_pattern` column vote, `_cell_aligned` restore, arg-forwarding/output guards) — read in full, every branch pins a past w5/xxx fix with a regression test; no divergence.
- 2026-11-30 dashboard budget vs mobile `budgetHasEnded` close-day twin sweep — dashboard budget has no close-date/`endsOn`/Update-hiding concept at all, so the strict-`<` fix stays mobile-only with no drift guard; swept, nothing to mirror.
- 2026-11-30 dashboard `makeAccountMatcher` regex branch vs ledger `makeMatcher` (same `searchParams.account` string) — full-width/`(?P<>)`/`(?i)` patterns matched server-side but selected nothing locally, dropping every filtered row's amount (the w21/113 symptom); ported the ledger's folds + translations, shipped this run with a 136-cell differential battery identical on both sides; plain branch and invalid-regex fallback already agreed; no further divergence.
- 2026-11-30 mobile OAuth token/session (`token-manager` refresh dedup + generation guards, `session-record` hydration, `token-response` scope/expiry pins) + dashboard `journal-pagination`/`journal-money-flow` display — refresh serialization, terminal-error gating and expiry skew agree with docblocks and pins; pagination/money-flow are display-only with soft intent and no server twin to disagree with; no divergence to prove.
- 2026-11-30 mobile `series-util.ts` + account balance-series callers (`carryBalanceToToday`/`forwardFillMonths`/`rangeStartMonth`/`flowAnchorMonth`/`filterBalanceSeriesByRange`/`balanceSeriesBaseline`/`alignMonthlySeries`, every caller passes a monthly series) — modeled; the one divergence found (change-only fallback with a current value kept future-dated points, w21/516) shipped this run; no further divergence.
- 2026-11-30 mobile `decimal-number.ts` ↔ dashboard `beancount/decimal-number.ts` twin (parse/negate/abs/sum/fractions/gcd identical; `roundDecimal`/`compareDecimals`/`decimalOf`/`isZeroDecimal` mobile-only, no dashboard twin) — examined, no divergence.
- 2026-11-29 ledger `tolerance_multiplier` spellings the WASM engine rejects but stock accepts (surrounding spaces, a leading `_20`) — engine checks at the default while stock applies; the precheck mirrors the engine (the write path's booker), so all three agree on every other spelling; needs an engine change, not a routine fix.
- 2026-11-29 ledger `time-clamp` summarize modeling vs beancount `summarize.py` (`get_open_entries` earliest-wins, `create_entries` signs, balance culling, conversion insertion, truncate) — all agree; the one delta (synthetic S sorts after a same-day price, stock sorts it first via lineno 0) is latent only (journal drops S, plaintext export drops prices/opens, reports sum), so no fix.
- 2026-11-28 dashboard `csv-validator` ↔ cli `csv_mapper` amount twin (separator votes, 20 column conventions incl. adversarial junk/exponent/trailing-dot columns, ~90 parse cells ×2 modes) — agree everywhere except the comma-mode point-decimals shipped this run; the `"$"` empty-vs-invalid reason split refuses both ways (cosmetic); examined, no further divergence.
- 2026-11-28 dashboard `parseAmount` exponent acceptance (`1e5`, `+2.5e1`, `1e30`, both modes) vs CLI scientific refusal — dashboard side is pinned ("accepts fractional and signed scientific forms") and docblocked, CLI side is deliberate; conflicting intent with no bank-export path writing exponents; left alone.
- 2026-11-28 ledger rustledger `scaleOf` exponent-guard drift (`time-clamp` clamps, `journal-running-balance` does not) — a negative scale needs the dot at/after an exponent marker (`1e2.5`), which BigNumber already rejects; unreachable on real engine/plain-decimal sources; no divergence.
- 2026-11-27 mobile+dashboard entry-write twins (`entry-write.ts` both) + backend-v2 `runIdempotentEntryWrite`/`redis-idempotency` — claim/release/complete ordering, canonical request hash, `requestInProgress` marker and fail-open store all agree; examined, no divergence.
- 2026-11-27 mobile two-posting suggestion ordering — both journal servers return newest-first (ledger service `.reverse()` mirroring fava `get_journal`; backend-v2 proxies fava), matching the `oldest` tie-break and the w21/833 pin; examined, no divergence.
- 2026-11-27 mobile single-entry-refusal twin vs dashboard (`ledger-refusal.ts` vs `single-entry-refusal.ts`, every `entry-tokens.ts` shape + backend-v2 empty-content) — control-character pair shipped this run; `newContent is empty` unreachable from mobile (edit screen guards blank client-side, w21/120); no further divergence.
- 2026-11-27 dashboard `import-duplicates` + `parseDecimalNumber` — same-day/amount/account/currency matching, one-for-one counting, exponent/zero normalization, full-window paging; the `decimalKey` `"-0"` branch is dead (the parser already drops the sign) but harmless; examined, no divergence.
- 2026-11-27 valueless-option siblings of the overview `entryFile` fix (this run): backend-v2 `getLedgerBcioOptions` `?? null` passthrough ×10, mobile (zero `bcioOptions` consumers), ledger `entries.ts` `||` fallbacks, receipt workflow `||` (#273) — projection stays a faithful fava mirror and the one live consumer now falls through, so no further change; examined, no divergence.
- 2026-11-26 backend-v2 CLI-auth ceremony siblings of #276 (`authorize`/`deny`/`consume` claims, Redis-TTL expiry, user-code alphabet, `remainingTtlMs` floor) — modeled approve/deny/consume races and the expiry path; single-decision and single-redemption claims serialize every pairing, expired records vanish by TTL, minted-but-unrecorded tokens are dropped not stored; examined, no divergence.
- 2026-11-26 cli OFX source-account twin (`bea_engine._source_accounts` vs `import_._ofx_identities`) + `_decode_ofx` charset gate — modeled aggregate/recipient/close-tag edges, twins agree on ASCII inputs; unknown-charset refusal is pinned, `CHARSET:NONE` has no documented intent either way; examined, no divergence.
- 2026-11-26 mobile budget twins (`budget-selectors.ts` vs dashboard `budget-utils.ts` grouping/direction/daily-rate walks, backfill + fast-path agreement) + `account-frecency.ts` buckets/tiebreaks + `valuation.ts` cadence/staleness/`splitUnitsByCost` + `selectTrialBalance*` row keys — modeled edges against docblocks and pins; every derived edge matches a documented choice; the one divergence found (CLI-auth approve/deny race) shipped as its own fix, the `"-0"` direction twin deferred above.
- 2026-11-26 dashboard `calculateBudgetForInterval` unpinned shapes (quarterly/yearly chart intervals, weekly directive over a full month, weekly chart straddling Jan/Feb and leap-day Feb 29, all-future directive) — six probes all match the daily-equivalent rule; per-day period lookup already handles month-length and DST edges; scratch removed.


## rt-logic-simplifier

### Deferred

### Skipped

- 2026-11-21 cli `bea_engine/importing.py:answer` row-classification chain — ~300-line duplicate/twin/counterpart dispatch interleaved with price/balance/directive handling and preview assembly; every branch pins a past w5/xxx fix and shares mutable loop state (`identities`, `dated`, `batch_rows`, `texts`/`included`); splitting it is single-use helpers plus re-threaded state, below the value bar.
- 2026-11-21 cli `report.py:_register` (194 lines, w1/337 flow branch) and `_cash_flow` re-check (w1/m49 refactor, w5/1057 fix landed since the 2026-11-19 skip) — still sequential stages with early exits, every branch pins a past fix; extracting further is single-use helpers, below the value bar.
- 2026-11-21 mobile `budget-screen/selectors/budget-selectors.ts` (`budgetForIntervalExact` fast-path + day walk) — backfill/governing/effective-from branches each pin a past w21/xxx verdict fix (301/622/762); factored small helpers already, no interleaving to split.

- 2026-11-19 cli `report.py` `_cash_flow` — 241 lines but every branch pins a past w5/10xx/11xx cash-flow fix; extracting it further is single-use helpers, below the value bar.
- 2026-11-19 cli `ledger/adding.py` `_transaction` — 200 lines of sequential validation gates with early refusals, no interleaved concerns to split.
- 2026-11-19 cli `ledger/updating.py` `_transactions` preview/apply branches — shared steps already live in `_plan_rows`/`_validate_plans`/`_row_payload` helpers; the two-phase shape is deliberate, not drift.
- 2026-11-19 cli `report.py` `_display_precision`/`_typed_precision`/`_written_transaction_precision` — precision-capping logic where each branch pins a past over-precision fix (w5/093, w5/946); below the value bar.
- 2026-11-19 cli `bea_engine/csv_mapper.py` `extract` — 165 lines but sequential stages with early `continue`s, no deep nesting or re-derived state.
- 2026-11-18 mobile `resolve-app-link.ts` — switch dispatch over ledger paths, flat with early returns; churn is new-route fixes, not convolution.
- 2026-11-18 mobile `account-search.ts` (`fuzzyMatch`, `filterAccounts`) — scoring is factored with the cubic-exact proof in comments; no interleaving to split.
- 2026-11-18 mobile `number-utils.ts` / `valuation.ts` (`selectValuation`) — long but already split into named helpers by prior runs; remaining length is domain breadth, not nesting.

## rt-shipped-feature-inliner

### Deferred

### Skipped

- 2026-11-19 backend-v2 `plaid-sync` scheduler `enabled: false` (`src/scheduler/job-scheduler.ts:105-109`) — deliberate fallback documented in ADR028 (gap G7 "the fallback sync is off", decision D3 to enable it is pending); scheduler test pins "plaid-sync always disabled"; pending decision, not a finding.
- 2026-11-19 mobile `config.features.agentChat: false` — owner-gated off, permanently out of scope per this routine's skill and `mobile/.pm/DO_NOT_DO.md`; the route guard and home card stay.
- 2026-11-19 backend `featureFlags` GraphQL field + REST `/api-gateway/v1/feature-flags` + MCP resource — cross-package contract consumed by mobile/CLI; removal is a universal STOP, reported not fixed.
- 2026-11-19 deployment-fact switches (`SELF_HOST`, `SSH_PROXY_ENABLED`, `OIDC_*`, `OAUTH_JWKS_FROM_AUTH_SECRET`, dashboard `emailDelivery`/`selfHost`/`spendingReportSubscription`, `analyticsEnabled`) — vary by environment (self-host vs managed) by design; deliberate, not single-value.
- 2026-11-19 CLI user-managed switches (engine `beangulp`/`beanprice` enablement, `BEA_NO_*`, `BEANCOUNT_DISABLE_LOAD_CACHE`, `CI`, `BEA_TOKEN`) — vary per user invocation; deliberate opt-outs, not shipped-feature gates.

## rt-useless-test-pruner

### Deferred

### Skipped

- 2026-11-23 dashboard expect-free sweep (6700 it/test blocks, brace-matched honoring file-local `expect*` helpers; 17 flags triaged, residual all real) — hollow `ledger-file-view` pair deleted this run (integration 8 + errors 23 tests, sabotage-proven green); `getBy`-throws bodies and `it.each`-table bodies are this sweep's blind spots.
- 2026-11-21 ledger `src/shared/logger/index.test.ts` remaining 23 tests — doesn't-throw/level/child-behavior/async-context/allowlist pins all hold behavior (re-proved 2026-11-21: emptied `LOGGABLE_CONTEXT_KEYS` reds the same 4 allowlist tests); kept per the proof rule.
- 2026-11-21 ledger `src/shared/lock/lock.test.ts` remaining 5 behavior tests — re-proved 2026-11-21: `acquire` stubbed to return without running the callback reds all 5, both existence tests stay green; kept per the proof rule.
- 2026-11-20 cli 13 new test files (`test_update_self_cancel`, `test_balance_pad_omit_messages`, `test_into_unincluded_missing_directory`, +10) — AST sweep: every test function carries real asserts; subprocess-based suite, no mock/tautology shapes.
- 2026-11-20 backend-v2 capital-gains parity ×3 + ledger `flow-valuation-date.test.ts`/`account-journal-flow.test.ts` — exact `toEqual` pins on every surface/rate; reviewed, all real.
- 2026-11-20 dashboard `sankey-colors` scheme-mapping tests + `cash-account-status.test.ts` — mapping/toEqual pins; swapping a mapping reds its own test, so the proof rule keeps them.
- 2026-11-20 dashboard `no-cash-accounts`/`account-balances-card-period`/`use-import-duplicates`/`budget-summary-day` — every test pins exact output (activity-filter string, period hrefs, page-bound requests, summary day); reviewed, all real.
- 2026-11-19 backend-v2 `metrics-definitions.test.ts` `toBeInstanceOf(Histogram/Counter/Gauge)` — pins each metric's type; swapping a type turns its own test red, so the proof rule keeps them.
- 2026-11-19 backend-v2 `error-logging-plugin.test.ts` "should return an object with didEncounterErrors handler" — dropping the handler from the plugin's return turns it red; weak but real wiring pin.
- 2026-11-19 backend-v2 `legacy-posting-amount.test.ts` "is what the legacy workflow parses..." — source-grep pin on the `parsePostingAmount(posting.amount)` call site goes red when the workflow stops using it; real.
- 2026-11-19 cli zero-divisor twins (`test_engine_zero_divisor_tags` vs `test_format_crash_isolation` `test_tags_and_links_hold_no_divisor`) — identical bodies are a deliberate ADR014 mirror pinning both twins, plus a pattern-equality guard; sabotaging one twin reds only its own.
- 2026-11-19 cli near-duplicate pairs (`test_human_import_warns_with_renamed_roots` across close-drained/close-tree files, `test_plain_check_names_it_too` across missing/repeated-include files) — differ in asserted account/location helper per feature; each reds under its own sabotage.
- 2026-11-19 cli 48h AST assert sweep (36 recent test files) — every test function carries real asserts; subprocess-based suite, no mock/tautology shapes.
- 2026-11-19 dashboard `conversion-select.test.tsx` "should use default USD currency when not specified" — near-duplicate of the "renders with USD value" twin above it (both render value="USD" and assert the Converted-to-USD label); corrupting the label turns both red, so the proof rule keeps them.
- 2026-11-19 mock-API self-assertion shape (`expect(vi.mocked|vi|jest).toBeDefined()`) repo-wide (mobile/dashboard/ledger/backend-v2/skills) — zero hits; the 2026-11-18 dashboard instances stay pruned.
- 2026-11-19 brace-aware expect-free `it` sweep (dashboard/mobile/backend-cluster/ledger, 577 files) — every flag was a `throw`-assertion mobile test or a parser miss on `test(`/multi-line bodies; sampled the flags, all real.
- 2026-11-19 cli AST assert-free-function sweep — hits assert via `_refuse_*`/`run_doc`/raising-validator helpers as in the 2026-11-18 sweep; no new shape.
- 2026-11-18 duplicate neighboring `it` bodies repo-wide (dup-body sweep, ~30 files incl. star/unstar init-loading twins, ssh-keys twins, encode twins) — twins go red under sabotage, so the skill's proof rule keeps them; no vacuous twin found.
- 2026-11-18 cli/tests assertion-less-per-function sweep (~40 hits) — every hit asserts via local `_assert_*`/`_refuse_*`/`run_doc`/`_applies`/`_replays` helpers or raising validators; sampled 8 files, all real.
- 2026-11-18 `expect(vi.mocked(...))` with-args call assertions (reconciliation-page, write-outcome, create-file-pending) — real wiring pins, not the bare-`vi.mocked` shape; left in place.
