# Dashboard

Rules for the `dashboard/` web client that its tests and lint cannot check; feature guides under `src/features/` add their own.

The handoff and CI checks are `yarn format:check`, `yarn lint`, `python3 ../scripts/test-changed.py dashboard` (the tests the change can affect; CI runs them all on a schedule), `yarn build`, and `yarn perf:locales`. Run the budget check after the production build.

- Route files in `src/routes/` stay thin and import the feature page or loader. Features never import each other; shared code goes in `src/common/` (old crossings are frozen in `src/test/feature-isolation.test.ts`).
- Shared Radix-based primitives live in `src/common/components/ui/`; features compose those instead of importing `@radix-ui/*`.
- `yarn codegen` owns `src/graphql/definitions.ts`; never hand-edit generated output.
- Keep server-only config and calls out of browser bundles (`*.server.ts` modules, server functions). Every `VITE_*` value ships to the browser: never a secret.
- Use plain function components, not the `FC` type.
- Components translate with `useTranslations()` (`@/common/hooks/use-translations`), not react-i18next's `useTranslation`.
- New copy: add the English key, run `yarn i18n:prepare`, then translate every `[TODO]` in all 15 locales. Address the reader as German _Sie_, Dutch _je_, Spanish _tú_, Catalan _vós_, French _vous_, Chinese 你, Slovak _vy_, Ukrainian _ви_, Bulgarian _вие_, Russian _вы_, and Portuguese _você_ (`src/test/form-of-address.test.ts`). Catalan and Bulgarian commands on buttons and menus keep forms like _Desa_, _Torna-ho a provar_, _Запази_, and _Опитай отново_. A count is a plural family (`key_one`, `key_other`, …) called as `t(key, { count })`, never `{count} item(s)`.
- Translations never copy English Title Case: Spanish, Portuguese, French, Catalan, Dutch and Slovak capitalize only the first word and proper names ("Actividad reciente"); German capitalizes nouns and _Sie/Ihr_, never a verb, participle, adjective or adverb ("Bank verbinden"). `src/test/locale-capitalization.test.ts` checks the six sentence-case locales and the German words fixed so far.
- Amounts stay API decimal strings: format with `useFormatNumber()(value, currency, fractionDigitsOf(source))`, add with `sumDecimalNumbers`; views of what the ledger holds render `<LedgerAmount>` (never rounded).
- Refetches keep old `data`: never swap a shown page or editor for a loading or error view while `data` exists. `useReadFailure` (inside `QueryView` too) tells a failed refresh, which keeps the content and raises the shared toast, from a failure that takes its place. Use `useOptionalRead` for a read the page can do without, and `useCombinedRead` for figures computed from several. A route loader hands a failed read to `rethrowEntityRouteError`, which leaves a page that holds typed text in place.
- Writes go through `usePendingSubmit`/`usePendingAction` with fields locked and `<DialogContent busy={pending}>`; a failed write keeps its draft mounted; dirty dismissals go through `useDiscardDraftGuard`. A page holding unsaved input renders `PageDraftGuard`, dirty only while the input differs from what a reload would show; the page's own exit after a save passes `ignoreBlocker`.
- A failed read offers Try Again in place (`QueryView` `onRetry`, or `useReadFailure` checked before the loading branch). Keep the page and the reader's selections. Use `isRetryableQueryError` for backend input refusals and `ReadErrorAction` to offer Clear all for a refused shared filter. A statement page keeps its toolbar mounted above the error. `LongerIntervalAction` and `RefusedConversionAction` stand in while its charts and toolbar are hidden and on the account page.
- Ledger dates stay `yyyy-MM-dd` strings end to end (`DatePicker`, `z.iso.date()`, `todayIsoDate()`); never local `Date` instants.
- Truncated text the ledger or git supplies (payee, commit, file or ledger name) gets `dir="auto"` and a shrink-to-fit width (`w-fit max-w-full`) so RTL locales cut its end.
- Each primary sidebar composes `SidebarNavigation` (the `<nav>` landmark); never put a landmark in the shared `ui/sidebar.tsx` primitive.
- In shells with a separate scroll pane, put the skip link's `MAIN_CONTENT_ID` and `tabIndex={-1}` on the pane inside the `<main>` landmark so scrolling keys work after Skip.
- Error reports (`ErrorDetails`) never include cookies, tokens, or request variables.
- Gate every Stripe flow on `isBilledByStore`; `isStoreSource` only picks plan-card wording (ADR 001).
- Offer upgrades only through `UpgradePromptLink`, decided from a refusal's `extensions.limitOwner` (never its message) and only for the ledger's owner. Sign-in destinations go through `getSafeRedirectPath`.
- Deliberately absent: the blog on `/ledger` and a header unread-dot entry point. Don't add them.
- Search Console rows are evidence only for dashboard-owned routes; never put credentials or raw report data on the public `.pm` board.
