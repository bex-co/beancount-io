import type { DirectiveJson } from "@rustledger/wasm";

/**
 * The accounts a directive names, as Beancount's `get_entry_accounts` (a
 * custom directive's account values are not among them).
 */
export function directiveAccounts(directive: DirectiveJson): string[] {
  switch (directive.type) {
    case "transaction":
      return directive.postings.map((posting) => posting.account);
    case "pad":
      return [directive.account, directive.source_account];
    case "open":
    case "balance":
    case "note":
    case "document":
    case "close":
      return [directive.account];
    default:
      return [];
  }
}
