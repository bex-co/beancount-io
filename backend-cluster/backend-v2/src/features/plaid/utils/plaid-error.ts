import { isAxiosError } from "axios";
import { DomainError, ErrorCategory } from "@/shared/errors";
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
  const { error_code: errorCode, error_message: errorMessage } = body as {
    error_code?: unknown;
    error_message?: unknown;
  };
  if (typeof errorCode !== "string") return undefined;
  return {
    errorCode,
    errorMessage: typeof errorMessage === "string" ? errorMessage : "",
  };
}

/**
 * What Plaid says is wrong with a bank when it refuses to answer how the bank is:
 * that it has removed the Item, or does not know its token. Undefined for every
 * other failure, which says nothing about the bank: no answer, a rate limit, a
 * fault of Plaid's or of this server.
 */
export function bankRefusalOf(error: unknown): PlaidError | undefined {
  const plaidError = plaidErrorOf(error);
  return summarizeHttpError(error).errorType === "ITEM_ERROR" ||
    plaidError?.errorCode === "INVALID_ACCESS_TOKEN"
    ? plaidError
    : undefined;
}

/**
 * Plaid could not be asked whether a bank works. Nothing is decided without its
 * answer, and the notification that needs it is tried until there is one
 * (`markAsFailed`): no other may come for a bank that has stopped working, and it
 * would be shown as active for ever.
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
 * What an Item records when Plaid reports an error on it, by its answer to an ITEM
 * `ERROR` webhook or by refusing a sync with `ITEM_LOGIN_REQUIRED`: the user
 * must sign in to the bank again through Link's update mode, and the bank list
 * shows Plaid's code and message until then. The `LOGIN_REPAIRED` webhook or a
 * status refresh after reconnecting clears it.
 */
export function itemErrorUpdate(error: PlaidError) {
  return {
    status: "requires_reauth",
    errorCode: error.errorCode,
    errorMessage: error.errorMessage,
  } as const;
}

/**
 * Which refusal of its category a {@link BankLoginRequiredError} is, as REST
 * `error.metadata`, GraphQL extensions and the MCP envelope carry it, so a
 * client can offer the reconnect without reading the message.
 */
const BANK_LOGIN_REQUIRED = "BANK_LOGIN_REQUIRED";

/**
 * What a sync answers when the bank needs its user to sign in again
 * (w2/m3/012): Plaid refused it with `ITEM_LOGIN_REQUIRED`, or the Item is
 * already recorded as `requires_reauth`. The request was sound and a retry
 * cannot help, so it is the caller's to act on, not a server failure; the
 * only remedy is Link's update mode, which runs in the web app's browser.
 *
 * Category: BAD_USER_INPUT (HTTP 400), like the other Plaid Item refusals,
 * with `reasonCode` {@link BANK_LOGIN_REQUIRED} and the reconnect hint.
 */
export class BankLoginRequiredError extends DomainError {
  constructor() {
    super(
      ErrorCategory.BAD_USER_INPUT,
      "The bank needs you to sign in again before it can sync.",
      {
        reasonCode: BANK_LOGIN_REQUIRED,
        hint: "Reconnect the bank in the web app: on the ledger's bank connections page, choose Reconnect Bank and sign in to the bank, which only a browser can do. Then sync again.",
      },
    );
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
