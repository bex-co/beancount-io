import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useQuery } from "@apollo/client/react";
import {
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import en from "@/i18n/locales/en";
import LedgerOverviewPage from "../index";

/**
 * w31-routine/394. The Overview reads Monthly, so the ledger refuses it once its span
 * passes 3,660 months: a Time filter such as `1000 - 2026`, or an entry dated
 * centuries early. It said "Please try again later" above the generic
 * invalid-input text; neither names the cause, and trying again is refused
 * again.
 */

const permission = vi.hoisted(() => ({ canWrite: true }));

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  useParams: () => ({ ledgerOwner: "open_ledger", ledgerName: "example" }),
  useLoaderData: () => ({}),
}));

vi.mock("@/common/hooks/use-ledger-readme", () => ({
  useLedgerReadme: () => ({ content: null, loading: false }),
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "1000 - 2026" },
  }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerName: "Example",
    ledgerData: {
      isStarred: false,
      options: { nameIncome: "Income", nameExpenses: "Expenses" },
      bcioOptions: { transactionFile: null, defaultFile: "main.bean" },
    },
  }),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({
    isAdmin: permission.canWrite,
    canWrite: permission.canWrite,
  }),
}));

vi.mock("@/common/lib/fava-options", () => ({
  getInvertIncomeLiabilitiesEquity: () => false,
}));

vi.mock("../hooks/use-dashboard-layout", () => ({
  useDashboardLayout: () => ({
    layout: { order: ["financial-position", "money-movement"], hidden: [] },
    setVisible: vi.fn(),
    move: vi.fn(),
    reset: vi.fn(),
  }),
}));

vi.mock("../hooks/use-account-meta", () => ({
  useAccountMeta: () => ({ accountMeta: undefined, pending: false }),
}));

vi.mock("../components/dashboard-customizer", () => ({
  DashboardCustomizer: () => null,
  CustomizeButton: () => null,
}));
vi.mock("@/features/ai-agent/components/quick-ask-input", () => ({
  QuickAskInput: () => null,
}));
vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: () => null,
}));
vi.mock("@/common/components/readme-card", () => ({ ReadmeCard: () => null }));
vi.mock("../components/month-hero-chart", () => ({
  MonthHeroChart: () => null,
}));
vi.mock("../components/star-button", () => ({ StarButton: () => null }));

/** The ledger's own words, as backend-v2 relays them (w31-routine/392). */
const refusal = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message:
          'Too many intervals: "month" splits 1000-01-01 through 2026-12-31 into 12,324 intervals, and a report holds at most 3,660 (ten years of days). Pass a coarser interval or a shorter time.',
        extensions: { code: "BAD_USER_INPUT" },
      },
    ],
  });

beforeEach(() => {
  // Both Monthly reads that gate the page meet the same refusal.
  const error = refusal();
  vi.mocked(useQuery).mockImplementation(((document: unknown) =>
    document === GetLedgerOverviewDocument ||
    document === GetLedgerOverviewValuationDocument
      ? { data: undefined, loading: false, error }
      : { data: undefined, loading: false, error: undefined }) as never);
});

describe.each([
  ["a writer", true],
  ["a public reader", false],
])("the Overview refused for too many intervals, for %s", (_who, canWrite) => {
  it("names the cause and the way out, with no retry", () => {
    permission.canWrite = canWrite;
    render(<LedgerOverviewPage />);

    expect(
      screen.getAllByText(en["common.errors.tooManyIntervals"])[0],
    ).toBeVisible();
    expect(
      screen.queryByText(en["common.errors.badUserInput"]),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Too many intervals/)).not.toBeInTheDocument();
    // Neither a button nor words that send the reader to the same refusal.
    expect(
      screen.queryByRole("button", { name: en["common.tryAgain"] }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/try again/i)).not.toBeInTheDocument();
  });
});
