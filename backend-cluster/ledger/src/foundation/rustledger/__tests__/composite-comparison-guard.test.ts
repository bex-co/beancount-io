import { compositeComparisonError } from "../composite-comparison-guard";

/** w23-routine/128: the engine answers composite `=` / `!=` constant-False/True. */
describe("compositeComparisonError", () => {
  it.each([
    "SELECT tags = tags AS e FROM postings LIMIT 1",
    "SELECT tags != tags AS e FROM postings LIMIT 1",
    "SELECT position = position AS e FROM postings LIMIT 1",
    "SELECT balance = balance AS e FROM postings LIMIT 1",
    "SELECT cost(position) = cost(position) AS e FROM postings LIMIT 1",
    "SELECT count(*) FROM postings WHERE meta = meta",
    "SELECT tags = links AS e FROM postings LIMIT 1",
    "SELECT entry = entry AS e FROM postings LIMIT 1",
    // Stock refuses when either side is composite.
    "SELECT tags = 'x' AS e FROM postings LIMIT 1",
    "SELECT payee = tags AS e FROM postings LIMIT 1",
    "SELECT value(position) != value(balance) AS e FROM postings LIMIT 1",
    // Aggregates over composite arguments stay composite.
    "SELECT sum(position) = sum(position) AS e FROM postings LIMIT 1",
    "SELECT first(tags) = last(tags) AS e FROM postings LIMIT 1",
    "SELECT sum(DISTINCT tags) = sum(tags) AS e FROM postings LIMIT 1",
    "SELECT sum(cost(position)) = sum(number) AS e FROM postings LIMIT 1",
    // Dotted and lowercase spellings.
    "SELECT p.tags = p.tags AS e FROM postings p LIMIT 1",
    "select meta != meta from postings",
    // w23-routine/152: bare amount/set columns stock also refuses.
    "SELECT weight = weight AS e FROM postings LIMIT 1",
    "SELECT weight != weight AS e FROM postings LIMIT 1",
    "SELECT price = price AS e FROM postings LIMIT 1",
    "SELECT price != price AS e FROM postings LIMIT 1",
    "SELECT amount = amount AS e FROM prices LIMIT 1",
    "SELECT amount != amount AS e FROM balances LIMIT 1",
    "SELECT other_accounts = other_accounts AS e FROM postings LIMIT 1",
    "SELECT other_accounts != other_accounts AS e FROM postings LIMIT 1",
    "SELECT accounts = accounts AS e FROM postings LIMIT 1",
    "SELECT accounts = accounts AS e FROM entries LIMIT 1",
    "SELECT weight = 'x' AS e FROM postings LIMIT 1",
    // w31-routine/519: BALANCES and JOURNAL statements.
    "BALANCES FROM tags = tags",
    "BALANCES FROM tags != tags",
    "BALANCES FROM accounts = accounts",
    "BALANCES FROM accounts != accounts",
    "BALANCES WHERE balance = balance",
    "BALANCES WHERE balance != balance",
    "BALANCES AT cost FROM tags = tags",
    "BALANCES FROM OPEN ON 2024-01-01 WHERE balance = balance",
    "JOURNAL 'Assets:Bank:Checking' FROM tags = tags",
    "JOURNAL 'Assets:Bank:Checking' FROM tags != tags",
    "JOURNAL 'Assets:Bank:Checking' FROM accounts = accounts",
    "JOURNAL 'Assets:Bank:Checking' FROM accounts != accounts",
    "JOURNAL 'Assets:Bank:Checking' AT cost FROM meta = meta",
    "/* comment */ balances from tags = tags",
    "/* comment */ journal 'Assets:Bank:Checking' from accounts = accounts",
  ])("refuses %p", (query) => {
    const refused = compositeComparisonError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("composite BQL values"),
    });
  });

  it.each([
    "SELECT payee = payee AS e FROM postings LIMIT 1",
    "SELECT count(tags) = count(tags) AS e FROM postings LIMIT 1",
    "SELECT length(tags) = 2 AS e FROM postings LIMIT 1",
    "SELECT tags FROM postings WHERE payee = 'x' LIMIT 1",
    "SELECT date = 2024-01-01 AS e FROM postings LIMIT 1",
    "SELECT number != 0 AS e FROM postings LIMIT 1",
    // An AS alias may retype the name; the guard stays out.
    "SELECT 1 AS tags FROM postings WHERE tags = 1",
    // The comparison inside a string literal or block comment is not syntax.
    "SELECT narration WHERE narration = 'tags = tags'",
    "SELECT payee /* tags = tags */ FROM postings LIMIT 1",
    // meta() is a scalar accessor, not the dict column.
    "SELECT meta('x') = meta('y') AS e FROM postings LIMIT 1",
    // open/close self-equality answers correctly; out of scope.
    "SELECT open = open AS e FROM accounts LIMIT 1",
    // Inequalities are already loud natively; not this guard's job.
    "SELECT tags < tags AS e FROM postings LIMIT 1",
    // Substring names are not the columns.
    "SELECT stages = stages AS e FROM postings LIMIT 1",
    // w23-routine/152: word boundaries hold for the new names on both sides.
    "SELECT weight_class = weight_class AS e FROM postings LIMIT 1",
    "SELECT unit_price = unit_price AS e FROM postings LIMIT 1",
    // An AS alias may retype a new name too; the guard stays out.
    "SELECT 1 AS weight FROM postings WHERE weight = 1",
    "SELECT * FROM postings LIMIT 1",
    // w31-routine/519: BALANCES and JOURNAL negative controls.
    "BALANCES",
    "BALANCES AT cost",
    "BALANCES FROM 'trip' IN tags",
    "BALANCES WHERE account = 'Assets:Cash'",
    "BALANCES AT cost WHERE account = 'Assets:Cash'",
    "BALANCES FROM narration = 'tags = tags'",
    "BALANCES FROM /* tags = tags */ year = 2026",
    "JOURNAL 'Assets:Bank:Checking' FROM 'trip' IN tags",
    "JOURNAL 'Assets:Bank:Checking' FROM year = 2026",
    "JOURNAL 'tags = tags'",
    'JOURNAL "tags = tags"',
    // Non-SELECT/BALANCES/JOURNAL statements are out of scope.
    "CHECK tags = tags",
    "CHECK tags = tags FROM balances",
    "/* select */ CHECK tags = tags",
    "PRINT FROM tags = tags",
  ])("leaves %p alone", (query) => {
    expect(compositeComparisonError(query)).toBeUndefined();
  });
});
