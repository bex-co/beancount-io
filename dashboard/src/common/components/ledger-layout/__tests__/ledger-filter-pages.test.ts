import { describe, expect, it } from "vitest";
import { ledgerFilterFields } from "../ledger-filter-pages";

/**
 * Report filters follow the ledger page, never a name inside the path: a
 * Files page for `journal.txt` is not the Journal (w4/1102).
 */
describe("ledgerFilterFields", () => {
  it.each([
    "/ledger/alice/books",
    "/ledger/alice/books/",
    "/ledger/alice/books/journal",
    "/ledger/alice/books/journal/",
    "/ledger/alice/books/income-statement",
    "/ledger/alice/books/balance-sheet",
    "/ledger/alice/books/trial-balance",
    "/ledger/alice/books/events",
    // getLedgerDocuments narrows by all three (w5/1278).
    "/ledger/alice/books/documents",
    "/ledger/alice/books/documents/",
    "/ledger/alice/books/statistics",
    "/ledger/alice/books/cash-flow",
    "/ledger/alice/books/account/Assets%3ABank",
  ])("offers all three on %s", (pathname) => {
    expect(ledgerFilterFields(pathname)).toEqual(["time", "account", "filter"]);
  });

  // A price history narrows by date only, as in Fava (w3-routine/m69).
  it.each([
    "/ledger/alice/books/commodities",
    "/ledger/alice/books/commodities/",
  ])("offers only Time on %s", (pathname) => {
    expect(ledgerFilterFields(pathname)).toEqual(["time"]);
  });

  it.each([
    // Files whose folder or file name contains a report page's name.
    "/ledger/alice/books/files/blob/main/qa-route-scope/journal.txt",
    "/ledger/alice/books/files/blob/main/qa-route-scope/notes.txt",
    "/ledger/alice/books/files/tree/main/events/statistics",
    "/ledger/alice/books/files/blob/main/account/cash-flow.bean",
    "/ledger/alice/books/files/tree/main/commodities",
    "/ledger/alice/books/files/tree/main/documents",
    "/ledger/alice/books/files/blob/main/documents/statement.pdf",
    "/ledger/alice/books/documents/extra",
    // Owner and ledger names that read like report pages.
    "/ledger/journal/books/settings",
    "/ledger/alice/journal/settings",
    "/ledger/cash-flow/statistics/files",
    "/ledger/commodities/books/settings",
    "/ledger/alice/books/accounts",
    "/ledger/alice/books/account",
    "/ledger/alice/books/settings",
    "/ledger/alice/books/import",
    "/ledger/alice/books/journalx",
    "/ledger/alice/books/commodities/extra",
    "/dashboard/journal",
  ])("offers none on %s", (pathname) => {
    expect(ledgerFilterFields(pathname)).toEqual([]);
  });

  // The router matches routes case-insensitively, so an uppercase spelling
  // is on the same ledger page (as in #345 for billing and sign-in).
  it.each([
    "/LEDGER/alice/books/JOURNAL",
    "/Ledger/alice/books/Income-Statement",
    "/ledger/alice/books/ACCOUNT/Assets%3ABank",
    "/LEDGER/JOURNAL/BOOKS/JOURNAL",
  ])("offers all three on %s, in any case", (pathname) => {
    expect(ledgerFilterFields(pathname)).toEqual(["time", "account", "filter"]);
  });

  it.each([
    "/ledger/alice/books/COMMODITIES",
    "/LEDGER/alice/books/Commodities/",
  ])("offers only Time on %s, in any case", (pathname) => {
    expect(ledgerFilterFields(pathname)).toEqual(["time"]);
  });

  it.each([
    "/LEDGER/alice/books/SETTINGS",
    "/ledger/alice/books/JOURNALX",
    "/ledger/alice/books/FILES/blob/main/journal.txt",
  ])("offers none on %s, in any case", (pathname) => {
    expect(ledgerFilterFields(pathname)).toEqual([]);
  });
});
