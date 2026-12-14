import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  TypedValueJson,
} from "@rustledger/wasm";
import { unescapeStringLiteral } from "./custom-strings";
import {
  locateCustomEntries,
  parseFavaOptions,
  type CustomDirective,
  type CustomEntryKey,
} from "./fava-options";
import type { FiscalYearEnd } from "./fiscal-year";
import { isFavaInterval } from "./interval-series";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { withStockLines } from "./stock-lines";

/**
 * Fava 1.31's budget errors (`fava/core/budgets.py`, `parse_budgets`), which
 * it lists among the ledger's errors and for which it ignores the budget.
 * Stock `bean-check` reads no `custom` value, and the engine's own budget
 * check (`E11001`) is a warning by another rule: it refuses `"fiscal_year"`
 * on a ledger whose year ends 06-30, which Fava reads, and passes a fourth
 * value, which Fava refuses. So a budget Fava ignores (`"montly"`,
 * `"biweekly"`, `300` with no currency) previewed clean on every write and
 * no check named it afterwards (w31-routine/449). The engine's warning stays
 * hidden, as every warning is.
 */

/**
 * msgspec's name for the type of a `custom` value as Fava hands it over
 * (`v.value`): a string or an account is a `str`, a number a `Decimal`, an
 * amount an `Amount` tuple. The engine tags an integer `int`.
 */
const MSGSPEC_TYPES: Readonly<Record<string, string>> = {
  string: "str",
  account: "str",
  date: "date",
  number: "decimal",
  int: "decimal",
  bool: "bool",
  amount: "array",
  null: "null",
};

const msgspecType = (value: TypedValueJson): string =>
  MSGSPEC_TYPES[value.type] ?? "str";

/** What `_parse_budget` converts the values to: `tuple[str, str, Amount]`. */
const BUDGET_SHAPE = ["str", "str", "array"] as const;

/**
 * Why Fava 1.31's `_parse_budget` refuses a budget with these values, in
 * its words, or `undefined` when it reads one. The values must be exactly an
 * account or string, a string and an amount (msgspec's `Expected …` text,
 * the first mismatch in order), and the interval one `get_interval` finds
 * under the ledger's fiscal year end. A budget with no value at all is the
 * empty tuple: Fava 1.31 fails to load such a ledger.
 */
function favaBudgetFault(
  values: readonly TypedValueJson[] | null | undefined,
  fye: FiscalYearEnd,
): string | undefined {
  const given = values ?? [];
  if (given.length !== BUDGET_SHAPE.length) {
    return `Expected \`array\` of length ${BUDGET_SHAPE.length}, got ${given.length}`;
  }
  for (const [index, expected] of BUDGET_SHAPE.entries()) {
    const got = msgspecType(given[index]!);
    if (got !== expected) {
      return `Expected \`${expected}\`, got \`${got}\` - at \`$[${index}]\``;
    }
  }
  return isFavaInterval(String(given[1]!.value), fye)
    ? undefined
    : "Invalid interval for budget entry";
}

/**
 * A `custom` header as written: `<date> custom "<type>"`, then the rest of
 * its line (with or without spaces after the date or before `"<type>"`,
 * w31-routine/551, w31-routine/568).
 */
const WRITTEN_CUSTOM = withStockLines(
  new RegExp(
    String.raw`^(${SOURCE_DATE})[ \t\r]*custom[ \t\r]*"((?:[^"\\]|\\.)*)"([^\n]*)`,
    "u",
  ),
);

/** Where a written value ends: at a blank, a quote, a comment or the line's end. */
const VALUE_END = String.raw`(?=[ \t\r";]|$)`;

/**
 * A number as written, with its signs and parentheses, and an expression of
 * them (`(2 + 3)`, `7 -5`), each blank on one side of a sign only.
 */
const NUMBER = String.raw`[ \t]*(?:[-+(][ \t]*)*(?:\d[\d,]*(?:\.\d*)?|\.\d+)[ \t]*(?:\)[ \t]*)*`;
const EXPRESSION = String.raw`${NUMBER}(?:[-+*/]${NUMBER})*`;

const amountKind = (currency: string) => `amount\u0000${currency}`;
const NUMBER_KIND = "number";
/** A value the scan below cannot read: no entry's key holds it. */
const UNREAD = "unread";

/**
 * The values a header's text names, each as {@link valueKind} names the
 * engine's: a string with its text, a date, a bool, an account, an amount
 * with its currency, a number.
 */
const WRITTEN_VALUES: ReadonlyArray<
  readonly [RegExp, (match: RegExpExecArray) => string]
