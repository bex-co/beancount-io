import { isAxiosError } from "axios";
import { DomainError, ErrorCategory } from "@/shared/errors";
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
 * What an Item records when Plaid reports an error on it, through its ITEM
 * `ERROR` webhook or by refusing a sync with `ITEM_LOGIN_REQUIRED`: the user
 * must sign in to the bank again through Link's update mode, and the bank list
 * shows Plaid's code and message until then. A sync that succeeds, the
 * `LOGIN_REPAIRED` webhook or a status refresh after reconnecting clears it.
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
