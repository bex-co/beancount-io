import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { refusedFor } from "@/common/lib/errors/error-message";

/**
 * The message key for a username the server would not give, or null for any
 * other error. The Git host alone knows which names it reserves. It is asked
 * before a code is mailed, but a name can still be refused after it: when the
 * host did not answer, or when the code is older than part of the rule. The
 * forms hold a name to the whole rule, and its last part was the underscores.
 */
export function usernameRefusalKey(
  error: unknown,
):
  | "auth.usernameReserved"
  | "auth.usernameTaken"
  | "auth.usernameUnderscores"
  | null {
  if (refusedFor(error, "USERNAME_RESERVED")) return "auth.usernameReserved";
  if (refusedFor(error, "USERNAME_TAKEN")) return "auth.usernameTaken";
  const outsideRule =
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      ({ extensions }) =>
        extensions?.code === "BAD_USER_INPUT" &&
        extensions.field === "username",
    );
  return outsideRule ? "auth.usernameUnderscores" : null;
}
