import { CombinedGraphQLErrors } from "@apollo/client/errors";

/**
 * A sync refused because the bank needs its user to sign in again (w2/m3/012):
 * the server answers BAD_USER_INPUT with `reasonCode: BANK_LOGIN_REQUIRED`.
 * A retry cannot help; only Reconnect Bank on Manage Banks can.
 */
export function isBankLoginRequired(error: unknown) {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      ({ extensions }) => extensions?.reasonCode === "BANK_LOGIN_REQUIRED",
    )
  );
}
