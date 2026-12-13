import type { DirectiveJson } from "@rustledger/wasm";
import { withStockCostLabel } from "@/foundation/rustledger/cost-label-column";
import {
  withStockGroupKeys,
  withStockOrderKeys,
} from "@/foundation/rustledger/stock-group-keys";
import {
  otherAccountsError,
  repeatedAccountsOf,
  withStockOtherAccounts,
} from "@/foundation/rustledger/stock-other-accounts";
import {
  postingAccountsError,
  withStockPostingAccounts,
} from "@/foundation/rustledger/stock-posting-accounts";
import { rewriteBqlBetween as rewrite } from "../bql-between";

describe("rewriteBqlBetween (w23-routine/191, w31-routine/298, w31-routine/532)", () => {
  it.each([
    // String bounds (w23-routine/191).
    [
      "SELECT count(*) WHERE payee BETWEEN 'A' AND 'M'",
      "SELECT count(*) WHERE (payee >= 'A' AND payee <= 'M')",
    ],
    [
      "select 1 where p.payee between 'A' and 'M' and flag = '*'",
      "select 1 where (p.payee >= 'A' AND p.payee <= 'M') and flag = '*'",
    ],
    [
      "SELECT 1 WHERE payee NOT BETWEEN 'A' AND 'M' OR flag = '!'",
      "SELECT 1 WHERE NOT (payee >= 'A' AND payee <= 'M') OR flag = '!'",
    ],
    [
      "SELECT 1 WHERE narration BETWEEN 'a b' AND 'z AND y'",
      "SELECT 1 WHERE (narration >= 'a b' AND narration <= 'z AND y')",
    ],
    [
      "SELECT 1 WHERE payee BETWEEN 'A' AND 'C' AND narration BETWEEN 'x' AND 'z'",
      "SELECT 1 WHERE (payee >= 'A' AND payee <= 'C') AND (narration >= 'x' AND narration <= 'z')",
    ],
    [
      'SELECT 1 WHERE payee BETWEEN "A" AND "M"',
      'SELECT 1 WHERE (payee >= "A" AND payee <= "M")',
    ],
    [
      "SELECT count(*) FROM payee BETWEEN 'A' AND 'M'",
      "SELECT count(*) FROM (payee >= 'A' AND payee <= 'M')",
    ],
    // Number and date bounds (w31-routine/298).
    [
      "SELECT account, cost_number WHERE cost_number BETWEEN 100 AND 105",
      "SELECT account, cost_number WHERE (cost_number >= 100 AND cost_number <= 105)",
    ],
    [
      "SELECT account WHERE cost_number BETWEEN -1 AND 105.50",
      "SELECT account WHERE (cost_number >= -1 AND cost_number <= 105.50)",
    ],
    [
      "SELECT count(*) WHERE cost_date BETWEEN 2025-01-01 AND 2025-12-31",
      "SELECT count(*) WHERE (cost_date >= 2025-01-01 AND cost_date <= 2025-12-31)",
    ],
    [
      "SELECT 1 WHERE date BETWEEN 2026-01-01 AND 2026-03-31 ORDER BY date",
      "SELECT 1 WHERE (date >= 2026-01-01 AND date <= 2026-03-31) ORDER BY date",
    ],
    // A call operand, nested parentheses and string arguments included.
    [
      "SELECT account WHERE number(price) BETWEEN 1 AND 2",
      "SELECT account WHERE (number(price) >= 1 AND number(price) <= 2)",
    ],
    [
      "SELECT account WHERE year(cost_date) BETWEEN 2025 AND 2025",
      "SELECT account WHERE (year(cost_date) >= 2025 AND year(cost_date) <= 2025)",
    ],
    [
      "SELECT 1 WHERE getprice('EUR', 'USD', date) BETWEEN 1 AND 2",
      "SELECT 1 WHERE (getprice('EUR', 'USD', date) >= 1 AND getprice('EUR', 'USD', date) <= 2)",
    ],
    [
      "SELECT 1 WHERE number(only('USD', units(position))) BETWEEN 0 AND 10",
      "SELECT 1 WHERE (number(only('USD', units(position))) >= 0 AND number(only('USD', units(position))) <= 10)",
    ],
    [
      "SELECT 1 WHERE length(findfirst('a)(', tags)) BETWEEN 1 AND 3",
      "SELECT 1 WHERE (length(findfirst('a)(', tags)) >= 1 AND length(findfirst('a)(', tags)) <= 3)",
    ],
    [
      "SELECT account GROUP BY account HAVING sum(number) BETWEEN 0 AND 100",
      "SELECT account GROUP BY account HAVING (sum(number) >= 0 AND sum(number) <= 100)",
    ],
    // NOT before the operand, a select item, an argument.
    [
      "SELECT account WHERE NOT cost_number BETWEEN 100 AND 105",
      "SELECT account WHERE NOT (cost_number >= 100 AND cost_number <= 105)",
    ],
    [
      "SELECT account, cost_number BETWEEN 100 AND 105 AS b",
      "SELECT account, (cost_number >= 100 AND cost_number <= 105) AS b",
    ],
    [
      "SELECT count(cost_number BETWEEN 1 AND 2), 1",
      "SELECT count((cost_number >= 1 AND cost_number <= 2)), 1",
    ],
    [
      "SELECT 1 WHERE (cost_number BETWEEN 1 AND 2 OR number BETWEEN 3 AND 4);",
      "SELECT 1 WHERE ((cost_number >= 1 AND cost_number <= 2) OR (number >= 3 AND number <= 4));",
    ],
    // Parenthesized operands (w31-routine/532).
    [
      "SELECT account FROM postings WHERE (payee) BETWEEN 'A' AND 'Z'",
      "SELECT account FROM postings WHERE ((payee) >= 'A' AND (payee) <= 'Z')",
    ],
    [
      "SELECT account FROM postings WHERE ((payee)) BETWEEN 'A' AND 'Z'",
      "SELECT account FROM postings WHERE (((payee)) >= 'A' AND ((payee)) <= 'Z')",
    ],
    [
      "SELECT account FROM postings WHERE ( payee ) BETWEEN 'A' AND 'Z'",
      "SELECT account FROM postings WHERE (( payee ) >= 'A' AND ( payee ) <= 'Z')",
    ],
    [
      "SELECT account FROM postings WHERE (entry.payee) BETWEEN 'A' AND 'Z'",
      "SELECT account FROM postings WHERE ((entry.payee) >= 'A' AND (entry.payee) <= 'Z')",
    ],
    [
      "SELECT account FROM postings WHERE (lower(payee)) BETWEEN 'A' AND 'Z'",
      "SELECT account FROM postings WHERE ((lower(payee)) >= 'A' AND (lower(payee)) <= 'Z')",
    ],
    [
      "SELECT account FROM postings WHERE ((number(only('USD', units(position))))) BETWEEN 0 AND 10",
      "SELECT account FROM postings WHERE (((number(only('USD', units(position))))) >= 0 AND ((number(only('USD', units(position))))) <= 10)",
    ],
    [
      "SELECT account FROM postings WHERE (payee) NOT BETWEEN 'A' AND 'Z'",
      "SELECT account FROM postings WHERE NOT ((payee) >= 'A' AND (payee) <= 'Z')",
    ],
    [
      "SELECT 1 WHERE NOT (cost_number) BETWEEN 1 AND 2",
      "SELECT 1 WHERE NOT ((cost_number) >= 1 AND (cost_number) <= 2)",
    ],
    [
      "SELECT 1 WHERE ((payee) BETWEEN 'A' AND 'Z' OR flag = '!')",
      "SELECT 1 WHERE (((payee) >= 'A' AND (payee) <= 'Z') OR flag = '!')",
    ],
    [
      "SELECT count((cost_number) BETWEEN (1) AND (2)), 1",
      "SELECT count(((cost_number) >= (1) AND (cost_number) <= (2))), 1",
    ],
    // Parenthesized literal bounds (w31-routine/532).
    [
      "SELECT account FROM postings WHERE payee BETWEEN ('A') AND ('Z')",
      "SELECT account FROM postings WHERE (payee >= ('A') AND payee <= ('Z'))",
    ],
    [
      "SELECT account FROM postings WHERE payee BETWEEN (('A')) AND (('Z'))",
      "SELECT account FROM postings WHERE (payee >= (('A')) AND payee <= (('Z')))",
    ],
    [
      "SELECT account FROM postings WHERE payee BETWEEN ( 'A' ) AND ( 'Z' )",
      "SELECT account FROM postings WHERE (payee >= ( 'A' ) AND payee <= ( 'Z' ))",
    ],
    [
      "SELECT account FROM postings WHERE (cost_number) BETWEEN (1) AND (100)",
      "SELECT account FROM postings WHERE ((cost_number) >= (1) AND (cost_number) <= (100))",
    ],
    [
      "SELECT account FROM postings WHERE cost_number BETWEEN (-5.5) AND (100)",
      "SELECT account FROM postings WHERE (cost_number >= (-5.5) AND cost_number <= (100))",
    ],
    [
      "SELECT account FROM postings WHERE (cost_date) BETWEEN (2026-01-01) AND (2026-12-31)",
      "SELECT account FROM postings WHERE ((cost_date) >= (2026-01-01) AND (cost_date) <= (2026-12-31))",
    ],
    [
      "SELECT account FROM postings WHERE (payee) NOT BETWEEN ('A') AND ('Z')",
      "SELECT account FROM postings WHERE NOT ((payee) >= ('A') AND (payee) <= ('Z'))",
    ],
    [
      "SELECT 1 WHERE (payee BETWEEN ('A') AND ('Z'))",
      "SELECT 1 WHERE ((payee >= ('A') AND payee <= ('Z')))",
    ],
    [
      "SELECT count(*) FROM (payee) BETWEEN ('A') AND ('Z')",
      "SELECT count(*) FROM ((payee) >= ('A') AND (payee) <= ('Z'))",
    ],
    [
      "SELECT count(*) FROM payee BETWEEN ('A') AND ('Z')",
      "SELECT count(*) FROM (payee >= ('A') AND payee <= ('Z'))",
    ],
  ])("rewrites %p", (query, expected) => {
    expect(rewrite(query)).toBe(expected);
  });

  it.each([
    // A bound that is not one literal.
    "SELECT 1 WHERE payee BETWEEN 'A' AND payee2",
    "SELECT 1 WHERE payee BETWEEN date('2026-01-01') AND 'b'",
    "SELECT 1 WHERE cost_number BETWEEN 1 AND 100 + 5",
    "SELECT 1 WHERE cost_number BETWEEN 1 - 1 AND 5",
    "SELECT 1 WHERE cost_number BETWEEN NULL AND 5",
    "SELECT 1 WHERE cost_number BETWEEN +1 AND 5",
    "SELECT 1 WHERE cost_number BETWEEN .5 AND 5",
    "SELECT 1 WHERE cost_number BETWEEN 1 AND 1e5",
    "SELECT 1 WHERE cost_date BETWEEN 2025-01-01 AND 2025-12-31 - 1",
    // An operator takes the operand or the upper bound into its expression.
    "SELECT 1 WHERE 2 * cost_number BETWEEN 100 AND 205",
    "SELECT 1 WHERE -cost_number BETWEEN -5 AND 5",
    "SELECT 1 WHERE flag = payee BETWEEN 'A' AND 'M'",
    "SELECT 1 WHERE cost_number BETWEEN 1 AND 105 IS NULL",
    "SELECT 1 WHERE cost_number BETWEEN 1 AND 105 = TRUE",
    // An operand that is not a column or a call.
    "SELECT 1 WHERE (cost_number + 1) BETWEEN 1 AND 2",
    "SELECT 1 WHERE NOT (cost_number + 1) BETWEEN 1 AND 2",
    "SELECT 1 WHERE (NOT cost_number) BETWEEN 1 AND 2",
    "SELECT 1 WHERE (SELECT payee FROM postings) BETWEEN 'A' AND 'Z'",
    "SELECT 1 WHERE (a, b) BETWEEN 'A' AND 'Z'",
    "SELECT 1 WHERE (a + b) BETWEEN 1 AND 10",
    "SELECT 1 WHERE ((a) + (b)) BETWEEN 1 AND 10",
    "SELECT 1 WHERE (f(a) + 1) BETWEEN 1 AND 10",
    "SELECT 1 WHERE (f(a)(b)) BETWEEN 1 AND 10",
    "SELECT 1 WHERE ((f)(x)) BETWEEN 1 AND 10",
    "SELECT 1 WHERE (a.b.c) BETWEEN 1 AND 10",
    "SELECT 1 WHERE (a.f(x)) BETWEEN 1 AND 10",
    "SELECT 1 WHERE () BETWEEN 1 AND 10",
    "SELECT 1 WHERE 2 * (cost_number) BETWEEN 1 AND 10",
    "SELECT 1 WHERE -(cost_number) BETWEEN -5 AND 5",
    "SELECT 1 WHERE 5 BETWEEN 1 AND 10",
    "SELECT 1 WHERE a.b.c BETWEEN 1 AND 10",
    "SELECT 1 WHERE f(x)) BETWEEN 1 AND 10",
    // Parenthesized bounds that are not a single balanced literal.
    "SELECT 1 WHERE cost_number BETWEEN (1 + 2) AND (10)",
    "SELECT 1 WHERE cost_number BETWEEN (1) + 2 AND (10)",
    "SELECT 1 WHERE cost_number BETWEEN (1) AND (10) + 5",
    "SELECT 1 WHERE cost_number BETWEEN (1) AND (10) IS NULL",
    "SELECT 1 WHERE payee BETWEEN (('A') AND ('Z'))",
    "SELECT 1 WHERE payee BETWEEN ('A', 'B') AND ('Z')",
    "SELECT 1 WHERE payee BETWEEN () AND ('Z')",
    "SELECT 1 WHERE payee BETWEEN (payee2) AND ('Z')",
    // Right after FROM, only strings move (including parenthesized forms).
    "SELECT count(*) FROM year BETWEEN 2025 AND 2025",
    "SELECT count(*) FROM (year) BETWEEN 2025 AND 2025",
    "SELECT count(*) FROM year BETWEEN (2025) AND (2025)",
    "SELECT count(*) FROM (year) BETWEEN (2025) AND (2025)",
    "SELECT count(*) FROM date BETWEEN 2025-01-01 AND 2025-12-31",
    "SELECT count(*) FROM (date) BETWEEN (2025-01-01) AND (2025-12-31)",
    // Text inside a literal is data.
    "SELECT 1 WHERE narration = 'payee BETWEEN ''A'' AND ''M'''",
    "SELECT 1 WHERE narration = \"x BETWEEN 'a' AND 'b'\"",
    "SELECT 1 WHERE narration = 'cost_number between 1 and 2'",
    // No BETWEEN at all.
    "SELECT payee, count(*) GROUP BY payee",
    "SELECT between_x FROM postings",
  ])("leaves %p alone", (query) => {
    expect(rewrite(query)).toBe(query);
  });

  it("keeps downstream stock-parity rewrites active after FROM BETWEEN and FROM NOT BETWEEN (w31-routine/513)", () => {
    const repeats = repeatedAccountsOf([
      {
        type: "transaction",
        date: "2026-01-02",
        flag: "*",
        tags: [],
        links: [],
        postings: [
          { account: "Assets:Broker" },
          { account: "Assets:Broker" },
          { account: "Assets:Cash" },
        ],
      } as unknown as DirectiveJson,
    ]);
    for (const clause of [
      "FROM payee BETWEEN 'A' AND 'Z'",
      "FROM payee NOT BETWEEN 'A' AND 'Z'",
      "FROM (payee) BETWEEN ('A') AND ('Z')",
      "FROM (payee) NOT BETWEEN ('A') AND ('Z')",
    ]) {
      const costQuery = rewrite(
        `SELECT count(*) ${clause} WHERE cost_label = ''`,
      );
      expect(withStockCostLabel(costQuery)).not.toBe(costQuery);

      const orderQuery = rewrite(
        `SELECT units(position) ${clause} ORDER BY 1 DESC LIMIT 3`,
      );
      expect(withStockOrderKeys(orderQuery)).toContain(
        "currency(units(position)) DESC, number(units(position)) DESC",
      );

      const groupQuery = rewrite(
        `SELECT position, count(*) ${clause} GROUP BY position`,
      );
      expect(withStockGroupKeys(groupQuery).query).not.toBe(groupQuery);

      const distinctQuery = rewrite(`SELECT DISTINCT number ${clause}`);
      expect(withStockGroupKeys(distinctQuery).query).toContain("GROUP BY");

      const otherQuery = rewrite(`SELECT date, other_accounts ${clause}`);
      expect(otherAccountsError(otherQuery, () => repeats)).toBeUndefined();
      expect(withStockOtherAccounts(otherQuery, () => repeats).query).toContain(
        ", id, account ",
      );

      const accountsQuery = rewrite(`SELECT date, length(accounts) ${clause}`);
      expect(
        postingAccountsError(accountsQuery, () => repeats),
      ).toBeUndefined();
      expect(
        withStockPostingAccounts(accountsQuery, () => repeats).query,
      ).toContain("int(length(accounts)");
    }
  });

  it("handles deeply nested parentheses in linear time without stack overflow (w31-routine/532)", () => {
    const depth = 5_000;
    const operand = `${"(".repeat(depth)}payee${")".repeat(depth)}`;
    const low = `${"(".repeat(depth)}'A'${")".repeat(depth)}`;
    const high = `${"(".repeat(depth)}'Z'${")".repeat(depth)}`;
    const query = `SELECT 1 WHERE ${operand} BETWEEN ${low} AND ${high}`;
    const expected = `SELECT 1 WHERE (${operand} >= ${low} AND ${operand} <= ${high})`;
    expect(rewrite(query)).toBe(expected);
  });
});
