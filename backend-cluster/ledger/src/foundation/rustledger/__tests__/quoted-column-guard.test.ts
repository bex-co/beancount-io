import { quotedColumnError } from "../quoted-column-guard";

/**
 * w23-routine/157, w31-routine/509, w31-routine/515, w31-routine/518,
 * w31-routine/536: the engine literals `"…"` where stock resolves columns, for
 * bare, quoted, and `#`-sigilled FROM tables, postings FROM scope windows and
 * entry filters (including quoted columns inside FROM filter expressions),
 * queries with `AS from`/`AS where` aliases or member-qualified `from`/`where`,
 * and BALANCES / JOURNAL statements.
 */
describe("quotedColumnError", () => {
  it.each([
    'SELECT "narration" LIMIT 1',
    'SELECT "account" LIMIT 1',
    "SELECT count(*) AS n WHERE \"account\" = 'Assets:Cash'",
    'SELECT narration ORDER BY "date" DESC LIMIT 1',
    'SELECT "account", count(*) GROUP BY "account"',
    'SELECT "date" FROM entries LIMIT 1',
    'SELECT "amount" FROM prices LIMIT 1',
    'SELECT upper("payee") LIMIT 1',
    'SELECT p."payee" FROM postings p LIMIT 1',
  ])("refuses %p", (query) => {
    const refused = quotedColumnError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("Quoted identifiers are not supported"),
    });
  });

  it.each([
    ['SELECT "account" FROM #postings LIMIT 2', "account"],
    [
      "SELECT count(*) FROM #postings WHERE \"account\" = 'Assets:US:BofA:Checking'",
      "account",
    ],
    ['SELECT "account", "amount" FROM #balances LIMIT 2', "account"],
    ['SELECT "amount" FROM #balances LIMIT 2', "amount"],
    ['SELECT "payee" FROM #entries LIMIT 2', "payee"],
    ['SELECT "date" FROM #prices LIMIT 2', "date"],
    ['SELECT "name" FROM #commodities LIMIT 2', "name"],
    ['SELECT "account" FROM #accounts LIMIT 2', "account"],
    ['SELECT "type" FROM #events LIMIT 2', "type"],
    ['SELECT "comment" FROM #notes LIMIT 2', "comment"],
    ['SELECT "filename" FROM #documents LIMIT 2', "filename"],
    ['SELECT "payee" FROM #transactions LIMIT 2', "payee"],
    ['SELECT "account" FROM #POSTINGS LIMIT 2', "account"],
    ['SELECT account FROM #postings ORDER BY "date" DESC LIMIT 2', "date"],
    ['SELECT account, count(*) FROM #postings GROUP BY "account"', "account"],
    ['SELECT p."payee" FROM #postings p LIMIT 1', "payee"],
  ])("refuses #-sigilled table query %p naming %s", (query, column) => {
    const refused = quotedColumnError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining(
        `"${column}" reads as the string literal '${column}'`,
      ),
      hint: `Replace "${column}" with the bare column name ${column}.`,
    });
  });

  it.each([
    // Postings FROM scope windows.
    ['SELECT "account" FROM OPEN ON 2026-01-01', "account"],
    ['SELECT "account" FROM CLOSE ON 2026-12-31', "account"],
    ['SELECT "account" FROM CLEAR', "account"],
    [
      'SELECT account FROM OPEN ON 2026-01-01 WHERE "date" > 2026-01-01',
      "date",
    ],
    // Postings FROM entry filters: column op, parenthesized, BETWEEN rewrite,
    // negated, literal-first, and function call.
    ['SELECT "account" FROM year = 2026', "account"],
    ['SELECT "account" FROM (year = 2026)', "account"],
    ['SELECT "account" FROM ((year = 2026))', "account"],
    ["SELECT \"account\" FROM (payee >= 'A' AND payee <= 'Z')", "account"],
    ["SELECT \"account\" FROM NOT flag = '!'", "account"],
    ["SELECT \"account\" FROM NOT (payee >= 'A' AND payee <= 'Z')", "account"],
    ["SELECT \"account\" FROM 'Assets:Cash' IN accounts", "account"],
    ['SELECT "account" FROM 2026 = year', "account"],
    ['SELECT "account" FROM 2026-01-01 <= date', "account"],
    ['SELECT "account" FROM -1 < year', "account"],
    ['SELECT "account" FROM -year < 0', "account"],
    ['SELECT "account" FROM -(year) < 0', "account"],
    ['SELECT "account" FROM TRUE', "account"],
    ['SELECT "account" FROM (TRUE) LIMIT 2', "account"],
    ['SELECT "account" FROM (FALSE)', "account"],
    ['SELECT "account" FROM (NULL)', "account"],
    ['SELECT "account" FROM TRUE AND year = 2026', "account"],
    ['SELECT "account" FROM FALSE OR year = 2026', "account"],
    ['SELECT "account" FROM NULL IS NULL', "account"],
    ["SELECT \"account\" FROM has_account('Assets')", "account"],
    ['SELECT "account" FROM year BETWEEN 2025 AND 2026', "account"],
    ["SELECT \"account\" FROM payee ~ 'Employer'", "account"],
    ['SELECT "account" FROM payee IS NOT NULL', "account"],
    ["SELECT \"account\" FROM flag IN ('*')", "account"],
    ["SELECT \"account\" FROM meta['tag'] = 'v'", "account"],
    ['SELECT "account" FROM accounts IS NOT NULL', "account"],
    ['SELECT "payee" FROM accounts IS NOT NULL', "payee"],
    [
      "SELECT account FROM year = 2026 WHERE \"account\" = 'Assets:Bank:Checking'",
      "account",
    ],
    ['SELECT account FROM year = 2026 GROUP BY "account"', "account"],
    ['SELECT account FROM year = 2026 ORDER BY "date"', "date"],
    // Double-quoted columns inside FROM filter expressions.
    ["SELECT account FROM year = 2026 AND \"flag\" = '*'", "flag"],
    ["SELECT account FROM (\"flag\" = '*')", "flag"],
    ["SELECT account FROM NOT (\"flag\" = '!')", "flag"],
    ["SELECT account FROM \"flag\"='*'", "flag"],
    ['SELECT date, payee FROM "payee" = payee', "payee"],
    ['SELECT date, payee FROM "year" = 2026', "year"],
    ["SELECT date, payee FROM \"flag\" = '*'", "flag"],
    ['SELECT date FROM "payee" IS NOT NULL', "payee"],
    ['SELECT date FROM "year" BETWEEN 2025 AND 2026', "year"],
    ['SELECT account FROM has_account("account")', "account"],
    // Quoted named tables skip only the table-name token, not later clauses.
    ['SELECT "account" FROM "postings" LIMIT 1', "account"],
    [
      'SELECT account FROM "postings" WHERE "account" = \'Assets:Bank:Checking\'',
      "account",
    ],
    ['SELECT "open" FROM "accounts" LIMIT 1', "open"],
    ['SELECT "date" FROM "entries" LIMIT 1', "date"],
    // AS "from" / AS from / AS where aliases, member-qualified from/where, and
    // post-FROM alias references must not hijack top-level FROM / WHERE (w31-routine/536).
    ['SELECT payee AS from, "account" FROM postings', "account"],
    ['SELECT payee AS "from", "account" FROM postings', "account"],
    ['SELECT payee AS /* comment */ from, "account" FROM postings', "account"],
    [
      'SELECT payee AS /* comment */ "account", "payee" FROM postings',
      "payee",
    ],
    ['SELECT date AS from, "payee" FROM entries', "payee"],
    ['SELECT date AS "from", "payee" FROM entries', "payee"],
    ['SELECT payee AS where, "account" FROM postings', "account"],
    ['SELECT payee AS "where", "account" FROM postings', "account"],
    ['SELECT date AS where, "payee" FROM entries', "payee"],
    ['SELECT payee AS from, "account" FROM postings LIMIT 2', "account"],
    [
      "SELECT payee AS from WHERE \"account\" = 'Assets:Bank:Checking'",
      "account",
    ],
    ['SELECT payee AS from, "account" ORDER BY from', "account"],
    ['SELECT payee AS from, "account" GROUP BY from', "account"],
    [
      "SELECT payee AS from, \"account\" WHERE account = 'Assets:Bank:Checking' ORDER BY from",
      "account",
    ],
    ['SELECT entry.from, "account" FROM postings', "account"],
    ['SELECT entry.where, "account" FROM postings', "account"],
    ['SELECT #from, "account" FROM postings', "account"],
    ['SELECT "payee", date AS as FROM entries', "payee"],
    ['SELECT payee AS from, "account" FROM "postings"', "account"],
    ['SELECT payee AS from, "account" FROM year = 2026', "account"],
  ])(
    "refuses postings FROM filter/window or narrowed-table query %p naming %s",
    (query, column) => {
      const refused = quotedColumnError(query);
      expect(refused?.rows).toEqual([]);
      expect(refused?.errors[0]).toMatchObject({
        severity: "error",
        message: expect.stringContaining(
          `"${column}" reads as the string literal '${column}'`,
        ),
        hint: `Replace "${column}" with the bare column name ${column}.`,
      });
    },
  );

  it.each([
    // BALANCES WHERE and FROM expressions (w31-routine/518).
    ["BALANCES WHERE \"account\" = 'Assets:Bank:Checking'", "account"],
    ["BALANCES WHERE \"account\" != 'Assets:Bank:Checking'", "account"],
    ["BALANCES FROM year = 2026 AND \"flag\" = '*'", "flag"],
    ["BALANCES FROM (\"flag\" = '*')", "flag"],
    ["BALANCES FROM \"payee\" = 'TRADER JOES'", "payee"],
    ['BALANCES FROM "year" = 2026', "year"],
    ['BALANCES FROM "payee"', "payee"],
    [
      "BALANCES FROM payee WHERE \"account\" = 'Assets:Bank:Checking'",
      "account",
    ],
    ["BALANCES AT cost FROM \"flag\" = '*'", "flag"],
    ["BALANCES AT cost WHERE \"account\" = 'Assets:Bank:Checking'", "account"],
    ['BALANCES FROM OPEN ON 2026-01-01 WHERE "date" >= 2026-01-01', "date"],
    [
      "/* comment */ balances where \"account\" = 'Assets:Bank:Checking'",
      "account",
    ],
    // JOURNAL FROM expressions (w31-routine/518).
    [
      "JOURNAL 'Assets:Bank:Checking' FROM year = 2026 AND \"flag\" = '*'",
      "flag",
    ],
    ["JOURNAL 'Assets:Bank:Checking' FROM (\"payee\" = 'NETFLIX')", "payee"],
    ["JOURNAL 'Assets:Bank:Checking' FROM \"payee\" = 'NETFLIX'", "payee"],
    ["JOURNAL 'Assets:Bank:Checking' FROM \"payee\"", "payee"],
    ['JOURNAL "Assets:Bank:Checking" FROM "flag" = \'*\'', "flag"],
    ['JOURNAL "date" FROM "flag" = \'*\'', "flag"],
    ['JOURNAL "Assets:Bank:Checking" AT cost FROM "flag" = \'*\'', "flag"],
    ["JOURNAL FROM \"flag\" = '*'", "flag"],
    ["JOURNAL AT cost FROM \"flag\" = '*'", "flag"],
    [
      '/* comment */ journal "Assets:Bank:Checking" /* filter */ from "flag" = \'*\'',
      "flag",
    ],
  ])("refuses BALANCES/JOURNAL query %p naming %s", (query, column) => {
    const refused = quotedColumnError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining(
        `"${column}" reads as the string literal '${column}'`,
      ),
      hint: `Replace "${column}" with the bare column name ${column}.`,
    });
  });

  it.each([
    // Unknown names fall back to literals on both sides.
    'SELECT "nonexistent" LIMIT 1',
    'SELECT "nonexistent" FROM #postings LIMIT 1',
    'SELECT "nonexistent" FROM year = 2026',
    "SELECT account FROM year = 2026 AND \"nonexistent\" = 'x'",
    'SELECT date, payee FROM "NETFLIX" = payee',
    'SELECT date FROM "work" IN tags',
    // Stock's quoted rule is case-sensitive too: literals agree.
    'SELECT "Payee" LIMIT 1',
    'SELECT "Payee" FROM #postings LIMIT 1',
    'SELECT "Payee" FROM year = 2026',
    // Not that table's column: stock literals, like the engine.
    'SELECT "payee" FROM prices LIMIT 1',
    'SELECT "payee" FROM #prices LIMIT 1',
    'SELECT "payee" FROM "accounts"',
    'SELECT "account" FROM "entries"',
    'SELECT "account" FROM entries ORDER BY date',
    // No quotes, no fire.
    "SELECT * FROM postings LIMIT 1",
    "SELECT * FROM #postings LIMIT 1",
    // Quoted alias definitions are skipped (engine reports those itself).
    'SELECT narration AS "payee" LIMIT 1',
    'SELECT account AS "account" FROM #postings LIMIT 1',
    'SELECT account AS "account" FROM year = 2026',
    'SELECT account AS "account" FROM OPEN ON 2026-01-01',
    'SELECT payee AS /* comment */ "account" FROM postings',
    // AS "from" / AS from / AS where valid controls and non-column tables (w31-routine/536).
    'SELECT payee AS "from", account FROM postings',
    'SELECT payee AS from, account FROM postings',
    'SELECT payee AS "from" FROM postings',
    'SELECT payee AS from FROM postings',
    'SELECT payee AS where, account FROM postings',
    'SELECT date AS "from", "account" FROM entries',
    'SELECT date AS from, "account" FROM entries',
    'SELECT date AS where, "account" FROM entries',
    'SELECT "account", date AS as FROM entries',
    'SELECT entry.from, "account" FROM entries',
    'SELECT payee AS from, "account" FROM (SELECT account FROM postings)',
    // Quoted FROM table-name token itself is skipped (115/130's rewrite).
    'SELECT count(*) FROM "postings" LIMIT 1',
    'SELECT account FROM "postings"',
    'SELECT account FROM "accounts"',
    // `options` has no engine table; its table error stays accurate.
    'SELECT "date" FROM options LIMIT 1',
    'SELECT "date" FROM #options LIMIT 1',
    'SELECT "account" FROM options',
    'SELECT "account" FROM "options"',
    // Unproven scopes abstain (the known residual) — even for names
    // that would fire under a proven table.
    'SELECT "payee" FROM (SELECT payee LIMIT 1)',
    'SELECT "account" FROM (SELECT account FROM postings)',
    'SELECT "account" FROM ((SELECT account FROM postings))',
    'SELECT "account" FROM (/* comment */ SELECT account FROM postings)',
    'SELECT "account" FROM (SELECT account FROM #postings)',
    'SELECT "account" FROM ()',
    'SELECT "account" FROM (())',
    'SELECT "account" FROM (',
    'SELECT "payee" FROM nosuchtable LIMIT 1',
    'SELECT "account" FROM nosuchtable',
    'SELECT "account" FROM "nosuchtable"',
    'SELECT "payee" FROM #nosuchtable LIMIT 1',
    // Bare fold-columns (no expression operator following) keep abstaining.
    'SELECT "account" FROM payee',
    'SELECT "account" FROM payee;',
    'SELECT "account" FROM payee LIMIT 1',
    'SELECT "account" FROM year',
    // Non-column table/unknown identifier with expression op abstains so
    // the engine's own column error stands.
    'SELECT "account" FROM postings = 1',
    'SELECT "account" FROM nosuchcol = 1',
    // Dangling FROM punctuation abstains.
    'SELECT "account" FROM -',
    'SELECT "account" FROM -;',
    'SELECT "account" FROM',
    // Whitespace or quotes after `#` are invalid `#` syntax; abstain so
    // the engine's own error or existing path stays untouched.
    'SELECT "account" FROM # postings LIMIT 1',
    'SELECT "account" FROM #"postings" LIMIT 1',
    'SELECT "account" FROM "#postings" LIMIT 1',
    // The quoted text inside a string literal is not syntax.
    `SELECT narration WHERE narration = 'say "payee" hi' LIMIT 1`,
    `BALANCES WHERE narration = 'say "account" hi'`,
    `JOURNAL 'Assets:Bank:Checking' FROM narration = 'say "payee" hi'`,
    // BALANCES and JOURNAL negative controls (w31-routine/518).
    "BALANCES",
    "BALANCES AT cost",
    "BALANCES WHERE account = 'Assets:Bank:Checking'",
    'BALANCES FROM "NETFLIX" = payee',
    "BALANCES FROM \"Payee\" = 'TRADER JOES'",
    "BALANCES AT \"weight\" WHERE account = 'Assets:Bank:Checking'",
    'JOURNAL "Assets:Bank:Checking"',
    'JOURNAL "date"',
    'JOURNAL "date" AT cost',
    'JOURNAL "Assets:FROM"',
    'JOURNAL "Assets:Bank:Checking" FROM "NETFLIX" = payee',
    'JOURNAL "date" FROM "NETFLIX" = payee',
    "JOURNAL 'Assets:Bank:Checking' FROM \"Payee\" = 'NETFLIX'",
    "JOURNAL 'Assets:Bank:Checking' WHERE \"flag\" = '*'",
    // Non-SELECT/BALANCES/JOURNAL statements are out of scope.
    'CHECK "payee" = "payee"',
    "PRINT FROM \"flag\" = '*'",
    '/* select */ CHECK "payee" = "payee"',
  ])("leaves %p alone", (query) => {
    expect(quotedColumnError(query)).toBeUndefined();
  });

  it("names the offending identifier and the bare spelling", () => {
    const refused = quotedColumnError('SELECT "account" LIMIT 1');
    expect(refused?.errors[0]?.message).toContain(
      '"account" reads as the string literal',
    );
    expect(refused?.errors[0]?.hint).toBe(
      'Replace "account" with the bare column name account.',
    );
  });
});
