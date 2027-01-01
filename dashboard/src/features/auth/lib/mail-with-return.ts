import { CombinedGraphQLErrors } from "@apollo/client/errors";

/**
 * Whether the API refused a request for how it is written, which it does
 * before any mail: it predates `returnTo` (the two are deployed separately),
 * or its own check of the path is stricter than ours, as for a very long one.
 */
function isRefusedAsWritten(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      ({ extensions }) =>
        extensions?.code === "GRAPHQL_VALIDATION_FAILED" ||
        extensions?.code === "BAD_USER_INPUT",
    )
  );
}

/**
 * Asks for a mail whose link leads back to `returnTo`, a checked path. The
 * mail matters more than the way back: when the API refuses the request as
 * written, it is asked for once more without the path. Any other failure may
 * come after the mail was queued, so it is thrown and never repeated.
 */
export async function requestMailWithReturn<T>(
  returnTo: string | undefined,
  request: (returnTo?: string) => Promise<T>,
): Promise<T> {
  if (returnTo) {
    try {
      return await request(returnTo);
    } catch (error: unknown) {
      if (!isRefusedAsWritten(error)) throw error;
    }
  }
  return request();
}