> = [
  [
    withStockLines(/^"((?:[^"\\]|\\.)*)"/u),
    (match) => `string\u0000${unescapeStringLiteral(match[1]!)}`,
  ],
  [
    new RegExp(String.raw`^${SOURCE_DATE}${VALUE_END}`, "u"),
    (match) => `date\u0000${sourceDateOf(match[0])}`,
  ],
  [
    new RegExp(String.raw`^(?:TRUE|FALSE)${VALUE_END}`, "u"),
    (match) => `bool\u0000${match[0] === "TRUE"}`,
  ],
  [/^[^\s";]*:[^\s";]*/u, (match) => `account\u0000${match[0]}`],
  [
    new RegExp(
      String.raw`^${EXPRESSION}(?!(?:TRUE|FALSE|NULL)${VALUE_END})([A-Z][A-Z0-9'._-]*)${VALUE_END}`,
      "u",
    ),
    (match) => amountKind(match[1]!),
  ],
  [new RegExp(String.raw`^${EXPRESSION}`, "u"), () => NUMBER_KIND],
];

/** An engine value as {@link WRITTEN_VALUES} names a written one. */
function valueKind(value: TypedValueJson): string {
  switch (value.type) {
    case "string":
    case "account":
    case "date":
      return `${value.type}\u0000${value.value}`;
    case "bool":
      return `bool\u0000${value.value}`;
    case "amount":
      return amountKind(value.value.currency);
    default:
      return NUMBER_KIND;
  }
}

/** The kind and the length of the value `text` starts with, if one is read. */
function readValue(text: string): [string, number] | undefined {
  for (const [pattern, kind] of WRITTEN_VALUES) {
    const match = pattern.exec(text);
    if (match !== null) return [kind(match), match[0].length];
  }
  return undefined;
}

/**
 * A budget header's date and the kinds of the values it writes, as
 * {@link WRITTEN_VALUES} reads them, up to one it cannot read; `undefined`
 * for any other block.
 */
function writtenBudget(
  text: string,
): { date: string; kinds: string[] } | undefined {
  const header = WRITTEN_CUSTOM.exec(text);
  if (header === null) return undefined;
  if (unescapeStringLiteral(header[2]!) !== "budget") return undefined;
  const kinds: string[] = [];
  let rest = header[3]!.replace(/^[ \t\r]+/u, "");
  while (rest !== "" && !rest.startsWith(";")) {
    const read = readValue(rest);
    kinds.push(read?.[0] ?? UNREAD);
    if (read === undefined) break;
    rest = rest.slice(read[1]).replace(/^[ \t\r]+/u, "");
  }
  return { date: sourceDateOf(header[1]!)!, kinds };
}

/** A budget's key: its date and the kinds of its first `told` values. */
const keyOf = (date: string, kinds: readonly string[], told: number) =>
  [date, ...kinds.slice(0, told)].join("\u0001");

/**
 * How a budget is paired with its header: by its date and its three values,
 * then by fewer of them, and last by its date alone, for one the text is read
 * otherwise than the engine reads it. The stream holds a day's entries in
 * Beancount's order, by line, or in the engine's, file by file, where a line
 * of that day was refused, so a day's budgets are told apart by what they
 * hold.
 */
const BUDGET_KEYS: readonly CustomEntryKey[] = [3, 2, 1, 0].map((told) => ({
  written: (text) => {
    const header = writtenBudget(text);
    return header && keyOf(header.date, header.kinds, told);
  },
  entry: (entry) =>
    keyOf(entry.date, (entry.values ?? []).map(valueKind), told),
}));

const BUDGET_ERROR_PREFIX = "Failed to parse budget entry: ";

/**
 * The budget errors Fava 1.31 lists among the ledger's (its
 * `budgets.errors`): `Failed to parse budget entry: <reason>` at the line of
 * each `custom "budget"` entry `_parse_budget` refuses, under the year end
 * the ledger's `fiscal-year-end` gives Fava. So `checkLedger`, the errors
 * reads and every write's preview name one, and a write that adds one is
 * refused unless `allowInvalid`, while one the ledger already has blocks
 * none (w31-routine/449). `files` is the source as the engine read it, each
 * directive stock's parser drops blank, so no refused line takes a budget's
 * place.
 */
export function favaBudgetErrors(
  directives: DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const budgets = directives.filter(
    (directive): directive is CustomDirective =>
      directive.type === "custom" && directive.custom_type === "budget",
  );
  if (budgets.length === 0) return [];
  const fye = parseFavaOptions(directives).fiscal_year_end;
  const faults = budgets.map((entry) => favaBudgetFault(entry.values, fye));
  if (faults.every((fault) => fault === undefined)) return [];
  const places = locateCustomEntries(budgets, files, entryPoint, BUDGET_KEYS);
  return faults.flatMap((fault, index) => {
    if (fault === undefined) return [];
    const at = places[index];
    return [
      {
        message: `${BUDGET_ERROR_PREFIX}${fault}`,
        code: "FAVA_BUDGET",
        phase: "validate",
        hint: null,
        file: at?.file ?? null,
        line: at?.line ?? null,
        column: at === undefined ? null : 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ];
  });
}
