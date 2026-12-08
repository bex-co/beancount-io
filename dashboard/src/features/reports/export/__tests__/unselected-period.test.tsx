import { cleanup, render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartInterval } from "@/common/types/chart";
import type { SerializableTreeNode } from "@/graphql/definitions";
import { en } from "@/i18n/locales";
import type { CashFlowStatement } from "../../cash-flow/lib/model";
import { buildStatementFilename, statementToCSV } from "../csv";
import { statementToMarkdown } from "../markdown";
import {
  buildBalanceSheetDocument,
  buildCashFlowDocument,
  buildProfitAndLossDocument,
  type StatementExportDocument,
} from "../model";
import { PrintableStatement } from "../printable-statement";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

/**
 * An Income Statement or Cash Flow exported with no period selected (w5/1290):
 * its dates, notices and filename must not depend on the chart interval or on
 * how many buckets the history fills, and it is not a draft.
 */

const GENERATED_AT = "2026-12-01T12:00:00.000Z";
const THROUGH = "All available ledger activity through December 1, 2026";
const NO_PERIOD_NOTICE =
  "No period was selected. This report includes all ledger activity through December 1, 2026.";

let i18n = createInstance();

beforeEach(async () => {
  i18n = createInstance();
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false, prefix: "{", suffix: "}" },
  });
});
afterEach(cleanup);

function node(account: string, balance: Record<string, string>) {
  return {
    __typename: "SerializableTreeNode",
    account,
    balance,
    balanceChildren: balance,
    children: [],
    cost: null,
    costChildren: null,
    hasTxns: true,
  } as SerializableTreeNode;
}

const cashFlowStatement: CashFlowStatement = {
  rows: [
    {
      accountPath: "Expenses:Travel",
      label: "Travel",
      activity: "operating",
      roleSource: "declared",
      amounts: { USD: "-1200.00" },
    },
  ],
  totals: {
    operating: { USD: "-1200.00" },
    investing: {},
    financing: {},
  },
  rounding: {},
  netChange: { USD: "-1200.00" },
  opening: { USD: "5000.00" },
  closing: { USD: "3800.00" },
  intervals: [],
  invalidRoleValues: [],
  hasHeuristicCashAccounts: false,
};

type PeriodKind = "profit_and_loss" | "cash_flow";

function statement(
  kind: PeriodKind,
  {
    interval = "monthly",
    reportDates,
    time = "",
    filter = "",
  }: {
    interval?: ChartInterval;
    reportDates: readonly string[];
    time?: string;
    filter?: string;
  },
): StatementExportDocument {
  const context = {
    reportingEntity: "Northstar Household",
    reportingEntitySource: "ledger_title" as const,
    ledgerName: "northstar-books",
    primaryCurrency: "USD",
    conversion: "USD" as const,
    interval,
    filters: { time, account: "", filter },
    reportDates,
    generatedAt: GENERATED_AT,
  };
  if (kind === "cash_flow") {
    return buildCashFlowDocument({
      ...context,
      title: "Cash Flow",
      statement: cashFlowStatement,
      labels: {
        operating: "Operating Activities",
        investing: "Investing Activities",
        financing: "Financing Activities",
        rounding: "Rounding Residual",
        net_change: "Net Change in Cash",
        openingCash: "Opening Cash",
        closingCash: "Closing Cash",
      },
    });
  }
  return buildProfitAndLossDocument({
    ...context,
    title: "Income Statement",
    income: node("Income", { USD: "-3000.00" }),
    expenses: node("Expenses", { USD: "1200.00" }),
    netProfitBalances: [{ USD: "-3000.00" }, { USD: "1200.00" }],
    labels: {
      income: "Income",
      expenses: "Expenses",
      net_profit: "Net Income",
    },
  });
}

function markdown(document: StatementExportDocument) {
  return statementToMarkdown(document, {
    locale: "en",
    t: (key, params) => i18n.t(key, params),
  });
}

