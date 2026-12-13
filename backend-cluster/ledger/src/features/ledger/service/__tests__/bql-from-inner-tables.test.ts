import { rescueInnerTableFrom } from "../bql-from-inner-tables";

describe("rescueInnerTableFrom", () => {
  it.each([
    "postings",
    "entries",
    "prices",
    "nosuch",
    "close",
    "clear",
    "ACCOUNTS",
  ])("inserts WHERE true after inner bare %s", (name) => {
    expect(
      rescueInnerTableFrom(`SELECT count(*) FROM (SELECT * FROM ${name})`),
    ).toBe(`SELECT count(*) FROM (SELECT * FROM ${name} WHERE true)`);
  });

  // Stock's `#` table spelling (w31-routine/329): raw, the engine refuses
  // `#<table>)` with a syntax error at the subquery's `(`.
  it.each(["#postings", "#transactions", "#entries", "#balances", "#nosuch"])(
    "inserts WHERE true after inner %s",
    (name) => {
      expect(
        rescueInnerTableFrom(`SELECT count(*) FROM (SELECT date FROM ${name})`),
      ).toBe(`SELECT count(*) FROM (SELECT date FROM ${name} WHERE true)`);
    },
  );

  it("rescues an inner # table past whitespace before the paren", () => {
    expect(
      rescueInnerTableFrom(
        "SELECT count(*) FROM (SELECT date FROM #postings )",
      ),
    ).toBe("SELECT count(*) FROM (SELECT date FROM #postings WHERE true )");
  });

  it("rescues an inner # table at nesting depth 2", () => {
    expect(
      rescueInnerTableFrom(
        "SELECT count(*) FROM (SELECT * FROM (SELECT * FROM #postings))",
      ),
    ).toBe(
      "SELECT count(*) FROM (SELECT * FROM (SELECT * FROM #postings WHERE true))",
    );
  });

  // A `#` name is always a table: the engine reports the unknown table
  // rather than folding it as a column or boolean/null entry-filter literal.
  it.each(["#payee", "#true", "#TRUE", "#false", "#FALSE", "#null", "#NULL"])(
    "rescues a # name %s that spells a fold column or literal",
    (name) => {
      expect(
        rescueInnerTableFrom(`SELECT count(*) FROM (SELECT * FROM ${name})`),
      ).toBe(`SELECT count(*) FROM (SELECT * FROM ${name} WHERE true)`);
    },
  );

  it.each([
    // Stock refuses a detached sigil too.
    "SELECT count(*) FROM (SELECT * FROM # postings)",
    "SELECT count(*) FROM (SELECT * FROM #)",
    "SELECT count(*) FROM (SELECT * FROM #1)",
    "SELECT count(*) FROM (SELECT * FROM #postings WHERE date > 2020-01-01)",
    "SELECT count(*) FROM #postings",
  ])("leaves %s alone", (query) => {
    expect(rescueInnerTableFrom(query)).toBe(query);
  });

  it("rescues at nesting depth 2", () => {
    expect(
      rescueInnerTableFrom(
        "SELECT count(*) FROM (SELECT * FROM (SELECT * FROM postings))",
      ),
    ).toBe(
      "SELECT count(*) FROM (SELECT * FROM (SELECT * FROM postings WHERE true))",
    );
  });

  it("matches the FROM keyword case-insensitively", () => {
    expect(
      rescueInnerTableFrom("select count(*) from (select * from postings)"),
    ).toBe("select count(*) from (select * from postings WHERE true)");
  });

  it("rescues past whitespace before the paren", () => {
    expect(
      rescueInnerTableFrom("SELECT count(*) FROM (SELECT * FROM postings  )"),
    ).toBe("SELECT count(*) FROM (SELECT * FROM postings WHERE true  )");
  });

  it("rescues the inner table under outer clauses", () => {
    expect(
      rescueInnerTableFrom(
        "SELECT * FROM (SELECT * FROM postings) WHERE date > 2020-01-01 LIMIT 1",
      ),
    ).toBe(
      "SELECT * FROM (SELECT * FROM postings WHERE true) WHERE date > 2020-01-01 LIMIT 1",
    );
  });

  it.each([
    // Fold columns rely on the native `)`-fold.
    "payee",
    "narration",
    "type",
    // Boolean and null entry-filter literals are case-insensitive (w31-routine/523).
    "TRUE",
    "FALSE",
    "NULL",
    "true",
    "false",
    "null",
    "True",
    "False",
    "Null",
  ])("leaves inner bare %s alone", (name) => {
    const query = `SELECT date FROM (SELECT date FROM ${name})`;
    expect(rescueInnerTableFrom(query)).toBe(query);
  });

  it("leaves inner bare TRUE alone with outer clauses and inner trailing spaces (w31-routine/523)", () => {
    const query = "SELECT date FROM (SELECT date FROM TRUE  ) LIMIT 2";
    expect(rescueInnerTableFrom(query)).toBe(query);
  });

  // The dual `accounts` is table-first everywhere (w23-routine/124): rescued inside
  // parentheses like any table, so it agrees with the outer forms.
  it("rescues the dual `accounts` as a table", () => {
    expect(
      rescueInnerTableFrom("SELECT count(*) FROM (SELECT * FROM accounts)"),
    ).toBe("SELECT count(*) FROM (SELECT * FROM accounts WHERE true)");
  });

  it.each([
    "SELECT count(*) FROM postings",
    "SELECT count(*) FROM postings LIMIT 1",
    "SELECT count(*) FROM (SELECT * FROM postings LIMIT 5)",
    "SELECT count(*) FROM (SELECT * FROM postings WHERE date > 2020-01-01)",
    // Quoted names are the unquote stage's job, which runs first.
    'SELECT count(*) FROM (SELECT * FROM "postings")',
  ])("leaves %s alone", (query) => {
    expect(rescueInnerTableFrom(query)).toBe(query);
  });

  it("ignores FROM inside a string literal", () => {
    const query =
      "SELECT * FROM (SELECT * WHERE narration = 'FROM postings)') LIMIT 1";
    expect(rescueInnerTableFrom(query)).toBe(query);
  });

  it("returns an unterminated literal unchanged", () => {
    const query =
      "SELECT * FROM (SELECT * FROM postings WHERE narration = 'oops)";
    expect(rescueInnerTableFrom(query)).toBe(query);
  });
});
