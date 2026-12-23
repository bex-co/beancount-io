import type { QueryResult } from "@rustledger/wasm";
import { withCallOrderKeys } from "../call-order-keys";

/**
 * The engine reads a bare `ORDER BY` call as the selected column its function
 * is named after (w6/056). The answers are pinned against stock by the BQL
 * oracle (`call-key-*`); these pin the rewritten text.
 */
describe("withCallOrderKeys", () => {
  it.each([
    [
      "SELECT currency, number ORDER BY currency(weight) DESC, number",
      "SELECT currency, number ORDER BY (currency(weight)) DESC, number",
    ],
    [
      "SELECT account AS Length ORDER BY LENGTH (account)",
      "SELECT account AS Length ORDER BY (LENGTH (account))",
    ],
    [
      "SELECT * FROM #postings ORDER BY currency(weight)",
      "SELECT * FROM #postings ORDER BY (currency(weight))",
    ],
    // The item that spells the call is named by its ordinal.
    [
      "SELECT currency, Currency( weight ) AS c ORDER BY currency(weight)",
      "SELECT currency, Currency( weight ) AS c ORDER BY 2",
    ],
    // Each SELECT is read on its own.
    [
      "SELECT number FROM (SELECT currency, number ORDER BY currency(weight) LIMIT 4) ORDER BY currency(weight)",
      "SELECT number FROM (SELECT currency, number ORDER BY (currency(weight)) LIMIT 4) ORDER BY currency(weight)",
    ],
    [
      "SELECT currency AS sum, count(*) GROUP BY currency ORDER BY sum(number) LIMIT 1",
      "SELECT currency AS sum, count(*) GROUP BY currency ORDER BY (sum(number)) LIMIT 1",
    ],
  ])("runs %s as %s", (query, expected) => {
    expect(withCallOrderKeys(query).query).toBe(expected);
  });

  it.each([
    "SELECT currency, number ORDER BY number",
    "SELECT account, number ORDER BY currency(weight)",
    "SELECT currency ORDER BY length(currency(weight))",
    "SELECT currency ORDER BY currency(weight) = 'USD'",
    "SELECT year ORDER BY (year(date))",
    // Not a group key: stock refuses it.
    "SELECT year, count(*) GROUP BY year ORDER BY year(date)",
    // The engine refuses these keys in parentheses.
    "SELECT currency, year, count(*) GROUP BY currency, year, currency(weight) ORDER BY currency(weight) PIVOT BY currency, year",
    "SELECT currency FROM (SELECT currency, count(*) GROUP BY currency, currency(weight) ORDER BY currency(weight))",
  ])("leaves %s as written", (query) => {
    expect(withCallOrderKeys(query).query).toBe(query);
  });

  it("hides the columns of group keys it adds, once each", () => {
    const { query, finish } = withCallOrderKeys(
      "SELECT currency, year GROUP BY currency, year, currency(weight), year(cost_date) ORDER BY currency(weight), year(cost_date) DESC, currency(weight)",
    );
    expect(query).toBe(
      "SELECT currency, year, currency(weight), year(cost_date) GROUP BY currency, year, currency(weight), year(cost_date) ORDER BY 3, 4 DESC, 3",
    );
    const column = (name: string) => ({ name, dtype: "str" });
    const result = {
      columns: ["currency", "year", "a", "b"].map(column),
      rows: [["USD", 2026, "USD", 2025]],
      errors: [],
    } as unknown as QueryResult;
    expect(finish(result)).toEqual({
      columns: ["currency", "year"].map(column),
      rows: [["USD", 2026]],
      errors: [],
    });
  });
});
