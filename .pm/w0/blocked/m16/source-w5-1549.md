# On Sign In, the first click on "Forgot Password?" does nothing after a mistyped email: the email's error appears as the mouse goes down and pushes the link 14px lower, so the click misses

**Severity:** minor. A second click works, but someone who can't sign in and reaches for password reset gets no response the first time. **Owner:** `dashboard` (`features/auth`; client only, no API change). **Estimate:** 30–45 minutes with tests. **A2:** password reset is how a returning user gets back to their ledger. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-08 (13:39 UTC) against `https://beancount.io` (entry chunk `main-ieMZqlva.js`) and a local production build of `main` at `b90940ceb`. Isolated headless Chromium, English, signed out, a fresh browser context for each load. Nothing was submitted, and there were no page errors.

**Not deployment lag.** Production and the local build of `main` behave the same. The login form has validated on blur since the dashboard was imported (`af5339de0`).

## Repro

1. Open `/auth/login`, signed out.
2. Type `qa-20261208-not-an-email` in **Email address**. Don't press Tab.
3. Click **Forgot Password?**.

| Build | Size | Email | Link top before → after | Page after the first click |
| --- | --- | --- | --- | --- |
| production | 1440×1000 | not an email | 558px → 572px | still `/auth/login` |
| production | 390×844 | not an email | 480px → 494px | still `/auth/login` |
| local `main` | 1440×1000 | not an email | 558px → 572px | still `/auth/login`; a second click opens `/auth/forgot-password` |
| local `main` (control) | 1440×1000 | `qa-20261208@example.invalid` | 558px, no error | `/auth/forgot-password` |

One load per row. The link is 20px tall, so a 14px move takes most of it out from under the pointer.

**Expected:** one click on **Forgot Password?** opens `/auth/forgot-password`, whatever is in the email field, and carries the search along as it does now.

## Cause

- The form validates each field on blur (`dashboard/src/features/auth/components/login-form/index.tsx:75`, `mode: "onBlur"`). Pressing the mouse on the link blurs **Email address**, so the error paragraph (`:103-107`) is inserted above the password field before the mouse comes up. Everything below it moves down, the button-up lands outside the link, and the browser fires no click.
- `register-form/index.tsx:94`, `otp-form`, `sign-in-recovery` and `reset-password-page` validate on blur too. Any link or button below a field whose error is inserted on blur can lose its first click the same way. Only the login link was measured.

## Fix

- Keep the layout still between the button going down and up. Either reserve the space for each field's error line, so the message appears without moving anything, or validate on submit and then on change (`mode: "onSubmit"`, `reValidateMode: "onChange"`), so leaving a field doesn't insert anything.
- Apply the same choice to the other forms that validate on blur, and check each link and button below a field.
- Keep the error's `role="alert"` and the field's `aria-invalid` and `aria-describedby`, so screen readers still hear it.

This fix hasn't been tried.

## Done when

- At 1440×1000 and 390×844, with a mistyped email in the field, one click on **Forgot Password?** opens `/auth/forgot-password`, and **Sign In** still shows "Please enter a valid email address".
- The same holds on Sign Up for the links and buttons below a field with an error.
- A rendered or browser test fails on the current code. jsdom has no layout, so a test that the error doesn't move the link (reserved space or no error on blur) is enough there. Check the real click in a browser.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

- Seen: the login page. Same pattern, not measured: Sign Up, the one-time code form, sign-in recovery and Reset Password.
- `7b3d12ab9` only changed where these forms import `useHydrated` from. On `main` they stay inert until hydrated (Sign In and Sign Up submit buttons are disabled while scripts are held for 4s), keep what was typed before hydration, and show the invalid-email alert after it, with no console errors.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for "Forgot Password", `forgotPassword`, `onBlur`, "blur", "first click", "layout shift" and "lost click". [w5/1437](../../../w5/done/1437.md)–[w5/1440](../../../w5/done/1440.md) are about clicks ignored before a page is ready on a slow connection, not about a field's error moving the target. The auth notes under `w4/done/m15` and `w2/done/m11` don't cover it.

## Unverified

- Touch, the keyboard (Tab moves focus before Enter, so it's probably not affected), the other forms listed above, other languages, the dark theme, Firefox, Safari and real devices.
