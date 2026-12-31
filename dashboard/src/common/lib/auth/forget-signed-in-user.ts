import { clearUserId } from "@/common/analytics";
import { clearStoredQueryHistories } from "@/common/lib/storage/query-history-storage";

/**
 * What this browser drops when its user ends the session on purpose: Log out,
 * deleting the account, "Use another account". Theme, language, view choices
 * and purchase markers stay. An expired session does not call this: its user
 * finds their BQL history again after signing back in (w5/1130).
 */
export function forgetSignedInUser(): void {
  // Later events must not be attributed to the previous user.
  clearUserId();
  // The next visitor of this browser must not see this user's BQL queries.
  clearStoredQueryHistories();
}
