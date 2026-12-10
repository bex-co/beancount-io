import {
  formatDecimalCell,
  formatInventoryEntries,
  formatInventoryCellText,
} from "@/common/lib/format/inventory-cell";
import {
  formatDerivedDecimal,
  quotientFractionDigits,
  roundDecimalString,
  roundDecimalToScale,
} from "@/common/lib/format/format-derived-decimal";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { rowsToCSV } from "@/common/lib/export/csv";

/** Derived ratio column — rounded for display; quantity columns stay verbatim. */
export const UNREALIZED_PROFIT_PCT_COLUMN = "unrealized_profit_pct";

/**
 * Derived quotient (book value ÷ units) in Holdings by Currency. The engine
 * returns it at a 28-digit division context (`268.22352941176470588235294118`),
 * digits no source carries, so it is bounded like the percentage column while
 * units, values and source prices stay lossless (w0/009).
 */
export const AVERAGE_COST_COLUMN = "average_cost";

function isValueColumn(column?: string): boolean {
  return column === "book_value" || column === "market_value";
}

export function formatHoldingsInventory(
  value: object,
  column?: string,
  recordedPlaces?: ReadonlyMap<string, number>,
) {
  const entries = formatInventoryEntries(value);
  if (!isValueColumn(column)) return entries;
  return entries.map((entry) => {
    const { currency, amount } = entry;
    if (column === "book_value" && amount === "0") return entry;
    const minorDigits = currencyMinorDigits(currency);
    return {
      currency,
      amount:
        minorDigits === undefined
          ? formatDerivedDecimal(amount, currency, recordedPlaces)
          : roundDecimalToScale(
              amount,
              Math.max(minorDigits, recordedPlaces?.get(currency) ?? 0),
            ),
    };
  });
}
/** Re-export for Holdings CSV callers and existing tests. */
export const csvObjectToString = formatInventoryCellText;

export { formatDecimalCell };

/**
 * Converts table data (headers and rows) to CSV format.
 *
 * Cells are formatted exactly as the table shows (percentage column matches
 * on-screen rounding) and then serialized through the shared CSV writer, so
 * quoting and spreadsheet-formula neutralization (CWE-1236) match every
 * other export. CSV quoting alone does not stop formula evaluation: a
 * `"-33.71 USD"` amount cell must leave here neutralized, not bare.
 * @param headers Array of header names
 * @param rows Array of row arrays (cells can be any type)
 * @returns CSV string
 */
export function tableToCSV(
  headers: string[],
  rows: Array<Array<unknown>>,
  recordedPlaces?: ReadonlyMap<string, number>,
): string {
  if (!headers || headers.length === 0 || !rows || rows.length === 0) {
    return "";
  }

  // Format cells as the table shows them; the shared writer owns quoting
  // and spreadsheet-formula safety. Nulls pass through so the writer emits
  // the same '""' empty cell this function historically produced.
  return rowsToCSV(
    [
      headers,
      ...rows.map((row) =>
        row.map((cell, cellIndex) => {
          if (cell === null || cell === undefined) {
            return cell;
          }
          return formatHoldingsCell(cell, headers[cellIndex], recordedPlaces);
        }),
      ),
    ],
    { quoteAll: true },
  );
}

/**
 * Round a derived percentage for display (two decimals). Exact zeros stay "0";
 * null/empty stay empty; non-numeric text passes through unchanged.
 */
export function formatPercentageCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return "";
    if (/^-?0(?:\.0+)?$/.test(trimmed)) return "0";
    // Rounded as the decimal the query returned: as a double 2.675 sits just
    // below the half, so it read 2.67 (w4/1033).
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      const [whole, fraction = ""] = roundDecimalString(trimmed, 2).split(".");
      return `${whole}.${fraction.padEnd(2, "0")}`;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return trimmed;
    if (parsed === 0) return "0";
    return parsed.toFixed(2);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return String(value);
    if (value === 0) return "0";
    return value.toFixed(2);
  }

  return String(value);
}

/**
 * Formats a holdings cell in the table and CSV. Quantities keep their digits.
 * Computed currency values use the precision of the recorded inputs.
 */
export function formatHoldingsCell(
  value: unknown,
  columnName?: string,
  recordedPlaces?: ReadonlyMap<string, number>,
): string {
  if (columnName === UNREALIZED_PROFIT_PCT_COLUMN) {
    return formatPercentageCell(value);
  }
  if (columnName === AVERAGE_COST_COLUMN && typeof value === "string") {
    return roundDecimalString(value, quotientFractionDigits(value));
  }
  if (value !== null && typeof value === "object" && columnName !== undefined) {
    return formatHoldingsInventory(value, columnName, recordedPlaces)
      .map(({ currency, amount }) => `${amount} ${currency}`)
      .join("\r\n");
  }
  return formatDecimalCell(value);
}

/**
 * Formats a raw cell value from the holdings API response.
 * Intentionally diverges from common/lib/format/format-number.ts: that util
 * accepts a typed number + renderCommas flag; this one accepts unknown (API cells
 * can be strings, null, or booleans) and has no comma option.
 */
export const formatNumber = formatHoldingsCell;

/**
 * Determines if an unknown value is considered "empty"
 * Returns true for: null, undefined, "0", "", {}, 0, false
 */
export function isEmpty(value: unknown): boolean {
  // null / undefined carry no value — treat as empty. A zero-balance holding
  // (e.g. a fully-netted IRAUSD lot) comes back with null average_cost/price
  // columns; without this those nulls would keep the otherwise-empty row and
  // surface a commodity the user doesn't actually hold.
  if (value === null || value === undefined) {
    return true;
  }

  // Check for string "0" or empty string
  if (typeof value === "string") {
    return value === "0" || value === "";
  }

  // Check for number 0
  if (typeof value === "number") {
    return value === 0;
  }

  // Check for boolean false
  if (typeof value === "boolean") {
    return value === false;
  }

  // Check for empty object {}
  if (value !== null && typeof value === "object") {
    // Handle arrays - empty arrays are not considered empty by this function
    if (Array.isArray(value)) {
      return false;
    }
    // Check if object has no own enumerable properties
    return Object.keys(value).length === 0;
  }

  // For all other types (functions, symbols, etc.), return false
  return false;
}

export const defaultRowsFilter = (row: unknown[][]): unknown[][] => {
  return row.filter((row) => !row.slice(1).every((o: unknown) => isEmpty(o)));
};

/**
 * Units is column 0 (by-currency / by-cost-currency). A row is a real
 * position when its unit inventory holds a nonzero quantity — even when
 * every cost/quote cell is zero or empty (w4/1064). Sold or
 * remembered-price-only groups carry an empty or all-zero inventory.
 */
export const unitsFirstRowsFilter = (rows: unknown[][]): unknown[][] => {
  return rows.filter((row) => {
    const units = row[0];
    if (isEmpty(units)) return false;
    if (typeof units === "object" && units !== null && !Array.isArray(units)) {
      return Object.values(units).some((quantity) => !isEmpty(quantity));
    }
    return true;
  });
};

export const holdingsRowsFilter = (row: unknown[][]): unknown[][] => {
  return row.filter(
    (row) =>
      !isEmpty(row[1]) && !row.slice(1).every((o: unknown) => isEmpty(o)),
  );
};
