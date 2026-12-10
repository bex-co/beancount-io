import { absDecimalNumber } from "@/common/lib/beancount/decimal-number";
import { compareCurrencyCodes } from "@/common/lib/beancount/currency-amount";
import { DERIVED_FRACTION_DIGITS } from "@/common/lib/format/format-derived-decimal";
import {
  getCustomStatementUnits,
  getStatementUnits,
  invertDecimal,
  sumBalanceRecords,
  type StatementExportDocument,
  type StatementRow,
  type StatementSection,
} from "./model";

export type BalanceSheetSummaryKey =
  | "total_assets"
  | "total_liabilities"
  | "total_equity"
  | "total_liabilities_and_equity"
  | "reconciliation_difference";

export interface StatementPresentationAmount {
  unit: string;
  displayAmount: string;
}

export interface BalanceSheetSummaryItem {
  key: BalanceSheetSummaryKey;
  amounts: StatementPresentationAmount[];
}

export type ProfitAndLossSummaryKey =
  | "total_revenue"
  | "total_expenses"
  | "net_result";

export interface ProfitAndLossSummaryItem {
  key: ProfitAndLossSummaryKey;
  amounts: StatementPresentationAmount[];
}

export type CashFlowSummaryKey =
  | "net_cash_operating"
  | "net_cash_investing"
  | "net_cash_financing"
  | "rounding"
  | "net_change"
  | "opening_cash"
  | "closing_cash";

/** Locale key for a cash-flow summary line; shared by the page and exports. */
export function cashFlowSummaryLabelKey(key: CashFlowSummaryKey): string {
  switch (key) {
    case "net_cash_operating":
      return "reports.export.netCashOperating";
    case "net_cash_investing":
      return "reports.export.netCashInvesting";
    case "net_cash_financing":
      return "reports.export.netCashFinancing";
    case "rounding":
      return "reports.export.roundingResidual";
    case "opening_cash":
      return "reports.export.openingCash";
    case "closing_cash":
      return "reports.export.closingCash";
    case "net_change":
      return "reports.export.netChangeInCash";
  }
}

export interface CashFlowSummaryItem {
  key: CashFlowSummaryKey;
  row: StatementRow;
}

function totalRow(section: StatementSection | undefined) {
  return section?.rows.find((row) => row.rowKind === "total");
}

function displayAmountsByUnit(row: StatementRow | undefined) {
  return Object.fromEntries(
    (row?.amounts ?? []).map((amount) => [amount.unit, amount.displayAmount]),
  );
}

function invertBalance(balance: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(balance).map(([unit, value]) => [
      unit,
      invertDecimal(value),
    ]),
  );
}

function orderedUnits(document: StatementExportDocument) {
  return getStatementUnits(document).sort((left, right) => {
    if (left === right) return 0;
    if (left === document.context.primaryCurrency) return -1;
    if (right === document.context.primaryCurrency) return 1;
    return compareCurrencyCodes(left, right);
  });
}

function presentationAmounts(
  balance: Record<string, string>,
  units: readonly string[],
): StatementPresentationAmount[] {
  return units.map((unit) => ({
    unit,
    displayAmount: balance[unit] ?? "0",
  }));
}

/** Build the accounting-equation control from the three hierarchy roots. */
export function getBalanceSheetSummaryItems(
  document: StatementExportDocument,
): BalanceSheetSummaryItem[] {
  if (document.kind !== "balance_sheet") return [];

  const sections = new Map(
    document.sections.map((section) => [section.key, section]),
  );
  const assets = displayAmountsByUnit(totalRow(sections.get("assets")));
  const liabilities = displayAmountsByUnit(
    totalRow(sections.get("liabilities")),
  );
  const equity = displayAmountsByUnit(totalRow(sections.get("equity")));
  const liabilitiesAndEquity = sumBalanceRecords([liabilities, equity]);
  const reconciliationDifference = sumBalanceRecords([
    assets,
    invertBalance(liabilitiesAndEquity),
  ]);
  const units = orderedUnits(document);

  if (units.length === 0) return [];

  return [
    { key: "total_assets", amounts: presentationAmounts(assets, units) },
    {
      key: "total_liabilities",
      amounts: presentationAmounts(liabilities, units),
    },
    { key: "total_equity", amounts: presentationAmounts(equity, units) },
    {
      key: "total_liabilities_and_equity",
      amounts: presentationAmounts(liabilitiesAndEquity, units),
    },
    {
      key: "reconciliation_difference",
      amounts: presentationAmounts(reconciliationDifference, units),
    },
  ];
}

/** Keep each root total, but move it below the complete account hierarchy. */
export function getBalanceSheetSupportingSections(
  document: StatementExportDocument,
): StatementSection[] {
  if (document.kind !== "balance_sheet") return [];

  return document.sections
    .filter(
      (section) =>
        section.key === "assets" ||
        section.key === "liabilities" ||
        section.key === "equity",
    )
    .map((section) => ({
      ...section,
      rows: [
        ...section.rows.filter((row) => row.rowKind !== "total"),
        ...section.rows.filter((row) => row.rowKind === "total"),
      ],
    }))
    .filter((section) => section.rows.length > 0);
}

