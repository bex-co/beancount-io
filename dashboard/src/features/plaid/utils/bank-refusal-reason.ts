import { refusedFor } from "@/common/lib/errors/error-message";

/**
 * A sync refused because the bank needs its user to sign in again (w2/m3/012):
 * the server answers BAD_USER_INPUT with `reasonCode: BANK_LOGIN_REQUIRED`.
 * A retry cannot help; only Reconnect Bank on Manage Banks can.
 */
export const isBankLoginRequired = (error: unknown) =>
  refusedFor(error, "BANK_LOGIN_REQUIRED");

/**
 * A bank action refused because the server can no longer read its stored
 * connection to the bank, as after its secret changed: BAD_USER_INPUT with
 * `reasonCode: BANK_LINK_UNREADABLE`, said as `plaid.bankLinkUnreadable`.
 * Neither a retry nor Reconnect can help: the old secret put back does, or
 * disconnecting the bank and connecting it again.
 */
export const isBankLinkUnreadable = (error: unknown) =>
  refusedFor(error, "BANK_LINK_UNREADABLE");

/**
 * A bank action refused because signing in to the bank again cannot mend it, as
 * when its user has ended the connection at Plaid (w31-routine/772), or when Plaid
 * supports the bank no longer (w31-routine/773): BAD_USER_INPUT with
 * `reasonCode: BANK_CONNECTION_ENDED`. The refusal says why. The server has marked
 * the bank `disabled` then, and its message on Manage Banks says what can, if
 * anything.
 */
export const isBankConnectionEnded = (error: unknown) =>
  refusedFor(error, "BANK_CONNECTION_ENDED");

/** How long a toast shows `plaid.bankLinkUnreadable`, three sentences to read. */
export const BANK_LINK_UNREADABLE_TOAST_MS = 30_000;
