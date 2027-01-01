import { isAxiosError } from "axios";
import { ConflictError, DomainError, ErrorCategory } from "@/shared/errors";
import { summarizeHttpError } from "@/shared/http-error-summary";
import type { PlaidError } from "../types";

/**
 * The error Plaid refused a call with. The Plaid SDK rejects with an axios
 * error whose response body is Plaid's error object; what went wrong
 * (`ITEM_LOGIN_REQUIRED`, …) is only in that body's `error_code`, never in
 * the error's message ("Request failed with status code 400"). Undefined for
 * a failure Plaid did not answer: a network error, a timeout, one of ours.
 *
 * @see https://plaid.com/docs/errors/
 */
export function plaidErrorOf(error: unknown): PlaidError | undefined {
  if (!isAxiosError(error)) return undefined;
  const body: unknown = error.response?.data;
  if (typeof body !== "object" || body === null) return undefined;
  const { error_code: errorCode, ...messages } = body as {
    error_code?: unknown;
    error_message?: unknown;
    display_message?: unknown;
  };
  if (typeof errorCode !== "string") return undefined;
  return { errorCode, errorMessage: plaidErrorMessage(messages) };
}

/**
 * Plaid's words on an error, for the bank's user to read: those that it writes
 * for users, or where it has none those for developers.
 */
export function plaidErrorMessage(error: {
  display_message?: unknown;
  error_message?: unknown;
}): string {
  const { display_message: forUsers, error_message: forDevelopers } = error;
  if (typeof forUsers === "string" && forUsers) return forUsers;
  return typeof forDevelopers === "string" ? forDevelopers : "";
}

/**
 * Plaid could not be asked whether a bank works, or its answer did not say. Nothing
 * is decided without it, and the notification that needs it is tried again
 * (`TRIED_UNTIL_APPLIED`).
 *
 * It keeps what went wrong as text: the SDK's error itself holds our secret.
 */
export class BankStateUnknownError extends DomainError {
  constructor(error: unknown) {
    const { message, errorCode, cause } = summarizeHttpError(error);
    const reason = [message, errorCode ?? cause?.message].filter(Boolean);
    super(
      ErrorCategory.SERVICE_UNAVAILABLE,
      `Plaid has not said whether the bank works: ${reason.join(": ")}`,
    );
  }
}

/**
 * Which refusal of its category a {@link BankLoginRequiredError} is, as REST
 * `error.metadata`, GraphQL extensions and the MCP envelope carry it, so a
 * client can offer the reconnect without reading the message.
 */
export const BANK_LOGIN_REQUIRED = "BANK_LOGIN_REQUIRED";

/**
 * What a sync answers when the bank needs its user to sign in again
 * (w2/m3/012): Plaid refused it with an error that a new sign-in mends
 * (`bank-errors.ts`), or the Item is already recorded as `requires_reauth`. The
 * request was sound and a retry cannot help, so it is the caller's to act on,
 * not a server failure; the only remedy is Link's update mode, which runs in the
 * web app's browser, and with some errors only once the user has been to the
 * bank's own site (`atTheBankFirst`).
 *
 * Category: BAD_USER_INPUT (HTTP 400), like the other Plaid Item refusals,
 * with `reasonCode` {@link BANK_LOGIN_REQUIRED} and the reconnect hint.
 */
export class BankLoginRequiredError extends DomainError {
  constructor({ atTheBankFirst = false } = {}) {
    const reconnect =
      "Reconnect the bank in the web app: on the ledger's bank connections page, choose Reconnect Bank and sign in to the bank, which only a browser can do. Then sync again.";
    super(
      ErrorCategory.BAD_USER_INPUT,
      "The bank needs you to sign in again before it can sync.",
      {
        reasonCode: BANK_LOGIN_REQUIRED,
        hint: atTheBankFirst
          ? `First sign in on the bank's own website and do what it asks for: unlock the account, set a new password or finish its setup. ${reconnect}`
          : reconnect,
      },
    );
  }
}

/** `reasonCode` of {@link BankConnectionEndedError}. */
export const BANK_CONNECTION_ENDED = "BANK_CONNECTION_ENDED";

/** It cannot be undone, so whatever may lead a user to do it says what it costs. */
export const DISCONNECTING_DELETES =
  "Disconnecting deletes its account mappings and the transactions still waiting for review.";

export const CONNECT_ANEW_HINT = `Import the transactions that you want to keep, then disconnect the bank and connect it again in the web app. ${DISCONNECTING_DELETES}`;

/**
 * What a bank action answers when Plaid has said that a new sign-in cannot mend
 * the bank (w31-routine/772), with the `reason` in the user's words and what can as
 * the `hint`: another connection, or only Plaid itself (w31-routine/773).
 *
 * Category: BAD_USER_INPUT (HTTP 400), like {@link BankLoginRequiredError}.
 */
export class BankConnectionEndedError extends DomainError {
  /** This server goes on asking Plaid until the bank works. */
  readonly isAskedAgain: boolean;

  constructor({
    reason,
    hint,
    isAskedAgain,
    errorCode,
  }: {
    reason: string;
    hint: string;
    isAskedAgain: boolean;
    /** Plaid's own, for a caller who cannot read it on the bank. */
    errorCode?: string;
  }) {
    super(ErrorCategory.BAD_USER_INPUT, reason, {
      reasonCode: BANK_CONNECTION_ENDED,
      hint,
      ...(errorCode && { errorCode }),
    });
    this.isAskedAgain = isAskedAgain;
  }
}

/** `reasonCode` of {@link BankAlreadyConnectedError} for a bank that works. */
export const BANK_ALREADY_CONNECTED = "BANK_ALREADY_CONNECTED";

/**
 * What connecting a bank answers when the ledger has it already (w31-routine/774).
 * When that bank needs its user, `reasonCode` is the one that a sync of it is refused
 * with, so that a client knows what helps in the same way; the `hint` says it in
 * words. `bankId` is the `id` of the bank's row.
 *
 * Category: CONFLICT (HTTP 409).
 */
export class BankAlreadyConnectedError extends ConflictError {
  constructor(
    { id, institutionName }: { id: string; institutionName: string },
    { reason, ...remedy }: { reason: string; reasonCode: string; hint: string },
  ) {
    super("Institution", reason, { ...remedy, bankId: id, institutionName });
  }
}

/** `reasonCode` of {@link BankLinkUnreadableError}. */
const BANK_LINK_UNREADABLE = "BANK_LINK_UNREADABLE";

/**
 * What a bank action answers when the stored token cannot be decrypted: the
 * running `AUTH_SECRET` is not the one that encrypted it, or the row is
 * damaged. Putting the old secret back makes the token readable again, so
 * nothing about the Item is changed or recorded as broken; the hint says that
 * first, because unlinking the bank cannot be undone.
 *
 * Category: BAD_USER_INPUT (HTTP 400), like {@link BankLoginRequiredError}.
 * It is the server's fault all the same, so whoever answers it logs it as an
 * error.
 */
export class BankLinkUnreadableError extends DomainError {
  constructor(cause: unknown) {
    super(
      ErrorCategory.BAD_USER_INPUT,
      "This server can no longer read its saved connection to this bank.",
      {
        reasonCode: BANK_LINK_UNREADABLE,
        hint: "If the server's AUTH_SECRET was changed by mistake, whoever runs it can restore the old value and nothing is lost. Otherwise disconnect the bank and connect it again in the web app. Disconnecting deletes its account mappings and the transactions still waiting for review.",
      },
    );
    this.cause = cause;
  }
}
