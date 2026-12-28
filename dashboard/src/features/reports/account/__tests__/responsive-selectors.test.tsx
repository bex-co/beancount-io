import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import {
  GetLedgerAccountDirectivesDocument,
  GetLedgerAccountJournalDocument,
  GetLedgerAccountReportDocument,
  QueryShellDocument,
} from "@/graphql/definitions";
import AccountPage from "../index";

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({
    ledgerOwner: "open_ledger",
    ledgerName: "crypto-example",
    accountName: "Assets:Crypto:Coinbase:BTC",
  }),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  useRouter: () => ({}),
  useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerName: "crypto-example",
    ledgerData: {},
  }),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

vi.mock("@/features/reports/balance-sheet/line-chart", () => ({
  LineChart: () => <div data-testid="line-chart" />,
}));

vi.mock("@/features/reports/income-statement/date-balance-chart", () => ({
  DateBalanceChart: () => <div data-testid="date-balance-chart" />,
}));

vi.mock("@/common/components/interval-select", () => ({
  IntervalSelect: () => <div data-testid="interval-select">Monthly</div>,
}));

vi.mock("@/common/components/conversion-select", () => ({
  ConversionSelect: () => <div data-testid="conversion-select">At Cost</div>,
}));

vi.mock("@/common/components/responsive-tab-trigger-list", () => ({
  ResponsiveTabTriggerList: () => <div data-testid="view-select">View</div>,
}));

describe("AccountPage narrow report selectors", () => {
  beforeEach(() => {
    vi.mocked(useQuery).mockImplementation((document) => {
      if (document === GetLedgerAccountDirectivesDocument) {
        return { data: { getLedgerAccountDirectives: [] } } as never;
      }
      if (document === GetLedgerAccountJournalDocument) {
        return {
          data: {
            getLedgerAccountJournal: { data: [], total: 0 },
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
        data: {
          getLedgerAccountReport: {
            accountBalanceData: [
              { date: "2025-12-31", balance: { BTC: "0.18" } },
            ],
            intervalTotalsData: [{ date: "2025-12-31", balance: { BTC: "0" } }],
            linechartData: [{ date: "2025-12-31", balance: { BTC: "0.18" } }],
          },
        },
        previousData: undefined,
        loading: false,
        error: undefined,
      } as never;
    });
  });

  it("lets the interval and conversion controls wrap under the view picker", () => {
    render(<AccountPage />);

    const toolbar = screen.getByTestId("view-select").parentElement;
    const selectors = screen.getByTestId("interval-select").parentElement;
    expect(toolbar).toHaveClass("flex-wrap");
    expect(toolbar).toContainElement(selectors);
    expect(selectors).toHaveClass("max-w-full", "flex-wrap");
    expect(selectors).toContainElement(screen.getByTestId("conversion-select"));
  });
});