/** The print view's period line and notices. */
function printed(document: StatementExportDocument) {
  render(
    <I18nextProvider i18n={i18n}>
      <PrintableStatement document={document} />
    </I18nextProvider>,
  );
  const root = screen.getByTestId("printable-statement");
  // A statement with nothing to disclose prints no notices section at all.
  const notices =
    within(root)
      .queryByRole("heading", { name: "Important notices" })
      ?.parentElement?.querySelectorAll("li") ?? [];
  const result = {
    period: root.querySelector(".statement-print-period")?.textContent,
    notices: [...notices].map((item) => item.textContent ?? ""),
  };
  cleanup();
  return result;
}

function csvColumn(document: StatementExportDocument, name: string) {
  const [header, firstRow] = statementToCSV(document).split("\n");
  return firstRow.split(",")[header.split(",").indexOf(name)];
}

/** Everything an export states about its period, across the three formats. */
function periodOutputs(document: StatementExportDocument) {
  return {
    markdown: markdown(document),
    print: printed(document),
    csvFilename: buildStatementFilename(document),
    markdownFilename: buildStatementFilename(document, "md"),
    periodStart: csvColumn(document, "period_start"),
    periodEnd: csvColumn(document, "period_end"),
  };
}

/** One tag's entries run 2017-05-20 to 2017-06-10; buckets carry their end. */
const BOSTON_BUCKETS: Array<[ChartInterval, string[]]> = [
  ["daily", ["2017-05-20", "2017-05-27", "2017-06-03", "2017-06-10"]],
  ["weekly", ["2017-05-21", "2017-05-28", "2017-06-04", "2017-06-11"]],
  ["monthly", ["2017-05-31", "2017-06-30"]],
  ["quarterly", ["2017-06-30"]],
  ["yearly", ["2017-12-31"]],
];

/** `count` month ends, the last one in September 2026. */
function monthEnds(count: number) {
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(2026, 9 - count + index, 0)).toISOString().slice(0, 10),
  );
}

