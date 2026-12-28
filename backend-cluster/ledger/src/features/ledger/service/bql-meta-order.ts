import type { CellValue, DirectiveJson, QueryResult } from "@rustledger/wasm";
import { callSpans } from "@/foundation/rustledger/bql-call-args";
import { ordered, userKeys } from "@/foundation/rustledger/meta-order";
import type { SelectAliasInfo } from "./bql-select-aliases";
import { isMetaColumn } from "./ledger-shell-mappers";

/**
 * One order the source writes a key set in, and the values of each entry or
 * posting that writes it that way.
 */
type WrittenForm = { sequence: string; order: string[]; values: Set<string> };

/** Every multi-key metadata set the parse holds, by its keys A to Z. */
type WrittenOrders = Map<string, WrittenForm[]>;

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The keys stock's meta dict leads with. Since 0.25 the engine's meta cells
 * carry them too (w6/m14): anywhere in an entry's dict, whose order is a hash
 * map's, and always first in the postings `meta` text. The source writes
 * neither, so the rest are placed as written.
 */
const LEADING_KEYS: readonly string[] = ["filename", "lineno"];

const writtenKeys = (keys: readonly string[]) =>
  keys.filter((key) => !LEADING_KEYS.includes(key));

/**
 * A metadata value as text, the same from the parse, from an entries dict cell
 * and from a postings text piece: the parse holds `3` as `"3"` where the cell
 * holds the number, and the text writes NULL as `None`.
 */
function valueText(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (typeof value !== "object") return String(value);
  const { number, currency } = value as {
    number?: unknown;
    currency?: unknown;
  };
  return typeof number === "string" && typeof currency === "string"
    ? `${number} ${currency}`
    : JSON.stringify(value);
}

const valuesOf = (keys: readonly string[], valueOf: (key: string) => unknown) =>
  JSON.stringify(keys.map((key) => valueText(valueOf(key))));

const writtenOrdersCache = new WeakMap<
  readonly DirectiveJson[],
  WrittenOrders
>();

/**
 * The key orders of every entry's and posting's metadata. The parse put them
 * in source order (`orderMetaAsWritten`, w21/778); the snapshot is cached and
 * frozen, so the index is built once per parse.
 */
function writtenOrdersOf(directives: readonly DirectiveJson[]): WrittenOrders {
  const cached = writtenOrdersCache.get(directives);
  if (cached !== undefined) return cached;
  const orders: WrittenOrders = new Map();
  const add = (meta: Record<string, unknown> | undefined) => {
    const order = writtenKeys(userKeys(meta));
    if (order.length < 2) return;
    const keys = [...order].sort(byName);
    const forms = orders.get(keys.join(" ")) ?? [];
    if (forms.length === 0) orders.set(keys.join(" "), forms);
    const sequence = order.join(" ");
    let form = forms.find((candidate) => candidate.sequence === sequence);
    if (form === undefined) {
      form = { sequence, order, values: new Set() };
      forms.push(form);
    }
    form.values.add(valuesOf(keys, (key) => meta![key]));
  };
  for (const directive of directives) {
    add(directive.meta);
    if (directive.type === "transaction") {
      for (const posting of directive.postings) add(posting.meta);
    }
  }
  writtenOrdersCache.set(directives, orders);
  return orders;
}

/**
 * The order the source writes a cell's keys in: the one order every entry and
 * posting with exactly these keys writes, or else the one order of those whose
 * values the cell's match. `undefined` when neither places the cell.
 */
function writtenOrder(
  keys: readonly string[],
  valueOf: (key: string) => unknown,
  orders: WrittenOrders,
): readonly string[] | undefined {
  const sorted = [...keys].sort(byName);
  const forms = orders.get(sorted.join(" ")) ?? [];
  if (forms.length === 1) return forms[0]!.order;
  const values = valuesOf(sorted, valueOf);
  const placed = forms.filter((form) => form.values.has(values));
  return placed.length === 1 ? placed[0]!.order : undefined;
}

/**
 * A cell that lists keys: a dict, but not an Amount, Position or Inventory,
 * which every renderer reads by field.
 */
function keyedCell(cell: CellValue): Record<string, CellValue> | undefined {
  if (typeof cell !== "object" || cell === null || Array.isArray(cell)) {
    return undefined;
  }
  const valueCell =
    ("number" in cell && "currency" in cell) ||
    "units" in cell ||
    "positions" in cell;
  return valueCell ? undefined : (cell as Record<string, CellValue>);
}

const PIECE_KEY = /([a-z][A-Za-z0-9_-]*): /y;

/**
 * The `key: value` pieces of the postings `meta` text the engine writes
 * (`step1: "a", step3: "c"`), or `undefined` when the text does not split into
 * them. A string value is quoted with backslash escapes, so its `, ` never
 * splits; no other value (number, date, boolean, amount, account, currency,
 * tag, `None`) holds one.
 */
