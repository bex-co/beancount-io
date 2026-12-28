/**
 * Collaborator results leave a member's `email`, `active`, `isAdmin` and
 * `lastLogin` empty: adding someone takes no consent from them, so what the
 * ledger service knows about their account stays with them. The schemas keep
 * the fields so generated clients keep compiling.
 */
const WITHHELD =
  "collaborator results keep each member's email and account activity private to them.";

/** The GraphQL description of each withheld field. */
export const WITHHELD_GRAPHQL_DESCRIPTION = `Always null: ${WITHHELD}`;

/** The REST (OpenAPI) description of each withheld field. */
export const WITHHELD_REST_DESCRIPTION = `Always omitted: ${WITHHELD}`;
