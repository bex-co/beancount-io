import { groupByCoverageError } from "@/foundation/rustledger/group-by-coverage-guard";
import { idColumnError } from "@/foundation/rustledger/id-column-guard";
import { unquoteBqlColumns } from "../bql-column-quotes";
import { normalizeBqlQueryForEngine } from "../ledger-shell-service";

/** Single spaces, so the cases read as queries; one test pins the padding. */
const unquoted = (query: string) =>
  unquoteBqlColumns(query)
    .replace(/\s+/g, " ")
    .replace(/ (?=[,)])|(?<=\() /g, "")
    .trim();

describe("unquoteBqlColumns (w6/025)", () => {
  it.each([
    [
      `SELECT "account", abs("number") AS n WHERE "payee" = 'Ada' ORDER BY "date"`,
      "SELECT account, abs(number) AS n WHERE payee = 'Ada' ORDER BY date",
    ],
    [
      'SELECT account, sum(number) GROUP BY "account"',
      "SELECT account, sum(number) GROUP BY account",
    ],
    [
      'SELECT account FROM ("year" = 2024) WHERE NOT "flag" = \'!\'',
      "SELECT account FROM (year = 2024) WHERE NOT flag = '!'",
    ],
    ['SELECT "entry".date', "SELECT entry.date"],
    [
      'BALANCES FROM "year" = 2024 WHERE "account" ~ "Bank"',
      'BALANCES FROM year = 2024 WHERE account ~ "Bank"',
    ],
    ['SELECT "cost"', "SELECT cost"],
    [
      'SELECT "date" AS date GROUP BY "date"',
      "SELECT date AS date GROUP BY date",
    ],
    [
      'SELECT upper("payee") AS payee GROUP BY upper("payee")',
      "SELECT upper(payee) AS payee GROUP BY upper(payee)",
    ],
  ])("writes the columns of %s bare", (query, expected) => {
    expect(unquoted(query)).toBe(expected);
  });

  it("reads the columns of the table each SELECT names", () => {
    expect(unquoted('SELECT "date", "number" FROM #entries')).toBe(
      'SELECT date, "number" FROM #entries',
    );
    expect(unquoted('SELECT "account", "payee" FROM balances')).toBe(
      'SELECT account, "payee" FROM balances',
    );
    // Stock reads this FROM as a filter on postings; bare, it is refused.
    expect(unquoted('SELECT "date" FROM accounts')).toBe(
      "SELECT date FROM accounts",
    );
  });

  it("reads the columns a subquery outputs", () => {
    expect(
      unquoted('SELECT "q", "account" FROM (SELECT "account" AS q, number)'),
    ).toBe('SELECT q, "account" FROM (SELECT account AS q, number)');
    expect(
      unquoted('SELECT "date", "payee" FROM (SELECT * FROM #prices)'),
    ).toBe('SELECT date, "payee" FROM (SELECT * FROM #prices)');
  });

  it("keeps the quoted name of a subquery's output, but not under a *", () => {
    const inner = '(SELECT "account", ("date"), abs("number"))';
    expect(unquoted(`SELECT "account" FROM ${inner}`)).toBe(
      'SELECT "account" FROM (SELECT "account", ("date"), abs(number))',
    );
    expect(unquoted(`SELECT * FROM ${inner}`)).toBe(
      "SELECT * FROM (SELECT account, (date), abs(number))",
    );
  });

  it.each([
    'SELECT \'account\', "Account", "NUMBER", "hello", " date", ""',
    'SELECT "account',
    'SELECT payee AS "date"',
    'SELECT account FROM "year" = 2024',
    'SELECT payee FROM "entries"',
    'SELECT entry."date"',
    'JOURNAL "account"',
    'PRINT FROM "year" = 2024',
    // Bare, each key would be the alias.
    'SELECT account AS date ORDER BY "date" DESC',
    'SELECT account AS date, count(*) GROUP BY "date"',
    'SELECT account AS date, count(*) GROUP BY 1 HAVING "date" = 1',
  ])("leaves %s as written", (query) => {
    expect(unquoteBqlColumns(query)).toBe(query);
  });

  it("keeps every offset, and tokens apart", () => {
    expect(unquoteBqlColumns('SELECT"account"FROM postings')).toBe(
      "SELECT account FROM postings",
    );
    expect(unquoteBqlColumns('SELECT "meta"[\'x\'], "entry".date')).toBe(
      "SELECT   meta['x'],   entry.date",
    );
  });

  it("puts quoted columns before the guards", () => {
    const refused = (query: string) => {
      const normalized = normalizeBqlQueryForEngine(query);
      return idColumnError(normalized) ?? groupByCoverageError(normalized);
    };
    expect(refused('SELECT "id"')).toBeDefined();
    expect(refused('SELECT * FROM (SELECT "id")')).toBeDefined();
    expect(refused('SELECT "account", count(*) GROUP BY "year"')).toBeDefined();
    expect(
      refused('SELECT account, count(*) GROUP BY "account"'),
    ).toBeUndefined();
    expect(refused('SELECT "id" FROM #prices')).toBeUndefined();
  });
});
