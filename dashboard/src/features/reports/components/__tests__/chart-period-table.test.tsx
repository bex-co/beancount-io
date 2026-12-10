import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChartPeriodTable } from "../chart-period-table";
import { PeriodDataDisclosures } from "../period-data-disclosures";
import { RecordedPlacesProvider } from "../recorded-places";
import type { ChartInterval } from "@/common/types/chart";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";

/**
 * The account charts draw their periods on a canvas, and at 390px the
 * journal's Units, Change and Balance columns are hidden, so this table is the
 * only text a keyboard reader has. It must repeat what the chart plots without
 * summing commodities or inventing values.
 */

// The page's recorded places read, as the ledger answers it (w5/1579).
const recorded = vi.hoisted(() => ({ rows: [] as unknown[][] }));
vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    data: { queryShell: { table: { rows: recorded.rows } } },
  }),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    i18n: { language: "en" },
    t: (key: string, values?: { period: string; date: string }) =>
      key === "page.accountReport.periodThrough" && values
        ? `${values.period}, through ${values.date}`
        : ({
            "page.accountReport.period": "Period",
            "page.accountReport.periodAmount": "Amount",
            "page.accountReport.periodData": "Period data",
          }[key] ?? key),
  }),
}));

function renderTable(
  data: Array<{ date: string; balance: Record<string, unknown> }>,
  interval: ChartInterval = "daily",
  fiscalYearEnd?: FiscalYearEnd,
) {
  return render(
    <>
      <h2 id="card-title">Account Balance</h2>
      <ChartPeriodTable
        data={data}
        interval={interval}
        fiscalYearEnd={fiscalYearEnd}
        labelledBy="card-title"
      />
    </>,
  );
}

/**
 * jsdom does not implement `<summary>` activation, so opening the disclosure
 * cannot be driven here; it is verified in a real browser. These cases assert
 * the content the disclosure holds, which is what the values themselves depend
 * on.
 */
function rows() {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => Array.from(row.children, (cell) => cell.textContent?.trim()));
}