function metaPieces(text: string): Map<string, string> | undefined {
  const pieces = new Map<string, string>();
  let at = 0;
  while (at < text.length) {
    PIECE_KEY.lastIndex = at;
    const key = PIECE_KEY.exec(text)?.[1];
    if (key === undefined || pieces.has(key)) return undefined;
    const start = PIECE_KEY.lastIndex;
    let end: number;
    if (text[start] === '"') {
      end = start + 1;
      while (end < text.length && text[end] !== '"') {
        end += text[end] === "\\" ? 2 : 1;
      }
      if (end >= text.length) return undefined;
      end += 1;
    } else {
      end = text.indexOf(", ", start);
      if (end === -1) end = text.length;
    }
    pieces.set(key, text.slice(start, end));
    if (end === text.length) return pieces;
    if (!text.startsWith(", ", end)) return undefined;
    at = end + 2;
  }
  return undefined;
}

/** A text piece's value as {@link valueText} writes the parse's. */
function pieceValue(text: string): string {
  if (text.startsWith('"')) {
    try {
      return String(JSON.parse(text));
    } catch {
      return text;
    }
  }
  // A tag value: the parse holds `#foo` as `foo`.
  return text.startsWith("#") ? text.slice(1) : text;
}

function orderedMetaText(text: string, orders: WrittenOrders): string {
  const pieces = metaPieces(text);
  if (pieces === undefined || pieces.size < 2) return text;
  const keys = writtenKeys([...pieces.keys()]);
  const order =
    keys.length > 1
      ? writtenOrder(keys, (key) => pieceValue(pieces.get(key)!), orders)
      : undefined;
  return Object.entries(
    ordered(Object.fromEntries(pieces), [...LEADING_KEYS, ...(order ?? [])]),
  )
    .map(([key, value]) => `${key}: ${value}`)
    .join(", ");
}

function orderedCell(
  cell: CellValue,
  metaColumn: boolean,
  orders: WrittenOrders,
): CellValue {
  if (typeof cell === "string") {
    return metaColumn ? orderedMetaText(cell, orders) : cell;
  }
  const record = keyedCell(cell);
  if (record === undefined) return cell;
  const keys = Object.keys(record);
  const own = writtenKeys(keys);
  const order =
    own.length > 1
      ? writtenOrder(own, (key) => record[key], orders)
      : undefined;
  const values = Object.fromEntries(
    keys.map((key) => [key, orderedCell(record[key] ?? null, false, orders)]),
  );
  return ordered(values, [...LEADING_KEYS, ...(order ?? [])]);
}

/**
 * Whether a SELECT item reads a commodity's whole metadata:
 * `commodity_meta(currency)` or its `currency_meta` spelling, one argument
 * (w31-routine/435). Stock returns the directive's meta dict, its keys as
 * written; the engine writes it as the postings `meta` text, `key: value, …`,
 * in hash order. The two-argument form reads one value.
 */
function readsCommodityMeta(item: string): boolean {
  const text = item.trim().replace(/^(?:distinct|all)\s+/iu, "");
  return ["commodity_meta", "currency_meta"].some((name) =>
    // The call is the whole item, and it takes one argument.
    callSpans(text, name).some(
      ({ start, args }) =>
        start === 0 &&
        args.at(-1)?.end === text.length - 1 &&
        args.length === 1,
    ),
  );
}

/**
 * Whether a column holds metadata as `key: value, …` text: the postings
 * `meta` column, bare or aliased, or a one-argument `commodity_meta(…)`,
 * named for its call or aliased.
 */
function isMetaTextColumn(
  name: string,
  { roots, heads }: SelectAliasInfo,
): boolean {
  if (isMetaColumn(name, roots)) return true;
  const head = heads.get(name.toLowerCase());
  return readsCommodityMeta(head ?? name);
}

/** Whether a cell lists keys whose order the engine chose. */
function unordered(cell: CellValue, metaColumn: boolean): boolean {
  if (typeof cell === "string") return metaColumn && cell.includes(", ");
  const values = Object.values(keyedCell(cell) ?? {});
  return values.length > 1 || values.some((value) => unordered(value, false));
}

/**
 * The result with every metadata cell's keys in the order the source writes
 * them, as stock beanquery and the Journal (w21/778) list them. The engine's
 * meta is a hash map, so the same query listed a commodity's `export, name,
 * price` in another order on every run, and two entries that write their
 * keys alike came back in different orders in one result (w5/1246). A cell
 * carries no entry identity, so it takes the order every entry with its keys
 * writes, or the order of the entry its values match; one neither places,
 * and every other object (the `entry` column), lists its keys by name. The
 * postings `meta` text, and the same text `commodity_meta(currency)` reads
 * (w31-routine/435), is reordered piece by piece. rustledger keeps source
 * order since rustledger/rustledger#2835 but its system tables still sort
 * (rustledger/rustledger#3232); drop this once the pinned engine lists them
 * as written. The parse is read only when a cell needs it.
 */
export async function withMetaAsWritten(
  result: QueryResult,
  aliases: SelectAliasInfo,
  directives: () => Promise<readonly DirectiveJson[]>,
): Promise<QueryResult> {
  const metaColumns = result.columns.map((name) =>
    isMetaTextColumn(name, aliases),
  );
  const needed = result.rows.some((row) =>
    row.some((cell, index) => unordered(cell, metaColumns[index] === true)),
  );
  if (!needed) return result;
  const orders = writtenOrdersOf(await directives());
  return {
    ...result,
    rows: result.rows.map((row) =>
      row.map((cell, index) =>
        orderedCell(cell, metaColumns[index] === true, orders),
      ),
    ),
  };
}
