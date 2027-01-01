import type { IPlaidClient } from "../service/plaid-client";
import type { PlaidError } from "../types";
import {
  BankConnectionEndedError,
  BankLoginRequiredError,
  BankStateUnknownError,
  CONNECT_ANEW_HINT,
  DISCONNECTING_DELETES,
  plaidErrorOf,
} from "./plaid-error";

/*
 * Which of Plaid's errors stop a bank until its user or Plaid acts. A sync that
 * Plaid refuses, Plaid's notifications and a status refresh all go by these three
 * lists (w31-routine/772, 773). They are taken from Plaid's own pages, and not from
 * what an error's type or name suggests:
 *
 * @see https://plaid.com/docs/errors/item/
 * @see https://plaid.com/docs/errors/institution/
 * @see https://plaid.com/docs/errors/transactions/
 * @see https://plaid.com/docs/errors/invalid-input/#user_permission_revoked
 * @see https://plaid.com/docs/link/update-mode/
 *
 * Every other code is logged and changes nothing, so that it is tried again:
 * - what passes, or is a fault at Plaid or at the bank: API_ERROR,
 *   RATE_LIMIT_EXCEEDED, INVALID_SEND_METHOD, PRODUCT_NOT_READY, and the other
 *   INSTITUTION_ERROR and TRANSACTIONS_ERROR;
 * - what is ours to mend, which would otherwise stop every bank at once:
 *   INVALID_ACCESS_TOKEN (the keys or the environment are not the token's),
 *   ADDITIONAL_CONSENT_REQUIRED, PRODUCT_NOT_ENABLED and the other INVALID_INPUT
 *   and INVALID_REQUEST;
 * - ITEM_CONCURRENTLY_DELETED: this server ended the bank during the call;
 * - what only a step in Plaid's window answers, and says nothing about a linked
 *   bank: INVALID_PHONE_NUMBER, INVALID_OTP, USER_INPUT_TIMEOUT;
 * - what only products answer that this app does not use: INSTANT_MATCH_FAILED,
 *   MANUAL_VERIFICATION_REQUIRED, NO_AUTH_ACCOUNTS and their like.
 */

/** Mended at the bank first, and then by a new sign-in: Plaid says so of each. */
const AT_THE_BANK_FIRST = [
  "ITEM_LOCKED",
  "PASSWORD_RESET_REQUIRED",
  "USER_SETUP_REQUIRED",
];

/** Mended by a new sign-in in Plaid's window, which Reconnect opens. */
const SIGN_IN_AGAIN: ReadonlySet<string> = new Set([
  ...AT_THE_BANK_FIRST,
  "ITEM_LOGIN_REQUIRED",
  // The bank did not take what the user entered; entered again, it may.
  "INVALID_CREDENTIALS",
  "INVALID_MFA",
  "INVALID_UPDATED_USERNAME",
  // The user did not share what a sync needs, or has taken it back.
  "INSUFFICIENT_CREDENTIALS",
  "ACCESS_NOT_GRANTED",
  "PRODUCTS_NOT_SUPPORTED",
  "USER_PERMISSION_REVOKED",
  "NO_ACCOUNTS",
  // Plaid: update mode, when the bank worked before.
  "ITEM_NOT_SUPPORTED",
]);

const CONNECTION_GONE =
  "This bank is no longer connected, and signing in to it again cannot bring the connection back.";

/** For these Plaid names no update mode, only another connection. */
const CONNECT_ANEW: ReadonlyMap<string, string> = new Map([
  ["ITEM_NOT_FOUND", CONNECTION_GONE],
  [
    "MFA_NOT_SUPPORTED",
    "Plaid does not support the multi-factor sign-in that this bank account uses, and signing in again cannot change that. Choose another method at the bank first, or another account.",
  ],
]);

const ASKED_AGAIN =
  "Plaid is asked again about once a day, and the missing transactions come in as soon as it answers.";

interface PlaidsToMend {
  reason: string;
  hint: string;
  /**
   * Whether this server goes on asking. Plaid's page says of the first two that an
   * update of Plaid's resolves them, and of the last not to repeat the request.
   */
  isAskedAgain: boolean;
}

/**
 * For these Plaid's pages name nothing that the user can do. They do not say either
 * that `/item/get` tells of them, so only a sync shows that one is over.
 */
