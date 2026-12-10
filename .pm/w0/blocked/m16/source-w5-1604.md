# A blocked account that signs in with the right password is told "You don't have permission to perform this action.", which does not say the account is blocked or where to get help; the server's refusal names both (gap in w5/1492)

**Severity:** minor. Rare, but the reader cannot work out what happened: the password was right, "permission" reads like a fault in the app, and the obvious next steps (retry, reset the password) cannot help. The server already says "User is banned. If you need help, please contact …", but the dashboard shows only its generic FORBIDDEN text. **Owner:** `dashboard` (`features/auth/hooks/use-login-form.ts`, its locales), client only, no API change. **Estimate:** 20–40 minutes including tests and the 14 translations. **A2:** the sign-in page is also the mobile app's and MCP clients' OAuth sign-in (`ConsentSteps`), so an agent's user sees the same words.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-09 against a local build of HEAD `378754fcc` (`localhost:5174`), which includes `2b6f74205`. QA-owned headless Chromium, 1440×1000, a fresh signed-out context, English and German. **Simulation:** the `SignIn` mutation was answered in the browser (`page.route`) with the server's refusal for a blocked account; no real account was blocked and no real sign-in was attempted. The refusal's shape comes from `backend-cluster/backend-v2/src/features/auth/service/auth-service.ts:433–435`.

## Repro

1. Signed out, open `/auth/login`.
2. Enter any email and password and press Enter (or click **Sign In**), with `SignIn` answered `200 {"data":null,"errors":[{"message":"User is banned. If you need help, please contact https://beancount.io/support.","extensions":{"code":"FORBIDDEN"}}]}`.
3. **Actual:** the alert reads "You don't have permission to perform this action." With `?lang=de`: "Sie haben keine Berechtigung für diese Aktion." Focus returns to the password field with the email kept (`2b6f74205` works).

**Controls (same run, en and de, Enter in the field and a click):** a wrong password or unknown email reads "The email or password is incorrect."; `RATE_LIMITED` reads "Too many sign-in attempts…" with "Verify email to sign in"; a network abort reads "Connection problem…"; an HTML 500 and `SERVICE_UNAVAILABLE` read "The service is temporarily unavailable…". Every case kept the email and put focus in the password field, described by the alert.

## Cause

- The server refuses a blocked account only after the password is verified, with `ForbiddenError(bannedUserMessage())` (`auth-service.ts:433–435`; the message is in `src/features/auth/utils/deployment-copy.ts:13–17` and differs for self-hosted servers). Magic-link and session refresh refuse the same way (`:456`, `:475`).
- `signInRefusalKey` (`dashboard/src/features/auth/hooks/use-login-form.ts:20–31`) maps `UNAUTHENTICATED`, `BAD_USER_INPUT` and `RATE_LIMITED`. `FORBIDDEN` falls to `formatError`, the shared `common.errors.forbidden` text (`common/lib/errors/error-message.ts:27`), which is about permission on an action, not about the account.

## Fix

Owned by `dashboard`. No API change. In `signInRefusalKey`, map the `SignIn` mutation's `FORBIDDEN` refusal to a new sign-in message such as "This account has been blocked. Contact support if you think this is a mistake.", with a link to support on the managed service and "the person who runs this server" wording on a self-hosted one (`common/lib/deployment-info.ts` already tells the two apart). Translate it in all 14 other locales. Keep the server's wording out of the UI (the dashboard does not show raw server messages). Apply the same mapping in the sign-in recovery form (`features/auth/components/sign-in-recovery/index.tsx`), whose `signInWithEmailCode` reaches the same refusal.

Tests: `signInRefusalKey` maps a `FORBIDDEN` refusal to the new key; a rendered login-form test shows the message. Both fail on the current code.

## Definition of done

- With the refusal above injected in the browser, `/auth/login` in English and at `?lang=de` names the blocked account and where to get help, with focus in the password field as now. The controls above are unchanged. Dashboard gates pass.

## Blast radius

`useLoginForm` serves `/auth/login` and `ConsentSteps` (`/oauth/consent`, `/oauth/mobile-consent`, `/oauth/identity-consent`). The recovery form maps errors separately (`sign-in-recovery/index.tsx:127–190`) and was traced from source only. Google and other OAuth sign-ins were not traced.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `banned`, `isBlocked`, `bannedUserMessage`, `blocked account`, `FORBIDDEN` with sign-in, and "You don't have permission" with sign-in. [w5/1492](../../../w5/blocked/1492.md) (blocked on deploy) fixed rejected credentials and focus, not this refusal. [w3-routine/done/651](../../../w3-routine/done/651.md) and [w0/done/m7](../../../w0/done/m7/README.md) are server-side bans and budgets. No item covers what a blocked account reads.

**Unverified:** a real blocked account (none is available to QA); the OAuth consent pages and the recovery form live.
