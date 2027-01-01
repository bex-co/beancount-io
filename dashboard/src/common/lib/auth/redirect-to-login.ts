/**
 * Load the login page as a fresh document once the session has ended (logout,
 * a deleted account, or a password reset that revoked it), so no state loaded
 * under the old session survives, and replace the current entry so Back does
 * not return to it. `next` is a checked path to continue to after signing in.
 */
export function redirectToLogin(
  location: Pick<Location, "replace"> = window.location,
  next?: string,
): void {
  location.replace(
    next ? `/auth/login?next=${encodeURIComponent(next)}` : "/auth/login",
  );
}
