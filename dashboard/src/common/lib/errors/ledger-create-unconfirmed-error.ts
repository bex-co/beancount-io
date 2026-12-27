/**
 * No answer came back to a ledger creation, so the ledger may exist. Creating
 * it again is safe, and `common.errors.ledgerCreateUnconfirmed` says so.
 */
export class LedgerCreateUnconfirmedError extends Error {
  constructor(cause: unknown) {
    super("The ledger creation was not confirmed", { cause });
    this.name = "LedgerCreateUnconfirmedError";
  }
}
