import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import {
  GetLedgerAccountDirectivesDocument,
  GetLedgerAccountJournalDocument,
  GetLedgerAccountReportDocument,
  QueryShellDocument,
} from "@/graphql/definitions";
import AccountPage from "../index";

const filters = vi.hoisted(() => ({
  searchParams: { account: "", filter: "", time: "" },
  setSearchParams: vi.fn(),
}));
const accountName = "Liabilities:Current:SafeguardingCustomerCryptoLiabilities";
const closedAccount = "Assets:OldCard";
const openAccount = "Assets:Bank";
const closedAt = "2025-04-01";
const directives = [
  { account: closedAccount, closedAt },
  { account: openAccount, closedAt: null },
];
let routeAccount: string;
let reportAvailable: boolean;
let directivesResult: {
  data?: { getLedgerAccountDirectives: typeof directives };
  loading?: boolean;
  error?: Error;
};
const search = vi.hoisted(() => ({ value: {} as Record<string, string> }));
let entries: Array<{ date: string; balance: Record<string, string> }>;

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  useParams: () => ({
    ledgerOwner: "demo",
    ledgerName: "empty",
    accountName: routeAccount,
  }),
  useSearch: () => search.value,
  useNavigate: () => vi.fn(),
  useRouter: () => ({}),
  useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => filters,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerName: "Empty ledger",
    ledgerData: {},
  }),
}));

vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => <div data-testid="related-links" />,
}));

vi.mock("@/features/reports/balance-sheet/line-chart", () => ({
  LineChart: () => <div data-testid="line-chart" />,
}));

vi.mock("@/features/reports/income-statement/date-balance-chart", () => ({
  DateBalanceChart: () => <div data-testid="date-balance-chart" />,
}));

