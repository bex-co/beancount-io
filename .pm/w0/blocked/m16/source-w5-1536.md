# With cookies blocked, signing in with the right password silently reloads an empty sign-in page, now at `/auth/login?next=%2Fauth%2Flogin%3Flang%3Den`: nothing says the browser refused the session cookie (gap in w5/1297)

**Severity:** minor. Only readers who block cookies for the site are affected, but for them sign-in can never work, and the page gives no reason. **Owner:** `dashboard`. **Estimate:** 30–45 minutes including tests. **A2:** since `e16d3548b` (w5/1297) the sign-in page loads with all site data blocked, so a newcomer with that setting now types the right password and is sent back to an empty form, again and again, with nothing to tell them what to change. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-07, on a local production build of `main` at `fe3e2c5ed` pointed at the production API (production does not have `e16d3548b` yet, so there the sign-in page itself still shows "Something went wrong"). Headless Google Chrome 158.0.8127.108, 1440×1000, English. Signed in as the QA account; nothing was written to any ledger.

## Repro

1. Block all site data with Chrome's own setting, no script overrides: write `{"profile":{"default_content_setting_values":{"cookies":2}}}` as `Default/Preferences` in a new, empty user data folder and start headless Chrome with it (Playwright `launchPersistentContext`). Reading `window.localStorage` in the page then throws `SecurityError`.
2. Open `/auth/login?lang=en`. The page loads ("Welcome back").
3. Enter the correct email and password and press **Sign in**.

**Actual:** within 1.5 s the page reloads at `/auth/login?next=%2Fauth%2Flogin%3Flang%3Den`: "Welcome back" again, both fields empty, no alert, toast or message. It stays there (checked at 1.5 s, 3 s and 6 s). The browser holds no cookies afterwards. The console shows only two warnings: `Failed to query user-owned ledgers: CombinedGraphQLErrors: Access denied! Please login to continue!` and `Failed to query ledgers: …` with the same error. `navigator.cookieEnabled` still reads `true` in this state, so it cannot be used to detect it.

**Expected:** the reader is told why sign-in cannot work and what to change, for example "Your browser is blocking cookies for beancount.io, so you can't stay signed in. Allow cookies for this site, then sign in again.", on the sign-in page, with what they typed kept. A sign-in page's `next` never points at the sign-in page.

## Root cause

1. `SignIn` succeeds, but the browser drops the session cookie its response sets.
2. `onSuccess` (`dashboard/src/features/auth/pages/login-page/index.tsx:40`) asks for the default ledger with `getUserDefaultLedger` (`common/lib/utils/ledger-utils.ts:18`). Its `ListUserOwnedLedgers` and `ListLedgers` queries are answered `UNAUTHENTICATED`.
3. `authErrorLink` (`common/apollo/links/auth-error-link.ts:113-123`) treats that as a session that just expired and hard-navigates to `buildUnauthenticatedLoginHref(locationAsNext(window.location))`. The current location is the sign-in page itself, so `next` becomes `/auth/login?lang=en`, and the reload empties the form.

Nothing on the way checks whether the browser kept the session, so the failure looks like an expired session on a page that has no session to expire.

## Fix

- On the sign-in page, before sending the password, write a short-lived probe cookie and read it back (`document.cookie`); if it did not stick, show the message above in place of the form's server error and do not send the request. This also covers sign-up, Forgot password's sign-in and the OAuth consent sign-in (`features/oauth/components/consent-steps.tsx:63`), which use the same `useLoginForm`.
- After a successful `SignIn`, if the next request is still `UNAUTHENTICATED`, show the same message on the sign-in page instead of reloading it.
- `locationAsNext` never returns an `/auth/` page as `next`; from the sign-in page it keeps the page's own `next` (or none).

**Tests:** a login-page test where `document.cookie` writes are ignored shows the message and sends no `SignIn`; an `auth-error-link` test from `/auth/login?lang=en` does not produce `next=/auth/login…`.

## Blast radius

Every sign-in form that calls `useLoginForm`: `/auth/login` (with and without `?next=`) and the OAuth consent step. With a `?next=` the reader is hard-navigated to the destination, whose sign-in guard sends them back to the login page the same way (from the code; not run). Signing up, email-code and one-time-token sign-in were not tried. Client only: REST, GraphQL and MCP are not involved.

**Controls:** with only `localStorage`, only `sessionStorage` or only IndexedDB made to throw (an init script, cookies allowed), `/auth/login` loads on a dark system (with `localStorage` throwing it first draws two light frames, recorded in [w5/1535](../../../w5/done/1535.md)); signing in was not tried there.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for blocked cookies, `cookieEnabled`, third-party cookies, site data, `locationAsNext`, `buildUnauthenticatedLoginHref`, and sign-in loops. [w5/1297](../../../w5/done/1297.md) made the pages load with storage blocked and lists signing in with site data blocked as unverified; this is that gap. [w5/1362](../../../w5/blocked/1362.md) and [w4/144](../../../w4/done/144.md) are about `next` losing parts of a destination, not about a session the browser refuses. `main` still has this path, so it is not deployment lag.

## Unverified

The same sign-in with default settings in this run (other routine runs sign in normally), Firefox and Safari "block all cookies", Chrome Incognito, staying signed in when cookies are blocked after sign-in, and sign-in inside the embed with third-party cookies blocked.
