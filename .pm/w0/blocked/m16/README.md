# w0 · m16 — Signing in, on the web or for `bea login`, never fails without saying why

**Worker:** worker1 **Goal:** a person whose sign-in cannot go through is told what happened and what to do, instead of an empty form, a generic "permission" error, a dead click or a wrong code. That covers a browser that blocks cookies, an account that has been blocked, a mistyped email before Forgot Password?, and a `bea login` code typed through an input method. **Status:** blocked (t001–t004, t006–t008 done; t005 passed on production except a sign-up carried to a new account, which needs the owner; t009 waits on t005)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Sign-in says the browser refused the session cookie and how to allow it (w5/1536) — **DONE** | 45m | — |
| [t002](./done/t002.md) | A blocked account is told it is blocked and where to get help (w5/1604) — **DONE** | 30m | — |
| [t003](./done/t003.md) | Forgot Password? takes the first click after a mistyped email (w5/1549) — **DONE** | 40m | — |
| [t004](./done/t004.md) | The `bea login` code field types once under an input method and never submits mid-composition (w5/1556) — **DONE** | 45m | — |
| [t005](./t005.md) | Production check after the dashboard deploy — **blocked** | 20m | t001, t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t001, t002, t003, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 30m | t006 |
| [t009](./t009.md) | Closeout — **blocked** | 15m | t005, t008 |

## Blocked

**Blocked 2027-01-01, after t005 ran.** The deploy condition below is met, and on production every definition-of-done bullet held except one part of the last: a sign-up that ends in a new account was not run. [t005's Result](./t005.md#result) has the evidence, run by run.

- **Blocker:** production mails a code to the new address and creates the account only once the code is entered. A check may use only the QA account, which already exists, so it cannot finish a sign-up without creating a second real account.
- **Checked of sign-up on production:** the form and its errors, and the links and buttons below a field with an error; a real `SignUp` request with the QA account's own address, which the server refused before mailing a code or starting a sign-up; and, with `SignUp` answered in the browser, the move to "Verify your email". **Not checked:** the mailed code, the account it creates, and the page after it. This milestone changed when the sign-up form validates and its `noValidate`; it did not change `use-register-form.ts` or the code step.
- **Unblock:** either the owner signs up once on `https://beancount.io/auth/sign-up` with an address of theirs that has no account, enters the mailed code, and says whether it reached the welcome page signed in; or the owner decides that the evidence in t005 is enough for "a normal sign-up". **Who can clear it:** the owner.
- **Next step once cleared:** record the answer in t005, then run t009. Nothing else needs a second run.

*The earlier block, for the record (its deploy condition was met on 2027-01-01: the sign-in page serves `main-DWp4aRB-.js`, which has both new messages):* **Blocked 2026-12-09.** Every implementation and closing task that can run here is done. What is left is the production check, t005, and the Closeout, t009, which depends on it.

- **Blocker:** production does not carry the change, and production does not deploy from `main` automatically. Every bullet of the definition of done is checked on production. Production's last deploy (2026-12-09) was built at `f29e9e737`; on 2026-12-09 after this milestone landed, its sign-in page served `main-Bjor81eP.js`, which has neither new message.
- **Landed on `main`:** `4e3bc5d15` (dashboard; t001–t004 and the closing tasks t006–t008).
  - The sign-in form checks that the browser keeps a cookie before sending the password, and that the session `SignIn` set stuck before moving on. Either failure shows "Your browser is blocking cookies for {site} …" with the form kept. `locationAsNext` never makes a sign-in page its own `next`.
  - A `FORBIDDEN` sign-in says the account is blocked: with a Contact support link on the managed service, naming the person who runs the server on a self-hosted one.
  - Sign In, Sign Up, sign-in recovery and Reset Password validate on submit, then as a field is corrected, so leaving a field moves nothing under the mouse.
  - The device code field leaves an input method's text alone while composing and commits it once.
  - Rendered tests cover each bullet and fail on the pre-change code. The dashboard gates pass (`yarn format:check`, `yarn lint` with `yarn i18n:check`, `yarn test`, `yarn build`, `yarn perf:locales` at 369,952 of 370,000 gzip bytes).
  - Checked without production: a local production build against a stand-in API, at 1440×1000 and 390×844 — Chrome's own cookie block, an injected `FORBIDDEN` in English and German, one click on Forgot Password? and on Sign Up's Sign In link after a mistyped email, scenarios A–C through Chromium's IME events, and a normal sign-in and code entry. See each task's Result.
- *Its unblock condition was* (met 2027-01-01): the owner deploys the dashboard from `main` at or after `4e3bc5d15`. Who could clear it: the owner, who runs production deploys.
- *Its next step was* (done 2027-01-01): run t005 as written. Check that the served dashboard carries "Your browser is blocking cookies for" and "This account has been blocked", then run each definition-of-done bullet on `https://beancount.io` at 1440×1000 and 390×844. Cookie blocking needs Google Chrome (`channel: "chrome"`); the bundled headless shell ignores the profile setting. The device page needs the QA account signed in; drive the composition with `Input.imeSetComposition` and `Input.insertText`. Record the evidence in t005, then run t009.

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
