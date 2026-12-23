import type { QueryResult } from "@rustledger/wasm";
import {
  nullPriceDateError,
  withStockNullPriceDates,
} from "../stock-null-price-dates";

/**
 * w31-routine/643: stock answers NULL for `getprice()` and `convert()` given
 * a date that reads NULL, and the engine answers the latest price. The BQL
 * oracle pins the answers against stock beanquery (`scripts/bql-oracle/`,
 * `source: w31-routine/643`); these pin the text and the check.
 */
describe("withStockNullPriceDates", () => {
  it.each([
    [
      "SELECT getprice(currency, 'USD', cost_date) AS g",
      "SELECT possign(getprice(currency, 'USD', cost_date), str(cost_date)) AS g",
    ],
    [
      "SELECT getprice('EUR', 'USD', close_date(account))",
      "SELECT possign(getprice('EUR', 'USD', close_date(account)), str(close_date(account)))",
    ],
    [
      "SELECT convert(units(position), 'USD', cost_date) AS c",
      "SELECT possign(convert(units(position), 'USD', cost_date), str(cost_date)) AS c",
    ],
    [
      "SELECT convert(position, 'USD',  cost_date ) AS c",
      "SELECT possign(convert(position, 'USD',  cost_date ), str(cost_date)) AS c",
    ],
    // NULL itself, a metadata value, and a pick of a date that can be NULL.
    [
      "SELECT getprice('EUR', 'USD', NULL)",
      "SELECT possign(getprice('EUR', 'USD', NULL), str(NULL))",
    ],
    [
      "SELECT getprice('EUR', 'USD', meta('bought'))",
      "SELECT possign(getprice('EUR', 'USD', meta('bought')), str(meta('bought')))",
    ],
    [
      "SELECT max(getprice('EUR', 'USD', max(cost_date))) AS g",
      "SELECT max(possign(getprice('EUR', 'USD', max(cost_date)), str(max(cost_date)))) AS g",
    ],
    // Every clause, and inside aggregates.
    [
      "SELECT account WHERE getprice('EUR', 'USD', cost_date) IS NULL",
      "SELECT account WHERE possign(getprice('EUR', 'USD', cost_date), str(cost_date)) IS NULL",
    ],
    [
      "SELECT sum(convert(units(position), 'USD', cost_date)) GROUP BY account ORDER BY getprice('EUR', 'USD', cost_date)",
      "SELECT sum(possign(convert(units(position), 'USD', cost_date), str(cost_date))) GROUP BY account ORDER BY possign(getprice('EUR', 'USD', cost_date), str(cost_date))",
    ],
    // A call nested in another's amount, and the case the user wrote.
    [
      "SELECT CONVERT(convert(units(position), 'EUR', cost_date), 'USD', cost_date)",
      "SELECT possign(CONVERT(possign(convert(units(position), 'EUR', cost_date), str(cost_date)), 'USD', cost_date), str(cost_date))",
    ],
    // `date` may name a subquery's column or an alias.
    [
      "SELECT getprice('EUR', 'USD', date) FROM (SELECT cost_date AS d)",
      "SELECT possign(getprice('EUR', 'USD', date), str(date)) FROM (SELECT cost_date AS d)",
    ],
    [
      "SELECT cost_date AS date, getprice('EUR', 'USD', date)",
      "SELECT cost_date AS date, possign(getprice('EUR', 'USD', date), str(date))",
    ],
  ])("runs %s as stock reads its NULL date", (query, expected) => {
    expect(withStockNullPriceDates(query)).toBe(expected);
  });

  it.each([
    // Dates that never read NULL.
    "SELECT getprice('EUR', 'USD', 2025-06-01)",
    "SELECT getprice('EUR', 'USD', (2025-06-01))",
    "SELECT getprice('EUR', 'USD', today())",
    "SELECT getprice('EUR', 'USD', date), convert(position, 'USD', DATE)",
    "SELECT getprice('EUR', 'USD', entry.date)",
    "SELECT account, convert(sum(position), 'USD', max(date)) GROUP BY account",
    "SELECT getprice('EUR', 'USD', last( (date) ))",
    // No date, or not the price functions.
    "SELECT getprice('EUR', 'USD'), convert(position, 'USD')",
    "SELECT value(position, cost_date), t.getprice('EUR', 'USD', cost_date)",
    "SELECT narration WHERE narration = 'getprice(a, b, cost_date)'",
    // convert() of an inventory, or of a value this cannot type, is checked
    // after the query instead.
    "SELECT convert(sum(position), 'USD', max(cost_date))",
    "SELECT convert(balance, 'USD', cost_date)",
    "SELECT convert(u, 'USD', d) FROM (SELECT units(position) AS u, cost_date AS d)",
  ])("leaves %s as written", (query) => {
    expect(withStockNullPriceDates(query)).toBe(query);
  });

  it("leaves a date too long to copy for the check after the query", () => {
    const date = `coalesce(cost_date${", cost_date".repeat(120)})`;
    const query = `SELECT getprice('EUR', 'USD', ${date})`;
    expect(withStockNullPriceDates(query)).toBe(query);
    const ran: string[] = [];
    nullPriceDateError(query, (text) => {
      ran.push(text);
      return answer();
    });
    expect(ran).toEqual([
      `SELECT getprice('EUR', 'USD', date(coalesce(${date}, 'NULL price date')))`,
    ]);
  });
});

