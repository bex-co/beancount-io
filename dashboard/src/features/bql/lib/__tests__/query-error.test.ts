import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import { describe, expect, it } from "vitest";
import { isRetryableQueryError } from "@/common/lib/errors/error-message";
import enBql from "../../locales/en";
import { getQueryErrorFeedback } from "../query-error";

function graphQLError(message: string, code: string) {
  return new CombinedGraphQLErrors({
    errors: [{ message, extensions: { code } }],
  });
}

const UNKNOWN_COLUMN_MESSAGE =
  "Invalid BQL query: Query execution error: column 'nonexistent_column' not found";

describe("getQueryErrorFeedback", () => {
  it.each([
    [
      "The `cost` column is not supported by this query engine: use cost(position).",
      "costColumn",
    ],
    [
      "invalid date literal 2016-02-30: day is out of range for month.",
      "dateLiteral",
    ],
    [
      "Decimal literal 1.000000000000000000000000000001 is past this query engine's decimal precision: it would silently round.",
      "decimalPrecision",
    ],
    [
      "Invalid BQL query: Integer integer arithmetic 79228162514264337593543950335 + 1 overflows the maximum 79228162514264337593543950335: this query engine would misreport it or silently answer NULL. Reduce the magnitude or split the computation.",
      "integerOverflow",
    ],
    [
      "Invalid BQL query: Integer integer arithmetic (79228162514264337593543950335 /* group */ - 1) * 2 overflows the maximum 79228162514264337593543950335: this query engine would misreport it or silently answer NULL. Reduce the magnitude or split the computation.",
      "integerOverflow",
    ],
    [
      "joinstr takes one argument on this query engine, but 2 were given.",
      "joinstrArity",
    ],
    [
      'value() target "XYZ" is not a currency in this ledger (GLD, IRAUSD): no conversion applies.',
      "valueTarget",
    ],
    [
      "Query execution error: evaluation error: ORDER BY position 5 is out of range (1..=1)",
      "orderByOrdinal",
    ],
    [
      "Query execution error: evaluation error: Window functions not supported in subquery expressions",
      "windowFunction",
    ],
    ["Query execution error: column '日付' not found", "unknownColumn"],
    [
      "Query refused: an expression chains 599 operators, over the limit of 500.",
      "operatorChain",
    ],
    [
      "Query refused: an expression applies 600 consecutive unary operators, over the limit of 500.",
      "unaryChain",
    ],
    [
      "Query refused: the query uses 2399 operators, over the limit of 2000.",
      "operatorTotal",
    ],
    ["BQL query is 270040 bytes, over the limit of 262144.", "queryBytes"],
  ])("explains the refusal %s", (message, key) => {
    expect(
      getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT")).key,
    ).toBe(`bql.errors.${key}`);
  });

  it("names the quote that did not close, counting Unicode characters", () => {
    const error = graphQLError(
      "Invalid BQL query: BQL string has no closing quote (U+0027) at byte 17.",
      "BAD_USER_INPUT",
    );
    expect(getQueryErrorFeedback(error, "SELECT '日本', 'open")).toEqual({
      key: "bql.errors.unclosedQuote",
      params: { quote: "'", position: "14" },
    });
    expect(getQueryErrorFeedback(error, "SELECT date").key).not.toBe(
      "bql.errors.unclosedQuote",
    );
    expect(getQueryErrorFeedback(error, 'RUN "saved"').key).toBe(
      "bql.errors.storedQuerySyntax",
    );
  });

  it("offers straight replacements for the typographic opening quote", () => {
    const error = graphQLError(
      "BQL uses a typographic quote (U+201C) at byte 7. Use straight quotes.",
      "BAD_USER_INPUT",
    );
    expect(getQueryErrorFeedback(error, "SELECT “Lunch”")).toEqual({
      key: "bql.errors.typographicQuote",
      params: { quote: "“", position: "8", apostrophe: "'", doubleQuote: '"' },
    });
  });

  it("counts graphemes before the unclosed quote on the same line", () => {
    const error = graphQLError(
      "BQL string has no closing quote (U+0027) at byte 17.",
      "BAD_USER_INPUT",
    );
    expect(getQueryErrorFeedback(error, "SELECT 'Cafe\u0301', 'open")).toEqual({
      key: "bql.errors.unclosedQuote",
      params: { quote: "'", position: "16" },
    });
  });

  it("names the line and character of an unclosed quote after a combining mark", () => {
    const error = graphQLError(
      "BQL string has no closing quote (U+0027) at byte 17.",
      "BAD_USER_INPUT",
    );
    expect(getQueryErrorFeedback(error, "SELECT\n'Cafe\u0301', 'open")).toEqual(
      {
        key: "bql.errors.unclosedQuoteOnLine",
        params: { quote: "'", line: "2", position: "9" },
      },
    );
  });

  it("names the line and character of a typographic quote after a joined emoji", () => {
    const error = graphQLError(
      "BQL uses a typographic quote (U+201C) at byte 29. Use straight quotes.",
      "BAD_USER_INPUT",
    );
    expect(getQueryErrorFeedback(error, "SELECT\n'👨‍👩‍👧', “Lunch”")).toEqual({
      key: "bql.errors.typographicQuoteOnLine",
      params: {
        quote: "“",
        line: "2",
        position: "6",
        apostrophe: "'",
        doubleQuote: '"',
      },
    });
  });

  it.each([
    [
      "Query 'cash today' not found.",
      { key: "bql.errors.storedQueryNotFound", params: { name: "cash today" } },
    ],
    [
      'run needs a stored query name: "cash", "cash today"',
      {
        key: "bql.errors.storedQueryNames",
        params: { names: '"cash", "cash today"' },
      },
    ],
    [
      "This ledger has no stored queries.",
      { key: "bql.errors.noStoredQueries" },
    ],
    [
      "run accepts one stored query name.",
      { key: "bql.errors.storedQueryOneName" },
    ],
    [
      "Close the quote in the stored query name.",
      { key: "bql.errors.storedQueryMalformedName" },
    ],
    [
      "Complete the escape in the stored query name.",
      { key: "bql.errors.storedQueryMalformedName" },
    ],
  ])("explains a stored query command refusal %s", (message, feedback) => {
    expect(
      getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT")),
    ).toEqual(feedback);
  });

  it("does not point into the command when the stored BQL cannot parse", () => {
    const error = graphQLError(
      "Invalid BQL query: syntax error at position 35: found ')' expected identifier",
      "BAD_USER_INPUT",
    );
    expect(getQueryErrorFeedback(error, 'RUN "cash today"')).toEqual({
      key: "bql.errors.storedQuerySyntax",
    });
  });

  it("names the column from the engine's unknown-column diagnostic", () => {
    expect(
      getQueryErrorFeedback(
        graphQLError(UNKNOWN_COLUMN_MESSAGE, "BAD_USER_INPUT"),
      ),
    ).toEqual({
      key: "bql.errors.unknownColumn",
      params: { column: "nonexistent_column" },
    });
  });

  it("has an English message that shows the column", () => {
    expect(enBql["bql.errors.unknownColumn"].message).toContain("{column}");
  });

  describe("unexpected token offsets (w5/1436)", () => {
    const unexpected = (byte: number, token: string) =>
      graphQLError(
        `Invalid BQL query: syntax error at position ${byte}: unexpected token '${token}'`,
        "BAD_USER_INPUT",
      );

    it.each([
      ["SELECT account WHERE payee = 'xxxx' AND )", "AND", 36, "37"],
      ["SELECT account WHERE payee = 'Café' AND )", "AND", 37, "37"],
      ["SELECT account WHERE payee = 'Cafe\u0301' AND )", "AND", 38, "37"],
      ["SELECT account WHERE payee = '日本' AND )", "AND", 38, "35"],
      ["SELECT account WHERE payee = '😀' AND )", "AND", 36, "34"],
      ["SELECT account WHERE payee = 'שָׁלוֹם' AND )", "AND", 46, "37"],
      ["SELECT account WHERE payee = '👍🏽' AND )", "AND", 40, "34"],
      ["SELECT account WHERE payee = '👨‍👩‍👧' AND )", "AND", 50, "34"],
      ["SELECT '日本' AS x, account WHERE", "WHERE", 30, "27"],
      ["SELECT 'ab' AS x, account WHERE", "WHERE", 26, "27"],
      ["SELECT account, FROM postings", "postings", 21, "22"],
      ["SELECT account WHERE payee = 'ایران' AND )", "AND", 42, "38"],
      ["SELECT account WHERE payee = 'سلام دنیا' AND )", "AND", 49, "42"],
    ])(
      "names the token at its character in %j",
      (query, token, byte, position) => {
        expect(getQueryErrorFeedback(unexpected(byte, token), query)).toEqual({
          key: "bql.errors.syntaxError",
          params: { token, position },
        });
      },
    );

    it("quotes the leading token as it appears in the query", () => {
      expect(
        getQueryErrorFeedback(unexpected(0, "selec"), "SELEC account"),
      ).toEqual({
        key: "bql.errors.syntaxError",
        params: { token: "SELEC", position: "1" },
      });
    });

    it.each([
      [
        "SELECT account\nWHERE account ~ 'Assets'\n  AND AND number > 0",
        "number",
        50,
        "3",
        "11",
      ],
      [
        "SELECT account\nWHERE payee = '日本'\n  AND AND number > 0",
        "number",
        48,
        "3",
        "11",
      ],
      ["SELECT account\r\nWHERE payee = '日本' AND )", "AND", 39, "2", "20"],
    ])(
      "names the token at its line and character in %j",
      (query, token, byte, line, position) => {
        expect(getQueryErrorFeedback(unexpected(byte, token), query)).toEqual({
          key: "bql.errors.syntaxErrorOnLine",
          params: { token, line, position },
        });
      },
    );

    it("uses generic feedback when the byte offset cannot identify the token", () => {
      const query = "SELECT account WHERE payee = '日本' AND )";
      const generic = { key: "common.errors.badUserInput" };
      expect(getQueryErrorFeedback(unexpected(36, "AND"), query)).toEqual(
        generic,
      );
      expect(getQueryErrorFeedback(unexpected(38, "WHERE"), query)).toEqual(
        generic,
      );
      expect(getQueryErrorFeedback(unexpected(38, "AND"))).toEqual(generic);
    });
  });

  it("has an English syntax message that shows the token and position", () => {
    const message = enBql["bql.errors.syntaxError"].message;
    expect(message).toContain("{token}");
    expect(message).toContain("{position}");
  });

  it("keeps generic feedback for other bad-input diagnostics", () => {
    for (const message of [
      "Invalid BQL query: syntax error at 'FROM'",
      'Invalid BQL query: Query execution error: no function matches "<b>x</b>"',
      "Invalid BQL query: Query execution error: invalid arguments for function LENGTH: expected one argument(s), got 2",
      "Invalid BQL query: syntax error at position 3: unexpected token '<img src=x>'",
      "Invalid BQL query: syntax error at position 3: unexpected token 'a'b'",
    ]) {
      expect(
        getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT")),
      ).toEqual({ key: "common.errors.badUserInput" });
    }
  });

  // The engine already explains these mistakes newcomers make; the page
  // showed only "information provided is invalid" (w2/111). These are the
  // recorded production messages.
  it.each([
    [
      'Invalid BQL query: Bare column "position" is not grouped and not aggregated: this query engine would silently report each group\'s first-row value. Add "position" to GROUP BY or wrap it in an aggregate',
      {
        key: "bql.errors.ungroupedColumn",
        params: {
          column: "position",
          groupBy: "GROUP BY",
          sum: "sum()",
          first: "first()",
        },
      },
    ],
    [
      'Invalid BQL query: Query execution error: no function matches "NOSUCHFN"',
      { key: "bql.errors.unknownFunction", params: { name: "nosuchfn" } },
    ],
    [
      "Invalid BQL query: Query execution error: evaluation error: table '#nosuchtable' does not exist. Available system tables: #accounts, #balances, #commodities",
      {
        key: "bql.errors.unknownTable",
        params: {
          table: "#nosuchtable",
          accounts: "#accounts",
          prices: "#prices",
        },
      },
    ],
    [
      "Invalid BQL query: Query execution error: invalid arguments for function LENGTH: expected 1 argument(s), got 2",
      {
        key: "bql.errors.argumentCount",
        params: { name: "length", count: 1, got: "2" },
      },
    ],
    [
      "Invalid BQL query: Query execution error: type error: EMPTY expects an inventory",
      { key: "bql.errors.typeError" },
    ],
    [
      "Invalid BQL query: Query execution error: type error: cannot compare values",
      { key: "bql.errors.typeError" },
    ],
    [
      // A pattern stock accepts is no invalid regular expression (w6/m14).
      "Invalid BQL query: Query execution error: type error: invalid regex '(?=Assets)': it uses a lookahead `(?=...)`, which Python's `re` supports and rledger does not",
      { key: "bql.errors.unsupportedRegex" },
    ],
  ])("explains %s", (message, feedback) => {
    expect(
      getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT")),
    ).toEqual(feedback);
  });

  // The ledger's refusals of stock BQL it cannot run faithfully (w2/126),
  // as production returns them.
  it.each([
    [
      "Invalid BQL query: String concatenation with + is not supported by this query engine: it adds numbers only, while stock beanquery concatenates ('a' + 'b' → ab). BQL has no concat() spelling to rewrite to; concatenate outside the query instead.",
      { key: "bql.errors.stringConcat" },
    ],
    [
      "Invalid BQL query: The `id` column is not supported by this query engine except as a GROUP BY key or inside count(): it projects positional ordinals where stock beanquery projects stable content hashes, so an `id` it returns, compares, or sorts by silently mismatches stock.",
      {
        key: "bql.errors.idColumn",
        params: { column: "id", groupBy: "GROUP BY", count: "count()" },
      },
    ],
    [
      "Invalid BQL query: Query execution error: type error: invalid regex: (",
      { key: "bql.errors.invalidRegex" },
    ],
    [
      // The ledger engine's 0.25 wording (w6/m14).
      "Invalid BQL query: Query execution error: type error: invalid regex '(': it is not a valid regular expression: missing ), unterminated subpattern",
      { key: "bql.errors.invalidRegex" },
    ],
  ])("explains the refusal %s", (message, feedback) => {
    expect(
      getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT")),
    ).toEqual(feedback);
  });

  // The ledger's other refusals, which the page reduced to "information
  // provided is invalid" (w5/1239). Recorded from production on
  // open_ledger/example, each after the query that drew it.
  it.each([
    [
      "SELECT date WHERE date = '2016-01-01' LIMIT 1",
      "Invalid BQL query: Mixed-type comparison (date compared to str with =) is not supported by this query engine: it would silently answer FALSE (TRUE for !=) without coercing. Compare same-typed values instead — date('…') for dates, bare 3000 for decimals.",
      {
        key: "bql.errors.mixedComparison",
        params: { date: "date('…')", number: "3000" },
      },
    ],
    // The ledger's refusals since its 0.25 engine (w6/m14).
    [
      "BALANCES AT value over lots without a price",
      "Invalid BQL query: BALANCES … AT value needs a price for /6E, QAX: no price directive quotes it in its cost currency, and this query engine would value it at what it was traded for. Add a price directive, or use AT units or AT cost.",
      {
        key: "bql.errors.atValuePrice",
        params: {
          atValue: "AT value",
          commodities: "/6E, QAX",
          units: "AT units",
          cost: "AT cost",
        },
      },
    ],
    [
      "SELECT account FROM units",
      'Invalid BQL query: `FROM units` reads a `units` column, which stock beanquery does not have: it refuses the query (column "units" not found in table "postings").',
      {
        key: "bql.errors.fromColumn",
        params: {
          from: "FROM units",
          example: "WHERE account ~ 'Assets'",
        },
      },
    ],
    [
      "SELECT account FROM balance",
      "Invalid BQL query: `FROM balance` filters on the running balance, an inventory, which has no truth value and compares with nothing: stock beanquery refuses the query.",
      {
        key: "bql.errors.fromColumn",
        params: {
          from: "FROM balance",
          example: "WHERE account ~ 'Assets'",
        },
      },
    ],
    [
      "SELECT account FROM balance IS NOT NULL",
      "Invalid BQL query: `FROM balance` cannot be tested for NULL on this query engine: it has no running balance until after FROM, so the answer would be the opposite of stock beanquery's.",
      {
        key: "bql.errors.fromColumn",
        params: { from: "FROM balance", example: "WHERE balance IS NOT NULL" },
      },
    ],
    [
      'SELECT account FROM "payee" = payee',
      'Invalid BQL query: Quoted identifiers are not supported after FROM: stock beanquery reads FROM "payee" as a table name and refuses the filter (syntax error), while this engine reads the payee column. Use the bare column name (payee) instead of the quoted spelling.',
      {
        key: "bql.errors.quotedFromColumn",
        params: { from: "FROM", quoted: '"payee"', column: "payee" },
      },
    ],
    [
      "SELECT filename, lineno beside a pad",
      "Invalid BQL query: `filename` and `lineno` are not available in BQL on this ledger: it is queried over a copy of its entries as Beancount books them (for a pad, a plugin, or a line that does not parse), so they would name the copy, not the ledger's files.",
      {
        key: "bql.errors.locationColumns",
        params: { filename: "filename", lineno: "lineno" },
      },
    ],
    [
      "SELECT * AS x LIMIT 1",
      "Invalid BQL query: SELECT * AS <alias> is not supported by this query engine: it would return every star column under the single alias. Use SELECT * … (no alias), or name the columns explicitly instead.",
      {
        key: "bql.errors.starAlias",
        params: { starAlias: "SELECT * AS", star: "SELECT *" },
      },
    ],
    [
      "SELECT date WHERE tags = tags LIMIT 1",
      "Invalid BQL query: Comparing composite BQL values (sets, positions, inventories, amounts, metadata, entries) with = or != is not supported by this query engine: it would silently answer False. Compare scalar values instead — lengths, numbers, or names — rather than the composite values.",
      { key: "bql.errors.compositeComparison" },
    ],
    ...[
      [
        "SELECT balance, count(date) GROUP BY balance",
        "Invalid BQL query: Grouping by the inventory column balance is not supported by this query engine: it would collapse every row into one group. List distinct inventories with SELECT DISTINCT balance, or group by a scalar column such as account, instead.",
      ],
      [
        "SELECT tags, count(date) GROUP BY tags",
        "Invalid BQL query: GROUP-BY a non-hashable type is not supported: tags is a set, and stock beanquery refuses to group by one. This engine would key each set by the order its members were written in, so one set written in two orders would read as two groups that print alike. List each set once with SELECT DISTINCT tags, or total the rows whose tags hold given members with one IN test per member (WHERE 'trip' IN tags AND 'work' IN tags).",
      ],
    ].map(([query, message]) => [
      query,
      message,
      {
        key: "bql.errors.inventoryGroupBy",
        params: {
          groupBy: "GROUP BY",
          distinct: "SELECT DISTINCT",
          column: "account",
        },
      },
    ]),
    // The query-size limits (w31-routine/382–386), behind either prefix.
    [
      "SELECT narration, … (1,100 items) ORDER BY date, … (200 keys) LIMIT 1",
      "Query refused: ORDER BY looks up each of its 200 keys across 13,312 characters of SELECT, GROUP BY and ORDER BY lists (a * counts as the columns it stands for), and 200 × 13,312 is over the limit of 2,000,000. Order by fewer keys, or select fewer columns.",
      { key: "bql.errors.orderByLookups", params: { orderBy: "ORDER BY" } },
    ],
    [
      "SELECT *, … (1,400 stars) FROM (SELECT date, … (100 columns)) LIMIT 1",
      "Query refused: a SELECT asks for 140,000 columns, each * counting as every column of the table or FROM (SELECT …) it reads, over the limit of 131,072. Name the columns you need, or write one * per SELECT.",
      {
        key: "bql.errors.selectColumns",
        params: { star: "*", select: "SELECT" },
      },
    ],
    [
      "SELECT date, … (700 columns) LIMIT 1",
      "Invalid BQL query: Query refused: it does 6,303 units of work on each row it reads, and this ledger's tables hold up to 3,209 rows: 20,226,327 units, more than the limit of 16,777,216. Each word, literal and operator is a unit, each element of an IN (…) list included and a string literal one more for each 16 bytes past its first 64 (703 units here), and each column and GROUP BY or ORDER BY key its SELECTs build is 8 more, a * building the columns of the table or FROM (SELECT …) it reads (5,600 units here). Shorten its IN (…) lists, literals and expressions, or build fewer columns and keys (1,024 units or fewer run over any ledger), or split it across queries.",
      { key: "bql.errors.rowWork", params: { in: "IN (…)" } },
    ],
    [
      "the same, refused on the request thread",
      "Query refused: it does 6,303 units of work on each row it reads, and this ledger's tables hold up to 3,209 rows: 20,226,327 units, more than the limit of 16,777,216.",
      { key: "bql.errors.rowWork", params: { in: "IN (…)" } },
    ],
    [
      "SELECT subst('', '<4,100 × x>', '<4,100 × y>') LIMIT 1",
      "Query refused: its subst() at position 7 can build a string of up to 16,818,200 bytes on each row, more than the limit of 16,777,216. subst(pattern, replacement, text) can write its replacement before every character of its text, (text + 1) × (replacement + 1) bytes, upper() and lower() three bytes for each one, and joinstr() all of its arguments; a literal counts as its bytes, a nested call as what it can build, and a column or other value read from the ledger as 64 bytes. Shorten the replacement or the text it is written into, nest fewer string calls, or build the string outside the query.",
      { key: "bql.errors.callBytes", params: { name: "subst" } },
    ],
    [
      "the same, refused by the worker",
      "Invalid BQL query: Query refused: its subst() at position 7 can build a string of up to 16,818,200 bytes on each row, more than the limit of 16,777,216.",
      { key: "bql.errors.callBytes", params: { name: "subst" } },
    ],
  ])("explains the refusal of %s", (_query, message, feedback) => {
    expect(
      getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT")),
    ).toEqual(feedback);
  });

  it("never interpolates a refused name that is not a plain identifier", () => {
    for (const message of [
      "Query refused: its <img src=x>() at position 7 can build a string of up to 9 bytes",
      'Invalid BQL query: Quoted identifiers are not supported after FROM: stock beanquery reads FROM "<b>x</b>" as a table name',
      "Invalid BQL query: BALANCES … AT value needs a price for QAX, <b>x</b>: no price directive quotes it",
    ]) {
      expect(
        getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT")),
      ).toEqual({ key: "common.errors.badUserInput" });
    }
  });

  // The ledger caps neither: a portfolio with no price directive names each
  // commodity it holds, and a currency code has no maximum length.
  it("names every commodity without a price, however many or long", () => {
    const commodities = [
      ...Array.from({ length: 120 }, (_, at) => `FUND${at}`),
      `LONG${"X".repeat(60)}`,
    ].join(", ");
    expect(
      getQueryErrorFeedback(
        graphQLError(
          `Invalid BQL query: JOURNAL … AT value needs a price for ${commodities}: no price directive quotes it in its cost currency`,
          "BAD_USER_INPUT",
        ),
      ),
    ).toMatchObject({
      key: "bql.errors.atValuePrice",
      params: { commodities },
    });
  });

  it("has an English message for every refusal, with its BQL placeholders", () => {
    for (const [key, placeholders] of Object.entries({
      mixedComparison: ["{date}", "{number}"],
      atValuePrice: ["{atValue}", "{commodities}", "{units}", "{cost}"],
      fromColumn: ["{from}", "{example}"],
      quotedFromColumn: ["{from}", "{quoted}", "{column}"],
      locationColumns: ["{filename}", "{lineno}"],
      unsupportedRegex: [],
      starAlias: ["{starAlias}", "{star}"],
      compositeComparison: [],
      inventoryGroupBy: ["{groupBy}", "{distinct}", "{column}"],
      orderByLookups: ["{orderBy}"],
      selectColumns: ["{star}", "{select}"],
      rowWork: ["{in}"],
      callBytes: ["{name}"],
    })) {
      const message = enBql[`bql.errors.${key}`]?.message;
      expect(message, key).toBeDefined();
      for (const placeholder of placeholders) {
        expect(message, key).toContain(placeholder);
      }
    }
  });

  it("states argument counts as plural messages with a numeric count", () => {
    expect(enBql["bql.errors.argumentCount_one"].message).toContain("{count}");
    expect(enBql["bql.errors.argumentCount_other"].message).toContain(
      "{count}",
    );
  });

  it("offers a retry only when running the query again could succeed", () => {
    expect(
      isRetryableQueryError(
        graphQLError(UNKNOWN_COLUMN_MESSAGE, "BAD_USER_INPUT"),
      ),
    ).toBe(false);
    expect(
      isRetryableQueryError(graphQLError("boom", "INTERNAL_SERVER_ERROR")),
    ).toBe(true);
    expect(isRetryableQueryError(new TypeError("Failed to fetch"))).toBe(true);
  });

  it("ignores the diagnostic shape outside BAD_USER_INPUT", () => {
    expect(
      getQueryErrorFeedback(
        graphQLError(UNKNOWN_COLUMN_MESSAGE, "INTERNAL_SERVER_ERROR"),
      ),
    ).toEqual({ key: "common.errors.internal" });
    expect(
      getQueryErrorFeedback(
        graphQLError(UNKNOWN_COLUMN_MESSAGE, "SERVICE_UNAVAILABLE"),
      ),
    ).toEqual({ key: "common.errors.serviceUnavailable" });
  });

  it("never interpolates an HTML-like or non-identifier column", () => {
    for (const column of ["<img src=x onerror=alert(1)>", "a b", "x'y", ""]) {
      expect(
        getQueryErrorFeedback(
          graphQLError(`column '${column}' not found`, "BAD_USER_INPUT"),
        ),
      ).toEqual({ key: "common.errors.badUserInput" });
    }
  });

  it("falls back for non-GraphQL failures", () => {
    expect(getQueryErrorFeedback(new Error(UNKNOWN_COLUMN_MESSAGE))).toEqual({
      key: "common.errors.generic",
    });
    expect(
      getQueryErrorFeedback(
        new ServerError("bad gateway", {
          response: new Response(null, { status: 502 }),
          bodyText: "",
        }),
      ),
    ).toEqual({ key: "common.errors.serviceUnavailable" });
  });

  describe("current parser form (w4/971)", () => {
    const found = (position: number) =>
      graphQLError(
        `Invalid BQL query: syntax error at position ${position}: found ')' expected one of: identifier, '*'`,
        "BAD_USER_INPUT",
      );

    it.each([
      ["ASCII", "SELECT 'ab' AS label FROM )", 26],
      ["Japanese", "SELECT '日本' AS label FROM )", 30],
    ])(
      "names the token at its 1-based character for %s text, from a UTF-8 byte offset",
      (_, query, bytes) => {
        expect(getQueryErrorFeedback(found(bytes), query)).toEqual({
          key: "bql.errors.syntaxError",
          params: { token: ")", position: "27" },
        });
      },
    );

    it("keeps generic feedback when the offset does not land on that token", () => {
      const generic = getQueryErrorFeedback(
        found(26),
        "SELECT '日本' AS label FROM )",
      );
      expect(generic.key).not.toBe("bql.errors.syntaxError");
      expect(getQueryErrorFeedback(found(30), "SELECT 1")).toEqual(generic);
      expect(getQueryErrorFeedback(found(26)).key).toBe(generic.key);
    });

    it("names the line and character of the unexpected number", () => {
      const error = graphQLError(
        "Invalid BQL query: syntax error at position 53: found '5' expected one of: 'AND', 'OR'",
        "BAD_USER_INPUT",
      );
      expect(
        getQueryErrorFeedback(
          error,
          "SELECT account\nWHERE payee = '😀'\n  AND number > 5 5",
        ),
      ).toEqual({
        key: "bql.errors.syntaxErrorOnLine",
        params: { token: "5", line: "3", position: "18" },
      });
    });

    // Recorded from production; these lost their token and position (w5/1239).
    it.each([
      [
        'SELECT date FROM #"x"',
        "Invalid BQL query: syntax error at position 17: found '#' expected identifier, '*', ' ', '\t', '\\u000d', '\n', ';', or end of input",
        { token: "#", position: "18" },
      ],
      [
        "SELECT 'a' 'b'",
        "Invalid BQL query: syntax error at position 11: found ''' expected identifier, ' ', '\t', '\\u000d', '\n', ';', or end of input",
        { token: "'", position: "12" },
      ],
      [
        'SELECT "a" "b"',
        "Invalid BQL query: syntax error at position 11: found '\"' expected identifier, ' ', '\t', '\\u000d', '\n', ';', or end of input",
        { token: '"', position: "12" },
      ],
    ])("names the token of %s", (query, message, params) => {
      expect(
        getQueryErrorFeedback(graphQLError(message, "BAD_USER_INPUT"), query),
      ).toEqual({ key: "bql.errors.syntaxError", params });
    });

    it("quotes a quote character only on its own", () => {
      for (const token of [`'a`, `"a`, `a"`, `''`]) {
        expect(
          getQueryErrorFeedback(
            graphQLError(
              `Invalid BQL query: syntax error at position 7: found '${token}' expected identifier`,
              "BAD_USER_INPUT",
            ),
            `SELECT ${token}`,
          ).key,
        ).not.toBe("bql.errors.syntaxError");
      }
    });

    it("never shows the expected-token list", () => {
      const feedback = getQueryErrorFeedback(
        found(26),
        "SELECT 'ab' AS label FROM )",
      );
      expect(JSON.stringify(feedback)).not.toContain("expected");
    });
  });
});
