import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { idColumnError } from "../id-column-guard";

/** w23-routine/153: the engine projects ordinals where stock projects hashes. */
describe("idColumnError", () => {
  it.each([
    "SELECT id FROM postings LIMIT 1",
    "SELECT id FROM entries LIMIT 1",
    "SELECT p.id AS x FROM postings p LIMIT 1",
    "SELECT count(*) FROM postings WHERE id = 'abc'",
    "SELECT count(*) FROM postings WHERE id = 3",
    "SELECT id = id AS e FROM postings LIMIT 1",
    "SELECT narration FROM postings WHERE id != 3 LIMIT 1",
    "SELECT id FROM postings WHERE id IN (1, 2)",
    "SELECT id FROM postings ORDER BY id LIMIT 1",
    "SELECT length(id) AS e FROM postings LIMIT 1",
    "select ID from postings",
    // w31-routine/283: what is still refused beside the grouping and counting forms.
    "SELECT date FROM postings ORDER BY id",
    "SELECT date, count(*) FROM postings GROUP BY date PIVOT BY date, id",
    "SELECT date, count(*) FROM postings GROUP BY date HAVING max(id) > 3",
    "SELECT str(id) AS e, count(*) FROM postings GROUP BY str(id)",
    "SELECT date, sum(number) FROM postings GROUP BY id + 0, date",
    "SELECT date, id, sum(number) FROM postings GROUP BY id, date",
    "SELECT DISTINCT id FROM postings",
    "SELECT count(p.id) FROM postings p",
    "SELECT first(id) AS e, count(*) FROM postings GROUP BY date",
    // A subquery's `id` the outer query projects, compares, or expands.
    "SELECT id FROM (SELECT date, id FROM postings GROUP BY date, id)",
    "SELECT * FROM (SELECT date, id FROM postings GROUP BY date, id)",
    "SELECT date FROM (SELECT date, id FROM postings) WHERE id > 3",
    "SELECT date FROM (SELECT date, id FROM postings) ORDER BY id",
    // A subquery outside FROM, or an `id` renamed on its way out.
    "SELECT date FROM postings WHERE date IN (SELECT id FROM postings)",
    "SELECT n, count(*) FROM (SELECT id AS n FROM postings) GROUP BY n",
    // Two levels: the middle query passes the inner `id` to a star.
    "SELECT * FROM (SELECT x, id FROM (SELECT date AS x, id FROM postings))",
    // w31-routine/519: BALANCES, JOURNAL, and `FROM NOT id` entry filters.
    "SELECT date FROM NOT id = 'abc'",
    "BALANCES FROM id = 'abc'",
    "BALANCES FROM id != 'abc'",
    "BALANCES FROM NOT id = 'abc'",
    "BALANCES FROM id = 3",
    "BALANCES FROM id",
    "BALANCES FROM count(id) > 0",
    "BALANCES AT cost FROM id = 'abc'",
    "BALANCES WHERE id = 'abc'",
    "JOURNAL 'Assets:Bank:Checking' FROM id = 'abc'",
    "JOURNAL 'Assets:Bank:Checking' FROM id != 'abc'",
    "JOURNAL 'Assets:Bank:Checking' FROM NOT id = 'abc'",
    "JOURNAL 'Assets:Bank:Checking' FROM count(id) > 0",
    "JOURNAL 'Assets:Bank:Checking' AT cost FROM id = 'abc'",
    "/* comment */ balances from id = 'abc'",
    "/* comment */ journal 'Assets:Bank:Checking' from not id = 'abc'",
    // w31-routine/539: parenthesized `id` remains refused wherever its value is read.
    "SELECT (id) FROM postings",
    "SELECT ((id)) FROM postings",
    "SELECT (id) FROM postings GROUP BY (id)",
    "SELECT count(id + 0) FROM postings",
    "SELECT count((id + 0)) FROM postings",
    "SELECT count((id) + 0) FROM postings",
    "SELECT count(0 + (id)) FROM postings",
    "SELECT count((id), 1) FROM postings",
    "SELECT count((p.id)) FROM postings p",
    "SELECT foo.count(id) FROM postings",
    "SELECT foo.count((id)) FROM postings",
    "SELECT count(not(id)) FROM postings",
    "SELECT first((id)) AS e, count(*) FROM postings GROUP BY date",
    "SELECT count(*) FROM postings GROUP BY (id + 0)",
    "SELECT count(*) FROM postings GROUP BY ((id) + 0)",
    "SELECT count(*) FROM postings GROUP BY (id) + 0",
    "SELECT count(*) FROM postings GROUP BY -(id)",
    "SELECT count(*) FROM postings GROUP BY (p.id)",
    "SELECT date, count(*) FROM postings GROUP BY str((id))",
    "SELECT count(*) FROM postings GROUP BY (id) ORDER BY (id)",
    "SELECT date, count(*) FROM postings GROUP BY date PIVOT BY date, (id)",
    "SELECT date, count(*) FROM postings GROUP BY date HAVING max((id)) > 3",
    "SELECT count(*) FROM postings WHERE (id) = 'abc'",
    "SELECT count(*) FROM postings WHERE ((id)) = 'abc'",
    "SELECT * FROM (SELECT (id) FROM postings)",
    "SELECT * FROM (SELECT ((id)) FROM postings)",
    "SELECT * FROM (SELECT date, (id) FROM postings GROUP BY date, (id))",
    "SELECT (id) FROM (SELECT (id) FROM postings)",
    "SELECT n, count(*) FROM (SELECT (id) AS n FROM postings) GROUP BY n",
    "SELECT date FROM postings WHERE date IN (SELECT (id) FROM postings)",
    "SELECT count(id) FROM (SELECT (id) FROM postings WHERE (id) = 'abc')",
    "BALANCES FROM count((id)) > 0",
    "JOURNAL 'Assets:Bank:Checking' FROM count((id)) > 0",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not bypass the guard.
    "SELECT '/*', id, '*/' FROM postings LIMIT 1",
    "SELECT '\\', id, 'x' FROM postings LIMIT 1",
    "SELECT /* don't */ id FROM postings LIMIT 1",
    // w31-routine/547: clause-keyword aliases and references never enter GROUP BY
    // or prematurely end an item.
    "SELECT account AS group, id LIMIT 1",
    'SELECT account AS "group", id LIMIT 1',
    "SELECT account AS group, (id) LIMIT 1",
    'SELECT account AS "group", (id) LIMIT 1',
    "SELECT account AS group, ((id)) LIMIT 1",
    "SELECT account AS group, id FROM postings LIMIT 1",
    "SELECT account AS group, id FROM postings GROUP BY account",
    "SELECT account AS order, id LIMIT 1",
    "SELECT account AS having, id LIMIT 1",
    "SELECT account AS pivot, id LIMIT 1",
    "SELECT account AS from, id LIMIT 1",
    "SELECT account AS where, id LIMIT 1",
    "SELECT account AS select, id LIMIT 1",
    "SELECT account AS limit, id LIMIT 1",
    "SELECT account AS as, id LIMIT 1",
    "SELECT account AS group, count(*) GROUP BY account ORDER BY group, id LIMIT 1",
    "SELECT account AS group, count(*) GROUP BY account HAVING group != '' AND id > 0",
    "SELECT account AS group, count(*) GROUP BY account PIVOT BY group, id",
    "SELECT count(*) FROM postings GROUP BY id from",
    "SELECT count(*) FROM postings GROUP BY 1; , id",
    "SELECT account AS group, id FROM (SELECT account AS group, id FROM postings) GROUP BY group, id",
    // w31-routine/612: same-scope AS id never shadows base `id` in SELECT, FROM,
    // WHERE, compound GROUP BY / ORDER BY, or function calls inside HAVING; and
    // aliases never leak across unrelated scopes or past last-wins bare columns.
    "SELECT id AS id FROM postings LIMIT 2",
    "SELECT (id) AS id FROM postings LIMIT 2",
    "SELECT id AS id FROM postings GROUP BY id",
    "SELECT account AS id FROM postings WHERE id = 12",
    "SELECT 1 AS id FROM postings WHERE id = 1",
    "SELECT account AS ID FROM postings WHERE id = 12",
    'SELECT account AS "id" FROM postings WHERE id = 12',
    "SELECT 1 AS id, id FROM postings LIMIT 1",
    "SELECT 1 AS id FROM id = 2",
    "SELECT account AS id FROM postings ORDER BY lower(id)",
    "SELECT 1 AS id, account FROM postings ORDER BY id = 2",
    "SELECT account AS id, count(*) FROM postings GROUP BY account HAVING max(id) = 3",
    "SELECT account AS id, count(*) FROM postings GROUP BY account HAVING lower(id) = 'x'",
    "SELECT account AS id FROM postings GROUP BY id + 0",
    "SELECT account AS id FROM postings GROUP BY lower(id)",
    "SELECT 1 AS id FROM (SELECT id FROM postings WHERE id = 2)",
    "SELECT id FROM postings WHERE 1 IN (SELECT 1 AS id FROM postings)",
    "SELECT id FROM (SELECT 1 AS id, id FROM postings) WHERE id = 2",
    "SELECT * FROM (SELECT id, 1 AS id FROM postings)",
    "SELECT * FROM (SELECT id AS id FROM postings)",
    "SELECT id FROM (SELECT 1 AS id, * FROM postings) WHERE id = 2",
    "SELECT id FROM postings AS id LIMIT 1",
    "SELECT account AS id FROM postings ORDER BY p.id",
  ])("refuses %p", (query) => {
    const refused = idColumnError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("positional ordinals"),
    });
  });

  it("names the forms that work and no merging stand-in", () => {
    const [error] = idColumnError("SELECT id FROM postings")?.errors ?? [];
    expect(error?.message).toContain("GROUP BY key or inside count()");
    expect(error?.hint).toContain("GROUP BY id");
    expect(error?.hint).toContain("merges same-day transactions");
    expect(error?.hint).not.toMatch(/filter|instead of `id`/i);
  });

  it.each([
    // The mention inside a string literal is not syntax.
    "SELECT payee FROM postings WHERE narration = 'id' LIMIT 1",
    // Block comments may name id; `--` is negation, not a comment.
    "SELECT payee /* id */ FROM postings LIMIT 1",
    // Star expansion carries no mention (022 it.905 owns the set).
    "SELECT * FROM postings LIMIT 1",
    // Substring names are not the column.
    "SELECT valid = valid AS e FROM postings LIMIT 1",
    "SELECT identifier FROM postings LIMIT 1",
    // `id` as a table alias qualifies other columns, not itself.
    "SELECT id.payee FROM postings id LIMIT 1",
    // An id( call gets the engine's own syntax error, not this one.
    "SELECT id(1) AS e FROM postings LIMIT 1",
    // w31-routine/519: BALANCES and JOURNAL negative controls.
    "BALANCES",
    "BALANCES AT cost",
    "BALANCES FROM 'trip' IN tags",
    "BALANCES WHERE account = 'Assets:Cash'",
    "BALANCES FROM payee = 'id'",
    'BALANCES FROM payee = "id"',
    "BALANCES FROM /* id */ year = 2026",
    "BALANCES FROM valid = 'x'",
    "JOURNAL 'id'",
    'JOURNAL "id"',
    "JOURNAL 'Assets:Bank:Checking' FROM year = 2026",
    "JOURNAL 'Assets:Bank:Checking' FROM payee = 'id'",
    "JOURNAL 'Assets:Bank:Checking' FROM /* id */ year = 2026",
    // Non-SELECT/BALANCES/JOURNAL statements are out of scope.
    "CHECK id = id",
    "CHECK id = id FROM balances",
    "/* balances */ CHECK id = id",
    "PRINT FROM id = 'abc'",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', 'id' FROM postings LIMIT 1",
    "SELECT '\\', 'id' FROM postings LIMIT 1",
    "SELECT 'id\\' FROM postings LIMIT 1",
    "SELECT /* don't */ 'id' FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(idColumnError(query)).toBeUndefined();
  });

  // w31-routine/283: grouping and counting read which rows share an id, never its
  // value, and stock's per-entry hash partitions rows exactly as the ordinal.
  it.each([
    "SELECT date, payee, narration, sum(weight) AS amount WHERE account ~ '^Expenses:' GROUP BY id, date, payee, narration",
    "SELECT date, sum(weight) AS amount WHERE account ~ '^Expenses:' GROUP BY id, date ORDER BY date",
    "SELECT date, payee, narration, sum(weight) AS amount WHERE account ~ '^Expenses:' GROUP BY id, date, payee, narration HAVING sum(number(weight)) > 200 ORDER BY date",
    "SELECT date, count(*) FROM postings GROUP BY date, id",
    "SELECT date, count(*) FROM postings GROUP BY date, ID;",
    "SELECT count(id) AS n",
    "SELECT payee, COUNT( id ) AS n GROUP BY payee HAVING count(id) > 1 ORDER BY count(id) DESC",
    "SELECT date, count(*) FROM #entries GROUP BY id, date",
    // The customer recipe: the inner query folds each transaction to a row.
    "SELECT merchant, count(id) as n, sum(total) as total FROM (SELECT coalesce(payee, narration) as merchant, id, sum(weight) as total WHERE account ~ '^Expenses:' GROUP BY merchant, id) GROUP BY merchant ORDER BY n DESC",
    // An inner `id` the outer query groups by, or never reads.
    "SELECT payee, count(*) FROM (SELECT payee, id FROM postings) GROUP BY payee, id",
    "SELECT DISTINCT date, payee FROM (SELECT DISTINCT date, payee, id FROM postings)",
    "SELECT date FROM (SELECT date, id FROM postings GROUP BY date, id) ORDER BY date",
    // Two levels, each passing the column only to a grouping.
    "SELECT x, count(id) FROM (SELECT x, id FROM (SELECT date AS x, id FROM postings) GROUP BY x, id) GROUP BY x",
    // w31-routine/539: balanced grouping parentheses around `id` in GROUP BY, count(), and subquery passthrough.
    "SELECT count(*) FROM postings GROUP BY (id)",
    "SELECT count(*) FROM postings GROUP BY ((id))",
    "SELECT count(*) FROM postings GROUP BY (id) LIMIT 3",
    "SELECT date, count(*) FROM postings GROUP BY date, (id)",
    "SELECT date, count(*) FROM postings GROUP BY (id), date",
    "SELECT count(*) FROM postings GROUP BY /* c */ ( /* c */ ID /* c */ )",
    "SELECT count((id)) FROM postings",
    "SELECT count(((id))) FROM postings",
    "SELECT (count((id))) FROM postings",
    "SELECT count(/* c */ ( /* c */ id /* c */ ) /* c */ ) FROM postings",
    "SELECT payee, COUNT(((ID))) AS n GROUP BY payee HAVING count((id)) > 1 ORDER BY count((id)) DESC",
    "SELECT count(id) FROM (SELECT (id) FROM postings)",
    "SELECT count((id)) FROM (SELECT ((id)) FROM postings)",
    "SELECT count(id) FROM (SELECT DISTINCT (id) FROM postings)",
    "SELECT count(*) FROM (SELECT (id) FROM postings) GROUP BY (id)",
    "SELECT x, count((id)) FROM (SELECT x, (id) FROM (SELECT date AS x, (id) FROM postings) GROUP BY x, (id)) GROUP BY x",
    // w31-routine/547: clause-keyword alias references inside GROUP BY do not
    // overwrite the active clause and falsely refuse a valid GROUP BY …, id key.
    "SELECT account AS from, count(*) GROUP BY from, id LIMIT 1",
    'SELECT account AS "from", count(*) GROUP BY from, id LIMIT 1',
    "SELECT account AS where, count(*) GROUP BY where, id LIMIT 1",
    "SELECT account AS order, count(*) GROUP BY order, id LIMIT 1",
    "SELECT account AS limit, count(*) GROUP BY limit, id LIMIT 1",
    "SELECT account AS having, count(*) GROUP BY having, id LIMIT 1",
    "SELECT account AS pivot, count(*) GROUP BY pivot, id LIMIT 1",
    "SELECT account AS select, count(*) GROUP BY select, id LIMIT 1",
    "SELECT account AS group, count(*) GROUP BY group, id LIMIT 1",
    "SELECT account AS as, count(*) GROUP BY as, id LIMIT 1",
    "SELECT account AS by, count(*) GROUP BY by, id LIMIT 1",
    "SELECT account AS from, count(*) GROUP BY from, (id) LIMIT 1",
    "SELECT account AS where, count(*) GROUP BY where, ((id)) LIMIT 1",
    "SELECT account AS from, count(*) GROUP BY id, from LIMIT 1",
    "SELECT account AS from, count(*) GROUP BY (id), from LIMIT 1",
    "SELECT account AS having, count(*) GROUP BY having, id HAVING having = 'Assets:Cash'",
    "SELECT account AS from, count(id) FROM (SELECT account AS from, id FROM postings) GROUP BY from",
    "SELECT account AS from, count((id)) FROM (SELECT account AS from, (id) FROM postings) GROUP BY from, (id)",
    // w31-routine/612: legitimate AS id alias uses in post-SELECT alias
    // positions and outer queries over subqueries projecting AS id.
    "SELECT account AS id FROM postings GROUP BY id",
    "SELECT account AS id FROM postings GROUP BY (id)",
    "SELECT account AS id FROM postings ORDER BY id",
    "SELECT account AS id FROM postings ORDER BY (id) DESC",
    "SELECT account AS ID FROM postings ORDER BY id",
    'SELECT account AS "id" FROM postings GROUP BY id',
    'SELECT account AS "id" FROM postings ORDER BY id',
    "SELECT account AS id, count(*) FROM postings GROUP BY account HAVING id = 'Assets:Checking'",
    "SELECT account AS id, count(*) FROM postings GROUP BY account HAVING (id) = 'Assets:Checking'",
    "SELECT account AS id, count(*) FROM postings GROUP BY account HAVING count(id) > 0",
    "SELECT count(id) AS id FROM postings GROUP BY account HAVING id = 2",
    "SELECT account AS id, year, count(*) FROM postings GROUP BY id, year PIVOT BY id, year",
    "SELECT * FROM (SELECT 'abc' AS id FROM postings) WHERE id = 'abc'",
    "SELECT * FROM (SELECT account AS id FROM postings) WHERE id = 'Assets:Checking'",
    "SELECT id FROM (SELECT 'abc' AS id FROM postings)",
    "SELECT * FROM (SELECT * FROM (SELECT 'abc' AS id FROM postings)) WHERE id = 'abc'",
    "SELECT * FROM (SELECT id FROM (SELECT 'abc' AS id FROM postings)) WHERE id = 'abc'",
    "SELECT id FROM (SELECT id, 1 AS id FROM postings) WHERE id = 1",
    "SELECT id FROM (SELECT 1 AS id, *) WHERE id = 1",
    "SELECT id FROM (SELECT *, 1 AS id FROM postings) WHERE id = 1",
    'SELECT * FROM (SELECT 1 AS "id" FROM postings) WHERE id = 1',
    "SELECT payee AS id FROM postings WHERE FALSE",
  ])("lets %p through", (query) => {
    expect(idColumnError(query)).toBeUndefined();
  });

  it("handles normalized quoted clause-keyword aliases (w31-routine/547)", () => {
    for (const query of [
      'SELECT account AS "group", id LIMIT 1',
      'SELECT account AS "group", (id) LIMIT 1',
      'SELECT account AS "group", count(*) GROUP BY account ORDER BY group, id LIMIT 1',
    ]) {
      const normalized = normalizeBqlQueryForEngine(query);
      expect(idColumnError(normalized)?.errors[0]?.message).toContain(
        "positional ordinals",
      );
    }
    for (const kw of ["from", "where", "order", "limit", "having", "pivot"]) {
      const normalized = normalizeBqlQueryForEngine(
        `SELECT account AS "${kw}", count(*) GROUP BY ${kw}, id LIMIT 1`,
      );
      expect(idColumnError(normalized)).toBeUndefined();
    }
  });
});
