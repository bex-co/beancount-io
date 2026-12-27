/**
 * How the ledger service starts every refusal of the journal's `account`
 * (`backend-cluster/ledger/src/foundation/rustledger/directive-filter.ts`),
 * as the dashboard's `error-message.ts` reads them. The GraphQL error names no
 * field, and its `BAD_USER_INPUT` also covers the search ("Filter pattern …")
 * and the dates, so the code alone would blame a good account filter.
 */
const ACCOUNT_FILTER_REFUSAL = /^(?:Invalid account filter '|Account filter )/;

/**
 * Whether the server refused the Account filter itself: the same read can only
 * fail again until the filter is cleared. A link can carry such a filter; the
 * app's own picker cannot make one. A server that words the refusal otherwise
 * (before 2026-12-09 a pattern too long or too complex was a "Filter pattern"
 * too) reads as any other failed load.
 */
export function isAccountFilterRefused(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { graphQLErrors } = error as { graphQLErrors?: unknown };
  if (!Array.isArray(graphQLErrors)) return false;
  return graphQLErrors.some((item) => {
    const { message, extensions } = (item ?? {}) as {
      message?: unknown;
      extensions?: { code?: unknown };
    };
    return (
      extensions?.code === "BAD_USER_INPUT" &&
      typeof message === "string" &&
      ACCOUNT_FILTER_REFUSAL.test(message)
    );
  });
}
