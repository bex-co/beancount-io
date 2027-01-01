import { CombinedGraphQLErrors } from "@apollo/client/errors";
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

/**
 * The bank that was to be connected, when the ledger has it already: CONFLICT, and
 * for a bank that needs its user one of the reasons above, as a sync of it is refused
 * with (w31-routine/774). An API from before that says only the name, in its message.
 */
export function alreadyConnectedBank(
  failure: unknown,
): { name: string; id?: string } | undefined {
  if (CombinedGraphQLErrors.is(failure))
    for (const { extensions } of failure.errors) {
      const { bankId, institutionName } = extensions ?? {};
      if (typeof bankId === "string" && typeof institutionName === "string")
        return { id: bankId, name: institutionName };
    }
  const name =
    failure instanceof Error &&
    /already have an active connection to (.+?)\. Please/i.exec(
      failure.message,
    )?.[1];
  return name ? { name } : undefined;
}

const NO_LONGER_SUPPORTED = "INSTITUTION_NO_LONGER_SUPPORTED";

/**
 * Whether a Reconnect failed because Plaid no longer supports the bank, so that only
 * a new connection can help, if any: as Plaid's window names it, or the server when
 * Plaid opened none (w31-routine/774).
 */
export const isReconnectUnsupported = (failure: unknown) =>
  CombinedGraphQLErrors.is(failure)
    ? failure.errors.some(
        ({ extensions }) => extensions?.errorCode === NO_LONGER_SUPPORTED,
      )
    : (failure as { error_code?: unknown } | null)?.error_code ===
      NO_LONGER_SUPPORTED;

/**
 * Whether the API refused a request because it does not know a field or an argument
 * in it: the two are deployed separately. It does so before it runs anything, so the
 * request can be made again without.
 */
export const predatesRequest = (failure: unknown) =>
  CombinedGraphQLErrors.is(failure) &&
  failure.errors.some(
    ({ extensions }) => extensions?.code === "GRAPHQL_VALIDATION_FAILED",
  );

/** How long a toast shows `plaid.bankLinkUnreadable`, three sentences to read. */
export const BANK_LINK_UNREADABLE_TOAST_MS = 30_000;
