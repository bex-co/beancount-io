import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { notFound, redirect } from "@tanstack/react-router";
import { getSafeReturnPath, getSignInSearch } from "@/common/lib/auth/auth";
import { draftGoesTo } from "@/common/lib/auth/draft-session";

/**
 * What a loader does when its ledger, or a part of it, cannot be read. A page
 * that holds typed text stays, whatever the reason, and says itself what
 * happened: a page thrown here would take its place, and the text with it
 * (w31-routine/728).
 *
 * Any other page makes way for the sign-in page, not found or the error. This
 * is decided before SSR can serialize away the error codes. The server never
 * holds a draft, so a page that is loaded directly keeps its status.
 */
export function rethrowEntityRouteError(
  error: unknown,
  location: { href: string; pathname: string },
): void {
  if (draftGoesTo(location.pathname)) return;
  if (CombinedGraphQLErrors.is(error)) {
    const codes = error.errors.map((item) => item.extensions?.code);
    if (codes.includes("UNAUTHENTICATED")) {
      throw redirect({
        to: "/auth/login",
        search: getSignInSearch(location, getSafeReturnPath(location)),
      });
    }
    // BAD_USER_INPUT: an address the API refuses outright; nothing is there.
    if (
      codes.includes("FORBIDDEN") ||
      codes.includes("NOT_FOUND") ||
      codes.includes("BAD_USER_INPUT")
    ) {
      throw notFound();
    }
  }
  throw error;
}
