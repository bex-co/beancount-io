import { windowFromError } from "@/foundation/rustledger/window-from-guard";
import { dropPostingsFromForWindows } from "../bql-from-windows";
import { normalizeBqlQueryForEngine } from "../ledger-shell-service";

/**
 * w23-routine/139, w31-routine/508: top-level windows over `FROM postings`
 * and `FROM #postings` drop to the bare form.
 */
describe("dropPostingsFromForWindows", () => {
  it.each([
    [
      "SELECT row_number() OVER () FROM postings LIMIT 3",
      "SELECT row_number() OVER () LIMIT 3",
    ],
    [
      "SELECT payee, row_number() OVER (ORDER BY payee) FROM postings LIMIT 3",
      "SELECT payee, row_number() OVER (ORDER BY payee) LIMIT 3",
    ],
    [
      "SELECT *, row_number() OVER () FROM postings LIMIT 2",
      "SELECT *, row_number() OVER () LIMIT 2",
    ],
    [
      "SELECT RANK() OVER () FROM POSTINGS LIMIT 2",
      "SELECT RANK() OVER () LIMIT 2",
    ],
    [
      "SELECT dense_rank() OVER () FROM postings;",
      "SELECT dense_rank() OVER ();",
    ],
    [
      "SELECT row_number() OVER () FROM postings WHERE flag = '*'",
      "SELECT row_number() OVER () WHERE flag = '*'",
    ],
    [
      "SELECT row_number() OVER () AS group FROM postings LIMIT 1",
      "SELECT row_number() OVER () AS group LIMIT 1",
    ],
    [
      "SELECT row_number() OVER (ORDER BY date), account FROM #postings LIMIT 2",
      "SELECT row_number() OVER (ORDER BY date), account LIMIT 2",
    ],
    [
      "SELECT rank() OVER (ORDER BY date), account FROM #postings LIMIT 2",
      "SELECT rank() OVER (ORDER BY date), account LIMIT 2",
    ],
    [
      "SELECT dense_rank() OVER (ORDER BY date), account FROM #postings LIMIT 2",
      "SELECT dense_rank() OVER (ORDER BY date), account LIMIT 2",
    ],
    [
      "SELECT row_number() OVER (ORDER BY date), account FROM #postings WHERE account = 'Assets:US:BofA:Checking' LIMIT 2",
      "SELECT row_number() OVER (ORDER BY date), account WHERE account = 'Assets:US:BofA:Checking' LIMIT 2",
    ],
    [
      "SELECT RANK() OVER () FROM #POSTINGS LIMIT 2",
      "SELECT RANK() OVER () LIMIT 2",
    ],
    [
      "SELECT dense_rank() OVER () FROM #postings;",
      "SELECT dense_rank() OVER ();",
    ],
    [
      "SELECT row_number() OVER () FROM #postings",
      "SELECT row_number() OVER ()",
    ],
  ])("drops %p", (query, expected) => {
    expect(dropPostingsFromForWindows(query)).toBe(expected);
  });

  it.each([
    "SELECT row_number() OVER () FROM entries LIMIT 3",
    "SELECT row_number() OVER (ORDER BY account), account FROM #accounts LIMIT 2",
    "SELECT row_number() OVER (ORDER BY date), type FROM #entries LIMIT 2",
    "SELECT row_number() OVER () FROM #balances LIMIT 2",
    "SELECT row_number() OVER () FROM (SELECT payee FROM postings LIMIT 5)",
    "SELECT row_number() OVER () FROM OPEN ON 2020-01-01 LIMIT 3",
    "SELECT account, row_number() OVER () FROM (year = 2026) LIMIT 2",
    "SELECT account, row_number() OVER () FROM ((year = 2026)) LIMIT 2",
    "SELECT account, row_number() OVER () FROM CLEAR LIMIT 2",
    "SELECT flag, row_number() OVER () FROM postings GROUP BY flag LIMIT 5",
    "SELECT flag, row_number() OVER () FROM #postings GROUP BY flag LIMIT 5",
    "SELECT row_number() FROM postings LIMIT 2",
    "SELECT row_number() FROM #postings LIMIT 2",
    "SELECT rank(payee) OVER FROM postings LIMIT 2",
    "SELECT payee FROM postings LIMIT 3",
    "SELECT payee FROM #postings LIMIT 3",
    "SELECT row_number() OVER () LIMIT 3",
    "SELECT sum(number) OVER () FROM postings LIMIT 1",
    "SELECT sum(number) OVER () FROM #postings LIMIT 1",
    "SELECT row_number() OVER () FROM # postings LIMIT 2",
    "SELECT row_number() OVER () FROM postings AS p LIMIT 2",
    "SELECT row_number() OVER () FROM #postings AS p LIMIT 2",
    "SELECT row_number() OVER () FROM postings p LIMIT 2",
    "SELECT row_number() OVER () FROM #postings p LIMIT 2",
    'SELECT row_number() OVER () FROM "postings" LIMIT 2',
    'SELECT row_number() OVER () FROM "#postings" LIMIT 2',
    "SELECT * FROM (SELECT row_number() OVER () FROM postings)",
    "SELECT * FROM (SELECT row_number() OVER () FROM #postings)",
    "SELECT 'row_number() OVER () FROM postings' LIMIT 1",
    "SELECT 'row_number() OVER () FROM #postings' LIMIT 1",
    "SELECT payee AS rank FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(dropPostingsFromForWindows(query)).toBe(query);
  });

  it("drops FROM #postings and preserves FROM #accounts through normalizeBqlQueryForEngine", () => {
    expect(
      normalizeBqlQueryForEngine(
        "SELECT row_number() OVER (ORDER BY date), account FROM #POSTINGS;",
      ),
    ).toBe("SELECT row_number() OVER (ORDER BY date), account ");
    expect(
      normalizeBqlQueryForEngine(
        "SELECT row_number() OVER (ORDER BY account), account FROM #accounts LIMIT 2",
      ),
    ).toBe(
      "SELECT row_number() OVER (ORDER BY account), account FROM #accounts LIMIT 2",
    );
  });

  it("keeps rewritten FROM payee BETWEEN and parenthesized FROM filters accepted by windowFromError", () => {
    const between = normalizeBqlQueryForEngine(
      "SELECT account, row_number() OVER () FROM payee BETWEEN 'A' AND 'Z' LIMIT 2",
    );
    expect(between).toBe(
      "SELECT account, row_number() OVER () FROM (payee >= 'A' AND payee <= 'Z') LIMIT 2",
    );
    expect(windowFromError(between)).toBeUndefined();

    const parenthesized = normalizeBqlQueryForEngine(
      "SELECT account, row_number() OVER () FROM ((year = 2026)) LIMIT 2",
    );
    expect(windowFromError(parenthesized)).toBeUndefined();

    const clear = normalizeBqlQueryForEngine(
      "SELECT account, row_number() OVER () FROM CLEAR LIMIT 2",
    );
    expect(windowFromError(clear)).toBeUndefined();
  });
});