const PLAID_MENDS: ReadonlyMap<string, PlaidsToMend> = new Map([
  [
    "INSTITUTION_NO_LONGER_SUPPORTED",
    {
      reason:
        "Plaid, which connects this bank, no longer supports it, so no new transactions come in.",
      // The page's other cause: the bank has changed over to OAuth.
      hint: `${ASKED_AGAIN} If this lasts, the bank may accept only a new connection. Then import the transactions that you want to keep, disconnect the bank and connect it again in the web app. ${DISCONNECTING_DELETES}`,
      isAskedAgain: true,
    },
  ],
  [
    "UNSUPPORTED_RESPONSE",
    {
      reason:
        "Plaid, which connects this bank, cannot read what the bank sends, so no new transactions come in.",
      hint: `${ASKED_AGAIN} There is nothing for you to do. Keep the bank connected: disconnecting deletes its account mappings and the transactions still waiting for review.`,
      isAskedAgain: true,
    },
  ],
  [
    "TRANSACTIONS_SYNC_ITEM_LIMIT_EXCEEDED",
    {
      reason:
        "This bank has more transactions than Plaid can sync, so no new transactions come in.",
      hint: `Signing in to the bank does not change that. Add its transactions to the ledger another way, for example from the bank's statements. ${DISCONNECTING_DELETES}`,
      isAskedAgain: false,
    },
  ],
]);

/** Whether this stops a bank, and neither time nor this server mends it. */
export const stopsBank = ({ errorCode }: PlaidError) =>
  SIGN_IN_AGAIN.has(errorCode) ||
  CONNECT_ANEW.has(errorCode) ||
  PLAID_MENDS.has(errorCode);

/** Whether only Plaid can mend what has stopped a bank. */
export const waitsForPlaid = ({ errorCode = "" }: { errorCode?: string }) =>
  PLAID_MENDS.has(errorCode);

/** Whether this server goes on asking Plaid to sync a bank that waits for it. */
export const isAskedAgain = ({ errorCode = "" }: { errorCode?: string }) =>
  PLAID_MENDS.get(errorCode)?.isAskedAgain ?? false;

/**
 * What an Item records of an error that stops it. Until it is mended the bank list
 * shows the message and, for a sign-in, Reconnect; `disabled` is for a bank that
 * Reconnect cannot help, and its message says what can.
 */
export function bankErrorUpdate(error: PlaidError) {
  return SIGN_IN_AGAIN.has(error.errorCode)
    ? ({ status: "requires_reauth", ...error } as const)
    : connectionEndedUpdate(error);
}

function connectionEndedUpdate({ errorCode }: PlaidError) {
  const { reason, hint } = endedBy(errorCode);
  return {
    status: "disabled",
    errorCode,
    errorMessage: `${reason} ${hint}`,
  } as const;
}

const endedBy = (errorCode: string) =>
  PLAID_MENDS.get(errorCode) ?? {
    reason: CONNECT_ANEW.get(errorCode) ?? CONNECTION_GONE,
    hint: CONNECT_ANEW_HINT,
  };

/** Why a bank that has stopped is not synced; undefined for any other. */
export function bankRefusal({
  status,
  errorCode,
}: {
  status: string;
  errorCode?: string;
}) {
  if (errorCode && (status === "disabled" || CONNECT_ANEW.has(errorCode)))
    return new BankConnectionEndedError({
      ...endedBy(errorCode),
      isAskedAgain: isAskedAgain({ errorCode }),
    });
  if (status !== "requires_reauth") return undefined;
  return new BankLoginRequiredError({
    atTheBankFirst: AT_THE_BANK_FIRST.some((code) => code === errorCode),
  });
}

/**
 * What an Item records when Plaid opens no window for a new sign-in because the
 * connection has ended; undefined for any other failure. A user who has taken the
 * access back can give it again there only sometimes, and this tells when not.
 */
export function endedWithoutSignIn(failure: unknown) {
  const error = plaidErrorOf(failure);
  return error?.errorCode === "ITEM_NOT_FOUND" ||
    error?.errorCode === "USER_PERMISSION_REVOKED"
    ? connectionEndedUpdate(error)
    : undefined;
}

/**
 * Ask Plaid how a bank is now: the error that stops it, or null when Plaid names
 * none. It does so inside its answer, or refuses the answer with it.
 * @throws BankStateUnknownError when Plaid cannot be asked, or names an error that
 *   says neither
 */
export async function askBankError(
  plaidClient: Pick<IPlaidClient, "getItem">,
  accessToken: string,
): Promise<PlaidError | null> {
  let error: PlaidError | null | undefined;
  let failure: unknown;
  try {
    ({ error } = await plaidClient.getItem(accessToken));
  } catch (thrown) {
    failure = thrown;
    error = plaidErrorOf(thrown);
  }
  if (error ? stopsBank(error) : !failure) return error ?? null;
  throw new BankStateUnknownError(failure ?? new Error(error?.errorCode));
}
