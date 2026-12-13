import { atValueError } from "../at-value-guard";

/**
 * w23-routine/020 & w31-routine/522: the engine answers every `AT <fn>`
 * shorthand other than `units` and `cost` in raw units.
 */
describe("atValueError", () => {
  it.each([
    ["BALANCES AT value", "BALANCES", "sum(value(position))"],
    [
      "balances at VALUE where account ~ 'Broker'",
      "BALANCES",
      "sum(value(position))",
    ],
    [
      "  BALANCES FROM year = 2021 AT value",
      "BALANCES",
      "sum(value(position))",
    ],
    ["JOURNAL 'Assets:Broker' AT value", "JOURNAL", "value(balance)"],
    ["JOURNAL AT value", "JOURNAL", "value(balance)"],
    [
      "/* note */ BALANCES /* c */ AT /* c */ value",
      "BALANCES",
      "sum(value(position))",
    ],
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not hide AT clauses.
    [
      "BALANCES FROM narration = '/*' AT value WHERE payee = '*/'",
      "BALANCES",
      "sum(value(position))",
    ],
    [
      "BALANCES WHERE narration = 'a\\' AT value",
      "BALANCES",
      "sum(value(position))",
    ],
    ["JOURNAL 'Assets:Bank\\' AT value", "JOURNAL", "value(balance)"],
  ])(
    "refuses AT value %p with tailored %s message naming %s",
    (query, statement, supported) => {
      const refused = atValueError(query);
      expect(refused?.rows).toEqual([]);
      expect(refused?.errors[0]).toMatchObject({
        severity: "error",
        message: expect.stringContaining(
          `${statement} … AT value is not supported by this query engine: it would return units, not market values.`,
        ),
        hint: expect.stringContaining(supported),
      });
      expect(refused?.errors[0]?.message).toContain(supported);
    },
  );

  it.each([
    ["BALANCES AT convert", "BALANCES", "convert", "sum(convert(position))"],
    ["BALANCES AT weight", "BALANCES", "weight", "sum(weight(position))"],
    ["BALANCES AT number", "BALANCES", "number", "sum(number(position))"],
    ["BALANCES AT market", "BALANCES", "market", "sum(market(position))"],
    ["BALANCES AT nosuchfn", "BALANCES", "nosuchfn", "sum(nosuchfn(position))"],
    [
      "BALANCES AT convert FROM year = 2026",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    [
      "BALANCES AT convert WHERE account ~ 'Broker'",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    [
      "BALANCES FROM year = 2026 AT convert",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    [
      "BALANCES FROM year = 2026 AT convert WHERE account ~ 'Broker'",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    [
      "BALANCES WHERE account ~ 'Broker' AT convert",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    [
      "BALANCES FROM OPEN ON 2026-01-01 AT convert",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    [
      "BALANCES FROM (year = 2026) AT convert",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    ["BALANCES AT convert;", "BALANCES", "convert", "sum(convert(position))"],
    [
      "/* note */ BALANCES /* c1 */ AT /* c2 */ convert",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
    ["BALANCES AT from", "BALANCES", "from", "sum(from(position))"],
    [
      "BALANCES AT from FROM year = 2026",
      "BALANCES",
      "from",
      "sum(from(position))",
    ],
    [
      "JOURNAL 'Assets:Broker' AT convert",
      "JOURNAL",
      "convert",
      "convert(position), convert(balance)",
    ],
    [
      'JOURNAL "Assets:Broker" AT convert',
      "JOURNAL",
      "convert",
      "convert(position), convert(balance)",
    ],
    [
      "JOURNAL 'Assets:Broker' AT str",
      "JOURNAL",
      "str",
      "str(position), str(balance)",
    ],
    [
      "JOURNAL 'Assets:Broker' AT nosuchfn",
      "JOURNAL",
      "nosuchfn",
      "nosuchfn(position), nosuchfn(balance)",
    ],
    [
      "JOURNAL 'Assets:Broker' AT convert FROM year = 2026",
      "JOURNAL",
      "convert",
      "convert(position), convert(balance)",
    ],
    [
      "JOURNAL 'Assets:Broker' FROM year = 2026 AT convert",
      "JOURNAL",
      "convert",
      "convert(position), convert(balance)",
    ],
    [
      "JOURNAL AT nosuchfn",
      "JOURNAL",
      "nosuchfn",
      "nosuchfn(position), nosuchfn(balance)",
    ],
    [
      "JOURNAL AT convert FROM year = 2026",
      "JOURNAL",
      "convert",
      "convert(position), convert(balance)",
    ],
    // w31-routine/540: comment delimiters or quotes inside comments do not hide AT clauses.
    [
      "JOURNAL 'Assets:/*' AT convert FROM payee = '*/'",
      "JOURNAL",
      "convert",
      "convert(position), convert(balance)",
    ],
    [
      "/* don't */ BALANCES AT convert",
      "BALANCES",
      "convert",
      "sum(convert(position))",
    ],
  ])(
    "refuses unsupported AT function %p naming %s, %s, and %s",
    (query, statement, fn, expectedSelectPart) => {
      const refused = atValueError(query);
      expect(refused?.rows).toEqual([]);
      expect(refused?.errors[0]).toMatchObject({
        severity: "error",
        message: expect.stringContaining(
          `${statement} … AT ${fn} is not supported by this query engine`,
        ),
        hint: expect.stringContaining("AT units"),
      });
      expect(refused?.errors[0]?.message).toContain("AT units");
      expect(refused?.errors[0]?.message).toContain("AT cost");
      expect(refused?.errors[0]?.message).toContain("raw units");
      expect(refused?.errors[0]?.message).toContain(expectedSelectPart);
      expect(refused?.errors[0]?.hint).toContain("AT cost");
      expect(refused?.errors[0]?.hint).toContain(expectedSelectPart);
    },
  );

  it.each([
    "BALANCES",
    "BALANCES;",
    "BALANCES AT cost",
    "BALANCES AT units",
    "BALANCES AT COST",
    "BALANCES AT UNITS",
    "BALANCES AT CoSt FROM year = 2026 WHERE account ~ 'Broker'",
    "BALANCES AT cost;",
    "JOURNAL 'Assets:Broker'",
    "JOURNAL 'Assets:Broker' AT cost",
    "JOURNAL 'Assets:Broker' AT units",
    "JOURNAL 'Assets:Broker' AT COST FROM year = 2026",
    "JOURNAL AT cost",
    "JOURNAL AT units",
    "SELECT account, value(sum(position)) GROUP BY account",
    // The words inside string literals or comments are not an AT clause.
    "JOURNAL 'Assets:Sold at value'",
    "JOURNAL 'Assets:Sold at market'",
    'JOURNAL "Assets:Sold at market"',
    "BALANCES WHERE narration = 'at convert'",
    "BALANCES /* at convert */",
    "BALANCES /* at value */ WHERE account ~ 'Broker'",
    "SELECT narration WHERE narration = 'balances at value'",
    "SELECT narration WHERE narration = 'at convert'",
    // `at` used as an identifier inside FROM/WHERE expressions is not an AT clause.
    "BALANCES FROM at IS NULL",
    "BALANCES WHERE at IN ('x')",
    "BALANCES FROM year = 2026 AND at = 1",
    "BALANCES FROM (at OR flag = '*')",
    "BALANCES WHERE entry.at IS NULL",
    "BALANCES FROM at WHERE account ~ 'Cash'",
    "BALANCES FROM at CLEAR",
    // Malformed AT syntax is left for the engine's syntax error.
    "BALANCES AT \"weight\" WHERE account = 'Assets:Bank:Checking'",
    "BALANCES AT 123",
    "BALANCES AT convert()",
    "BALANCES AT foo$bar",
    "BALANCES AT cost AT convert",
    "JOURNAL 'Assets:Sold at market",
    "BALANCES /* AT convert",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "BALANCES FROM narration = '\\' AND payee = ' AT convert WHERE account = ''",
    "BALANCES WHERE narration = \"/*\" AND payee = '*/' AND flag = 'at value'",
    "JOURNAL 'Assets:Sold at value\\'",
    "BALANCES /* don't AT convert */",
  ])("leaves %p alone", (query) => {
    expect(atValueError(query)).toBeUndefined();
  });
});
