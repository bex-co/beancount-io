import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";

/**
 * A localized query-error message: an i18n key plus its interpolation values.
 */
export interface QueryErrorFeedback {
  key: string;
  params?: Record<string, string | number>;
}

/**
 * The engine's unknown-column diagnostic, as the ledger service forwards it
 * inside a BAD_USER_INPUT error: `… column 'nonexistent_column' not found`.
 * Only a plain BQL identifier is captured, so arbitrary server text can never
 * reach the page through the interpolated value.
 */
const UNKNOWN_COLUMN_PATTERN =
  /\bcolumn '([\p{L}_][\p{L}\p{M}\p{N}_.]{0,63})' not found\b/u;

const STORED_QUERY_NOT_FOUND = /^Query '([\s\S]*)' not found\.$/;
const STORED_QUERY_NAMES_PREFIX = "run needs a stored query name: ";
const STORED_QUERY_ERRORS = new Map([
  ["This ledger has no stored queries.", "bql.errors.noStoredQueries"],
  ["run accepts one stored query name.", "bql.errors.storedQueryOneName"],
  [
    "Close the quote in the stored query name.",
    "bql.errors.storedQueryMalformedName",
  ],
  [
    "Complete the escape in the stored query name.",
    "bql.errors.storedQueryMalformedName",
  ],
]);

/**
 * A syntax-error token the page may quote: short and free of angle brackets
 * and quotes, so it cannot carry arbitrary server text, or one lone quote
 * character (`SELECT 'a' 'b'` fails at its second `'`, w5/1239).
 */
const TOKEN = String.raw`([A-Za-z0-9_.,;()*=!~+#-]{1,32}|['"])`;

/**
 * The engine's parser diagnostic: `… syntax error at position 16: unexpected
 * token 'FROM'`. The position is a 0-based UTF-8 byte offset.
 */
const SYNTAX_ERROR_PATTERN = new RegExp(
  String.raw`\bsyntax error at position (\d{1,6}): unexpected token '${TOKEN}'(?!\S)`,
);

/**
 * The current parser's form: `… syntax error at position 26: found ')'
 * expected …`. Its position is a 0-based UTF-8 byte offset into the query
 * (30 for the `)` after `'日本'`), and the expected-token list is never
 * shown. The token rules match the legacy form's.
 */
const FOUND_TOKEN_PATTERN = new RegExp(
  String.raw`\bsyntax error at position (\d{1,6}): found '${TOKEN}' expected\b`,
);

const BQL_QUOTE_PATTERN =
  /\bBQL (string has no closing quote|uses a typographic quote) \(U\+(0022|0027|00AB|00BB|201[89ACDE])\) at byte (\d{1,6})\./;

const RUN_COMMAND_PATTERN = /^\s*\.?run\s/i;

/**
 * The engine's refusal of a column that is neither grouped nor aggregated:
 * `Bare column "position" is not grouped and not aggregated: …`.
 */
const UNGROUPED_COLUMN_PATTERN =
  /\bBare column "([A-Za-z_][A-Za-z0-9_.]{0,63})" is not grouped and not aggregated\b/;

/** `… no function matches "NOSUCHFN"`; the engine upper-cases the name. */
const UNKNOWN_FUNCTION_PATTERN =
  /\bno function matches "([A-Za-z_][A-Za-z0-9_]{0,63})"(?!\S)/;

/** `… table '#nosuchtable' does not exist. Available system tables: …` */
const UNKNOWN_TABLE_PATTERN =
  /\btable '(#?[A-Za-z_][A-Za-z0-9_]{0,63})' does not exist\b/;

/** `… invalid arguments for function LENGTH: expected 1 argument(s), got 2` */
const ARGUMENT_COUNT_PATTERN =
  /\binvalid arguments for function ([A-Za-z_][A-Za-z0-9_]{0,63}): expected (\d{1,3}) argument\(s\), got (\d{1,3})\b/;

/** `… type error: EMPTY expects an inventory`; its detail is never shown. */
const TYPE_ERROR_PATTERN = /\btype error:/;

