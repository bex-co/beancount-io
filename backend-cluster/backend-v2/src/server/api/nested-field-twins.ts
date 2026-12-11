/**
 * GraphQL field resolvers nested under a root query's result, each with the
 * root query that does the same work.
 *
 * The op table binds root operations only, so a nested field resolver has no
 * op id of its own. Its root twin stands in for it twice:
 *
 * - Parity (w31-routine/m1): REST and MCP bind the twin, and
 *   `op-class-coverage.test.ts` checks that the twin is a live root query
 *   returning the same type, with a REST route and an MCP tool or resource.
 * - Budget (w31-routine/475): every resolution of the nested field, each alias
 *   and each listed parent, is charged to the twin's op, which is the bucket
 *   REST and MCP spend for the same read. Each of these runs a PDP check and a
 *   ledger-service read, so leaving them free let one anonymous document with
 *   thirty aliases buy thirty ledger reads for one unit of budget.
 *
 * A new field resolver lands here, or in {@link UNCHARGED_FIELD_RESOLVERS}
 * with the reason it may be free; the coverage test fails until it does.
 */
export const NESTED_FIELD_TWINS: Readonly<Record<string, string>> = {
  "Ledger.attributes": "Query.getLedgerAttributes",
  "Ledger.options": "Query.getLedgerOptions",
  "Ledger.favaOptions": "Query.getLedgerFavaOptions",
  "Ledger.bcioOptions": "Query.getLedgerBcioOptions",
};

/**
 * Field resolvers the rate limiter charges nothing, each with why. Free is
 * not unlimited: each one resolves through `oncePerOperation`, so aliases of
 * it share one evaluation per parent row (w31-routine/476), and
 * `nested-field-rate-limit.test.ts` fails on one whose aliases repeat work.
 */
export const UNCHARGED_FIELD_RESOLVERS: Readonly<Record<string, string>> = {
  "Ledger.isStarred":
    "No ledger-service read and no root twin to charge: an anonymous caller gets null without any work, and REST and MCP return the star state on the metadata row that Query.getLedger's bucket already charges. Mobile's discovery lists select it on every row of every page, so a per-row charge would refuse a long catalog. Its one PDP check and one Gitea star lookup run once per ledger per operation (per root field in a mutation) however many aliases ask, so a document repeats them only by naming more ledgers or more root fields, each of which it pays for.",
};
