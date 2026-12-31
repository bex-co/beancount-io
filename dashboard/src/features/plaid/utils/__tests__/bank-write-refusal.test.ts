import { describe, it, expect } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { readBankWriteRefusal } from "../bank-write-refusal";

const refusal = (message: string, code = "BAD_USER_INPUT") =>
  new CombinedGraphQLErrors({ errors: [{ message, extensions: { code } }] });

const ROWS: Record<string, string> = { plaid_1: "Coffee House (Dec 4, 2026)" };
const ACCOUNTS: Record<string, string> = { pacc_1: "Everyday Checking" };
const read = (error: unknown) =>
  readBankWriteRefusal(
    error,
    (id) => ROWS[id],
    (id) => ACCOUNTS[id],
  );

describe("readBankWriteRefusal", () => {
  it.each([
    [
      "Transaction plaid_1 already synced to ledger",
      "plaid.transactionReview.refusal.alreadySynced",
    ],
    [
      "Transaction plaid_1 already synced to ledger and cannot be deleted",
      "plaid.transactionReview.refusal.cannotDeleteSynced",
    ],
    [
      "Transaction plaid_1 is already in the ledger (import-id plaid-plaid_1); delete the staged row instead of submitting it again",
      "plaid.transactionReview.refusal.alreadyInLedger",
    ],
    [
      "Transaction plaid_1 is the posted version of a pending charge that is already in the ledger (import-id plaid:pend_1); correct that entry and delete the staged row instead of submitting it",
      "plaid.transactionReview.refusal.pendingInLedger",
    ],
  ])("names the row of %j", (message, key) => {
    expect(read(refusal(message))).toEqual({
      key,
      values: { row: "Coffee House (Dec 4, 2026)" },
    });
  });

  it("names the file and the bank account as the reader knows them", () => {
    expect(
      read(refusal('Target file "books/2026.bean" not found in ledger')),
    ).toEqual({
      key: "plaid.transactionReview.refusal.fileNotFound",
      values: { file: "books/2026.bean" },
    });
    expect(
      read(refusal("Account pacc_1 not mapped to ledger account")),
    ).toEqual({
      key: "plaid.transactionReview.refusal.accountNotMapped",
      values: { account: "Everyday Checking" },
    });
  });

  // With no file chosen, the ledger's own options route the rows (w31-routine/678).
  it.each([
    [
      'The ledger\'s `transaction_file` option routes this entry to "../2027.bean", which is outside the ledger',
      { option: "transaction_file", file: "../2027.bean" },
    ],
    [
      'The ledger\'s `default_file` option ("./txns-<year>.bean") routes this entry to "txns-<year>.bean", a new file whose path contains one of <>:"|?*, which Windows cannot store',
      { option: "default_file", file: "txns-<year>.bean" },
    ],
  ])("names the ledger option and its file in %j", (message, values) => {
    expect(read(refusal(message))).toEqual({
      key: "plaid.transactionReview.refusal.optionFile",
      values,
    });
  });

  it("does not recognize a row or account the table no longer holds", () => {
    expect(
      read(refusal("Transaction plaid_gone already synced to ledger")),
    ).toBeNull();
    expect(
      read(refusal("Account pacc_gone not mapped to ledger account")),
    ).toBeNull();
  });

  it("recognizes only the bank refusals, as bad input", () => {
    expect(
      read(
        refusal(
          "Transaction plaid_1 already synced to ledger",
          "INTERNAL_SERVER_ERROR",
        ),
      ),
    ).toBeNull();
    expect(read(refusal("Some transactions not found in database"))).toBeNull();
    expect(
      read(new Error("Transaction plaid_1 already synced to ledger")),
    ).toBeNull();
  });
});
