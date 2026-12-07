import { inventoryGroupByError } from "../inventory-group-by-guard";

/** w23-routine/129: the engine collapses GROUP BY balance into one group. */
describe("inventoryGroupByError", () => {
  it.each([
    "SELECT balance, count(*) FROM postings GROUP BY balance",
    "SELECT balance, count(*) FROM postings GROUP BY balance, payee",
    "SELECT payee, count(*) FROM postings GROUP BY payee, balance",
    "select balance, count(*) from postings group by balance",
    "SELECT balance, count(*) FROM postings GROUP BY (balance)",
    "SELECT p.balance, count(*) FROM postings p GROUP BY p.balance",
    "SELECT * FROM (SELECT balance, count(*) FROM postings GROUP BY balance) LIMIT 5",
    "SELECT balance, count(*) FROM postings GROUP BY 1",
    "SELECT t.balance, count(*) FROM postings t GROUP BY 1",
    "SELECT DISTINCT balance, count(*) FROM postings GROUP BY 1",
    "SELECT payee, balance, count(*) FROM postings GROUP BY 2",
    "SELECT payee, balance, count(*) FROM postings GROUP BY 1, 2",
    "SELECT balance, count(*) FROM postings GROUP BY balance HAVING count(*) > 1",
    "SELECT balance, count(*) FROM postings GROUP BY balance ORDER BY balance",
    "SELECT balance, count(*) FROM postings WHERE payee = 'x' GROUP BY balance LIMIT 5",
    // An alias of the column, and the column through a subquery.
    "SELECT balance AS b, count(*) FROM postings GROUP BY b",
    "SELECT b, count(*) FROM (SELECT balance AS b) GROUP BY b",
    "SELECT balance, count(*) FROM (SELECT * FROM postings) GROUP BY 1",
  ])("refuses %p", (query) => {
    const refused = inventoryGroupByError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("inventory column balance"),
    });
  });

  it.each([
    "SELECT account_balance, count(*) FROM postings GROUP BY account_balance",
    "select account_balance, count(*) from postings group by account_balance",
    "SELECT payee, count(*) FROM postings GROUP BY payee, account_balance",
    "SELECT p.account_balance, count(*) FROM postings p GROUP BY p.account_balance",
    "SELECT account_balance, count(*) FROM postings GROUP BY 1",
    "SELECT payee, account_balance, count(*) FROM postings GROUP BY 2",
  ])("refuses the account_balance sibling %p (w23-routine/179)", (query) => {
    expect(inventoryGroupByError(query)?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("inventory column account_balance"),
      hint: expect.stringContaining("SELECT DISTINCT account_balance"),
    });
  });

  it.each([
    "SELECT account_balance, count(*) FROM postings GROUP BY payee",
    "SELECT payee AS account_balance, count(*) FROM postings GROUP BY account_balance",
    "SELECT str(account_balance), count(*) FROM postings GROUP BY str(account_balance)",
    "SELECT narration WHERE narration = 'GROUP BY account_balance'",
  ])("leaves account_balance query %p alone", (query) => {
    expect(inventoryGroupByError(query)).toBeUndefined();
  });

  it.each([
    // position is never refused (stock-group-keys.ts keys it).
    "SELECT position, count(*) FROM postings GROUP BY position",
    "SELECT payee, count(*) FROM postings GROUP BY payee",
    "SELECT payee, count(*) FROM postings GROUP BY 1",
    // balance projected or ordered, but not grouped.
    "SELECT balance, count(*) FROM postings GROUP BY payee",
    "SELECT * FROM postings ORDER BY balance",
    "SELECT payee, count(*) FROM postings GROUP BY payee ORDER BY balance",
    "SELECT balance FROM postings",
    // Calls group by scalar results (loud on the engine either way).
    "SELECT str(balance), count(*) FROM postings GROUP BY str(balance)",
    "SELECT count(*) FROM postings GROUP BY empty(units(balance))",
    // An AS alias rebinds the name; the engine groups the alias correctly.
    "SELECT payee AS balance, count(*) FROM postings GROUP BY balance",
    // The words inside a string literal are not the clause.
    "SELECT narration WHERE narration = 'GROUP BY balance'",
    // Substring names are not the column.
    "SELECT rebalance, count(*) FROM postings GROUP BY rebalance",
    // GROUP BY ALL reads as a missing column on both sides.
    "SELECT payee, count(*) FROM postings GROUP BY ALL",
    // An ordinal reads its own SELECT's item, a subquery's included.
    "SELECT * FROM (SELECT payee, count(*) FROM postings GROUP BY 1) LIMIT 1",
    "SELECT balance FROM (SELECT payee, count(*) FROM postings GROUP BY 1)",
    // A subquery's alias rebinds the name for the outer query.
    "SELECT balance, count(*) FROM (SELECT payee AS balance) GROUP BY balance",
    // No grouping at all (the 128 guard owns the comparison).
    "SELECT count(*) FROM postings WHERE balance = balance",
  ])("leaves %p alone", (query) => {
    expect(inventoryGroupByError(query)).toBeUndefined();
  });

  /** w31-routine/351: the engine keys a set by the order its members were written. */
  it.each([
    ["SELECT tags, count(*) FROM postings GROUP BY tags", "tags"],
    [
      "SELECT tags, count(*) AS n, sum(position) AS total WHERE account = 'Expenses:Qa:Travel' GROUP BY tags",
      "tags",
    ],
    [
      "SELECT tags, count(*) AS n WHERE account = 'X' GROUP BY tags HAVING count(*) > 1",
      "tags",
    ],
    ["select TAGS, count(*) group by Tags", "tags"],
    ["SELECT count(*) GROUP BY (tags)", "tags"],
    ["SELECT p.tags, count(*) FROM postings p GROUP BY p.tags", "tags"],
    ["SELECT tags AS t, count(*) GROUP BY t", "tags"],
    ["SELECT tags, count(*) GROUP BY 1", "tags"],
    ["SELECT DISTINCT account, tags, count(*) GROUP BY 1, 2", "tags"],
    ["SELECT account, count(*) GROUP BY account, tags", "tags"],
    [
      "SELECT payee, count(*) GROUP BY payee, tags PIVOT BY payee, tags",
      "tags",
    ],
    ["SELECT tags, count(*) FROM #entries GROUP BY tags", "tags"],
    [
      "SELECT * FROM (SELECT tags, count(*) AS n GROUP BY tags) LIMIT 5",
      "tags",
    ],
    ["SELECT t, count(*) FROM (SELECT tags AS t, account) GROUP BY t", "tags"],
    [
      "SELECT tags, count(*) FROM (SELECT * FROM #postings) GROUP BY tags",
      "tags",
    ],
    ["SELECT links, count(*) GROUP BY links", "links"],
    ["SELECT links, count(*) FROM #transactions GROUP BY 1", "links"],
    [
      "SELECT other_accounts, count(*) WHERE account = 'Expenses:Food' GROUP BY other_accounts",
      "other_accounts",
    ],
    ["SELECT other_accounts AS o, count(*) GROUP BY o", "other_accounts"],
    [
      "SELECT accounts, count(*) WHERE account = 'Expenses:Food' GROUP BY accounts",
      "accounts",
    ],
    ["SELECT accounts, count(*) FROM #entries GROUP BY 1", "accounts"],
  ])("refuses the set column in %p", (query, column) => {
    const refused = inventoryGroupByError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      phase: "query",
      message: expect.stringMatching(
        new RegExp(
          `^GROUP-BY a non-hashable type is not supported: ${column} is a set\\b.*SELECT DISTINCT ${column}\\b.* IN ${column}\\b`,
        ),
      ),
      hint: expect.stringContaining(`SELECT DISTINCT ${column}`),
    });
  });

  it.each([
    // The forms the refusal names answer.
    "SELECT DISTINCT tags WHERE account = 'Expenses:Qa:Travel'",
    "SELECT count(*), sum(position) WHERE 'trip' IN tags AND 'work' IN tags",
    "SELECT account, count(*) WHERE 'r1' IN links GROUP BY account",
    // A set selected or ordered, but not grouped.
    "SELECT account, tags, count(*) GROUP BY account",
    "SELECT tags ORDER BY tags",
    "SELECT payee, count(*) GROUP BY payee ORDER BY tags",
    // A call groups by its scalar result.
    "SELECT joinstr(tags), count(*) GROUP BY joinstr(tags)",
    "SELECT joinstr(tags) AS t, count(*) GROUP BY t",
    "SELECT joinstr(tags), count(*) GROUP BY 1",
    "SELECT count(*) GROUP BY length(other_accounts)",
    // An alias rebinds the name, here and in a subquery.
    "SELECT payee AS tags, count(*) GROUP BY tags",
    "SELECT tags, count(*) FROM (SELECT payee AS tags) GROUP BY tags",
    // A subquery that does not carry the column.
    "SELECT tags, count(*) FROM (SELECT payee) GROUP BY tags",
    // Membership in a GROUP BY key is a boolean.
    "SELECT count(*) GROUP BY 'trip' IN tags",
    // Names that only contain a set column's name.
    "SELECT count(*) GROUP BY tags_seen",
    "SELECT narration WHERE narration = 'GROUP BY tags'",
  ])("leaves set query %p alone", (query) => {
    expect(inventoryGroupByError(query)).toBeUndefined();
  });

  /**
   * w31-routine/359: an inventory a call computes keys its groups no better than the
   * column: one group, or groups that print alike. Stock refuses each.
   */
  it.each([
    // The repro rows: by alias, by expression, by ordinal.
    [
      "SELECT units(balance) AS u, count(*) AS n WHERE account ~ 'ETrade' GROUP BY u",
      "units(balance)",
    ],
    [
      "SELECT units(balance), count(*) GROUP BY units(balance)",
      "units(balance)",
    ],
    ["SELECT units(balance), count(*) GROUP BY 1", "units(balance)"],
    ["SELECT value(balance), count(*) GROUP BY 1", "value(balance)"],
    [
      "SELECT value(balance, 2026-09-01) AS v, count(*) GROUP BY v",
      "value(balance, 2026-09-01)",
    ],
    ["SELECT cost(balance), count(*) GROUP BY 1", "cost(balance)"],
    [
      "SELECT convert(balance, 'USD'), count(*) GROUP BY 1",
      "convert(balance, 'USD')",
    ],
    [
      "SELECT convert(balance, 'USD', 2026-09-01), count(*) GROUP BY 1",
      "convert(balance, 'USD', 2026-09-01)",
    ],
    [
      "SELECT filter_currency(balance, 'USD'), count(*) GROUP BY 1",
      "filter_currency(balance, 'USD')",
    ],
    // A scalar key beside it does not rescue it.
    ["SELECT payee, count(*) GROUP BY payee, units(balance)", "units(balance)"],
    ["SELECT payee, units(balance), count(*) GROUP BY 1, 2", "units(balance)"],
    ["SELECT payee, count(*) GROUP BY 1, value(balance)", "value(balance)"],
    [
      "SELECT payee, count(*) FROM #postings GROUP BY payee, value(balance)",
      "value(balance)",
    ],
    // Any case, a table prefix, parentheses, nesting.
    ["select count(*) group by UNITS(Balance)", "UNITS(Balance)"],
    ["SELECT count(*) GROUP BY (units(balance))", "units(balance)"],
    [
      "SELECT p.payee, count(*) FROM postings p GROUP BY units(p.balance)",
      "units(p.balance)",
    ],
    [
      "SELECT units(convert(balance, 'USD')), count(*) GROUP BY 1",
      "units(convert(balance, 'USD'))",
    ],
    [
      "SELECT units(account_balance), count(*) GROUP BY 1",
      "units(account_balance)",
    ],
    // An alias that shadows a scalar column reads the aliased call.
    [
      "SELECT units(balance) AS payee, count(*) GROUP BY payee",
      "units(balance)",
    ],
    // Through a subquery: its alias for the call, or its balance column.
    [
      "SELECT u, count(*) FROM (SELECT units(balance) AS u) GROUP BY u",
      "units(balance)",
    ],
    [
      "SELECT b, count(*) FROM (SELECT units(balance) AS b) GROUP BY 1",
      "units(balance)",
    ],
    [
      "SELECT units(b), count(*) FROM (SELECT balance AS b) GROUP BY 1",
      "units(b)",
    ],
    [
      "SELECT units(u), count(*) FROM (SELECT convert(balance, 'USD') AS u) GROUP BY 1",
      "units(u)",
    ],
    [
      "SELECT units(balance), count(*) FROM (SELECT * FROM postings) GROUP BY 1",
      "units(balance)",
    ],
    [
      "SELECT * FROM (SELECT cost(balance) AS c, count(*) GROUP BY c) LIMIT 5",
      "cost(balance)",
    ],
  ])("refuses the inventory call in %p", (query, call) => {
    const refused = inventoryGroupByError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      phase: "query",
      message: `GROUP-BY a non-hashable type is not supported: ${call} is an inventory, and stock beanquery refuses to group by one. This query engine would key its groups wrongly, putting every row in one group or splitting rows into groups that print alike. List each inventory once with SELECT DISTINCT ${call}, or group by a scalar key such as account instead.`,
      hint: `Replace GROUP BY ${call} with SELECT DISTINCT ${call} or a scalar group key.`,
    });
  });

  it.each([
    // The forms the refusal names, and DISTINCT through a subquery.
    "SELECT DISTINCT units(balance) WHERE account ~ 'ETrade'",
    "SELECT count(*) FROM (SELECT DISTINCT units(balance) AS u WHERE account ~ 'ETrade')",
    "SELECT account, count(*) GROUP BY account",
    // The same calls over a position or an amount return an amount.
    "SELECT units(position), count(*) GROUP BY units(position)",
    "SELECT units(position) AS u, count(*) GROUP BY u",
    "SELECT cost(position), count(*) GROUP BY 1",
    "SELECT convert(position, 'USD'), count(*) GROUP BY 1",
    "SELECT value(position), count(*) GROUP BY 1",
    "SELECT convert(units(position), 'USD'), count(*) GROUP BY 1",
    "SELECT count(*) GROUP BY units(position), payee",
    "SELECT u, count(*) FROM (SELECT units(position) AS u) GROUP BY u",
    // An alias that rebinds balance to an amount groups by the amount.
    "SELECT units(position) AS balance, count(*) GROUP BY balance",
    // A scalar result of an inventory call.
    "SELECT only('USD', units(balance)) AS o, count(*) GROUP BY o",
    "SELECT empty(value(balance)), count(*) GROUP BY 1",
    "SELECT count(*) GROUP BY number(only('USD', convert(balance, 'USD')))",
    // An inventory call selected or ordered, but not grouped.
    "SELECT account, units(balance) ORDER BY account",
    "SELECT account, count(*) GROUP BY account ORDER BY account",
    // A call over a set, or over a name no column holds.
    "SELECT count(*) GROUP BY units(tags)",
    "SELECT count(*) GROUP BY units(balances)",
    "SELECT units(b), count(*) FROM (SELECT payee AS b) GROUP BY 1",
    // neg(), abs() and possign() of an inventory the engine refuses itself.
    "SELECT neg(balance), count(*) GROUP BY 1",
    "SELECT abs(balance), count(*) GROUP BY 1",
    "SELECT possign(balance, account), count(*) GROUP BY 1",
    // A call's name inside a string literal.
    "SELECT narration WHERE narration = 'GROUP BY units(balance)'",
  ])("leaves inventory call query %p alone", (query) => {
    expect(inventoryGroupByError(query)).toBeUndefined();
  });

  /**
   * w31-routine/381: a chain of inventory calls is read one level at a time, so its
   * depth changes nothing but the time it takes; the engine refuses a nest
   * past 128 levels itself.
   */
  const chain = (core: string, depth: number) =>
    `${"units(cost(".repeat(depth)}${core}${"))".repeat(depth)}`;

  it.each([
    ["SELECT count(*) GROUP BY (%s)", chain("balance", 1000)],
    ["SELECT %s AS u, count(*) GROUP BY payee, u, 1", chain("balance", 1000)],
    [
      "SELECT b, count(*) FROM (SELECT %s AS b) GROUP BY b",
      chain("(balance)", 1000),
    ],
  ])(
    "refuses a chain 2,000 calls deep in %p by its outermost call",
    (form, call) => {
      const refused = inventoryGroupByError(form.replace("%s", call));
      expect(refused?.errors[0]?.hint).toBe(
        `Replace GROUP BY ${call} with SELECT DISTINCT ${call} or a scalar group key.`,
      );
    },
  );

  it.each(["tags", "position", "payee", "'USD', balance", ""])(
    "leaves a chain 2,000 calls deep over %p alone",
    (core) => {
      const query = `SELECT count(*) GROUP BY ${chain(core, 1000)}`;
      expect(inventoryGroupByError(query)).toBeUndefined();
    },
  );
});
