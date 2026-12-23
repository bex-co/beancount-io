/**
 * Stock beanquery 0.2.0's columns for each table the engine knows, dumped
 * from `beanquery/sources/beancount.py`. `options` is absent: the engine has
 * no such table. Read by `bql-tokens.ts`, `string-output.ts` and
 * `unresolved-name-guard.ts`; the quoted column guard that first read them
 * went with 0.25, which resolves a quoted column as stock does (w6/m14).
 */
/**
 * Filter-opening words that never name a table: `FROM NOT flag = '!'`,
 * `FROM TRUE AND …`, `FROM FALSE OR …`, `FROM NULL IS NULL`.
 */
export const FROM_FILTER_WORDS: ReadonlySet<string> = new Set([
  "not",
  "true",
  "false",
  "null",
]);

export const TABLE_COLUMNS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    entries: [
      "accounts",
      "date",
      "day",
      "description",
      "filename",
      "flag",
      "id",
      "lineno",
      "links",
      "meta",
      "month",
      "narration",
      "payee",
      "tags",
      "type",
      "year",
    ],
    postings: [
      "account",
      "accounts",
      "balance",
      "cost_currency",
      "cost_date",
      "cost_label",
      "cost_number",
      "currency",
      "date",
      "day",
      "description",
      "entry",
      "filename",
      "flag",
      "id",
      "lineno",
      "links",
      "location",
      "meta",
      "month",
      "narration",
      "number",
      "other_accounts",
      "payee",
      "position",
      "posting_flag",
      "price",
      "tags",
      "type",
      "weight",
      "year",
    ],
    balances: ["account", "amount", "date", "discrepancy", "meta", "tolerance"],
    prices: ["amount", "currency", "date", "meta"],
    commodities: ["date", "meta", "name"],
    accounts: ["account", "close", "open"],
    events: ["date", "description", "meta", "type"],
    notes: ["account", "comment", "date", "links", "meta", "tags"],
    documents: ["account", "date", "filename", "links", "meta", "tags"],
    transactions: [
      "accounts",
      "date",
      "flag",
      "links",
      "meta",
      "narration",
      "payee",
      "tags",
    ],
  }).map(([table, columns]) => [table, new Set(columns)] as const),
);

/** Every column of any table above: a double-quoted name the engine reads as a column. */
export const ANY_TABLE_COLUMN: ReadonlySet<string> = new Set(
  [...TABLE_COLUMNS.values()].flatMap((columns) => [...columns]),
);
