# w5 · m16 — Capitalize the dashboard the way each language does, not in English Title Case

**Worker:** worker1 **Goal:** a Spanish, Portuguese, French, Catalan, Dutch, Slovak or German reader of the web app sees headings, buttons, tabs and toasts capitalized the way their language writes them, the way the native app already does, and a test keeps it that way **Status:** done

**Estimate:** about 2¾h implementation, 3¾h including the standing closing tasks (8 tasks).

## The finding

**Severity:** minor (translation quality). Nothing is untranslated, but on one screen some phrases follow the language's capitalization and others copy the English source's Title Case. To a native speaker that reads like unedited machine output. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine), 2026-12-04 13:05–13:40 UTC. Production `https://beancount.io` was serving entry chunk `main-BBmi61Hs.js`. Local HEAD was `c7a60946a`, and every string quoted below is unchanged there, so this is not deployment lag. Isolated headless Chromium, 1440×1000 and 390×844, signed in as the QA owner. Every page was opened read-only with `?lang=<code>`.

English writes headings in Title Case ("Why Connect Your Bank?"). Spanish, Portuguese, French, Catalan, Dutch and Slovak capitalize only the first word and proper names. German capitalizes nouns (and the formal *Sie/Ihr*), never verbs, adjectives, participles or adverbs. The dashboard catalogs often keep the English capitals anyway:

- **Bank Sync** (`/ledger/<owner>/<ledger>/link`). Spanish: "Cuentas conectadas" and "Conectar una cuenta" are in sentence case, but below them are "Optimiza **T**u **F**lujo de **T**rabajo **C**ontable", "¿Por **Q**ué **C**onectar **T**u **B**anco?", "Selecciona **T**u **B**anco", "Autenticación **S**egura" and "Comenzar a **I**mportar". French on the same page: "Optimisez **V**otre **F**lux de **T**ravail **C**omptable", "Pourquoi **C**onnecter **V**otre **B**anque ?" and "Commencer l'**I**mportation". German: "Jetzt **S**tarten", "Warum Ihre Bank **V**erbinden?", "Datenschutz **Z**uerst" and "So **F**unktioniert's". On Bank Connections (`…/plaid-connections`), German has "Bank **V**erbinden" and "Keine Banken **V**erbunden".
- **Statistics** (`/ledger/open_ledger/example/statistics`). Spanish has "Últimas entradas de la cuenta" beside "Conteo de **E**ntradas por **T**ipo". Portuguese has "Últimos lançamentos da conta" beside "Contagem de **L**ançamentos por **T**ipo".
- **Income Statement.** In French the page heading is "Compte de résultat", but the browser tab says "Compte de **R**ésultat", and the chart headings are "Hiérarchie des **R**evenus" and "Hiérarchie des **D**épenses" next to "Bénéfice net".
- **Public profile** (`/ledger/open_ledger`): "Actividad **R**eciente", "Activité **R**écente" and "Atividade **R**ecente" sit under "Mostrar más libros", "Afficher plus de livres" and "Mostrar mais livros".
- **Control:** Portuguese Bank Sync is already correct ("Por que conectar seu banco?", "Escolha seu banco"), from the same English source. The native app writes the same terms in sentence case: `mobile/src/translations/es.ts` has `logout: "Cerrar sesión"`, `cashFlow: "Flujo de caja"` and `netWorth: "Patrimonio neto"`. The dashboard has `seo.logout.title` "Cerrar **S**esión", `common.cashFlow` "Flujo de **C**aja" and `common.netWorth` "Patrimonio **N**eto". The same scan finds about 3 such messages out of ~736 in each of the mobile es, fr and pt catalogs. All of them name something, such as the iOS Settings app ("Abrir Ajustes").

Approximate catalog counts. For each locale, this counts messages under `dashboard/src/**/locales/**/<lang>.ts` in which every word of four or more letters after the first starts with a capital, leaving out brand and product names and acronyms. It is a heuristic scan, so read the counts as sizes, not exact lists. German was checked by hand. The scan also skipped every message that has a `{placeholder}`, so the counts are lower bounds. Browser-tab titles were among the skipped messages, for example fr `seo.ledgerIncomeStatement.title` "Compte de **R**ésultat - {ledgerName}", nl `seo.ledgerFilesCreate.title` "Bestand **A**anmaken - {ledgerName}" and sk "Vytvoriť **S**úbor - {ledgerName}".

| Locale | ~Messages | Where they cluster |
| --- | --- | --- |
| es | 143 | `features/plaid` 34, `i18n/locales/common` + `seo` 18, `features/user-settings` 15, `features/auth` 10, `features/collaboration` 10, `features/journal` 7 |
| pt | 113 | `i18n/locales/common` + `seo` 19, `features/user-settings` 15, `features/auth` 10, `features/collaboration` 10, `features/journal` 7, dashboard home 7 |
| fr | 51 | `features/plaid` 31, `i18n` 7, Income Statement 4 |
| ca | 20 | `i18n` 7, `features/auth` 4, Income Statement and Trial Balance 6 |
| sk | ~15 | `features/auth`, `features/collaboration`, Income Statement |
| nl | 17 | `i18n` 6, `features/auth` 3, `features/collaboration` 2 |
| de | ~28 | `features/plaid` 22, plus "Sitzung **A**bgelaufen", "Hauptbuch **V**erlassen", "Mehr **A**nzeigen", "Passwort **Z**urücksetzen", "E-Mail **V**erifizieren" |

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Spanish: write the Title Case messages in sentence case — **DONE** | 40m | — |
| t002 | Portuguese: write the Title Case messages in sentence case — **DONE** | 35m | — |
| t003 | French, Catalan, Dutch and Slovak: write the Title Case messages in sentence case — **DONE** | 40m | — |
| t004 | German: lower-case the verbs, participles, adjectives and adverbs that copy English capitals — **DONE** | 20m | — |
| t005 | Guard capitalization per locale and record the rule in `dashboard/AGENTS.md` — **DONE** | 30m | w5/m16/t001, w5/m16/t002, w5/m16/t003, w5/m16/t004 |
| t006 | Simplify — **DONE** | 10m | w5/m16/t005 |
| t007 | Test coverage — **DONE** | 20m | w5/m16/t005, w5/m16/t006 |
| t008 | Closeout — **DONE** | 10m | w5/m16/t006, w5/m16/t007 |

