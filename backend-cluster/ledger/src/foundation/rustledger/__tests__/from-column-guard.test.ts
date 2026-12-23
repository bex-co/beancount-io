import { fromColumnError } from "../from-column-guard";

/** The refusal message, or `undefined` when the guard lets the query run. */
const refusal = (query: string) => fromColumnError(query)?.errors[0]?.message;

describe("fromColumnError (w6/m14)", () => {
  it.each([
    "SELECT date FROM units",
    "SELECT date FROM balance LIMIT 1",
    "select date from UNITS where year = 2026",
    "SELECT date FROM (units)",
    "SELECT date FROM ( ( balance ) )",
    "SELECT date FROM (SELECT date FROM units)",
    "BALANCES FROM units",
    "SELECT account FROM units IS NULL",
    "JOURNAL 'Assets' FROM balance > 0",
    "SELECT account FROM balance = balance",
    // A backslash ends no string in BQL: `'\\'` is one string, then FROM.
    "SELECT date, '\\' FROM units",
    // `--` starts no comment in BQL; stock refuses the query as a syntax error.
    "SELECT units(position) FROM postings -- FROM units",
  ])("refuses %s, which stock refuses and 0.25 answers", (query) => {
    expect(refusal(query)).toMatch(
      /^`FROM (?:units` reads a|balance` filters on) /u,
    );
  });

  // Stock answers these, the engine the opposite, and its WHERE as stock does.
  it.each([
    "SELECT account FROM balance IS NOT NULL",
    "SELECT account FROM (balance) is null",
    "BALANCES FROM balance IS NOT NULL",
  ])("sends the NULL test of %s to WHERE", (query) => {
    const error = fromColumnError(query)?.errors[0];
    expect(error?.message).toMatch(
      /^`FROM balance` cannot be tested for NULL /u,
    );
    expect(error?.hint).toContain("WHERE balance IS NOT NULL");
  });

  it.each([
    "SELECT account WHERE balance IS NOT NULL",
    "SELECT date FROM units(position) = 1",
    "SELECT date FROM balances",
    "SELECT date FROM unitsx",
    "SELECT date FROM postings WHERE payee = 'FROM units'",
    "SELECT date /* FROM units */ FROM postings",
  ])("lets %s run", (query) => {
    expect(refusal(query)).toBeUndefined();
  });

  it.each([
    ['SELECT date FROM "year" = 2026', "year"],
    ['SELECT date, payee FROM "payee" = payee', "payee"],
    ["select date from \"payee\" ~ 'Store' LIMIT 1", "payee"],
    ['SELECT date FROM "date" > 2024-01-01', "date"],
    ['SELECT date FROM "payee" IS NULL', "payee"],
    ['SELECT date FROM (SELECT date FROM "year" = 2026)', "year"],
  ])(
    "refuses a SELECT's FROM %s, a syntax error in stock, naming %s",
    (query, column) => {
      expect(refusal(query)).toContain(`FROM "${column}" as a table name`);
    },
  );

  it.each([
    'BALANCES FROM "payee" = payee',
    "JOURNAL 'Assets:Cash' FROM \"payee\" = payee",
    'SELECT date FROM "true"',
    'SELECT date FROM "payee"',
    'SELECT date FROM "nosuchcol" = 1',
    "SELECT date FROM 'payee' = payee",
    'SELECT date FROM payee = "Employer"',
    'SELECT date WHERE "year" = 2026',
  ])("leaves %s to the engine as stock reads it", (query) => {
    expect(refusal(query)).toBeUndefined();
  });
});
