import { clearScopeError } from "../clear-scope-guard";

const DEFAULTS = () => ({
  nameIncome: "Income",
  nameExpenses: "Expenses",
  accountCurrentEarnings: "Equity:Earnings:Current",
});

const CLOSE_CLEAR =
  "SELECT account, sum(position) FROM CLOSE ON 2026-02-01 CLEAR GROUP BY account";

/** w1/192, w31-routine/525: the engine parses `FROM … CLEAR` and ignores it. */
describe("clearScopeError", () => {
  it.each([
    "SELECT account, sum(position) FROM CLOSE ON 2026-08-01 CLEAR GROUP BY account",
    "select account, sum(position) from close on 2026-08-01 clear group by account",
    "SELECT account FROM OPEN ON 2026-01-01 CLOSE ON 2027-01-01 CLEAR",
    "SELECT account FROM OPEN ON 2026-01-01 CLEAR",
    "SELECT account FROM CLOSE CLEAR",
    "SELECT account FROM CLEAR",
    "SELECT account FROM year = 2026 CLEAR",
    "SELECT account FROM (year = 2026) CLEAR",
    "SELECT account FROM 'clear' IN tags CLEAR",
    "SELECT account FROM CLEAR year = 2026",
    "BALANCES FROM CLEAR",
    "BALANCES FROM CLOSE ON 2026-08-01 CLEAR",
    "BALANCES AT units FROM CLOSE ON 2026-08-01 CLEAR",
    "BALANCES FROM CLOSE ON 2026-08-01 CLEAR AT units",
    "JOURNAL 'Assets' FROM CLEAR",
    "JOURNAL 'Assets' FROM CLOSE ON 2026-08-01 CLEAR",
    "PRINT FROM CLEAR",
    "PRINT FROM CLOSE ON 2026-08-01 CLEAR",
    "SELECT * FROM (SELECT account FROM CLEAR)",
    "SELECT * FROM ((SELECT account FROM CLEAR))",
    "SELECT * FROM (SELECT * FROM (SELECT account FROM CLOSE ON 2026-08-01 CLEAR))",
    "SELECT account FROM CLOSE ON 2026-08-01 /* comment */ CLEAR",
    "SELECT account /* don't */ FROM CLOSE ON 2026-08-01 CLEAR WHERE payee = 'x'",
    "SELECT account FROM narration = '/*' /* comment */ CLEAR",
    "SELECT account AS clear FROM CLOSE ON 2026-08-01 CLEAR ORDER BY clear",
    "SELECT clear FROM (SELECT account AS clear FROM CLOSE ON 2026-08-01 CLEAR) ORDER BY clear",
    "SELECT account AS where FROM CLOSE ON 2026-08-01 CLEAR",
    "SELECT account FROM entry.where = 1 CLEAR",
    "SELECT account FROM postings WHERE account IN (SELECT account FROM CLEAR)",
  ])("refuses %p, naming the earnings sum", (query) => {
    const refused = clearScopeError(query, DEFAULTS);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      phase: "query",
      message: expect.stringContaining("Equity:Earnings:Current"),
      hint: expect.stringContaining("Remove CLEAR"),
    });
  });

  it("keeps the default text on a ledger with the default options", () => {
    expect(clearScopeError(CLOSE_CLEAR, DEFAULTS)?.errors[0]).toMatchObject({
      message:
        "FROM … CLEAR is not supported by this query engine: it ignores the clause, so Income and Expenses keep their balances and no Equity:Earnings:Current row appears. Drop CLEAR and read the period's earnings, which CLEAR would book to Equity:Earnings:Current, with SELECT sum(position) FROM <the same scope> WHERE account ~ '^(Income|Expenses):'.",
      hint: "Remove CLEAR; the earnings it would transfer are SELECT sum(position) FROM <the same scope> WHERE account ~ '^(Income|Expenses):'.",
    });
  });

  // w31-routine/441: stock's CLEAR reads the roots and the earnings account
  // from the options map. A stand-in over Income|Expenses sums nothing on a
  // ledger that renames them.
  it("names the income and expenses roots the ledger's options give", () => {
    const refused = clearScopeError(CLOSE_CLEAR, () => ({
      nameIncome: "Ingresos",
      nameExpenses: "Gastos",
      accountCurrentEarnings: "Patrimonio:Earnings:Current",
    }))?.errors[0];
    const standIn =
      "SELECT sum(position) FROM <the same scope> WHERE account ~ '^(Ingresos|Gastos):'";
    expect(refused?.message).toBe(
      `FROM … CLEAR is not supported by this query engine: it ignores the clause, so Ingresos and Gastos keep their balances and no Patrimonio:Earnings:Current row appears. Drop CLEAR and read the period's earnings, which CLEAR would book to Patrimonio:Earnings:Current, with ${standIn}.`,
    );
    expect(refused?.hint).toBe(
      `Remove CLEAR; the earnings it would transfer are ${standIn}.`,
    );
    expect(`${refused?.message} ${refused?.hint}`).not.toMatch(
      /Income|Expenses|Equity:/,
    );
  });

  it("names the ledger's current-earnings account under default roots", () => {
    const refused = clearScopeError(CLOSE_CLEAR, () => ({
      ...DEFAULTS(),
      accountCurrentEarnings: "Equity:Resultado",
    }))?.errors[0];
    expect(refused?.message).toContain(
      "no Equity:Resultado row appears. Drop CLEAR and read the period's earnings, which CLEAR would book to Equity:Resultado, with SELECT sum(position) FROM <the same scope> WHERE account ~ '^(Income|Expenses):'.",
    );
    expect(refused?.message).not.toContain("Earnings:Current");
  });

  it.each([
    "SELECT account, sum(position) FROM CLOSE ON 2026-08-01 GROUP BY account",
    // The word inside a string literal is not the clause.
    "SELECT narration FROM year = 2026 WHERE narration ~ 'clear'",
    'SELECT account FROM CLOSE ON 2026-08-01 WHERE account = "Assets:Clear"',
    // Part of a longer identifier.
    "SELECT account FROM postings WHERE account ~ 'x' ORDER BY cleared_flag",
    // Before any FROM, it is not the scope clause.
    "SELECT account AS clear GROUP BY account",
    // w31-routine/525: `clear` as an alias or column identifier after a FROM clause boundary.
    "SELECT account AS clear FROM postings ORDER BY clear LIMIT 2",
    "SELECT account AS clear FROM postings GROUP BY clear LIMIT 2",
    "SELECT account AS clear, sum(position) FROM postings GROUP BY clear HAVING clear ~ 'Assets' ORDER BY clear LIMIT 2",
    "SELECT account AS clear, year, sum(position) FROM postings GROUP BY clear, year PIVOT BY clear, year",
    "SELECT account FROM postings WHERE clear = 1",
    "SELECT 1 FROM (SELECT account AS clear FROM postings) LIMIT 1",
    "SELECT clear FROM (SELECT account AS clear FROM postings) LIMIT 2",
    "SELECT clear FROM (SELECT account AS clear FROM postings ORDER BY clear) ORDER BY clear LIMIT 2",
    "SELECT 1 FROM ((SELECT account AS clear FROM postings)) LIMIT 1",
    // Block comments and comment-like string literals.
    "SELECT account FROM postings /* clear */",
    "SELECT account FROM CLOSE ON 2026-08-01 /* CLEAR */ GROUP BY account",
    "SELECT account FROM postings WHERE narration = '/*' AND payee = '*/' ORDER BY clear",
    "SELECT account FROM narration = '/*' WHERE payee = '*/' ORDER BY clear",
    // Alias declarations, attribute lookups, sigilled tables, calls, and expression operands.
    "SELECT account FROM postings AS clear",
    "SELECT 1 FROM (SELECT account FROM postings) AS clear",
    "SELECT account FROM entry.clear = 1",
    "SELECT account FROM clear.x = 1",
    "SELECT account FROM #clear",
    "SELECT account FROM year = 2026 AND clear(account)",
    "SELECT account FROM (year = 2026 AND clear(account))",
    "SELECT account FROM year = 2026 AND clear = 1",
    "SELECT account FROM clear = 1",
    // `AS from` / post-clause `from` do not open a FROM scope.
    "SELECT account AS from, account AS clear FROM postings ORDER BY clear LIMIT 1",
    "SELECT account AS from, account AS clear ORDER BY from, clear",
    // `AT clear` belongs to `atValueError`, not `clearScopeError`.
    "BALANCES FROM year = 2026 AT clear",
    "JOURNAL 'Assets' FROM year = 2026 AT clear",
    // Unclosed comment/string or separate statement after `;`.
    "SELECT account FROM /* unclosed clear",
    "SELECT account FROM 'unclosed CLEAR",
    "SELECT account FROM postings; SELECT account AS clear",
  ])("leaves %p alone, reading no options", (query) => {
    const accounts = jest.fn(DEFAULTS);
    expect(clearScopeError(query, accounts)).toBeUndefined();
    expect(accounts).not.toHaveBeenCalled();
  });
});
