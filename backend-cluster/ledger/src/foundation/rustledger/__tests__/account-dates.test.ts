import { withAccountDates } from "../account-dates";

// 0.25 reads the accounts table's open and close as directives; the service
// serves their dates (w23-routine/195, w6/m14).
describe("withAccountDates", () => {
  it.each([
    [
      "SELECT account, open, close FROM accounts",
      "SELECT account, open.date AS open, close.date AS close FROM accounts",
    ],
    [
      "SELECT * FROM #accounts LIMIT 1",
      "SELECT account, open.date AS open, close.date AS close, currencies, booking FROM #accounts LIMIT 1",
    ],
    [
      "select distinct open from accounts where close is null order by open desc",
      "select distinct open.date AS open from accounts where close.date is null order by open.date desc",
    ],
    [
      "SELECT year(open) AS y, count(*) AS n FROM accounts WHERE open >= 2024-01-01 GROUP BY y",
      "SELECT year(open.date) AS y, count(*) AS n FROM accounts WHERE open.date >= 2024-01-01 GROUP BY y",
    ],
    [
      "SELECT *, open FROM accounts",
      "SELECT account, open.date AS open, close.date AS close, currencies, booking, open.date AS open FROM accounts",
    ],
    [
      "SELECT close, * FROM accounts",
      "SELECT close.date AS close, account, open.date AS open, close.date AS close, currencies, booking FROM accounts",
    ],
    [
      'SELECT "open", account FROM accounts WHERE "close" IS NULL',
      "SELECT open.date AS open, account FROM accounts WHERE close.date IS NULL",
    ],
    [
      "SELECT account AS open, close FROM accounts WHERE open >= 2024-01-01 ORDER BY open",
      "SELECT account AS open, close.date AS close FROM accounts WHERE open.date >= 2024-01-01 ORDER BY open",
    ],
    // The SELECTs around a subquery read the dates it gives them.
    [
      "SELECT open FROM (SELECT account, open FROM #accounts WHERE open >= 2024-01-01) WHERE year(open) = 2024",
      "SELECT open FROM (SELECT account, open.date AS open FROM #accounts WHERE open.date >= 2024-01-01) WHERE year(open) = 2024",
    ],
    [
      "SELECT * FROM (SELECT o FROM (SELECT min(open) AS o FROM accounts)) ORDER BY o",
      "SELECT * FROM (SELECT o FROM (SELECT min(open.date) AS o FROM accounts)) ORDER BY o",
    ],
    [
      "SELECT * FROM (SELECT * FROM accounts)",
      "SELECT * FROM (SELECT account, open.date AS open, close.date AS close, currencies, booking FROM accounts)",
    ],
  ])("reads the dates in %p", (query, expected) => {
    expect(withAccountDates(query)).toBe(expected);
  });

  it.each([
    "SELECT open, close FROM postings",
    "SELECT date FROM OPEN ON 2024-01-01 CLOSE ON 2025-01-01",
    "SELECT open.date FROM accounts",
    "SELECT account AS open FROM accounts ORDER BY open",
    "SELECT open FROM (SELECT date AS open, account)",
    "SELECT account FROM accounts WHERE account ~ 'open'",
    "SELECT 'open",
    'SELECT "OPEN" FROM accounts',
    "SELECT count(*) FROM accounts",
  ])("leaves %p as written", (query) => {
    expect(withAccountDates(query)).toBe(query);
  });

  // There `accounts` is the postings' column, a filter: `open` and `close`
  // are the FROM's own words.
  it.each([
    "SELECT account FROM accounts OPEN ON 2026-01-01",
    "SELECT account FROM accounts CLOSE ON 2026-01-01 CLEAR",
    "SELECT account FROM accounts CLOSE",
  ])("leaves the window of %p", (query) => {
    expect(withAccountDates(query)).toBe(query);
  });
});
