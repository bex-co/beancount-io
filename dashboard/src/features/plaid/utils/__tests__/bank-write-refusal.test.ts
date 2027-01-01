import { describe, it, expect } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { readBankWriteRefusal } from "../bank-write-refusal";

const refusal = (message: string, code = "BAD_USER_INPUT") =>
  new CombinedGraphQLErrors({ errors: [{ message, extensions: { code } }] });

const ROWS: Record<string, string> = {
  plaid_1: "Coffee House (Dec 4, 2026)",
  plaid_2: "Grocer (Dec 5, 2026)",
};
const ACCOUNTS: Record<string, string> = { pacc_1: "Everyday Checking" };
const read = (error: unknown) =>
  readBankWriteRefusal(error, {
    row: (id) => ROWS[id],
    account: (id) => ACCOUNTS[id],
    list: (rows, every) => `${every ? "every" : "some"}: ${rows.join(" & ")}`,
  });
const BOTH = "Coffee House (Dec 4, 2026) & Grocer (Dec 5, 2026)";

describe("readBankWriteRefusal", () => {
  // The words of `plaid-sync-service.ts`, which its own test quotes too
  // (bank-batch-rows-parity.test.ts).
  it.each([
    [
      "Transaction plaid_1 already synced to ledger",
      "plaid.transactionReview.refusal.alreadySynced",
      true,
    ],
    [
      "Transaction plaid_1 already synced to ledger and cannot be deleted",
      "plaid.transactionReview.refusal.cannotDeleteSynced",
      true,
    ],
    [
      "Transaction plaid_1 is already in the ledger (import-id plaid-plaid_1); delete the staged row instead of submitting it again",
      "plaid.transactionReview.refusal.alreadyInLedger",
      false,
    ],
    [
      "Transaction plaid_1 is the posted version of a pending charge that is already in the ledger (import-id plaid:pend_1); correct that entry and delete the staged row instead of submitting it",
      "plaid.transactionReview.refusal.pendingInLedger",
      false,
    ],
    [
      "Transaction plaid_1 may be the same as one that the bank sent under another id, which is in the ledger or in this import (import-id plaid:old_1); compare the two, and delete the staged row if they are the same",
      "plaid.transactionReview.refusal.mayBeInLedger",
      false,
    ],
  ])("names the row of %j", (message, key, listOutdated) => {
    expect(read(refusal(message))).toEqual({
      reasons: [{ key, values: { row: "Coffee House (Dec 4, 2026)" } }],
      listOutdated,
    });
  });

  it.each([
    [
      'Transactions "plaid_1", "plaid_2" already synced to ledger',
      "plaid.transactionReview.refusal.alreadySyncedRows",
      true,
    ],
    [
      'Transactions "plaid_1", "plaid_2" already synced to ledger and cannot be deleted',
      "plaid.transactionReview.refusal.cannotDeleteSyncedRows",
      true,
    ],
    [
      'Transactions "plaid_1", "plaid_2" are already in the ledger (import-id plaid:<transactionId>); delete the staged rows instead of submitting them again',
      "plaid.transactionReview.refusal.alreadyInLedgerRows",
      false,
    ],
    [
      'Transactions "plaid_1", "plaid_2" are the posted versions of pending charges that are already in the ledger (import-ids, in this order: plaid:pend_1, plaid:pend_2); correct those entries and delete the staged rows instead of submitting them',
      "plaid.transactionReview.refusal.pendingInLedgerRows",
      false,
    ],
    [
      'Transactions "plaid_1", "plaid_2" may be the same as ones that the bank sent under other ids, which are in the ledger or in this import (import-ids, in this order: plaid:old_1, plaid:old_2); compare each pair, and delete the staged rows that are the same',
      "plaid.transactionReview.refusal.mayBeInLedgerRows",
      false,
    ],
  ])("names the rows of %j", (message, key, listOutdated) => {
    // The reader has to find each row that stays in the list.
    const rows = `${listOutdated ? "some" : "every"}: ${BOTH}`;
    expect(read(refusal(message))).toEqual({
      reasons: [{ key, values: { rows } }],
      listOutdated,
    });
  });

  it("says each reason of a refusal that holds several", () => {
    expect(
      read(
        refusal(
          'Transaction plaid_2 already synced to ledger. Transactions "plaid_1", "plaid_2" are already in the ledger (import-id plaid:<transactionId>); delete the staged rows instead of submitting them again. Transaction plaid_1 is the posted version of a pending charge that is already in the ledger (import-id plaid:pend_1); correct that entry and delete the staged row instead of submitting it',
        ),
      ),
    ).toEqual({
      reasons: [
        {
          key: "plaid.transactionReview.refusal.alreadySynced",
          values: { row: "Grocer (Dec 5, 2026)" },
        },
        {
          key: "plaid.transactionReview.refusal.alreadyInLedgerRows",
          values: { rows: `every: ${BOTH}` },
        },
        {
          key: "plaid.transactionReview.refusal.pendingInLedger",
          values: { row: "Coffee House (Dec 4, 2026)" },
        },
      ],
      listOutdated: true,
    });
  });

  // The first is what servers from before w31-routine/677 answer.
  it.each([
    "Some transactions not found in database",
    'Some transactions not found in database: "plaid_1", "plaid_2"',
  ])("asks for a fresh list after %j", (message) => {
    expect(read(refusal(message))).toEqual({ reasons: [], listOutdated: true });
  });

  it("names the file and the bank account as the reader knows them", () => {
    expect(
      read(refusal('Target file "books/2026.bean" not found in ledger')),
    ).toEqual({
      reasons: [
        {
          key: "plaid.transactionReview.refusal.fileNotFound",
          values: { file: "books/2026.bean" },
        },
      ],
      listOutdated: false,
    });
    expect(
      read(refusal("Account pacc_1 not mapped to ledger account")),
    ).toEqual({
      reasons: [
        {
          key: "plaid.transactionReview.refusal.accountNotMapped",
          values: { account: "Everyday Checking" },
        },
      ],
      listOutdated: false,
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
      reasons: [{ key: "plaid.transactionReview.refusal.optionFile", values }],
      listOutdated: false,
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
    expect(
      read(refusal('Some transactions were sent more than once: "plaid_1"')),
    ).toBeNull();
    expect(
      read(new Error("Transaction plaid_1 already synced to ledger")),
    ).toBeNull();
  });
});