/**
 * The ledger's refusals of stock BQL it cannot run faithfully, which name the
 * replacement; the page showed only "information provided is invalid"
 * (w2/126). A malformed `~` pattern also arrives as a `type error:`, so it is
 * matched first.
 */
const INVALID_REGEX_PATTERN = /\btype error: invalid regex:/;
const DATE_ARITHMETIC_PATTERN =
  /\bDate arithmetic with \+ and - is not supported by this query engine\b/;
const STRING_CONCAT_PATTERN =
  /\bString concatenation with \+ is not supported by this query engine\b/;
const ID_COLUMN_PATTERN =
  /\bThe `id` column is not supported by this query engine\b/;

/**
 * The rest of the ledger's refusals (w5/1239), matched on the stable start of
 * each. Only a validated column or function name is captured.
 */
const AT_VALUE_PATTERN =
  /\b(BALANCES|JOURNAL) … AT value is not supported by this query engine\b/;
const QUOTED_COLUMN_PATTERN =
  /\bQuoted identifiers are not supported by this query engine outside FROM: "([A-Za-z_][A-Za-z0-9_]{0,63})" reads as\b/;
/**
 * The string-size limit (w31-routine/386). Like every query-size limit it
 * arrives behind `Query refused:` alone from the request thread or after
 * `Invalid BQL query:` from the worker; no count is ever shown.
 */
const CALL_BYTES_PATTERN =
  /\bQuery refused: its ([a-z_][a-z0-9_]{0,31})\(\) at position \d{1,7} can build a string\b/;
/**
 * The `FROM … CLEAR` refusal names the ledger's own income and expenses roots
 * in its stand-in (w31-routine/441). Only a name `option "name_income"` could
 * take is captured; without one the stand-in reads Beancount's defaults.
 */
const ROOT_NAME = String.raw`(\p{Lu}[\p{L}\p{Nd}-]{0,63})`;
const CLEAR_SCOPE_PATTERN = new RegExp(
  String.raw`\bCLEAR is not supported by this query engine\b(?:.*? WHERE account ~ '\^\(${ROOT_NAME}\|${ROOT_NAME}\):')?`,
  "su",
);

/** The engine's own words for these stay in the query language. */
const BQL_TOKENS = {
  groupBy: "GROUP BY",
  count: "count()",
  sum: "sum()",
  first: "first()",
  accounts: "#accounts",
  prices: "#prices",
};

/** What each statement's `AT value` is written as on this engine. */
const AT_VALUE_REPLACEMENTS = {
  BALANCES: "SELECT account, sum(value(position)) GROUP BY account",
  JOURNAL:
    "SELECT date, account, value(position), value(balance) WHERE account ~ '…'",
};

