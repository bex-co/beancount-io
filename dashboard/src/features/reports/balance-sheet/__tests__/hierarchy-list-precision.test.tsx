/**
 * Statement cells through the real formatter: a commodity keeps the digits
 * its source decimal carried, so the Trial Balance and Balance Sheet row for
 * 4.00995 ETH matches its account journal instead of reading 4.01 (w4/m45).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HierarchyList, type HierarchyListNode } from "../hierarchy-list";
import { RecordedPlacesProvider } from "../../components/recorded-places";

const ledger = vi.hoisted(() => ({ renderCommas: true }));

// The page's recorded places read answers `recorded.rows` (w5/1579).
const recorded = vi.hoisted(() => ({ rows: [] as unknown[][] }));
vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    data: {
      getLedgerAccounts: [],
      queryShell: { table: { rows: recorded.rows } },
    },
  }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerOwner: "qa",
    ledgerName: "crypto",
    ledgerData: { options: { renderCommas: ledger.renderCommas } },
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  Link: ({
    children,
    to,
    params: _params,
    ...props
  }: React.ComponentProps<"a"> & { to: string; params?: unknown }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

const node = (
  account: string,
  balanceChildren: Record<string, unknown>,
  inverted?: boolean,
): HierarchyListNode => ({
  __typename: "SerializableTreeNode",
  account,
  balance: balanceChildren,
  balanceChildren,
  cost: null,
  costChildren: null,
  children: [],
  hasTxns: true,
  inverted,
});

/** [primary, other] cell text of the root row for `account` (a row header). */
function amounts(account: string) {
  const row = screen.getByRole("rowheader", { name: account }).closest("tr")!;
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent?.replace(/\s+/g, " ").trim());
}

afterEach(() => {
  ledger.renderCommas = true;
  cleanup();
});

