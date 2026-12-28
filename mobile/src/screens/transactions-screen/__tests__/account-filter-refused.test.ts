import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { isAccountFilterRefused } from "../filters/account-filter-refused";
import type { ScopedTransactionFilters } from "../filters/types";

// w23-routine/571: a journal link's account filter that the ledger refuses
// showed "Failed to load transactions / Try again", which can only fail again.
// The messages are the ones the ledger service answered with, in full or cut
// after the part that matters.
const LEDGER = "qa/books";

const refusal = (message: string, code = "BAD_USER_INPUT") =>
  Object.assign(new Error(message), {
    graphQLErrors: [{ message, extensions: { code } }],
  });

const ACCOUNT_REFUSALS: Record<string, string> = {
  "Bank (US":
    "Invalid account filter 'Bank (US': missing ), unterminated subpattern. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.",
  ".*:.*:.*":
    "Account filter is too complex: more than 2 repeats in a row can match the same text, as in .*.*.*",
  "(a+)+":
    "Account filter is too complex: a repeated part can match the same text in more than one way, as in (a+)+ or (a|a)*",
  "(?s-i:a)":
    "Account filter uses (?-i:...), which the filter cannot match as Python does — a filter value always matches regardless of case",
};
const TOO_LONG = "Account filter exceeds 256 characters";

/** Failures of the same read that say nothing about the account filter. */
const OTHER_FAILURES: Record<string, Error> = {
  "a search text the ledger refuses": refusal(
    "Filter pattern exceeds 256 characters",
  ),
  "a search text it finds too complex": refusal(
    "Filter pattern is too complex: it can match the same text in more than 64 ways",
  ),
  "a date it cannot read": refusal("Failed to parse date: 0000"),
  "an older server without the field": refusal(
    'Variable "$query" got invalid value; Field "account" is not defined by type "JournalQueryInput".',
  ),
  "a server error": refusal("Internal server error", "INTERNAL_SERVER_ERROR"),
  "a lost connection": Object.assign(new Error("Network request failed"), {
    graphQLErrors: [],
    networkError: new TypeError("Network request failed"),
  }),
};

describe("isAccountFilterRefused", () => {
  it("knows the ledger's refusals of the account filter", () => {
    for (const message of [...Object.values(ACCOUNT_REFUSALS), TOO_LONG]) {
      expect([message, isAccountFilterRefused(refusal(message))]).toEqual([
        message,
        true,
      ]);
    }
  });

  it("takes no other failure for one", () => {
    for (const [name, error] of Object.entries(OTHER_FAILURES)) {
      expect([name, isAccountFilterRefused(error)]).toEqual([name, false]);
    }
    // The words alone are no refusal: the code says the input was at fault.
    expect(
      isAccountFilterRefused(refusal(TOO_LONG, "INTERNAL_SERVER_ERROR")),
    ).toBe(false);
    for (const nothing of [undefined, null, new Error(TOO_LONG), "text"]) {
      expect(isAccountFilterRefused(nothing)).toBe(false);
    }
  });
});

