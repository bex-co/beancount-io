import { foldBqlColumnFrom } from "../bql-from-fold";

describe("foldBqlColumnFrom", () => {
  it("parenthesizes a bare-EOF fold name", () => {
    expect(foldBqlColumnFrom("SELECT count(*) FROM payee")).toBe(
      "SELECT count(*) FROM (payee)",
    );
  });

  it("preserves trailing whitespace after a bare-EOF fold name", () => {
    expect(foldBqlColumnFrom("SELECT count(*) FROM payee  \n")).toBe(
      "SELECT count(*) FROM (payee)  \n",
    );
  });

  it("parenthesizes a with-clause fold name", () => {
    expect(foldBqlColumnFrom("SELECT count(*) FROM payee LIMIT 1")).toBe(
      "SELECT count(*) FROM (payee) LIMIT 1",
    );
  });

  it.each([
    [
      "SELECT count(*) FROM narration WHERE date > 2020-01-01",
      "SELECT count(*) FROM (narration) WHERE date > 2020-01-01",
    ],
    [
      "SELECT flag, count(*) FROM flag GROUP BY flag",
      "SELECT flag, count(*) FROM (flag) GROUP BY flag",
    ],
    [
      "SELECT * FROM narration ORDER BY date LIMIT 1",
      "SELECT * FROM (narration) ORDER BY date LIMIT 1",
    ],
  ])("wraps %s as an entry filter", (query, expected) => {
    expect(foldBqlColumnFrom(query)).toBe(expected);
  });

  it.each([
    "SELECT * FROM payee LIMIT 1",
    "SELECT * FROM payee WHERE year = 2026 LIMIT 1",
    "SELECT * FROM payee ORDER BY year LIMIT 1",
    "SELECT DISTINCT * FROM payee WHERE weight > 0 LIMIT 1",
    "select * from payee where year = 2026 limit 1",
    "SELECT *, date FROM payee LIMIT 1",
    "SELECT date, * FROM payee LIMIT 1",
    "SELECT *, balance FROM payee LIMIT 1",
    "SELECT *, weight FROM payee LIMIT 1",
    "SELECT DISTINCT *, date FROM payee LIMIT 1",
    "SELECT distinct *, date FROM payee LIMIT 1",
    "SELECT DISTINCT * FROM payee LIMIT 1",
    "SELECT distinct * FROM payee LIMIT 1",
    "SELECT Distinct * FROM payee LIMIT 1",
    "select distinct * from payee limit 1",
    "SELECT DISTINCT* FROM payee LIMIT 1",
    "SELECT distinct* FROM payee LIMIT 1",
    "SELECT ALL * FROM payee LIMIT 1",
    "SELECT all * FROM payee LIMIT 1",
    "SELECT All * FROM payee LIMIT 1",
    "SELECT distinct payee FROM payee LIMIT 1",
    "SELECT distinct_col * FROM payee LIMIT 1",
    "SELECT 2 * number FROM payee LIMIT 1",
    "SELECT * AS x FROM payee LIMIT 1",
    "SELECT *, id FROM payee LIMIT 1",
  ])(
    "parenthesizes %s without introducing a subquery (w31-routine/496, w31-routine/516)",
    (query) => {
      expect(foldBqlColumnFrom(query)).toBe(
        query.replace(/(from\s+)payee\b/i, "$1(payee)"),
      );
    },
  );

  it("leaves a trailing-terminator query alone (already folds)", () => {
    const query = "SELECT count(*) FROM payee;";
    expect(foldBqlColumnFrom(query)).toBe(query);
  });

  it("leaves a paren-terminated name alone (already folds)", () => {
    const query = "SELECT * FROM (SELECT * FROM payee)";
    expect(foldBqlColumnFrom(query)).toBe(query);
  });

  it("leaves an already-parenthesized fold name alone (idempotent)", () => {
    const query = "SELECT * FROM (payee) WHERE year = 2026 LIMIT 1";
    expect(foldBqlColumnFrom(query)).toBe(query);
  });

  it.each([
    // Dual: stock tables it in every form.
    "accounts",
    // Stock crashes / errors: every form must error loudly instead.
    "balance",
    "cost",
    "units",
    "transaction",
    // Engine yields 0 natively while stock folds: loud, not silent [[0]] (w23-routine/125).
    "filename",
    "lineno",
    "meta",
    "location",
    "id",
    // Tables and keywords: never folded.
    "entries",
    "postings",
    "prices",
    "close",
    "open",
    "clear",
    "nosuch",
  ])("leaves %s alone in bare and with-clause forms", (name) => {
    expect(foldBqlColumnFrom(`SELECT count(*) FROM ${name}`)).toBe(
      `SELECT count(*) FROM ${name}`,
    );
    expect(foldBqlColumnFrom(`SELECT count(*) FROM ${name} LIMIT 1`)).toBe(
      `SELECT count(*) FROM ${name} LIMIT 1`,
    );
  });

  it.each([
    "account",
    "cost_currency",
    "cost_date",
    "cost_label",
    "cost_number",
    "currency",
    "date",
    "day",
    "description",
    "entry",
    "flag",
    "links",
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
  ])("folds %s", (name) => {
    expect(foldBqlColumnFrom(`SELECT count(*) FROM ${name}`)).toBe(
      `SELECT count(*) FROM (${name})`,
    );
    expect(foldBqlColumnFrom(`SELECT count(*) FROM ${name} LIMIT 1`)).toBe(
      `SELECT count(*) FROM (${name}) LIMIT 1`,
    );
  });

  it.each([
    "TRUE",
    "FALSE",
    "NULL",
    "true",
    "false",
    "null",
    "True",
    "False",
    "Null",
  ])("parenthesizes bare and with-clause FROM %s (w31-routine/523)", (lit) => {
    expect(foldBqlColumnFrom(`SELECT date FROM ${lit}`)).toBe(
      `SELECT date FROM (${lit})`,
    );
    expect(foldBqlColumnFrom(`SELECT date FROM ${lit} LIMIT 2`)).toBe(
      `SELECT date FROM (${lit}) LIMIT 2`,
    );
    expect(foldBqlColumnFrom(`SELECT date FROM ${lit} WHERE year = 2026`)).toBe(
      `SELECT date FROM (${lit}) WHERE year = 2026`,
    );
    expect(foldBqlColumnFrom(`SELECT date FROM ${lit} ORDER BY date`)).toBe(
      `SELECT date FROM (${lit}) ORDER BY date`,
    );
    expect(
      foldBqlColumnFrom(`SELECT date FROM (SELECT date FROM ${lit} LIMIT 1)`),
    ).toBe(`SELECT date FROM (SELECT date FROM (${lit}) LIMIT 1)`);
  });

  it.each([
    ["BALANCES FROM TRUE", "BALANCES FROM (TRUE)"],
    ["BALANCES FROM FALSE", "BALANCES FROM (FALSE)"],
    ["BALANCES FROM NULL", "BALANCES FROM (NULL)"],
    ["JOURNAL 'Assets:Cash' FROM TRUE", "JOURNAL 'Assets:Cash' FROM (TRUE)"],
  ])("parenthesizes %s consistently (w31-routine/523)", (query, expected) => {
    expect(foldBqlColumnFrom(query)).toBe(expected);
  });

  it.each([
    [
      "SELECT date FROM (SELECT date FROM TRUE) LIMIT 2",
      "SELECT date FROM (SELECT date FROM (TRUE)) LIMIT 2",
    ],
    [
      "SELECT date FROM (SELECT date FROM FALSE)",
      "SELECT date FROM (SELECT date FROM (FALSE))",
    ],
    [
      "SELECT date FROM (SELECT date FROM null )",
      "SELECT date FROM (SELECT date FROM (null) )",
    ],
  ])(
    "parenthesizes a literal before a subquery's `)`, which 0.25 reads as a table (w6/m14): %s",
    (query, expected) => {
      expect(foldBqlColumnFrom(query)).toBe(expected);
    },
  );

  it.each([
    "SELECT date FROM (TRUE) LIMIT 2",
    "SELECT date FROM TRUE;",
    "SELECT date FROM FALSE;",
    "SELECT date FROM NULL;",
    "SELECT date FROM TRUE AND year = 2026",
    "SELECT date FROM FALSE OR year = 2026",
    "SELECT date FROM NULL IS NULL",
    "SELECT date FROM TRUE = TRUE",
    'SELECT date FROM "true"',
    'SELECT date FROM "TRUE" LIMIT 2',
    "SELECT date FROM #true",
    "SELECT date FROM #TRUE LIMIT 2",
  ])("leaves literal control %s untouched (w31-routine/523)", (query) => {
    expect(foldBqlColumnFrom(query)).toBe(query);
  });

  it("is case-sensitive on the fold name, insensitive on the keyword", () => {
    expect(foldBqlColumnFrom("SELECT count(*) FROM PAYEE LIMIT 1")).toBe(
      "SELECT count(*) FROM PAYEE LIMIT 1",
    );
    expect(foldBqlColumnFrom("select count(*) from payee limit 1")).toBe(
      "select count(*) from (payee) limit 1",
    );
  });

  it("ignores FROM inside a string literal", () => {
    const query = `SELECT * WHERE narration = 'FROM payee LIMIT 1' LIMIT 1`;
    expect(foldBqlColumnFrom(query)).toBe(query);
  });

  it("leaves a quoted name for the unquote stage", () => {
    const query = 'SELECT count(*) FROM "payee" LIMIT 1';
    expect(foldBqlColumnFrom(query)).toBe(query);
  });

  it("keeps hidden projections in postings scope", () => {
    expect(foldBqlColumnFrom("SELECT type FROM narration LIMIT 1")).toBe(
      "SELECT type FROM (narration) LIMIT 1",
    );
  });

  it("parenthesizes an inner with-clause fold and leaves outer * untouched", () => {
    expect(
      foldBqlColumnFrom("SELECT * FROM (SELECT date FROM payee LIMIT 1)"),
    ).toBe("SELECT * FROM (SELECT date FROM (payee) LIMIT 1)");
  });

  it("parenthesizes when a second statement follows the terminator", () => {
    expect(foldBqlColumnFrom("SELECT * FROM payee; SELECT 1")).toBe(
      "SELECT * FROM (payee); SELECT 1",
    );
  });

  it("parenthesizes even with no owning SELECT", () => {
    expect(foldBqlColumnFrom("FROM payee LIMIT 1")).toBe(
      "FROM (payee) LIMIT 1",
    );
  });

  it("parenthesizes past an alias the engine rejects either way", () => {
    expect(foldBqlColumnFrom("SELECT * FROM payee AS p")).toBe(
      "SELECT * FROM (payee) AS p",
    );
  });

  it("returns an unterminated literal unchanged", () => {
    const query = "SELECT * FROM payee WHERE narration = 'oops LIMIT 1";
    expect(foldBqlColumnFrom(query)).toBe(query);
  });
  it.each([
    "SELECT COUNT(*) FROM year > 2026",
    "SELECT COUNT(*) FROM year = 2026",
    "SELECT COUNT(*) FROM year != 2026",
    "SELECT COUNT(*) FROM year <= 2026",
    "SELECT COUNT(*) FROM year >= 2026",
    "SELECT account FROM month < 8 LIMIT 1",
    "SELECT COUNT(*) FROM date > 2026-12-31",
    "SELECT account FROM account ~ 'Cash' LIMIT 1",
    "SELECT COUNT(*) FROM year = 2026 AND month = 4",
    "SELECT COUNT(*) FROM year IN (2025, 2026)",
    "SELECT COUNT(*) FROM year BETWEEN 2025 AND 2026",
    "SELECT COUNT(*) FROM payee IS NULL",
    "SELECT COUNT(*) FROM year NOT IN (2025)",
    "SELECT COUNT(*) FROM year OR month = 1",
    "SELECT COUNT(*) FROM year + 1 > 2026",
    "SELECT COUNT(*) FROM year-1 > 2025",
    "SELECT COUNT(*) FROM year * 2 > 4000",
    "SELECT COUNT(*) FROM year / 2 > 1000",
  ])("leaves an expression filter untouched: %s (w23-routine/212)", (query) => {
    expect(foldBqlColumnFrom(query)).toBe(query);
  });

  it("still wraps when a name merely starts like an operator keyword", () => {
    expect(foldBqlColumnFrom("SELECT count(*) FROM payee ORDER BY date")).toBe(
      "SELECT count(*) FROM (payee) ORDER BY date",
    );
    expect(foldBqlColumnFrom("SELECT count(*) FROM payee WHERE true")).toBe(
      "SELECT count(*) FROM (payee) WHERE true",
    );
  });
});
