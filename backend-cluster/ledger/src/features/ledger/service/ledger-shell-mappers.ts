import type {
  AmountValue,
  CellValue,
  CostValue,
  QueryResult,
} from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import { formatCellValue, formatLotCost } from "@/foundation/rustledger";
import {
  center,
  codePoints,
  padEnd,
  padStart,
} from "@/foundation/rustledger/code-point-width";
import {
  bookedNumber,
  decimalTextWithPythonContext,
} from "@/foundation/rustledger/decimal-context";
import type { ShellQueryResult } from "./ledger-shell-types";
import { STRING_LITERAL_ROOT } from "./bql-select-aliases";
import {
  SET_COLUMNS,
  type StockStringKind,
  type StockStringPlan,
} from "./bql-stock-strings";
import {
  amountKindOfSelectExpression,
  IDENT_RE,
  STRING_FUNCTIONS,
  quotedColumn,
  typeOfSelectExpression,
} from "./bql-expression-typer";

type ShellCell = string | number | boolean | null | Record<string, unknown>;

/**
 * A fava `SimpleCounterInventory` — `{ currency: number }` — the shape the
 * dashboard's holdings/query tables render (each entry is a "<number> <currency>"
 * line). Values are decimal strings.
 */
type CurrencyMap = Record<string, string>;

function isInventoryCell(
  cell: CellValue,
): cell is { positions: { units: AmountValue }[] } {
  return typeof cell === "object" && cell !== null && "positions" in cell;
}

function isPositionCell(
  cell: CellValue,
): cell is { units: AmountValue; cost?: CostValue } {
  return typeof cell === "object" && cell !== null && "units" in cell;
}

function isAmountCell(cell: CellValue): cell is AmountValue {
  return (
    typeof cell === "object" &&
    cell !== null &&
    "number" in cell &&
    "currency" in cell
  );
}

/** Digits after the decimal point as written, an exponent moving the point. */
function writtenScale(source: string): number {
  const match = /^[+-]?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/u.exec(source);
  if (!match) return 0;
  const fraction = match[2]?.length ?? 0;
  return Math.max(0, fraction - Number(match[3] ?? 0));
}

/**
 * Port of fava's `simple_units`: reduce a list of `{ number, currency }` units
 * to a `{ currency: number }` map, summing per currency and **dropping zero
 * balances** (fava's `SimpleCounterInventory.add` pops a key when it nets to
 * zero — so a fully-zero inventory serialises to `{}`, an empty cell).
 */
function unitsToCurrencyMap(units: AmountValue[]): CurrencyMap {
  const groups = new Map<string, string[]>();
  units.forEach(({ number, currency }) => {
    const list = groups.get(currency) ?? [];
    list.push(number);
    groups.set(currency, list);
  });
  const out: CurrencyMap = {};
  groups.forEach((numbers, currency) => {
    const total = numbers.reduce((acc, n) => acc.plus(n), new BigNumber(0));
    if (total.isZero()) return; // fava drops zero-net balances
    // Preserve the original decimal formatting (e.g. "2950.00") when a currency
    // has a single position — the common case for these grouped holdings rows;
    // a repeated currency is summed at the widest scale written, as the tree and
    // series serializers do: `toString()` sent `5e-7` and dropped trailing zeros
    // (`1250.50` → `1250.5`) (w21/125, w21/329).
    // The sum is one more operation, so it rounds like stock's (w31-routine/117).
    out[currency] =
      numbers.length === 1
        ? numbers[0]
        : formatShellDecimal(
            total.toFixed(Math.max(...numbers.map(writtenScale))),
          );
  });
  return out;
}

/**
 * Whether a result column is the `meta` column: bare, or an alias rooted in
 * it. An alias named `meta` over anything else is not (w23-routine/134).
 */
export function isMetaColumn(
  columnName: string,
  aliases: ReadonlyMap<string, string>,
): boolean {
  const name = quotedColumn(columnName) ?? columnName.toLowerCase();
  const root = aliases.get(name);
  return name === "meta"
    ? root === undefined || root === name
    : root === "meta";
}

