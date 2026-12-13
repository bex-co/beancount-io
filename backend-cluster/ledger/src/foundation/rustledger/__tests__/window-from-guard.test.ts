import { windowFromError } from "../window-from-guard";

/**
 * w23-routine/139, w31-routine/508, w31-routine/514: top-level windows the
 * stage cannot rescue refuse with the actual cause instead of the bogus
 * subquery error, for bare and `#`-sigilled table names and real derived-table
 * subqueries, while parenthesized postings `FROM` filters and `FROM CLEAR`
 * pass through to the engine or `clearScopeError`.
 */
describe("windowFromError", () => {
  it.each([
    [
      "SELECT rank() OVER () FROM entries LIMIT 3",
      "cannot evaluate over FROM entries",
    ],
    [
      "SELECT row_number() OVER (ORDER BY account), account FROM #accounts LIMIT 2",
      "cannot evaluate over FROM #accounts",
    ],
    [
      "SELECT row_number() OVER (ORDER BY date), type FROM #entries LIMIT 2",
      "cannot evaluate over FROM #entries",
    ],
    [
      "SELECT row_number() OVER () FROM #balances LIMIT 2",
      "cannot evaluate over FROM #balances",
    ],
    [
      "SELECT row_number() OVER () FROM #open LIMIT 2",
      "cannot evaluate over FROM #open",
    ],
    [
      "SELECT row_number() OVER () FROM #clear LIMIT 2",
      "cannot evaluate over FROM #clear",
    ],
    [
      "SELECT row_number() OVER () FROM (SELECT payee FROM postings LIMIT 5)",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT account, row_number() OVER () FROM (SELECT account FROM postings) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT account, row_number() OVER () FROM ((SELECT account FROM postings)) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT account, row_number() OVER () FROM (/* comment */ SELECT account FROM postings) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT account, row_number() OVER () FROM (/* c1 */ (/* c2 */ select account FROM postings)) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT account, row_number() OVER () FROM /* comment */ (SELECT account FROM postings) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT flag, row_number() OVER () FROM (year = 2026) GROUP BY flag LIMIT 5",
      "not supported with GROUP BY",
    ],
    [
      "SELECT flag, row_number() OVER () FROM postings GROUP BY flag LIMIT 5",
      "not supported with GROUP BY",
    ],
    [
      "SELECT flag, row_number() OVER () FROM #postings GROUP BY flag LIMIT 5",
      "not supported with GROUP BY",
    ],
    [
      "SELECT flag, row_number() OVER () GROUP BY flag LIMIT 5",
      "not supported with GROUP BY",
    ],
    [
      "SELECT row_number() OVER () FROM postings LIMIT 3",
      "cannot evaluate over FROM postings",
    ],
    [
      "SELECT row_number() OVER () FROM postings LIMIT 3",
      "omit FROM to number postings rows",
    ],
    [
      "SELECT row_number() OVER () FROM #postings LIMIT 3",
      "cannot evaluate over FROM #postings",
    ],
    [
      "SELECT row_number() OVER () FROM #postings LIMIT 3",
      "omit FROM to number postings rows",
    ],
    [
      "SELECT sum(number) OVER () FROM postings LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
    [
      "SELECT sum(number) OVER () FROM #postings LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
    [
      "SELECT sum(number) OVER () FROM entries LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
    [
      "SELECT sum(number) OVER () FROM #accounts LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
    [
      "SELECT sum(number) OVER () FROM #entries LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
  ])("refuses %p", (query, marker) => {
    const refused = windowFromError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining(marker),
    });
  });

  it.each([
    "SELECT row_number() OVER () LIMIT 3",
    "SELECT sum(number) OVER () LIMIT 1",
    "SELECT row_number() OVER () FROM OPEN ON 2020-01-01 LIMIT 3",
    "SELECT account, row_number() OVER () FROM (year = 2026) LIMIT 2",
    "SELECT account, row_number() OVER () FROM (TRUE) LIMIT 2",
    "SELECT account, row_number() OVER () FROM (FALSE) LIMIT 2",
    "SELECT account, row_number() OVER () FROM (NULL) LIMIT 2",
    "SELECT account, row_number() OVER () FROM ((year = 2026)) LIMIT 2",
    "SELECT account, row_number() OVER () FROM (payee = 'A' OR payee = 'B') LIMIT 2",
    "SELECT account, row_number() OVER () FROM (payee >= 'A' AND payee <= 'Z') LIMIT 2",
    "SELECT account, row_number() OVER () FROM (/* comment */ year = 2026) LIMIT 2",
    "SELECT account, row_number() OVER () FROM (/* c1 */ (/* c2 */ year = 2026)) LIMIT 2",
    "SELECT account, rank() OVER (ORDER BY date) FROM (year = 2026) LIMIT 2",
    "SELECT account, dense_rank() OVER (ORDER BY date) FROM (payee >= 'A' AND payee <= 'Z') LIMIT 2",
    "SELECT account, row_number() OVER () FROM CLEAR LIMIT 2",
    "SELECT account, row_number() OVER () FROM clear LIMIT 2",
    "SELECT account, row_number() OVER () FROM CLEAR",
    "SELECT account, row_number() OVER () FROM (year = 2026) CLEAR LIMIT 2",
    "SELECT account, row_number() OVER () FROM () LIMIT 2",
    'SELECT row_number() OVER () FROM "postings" LIMIT 2',
    'SELECT row_number() OVER () FROM "#postings" LIMIT 2',
    "SELECT row_number() OVER () FROM # postings LIMIT 2",
    "SELECT row_number() OVER () FROM # LIMIT 2",
    "SELECT row_number() FROM postings LIMIT 2",
    "SELECT row_number() FROM #postings LIMIT 2",
    "SELECT rank(payee) OVER FROM postings LIMIT 2",
    "SELECT payee FROM postings LIMIT 3",
    "SELECT payee FROM #postings LIMIT 3",
    "SELECT row_number() OVER () FROM postings AS p LIMIT 2",
    "SELECT row_number() OVER () FROM #postings AS p LIMIT 2",
    "SELECT 'row_number() OVER () FROM entries' LIMIT 1",
    "SELECT 'row_number() OVER () FROM #accounts' LIMIT 1",
    "SELECT payee AS rank FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(windowFromError(query)).toBeUndefined();
  });
});