/** Refusals whose feedback takes nothing from the message: BQL spellings only. */
const FIXED_REFUSALS: [RegExp, QueryErrorFeedback][] = [
  [
    /\bThis engine rejects a NULL argument here\b/,
    {
      key: "bql.errors.nullFunctionArgument",
      params: { nullValue: "NULL", where: "WHERE payee IS NOT NULL" },
    },
  ],
  [
    /\bThis engine negates numbers and amounts, not inventories\b/,
    {
      key: "bql.errors.negateInventory",
      params: {
        units: "sum(neg(units(position)))",
        numbers: "neg(sum(number))",
      },
    },
  ],
  [
    /\bThis engine filters an inventory, not a position\b/,
    {
      key: "bql.errors.filterPositionCurrency",
      params: { inventory: "filter_currency(sum(position), 'USD')" },
    },
  ],
  [
    /\bBALANCES with a FROM window fails on this engine\b/,
    {
      key: "bql.errors.balancesWindowLots",
      params: {
        balances: "BALANCES FROM",
        postings: "SELECT account, sum(position) FROM … GROUP BY account",
      },
    },
  ],
  [
    /\bThis engine (?:cannot|does not) apply PRINT FROM\b/,
    {
      key: "bql.errors.printFrom",
      params: {
        printFrom: "PRINT FROM",
        print: "PRINT",
        select: "SELECT … FROM entries WHERE …",
      },
    },
  ],
  [
    /\bMixed-type comparison \([^)]{1,80}\) is not supported by this query engine\b/,
    {
      key: "bql.errors.mixedComparison",
      params: { date: "date('…')", number: "3000" },
    },
  ],
  [
    /\bSELECT \* AS <alias> is not supported by this query engine\b/,
    {
      key: "bql.errors.starAlias",
      params: { starAlias: "SELECT * AS", star: "SELECT *" },
    },
  ],
  [
    /\bComparing composite BQL values \([^)]{1,120}\) with = or != is not supported by this query engine\b/,
    { key: "bql.errors.compositeComparison" },
  ],
  [
    // An inventory column by name; a set or computed inventory in stock's words.
    /\bGrouping by the inventory column [A-Za-z_]\w{0,63} is not supported by this query engine\b|\bGROUP-BY a non-hashable type is not supported:/,
    {
      key: "bql.errors.inventoryGroupBy",
      params: {
        groupBy: BQL_TOKENS.groupBy,
        distinct: "SELECT DISTINCT",
        column: "account",
      },
    },
  ],
  // The query-size limits (w31-routine/382–385).
  [
    /\bQuery refused: ORDER BY looks up each of its [\d,]{1,16} keys\b/,
    { key: "bql.errors.orderByLookups", params: { orderBy: "ORDER BY" } },
  ],
  [
    /\bQuery refused: a SELECT asks for [\d,]{1,16} columns\b/,
    {
      key: "bql.errors.selectColumns",
      params: { star: "*", select: "SELECT" },
    },
  ],
  [
    /\bQuery refused: it does [\d,]{1,16} units of work on each row\b/,
    { key: "bql.errors.rowWork", params: { in: "IN (…)" } },
  ],
  [
    /\bThe `cost` column is not supported by this query engine\b/,
    {
      key: "bql.errors.costColumn",
      params: { column: "cost", replacement: "cost(position)" },
    },
  ],
  [
    /\binvalid date literal \d{4}-\d{2}-\d{2}:/,
    { key: "bql.errors.dateLiteral", params: { example: "2016-02-29" } },
  ],
  [
    /\bDecimal literal [\d.]+ is past this query engine's decimal precision:/,
    { key: "bql.errors.decimalPrecision" },
  ],
  [
    /\bInteger (?:integer arithmetic [\s\S]+? overflows the maximum \d+: this query engine would misreport it or silently answer NULL\.|(?:integer|decimal) literal [\d.]+ exceeds the maximum \d+:)/,
    { key: "bql.errors.integerOverflow" },
  ],
  [
    /\bjoinstr takes one argument on this query engine\b/,
    { key: "bql.errors.joinstrArity", params: { replacement: "joinstr(set)" } },
  ],
  [
    /\bvalue\(\) target "[^"\n]+" is not a currency in this ledger\b/,
    { key: "bql.errors.valueTarget", params: { fn: "value()" } },
  ],
  [
    /\bORDER BY position \d+ is out of range\b/,
    {
      key: "bql.errors.orderByOrdinal",
      params: { orderBy: "ORDER BY", select: "SELECT" },
    },
  ],
  [
    /\bWindow functions not supported in subquery expressions\b|\bWindow functions cannot evaluate over [^\n]+(?:omit|omitting) FROM\b/,
    { key: "bql.errors.windowFunction", params: { from: "FROM" } },
  ],
  [
    /\bQuery refused: an expression chains \d+ operators, over the limit\b/,
    { key: "bql.errors.operatorChain", params: { in: "IN (…)" } },
  ],
  [
    /\bQuery refused: an expression applies \d+ consecutive unary operators\b/,
    { key: "bql.errors.unaryChain" },
  ],
  [
    /\bQuery refused: the query uses \d+ operators, over the limit\b/,
    { key: "bql.errors.operatorTotal" },
  ],
  [
    /\bBQL query is \d+ bytes, over the limit of \d+\b/,
    { key: "bql.errors.queryBytes" },
  ],
];

const utf8 = new TextEncoder();
const graphemes =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

/**
 * Resolve the engine's UTF-8 byte offset against the submitted query, then
 * count the visible characters on its line. A mismatched offset or token
 * leaves the generic feedback in place (w4/971).
 */