describe("HierarchyList quantity precision", () => {
  const crypto = [
    node("Assets:Crypto:Wallet:MetaMask:ETH", { ETH: "4.00995" }),
    node("Assets:Crypto:Whale:ETH", { ETH: "1234.56789" }),
    node("Assets:Crypto:Coinbase:BTC", { BTC: "0.16" }),
    node("Assets:Bank:Checking", { USD: "68033" }),
    node("Assets:Crypto:Dust", { ETH: "0.00000", USD: "0.00" }),
  ];

  it.each([
    [true, "1,234.56789 ETH", "68,033.00"],
    [false, "1234.56789 ETH", "68033.00"],
  ])(
    "keeps source digits with render_commas %s",
    (renderCommas, whale, checking) => {
      ledger.renderCommas = renderCommas;
      render(<HierarchyList data={crypto} primaryCurrency="USD" />);

      expect(amounts("Assets:Crypto:Wallet:MetaMask:ETH")).toEqual([
        "-",
        "4.00995 ETH",
      ]);
      expect(amounts("Assets:Crypto:Whale:ETH")).toEqual(["-", whale]);
      expect(amounts("Assets:Crypto:Coinbase:BTC")).toEqual(["-", "0.16 BTC"]);
      expect(amounts("Assets:Bank:Checking")).toEqual([checking, "-"]);
      // Exact zeros at any precision still read as dashes.
      expect(amounts("Assets:Crypto:Dust")).toEqual(["-", "-"]);
    },
  );

  it("keeps primary and non-primary precision through inversion", () => {
    render(
      <HierarchyList
        data={[
          node("Assets:Cold:BTC", { BTC: "0.00012345" }),
          node("Equity:Opening:BTC", { BTC: "-0.00012345" }, true),
          node("Liabilities:Loan:ETH", { ETH: "-4.00995" }, true),
        ]}
        primaryCurrency="BTC"
      />,
    );
    expect(amounts("Assets:Cold:BTC")).toEqual(["0.00012345", "-"]);
    // Inverted rows show the presentation sign at the same precision.
    expect(amounts("Equity:Opening:BTC")).toEqual(["0.00012345", "-"]);
    expect(amounts("Liabilities:Loan:ETH")).toEqual(["-", "4.00995 ETH"]);
  });

  it("keeps recorded trailing zeros in primary and other columns", () => {
    render(
      <HierarchyList
        primaryCurrency="MUSD"
        data={[
          node("Assets:ShortTermInvestments", {
            MUSD: "48.740",
            IRAUSD: "15600.00",
          }),
          node("Equity:Current", { MUSD: "-326.580" }, true),
        ]}
      />,
    );
    expect(amounts("Assets:ShortTermInvestments")).toEqual([
      "48.740",
      "15,600.00 IRAUSD",
    ]);
    expect(amounts("Equity:Current")).toEqual(["326.580", "-"]);
  });

  it.each([
    ["USD", ["-", "3.02233333 BTC"], ["-", "-2.52166667 BTC"]],
    ["BTC", ["3.02233333", "-"], ["-2.52166667", "-"]],
  ] as const)(
    "bounds converted BTC in a statement with primary currency %s",
    (primaryCurrency, assets, equity) => {
      render(
        <HierarchyList
          primaryCurrency={primaryCurrency}
          conversion="BTC"
          data={[
            node("Assets", { BTC: "3.022333333333333333333333333" }),
            node("Equity", { BTC: "-2.521666666666666666666666667" }),
          ]}
        />,
      );
      expect(amounts("Assets")).toEqual(assets);
      expect(amounts("Equity")).toEqual(equity);
    },
  );

  it("prints the exact digits of amounts beyond double precision", () => {
    ledger.renderCommas = true;
    render(
      <HierarchyList
        data={[
          node(
            "Equity",
            { USD: "-9007199254740993.55", ETH: "-123456789.000000001" },
            true,
          ),
        ]}
      />,
    );
    expect(amounts("Equity")).toEqual([
      "9,007,199,254,740,993.55",
      "123,456,789.000000001 ETH",
    ]);
  });

  it("keeps precision in the revealed extra units and summary rows", async () => {
    const user = userEvent.setup();
    render(
      <HierarchyList
        data={[
          node("Assets:Crypto:Basket", {
            BTC: "0.0004",
            DOT: "1.5",
            ETH: "4.00995",
            SOL: "12.345678",
          }),
        ]}
        primaryCurrency="USD"
        summaryRows={[
          { label: "Total", balance: { ETH: "4.00995", USD: "68033" } },
        ]}
      />,
    );
    const basket = screen
      .getByRole("rowheader", { name: "Assets:Crypto:Basket" })
      .closest("tr")!;
    await user.click(within(basket).getByRole("button", { name: /Basket/ }));
    expect(within(basket).getByText("12.345678")).toBeInTheDocument();
    expect(within(basket).getByText("0.0004")).toBeInTheDocument();

    const total = screen.getByText("Total").closest("tr")!;
    expect(within(total).getByText("68,033.00")).toBeInTheDocument();
    expect(within(total).getByText("4.00995")).toBeInTheDocument();
  });

  it.each([
    [
      "an 18-decimal token",
      18,
      ["1.234567890123456788", "-"],
      ["0.028639369586725218", "-"],
    ],
    // Recorded at 8 places, as w5/1507's BTC: the quotient bound holds.
    ["BTC", new Map([["QAETHX", 8]]), ["1.23456789", "-"], ["0.02863937", "-"]],
  ] as const)(
    "shows a conversion to %s at no fewer places than the ledger records it with (w5/1579)",
    (_, places, held, converted) => {
      recorded.rows = [["QAETHX", places]];
      render(
        <RecordedPlacesProvider ledgerId="qa/crypto" conversion="QAETHX">
          <HierarchyList
            primaryCurrency="QAETHX"
            conversion="QAETHX"
            data={[
              // Recorded in QAETHX: nothing to convert.
              node("Assets:Eth", { QAETHX: "1.234567890123456788" }),
              // 99.00 USD at 3456.78 USD per QAETHX.
              node("Assets:Usd", {
                QAETHX: "0.02863936958672521827597475112",
              }),
            ]}
          />
        </RecordedPlacesProvider>,
      );
      expect(amounts("Assets:Eth")).toEqual(held);
      expect(amounts("Assets:Usd")).toEqual(converted);
    },
  );
});
