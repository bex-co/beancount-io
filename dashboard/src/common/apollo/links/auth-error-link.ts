import { ApolloLink } from "@apollo/client";
import { ErrorLink } from "@apollo/client/link/error";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { getSafeRedirectPath } from "@/common/lib/auth/auth";
import {
  getDraftSignInRequired,
  notifySignedOutDraft,
  rememberSignedInUser,
} from "@/common/lib/auth/draft-session";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import { noteSessionOver } from "@/common/apollo/signed-in-user";
import { GetCurrentUserDocument } from "@/graphql/definitions";

/**
 * These mutations return UNAUTHENTICATED as an expected outcome (e.g. an
 * already-expired token being refreshed/revoked), not as a signal that the
 * *current* session just died — redirecting on them would loop back into
 * the page we're trying to leave.
 */
const AUTH_FLOW_OPERATIONS = new Set([
  "SignIn",
  "RequestSignInRecovery",
  "SignInWithEmailCode",
  "SignInWithOneTimeToken",
  "RefreshToken",
  "Logout",
  "VerifySignUpOtp",
]);

/**
 * These nullable queries ask whether there is a current viewer. They also run
 * on public pages, where "no session" is a valid result rather than a reason
 * to turn the page into a login-only route. Protected route loaders and
 * operations still redirect through the general UNAUTHENTICATED path below.
 */
const OPTIONAL_IDENTITY_OPERATIONS = new Set([
  "GetCurrentUser",
  "IsAuthenticated",
]);

let redirecting = false;

export function isUnauthenticatedError(
  error: unknown,
): error is CombinedGraphQLErrors {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      (gqlError) => gqlError.extensions?.code === "UNAUTHENTICATED",
    )
  );
}

/**
 * The retained draft already has an inline sign-in notice for this failure. A
 * loader does not go to the sign-in page for it, where the draft would be
 * lost. Without a draft the page's own read goes there.
 */
export function isDraftSessionError(error: unknown): boolean {
  return isUnauthenticatedError(error) && getDraftSignInRequired();
}

export function shouldRedirectForUnauthenticatedError(
  error: unknown,
  operationName?: string,
): boolean {
  if (!isUnauthenticatedError(error)) return false;
  if (!operationName) return true;
  return (
    !AUTH_FLOW_OPERATIONS.has(operationName) &&
    !OPTIONAL_IDENTITY_OPERATIONS.has(operationName)
  );
}

/**
 * Catches UNAUTHENTICATED GraphQL errors from authenticated queries and
 * mutations *mounted on the client* and bounces the user to the login page
 * instead of letting the error surface as a generic "something went wrong"
 * screen. Nullable identity probes are intentionally excluded because they
 * also run on public pages.
 *
 * CSR-only: on the server there's no `window` to redirect from, and — as
 * important — no live router-invoked callback to safely construct a
 * `redirect()` from (constructing one from inside a Link crashes TanStack
 * Start's SSR render with "The target couldn't be found"). The SSR/loader
 * case (a route's `loader` throwing this error before any component mounts)
 * is instead handled centrally in the root `ErrorPage` component, which
 * every route without its own `errorComponent` already falls back to.
 *
 * A full-page navigation (not router.navigate) is used deliberately: it
 * resets all in-memory state (Apollo cache, React state) in one step without
 * needing a reference to the client or router instance from this link.
 *
 * Generic UNAUTHENTICATED is not the same as a known expired session — do
 * not attach `reason=expired` here. Reserve that query flag for callers that
 * positively know the session expired.
 */
export function buildUnauthenticatedLoginHref(next?: string): string {
  return next ? `/auth/login?next=${encodeURIComponent(next)}` : "/auth/login";
}

/**
 * Pages that sign a reader in, up or out. Returning to one after signing in
 * only shows the form again, so none of them is ever a `next`. The device
 * page under `/auth/login/` and the welcome page are real destinations.
 */
// Case-insensitive, as the router's own matching is: "/AUTH/LOGIN" is on
// the sign-in page too.
const SIGN_IN_PAGE =
  /^\/auth\/(?:login|sign-up|forgot-password|reset-password|callback|logout)\/?(?:[?#]|$)/i;

/** Whether `path` is a page that signs a reader in, up or out. */
export const isSignInPage = (path: string) => SIGN_IN_PAGE.test(path);

/**
 * The current page as a safe relative `next` for login, or none.
 *
 * This link has a native `Location`, not a parsed router one, so `hash` still
 * carries its `#` and the three parts reassemble without gluing the fragment
 * onto the query — the mistake the router-based producers have to avoid. The
 * result is validated like every other `next` and replaced with the app root
 * rather than repaired if it does not come out relative.
 *
 * On a sign-in page this keeps the destination the page was already carrying
 * (w5/1536): a browser that drops the session cookie had turned a sign-in into
 * a reload of `/auth/login?next=/auth/login…` with an empty form.
 */
export function locationAsNext(
  location: Pick<Location, "pathname" | "search" | "hash">,
): string | undefined {
  if (SIGN_IN_PAGE.test(location.pathname)) {
    const carried = getSafeRedirectPath(
      new URLSearchParams(location.search).get("next") ?? undefined,
    );
    return carried && !SIGN_IN_PAGE.test(carried) ? carried : undefined;
  }
  return (
    getSafeRedirectPath(
      `${location.pathname}${location.search}${location.hash}`,
    ) ?? "/"
  );
}

export function handleSignedOutSession() {
  if (notifySignedOutDraft() || redirecting) return;

  redirecting = true;
  try {
    hardNavigate(
      buildUnauthenticatedLoginHref(locationAsNext(window.location)),
    );
  } finally {
    // Coalesce errors from the same turn. A cancelled beforeunload leaves
    // this document active, so let a later request try again.
    setTimeout(() => {
      redirecting = false;
    }, 0);
  }
}

const rememberUserLink = new ApolloLink((operation, forward) => {
  const user = operation.client.readQuery({
    query: GetCurrentUserDocument,
  })?.userProfile;
  if (user) rememberSignedInUser(user.id);
  return forward(operation);
});

export const authErrorLink = ApolloLink.from([
  rememberUserLink,
  new ErrorLink(({ error, operation }) => {
    if (typeof window === "undefined") return;
    if (shouldRedirectForUnauthenticatedError(error, operation.operationName)) {
      noteSessionOver(operation.client);
      handleSignedOutSession();
    }
  }),
]);
