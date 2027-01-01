import type { IPlaidClient } from "../service/plaid-client";
import type { PlaidError } from "../types";
import {
  BankConnectionEndedError,
  BankLoginRequiredError,
  BankStateUnknownError,
  CONNECT_ANEW_HINT,
  plaidErrorOf,
} from "./plaid-error";

/*
 * Which of Plaid's errors stop a bank until its user acts. A sync that Plaid
 * refuses, Plaid's notifications and a status refresh all go by these two lists
 * (w31-routine/772). They are taken from Plaid's own pages, and not from what an
 * error's type or name suggests:
 *
 * @see https://plaid.com/docs/errors/item/
 * @see https://plaid.com/docs/errors/invalid-input/#user_permission_revoked
 * @see https://plaid.com/docs/link/update-mode/
 *
 * Every other code is logged and changes nothing, so that it is tried again:
 * - what passes, or is a fault at Plaid or at the bank: INSTITUTION_ERROR,
 *   API_ERROR, RATE_LIMIT_EXCEEDED, TRANSACTIONS_ERROR, INVALID_SEND_METHOD,
 *   PRODUCT_NOT_READY;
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

/** Whether only the bank's user can mend this, and not time or this server. */
export const needsItsUser = ({ errorCode }: PlaidError) =>
  SIGN_IN_AGAIN.has(errorCode) || CONNECT_ANEW.has(errorCode);

/**
 * What an Item records of an error that needs its user. Until it is mended the
 * bank list shows the message and, for a sign-in, Reconnect; `disabled` is for a
 * bank that Reconnect cannot help, and its message says what can.
 */
export function bankErrorUpdate(error: PlaidError) {
  return CONNECT_ANEW.has(error.errorCode)
    ? connectionEndedUpdate(error)
    : ({ status: "requires_reauth", ...error } as const);
}

function connectionEndedUpdate({ errorCode }: PlaidError) {
  return {
    status: "disabled",
    errorCode,
    errorMessage: `${endedBy(errorCode)} ${CONNECT_ANEW_HINT}`,
  } as const;
}

const endedBy = (errorCode: string) =>
  CONNECT_ANEW.get(errorCode) ?? CONNECTION_GONE;

/** Why a bank that waits for its user is not synced; undefined for any other. */
export function bankRefusal({
  status,
  errorCode,
}: {
  status: string;
  errorCode?: string;
}) {
  if (errorCode && (status === "disabled" || CONNECT_ANEW.has(errorCode)))
    return new BankConnectionEndedError(endedBy(errorCode));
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
 * Ask Plaid how a bank is now: the error that needs its user, or null for a bank
 * that works. Plaid names it inside its answer, or refuses the answer with it.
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
  if (error ? needsItsUser(error) : !failure) return error ?? null;
  throw new BankStateUnknownError(failure ?? new Error(error?.errorCode));
}
