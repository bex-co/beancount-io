import { describe, expect, it } from "vitest";
import {
  accountsActionSearchSchema,
  journalActionSearchSchema,
} from "../ledger-action-search";
import {
  parseRouterSearch,
  rewriteSearchInput,
} from "../search-params/router-search";

describe("ledger action search schemas", () => {
  it("accepts only the canonical account action", () => {
    expect(
      accountsActionSearchSchema.parse({ action: "open-account" }),
    ).toEqual({ action: "open-account" });
    expect(
      accountsActionSearchSchema.parse({ action: "delete-account" }),
    ).toEqual({});
    expect(
      accountsActionSearchSchema.parse({ action: ["open-account"] }),
    ).toEqual({});
  });

  it("keeps literal Accounts search text beside a type filter", () => {
    const url = new URL(
      "https://example.test/ledger/alice/books/accounts?search=10.50&type=Assets",
    );
    const parsed = parseRouterSearch(rewriteSearchInput({ url }).search);
    expect(accountsActionSearchSchema.parse(parsed)).toEqual({
      search: "10.50",
      type: "Assets",
    });
  });

  it.each(["transaction", "balance", "note", "account"] as const)(
    "accepts a copyable journal action for the %s form",
    (directive) => {
      expect(
        journalActionSearchSchema.parse({
          action: "new-entry",
          directive,
          account: "Assets:Cash",
          filter: "coffee",
          time: "year",
        }),
      ).toEqual({
        action: "new-entry",
        directive,
        account: "Assets:Cash",
        filter: "coffee",
        time: "year",
      });
    },
  );

  it("defaults a valid journal action to the transaction form", () => {
    expect(journalActionSearchSchema.parse({ action: "new-entry" })).toEqual({
      action: "new-entry",
    });
  });

  it("drops invalid journal actions without losing valid filters", () => {
    expect(
      journalActionSearchSchema.parse({
        action: "new-entry",
        directive: "custom",
        account: "Assets:Cash",
        filter: "coffee",
        time: "year",
      }),
    ).toEqual({
      account: "Assets:Cash",
      filter: "coffee",
      time: "year",
    });

    expect(
      journalActionSearchSchema.parse({
        action: "delete-entry",
        directive: "transaction",
      }),
    ).toEqual({});
  });

  it("accepts numeric years from the router JSON parser", () => {
    expect(
      journalActionSearchSchema.parse({
        time: 2016,
        account: "Assets:Cash",
      }),
    ).toEqual({
      time: 2016,
      account: "Assets:Cash",
    });
  });

  it("accepts double-encoded filter expressions without throwing", () => {
    expect(
      journalActionSearchSchema.parse({
        filter: "payee%3A%22100%25%22",
      }),
    ).toEqual({
      filter: 'payee:"100%"',
    });
  });
});
