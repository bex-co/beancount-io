/**
 * The account journal's `with_children`, as REST (the query parameter),
 * GraphQL (the input field) and the MCP `ledgerAccountJournal` template
 * describe it. Omitted, the ledger service reads the ledger's own Fava option,
 * as Fava 1.31's account report does (w31-routine/426).
 */
export const WITH_CHILDREN_DESCRIPTION =
  "Include the entries of the account's sub-accounts. Omitted, the ledger's `account-journal-include-children` Fava option decides, as in Fava's account report: true when the ledger does not set it. The response's with_children is the value applied.";
