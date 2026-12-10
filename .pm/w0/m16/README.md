# w0 · m16 — Signing in, on the web or for `bea login`, never fails without saying why

**Worker:** worker1 **Goal:** a person whose sign-in cannot go through is told what happened and what to do, instead of an empty form, a generic "permission" error, a dead click or a wrong code. That covers a browser that blocks cookies, an account that has been blocked, a mistyped email before Forgot Password?, and a `bea login` code typed through an input method. **Status:** in progress (t001–t004, t006–t008 done; t005 and t009 wait on the production dashboard deploy)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Sign-in says the browser refused the session cookie and how to allow it (w5/1536) — **DONE** | 45m | — |
| [t002](./done/t002.md) | A blocked account is told it is blocked and where to get help (w5/1604) — **DONE** | 30m | — |
| [t003](./done/t003.md) | Forgot Password? takes the first click after a mistyped email (w5/1549) — **DONE** | 40m | — |
| [t004](./done/t004.md) | The `bea login` code field types once under an input method and never submits mid-composition (w5/1556) — **DONE** | 45m | — |
| [t005](./t005.md) | Production check after the dashboard deploy | 20m | t001, t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t001, t002, t003, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 30m | t006 |
| [t009](./t009.md) | Closeout | 15m | t005, t008 |

## Definition of done

- On production, at 1440×1000 and 390×844:
  - With all site data blocked by the browser's own setting ([source-w5-1536.md](./source-w5-1536.md)'s repro), the right password on `/auth/login?lang=en` shows a message that the browser is refusing the site's cookies and what to change, keeps what was typed, sends no doomed `SignIn`, and never sets a sign-in page as its own `next`.
  - With [source-w5-1604.md](./source-w5-1604.md)'s `FORBIDDEN` refusal injected in the browser, `/auth/login` in English and at `?lang=de` says the account is blocked and where to get help (support on the managed service, the person who runs the server on a self-hosted one), with focus in the password field.
  - With a mistyped email in the field, one click on **Forgot Password?** opens `/auth/forgot-password` ([source-w5-1549.md](./source-w5-1549.md)), and **Sign In** still shows the invalid-email error; the same holds for the links and buttons below a field with an error on Sign Up.
  - On `/auth/login/device`, [source-w5-1556.md](./source-w5-1556.md)'s scenarios A–C give `ABC`, `ABXY-CDE` (caret after `Y`) and one lookup of `ABCD-EFGH`; nothing is submitted mid-composition.
  - A normal sign-in, sign-up and device-code entry behave as before.
- Rendered tests cover each bullet and fail on the pre-change code. The dashboard gates (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`) pass, and `yarn i18n:check` is clean.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w0` item 3, 2026-12-09, routed to w0 by the user via `/pmx` on 2026-12-09. It promotes four notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1536.md](./source-w5-1536.md), [source-w5-1604.md](./source-w5-1604.md), [source-w5-1549.md](./source-w5-1549.md) and [source-w5-1556.md](./source-w5-1556.md). The brainstorm item also covered w5/1508 (the device code's error tied to its field); w5 resolved it on 2026-12-09 before routing.
- **Evidence:** failures on the shipped surface, each affecting a narrow group, none from a user report. w5/1536 (2026-12-07): with cookies blocked, the right password silently reloads an empty sign-in page. w5/1604 (2026-12-09, a gap after `2b6f74205`): a blocked account with the right password reads "You don't have permission to perform this action.", though the server names the block and where to get help. w5/1549 (2026-12-08, on `https://beancount.io`): the first click on Forgot Password? after a mistyped email does nothing. w5/1556 (2026-12-08): a pinyin or romaji input method composing "abc" in the `bea login` code field shows `AABA-BC` and submits `AABA-BCAB` on its own.
- **Goal linkage:** **A2 — Frictionless onboarding.** Signing in is the door to a first ledger, and a returning user's way back. **A1:** `bea login`'s device page is where the person behind a coding agent authorizes the CLI.
- **Expected outcome:** after the deploy, a person whose sign-in cannot go through reads one sentence that says why and what to change, and someone typing the `bea login` code with an input method on gets the code they typed. In GA4, `login` per sign-in page view should rise against the two weeks before the deploy; the owner reads those numbers.
- **Why now:** `2b6f74205` reworked the sign-in refusals on 2026-12-09, and w5/1604 is a gap in it, so `use-login-form.ts` is fresh. w5/1508 just changed the device code field, which w5/1556 touches.
- **Adoption surface:** included. Every message is new user-facing copy in 15 languages, and `bea login`'s instructions point at the device page.

## Scope and dedupe

Searched `.pm/**` (open, `done/`, `blocked/`, `## Dropped`) on 2026-12-09 for cookies blocked, banned, `FORBIDDEN` sign-in, Forgot Password, `isComposing` and device code. w5/1535 (theme script with storage blocked), w5/1557 (expired OAuth consent) and w5/1598 (`?lang=` on sign-in) stay in w5. Google and other OAuth sign-ins and the sign-in recovery form are out of scope beyond what shares `useLoginForm`.