function tokenAtByteOffset(
  query: string,
  byteOffset: number,
  token: string,
  ignoreCase: boolean,
): { token: string; position: string; line?: string } | null {
  let bytes = 0;
  let units = 0;
  for (const character of query) {
    if (bytes >= byteOffset) break;
    bytes += utf8.encode(character).length;
    units += character.length;
  }

  const actual = query.slice(units, units + token.length);
  const matches = ignoreCase
    ? actual.toLowerCase() === token.toLowerCase()
    : actual === token;
  if (bytes !== byteOffset || !matches) return null;

  const lines = query.slice(0, units).split(/\r\n|[\r\n]/u);
  const prefix = lines.at(-1) ?? "";
  let position = 1;
  if (graphemes) {
    const [currentLine = ""] = query
      .slice(units - prefix.length)
      .split(/[\r\n]/u, 1);
    for (const { index, segment } of graphemes.segment(currentLine)) {
      if (index + segment.length > prefix.length) break;
      position += 1;
    }
  } else {
    position = [...prefix].length + 1;
  }

  const coordinates = { token: actual, position: String(position) };
  return /[\r\n]/u.test(query)
    ? { ...coordinates, line: String(lines.length) }
    : coordinates;
}

/**
 * Resolve a query error to editor feedback. A recognized engine diagnostic —
 * an unknown column, function or table, a parser error, an ungrouped column,
 * a wrong argument count, a type error or one of the ledger's refusals of BQL
 * it cannot run or of a query too large — is explained with recognized
 * values interpolated. Stored query commands also explain name errors. Other
 * messages use the shared generic mapping.
 */