export function isZeroStatementAmount(value: string): boolean {
  return /^[+-]?0+(?:\.0+)?$/.test(value.trim());
}

const CONVERSION_RESIDUE_PREFIX = `0.${"0".repeat(DERIVED_FRACTION_DIGITS)}`;

export function hasBalanceSheetReconciliationDifference(
  document: StatementExportDocument,
): boolean {
  const reconciliation = getBalanceSheetSummaryItems(document).find(
    (item) => item.key === "reconciliation_difference",
  );
  const { conversion } = document.context;
  const valued = conversion !== "at_cost" && conversion !== "units";
  // Valuation rounds division in the ledger's decimal context. The summary
  // carries the exact difference as a plain decimal, so test the bound without
  // rounding the amount or changing the accounting rows.
  return (
    reconciliation?.amounts.some(
      ({ displayAmount }) =>
        !isZeroStatementAmount(displayAmount) &&
        !(
          valued &&
          absDecimalNumber(displayAmount).startsWith(CONVERSION_RESIDUE_PREFIX)
        ),
    ) ?? false
  );
}

/** Build the conventional single-step statement from hierarchy root totals. */
export function getProfitAndLossSummaryItems(
  document: StatementExportDocument,
): ProfitAndLossSummaryItem[] {
  if (document.kind !== "profit_and_loss") return [];
  const units = orderedUnits(document);
  if (units.length === 0) return [];

  const sections = new Map(
    document.sections.map((section) => [section.key, section]),
  );
  return (
    [
      ["income", "total_revenue"],
      ["expenses", "total_expenses"],
      ["net_profit", "net_result"],
    ] as const
  ).map(([section, key]) => ({
    key,
    amounts: presentationAmounts(
      displayAmountsByUnit(totalRow(sections.get(section))),
      units,
    ),
  }));
}

/** Keep the complete account hierarchy as supporting detail, without root totals. */
export function getProfitAndLossSupportingSections(
  document: StatementExportDocument,
): StatementSection[] {
  if (document.kind !== "profit_and_loss") return [];

  return document.sections
    .filter((section) => section.key === "income" || section.key === "expenses")
    .map((section) => ({
      ...section,
      rows: section.rows.filter((row) => row.rowKind !== "total"),
    }))
    .filter((section) => section.rows.length > 0);
}

/**
 * Direct-method statement face: per-activity net cash totals and the
 * rounding residual they leave, then the opening → net change → closing cash
 * & equivalents reconciliation.
 */
export function getCashFlowSummaryItems(
  document: StatementExportDocument,
): CashFlowSummaryItem[] {
  if (document.kind !== "cash_flow") return [];

  const sections = new Map(
    document.sections.map((section) => [section.key, section]),
  );
  const items: Array<CashFlowSummaryItem | null> = (
    [
      ["operating", "net_cash_operating"],
      ["investing", "net_cash_investing"],
      ["financing", "net_cash_financing"],
      ["rounding", "rounding"],
    ] as const
  ).map(([sectionKey, summaryKey]) => {
    const row = totalRow(sections.get(sectionKey));
    return row ? { key: summaryKey, row } : null;
  });

  const bottomLine = sections.get("net_change");
  const opening = bottomLine?.rows.find((row) => row.rowKind === "account");
  const netChange = bottomLine?.rows.find((row) => row.rowKind === "subtotal");
  const closing = totalRow(bottomLine);
  items.push(
    opening ? { key: "opening_cash", row: opening } : null,
    netChange ? { key: "net_change", row: netChange } : null,
    closing ? { key: "closing_cash", row: closing } : null,
  );

  return items.filter((item): item is CashFlowSummaryItem => item !== null);
}

/** Show every observed unit on each summary line, with zeros where absent. */
export function getCashFlowSummaryAmounts(
  document: StatementExportDocument,
  row: StatementRow,
): readonly (StatementPresentationAmount | null)[] {
  const units = orderedUnits(document);
  return units.length > 0
    ? presentationAmounts(displayAmountsByUnit(row), units)
    : [null];
}

/** Account detail per activity, without the activity total rows. */
export function getCashFlowSupportingSections(
  document: StatementExportDocument,
): StatementSection[] {
  if (document.kind !== "cash_flow") return [];

  return document.sections
    .filter(
      (section) =>
        section.key === "operating" ||
        section.key === "investing" ||
        section.key === "financing",
    )
    .map((section) => ({
      ...section,
      rows: section.rows.filter((row) => row.rowKind !== "total"),
    }))
    .filter((section) => section.rows.length > 0);
}

/** A formal presentation currency is available only when every line uses it. */
export function getStatementPresentationCurrency(
  document: StatementExportDocument,
): string | null {
  const units = getStatementUnits(document);
  if (units.length !== 1 || getCustomStatementUnits(document).length > 0) {
    return null;
  }

  const [unit] = units;
  return unit === document.context.primaryCurrency ||
    unit === document.context.conversion
    ? unit
    : null;
}

export function isNegativeStatementAmount(value: string): boolean {
  const trimmed = value.trim();
  return /^-/.test(trimmed) && !/^-0+(?:\.0+)?$/.test(trimmed);
}
