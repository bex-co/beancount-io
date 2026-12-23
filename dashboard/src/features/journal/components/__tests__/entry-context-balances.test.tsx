import { cleanup, screen, within } from "@testing-library/react";
import { renderWithLedgerNavigation as render } from "@/test/render-ledger-navigation";
import userEvent from "@testing-library/user-event";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { en, de } from "@/i18n/locales";
import { EntryContextPanel } from "../entry-context-panel";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@apollo/client/react", () => ({
  useQuery: mocks.query,
  useMutation: () => [vi.fn(), {}],
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: false }),
}));
vi.mock("@/common/hooks/use-file-navigate", () => ({
  useFileNavigate: () => vi.fn(),
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => vi.fn(),
}));
vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
vi.mock("@/common/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({ value }: { value: string }) => (
    <textarea aria-label="entry-source" value={value} readOnly />
  ),
}));

// The public example ledger's "Investing 60% of cash in RGAGX" entry, as the
// ledger service answers it: each account a list of currencies or lots.
const RGAGX_LOTS = [
  "8.753 RGAGX {82.26 USD, 2015-04-27}",
  "12.908 RGAGX {83.67 USD, 2015-04-13}",
  "12.761 RGAGX {84.63 USD, 2015-03-30}",
];

function context(
  balancesBefore: Record<string, unknown>,
  balancesAfter: Record<string, unknown> | null,
) {
  return {
    __typename: "EntryContext",
    entry: { meta: { filename: "main.bean", lineno: 10 } },
    slice: '2015-01-23 * "Wine-Tarner Cable"\n',
    sha256sum: "sha",
    managed_source: null,
    balances_before: balancesBefore,
    balances_after: balancesAfter,
  };
}

let i18n = createInstance();

beforeEach(async () => {
  vi.clearAllMocks();
  i18n = createInstance();
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: en }, de: { translation: de } },
    interpolation: { escapeValue: false, prefix: "{", suffix: "}" },
  });
});
afterEach(cleanup);

async function openContext(
  balancesBefore: Record<string, unknown>,
  balancesAfter: Record<string, unknown> | null,
  language: "en" | "de" = "en",
) {
  await i18n.changeLanguage(language);
  mocks.query.mockReturnValue({
    data: { getLedgerEntryContext: context(balancesBefore, balancesAfter) },
    loading: false,
  });
  render(
    <I18nextProvider i18n={i18n}>
      <EntryContextPanel entryHash="hash" ledgerId="open_ledger/example" />
    </I18nextProvider>,
  );
  const catalog = language === "en" ? en : de;
  await userEvent.click(
    screen.getByRole("button", {
      name: catalog["journal.entryContext"],
      exact: true,
    }),
  );
}

/** The Balance cell's lines for `account` in the table named `table`. */
function balanceLines(table: string, account: string): (string | null)[] {
  const row = within(screen.getByRole("table", { name: table }))
    .getByRole("cell", { name: account, exact: true })
    .closest("tr")!;
  const balance = within(row).getAllByRole("cell")[1];
  return Array.from(balance.childNodes, (line) => line.textContent);
}

describe("Entry Context balance cells", () => {
  it("shows an account's first posting as a zero balance, not a blank cell", async () => {
    await openContext(
      {
        "Expenses:Home:Internet": [],
        "Assets:US:BofA:Checking": ["3573.52 USD"],
      },
      {
        "Expenses:Home:Internet": ["80.06 USD"],
        "Assets:US:BofA:Checking": ["3493.46 USD"],
      },
    );
    expect(
      balanceLines("Balances before entry", "Expenses:Home:Internet"),
    ).toEqual(["0"]);
    expect(
      balanceLines("Balances before entry", "Assets:US:BofA:Checking"),
    ).toEqual(["3,573.52 USD"]);
    expect(
      balanceLines("Balances after entry", "Expenses:Home:Internet"),
    ).toEqual(["80.06 USD"]);
  });

  it("gives each currency and each lot its own line instead of joining them with commas", async () => {
    await openContext(
      {
        "Assets:US:Vanguard:RGAGX": RGAGX_LOTS.slice(1),
        "Assets:Wallet": ["100.00 USD", "50.00 EUR"],
      },
      {
        "Assets:US:Vanguard:RGAGX": RGAGX_LOTS,
        "Assets:Wallet": ["100.00 USD", "50.00 EUR"],
      },
    );
    expect(
      balanceLines("Balances after entry", "Assets:US:Vanguard:RGAGX"),
    ).toEqual(RGAGX_LOTS);
    expect(
      balanceLines("Balances before entry", "Assets:US:Vanguard:RGAGX"),
    ).toEqual(RGAGX_LOTS.slice(1));
    expect(balanceLines("Balances before entry", "Assets:Wallet")).toEqual([
      "50.00 EUR",
      "100.00 USD",
    ]);
    const lot = screen.getAllByText("8.753 RGAGX", { exact: false })[0];
    expect(lot.closest("bdi[dir=ltr]")).not.toBeNull();
  });

  it("formats a lot's units and cost, keeping its date and label as written", async () => {
    await openContext(
      { "Assets:Broker": ['2 HOOL {1250.00 USD, 2016-01-01, "ref}1"}'] },
      { "Assets:Broker": ['3 HOOL {1250.00 USD, 2016-01-01, "ref}1"}'] },
    );
    expect(balanceLines("Balances before entry", "Assets:Broker")).toEqual([
      '2 HOOL {1,250.00 USD, 2016-01-01, "ref}1"}',
    ]);
  });

  it("keeps the {number, currency} form and shows what it cannot read as it came", async () => {
    await openContext(
      {
        "Income:Consulting": { number: "-6000", currency: "USD" },
        "Assets:Odd": ["not an amount"],
      },
      null,
    );
    expect(balanceLines("Balances before entry", "Income:Consulting")).toEqual([
      "-6,000 USD",
    ]);
    expect(balanceLines("Balances before entry", "Assets:Odd")).toEqual([
      "not an amount",
    ]);
  });

  it("writes amounts in the reader's separators in German", async () => {
    await openContext(
      {
        "Expenses:Home:Internet": [],
        "Assets:US:BofA:Checking": ["3573.52 USD"],
        "Assets:US:Vanguard:RGAGX": RGAGX_LOTS.slice(0, 1),
      },
      null,
      "de",
    );
    const table = "Salden vor der Buchung";
    expect(balanceLines(table, "Assets:US:BofA:Checking")).toEqual([
      "3.573,52 USD",
    ]);
    expect(balanceLines(table, "Assets:US:Vanguard:RGAGX")).toEqual([
      "8,753 RGAGX {82,26 USD, 2015-04-27}",
    ]);
    expect(balanceLines(table, "Expenses:Home:Internet")).toEqual(["0"]);
  });
});

describe("Entry Context for a Balance entry", () => {
  it("shows the balances before the assertion and no empty after table", async () => {
    await openContext({ "Assets:US:BofA:Checking": ["2298.50 USD"] }, null);
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(
      balanceLines("Balances before entry", "Assets:US:BofA:Checking"),
    ).toEqual(["2,298.50 USD"]);
    expect(
      screen.queryByText(en["journal.balancesAfterEntry"]),
    ).not.toBeInTheDocument();
  });
});
