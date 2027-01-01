# Ledger pages: how soon the header and sidebar respond

On a phone-class connection a ledger page is drawn long before it can act: the
server's HTML shows the header and sidebar within a second or two, and their
controls stay unavailable (each is gated until hydration, so a click is
refused rather than lost) until the browser has downloaded and run the
JavaScript that hydrates them. Production QA measured the wait at 7.4–7.5 s
signed in and 9.6–9.8 s signed out on Fast 3G with a 4× CPU slowdown
(w5/1438, 2026-12-05). This document records how that window is measured, what
it was made of, what w1/m51 took out of it, and the budgets that keep it out.

## Measuring it: `yarn perf:interactive`

From `dashboard/`, after a production build:

```sh
yarn build
yarn perf:interactive --record    # once: records the public example ledger
yarn perf:interactive             # median of 3 per route, as JSON
```

The script uses Node built-ins and an installed Chrome (`--chrome` or
`CHROME_PATH` to choose one); it adds no dependency and needs no credentials.
For each route it:

- starts `scripts/perf-fixture-api.mjs` in replay mode with 400 ms per GraphQL
  operation (`--base-delay-ms`), anonymous for the public overview and with
  `--synthetic-owner` for the signed-in Files page;
- serves `.output` (`--output` for another build) through a local HTTP/2 proxy
  that gzips responses at level 9, as production serves HTTP/2 with
  compression; the proxy's certificate is a throwaway made with `openssl`;
- opens the route in a fresh browser context with DevTools' Fast 3G
  (562.5 ms latency, 180,000 B/s down, 84,375 B/s up) and 4× CPU slowdown,
  at 1440×1000 unless `--viewport` says otherwise, after one unthrottled
  warm-up load;
- records, every 50 ms from navigation, when each named control is first drawn
  and when it can act: React has attached its props, one of them handles an
  event, and the control is no longer disabled.

Chrome resolves no host but `localhost`, so after `--record` nothing leaves the
machine; the build's API origin (`VITE_API_URL`) is redirected to the fixture.
`--record` itself reads anonymous public-ledger responses from the upstream API
once and stores them in `tmp/perf/fixtures.json` (ignored by git).

Other flags: `--routes overview,files`, `--runs N`, `--out file.json`,
`--resources` (every resource with its timing and gzip size), `--trace dir`
(a DevTools performance trace per run) and `--http1` (no proxy: the local
server's own HTTP/1.1, uncompressed).

Each route reports its controls' medians and range, `lastReadyMs` (the last
named control able to act), `jsGzipBytesBeforeReady` (gzip JavaScript that
finished downloading before then), `documentWaitMs`, the JavaScript download
window and main-thread time, plus every run and any console error or
exception it logged.

The controls are w5/1438's. Signed out on `/ledger/open_ledger/example`:
the sidebar's **Search accounts...**, the **Reports** group's disclosure and
**Collapse sidebar**. Signed in on `/ledger/open_ledger/example/files/tree/main`:
the header's **Help and support**, **Import** and **User menu**, and the
sidebar's ledger switcher. Below 768 px the sidebar is not drawn before
hydration and the signed-out header has none of these, so a phone viewport
measures the signed-in Help and user menu only.

### Repeatability

Within one invocation the three runs agree closely: across the six final
runs below, the overview's controls could act between 6,416 and 6,530 ms and
the Files page's between 5,559 and 5,624 ms. Between sessions the same build
drifts by a few percent: the baseline build's medians were 8,230 and 7,021 ms
in t001's session and 8,030 and 6,920 ms in the final one. Compare two builds
by measuring them alternately in one session, as the results below do.
Every run lists console errors and exceptions; none had any. One overview run
in about sixty took 83 s, with 53 s of main-thread work and 838 KB of
JavaScript before its controls could act; it did not recur in the six runs
repeated straight after or in any run since, and its cause is unknown, so a
median far from its range is worth a second run before it is believed.

## Baseline (t001)

Measured at `cc6a0b57c` (the commit before the changes), built with
`VITE_API_URL=https://beancount.io/api-gateway/` as CI builds it, on an Apple
Silicon Mac with Chrome 159.