describe("ChartPeriodTable", () => {
  it.each([
    [
      "yearly",
      ["2015-12-31", "2016-12-31", "2017-12-31"],
      ["2015", "2016", "2017"],
    ],
    [
      "quarterly",
      ["2016-03-31", "2016-05-15"],
      ["2016-Q1", "2016-Q2, through 2016-05-15"],
    ],
    [
      "weekly",
      ["2016-02-07", "2016-02-28", "2016-02-29"],
      ["2016-W05", "2016-W08", "2016-W09, through 2016-02-29"],
    ],
    [
      "weekly",
      ["2020-12-31", "2021-01-03"],
      ["2020-W53, through 2020-12-31", "2020-W53"],
    ],
    [
      "monthly",
      ["2016-01-31", "2016-02-15"],
      ["2016-01", "2016-02, through 2016-02-15"],
    ],
    ["fiscal_year", ["2026-03-31"], ["FY2026"]],
    [
      "fiscal_quarter",
      ["2025-06-30", "2025-09-15"],
      ["FY2026-Q1", "FY2026-Q2, through 2025-09-15"],
    ],
  ] as const)(
    "names %s buckets by their chart period and dates shortened ends (%j)",
    (interval, dates, expected) => {
      render(
        <>
          <h2 id="card-title">Net Profit</h2>
          <ChartPeriodTable
            data={dates.map((date) => ({ date }))}
            series={[{ unit: "USD", values: dates.map(() => 10) }]}
            interval={interval}
            fiscalYearEnd={{ month: 3, day: 31 }}
            labelledBy="card-title"
          />
        </>,
      );

      expect(
        screen.getAllByRole("rowheader").map((heading) => heading.textContent),
      ).toEqual(expected);
    },
  );
  it.each([
    ["BTC", "3.02233333 BTC"],
    ["units", "3.022333333333333333333333333 BTC"],
    ["at_cost", "3.022333333333333333333333333 BTC"],
  ] as const)(
    "formats %s period data at the report's precision",
    (conversion, expected) => {
      render(
        <>
          <h2 id="card-title">Net Worth</h2>
          <PeriodDataDisclosures
            value={{ conversion, isOpen: () => false, setOpen: vi.fn() }}
          >
            <ChartPeriodTable
              interval="daily"
              data={[{ date: "2026-02-28" }]}
              series={[
                { unit: "BTC", values: ["3.022333333333333333333333333"] },
              ]}
              labelledBy="card-title"
            />
          </PeriodDataDisclosures>
        </>,
      );
      expect(rows().map((row) => row.at(-1))).toEqual([expected]);
    },
  );

  it.each([
    ["at_cost", "45,639.49 USD"],
    ["units", "45,639.49403 USD"],
  ] as const)(
    "uses %s precision for a currency and keeps non-ISO commodity digits",
    (conversion, currencyAmount) => {
      render(
        <>
          <h2 id="card-title">Account Balance</h2>
          <PeriodDataDisclosures
            value={{ conversion, isOpen: () => false, setOpen: vi.fn() }}
          >
            <ChartPeriodTable
              interval="daily"
              data={[
                {
                  date: "2026-02-28",
                  balance: { USD: "45639.49403", BTC: "4.00995" },
                },
              ]}
              labelledBy="card-title"
            />
          </PeriodDataDisclosures>
        </>,
      );
      expect(rows()).toEqual([["2026-02-28", currencyAmount + "4.00995 BTC"]]);
    },
  );

  it("offers a named disclosure holding the plotted periods", () => {
    renderTable([{ date: "2026-02-28", balance: { USD: "14598" } }]);

    // Closed by default in a browser; here we check what it holds.
    const disclosure = screen.getByText("Period data").closest("details");
    expect(disclosure).not.toBeNull();
    expect(disclosure).not.toHaveAttribute("open");

    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((h) => h.textContent?.trim()),
    ).toEqual(["Period", "Amount"]);
    expect(rows()).toEqual([["2026-02-28", "14,598 USD"]]);
  });

  it("reads a negative period change as it is plotted", () => {
    renderTable([{ date: "2026-02-28", balance: { USD: "-4092" } }]);
    expect(rows()).toEqual([["2026-02-28", "-4,092 USD"]]);
  });

  it("lists every unit of a multi-commodity period without summing them", () => {
    renderTable([
      { date: "2026-02-28", balance: { USD: "14598", ACME: "150" } },
    ]);

    const amounts = within(screen.getByRole("table")).getAllByRole("row")[1];
    const cell = within(amounts).getByRole("cell");
    // Each unit on its own line, and no combined total anywhere.
    expect(cell.textContent).toContain("14,598 USD");
    expect(cell.textContent).toContain("150 ACME");
    expect(cell.textContent).not.toContain("14748");
  });

  it("tells a period with no balances apart from an explicit zero", () => {
    renderTable([
      { date: "2026-01-31", balance: {} },
      { date: "2026-02-28", balance: { USD: "0" } },
      { date: "2026-03-31", balance: { USD: null } },
    ]);

    expect(rows()).toEqual([
      ["2026-01-31", "—"],
      ["2026-02-28", "0 USD"],
      // A null unit is not a zero either.
      ["2026-03-31", "—"],
    ]);
  });

  it("renders nothing at all when the series is empty", () => {
    renderTable([]);
    expect(screen.queryByText("Period data")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("names the table by the card it belongs to", () => {
    renderTable([{ date: "2026-02-28", balance: { USD: "14598" } }]);

    // Two of these tables share a page, so each is named by its own card.
    expect(
      screen.getByRole("table", { name: /Account Balance Period data/ }),
    ).toBeInTheDocument();
  });

  it("keeps each amount's sign, number and unit in order in an RTL page (w4/1005)", () => {
    render(
      <div dir="rtl" lang="fa">
        <h2 id="card-title">Account Balance</h2>
        <ChartPeriodTable
          interval="daily"
          data={[
            { date: "2016-01-31", balance: { USD: "-918.72", ACME: "150" } },
            { date: "2016-02-29", balance: { USD: "0" } },
            { date: "2016-03-31", balance: {} },
          ]}
          labelledBy="card-title"
        />
      </div>,
    );

    // Each unit's run is its own left-to-right island, holding exactly the
    // source text; the date and the "no balance" dash stay in the page's flow.
    const runs = within(screen.getByRole("table"))
      .getAllByRole("row")
      .slice(1)
      .map((row) =>
        Array.from(row.querySelectorAll("bdi"), (run) => [
          run.getAttribute("dir"),
          run.textContent,
        ]),
      );
    expect(runs).toEqual([
      [
        ["ltr", "-918.72 USD"],
        ["ltr", "150 ACME"],
      ],
      [["ltr", "0 USD"]],
      [],
    ]);
    expect(rows()).toEqual([
      ["2016-01-31", "-918.72 USD150 ACME"],
      ["2016-02-29", "0 USD"],
      ["2016-03-31", "—"],
    ]);
  });

  it("follows the series it is given when the interval changes", () => {
    const monthly = [
      { date: "2016-01-31", balance: { USD: "100" } },
      { date: "2016-02-29", balance: { USD: "200" } },
    ];
    const { rerender } = renderTable(monthly);
    expect(rows()).toHaveLength(2);

    rerender(
      <>
        <h2 id="card-title">Account Balance</h2>
        <ChartPeriodTable
          interval="yearly"
          data={[{ date: "2016-12-31", balance: { USD: "6377.23" } }]}
          labelledBy="card-title"
        />
      </>,
    );
    expect(rows()).toEqual([["2016", "6,377.23 USD"]]);
  });

  it.each([
    [18, "1.234567890123456788 QAETHX"],
    [8, "1.23456789 QAETHX"],
  ] as const)(
    "keeps a named unit's recorded digits when the ledger records it at %s places (w5/1579)",
    (places, expected) => {
      recorded.rows = [["QAETHX", places]];
      render(
        <RecordedPlacesProvider ledgerId="qa/crypto" conversion="QAETHX">
          <h2 id="card-title">Net Worth</h2>
          <PeriodDataDisclosures
            value={{
              conversion: "QAETHX",
              isOpen: () => false,
              setOpen: vi.fn(),
            }}
          >
            <ChartPeriodTable
              data={[{ date: "2026-11-30" }]}
              series={[{ unit: "QAETHX", values: ["1.234567890123456788"] }]}
              labelledBy="card-title"
            />
          </PeriodDataDisclosures>
        </RecordedPlacesProvider>,
      );
      expect(rows().map((row) => row.at(-1))).toEqual([expected]);
    },
  );
});
