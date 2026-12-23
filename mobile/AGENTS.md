# Beancount Mobile

Rules for the Expo app in `mobile/` that its tests and lint cannot check.

- **The dev build writes to production.** It defaults to `https://beancount.io/` (`src/config.ts`) and is signed in, so any save, edit, delete or file write lands in a real ledger.
- Read-only checks need no permission. Ask the user before writing, then delete what you created through the app. Only QA on the `QA_*` disposable ledger is exempt (`.agents/skills/qa-shared/contract.md`).
- Drive and screenshot UI changes in the iOS simulator yourself instead of asking someone; recipes are in `.agents/skills/qa-find-bugs-mobile/SKILL.md`.
- A native permission missing at runtime means a stale dev build, not a code bug: rebuild with `npx expo run:ios`.
- The simulator cannot make a store purchase the server confirms. To screenshot the plan sheet's offers, force the purchase switch and the plan in an uncommitted local change. Real sandbox purchases need the owner's devices (`README.md`, Store purchases).
- The app ships no analytics or error reporting; adding either is a board decision (`.pm` `w3-routine/001`), never a screen-level one.
- Route files in `app/` only mount screens from `src/screens/<name>/` (`src/__tests__/routes-mount-screens.test.ts`); screens handle their own safe-area insets.
- Colors come from theme tokens (`useTheme().colorTheme`); never hard-code one.
- Check new screens and their loading states in light and dark; give loading states an explicit themed background.
- First loads render `LoadingTile` skeletons matching the loaded layout (fixed `lineHeight`s, varied widths), not an `ActivityIndicator`.
- Pull-to-refresh keeps content visible; `refreshing` tracks only the user's pull, never query loading.
- Labels that must survive a live text-size change key their `<Text>` (only the Text) on `useWindowDimensions().fontScale`.
- Icon-only controls take `accessibilityRole="button"`; a chart gets one summarizing `accessibilityLabel` instead of exposing its SVG nodes.
- French copy addresses the user as _vous_, Catalan as _vós_ (`form-of-address.test.ts`), with commands on buttons and menus kept impersonal (_Desa_, _Torna-ho a provar_).
- Tab screens use `LedgerDrawerHeader` and its `action` descriptor: no custom header buttons or height overrides.
- `src/generated-graphql/` is `yarn codegen` output, never hand-edited: it snapshots the deployed server (`EXPO_PUBLIC_SERVER_URL`, production by default), which the document tests read as today's server, so re-run it after each backend deploy rather than from backend-v2 source.
- Store builds meet older servers: never add a field or argument to an existing GraphQL document. Add a separate document, fall back via `isUnsupportedDocumentError`, deploy the backend first.
- Validate both documents against `src/common/__tests__/fixtures/older-server.schema.graphql`.
- `mobile/.pm/` is the app's historical board; the active board is the root `.pm/`.
