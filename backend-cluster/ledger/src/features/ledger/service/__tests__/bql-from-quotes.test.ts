import { FOLD_COLUMNS } from "../bql-from-fold";
import { unquoteBqlFromTables } from "../bql-from-quotes";

describe("unquoteBqlFromTables", () => {
  it("blanks the quotes around a FROM table name, keeping length", () => {
    const query = 'SELECT count(*) FROM "entries" LIMIT 1';
    const out = unquoteBqlFromTables(query);
    expect(out).toBe("SELECT count(*) FROM  entries  LIMIT 1");
    expect(out.length).toBe(query.length);
  });

  it("matches the FROM keyword case-insensitively", () => {
    expect(unquoteBqlFromTables('select 1 from "prices"')).toBe(
      "select 1 from  prices ",
    );
  });

  it("handles no space between FROM and the quote", () => {
    expect(unquoteBqlFromTables('SELECT 1 FROM"entries"')).toBe(
      "SELECT 1 FROM entries ",
    );
  });

  it("rewrites every quoted FROM, including inside subqueries", () => {
    expect(
      unquoteBqlFromTables(
        'SELECT * FROM (SELECT * FROM "entries" LIMIT 1) LIMIT 1',
      ),
    ).toBe("SELECT * FROM (SELECT * FROM  entries  LIMIT 1) LIMIT 1");
  });

  it("returns an unquoted query unchanged", () => {
    const query = "SELECT count(*) FROM entries LIMIT 1";
    expect(unquoteBqlFromTables(query)).toBe(query);
  });

  it("ignores FROM inside a string literal", () => {
    const query = `SELECT * WHERE narration = 'FROM "entries"' LIMIT 1`;
    expect(unquoteBqlFromTables(query)).toBe(query);
  });

  it("ignores identifier text containing from", () => {
    const query = 'SELECT fromage FROM "entries" LIMIT 1';
    expect(unquoteBqlFromTables(query)).toBe(
      "SELECT fromage FROM  entries  LIMIT 1",
    );
  });

  it("leaves a single-quoted name alone", () => {
    const query = "SELECT count(*) FROM 'entries' LIMIT 1";
    expect(unquoteBqlFromTables(query)).toBe(query);
  });

  it.each([
    'SELECT 1 FROM "entries x" LIMIT 1',
    'SELECT 1 FROM "e-n-t-r-i-e-s" LIMIT 1',
    'SELECT 1 FROM "" LIMIT 1',
  ])("leaves a non-identifier quoted name alone: %s", (query) => {
    expect(unquoteBqlFromTables(query)).toBe(query);
  });

  it("leaves identifier text glued to the closing quote alone", () => {
    const query = 'SELECT 1 FROM "entries"x LIMIT 1';
    expect(unquoteBqlFromTables(query)).toBe(query);
  });

  it("returns an unterminated quote unchanged", () => {
    const query = 'SELECT 1 FROM "entries LIMIT 1';
    expect(unquoteBqlFromTables(query)).toBe(query);
  });

  it("rewrites before a trailing terminator", () => {
    expect(unquoteBqlFromTables('SELECT count(*) FROM "entries";')).toBe(
      "SELECT count(*) FROM  entries ;",
    );
  });

  it("rewrites before a closing paren (inner tables, w23-routine/130)", () => {
    expect(
      unquoteBqlFromTables('SELECT count(*) FROM (SELECT * FROM "entries")'),
    ).toBe("SELECT count(*) FROM (SELECT * FROM  entries )");
  });

  it.each([
    ['SELECT count(*) FROM "entries"', "SELECT count(*) FROM  entries "],
    [
      'SELECT count(*) FROM "entries" WHERE year = 2026',
      "SELECT count(*) FROM  entries  WHERE year = 2026",
    ],
    [
      'SELECT * FROM "entries" ORDER BY date',
      "SELECT * FROM  entries  ORDER BY date",
    ],
    [
      'SELECT * FROM "entries" GROUP BY date',
      "SELECT * FROM  entries  GROUP BY date",
    ],
    [
      'SELECT count(*) FROM "entries" LIMIT 1',
      "SELECT count(*) FROM  entries  LIMIT 1",
    ],
    ['SELECT * FROM "entries" AS e', "SELECT * FROM  entries  AS e"],
    ['SELECT * FROM "entries" e', "SELECT * FROM  entries  e"],
    [
      'SELECT count(*) FROM "entries" /* note */ LIMIT 1',
      "SELECT count(*) FROM  entries  /* note */ LIMIT 1",
    ],
    ['SELECT * FROM "accounts"', "SELECT * FROM  accounts "],
    [
      'SELECT count(*) FROM "nosuchtable"',
      "SELECT count(*) FROM  nosuchtable ",
    ],
    [
      'SELECT * FROM (SELECT * FROM "accounts")',
      "SELECT * FROM (SELECT * FROM  accounts )",
    ],
    [
      '  \n\t select count(*) from "entries"',
      "  \n\t select count(*) from  entries ",
    ],
    [
      '/* lead */ SELECT count(*) FROM "entries"',
      "/* lead */ SELECT count(*) FROM  entries ",
    ],
    [
      '/* c1 */ /* c2 */ SELECT * FROM "accounts"',
      "/* c1 */ /* c2 */ SELECT * FROM  accounts ",
    ],
  ])(
    "still unquotes SELECT and inner subquery FROM table names: %s",
    (query, expected) => {
      expect(unquoteBqlFromTables(query)).toBe(expected);
    },
  );

  it.each([
    'SELECT date, payee FROM "payee" = payee',
    'SELECT date, payee FROM "year" = 2026',
    "SELECT date, payee FROM \"flag\" = '*'",
    'SELECT date, payee FROM "NETFLIX" = payee',
    'SELECT date FROM "work" IN tags',
    'SELECT date FROM "payee" IS NOT NULL',
    'SELECT date FROM "year" BETWEEN 2025 AND 2026',
    'SELECT date FROM "payee" AND year = 2026',
    'SELECT date FROM "payee" OR year = 2026',
    "SELECT date FROM \"payee\" NOT IN ('A')",
    'SELECT date FROM "payee" != payee',
    'SELECT date FROM "year" < 2027',
    'SELECT date FROM "year" > 2025',
    "SELECT date FROM \"payee\" ~ 'NET'",
    'SELECT date FROM "year" + 1 = 2027',
    'SELECT date FROM "year" - 1 = 2025',
    'SELECT date FROM "year" * 2 = 4052',
    'SELECT date FROM "year" / 2 = 1013',
    'SELECT date FROM "year" % 2 = 0',
    "SELECT date FROM \"meta\" ['tag'] = 'v'",
    'SELECT date, payee FROM"payee" = payee',
    'SELECT date, payee FROM "payee" /* note */ = payee',
    "SELECT date FROM \"true\" = 'true'",
    'SELECT * FROM (SELECT date FROM "payee" = payee)',
    'SELECT * FROM (SELECT date, payee FROM "NETFLIX" = payee)',
  ])(
    "leaves SELECT FROM entry-filter expressions untouched (w31-routine/524): %s",
    (query) => {
      expect(unquoteBqlFromTables(query)).toBe(query);
    },
  );

  it.each([
    ['SELECT date FROM "true"', "SELECT date FROM #true "],
    ['SELECT date FROM "TRUE"', "SELECT date FROM #TRUE "],
    ['SELECT date FROM "false"', "SELECT date FROM #false "],
    ['SELECT date FROM "FALSE" LIMIT 2', "SELECT date FROM #FALSE  LIMIT 2"],
    ['SELECT date FROM "null"', "SELECT date FROM #null "],
    ['SELECT date FROM "NULL";', "SELECT date FROM #NULL ;"],
    [
      'SELECT date FROM (SELECT date FROM "true")',
      "SELECT date FROM (SELECT date FROM #true )",
    ],
    ['SELECT date FROM"true"', "SELECT date FROM #true "],
  ])(
    "rewrites quoted boolean/null FROM table names to #-sigilled tables (w31-routine/523): %s",
    (query, expected) => {
      expect(unquoteBqlFromTables(query)).toBe(expected);
    },
  );

  it.each([
    ['SELECT count(*) FROM "payee"', "SELECT count(*) FROM #payee "],
    ['SELECT count(*) FROM "date"', "SELECT count(*) FROM #date "],
    ['SELECT count(*) FROM "year"', "SELECT count(*) FROM #year "],
    ['SELECT * FROM "payee" LIMIT 2', "SELECT * FROM #payee  LIMIT 2"],
    ['SELECT count(*) FROM "payee";', "SELECT count(*) FROM #payee ;"],
    [
      'SELECT count(*) FROM (SELECT * FROM "payee")',
      "SELECT count(*) FROM (SELECT * FROM #payee )",
    ],
    [
      'SELECT count(*) FROM (SELECT * FROM "date")',
      "SELECT count(*) FROM (SELECT * FROM #date )",
    ],
    ['SELECT count(*) FROM"payee"', "SELECT count(*) FROM #payee "],
    ['SELECT date FROM "Year" LIMIT 1', "SELECT date FROM #Year  LIMIT 1"],
  ])(
    "rewrites quoted FOLD_COLUMNS FROM table names to #-sigilled tables (w31-routine/526): %s",
    (query, expected) => {
      expect(unquoteBqlFromTables(query)).toBe(expected);
    },
  );

  it("rewrites every FOLD_COLUMNS member to a #-sigilled table in top-level and subquery forms (w31-routine/526)", () => {
    for (const column of FOLD_COLUMNS) {
      expect(unquoteBqlFromTables(`SELECT count(*) FROM "${column}"`)).toBe(
        `SELECT count(*) FROM #${column} `,
      );
      expect(
        unquoteBqlFromTables(
          `SELECT count(*) FROM (SELECT * FROM "${column}")`,
        ),
      ).toBe(`SELECT count(*) FROM (SELECT * FROM #${column} )`);
    }
  });

  it.each([
    "accounts",
    "balances",
    "commodities",
    "documents",
    "entries",
    "events",
    "notes",
    "postings",
    "prices",
    "transactions",
  ])(
    "unquotes real system table %s without # sigil and never includes it in FOLD_COLUMNS (w31-routine/526)",
    (table) => {
      expect(FOLD_COLUMNS.has(table)).toBe(false);
      expect(unquoteBqlFromTables(`SELECT count(*) FROM "${table}"`)).toBe(
        `SELECT count(*) FROM  ${table} `,
      );
    },
  );

  it.each([
    // 0.24 read the unquoted `PAYEE` as a missing table; 0.25 folds it to the
    // column, so it is sigilled like `"payee"` (w6/m14).
    ['SELECT count(*) FROM "PAYEE"', "SELECT count(*) FROM #PAYEE "],
    [
      'SELECT count(*) FROM (SELECT * FROM "PAYEE")',
      "SELECT count(*) FROM (SELECT * FROM #PAYEE )",
    ],
    ["SELECT count(*) FROM payee", "SELECT count(*) FROM payee"],
  ])(
    "sigils uppercase quoted fold columns and leaves unquoted fold columns untouched (w31-routine/526): %s",
    (query, expected) => {
      expect(unquoteBqlFromTables(query)).toBe(expected);
    },
  );

  it.each([
    'BALANCES FROM "NETFLIX" = payee',
    "JOURNAL 'Assets:Bank:Checking' FROM \"NETFLIX\" = payee",
    'BALANCES FROM "Groceries" = narration',
    "BALANCES FROM \"Payee\" = 'TRADER JOES'",
    'BALANCES FROM "work" IN tags',
    "BALANCES FROM \"payee\" = 'TRADER JOES'",
    'PRINT FROM "NETFLIX" = payee',
    '  balances from "NETFLIX" = payee',
    '/* note */ BALANCES FROM "NETFLIX" = payee',
    'BALANCES AT units FROM "NETFLIX" = payee',
    'BALANCES FROM "entries"',
    'JOURNAL "Assets:Bank:Checking" FROM "NETFLIX" = payee',
    "JOURNAL 'SELECT' FROM \"NETFLIX\" = payee",
    'BALANCES FROM "SELECT" = payee',
    'SELECT_FOO FROM "entries"',
    '/* unclosed SELECT * FROM "entries"',
  ])(
    "leaves non-SELECT FROM string literals untouched (w31-routine/517): %s",
    (query) => {
      expect(unquoteBqlFromTables(query)).toBe(query);
    },
  );
});