/**
 * Beanquery-style dtype for a column. rustledger does not expose cursor schema,
 * so use the full non-null column plus the canonical BQL column name. Looking at
 * every row avoids first-row null mistakes; the name fallback preserves types
 * for empty result sets on the standard entries schema — except when the name
 * is an alias for another expression (w23-routine/134), which reports `unknown`
 * instead of the lookalike's type.
 */
const EMPTY_ALIASES: ReadonlyMap<string, string> = new Map();

function classifyColumnDtype(
  rows: CellValue[][],
  columnIndex: number,
  columnName = "",
  aliases: ReadonlyMap<string, string> = EMPTY_ALIASES,
  heads: ReadonlyMap<string, string> = EMPTY_ALIASES,
): string {
  const values = rows
    .map((row) => row[columnIndex])
    .filter((cell): cell is Exclude<CellValue, null> => cell !== null);
  const sample = values[0];
  const normalizedName = columnName.toLowerCase();

  if (sample === undefined) {
    const root = aliases.get(normalizedName);
    if (root !== undefined && root !== normalizedName) {
      // An alias hides the expression, so its name says nothing — but a
      // computed head (`sum(number)`, `year(date)`) has a static type of its
      // own. A bare-column head keeps `unknown`: the alias may shadow a
      // lookalike name (w23-routine/134).
      const head = heads.get(normalizedName);
      return head !== undefined &&
        !IDENT_RE.test(head) &&
        quotedColumn(head) === undefined
        ? (typeOfSelectExpression(head, dtypeFromColumnName) ?? "unknown")
        : "unknown";
    }
    // The engine names the column for its expression, so type the text:
    // literals, calls, and operators report their static type, bare columns
    // fall back to the name rule inside, and anything unparseable reports
    // `unknown` rather than a confidently wrong name-based guess (w23-routine/164).
    return typeOfSelectExpression(columnName, dtypeFromColumnName) ?? "unknown";
  }
  if (typeof sample === "string") {
    // Expression-typed strings (w23-routine/146): the engine names a column for
    // its expression, so a string literal or string-function call reports
    // `str` whatever the values look like — sniffing mistyped `'3000.00'`
    // and `str(number)` as Decimal and `str(date)` as date. An alias hides
    // the expression, so its map root is checked instead: a string-function
    // call, or a string-literal head (w23-routine/177).
    const aliasRoot = aliases.get(normalizedName);
    if (
      aliasRoot !== undefined &&
      (aliasRoot === STRING_LITERAL_ROOT || STRING_FUNCTIONS.has(aliasRoot))
    ) {
      return "str";
    }
    if (
      normalizedName.startsWith("'") ||
      // One whole literal: `"date" + 7` is an expression over the column.
      (/^"[^"]*"$/u.test(columnName) && quotedColumn(columnName) === undefined)
    ) {
      return "str";
    }
    const call = /^([a-z_][\w$]*)\s*\(/u.exec(normalizedName);
    if (call !== null && STRING_FUNCTIONS.has(call[1])) {
      return "str";
    }
    // Postings serves `meta` pre-stringified (`k: "v"`) where entries
    // serves the dict, so the name — not the sample — carries the type
    // (w23-routine/170).
    if (isMetaColumn(columnName, aliases)) return "object";
    if (
      values.every((value) => typeof value === "string" && isIsoDate(value))
    ) {
      return "date";
    }
    if (
      values.every(
        (value) => typeof value === "string" && isDecimalString(value),
      ) &&
      !STRING_COLUMNS.has(normalizedName)
    ) {
      return "Decimal";
    }
    return "str";
  }
  if (typeof sample === "number") {
    return values.every(
      (value) => typeof value === "number" && Number.isInteger(value),
    )
      ? "int"
      : "Decimal";
  }
  if (typeof sample === "boolean") return "bool";
  if (Array.isArray(sample)) return "set";
  if ("positions" in sample) return "Inventory";
  if ("units" in sample) return "Position";
  if ("number" in sample && "currency" in sample) return "Amount";
  return "object";
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u;
// `open`/`close` are the accounts table's date columns (MCP serves dates, not
// stock's Open/Close structures), so they flip date->str on empty like
// `date` does (w23-routine/195).
const DATE_COLUMNS = new Set([
  "date",
  "open_date",
  "close_date",
  "open",
  "close",
]);
const INT_COLUMNS = new Set([
  "count",
  "year",
  "month",
  "day",
  "lineno",
  "id",
  // Implemented window calls, which the engine names as bare words with int
  // values — never via a `endsWith("_number")` guess (w23-routine/164).
  "row_number",
  "rank",
  "dense_rank",
]);
const DECIMAL_COLUMNS = new Set([
  "number",
  "cost_number",
  "price_number",
  "tolerance",
]);
// Amount-typed bare columns (w23-routine/167 + w23-routine/169): `price`/`weight` on
// postings per stock's registry, `amount` on prices/balances,
// `discrepancy` on balances, and MCP-only `cost` (default scope) per its
// valued Amount shape — stock has no `cost` column (it.990).
const AMOUNT_COLUMNS = new Set([
  "price",
  "weight",
  "amount",
  "discrepancy",
  "cost",
]);
// `account_balance` is MCP-only (no stock column); its valued shape is a
// currency-keyed map, so the empty endpoint is Inventory (w23-routine/169).
const INVENTORY_COLUMNS = new Set(["balance", "account_balance"]);
// Object-typed bare columns (w23-routine/170): `meta` is a dict on stock and on
// entries, while postings serves it pre-stringified — one `object` rule
// for every endpoint. `entry` is the postings Transaction object (w23-routine/195).
const OBJECT_COLUMNS = new Set(["meta", "entry"]);
const POSITION_COLUMNS = new Set(["position"]);
const STRING_COLUMNS = new Set([
  "account",
  "currency",
  "flag",
  "payee",
  "narration",
  "description",
  "type",
]);

function isIsoDate(value: string): boolean {
  return ISO_DATE_RE.test(value);
}

function isDecimalString(value: string): boolean {
  return DECIMAL_RE.test(value);
}

function dtypeFromColumnName(name: string): string {
  if (DATE_COLUMNS.has(name) || name.endsWith("_date")) return "date";
  // No `startsWith("count")`/`endsWith("_number")` guesses: `count`,
  // `cost_number`, and `price_number` are explicit above, `count(*)` resolves
  // through the call typer, and the bare window names are explicit ints —
  // the guesses only ever fired on phantoms (w23-routine/164).
  if (INT_COLUMNS.has(name)) return "int";
  if (DECIMAL_COLUMNS.has(name)) return "Decimal";
  if (SET_COLUMNS.has(name)) return "set";
  if (INVENTORY_COLUMNS.has(name)) return "Inventory";
  if (POSITION_COLUMNS.has(name)) return "Position";
  if (AMOUNT_COLUMNS.has(name)) return "Amount";
  if (OBJECT_COLUMNS.has(name)) return "object";
  return "str";
}

function formatShellDecimal(text: string): string {
  // The engine can give an exact zero a minus sign (w5/1516).
  // Strip the sign without losing the scale.
  if (/^-(?:0+(?:\.0*)?|\.0+)$/u.test(text)) return text.slice(1);
  return decimalTextWithPythonContext(text);
}

function amountWithPythonContext(amount: AmountValue): AmountValue {
  return { ...amount, number: formatShellDecimal(amount.number) };
}

function positionWithPythonContext<
  P extends { units: AmountValue; cost?: { number: string } },
>(position: P): P {
  return {
    ...position,
    units: amountWithPythonContext(position.units),
    ...(position.cost && {
      cost: {
        ...position.cost,
        number: formatShellDecimal(position.cost.number),
      },
    }),
  };
}

/**
 * A cell's numbers as stock beanquery prints them (w31-routine/117). Beanquery runs
 * BQL arithmetic in Python's default `Decimal` context, 28 significant digits;
 * the engine keeps up to 29, so `number / 3` on `10000.00` read
 * `3333.3333333333333333333333333` instead of `3333.333333333333333333333333`.
 * A Decimal column's text and the numbers inside an Amount, Position or
 * Inventory are rounded; a value that already fits is unchanged, so only
 * engine arithmetic moves. Rounding the result matches stock for a single
 * operation, not for a chain (`number / 3 * 3`), which stock rounds at every
 * step. Text in a `str` column, such as a long numeric payee, is left alone.
 */
function withPythonDecimalContext(
  cell: CellValue,
  dtype: string | undefined,
): CellValue {
  if (typeof cell === "string") {
    return dtype === "Decimal" ? formatShellDecimal(cell) : cell;
  }
  if (isInventoryCell(cell)) {
    return {
      ...cell,
      positions: cell.positions.map(positionWithPythonContext),
    };
  }
  if (isPositionCell(cell)) return positionWithPythonContext(cell);
  if (isAmountCell(cell)) return amountWithPythonContext(cell);
  return cell;
}

/**
 * Coerce a rustledger `CellValue` into the shell DTO's cell union, mirroring
 * fava's per-column-datatype serialisation (`fava/core/query.py`) — the shapes
 * the dashboard's holdings/query tables were built for. Getting these right is
 * what stops an Inventory rendering as `[object Object]positions`:
 *
 * - `Inventory` (`{ positions }`) → `{ currency: number }` map (fava
 *   `InventoryColumn` → `simple_units`).
 * - `Amount` (`{ number, currency }`) → a single-entry `{ currency: number }`
 *   map read as a one-position inventory, so a zero reads `{}` (rustledger
 *   types some Inventory columns as a bare Amount). A column that is an
 *   Amount in stock keeps its zero before it gets here (`isAmountColumn`).
 * - `Position` (`{ units, cost? }`) → its string form (fava `PositionColumn` →
 *   `str`), e.g. `"2 GLD {205.78 USD}"`.
 * - string arrays (set-typed columns: tags/links/other_accounts/...) → the
 *   same sorted double-space rendering the text table uses (w23-routine/119), so one
 *   cell reads one way on every surface. The dtype still says `set` while the
 *   value is a string, and an empty set reads `""` — returning real arrays is
 *   a three-surface contract change, still undecided.
 * - non-string arrays and any other object → their string form (fava
 *   `ObjectColumn` → `str`).
 */
function toShellCell(cell: CellValue): ShellCell {
  // A NULL stays null (w23-routine/075 option b1): REST and MCP structured results
  // carry it, so a missing payee reads differently from an empty one. GraphQL
  // `queryShell` keeps the pre-migration `""` for its generated clients; that
  // conversion lives in backend-v2's resolver, not here.
  if (cell === null || cell === undefined) return null;
  if (
    typeof cell === "string" ||
    typeof cell === "number" ||
    typeof cell === "boolean"
  ) {
    return cell;
  }
  if (Array.isArray(cell)) return formatArrayCell(cell);
  if (isInventoryCell(cell)) return heldUnits(cell);
  // Order matters: a Position also has `units`, so check it before Amount and
  // after Inventory. A bare Amount is treated as a one-position inventory.
  if (isPositionCell(cell)) return formatCellValue(cell);
  if (isAmountCell(cell)) return unitsToCurrencyMap([cell]);
  return formatCellValue(cell);
}

const DESCRIPTION_SEPARATOR = " | ";

/**
 * Stock beanquery's `description` is `' | '.join(filter(None, [payee,
 * narration]))`, so an empty payee or narration drops out: `"Shop" ""` reads
 * `Shop`, `"" "Rent"` reads `Rent`, `"" ""` reads nothing. The pinned engine
 * joins every non-NULL part, so the separator an empty part leaves sits at
 * the end (`Shop | `), at the start (` | Rent`) or alone (` | `) (w31-routine/161).
 * The query cannot spell stock's column (the engine has no CASE and no string
 * `+`), so the cell drops one separator at each end instead. A payee or
 * narration that itself begins or ends with ` | ` loses it too: the cell no
 * longer says which part it came from.
 */
function stockDescription(cell: CellValue): CellValue {
  if (typeof cell !== "string") return cell;
  let text = cell;
  if (text.startsWith(DESCRIPTION_SEPARATOR)) {
    text = text.slice(DESCRIPTION_SEPARATOR.length);
  }
  if (text.endsWith(DESCRIPTION_SEPARATOR)) {
    text = text.slice(0, -DESCRIPTION_SEPARATOR.length);
  }
  return text;
}

const ENGINE_JOINSTR_SEPARATOR = ", ";
const STOCK_JOINSTR_SEPARATOR = ",";

/**
 * Stock beanquery's `joinstr(values)` is `','.join(values)`; the pinned engine
 * joins with a hardcoded `", "`, so `joinstr(other_accounts)` read
 * `Assets:Bank:Savings, Assets:Cash` where stock and `bea` read
 * `Assets:Bank:Savings,Assets:Cash` (w31-routine/197). Only applied to a set column's
 * members, which never hold `", "`: tags and links have no spaces or commas,
 * and account names have no spaces. So the split recovers the members exactly,
 * and one engine text maps to one stock text.
 */
function stockJoinstr(cell: CellValue): CellValue {
  if (typeof cell !== "string") return cell;
  return cell.split(ENGINE_JOINSTR_SEPARATOR).join(STOCK_JOINSTR_SEPARATOR);
}

/** `joinstr(<set column>)` alone, as a lowercased SELECT item source. */
const JOINSTR_OF_COLUMN = /^joinstr\s*\(\s*([a-z_][\w$]*)\s*\)$/u;

/**
 * What a result column's SELECT item is, lowercased: the column's own name,
 * or for an alias the item it names (`description AS d` → `description`),
 * without a leading DISTINCT or ALL.
 */
function selectItemSource(
  name: string,
  heads: ReadonlyMap<string, string>,
): string {
  const normalized = name.toLowerCase();
  const head = heads.get(normalized);
  return head === undefined
    ? normalized
    : head
        .replace(/^(?:distinct|all)\s+/iu, "")
        .trim()
        .toLowerCase();
}

/**
 * How a result column's cells become stock's text, if they need to. Two items
 * qualify, bare or aliased:
 *
 * - the `description` column (w31-routine/161). An alias named `description` over
 *   anything else (`payee AS description`) does not.
 * - one `joinstr` call over a set column (w31-routine/197): `joinstr(tags)`,
 *   `JOINSTR( other_accounts ) AS o`.
 *
 * An expression over either (`upper(description)`, `length(joinstr(tags))`)
 * does not: its value is computed from the engine's text.
 */
function stockCellRewrite(
  name: string,
  heads: ReadonlyMap<string, string>,
): ((cell: CellValue) => CellValue) | undefined {
  const source = selectItemSource(name, heads);
  if (source === "description") return stockDescription;
  const joined = JOINSTR_OF_COLUMN.exec(source)?.[1];
  if (joined !== undefined && SET_COLUMNS.has(joined)) return stockJoinstr;
  return undefined;
}

function rewriteForStockString(
  kind: StockStringKind | undefined,
): ((cell: CellValue) => CellValue) | undefined {
  if (kind === "description") return stockDescription;
  if (kind === "joinstr") return stockJoinstr;
  return undefined;
}

/**
 * The result with each selected `description` and `joinstr(<set column>)`
 * cell as stock prints it, for both renderers. Prefers the positional
 * {@link StockStringPlan} (w31-routine/617) so duplicate aliases never collide;
 * falls back to name lookup only when no positional plan applies.
 */
function withStockStrings(
  result: QueryResult,
  heads: ReadonlyMap<string, string>,
  stockStrings?: StockStringPlan,
): QueryResult {
  if (stockStrings === "none") return result;
  const rewrites =
    stockStrings !== undefined && stockStrings.length === result.columns.length
      ? stockStrings.map(rewriteForStockString)
      : result.columns.map((name) => stockCellRewrite(name, heads));
  if (rewrites.every((rewrite) => rewrite === undefined)) return result;
  return {
    ...result,
    rows: result.rows.map((row) =>
      row.map((cell, index) => {
        const rewrite = rewrites[index];
        return rewrite === undefined ? cell : rewrite(cell);
      }),
    ),
  };
}

/**
 * Whether a result column's SELECT item is an Amount in stock, bare or
 * aliased (w5/1247): the `amount` of a balance, `units(position)`, `weight`,
 * `only(…)` (w31-routine/254). An Amount is one stated quantity, so its zero
 * is a value: `0 IRAUSD` reads `{"IRAUSD": "0"}`, as the text table and stock
 * print it. The cell's shape cannot say this, because the engine also
 * answers with an Amount where stock's value is an inventory
 * (`convert(sum(position), 'USD')`), and an inventory that nets to zero holds
 * nothing. Those cells, and any item the typer cannot read, keep reading as a
 * one-position inventory.
 */
function isAmountColumn(
  name: string,
  heads: ReadonlyMap<string, string>,
): boolean {
  return (
    amountKindOfSelectExpression(
      selectItemSource(name, heads),
      dtypeFromColumnName,
    ) === "Amount"
  );
}

/**
 * Map a rustledger BQL {@link QueryResult} into the `ShellQueryResult` table
 * shape the dashboard expects (columns → `types`, positional rows → `rows`).
 */
export function queryResultToShellResult(
  engineResult: QueryResult,
  aliases: ReadonlyMap<string, string> = EMPTY_ALIASES,
  heads: ReadonlyMap<string, string> = EMPTY_ALIASES,
  stockStrings?: StockStringPlan,
): ShellQueryResult {
  const result = withStockStrings(engineResult, heads, stockStrings);
  const types = result.columns.map((name, index) => ({
    name,
    dtype: classifyColumnDtype(result.rows, index, name, aliases, heads),
  }));
  const amounts = result.columns.map((name) => isAmountColumn(name, heads));
  return {
    resultType: "table",
    table: {
      types,
      rows: result.rows.map((row) =>
        row.map((cell, index) => {
          const value = withPythonDecimalContext(cell, types[index]?.dtype);
          return amounts[index] === true && isAmountCell(value)
            ? { [value.currency]: value.number }
            : toShellCell(value);
        }),
      ),
      t: "table",
    },
  };
}

/**
 * One array cell, one string, in both renderers (w23-routine/119). A set-typed cell —
 * every member a string — sorts its members and double-space-joins them, the
 * way stock beanquery prints a set, so text and structured agree; an empty set
 * reads `""`, the same as an empty value or NULL. Anything else (mixed arrays
 * hold numbers or objects, never set members) keeps fava's comma-joined form.
 */
function formatArrayCell(cell: CellValue[]): string {
  if (cell.every((item) => typeof item === "string")) {
    return [...cell].sort().join("  ");
  }
  return formatCellValue(cell);
}

function formatTextCell(cell: CellValue): string {
  if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
  if (Array.isArray(cell)) return formatArrayCell(cell);
  if (isInventoryCell(cell)) return formatInventoryText(cell);
  return formatCellValue(cell);
}

/**
 * What an inventory holds, summed per currency: the structured cell, and the
 * text table's too.
 *
 * A sale that empties a lot leaves it in the engine's inventory as a
 * zero-unit position (rustledger 0.24.0), where stock removes it: `0 VTI,
 * 3 VTI` is one lot, `3 VTI`. It is left out before the sum, so its scale does
 * not widen it (w31-routine/160). A currency whose positions net to zero is
 * left out too, so an all-zero running balance is `{}` and blank, as stock
 * shows it, not an invented `0 USD` (w23-routine/200).
 */
function heldUnits(cell: { positions: { units: AmountValue }[] }): CurrencyMap {
  return unitsToCurrencyMap(
    cell.positions
      .map((position) => position.units)
      .filter((units) => bookedNumber(units.number)?.isZero() !== true),
  );
}

/**
 * An inventory in the text table, as the structured cell reads it: each
 * currency's held units summed (w31-routine/434). Stock merges the positions
 * of a currency held without a cost, and lists each lot held at a cost with
 * that cost (`8 GLD {304.17 USD}  5 GLD {231.38 USD}`). The engine's
 * inventory cell carries each lot's units and not its cost, so listing the
 * lots printed `8 GLD, 5 GLD, 2 GLD, 2 GLD`: four bare numbers that read as
 * duplicates. The sum (`17 GLD`) is what stock prints for `units(…)` of the
 * inventory, and what Fava reads. Currencies are listed in stock's order, A
 * to Z by code point, not the engine's, which follows the order the rows'
 * postings came in: a yearly income column read `USD, VACHR, IRAUSD` for one
 * year and `IRAUSD, USD, VACHR` for the next (w3-routine/672).
 */
function formatInventoryText(cell: {
  positions: { units: AmountValue }[];
}): string {
  return heldAmounts(cell)
    .map(({ number, currency }) => `${number} ${currency}`)
    .join(", ");
}

function heldAmounts(cell: {
  positions: { units: AmountValue }[];
}): AmountValue[] {
  const units = heldUnits(cell);
  return Object.keys(units)
    .sort()
    .map((currency) => ({ number: units[currency], currency }));
}

function alignDecimalColumn(values: string[]): string[] {
  const parts = values.map((value) => {
    const match = /^([+-]?)(\d*)(?:\.(\d*))?$/u.exec(value);
    if (!match) return null;
    return {
      integralWidth: match[1].length + Math.max(1, match[2].length),
      fractionalWidth: match[3]?.length ?? 0,
    };
  });
  if (parts.some((part) => part === null)) return values;

  const integralWidth = Math.max(
    0,
    ...parts.map((part) => part?.integralWidth ?? 0),
  );
  const fractionalWidth = Math.max(
    0,
    ...parts.map((part) => part?.fractionalWidth ?? 0),
  );
  const width = integralWidth + (fractionalWidth > 0 ? fractionalWidth + 1 : 0);

  return values.map((value, index) => {
    const part = parts[index];
    if (part === null) return value;
    return `${" ".repeat(integralWidth - part.integralWidth)}${value}`.padEnd(
      width,
    );
  });
}

const PLAIN_NUMBER_RE = /^([+-]?)(\d+)(\.\d*)?$/u;

/**
 * Numbers placed as beancount's dot-aligned formatter places them in
 * beanquery's amount columns (`DisplayContext.build(Align.DOT)`): a column for
 * the sign, kept even when nothing is negative, then the widest integer part
 * and the widest fraction, so every decimal point lines up. Stock first
 * rounds each number to the ledger's display precision; the engine's digits
 * are kept here, and a shorter fraction is padded with spaces, as both print
 * a Decimal column. `undefined` when a number is not plain decimal text.
 */
function dotAligned(
  numbers: string[],
): ((number: string) => string) | undefined {
  const parts = new Map<string, RegExpExecArray>();
  for (const number of numbers) {
    const match = PLAIN_NUMBER_RE.exec(number);
    if (match === null) return undefined;
    parts.set(number, match);
  }
  const matches = [...parts.values()];
  const head = 1 + Math.max(1, ...matches.map((match) => match[2].length));
  const tail = Math.max(0, ...matches.map((match) => match[3]?.length ?? 0));
  return (number) => {
    const match = parts.get(number);
    if (match === undefined) return number;
    const [, sign, digits, fraction = ""] = match;
    return padEnd(padStart(sign + digits, head) + fraction, head + tail);
  };
}

/**
 * An Amount, Position or Inventory column as stock lays it out (beanquery
 * 0.2 `AmountRenderer`, `PositionRenderer`, `InventoryRenderer`,
 * w31-routine/658): every number on the column's decimal point, then its
 * currency, padded to the column's widest, so a lot's cost lines up too. A
 * lot keeps its cost as Beancount writes it, date and label included, where
 * stock prints the cost alone (w23-routine/015). `undefined` for any other
 * column, for one whose numbers are not plain decimal text, and for an
 * inventory column with a cell that holds two currencies, which keep their
 * unaligned text: stock gives each currency a sub-column of its own, and the
 * text joins them with `, ` (the ledger README's "BQL inventory text").
 */
function amountColumnText(cells: CellValue[]): string[] | undefined {
  // The one amount each cell shows, with a lot's cost; null when blank.
  const lots: ({ units: AmountValue; cost?: CostValue } | null)[] = [];
  for (const cell of cells) {
    if (cell === null || cell === undefined) {
      lots.push(null);
    } else if (isInventoryCell(cell)) {
      const held = heldAmounts(cell);
      if (held.length > 1) return undefined;
      lots.push(held.length === 1 ? { units: held[0] } : null);
    } else if (isPositionCell(cell)) {
      lots.push(cell);
    } else if (isAmountCell(cell)) {
      lots.push({ units: cell });
    } else {
      return undefined;
    }
  }
  const units = lots.flatMap((lot) => (lot === null ? [] : [lot.units]));
  if (units.length === 0) return undefined;
  const field = dotAligned(units.map(({ number }) => number));
  if (field === undefined) return undefined;
  const currencyWidth = Math.max(
    ...units.map(({ currency }) => codePoints(currency)),
  );
  const texts = lots.map((lot) => {
    if (lot === null) return "";
    const { number, currency } = lot.units;
    const amount = `${field(number)} ${padEnd(currency, currencyWidth)}`;
    return lot.cost ? `${amount} {${formatLotCost(lot.cost)}}` : amount;
  });
  const width = Math.max(...texts.map(codePoints));
  return texts.map((text) => padEnd(text, width));
}

/**
 * Render a BQL result using beanquery 0.2's default text-table conventions:
 * empty result sets produce no text, headers are centered over columns as
 * Python's `str.center` centers them, in columns sized to the wider of header
 * and values (w23-routine/138 — never cut to the data width), numeric columns
 * are right-aligned, amounts, positions and inventories are laid out on the
 * decimal point as stock lays them out (w31-routine/658), booleans are
 * upper-case, and set values use the renderer's two-space separator.
 * A newline inside a column name flattens to a space: values may span
 * lines, but a header must stay on one. Widths count code points, as stock's
 * `len()` does, so an emoji is one column (w31-routine/657).
 */
export function queryResultToText(
  engineResult: QueryResult,
  aliases: ReadonlyMap<string, string> = EMPTY_ALIASES,
  heads: ReadonlyMap<string, string> = EMPTY_ALIASES,
  stockStrings?: StockStringPlan,
): string {
  const result = withStockStrings(engineResult, heads, stockStrings);
  if (result.columns.length === 0 || result.rows.length === 0) return "";

  const headers = result.columns.map((name) =>
    name.replace(/\r\n|\r|\n/g, " "),
  );
  const columns = result.columns.map((name, index) => {
    const dtype = classifyColumnDtype(result.rows, index, name, aliases, heads);
    const cells = result.rows.map((row) =>
      withPythonDecimalContext(row[index], dtype),
    );
    const amounts = amountColumnText(cells);
    const values =
      amounts ??
      (dtype === "Decimal"
        ? alignDecimalColumn(cells.map(formatTextCell))
        : cells.map(formatTextCell));
    return {
      values,
      width: Math.max(
        1,
        codePoints(headers[index] ?? ""),
        dtype === "date" ? 10 : 0,
        ...values.map(codePoints),
      ),
      rightAligned:
        amounts !== undefined || dtype === "Decimal" || dtype === "int",
    };
  });
  const widths = columns.map((column) => column.width);
  const header = headers
    .map((name, index) => center(name, widths[index]))
    .join("  ");
  const separator = widths.map((width) => "-".repeat(width)).join("  ");
  const rows = result.rows.map((_, rowIndex) =>
    columns
      .map((column) => {
        const value = column.values[rowIndex];
        return column.rightAligned
          ? padStart(value, column.width)
          : padEnd(value, column.width);
      })
      .join("  "),
  );
  return [header, separator, ...rows].join("\n") + "\n";
}