describe("Transactions whose first load fails under an account filter", () => {
  let scoped: ScopedTransactionFilters;
  let answer: (query: { account?: string }) => Error | undefined;
  let sent: Record<string, unknown>[] = [];
  let refetches = 0;

  const filtersVar = (...next: ScopedTransactionFilters[]) => {
    if (next.length > 0) scoped = next[0]!;
    return scoped;
  };
  const row = { entry_hash: "tx-1", date: "2026-12-14" };

  const screen = loadScreen({
    file: "screens/transactions-screen/transactions-screen.tsx",
    component: "TransactionList",
    modules: {
      "react-native": {
        ActivityIndicator: "ActivityIndicator",
        SectionList: "SectionList",
        StyleSheet: { create: (styles: unknown) => styles },
        Text: "Text",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        useRouter: () => ({}),
        useScrollToTop: () => undefined,
      },
      "@apollo/client": {
        NetworkStatus: { fetchMore: 3 },
        useApolloClient: () => ({}),
        useReactiveVar: (read: () => unknown) => read(),
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => LEDGER,
      },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "@/common/guest/guest-context": { useGuest: () => null },
      "@/common/hooks/use-today": { useToday: () => "2026-12-27" },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/generated-graphql/graphql": {
        useGetLedgerJournalQuery: ({
          variables: { query },
        }: {
          variables: { query: Record<string, unknown> };
        }) => {
          sent.push(query);
          const error = answer(query);
          return {
            error,
            data: error
              ? undefined
              : { getLedgerJournal: { data: [row], total: 1 } },
            loading: false,
            networkStatus: error ? 8 : 7,
            refetch: async () => {
              refetches += 1;
            },
            fetchMore: async () => undefined,
          };
        },
      },
      "@/common/loaded-depth": {
        useLoadedDepth: ({ rows }: { rows: unknown[] }) => ({
          rows,
          forget: () => undefined,
        }),
        usePageGate: () => ({ start: () => null }),
      },
      "@/common/hooks": {
        useThemeStyle: (fn: (theme: object) => unknown) => fn({}),
        useDebouncedValue: <T>(value: T) => value,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
      "./transactions-header": { TransactionsHeader: "TransactionsHeader" },
      "./filters/var": {
        transactionFiltersVar: filtersVar,
        transactionSearchResetVar: () => 0,
        transactionSearchVar: () => null,
      },
      "./utils/transaction-display-utils": {
        groupToSections: (entries: object[]) =>
          entries.length ? [{ displayDate: "2026-12-14", data: entries }] : [],
      },
    },
    real: [
      "@/common/apollo/stale-data",
      "@/common/format-util",
      "./filters/account-filter-refused",
      "./filters/scoped-search",
      "./filters/select-filter-query",
      "./utils/merge-journal-page",
    ],
  });

  const list = (): Node => {
    screen.render();
    return screen.find((node) => node.type === "SectionList");
  };
  const tile = () => list().props.ListEmptyComponent as Node | undefined;
  const header = () => list().props.ListHeaderComponent as Node;
  const lastQuery = () => sent[sent.length - 1]!;

  beforeEach(() => {
    sent = [];
    refetches = 0;
    scoped = {
      ledgerId: LEDGER,
      filters: {
        statuses: ["pending"],
        range: "custom",
        startDate: "2026-12-01",
        endDate: "2026-12-31",
        account: "Bank (US",
      },
    };
    answer = ({ account }) =>
      account && ACCOUNT_REFUSALS[account]
        ? refusal(ACCOUNT_REFUSALS[account]!)
        : undefined;
    header().props.onSearchChange("rent");
  });

  it("says that the account filter can't be used, and offers to clear it", () => {
    for (const account of Object.keys(ACCOUNT_REFUSALS)) {
      scoped = { ...scoped, filters: { ...scoped.filters, account } };
      const { message, retryLabel } = tile()!.props;
      expect([account, message, retryLabel]).toEqual([
        account,
        "transactionsAccountFilterRefused",
        "clearAccountFilter",
      ]);
    }
  });

  it("clears the account filter alone, and the list loads", () => {
    expect(header().props.activeFilterCount).toBe(3);
    const refused = { ...lastQuery() };
    tile()!.props.onRetry();
    const shown = list();
    expect(shown.props.sections.length).toBe(1);
    expect(shown.props.ListEmptyComponent).toBe(undefined);
    // The same request, without the account.
    const { account, ...rest } = refused;
    expect(account).toBe("Bank (US");
    expect(JSON.stringify(lastQuery())).toBe(JSON.stringify(rest));
    expect(rest.filter).toBe('"rent"');
    expect(rest.time).toBe("2026-12-01 - 2026-12-31");
    expect(header().props.activeFilterCount).toBe(2);
    expect(header().props.searchQuery).toBe("rent");
    expect(scoped.ledgerId).toBe(LEDGER);
    expect(refetches).toBe(0);
  });

  it("still says the load failed, with Try again, for any other failure", async () => {
    for (const [name, error] of Object.entries(OTHER_FAILURES)) {
      answer = () => error;
      const before = refetches;
      const { message, retryLabel, onRetry } = tile()!.props;
      await onRetry();
      expect([name, message, retryLabel, refetches - before]).toEqual([
        name,
        "transactionsLoadError",
        undefined,
        1,
      ]);
      // Trying again keeps the filter.
      expect(scoped.filters.account).toBe("Bank (US");
    }
  });
});
