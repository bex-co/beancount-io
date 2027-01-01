import type { CurrencySetBy } from "@/common/hooks/use-account-currency";
import type { ParsedRow } from "../types";
import { parseAmount, parseDate } from "../utils/csv-validator";

/** Per-row choices retained across Configure ↔ Preview transitions. */
export type ImportConfigRowDraft = {
  targetAccount: string;
  selected: boolean;
};

/**
 * An import of some of the file's rows that got no answer, until the server
 * says what became of it (w31-routine/783). Rows are named by ParsedRow.id.
 */
export type OpenImport = {
  requestId: string;
  /** The rows that went out, and may be in the ledger. */
  rows: readonly string[];
  /** Rows that went out although the ledger seemed to have them: that it
   * still does proves nothing. */
  marked: readonly string[];
  /** What went out, as JSON. The same again is booked once (w23-routine/557). */
  sent: string;
  /** The server has had it, and refused other rows under its id. */
  known: boolean;
};

/**
 * Configuration draft for the active import file. Keyed by ParsedRow.id so
 * preview edits/deletions cannot shift one row's mapping onto another.
 * Financial fields always come from the latest parse — never from the draft.
 */
export type ImportConfigDraft = {
  sourceAccount: string;
  defaultCurrency: string;
  /**
   * Who set `defaultCurrency`: a one-currency Source Account, or the reader,
   * whose choice a later Source Account never replaces (w5/1563). Absent
   * while it is the ledger's currency.
   */
  currencySetBy?: CurrencySetBy;
  /** The reader said the file lists a card's purchases as positive. */
  purchasesPositive?: boolean;
  rows: Record<string, ImportConfigRowDraft>;
  /** Kept here, so that going back to Preview does not forget it. */
  openImport?: OpenImport;
};

export type ImportConfigTransactionValues = {
  /** Stable ParsedRow.id — draft identity, not submitted to the API. */
  id: string;
  /** Index among currently valid rows; used for import/AI rowIndex. */
  rowIndex: number;
  date: string;
  payee: string;
  description: string;
  amount: number;
  amountInput: string;
  /** The exact decimal to write, normalized from the bank's spelling. */
  amountDecimal: string;
  targetAccount: string;
  selected: boolean;
};

export type ImportConfigFormValues = {
  sourceAccount: string;
  defaultCurrency: string;
  /** Rows keep the file's signs; what reads them turns the signs when set. */
  purchasesPositive: boolean;
  transactions: ImportConfigTransactionValues[];
};

/** Rows that still pass the shared parse contract for configuration. */
export function getValidImportRows(rows: ParsedRow[]): ParsedRow[] {
  return rows.filter((row) => {
    if (row.errors && row.errors.length > 0) return false;
    return (
      parseDate(row.date).valid &&
      parseAmount(row.amountInput, { decimalComma: row.decimalComma }).valid
    );
  });
}

/**
 * Build form values from the latest valid preview rows, restoring draft
 * target/selection by ParsedRow.id and applying safe defaults for new rows.
 */
export function buildImportConfigFormValues(
  rows: ParsedRow[],
  draft: ImportConfigDraft | null | undefined,
  primaryCurrency: string,
): ImportConfigFormValues {
  const validRows = getValidImportRows(rows);
  return {
    sourceAccount: draft?.sourceAccount ?? "",
    defaultCurrency: draft?.defaultCurrency || primaryCurrency,
    purchasesPositive: draft?.purchasesPositive ?? false,
    transactions: validRows.map((row, index) => {
      const dateResult = parseDate(row.date);
      const amountResult = parseAmount(row.amountInput, {
        decimalComma: row.decimalComma,
      });
      const rowDraft = draft?.rows[row.id];
      return {
        id: row.id,
        rowIndex: index,
        date: dateResult.isoDate!,
        payee: row.payee,
        description: row.description,
        amount: amountResult.amount!,
        amountInput: row.amountInput,
        amountDecimal: amountResult.decimal!,
        targetAccount: rowDraft?.targetAccount ?? "",
        selected: rowDraft?.selected ?? true,
      };
    }),
  };
}

/**
 * Earlier choices for preview rows the form does not hold: a temporarily
 * invalid row keeps its target and exclusion for when it is repaired
 * (w4/309). Rows no longer in the preview are not carried.
 */
export function retainedRowChoices(
  rows: ParsedRow[],
  draft: ImportConfigDraft | null | undefined,
): Record<string, ImportConfigRowDraft> {
  const inForm = new Set(getValidImportRows(rows).map((row) => row.id));
  const kept: Record<string, ImportConfigRowDraft> = {};
  for (const row of rows) {
    const prior = draft?.rows[row.id];
    if (prior && !inForm.has(row.id)) kept[row.id] = prior;
  }
  return kept;
}

/**
 * Persist only configuration choices: the form's rows, plus `retained`
 * choices for preview rows outside it; mappings for removed rows drop out.
 * `currencySetBy` says whose Currency it is, so a remounted form still keeps
 * the reader's own.
 */
export function toImportConfigDraft(
  values: ImportConfigFormValues,
  retained: Record<string, ImportConfigRowDraft> = {},
  currencySetBy?: CurrencySetBy,
  openImport?: OpenImport,
): ImportConfigDraft {
  const rows: Record<string, ImportConfigRowDraft> = { ...retained };
  for (const txn of values.transactions) {
    rows[txn.id] = {
      targetAccount: txn.targetAccount,
      selected: txn.selected,
    };
  }
  return {
    sourceAccount: values.sourceAccount,
    defaultCurrency: values.defaultCurrency,
    ...(currencySetBy && { currencySetBy }),
    ...(values.purchasesPositive && { purchasesPositive: true }),
    ...(openImport && { openImport }),
    rows,
  };
}
