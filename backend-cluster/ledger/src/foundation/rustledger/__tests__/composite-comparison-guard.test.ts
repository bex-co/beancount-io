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
    // w31-routine/534: parenthesized composite operands across SELECT, BALANCES, JOURNAL.
    "SELECT (tags) = (tags) FROM postings LIMIT 2",
    "SELECT (tags) != (tags) FROM postings LIMIT 2",
    "SELECT (position) = (position) FROM postings LIMIT 2",
    "SELECT ((balance)) = ((balance)) FROM postings LIMIT 2",
    "SELECT (tags) = tags FROM postings LIMIT 2",
    "SELECT tags = (tags) FROM postings LIMIT 2",
    "SELECT (tags) = 'x' FROM postings LIMIT 2",
    "SELECT 'x' = (tags) FROM postings LIMIT 2",
    "SELECT (p.tags) = (p.tags) FROM postings p LIMIT 2",
    "SELECT (tags = tags) = TRUE FROM postings LIMIT 2",
    "SELECT count(*) FROM postings WHERE NOT (units(position) = units(position))",
    "BALANCES WHERE (balance) = (balance)",
    "BALANCES WHERE (balance) != (balance)",
    "BALANCES WHERE (account_balance) = (account_balance)",
    "JOURNAL 'Assets:Bank:Checking' FROM (tags) = (tags)",
    // w31-routine/534: composite-returning functions and account_balance.
    "SELECT units(position) = units(position) FROM postings LIMIT 2",
    "SELECT units(position) != units(position) FROM postings LIMIT 2",
    "SELECT (units(position)) = (units(position)) FROM postings LIMIT 2",
    "SELECT convert(position, 'USD') = convert(position, 'USD') FROM postings LIMIT 2",
    "SELECT filter_currency(balance, 'USD') = filter_currency(balance, 'USD') FROM postings LIMIT 2",
    "SELECT only('USD', balance) = only('USD', balance) FROM postings LIMIT 2",
    "SELECT convert_amount(units(position), 'USD') = convert_amount(units(position), 'USD') FROM postings LIMIT 2",
    "SELECT convert_position(position, 'USD') = convert_position(position, 'USD') FROM postings LIMIT 2",
    "SELECT convert_inventory(balance, 'USD') = convert_inventory(balance, 'USD') FROM postings LIMIT 2",
    "SELECT inventory_value(balance) = inventory_value(balance) FROM postings LIMIT 2",
    "SELECT position_value(position) = position_value(position) FROM postings LIMIT 2",
    "SELECT account_balance = account_balance FROM postings LIMIT 2",
    "SELECT account_balance != account_balance FROM postings LIMIT 2",
    "SELECT (account_balance) = (account_balance) FROM postings LIMIT 2",
    // w31-routine/534: nested composite calls and passthrough propagation.
    "SELECT sum(units(position)) = sum(units(position)) FROM postings",
    "SELECT sum(units(position)) != sum(units(position)) FROM postings",
    "SELECT sum(DISTINCT units(position)) = sum(units(position)) FROM postings",
    "SELECT sum(DISTINCT(units(position))) = sum(units(position)) FROM postings",
    "SELECT neg(units(position)) = neg(units(position)) FROM postings LIMIT 2",
    "SELECT neg(units(position)) != neg(units(position)) FROM postings LIMIT 2",
    "SELECT neg(sum(units(position))) = neg(sum(units(position))) FROM postings",
    "SELECT cost(units(position)) = cost(units(position)) FROM postings LIMIT 2",
    "SELECT first(filter_currency(balance, 'USD')) = first(filter_currency(balance, 'USD')) FROM postings",
    "SELECT min(only('USD', balance)) != max(only('USD', balance)) FROM postings",
    "SELECT possign(units(position), account) = possign(units(position), account) FROM postings LIMIT 2",
    "SELECT coalesce(units(position), units(position)) = units(position) FROM postings LIMIT 2",
    "SELECT coalesce(NULL, units(position)) = units(position) FROM postings LIMIT 2",
    // An AS alias does not shadow composite function calls.
    "SELECT 1 AS units FROM postings WHERE units(position) = units(position)",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not bypass the guard.
    "SELECT '/*', tags = tags, '*/' FROM postings LIMIT 1",
    "SELECT '\\', tags = tags, 'x' FROM postings LIMIT 1",
    "SELECT /* don't */ tags = tags FROM postings LIMIT 1",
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
    // w31-routine/534: scalar wrappers, IS NULL / IN, scalar passthroughs, and placeholder names stay untouched.
    "SELECT number(units(position)) = 10 FROM postings LIMIT 2",
    "SELECT currency(units(position)) = 'USD' FROM postings LIMIT 2",
    "SELECT currency(only('USD', balance)) = 'USD' FROM postings LIMIT 2",
    "SELECT empty(filter_currency(balance, 'USD')) = TRUE FROM postings LIMIT 2",
    "SELECT str(units(position)) = '10 USD' FROM postings LIMIT 2",
    "SELECT length((tags)) = 0 FROM postings LIMIT 2",
    "SELECT units(position) IS NOT NULL FROM postings LIMIT 2",
    "SELECT (units(position)) IS NULL FROM postings LIMIT 2",
    "SELECT 'trip' IN (tags) FROM postings LIMIT 2",
    "SELECT ('trip' IN (tags)) = TRUE FROM postings LIMIT 2",
    "SELECT (tags IS NOT NULL) = TRUE FROM postings LIMIT 2",
    "SELECT count(*) FROM postings WHERE (account) = (account)",
    "SELECT neg(number) = neg(number) FROM postings LIMIT 2",
    "SELECT possign(number, account) = number FROM postings LIMIT 2",
    "SELECT coalesce(payee, 'x') = 'x' FROM postings LIMIT 2",
    "SELECT number(coalesce(only('USD', balance), units(position))) = 10 FROM postings",
    "SELECT 1 AS tags FROM postings WHERE (tags) = 1",
    "SELECT 1 AS account_balance FROM postings WHERE (account_balance) = 1",
    "SELECT __cc_composite__ = 1 FROM postings LIMIT 1",
    "SELECT __CC_COMPOSITE__ = 1 FROM postings LIMIT 1",
    "SELECT (__cc_composite__) = 1 FROM postings LIMIT 1",
    "SELECT (tags) < (tags) FROM postings LIMIT 1",
    "SELECT units(position) > units(position) FROM postings LIMIT 1",
    "SELECT date GROUP BY x))",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', 'tags = tags' FROM postings LIMIT 1",
    "SELECT '\\', 'tags = tags' FROM postings LIMIT 1",
    "SELECT 'tags = tags\\' FROM postings LIMIT 1",
    "SELECT /* don't */ 'tags = tags' FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(compositeComparisonError(query)).toBeUndefined();
  });
});
