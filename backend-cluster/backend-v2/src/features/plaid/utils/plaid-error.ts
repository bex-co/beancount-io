import { isAxiosError } from "axios";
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