| Route | Run | Drawn | Could act | Document wait | JS before then (gzip) | JS downloading | Main thread |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| Overview, signed out | 1 | 1,370 ms | 8,128 ms | 1,293 ms | 668,366 B | 1,309–7,149 ms | 1,862 ms |
| Overview, signed out | 2 | 1,364 ms | 8,230 ms | 1,284 ms | 668,366 B | 1,304–7,144 ms | 1,964 ms |
| Overview, signed out | 3 | 1,401 ms | 8,247 ms | 1,322 ms | 668,366 B | 1,348–7,213 ms | 1,949 ms |
| Files, signed in | 1 | 917 ms | 7,021 ms | 838 ms | 625,339 B | 856–6,271 ms | 1,229 ms |
| Files, signed in | 2 | 988 ms | 7,053 ms | 892 ms | 625,339 B | 919–6,349 ms | 1,485 ms |
| Files, signed in | 3 | 962 ms | 6,979 ms | 878 ms | 625,339 B | 900–6,317 ms | 1,194 ms |

Medians: the overview's three controls could act at **8,230 ms** and the Files
page's four at **7,021 ms**, after 147 and 140 script downloads of 668,366 and
625,339 gzip bytes. Every control on a page became able to act in the same
frame; "Drawn" and "Could act" are the first and last of them.

Each run splits into three parts. **Document wait** is the time to the HTML's
first byte. **Downloading** runs from the first script request, which the
HTML's `modulepreload` links start together, to the last script finishing:
about 5.8 s on the overview and 5.4 s on Files. **Main thread** is the renderer's busy time up to the last
control: parsing and running the entry, then hydration. A trace showed the
entry chunk itself arriving last — Chrome's throttling shares the bandwidth
between every request in flight, and it is the largest — then about 150 ms
evaluating it and about a second hydrating before the controls could act. The time
to act was therefore set by the total bytes downloaded before hydration (all
JavaScript plus the CSS, fonts and images competing with it) and then by how
much of the page hydrated before the header and sidebar committed.

**Against production.** w5/1438 measured the signed-in controls acting at
7.43–7.48 s; the local baseline's 7.02 s is within 7% of that. Signed
out, production's 9.55–9.84 s compares with 8.23 s locally, 14–16%
sooner: production drew the page at 2.3–2.6 s against 1.4 s here, because its
server answered the overview's document more slowly than the 400 ms-per-query
fixture does (2.4–3.8 s unthrottled on 2026-12-14, outside this milestone).
Production also compresses with Brotli rather than gzip. Both are within 20%,
so the local setup stands in for production's hydration window.

**The HTTP/1.1 queue.** Served directly by the local server over HTTP/1.1,
uncompressed, the baseline took 22.5 s on the overview and 19.7 s on Files (one run each; 20.8 and 18.1 s for the final build): Chrome opens six connections to an
origin and queues the other 140-odd preloads behind them, and every byte
travels uncompressed. Production serves these over HTTP/2, so every
measurement here goes through the proxy.

### What first paint did not need

Ranked by the gzip bytes each added before hydration; none is needed to draw
the server's HTML or to let the header and sidebar act.

