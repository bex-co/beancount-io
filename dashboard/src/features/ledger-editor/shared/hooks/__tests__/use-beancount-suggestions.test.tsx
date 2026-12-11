import type { ReactNode } from "react";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GetLedgerDocument, type GetLedgerQuery } from "@/graphql/definitions";
import { useBeancountSuggestions } from "../use-beancount-suggestions";

/**
 * The editors align amounts at the ledger's own `currency-column`, which
 * Ledger Settings → Fava Options shows, not Fava's default (w5/1262).
 */
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/hooks/use-media-query", () => ({
  useFinePointer: () => true,
}));

const LEDGER = "alice/books";

function ledger(currencyColumn: number): GetLedgerQuery {
  return {
    getLedger: {
      __typename: "Ledger",
      id: LEDGER,
      name: "books",
      fullName: LEDGER,
      httpUrl: "",
      sshUrl: null,
      private: true,
      empty: false,
      size: 1,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
      description: null,
      isStarred: false,
      permissions: {
        __typename: "Permission",
        admin: true,
        pull: true,
        push: true,
      },
      options: {
        __typename: "LedgerOptions",
        title: LEDGER,
        nameAssets: "Assets",
        nameEquity: "Equity",
        nameExpenses: "Expenses",
        nameIncome: "Income",
        nameLiabilities: "Liabilities",
        accountCurrentConversions: "Conversions",
        accountCurrentEarnings: "Earnings",
        renderCommas: false,
        operatingCurrency: ["USD"],
      },
      favaOptions: {
        __typename: "FavaOptions",
        accountJournalIncludeChildren: true,
        autoReload: false,
        collapsePattern: [],
        conversionCurrencies: [],
        currencyColumn,
        defaultPage: "income-statement",
        fiscalYearEnd: { __typename: "FiscalYearEnd", month: 12, day: 31 },
        indent: 2,
        invertIncomeLiabilitiesEquity: false,
        language: null,
        locale: null,
        showAccountsWithZeroBalance: true,
        showAccountsWithZeroTransactions: true,
        showClosedAccounts: false,
        sidebarShowQueries: 5,
        unrealized: "Unrealized",
        upcomingEvents: 7,
        uptodateIndicatorGreyLookbackDays: 7,
        useExternalEditor: false,
      },
      bcioOptions: {
        __typename: "BcioOptions",
        defaultFile: "main.bean",
        transactionFile: null,
        accountFile: null,
        priceFile: null,
        balanceFile: null,
        noteFile: null,
        padFile: null,
        receiptStorage: null,
      },
    },
  };
}

function setup(link = ApolloLink.empty()) {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link,
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApolloProvider client={client}>{children}</ApolloProvider>
  );
  const { result } = renderHook(() => useBeancountSuggestions(LEDGER), {
    wrapper,
  });
  const read = (currencyColumn: number) =>
    client.writeQuery({
      query: GetLedgerDocument,
      variables: { ledgerId: LEDGER },
      data: ledger(currencyColumn),
    });
  return { client, suggestions: result.current, read };
}

describe("useBeancountSuggestions' ledger vocabulary", () => {
  it.each([
    ["tag", "GetLedgerTags", { getLedgerTags: ["trip-boston"] }],
    ["link", "GetLedgerLinks", { getLedgerLinks: ["invoice-1"] }],
  ] as const)(
    "lazily reads and caches %ss for the editor's ledger",
    async (kind, name, data) => {
      const requests = vi.fn();
      const { suggestions, client } = setup(
        new ApolloLink(
          (operation) =>
            new Observable((observer) => {
              requests(operation.operationName, operation.variables);
              observer.next({ data });
              observer.complete();
            }),
        ),
      );
      try {
        expect(requests).not.toHaveBeenCalled();
        expect(await suggestions.load(kind)).toEqual(Object.values(data)[0]);
        expect(await suggestions.load(kind)).toEqual(Object.values(data)[0]);
        expect(requests).toHaveBeenCalledExactlyOnceWith(name, {
          ledgerId: LEDGER,
        });
      } finally {
        client.stop();
      }
    },
  );
});

describe("useBeancountSuggestions' currency column", () => {
  it("is the ledger's, as last read, and Fava's default before any read", () => {
    const { client, suggestions, read } = setup();
    expect(suggestions.currencyColumn()).toBeUndefined();

    read(50);
    expect(suggestions.currencyColumn()).toBe(50);

    // A write clears the ledger until the layout reads it again.
    client.cache.modify({
      id: "ROOT_QUERY",
      fields: (_value, { DELETE }) => DELETE,
    });
    expect(suggestions.currencyColumn()).toBe(50);

    read(40);
    expect(suggestions.currencyColumn()).toBe(40);
  });
});