export function getQueryErrorFeedback(
  error: unknown,
  query?: string,
): QueryErrorFeedback {
  if (CombinedGraphQLErrors.is(error)) {
    for (const gqlError of error.errors) {
      if (gqlError.extensions?.code !== "BAD_USER_INPUT") continue;
      const storedName = STORED_QUERY_NOT_FOUND.exec(gqlError.message);
      if (storedName) {
        return {
          key: "bql.errors.storedQueryNotFound",
          params: { name: storedName[1] },
        };
      }
      if (gqlError.message.startsWith(STORED_QUERY_NAMES_PREFIX)) {
        return {
          key: "bql.errors.storedQueryNames",
          params: {
            names: gqlError.message.slice(STORED_QUERY_NAMES_PREFIX.length),
          },
        };
      }
      const storedQueryError = STORED_QUERY_ERRORS.get(gqlError.message);
      if (storedQueryError) return { key: storedQueryError };

      const quoteError = BQL_QUOTE_PATTERN.exec(gqlError.message);
      if (quoteError && query !== undefined) {
        if (RUN_COMMAND_PATTERN.test(query)) {
          return { key: "bql.errors.storedQuerySyntax" };
        }
        const [, reason, hex, bytes] = quoteError;
        const quote = String.fromCodePoint(Number.parseInt(hex, 16));
        const location = tokenAtByteOffset(query, Number(bytes), quote, false);
        if (location) {
          const { token, ...coordinates } = location;
          const params = { quote: token, ...coordinates };
          return reason === "string has no closing quote"
            ? {
                key: location.line
                  ? "bql.errors.unclosedQuoteOnLine"
                  : "bql.errors.unclosedQuote",
                params,
              }
            : {
                key: location.line
                  ? "bql.errors.typographicQuoteOnLine"
                  : "bql.errors.typographicQuote",
                params: { ...params, apostrophe: "'", doubleQuote: '"' },
              };
        }
      }

      const match = UNKNOWN_COLUMN_PATTERN.exec(gqlError.message);
      if (match) {
        return {
          key: "bql.errors.unknownColumn",
          params: { column: match[1] },
        };
      }
      const unexpected = SYNTAX_ERROR_PATTERN.exec(gqlError.message);
      const syntax = unexpected ?? FOUND_TOKEN_PATTERN.exec(gqlError.message);
      if (syntax && query !== undefined) {
        if (RUN_COMMAND_PATTERN.test(query)) {
          // The engine offset points into the stored BQL, outside the editor.
          return { key: "bql.errors.storedQuerySyntax" };
        }
        const [, bytes, token] = syntax;
        // The unexpected-token form can lowercase an unknown leading word.
        const location = tokenAtByteOffset(
          query,
          Number(bytes),
          token,
          unexpected !== null,
        );
        if (location) {
          return {
            key: location.line
              ? "bql.errors.syntaxErrorOnLine"
              : "bql.errors.syntaxError",
            params: location,
          };
        }
      }
      const ungrouped = UNGROUPED_COLUMN_PATTERN.exec(gqlError.message);
      if (ungrouped) {
        return {
          key: "bql.errors.ungroupedColumn",
          params: {
            column: ungrouped[1],
            groupBy: BQL_TOKENS.groupBy,
            sum: BQL_TOKENS.sum,
            first: BQL_TOKENS.first,
          },
        };
      }
      const fn = UNKNOWN_FUNCTION_PATTERN.exec(gqlError.message);
      if (fn) {
        // BQL function names are case-insensitive and written in lower case.
        return {
          key: "bql.errors.unknownFunction",
          params: { name: fn[1].toLowerCase() },
        };
      }
      const table = UNKNOWN_TABLE_PATTERN.exec(gqlError.message);
      if (table) {
        return {
          key: "bql.errors.unknownTable",
          params: {
            table: table[1],
            accounts: BQL_TOKENS.accounts,
            prices: BQL_TOKENS.prices,
          },
        };
      }
      const args = ARGUMENT_COUNT_PATTERN.exec(gqlError.message);
      if (args) {
        return {
          key: "bql.errors.argumentCount",
          // A number: i18next picks a plural form only for a numeric count.
          params: {
            name: args[1].toLowerCase(),
            count: Number(args[2]),
            got: args[3],
          },
        };
      }
      if (INVALID_REGEX_PATTERN.test(gqlError.message)) {
        return { key: "bql.errors.invalidRegex" };
      }
      if (DATE_ARITHMETIC_PATTERN.test(gqlError.message)) {
        return {
          key: "bql.errors.dateArithmetic",
          params: {
            dateAdd: "date_add(date, days)",
            dateDiff: "date_diff(first, second)",
          },
        };
      }
      if (STRING_CONCAT_PATTERN.test(gqlError.message)) {
        return { key: "bql.errors.stringConcat" };
      }
      if (ID_COLUMN_PATTERN.test(gqlError.message)) {
        return {
          key: "bql.errors.idColumn",
          params: {
            column: "id",
            groupBy: BQL_TOKENS.groupBy,
            count: BQL_TOKENS.count,
          },
        };
      }
      const atValue = AT_VALUE_PATTERN.exec(gqlError.message);
      if (atValue) {
        const statement = atValue[1] as keyof typeof AT_VALUE_REPLACEMENTS;
        return {
          key: "bql.errors.atValue",
          params: {
            atValue: "AT value",
            statement,
            replacement: AT_VALUE_REPLACEMENTS[statement],
          },
        };
      }
      const quoted = QUOTED_COLUMN_PATTERN.exec(gqlError.message);
      if (quoted) {
        return {
          key: "bql.errors.quotedColumn",
          params: { quoted: `"${quoted[1]}"`, column: quoted[1] },
        };
      }
      const call = CALL_BYTES_PATTERN.exec(gqlError.message);
      if (call) {
        return { key: "bql.errors.callBytes", params: { name: call[1] } };
      }
      const clear = CLEAR_SCOPE_PATTERN.exec(gqlError.message);
      if (clear) {
        const income = clear[1] ?? "Income";
        const expenses = clear[2] ?? "Expenses";
        return {
          key: "bql.errors.clearScope",
          params: {
            clear: "CLEAR",
            earnings: `SELECT sum(position) FROM … WHERE account ~ '^(${income}|${expenses}):'`,
          },
        };
      }
      const refusal = FIXED_REFUSALS.find(([pattern]) =>
        pattern.test(gqlError.message),
      );
      if (refusal) return refusal[1];
      if (TYPE_ERROR_PATTERN.test(gqlError.message)) {
        return { key: "bql.errors.typeError" };
      }
    }
  }
  return { key: getErrorMessageKey(error) };
}