describe.each<PeriodKind>(["profit_and_loss", "cash_flow"])(
  "an unselected %s export",
  (kind) => {
    it("states the same period, notices and filename at every chart interval", () => {
      const outputs = BOSTON_BUCKETS.map(([interval, reportDates]) =>
        periodOutputs(
          statement(kind, {
            interval,
            reportDates,
            filter: "#trip-boston-2017",
          }),
        ),
      );
      const withoutInterval = (output: (typeof outputs)[number]) => ({
        ...output,
        // The scope lists the interval itself; nothing else may move with it.
        markdown: output.markdown.replace(/\*\*Interval:\*\* .*\n/, ""),
      });

      for (const output of outputs.slice(1)) {
        expect(withoutInterval(output)).toEqual(withoutInterval(outputs[0]));
      }
      expect(outputs[0].markdown).toContain(`**${THROUGH}**`);
      expect(outputs[0].markdownFilename).toBe(
        `Northstar-Household-${kind}-through-2026-12-01-USD-2026-12-01.md`,
      );
      expect(outputs[0].periodStart).toBe("");
      expect(outputs[0].periodEnd).toBe("2026-12-01");
    });

    it("is not a draft at 99, 100 or 101 monthly buckets", () => {
      const outputs = [99, 100, 101].map((count) =>
        periodOutputs(statement(kind, { reportDates: monthEnds(count) })),
      );

      expect(outputs[1]).toEqual(outputs[0]);
      expect(outputs[2]).toEqual(outputs[0]);
      expect(outputs[0].markdown).toContain(`**${THROUGH}**`);
      expect(outputs[0].markdown).toContain(NO_PERIOD_NOTICE);
      expect(outputs[0].markdown).not.toContain("internal draft");
      expect(outputs[0].print.period).toBe(THROUGH);
      expect(outputs[0].print.notices).toContain(NO_PERIOD_NOTICE);
      expect(outputs[0].print.notices.join(" ")).not.toContain(
        "internal draft",
      );
      expect(outputs[0].csvFilename).toBe(
        `Northstar-Household-${kind}-through-2026-12-01-USD-2026-12-01.csv`,
      );
    });

    it("still says it is partial when a filter narrows it", () => {
      const partial = en["reports.export.partialReportNotice"];
      const unfiltered = statement(kind, { reportDates: monthEnds(12) });
      const filtered = statement(kind, {
        reportDates: monthEnds(12),
        filter: "#trip-boston-2017",
      });

      expect(markdown(unfiltered)).not.toContain(partial);
      expect(printed(unfiltered).notices).not.toContain(partial);
      expect(markdown(filtered)).toContain(partial);
      expect(markdown(filtered)).toContain(NO_PERIOD_NOTICE);
      expect(printed(filtered).notices).toEqual(
        expect.arrayContaining([NO_PERIOD_NOTICE, partial]),
      );
    });

    it("keeps a concrete selection's own period", () => {
      const output = periodOutputs(
        statement(kind, { time: "2025", reportDates: monthEnds(12) }),
      );

      expect(output.markdown).toContain(
        "**For the period January 1, 2025 – December 31, 2025**",
      );
      expect(output.markdown).not.toContain("No period was selected");
      expect(output.print.notices.join(" ")).not.toContain(
        "No period was selected",
      );
      expect(output.markdownFilename).toBe(
        `Northstar-Household-${kind}-2025-01-01-to-2025-12-31-USD-2026-12-01.md`,
      );
      expect(output.periodStart).toBe("2025-01-01");
    });

    it.each([
      ["a selection the export cannot resolve", "year-1", monthEnds(12)],
      ["no report dates", "", []],
    ])("stays a draft for %s", (_case, time, reportDates) => {
      const draft = en["reports.export.periodNotExplicitNotice"];
      const output = periodOutputs(statement(kind, { time, reportDates }));

      expect(output.markdown).toContain(draft);
      expect(output.markdown).not.toContain("No period was selected");
      expect(output.print.notices).toContain(draft);
      expect(output.print.period).toBe("Reporting date unavailable");
      expect(output.markdownFilename).toContain("-period-unresolved-");
    });

    it("runs through a future-dated entry the report data proves", () => {
      const output = periodOutputs(
        statement(kind, {
          reportDates: [...monthEnds(3), "2027-02-28"],
        }),
      );

      expect(output.markdown).toContain(
        "**All available ledger activity through February 28, 2027**",
      );
      expect(output.markdown).toContain(
        "No period was selected. This report includes all ledger activity through February 28, 2027.",
      );
      expect(output.periodStart).toBe("");
      expect(output.periodEnd).toBe("2027-02-28");
    });
  },
);

it("leaves an unselected balance sheet dated as of its generation day", () => {
  const document = buildBalanceSheetDocument({
    reportingEntity: "Northstar Household",
    reportingEntitySource: "ledger_title",
    ledgerName: "northstar-books",
    primaryCurrency: "USD",
    conversion: "USD",
    interval: "weekly",
    filters: { time: "", account: "", filter: "" },
    reportDates: monthEnds(120),
    generatedAt: GENERATED_AT,
    title: "Balance Sheet",
    assets: node("Assets", { USD: "100.00" }),
    liabilities: node("Liabilities", { USD: "0.00" }),
    equity: node("Equity", { USD: "-100.00" }),
    labels: {
      assets: "Assets",
      liabilities: "Liabilities",
      equity: "Equity",
    },
  });
  const output = periodOutputs(document);

  expect(output.markdown).toContain("**As of December 1, 2026**");
  expect(output.markdown).toContain(
    "No explicit as-of date was selected. This statement includes all ledger activity through December 1, 2026.",
  );
  expect(output.markdown).not.toContain("No period was selected");
  expect(output.markdownFilename).toBe(
    "Northstar-Household-balance_sheet-2026-12-01-USD-2026-12-01.md",
  );
});