## Definition of done

- With `?lang=es`, `fr`, `pt` and `de`, these pages capitalize every heading, button and tab the way that language does: Bank Sync and Bank Connections, Statistics, Income Statement (heading, browser tab and chart headings), the public profile `/ledger/open_ledger`, and Account Settings → Danger Zone's dialog (Spanish "Sí, eliminar mi cuenta"). Each was checked in the browser.
- A dashboard test fails on an English Title Case message in es, pt, fr, ca, nl or sk, and on a capitalized German verb, participle, adjective or adverb from t004's list. It passes on the catalogs, and it fails when one example is restored, for example Spanish `plaid.onboarding.benefits.title` "¿Por Qué Conectar Tu Banco?".
- `dashboard/AGENTS.md` (Internationalization) states the capitalization rule per locale and names the test.
- `yarn i18n:check`, `src/test/translations.test.ts`, `src/test/locale-stray-english.test.ts`, the m14 form-of-address test if it has landed, and the dashboard gates (`yarn format:check && yarn lint && yarn test && yarn build`) pass.

## Outcome

- The es, pt, fr, ca, nl and sk catalogs are in sentence case and German keeps capitals for nouns and _Sie/Ihr_ only. The rewrite also covered messages the heuristic skipped because they start with a placeholder (`importer.preview.validCount` and `errorsCount`, nl `page.reports.hierarchyListTitle`), unified pt "livro-razão", and fixed de `userSettings.userProfile` ("Benutzerprofil") and `page.dashboard.failedToLoadLedgers`.
- Two composed headings on the checked pages are whole messages now: `page.statistics.postingsPerAccount` no longer interpolates the capitalized "Account" label, and the Income Statement and Balance Sheet hierarchy cards use their tab-label keys, which retires `page.reports.hierarchyTitle`.
- Guard: `dashboard/src/test/locale-capitalization.test.ts`. A run of words fails when every word of four or more letters after its first is capitalized: two or more such words anywhere, or one in a run of up to four words. That is stricter than t005's "two or more", which would let "Actividad Reciente" through. German fails on the t004 words unless a verb is nominalized ("beim Verlassen").
- Checked in the browser on 2026-12-06 with `?lang=es`, `fr`, `pt` and `de`: the local build against the managed API.
- Left for a follow-up: report list titles and descriptions still compose capitalized section labels (`page.reports.hierarchyListTitle`, `hierarchyListDescription`, `hierarchyVisualizationDescription`), so Spanish shows "Lista de Ingresos" and "Desglose detallado de … Ingresos". Fixing them needs whole per-section messages in every locale.

## Source + Goal linkage

- **Source:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine), 2026-12-04, against `https://beancount.io` (entry chunk `main-BBmi61Hs.js`), local HEAD `c7a60946a`. The run was read-only for this finding: it opened the QA owner's synthetic ledger and the public `open_ledger/example` with `?lang=de`, `es`, `fr` and `pt`.
- **Evidence:** the rendered strings quoted above, the catalog counts in the table, and the mobile control. Searched `.pm/**` (including `done/` and `blocked/`) for title case, sentence case, casing, capitaliz*, and the quoted strings ("No Hay Bancos", "Pourquoi Connecter", "Jetzt Starten", "Libro Mayor"), and `git log` for the same terms. The only hits are unrelated: name capitalization in Open Account and the account picker (w4/010, w21/004), and ledger URLs with capitals (w3-routine/628). No item covers the catalogs' capitalization.
- **Goal linkage:** A2. A newcomer who uses the web app in their own language should read one product voice. Title Case in Spanish, French or Portuguese, and capitalized verbs in German, read as unedited machine translation, and they differ from the native app the same person may also use.
- **Expected outcome:** readers in these seven languages see the capitalization their language uses, consistently within each page and with the native app. A new message that copies the English capitals fails CI instead of adding to the mix.
- **Why now:** the bulk is concentrated (Bank Sync's onboarding, Settings and auth), and the board's own m14 is already rewriting the de, nl, es and ca catalogs for the form of address. Both milestones edit the same files, so whichever lands second rebases onto the first (several Spanish messages, such as "Cree su Primer Libro Mayor", need both fixes). Neither blocks the other.
- **Adoption surface omitted:** the change alters copy inside existing pages only. No install step, quickstart, package table or skill catalog changes. t005 records the rule in `dashboard/AGENTS.md`.
- **Sizing:** about 400 messages across seven locales, plus a guard. That is more than an hour and splits by locale, so it is a milestone, not a note.