| What | Gzip bytes before hydration | Pulled in by | Pages |
| --- | ---: | --- | --- |
| Markdown renderer (react-markdown, rehype-raw's `parse5`, micromark, mdast/hast) | 100,600 | `common/components/readme-card.tsx` → `markdown-renderer.tsx`; the README is drawn by the server | both |
| Translator notes (`description`) in the English catalogs | 26,300 | `i18n/init.ts` → `i18n/locales/en.ts`, every catalog | both (entry) |
| `zod` classic, every schema type and its methods | 19,700 | route `validateSearch` schemas (`import { z } from "zod"`) in 30 modules | both (entry) |
| Every route's loader | 16,700 | `routeTree.gen.ts` → each route's non-split `loader` | both (entry) |
| English for pages not on screen (importer, plaid, receipt, BQL, budget, user settings) | 17,701 | `i18n/locales/en.ts` | both (entry) |
| React Hook Form, its zod resolver and the Create Ledger form | 15,100 | `ledger-layout/ledger-switcher.tsx` → `ledger-list/components/ledger-form.tsx`, for a dialog that opens on a click | both |
| `culori` with every colour space | 14,800 | `common/lib/chart/color.ts` (`import … from "culori"`) for the overview's chart colours | overview |
| The Journal's table, for Recent activity's rows | 13,600 | `reports/overview/components/recent-activity-card.tsx` → `journal/components/journal-table.tsx`; the rows are drawn by the server | overview |
| date-fns `parse` and its 40 parsers | 3,900 | `ui/date-picker-utils.ts` → `isoDateToCalendar` | both (entry) |
| A 256 px logo (PNG, not JavaScript) for a 32 px mark | 22,486 | `ledger-switcher.tsx`, preloaded by React | both |

The rest is what hydration runs: React DOM, Apollo Client, the router,
i18next, the generated GraphQL documents (about 12,000 gzip bytes in the entry, left
alone), Radix primitives behind the header's menus and the sidebar, and each
page's own component.

## What changed (t003–t005)

- **The README and Recent activity hydrate after the page.** Their code loads
  on demand (`lazyComponent`, `src/common/lib/lazy-component.ts`), starting as
  the page module runs. `KeepServerMarkup` (`src/common/components/`) leaves
  the server's markup in place until the code arrives; if an update reaches
  the boundary first, its fallback repeats that markup rather than blanking
  it. A chunk that fails to load shows `RouteChunkError` (the network error
  and **Try Again**, which reloads) in their place.
- **The page body hydrates after the header and sidebar.** The ledger layout
  puts its `Outlet` in a memoized Suspense boundary, so React commits the
  layout, and its gates open, before it hydrates the page's tables and cards.
  Every readiness gate is unchanged.
- **Click-only code loads at its trigger.** The Create Ledger form loads when
  the ledger switcher opens and shows a skeleton if a click beats it.
- **The entry chunk sheds what no first paint needs.** Translator notes are
  stripped from every catalog in the browser build (`vite.config.ts`); route
  loaders split like components; the English of pages reached only through
  their own routes registers when their page module runs
  (`src/i18n/english.ts`, with a guard test that no shared code names those
  keys and that every route into the feature registers them; the server and
  unit tests register all of it); search schemas use `zod/mini`; and
  `isoDateToCalendar` reads `yyyy-MM-dd` itself, proven equal to date-fns
  `parse` by test, which leaves `parse` to the date inputs.
- **Libraries are imported for the parts used.** `culori/fn` with the four
  colour spaces the theme and palettes use.
- **Smaller competing bytes.** The switcher's logo is a 64 px PNG (3,414
  bytes; 96 px on 3× screens). The time-zone cookie for the next server render
  is written once the page is idle instead of mid-hydration.

The entry chunk (`yarn perf:locales`) went from 367,504 to 295,920 gzip bytes,
19.7% below the 368,426 of 2026-12-11.

## Results (t007)

The same setup, with the baseline (`cc6a0b57c`) and final builds measured
alternately, twice each, in one session: six runs per build and route, medians
below, ranges across the six.

| Control (1440×1000) | Drawn, before → after | Could act, before (range) | Could act, after (range) | Sooner |
| --- | --- | --- | --- | ---: |
| Signed out, overview: **Search accounts...** | 1,362 → 1,384 ms | 8,030 ms (7,998–8,106) | 6,481 ms (6,416–6,530) | 19.3% |
| Signed out, overview: **Reports** disclosure | 1,362 → 1,384 ms | 8,030 ms (7,998–8,106) | 6,481 ms (6,416–6,530) | 19.3% |
| Signed out, overview: **Collapse sidebar** | 1,362 → 1,384 ms | 8,030 ms (7,998–8,106) | 6,481 ms (6,416–6,530) | 19.3% |
| Signed in, Files: **Help and support** | 919 → 923 ms | 6,920 ms (6,897–7,001) | 5,596 ms (5,559–5,624) | 19.1% |
| Signed in, Files: **Import** | 919 → 923 ms | 6,920 ms (6,897–7,001) | 5,596 ms (5,559–5,624) | 19.1% |
| Signed in, Files: **User menu** | 919 → 923 ms | 6,920 ms (6,897–7,001) | 5,596 ms (5,559–5,624) | 19.1% |
| Signed in, Files: **ledger switcher** | 919 → 923 ms | 6,920 ms (6,897–7,001) | 5,596 ms (5,559–5,624) | 19.1% |

