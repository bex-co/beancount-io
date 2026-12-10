# On the `bea login` device page, typing the code through an input method (IME) doubles what is typed and submits a wrong code on its own: composing "abc" shows `AABA-BC` and then looks up `AABA-BCAB` (gap in w5/1346)

**Severity:** minor. Nothing is authorized, because the wrong code is unknown and the page says so, but the reader's input is replaced with nonsense and the page moves on before they finish typing. **Owner:** `dashboard` (`features/auth/pages/device-auth-page`). **Estimate:** 30–45 minutes with tests. **A2:** a newcomer runs `bea login` and types the eight-character code into the browser. Readers in Chinese, Japanese or Korean often leave an input method on, and a pinyin or romaji IME composes Latin letters before committing them. Every keystroke then edits the field twice. [w5/1346](../../../w5/done/1346.md) fixed the caret for ordinary typing, deleting and pasting, and its keydown and `beforeinput` handlers already skip `isComposing` events. The field's `onChange` does not skip them. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-08. Checked against a local production build of HEAD `9ebd67a3f`, which includes `bd56cb0ab` (`node .output/server/index.mjs`, production API), and against `https://beancount.io` (entry chunk `main-ieMZqlva.js`, before `bd56cb0ab`). Both give the same values, so this is neither deployment lag nor a regression from w5/1346. Isolated headless Chromium on macOS at 1440×1000, English and Persian, signed in as the QA account. IME composition was driven through Chrome DevTools Protocol `Input.imeSetComposition` and `Input.insertText`, which is how Chromium receives a platform IME's composition updates. Read-only: the only requests were `GetCliAuthRequest` lookups of made-up codes.

## Repro

Open `/auth/login/device` while signed in. Each scenario starts from a fresh load with the One-time code field focused. An IME sends the whole composing string on every keystroke (`a`, then `ab`, then `abc`) and commits it at the end.

| Scenario | Composition steps | Field shows | Result |
| --- | --- | --- | --- |
| A: empty field | `a` → `ab` → `abc` → commit `abc` | `A` → `AAB` → `AABA-BC` | Before the commit, the page submits `AABA-BCAB` on its own (`GetCliAuthRequest` with `userCode: "AABA-BCAB"`) and leaves the entry step |
| B: `ABCD-E` typed, caret after `AB` | `x` → `xy` | `ABXC-DE` → submitted | Submits `ABXX-YCDE` before the commit |
| C: `ABCD-EF` typed, caret at the end | `g` → `gh` | `ABCD-EFG` → submitted | Submits as soon as the doubled text reaches eight characters, before the commit |
| Control: ordinary typing, Backspace, Delete, insertion in the middle, selection replace (1440×1000, `en` and `fa`) | — | `ABXC-DEF`, `ABCE-F`, `ABCD-F`, `A9ZB-CDE`, `ABCX-FG` with the caret after the edit | Correct, as w5/1346 promised |

**Expected:** while a composition is in progress, the field leaves the IME's text alone: no uppercasing, filtering, regrouping, caret move or automatic submit. When the composition ends (`compositionend`, or the committing `input` event), the committed text is normalized once at the caret, exactly as a typed or pasted fragment is. Composing `abc` into an empty field ends as `ABC`. Composing `xy` after `AB` in `ABCD-E` ends as `ABXY-CDE` with the caret after `Y`. A code is submitted at most once, and only after the composition commits.

## Cause

- `dashboard/src/features/auth/pages/device-auth-page/cli-auth-code-entry-view.tsx:228`: `onChange` calls `updateUserCode` on every `input` event, including those fired during composition (`event.nativeEvent.isComposing`).
- `updateUserCode` (`:78-91`) uppercases, strips and regroups the value, then React writes the formatted value back. The layout effect (`:69-73`) moves the caret. Rewriting the value under an active composition makes Chromium lose the composition range, so the IME's next update inserts the whole composing string again instead of replacing it. When the normalized result reaches eight characters, `:90` calls `onSubmit` mid-composition.
- The same component already skips composition in its document `keydown` handler (`:136`) and its `beforeinput` handler (`:99`). Only the field's own `onChange` lacks the guard.
- Related guards in this package skip keys while `nativeEvent.isComposing` is true (`features/ai-agent/components/quick-ask-input.tsx:30`, `features/ai-agent/pages/agent/agent-chat-input.tsx:169`, `common/lib/keyboard/is-composition-key`). None of them rewrites a field's value, so none is a direct model for this field.

## Fix

In `CliAuthCodeEntryView`, keep the raw DOM value while `nativeEvent.isComposing` is true. Do not set state, move the caret or submit. Then run `updateUserCode(currentTarget.value, currentTarget.selectionStart)` once from `onCompositionEnd`. Also run it from the first non-composing `input` event, because browsers differ in whether `compositionend` comes before or after the final `input` event. Leave the existing keydown, paste and `beforeinput` behavior unchanged.

## Done when

- A rendered test fires `compositionstart`, composing `input` events (`isComposing: true`) for `a`, `ab` and `abc`, then `compositionend`. The field ends as `ABC`, and `onSubmit` is not called. A second test composes `gh` after `ABCD-EF` and expects exactly one `onSubmit("ABCD-EFGH")`, after `compositionend`. Both fail on the current code.
- The w5/1346 caret tests and the existing typing and paste tests still pass.
- On the live page, scenarios A–C above give `ABC`, `ABXY-CDE` (caret after `Y`) and one lookup of `ABCD-EFGH`. `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

The device code field. Other inputs that rewrite their own value as the reader types were not checked for composition in this run.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `composition`, `IME`, `isComposing`, `device code`, `cli-auth` and `auth/login/device`. [w5/1346](../../../w5/done/1346.md) (caret), [w5/1232](../../../w5/done/1232.md) (duplicate h1 and focus) and [w5/1508](../../../w5/done/1508.md) (error message not tied to the field) cover the same page but not composition. `git log` on the file shows no composition change.

## Unverified

- A real macOS or Windows IME (Pinyin, Kotoeri, Microsoft IME) in a visible browser. The run used Chromium's DevTools composition events.
- Firefox and Safari, which order `compositionend` and `input` differently.
- Full-width letters committed by an IME (`ａｂｃ`). Normalization drops them today. Whether to fold them with NFKC belongs to the fix.