describe("AccountPage empty chart state", () => {
  beforeEach(() => {
    filters.searchParams = { account: "", filter: "", time: "" };
    filters.setSearchParams.mockClear();
    search.value = {};
    routeAccount = accountName;
    reportAvailable = true;
    directivesResult = { data: { getLedgerAccountDirectives: directives } };
    entries = [{ date: "2024-06-01", balance: { USD: "-2850" } }];
    vi.mocked(useQuery).mockImplementation((document) => {
      if (document === GetLedgerAccountDirectivesDocument) {
        return directivesResult as never;
      }
      if (document === GetLedgerAccountJournalDocument) {
        return {
          data: {
            getLedgerAccountJournal: {
              data: [
                {
                  __typename: "Transaction",
                  date: "2024-06-01",
                  narration: "Borrow",
                },
              ],
              total: 1,
            },
          },
          previousData: undefined,
          loading: false,
          error: undefined,
        } as never;
      }

      // The recorded places a named conversion reads (w5/1579).

      if (document === QueryShellDocument) return { data: undefined } as never;

      expect(document).toBe(GetLedgerAccountReportDocument);
      return {
        data: reportAvailable
          ? {
              getLedgerAccountReport: {
                accountBalanceData: [
                  { date: "2026-07-31", balance: { USD: "0" } },
                ],
                intervalTotalsData: [],
                linechartData: entries,
              },
            }
          : undefined,
        previousData: undefined,
        loading: false,
        error: undefined,
      } as never;
    });
  });

  it.each([true, false])(
    "shows the exact close date beside the account heading when report data is present = %s",
    (hasReport) => {
      routeAccount = closedAccount;
      reportAvailable = hasReport;
      render(<AccountPage />);

      const heading = screen.getByRole("heading", {
        level: 1,
        name: closedAccount,
      });
      const section = within(heading.parentElement!);
      expect(section.getByText("Closed", { exact: true })).toBeVisible();
      expect(section.getByText(closedAt)).toHaveAttribute("datetime", closedAt);
    },
  );

  it.each([openAccount, "Assets"])("omits the mark for %s", (account) => {
    routeAccount = account;
    render(<AccountPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: account }),
    ).toBeVisible();
    expect(
      screen.queryByText("Closed", { exact: true }),
    ).not.toBeInTheDocument();
  });

  it("shows a scheduled close at the heading with a past Time filter", () => {
    vi.setSystemTime(new Date("2026-12-08T12:00:00"));
    try {
      routeAccount = "Assets:LateClose";
      const closeDate = "2027-06-30";
      filters.searchParams.time = "2025-03";
      directivesResult = {
        data: {
          getLedgerAccountDirectives: [
            { account: routeAccount, closedAt: closeDate },
          ],
        },
      };
      render(<AccountPage />);

      const heading = screen.getByRole("heading", {
        level: 1,
        name: routeAccount,
      });
      const section = within(heading.parentElement!);
      expect(section.getByText("Closes", { exact: true })).toBeVisible();
      expect(section.getByText(closeDate)).toHaveAttribute(
        "datetime",
        closeDate,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["pending", { loading: true }],
    ["failed", { error: new Error("Network error") }],
  ])("keeps the report usable while the directives read is %s", (_, result) => {
    routeAccount = closedAccount;
    directivesResult = result;
    render(<AccountPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: closedAccount }),
    ).toBeVisible();
    expect(screen.getByRole("tab", { name: "Account Balance" })).toBeVisible();
    expect(screen.getByText("Account Journal")).toBeVisible();
    expect(
      screen.queryByText("Closed", { exact: true }),
    ).not.toBeInTheDocument();
  });

  it("keeps interval controls and journal when chart aggregates are zero", () => {
    render(<AccountPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: accountName, exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This account’s entries offset each other within the periods shown.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("tab", { name: "Account Balance" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Account Journal")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "No Journal Entries" }),
    ).toBeVisible();
    expect(
      screen.getByText("No journal entries found for this account."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();
    expect(screen.getByTestId("related-links")).toBeInTheDocument();
  });

  it.each(["accountBalance", "changesOverTime"])(
    "explains movement that nets to zero on %s",
    (view) => {
      search.value = { view };
      render(<AccountPage />);

      expect(
        screen.getByText("Choose a shorter interval to see the activity."),
      ).toBeVisible();
      expect(
        screen.queryByText("No account data found for this account."),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "No Data Available" }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps the empty message when there are no entries in scope", () => {
    entries = [];
    render(<AccountPage />);
    expect(
      screen.getByText("No account data found for this account."),
    ).toBeVisible();
  });

  it("leaves out the shorter-interval guidance in the daily view", () => {
    search.value = { interval: "daily" };
    render(<AccountPage />);
    expect(
      screen.getByText(
        "This account’s entries offset each other within the periods shown.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("Choose a shorter interval to see the activity."),
    ).not.toBeInTheDocument();
  });

  it("suggests a conversion when entry-dated values are already zero", () => {
    entries = [{ date: "2026-09-03", balance: {} }];
    render(<AccountPage />);
    expect(
      screen.getByText(
        "This account has entries valued at zero in the selected conversion.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Try Units in the conversion control."),
    ).toBeVisible();
    expect(
      screen.queryByText("Choose a shorter interval to see the activity."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("No account data found for this account."),
    ).not.toBeInTheDocument();
  });

  it("offers a line break after each colon in the heading and journal description", () => {
    render(<AccountPage />);

    const heading = screen.getByRole("heading", {
      level: 1,
      name: accountName,
      exact: true,
    });
    const description = screen.getByText(
      (_, element) =>
        element?.getAttribute("data-slot") === "card-description" &&
        element.textContent.endsWith(accountName),
    );

    expect(heading.textContent).toBe(accountName);
    for (const element of [heading, description]) {
      const breaks = Array.from(element.querySelectorAll("wbr"));
      expect(breaks).toHaveLength(2);
      for (const position of breaks) {
        expect(position.previousSibling?.textContent).toMatch(/:$/);
      }
    }
  });

  it.each(["time", "account", "filter"] as const)(
    "describes charts and journal scoped by %s and offers a way back",
    (field) => {
      entries = [];
      filters.searchParams[field] = "some-filter";
      render(<AccountPage />);

      expect(
        screen.getByText("No account data found for the current filters."),
      ).toBeVisible();
      expect(
        screen.getByText("No journal entries found for the current filters."),
      ).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
      expect(filters.setSearchParams).toHaveBeenCalledExactlyOnceWith({
        time: "",
        account: "",
        filter: "",
      });
    },
  );
});