| Page | JS before the controls could act (gzip), before → after | Script downloads | Entry chunk |
| --- | --- | --- | --- |
| Overview | 668,366 → 468,701 B (−29.9%) | 147 → 152 | 367,504 → 295,920 B |
| Files | 625,339 → 432,495 B (−30.8%) | 140 → 138 | (the same entry) |

At 390×844 the signed-in Files page's **Help and support** and account menu
could act at 6,839 ms before and 5,539 ms after (19.0% sooner; three runs each,
alternately).

**Against t001's baseline.** The definition of done compares with t001's
baseline (8,230 and 7,021 ms). Against it, the final build's controls act
21.3% sooner on the overview and 20.3% sooner on Files (medians of the six
runs; 21.3% and 20.1% for the first three). Measured alternately with the
baseline build in one later session, the gain is 19.3% and 19.1%: that session
ran the same baseline build 2.4% and 1.4% faster than t001's did. The bytes
before hydration fell 29.9% and 30.8% either way.

**Chunk count.** A build that merged chunks under 3,000 bytes into their
neighbours (Rollup's `experimentalMinChunkSize`) cut the overview to 86
requests and 5,934 ms, but grew the entry by 6,551 bytes and made Files later
(5,778 ms): it pulled `zod`'s classic API and other on-demand code back in
ahead of hydration. It is not part of this change; how a ledger page's chunks
are grouped is worth its own measurement.

An early click lands on a disabled control in both builds — w5/1438's fix
gates each of them until hydration — so the "clicked" and "after settling"
columns of w5/1438's table read the same before and after: the click is
refused, and the first click once the control can act opens it (the hydration
tests in `common/components/ledger-layout/__tests__/` cover each). What moved
is when that happens.

## Budgets (t006)

`yarn perf:locales` runs in CI after the production build and now fails when:

- the entry chunk exceeds **300,000** gzip bytes;
- the JavaScript a ledger page downloads before hydration, the entry plus every
  chunk its matched routes modulepreload, exceeds **477,000** gzip bytes on the
  overview or **439,500** on the Files tree; these static sums are within 400
  bytes of what `perf:interactive` measures before the last control can act;
- either page preloads code it now loads on demand (the Markdown renderer, the
  Journal table, the Create Ledger form and its write, the way to Stripe's
  portal, React Hook Form, `zod` classic, date-fns `parse`, `culori`'s full
  entry);
- English a feature loads with its pages is in the entry; or
- a note to translators is in the entry.

| Gzip bytes | After w1/m51 | 2027-01-01 | After w31-routine/760 | After w31-routine/761 | Budget |
| --- | ---: | ---: | ---: | ---: | ---: |
| Entry chunk | 296,003 | 300,305 | 295,484 | 289,817 | 300,000 |
| Overview | 468,485 | 479,477 | 472,795 | 466,730 | 477,000 |
| Files | 432,284 | 442,715 | 436,033 | 429,083 | 439,500 |

The check counts each file with even letters in place of the content hashes in
the names it spells, and the table counts every build so. A change anywhere in the dashboard changes some of those
hashes, and so moved the sums by up to 180 bytes for pages it did not touch.
The same code now gives the same sums, and only a change in what a page loads
moves them.

To make room, first look for what the browser does not use at all. The English
of a feature with its own pages can load with them (`src/i18n/english.ts`): the
keys that other code names go to `src/i18n/locales/common/`, and a component
that another page shows imports the feature's `english.ts` itself.
`src/i18n/__tests__/deferred-english.test.ts` checks both.

CI checks bytes rather than time. `perf:interactive` needs a recorded fixture
(one read of the production API) and an installed Chrome, and a 4× CPU
slowdown on a shared runner multiplies that runner's own variance; the byte
sums do not vary between runners, and on this setup time to act follows them.
Run `yarn perf:interactive` against the previous build when a change touches
what a ledger page loads before hydration.

## Limitations

- One machine, a recorded public ledger and a fixed 400 ms per query stand in
  for production; Brotli in production makes every byte count a little less.
- Fonts (Geist and Geist Mono, 52,528 gzip bytes on the overview) and the
  stylesheet (37,590) still share the bandwidth before hydration; they are
  needed to draw the page and are outside this milestone.
- Production has not been re-measured: that waits on a dashboard deploy at or
  after the last w1/m51 commit (w1/596).