const answer = (): QueryResult =>
  ({ columns: ["c"], rows: [[null]], errors: [] }) as unknown as QueryResult;

const failure = (message: string): QueryResult =>
  ({
    columns: [],
    rows: [],
    errors: [{ message, severity: "error" }],
  }) as unknown as QueryResult;

const NULL_DATE_REFUSED =
  "Query execution error: type error: DATE: cannot parse 'NULL price date' as date";

describe("nullPriceDateError", () => {
  it("runs nothing when every date is read as stock reads it", () => {
    const run = jest.fn(answer);
    expect(
      nullPriceDateError(
        "SELECT getprice('EUR', 'USD', cost_date), convert(units(position), 'USD', cost_date), convert(sum(position), 'USD', max(date))",
        run,
      ),
    ).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a convert() of an inventory whose date reads NULL, naming it", () => {
    const ran: string[] = [];
    const refused = nullPriceDateError(
      "SELECT account, convert(sum(position), 'USD', max( cost_date )) GROUP BY account",
      (text) => {
        ran.push(text);
        return failure(NULL_DATE_REFUSED);
      },
    );
    expect(ran).toEqual([
      "SELECT account, convert(sum(position), 'USD', date(coalesce(max( cost_date ), 'NULL price date'))) GROUP BY account",
    ]);
    const error = refused?.errors[0];
    expect(error?.severity).toBe("error");
    expect(error?.message).toBe(
      "A date given to convert() reads NULL on a row it converts (max( cost_date )). Stock beanquery answers NULL there, and this query engine would answer the latest price, so the query is refused. Drop those rows first (WHERE cost_date IS NOT NULL), or pass a date that is never NULL, such as date or max(date).",
    );
    expect(error?.hint).toBe("Add WHERE cost_date IS NOT NULL.");
  });

  it("names each date once, and the filter for the first", () => {
    const refused = nullPriceDateError(
      "SELECT convert(u, 'USD', close_date(a)), convert(v, 'EUR', d), convert(u, 'USD', close_date(a)) FROM (SELECT units(position) AS u, units(position) AS v, account AS a, cost_date AS d)",
      () => failure(NULL_DATE_REFUSED),
    );
    expect(refused?.errors[0]?.message).toContain(
      "(close_date(a), d). Stock beanquery",
    );
    expect(refused?.errors[0]?.hint).toBe(
      "Add WHERE close_date(a) IS NOT NULL.",
    );
  });

  it("keeps the answer when no checked date reads NULL", () => {
    expect(
      nullPriceDateError(
        "SELECT convert(sum(position), 'USD', max(cost_date)) WHERE cost_date IS NOT NULL",
        answer,
      ),
    ).toBeUndefined();
  });

  it("keeps the answer when the check fails for another reason", () => {
    const query = "SELECT convert(sum(position), 'USD', max(cost_date))";
    expect(
      nullPriceDateError(query, () => failure("Query refused: too wide")),
    ).toBeUndefined();
    expect(
      nullPriceDateError(query, () => {
        throw new Error("trap");
      }),
    ).toBeUndefined();
  });
});
