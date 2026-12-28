/**
 * Paging the ledger's bean-check errors (w31-routine/470).
 *
 * An import that posts to an account it never opened makes one error per
 * transaction, so a 1,000-line export gave a 208 KB `checkLedger` result,
 * past what an MCP client hands a model in one result. Every surface takes
 * the same `limit` and `offset` over the list in file and line order; the
 * `checkLedger` tool's page also stops at 100 KB (w31-routine/635).
 */

/** The most errors one page holds. */
export const ERROR_PAGE_MAX = 1000;

/**
 * The page an MCP read returns when no `limit` is sent: the `checkLedger`
 * tool and the errors resource alike. REST and GraphQL keep returning every
 * error, the list the dashboard and mobile read.
 */
export const MCP_ERROR_PAGE = 100;

/** The `limit` argument, as REST and GraphQL describe it. */
export const ERROR_LIMIT_DESCRIPTION = `Errors per page, 1 to ${ERROR_PAGE_MAX}, in file and line order. Omitted, REST and GraphQL return every error; MCP returns ${MCP_ERROR_PAGE}.`;

/** The `offset` argument, as REST and GraphQL describe it. */
export const ERROR_OFFSET_DESCRIPTION =
  "Errors to skip before the page starts; defaults to 0.";
