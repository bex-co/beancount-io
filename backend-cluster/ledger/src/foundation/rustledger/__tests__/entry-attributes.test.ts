import { entryAttributeError, withEntryAccounts } from "../entry-attributes";

/**
 * w31-routine/631: on a posting row the engine reads `entry.accounts`, and any
 * name stock's transaction lacks, as NULL with no error. The query path reads
 * `entry.accounts` as the posting's `accounts` and refuses every other name
 * outside stock's eight.
 */
describe("withEntryAccounts", () => {
  it.each([
    [
      "SELECT count(*) FROM postings WHERE 'Assets:Cash' IN entry.accounts",
      "SELECT count(*) FROM postings WHERE 'Assets:Cash' IN accounts",
    ],
    [
      "SELECT account, entry.accounts FROM postings",
      "SELECT account, accounts FROM postings",
    ],
    ["SELECT DISTINCT entry.accounts", "SELECT DISTINCT accounts"],
    [
      "SELECT entry.accounts AS a FROM #postings",
      "SELECT accounts AS a FROM #postings",
    ],
    [
      "SELECT date WHERE length(entry.accounts) > 2 ORDER BY date",
      "SELECT date WHERE length(accounts) > 2 ORDER BY date",
    ],
    [
      "SELECT date, count(*) GROUP BY date HAVING 'X' NOT IN entry.accounts",
      "SELECT date, count(*) GROUP BY date HAVING 'X' NOT IN accounts",
    ],
    [
      "SELECT date ORDER BY length(entry.accounts)",
      "SELECT date ORDER BY length(accounts)",
    ],
    [
      "SELECT date FROM 'Assets:Cash' IN entry.accounts",
      "SELECT date FROM 'Assets:Cash' IN accounts",
    ],
    // The FROM fold wraps a leading column (`bql-from-fold.ts`).
    ["SELECT date FROM (entry).accounts", "SELECT date FROM (accounts)"],
    [
      "SELECT count(*) FROM (SELECT entry.accounts FROM postings)",
      "SELECT count(*) FROM (SELECT accounts FROM postings)",
    ],
    // Any case, any spacing: stock reads both.
    ["SELECT ENTRY.Accounts", "SELECT accounts"],
    ["SELECT entry . accounts", "SELECT accounts"],
    // An alias named accounts does not bind in SELECT or WHERE (w31-routine/614).
    [
      "SELECT date AS accounts WHERE 'X' IN entry.accounts",
      "SELECT date AS accounts WHERE 'X' IN accounts",
    ],
  ])("reads %p as %p", (query, expected) => {
    expect(withEntryAccounts(query)).toBe(expected);
    expect(entryAttributeError(query)).toBeUndefined();
  });

  it.each([
    "SELECT 'entry.accounts' FROM postings",
    "SELECT entry.date, entry.payee, entry.meta FROM postings",
    "SELECT accounts FROM postings",
    // Another table has no entry column; the engine refuses it as stock does.
    "SELECT entry.accounts FROM #entries",
    "SELECT entry.accounts FROM transactions",
    // Not the postings' entry column.
    "SELECT x.entry.accounts",
    "SELECT entry(accounts)",
    "SELECT entry.accounts FROM (SELECT date FROM postings)",
  ])("leaves %p as written", (query) => {
    expect(withEntryAccounts(query)).toBe(query);
  });
});

describe("entryAttributeError", () => {
  it.each([
    ["SELECT entry.bogus FROM postings", "bogus"],
    ["SELECT date FROM postings WHERE entry.bogus IS NULL", "bogus"],
    ["SELECT date, count(*) GROUP BY date, entry.type", "type"],
    ["SELECT date ORDER BY entry.filename LIMIT 1", "filename"],
    ["SELECT date, count(*) GROUP BY date HAVING entry.lineno > 1", "lineno"],
    ["SELECT date FROM #postings WHERE entry.postings IS NULL", "postings"],
    ["SELECT * FROM (SELECT entry.id FROM postings)", "id"],
    ["SELECT date FROM (entry).bogus = 1", "bogus"],
    ["SELECT entry.bogus FROM (SELECT entry FROM postings)", "bogus"],
    [
      "SELECT entry.bogus FROM (SELECT entry FROM (SELECT entry FROM postings))",
      "bogus",
    ],
    // The first in query order, after the names that work.
    ["SELECT entry.date, entry.accounts, entry.Foo, entry.bar", "Foo"],
  ])("refuses %p, naming %p and the eight", (query, name) => {
    const refused = entryAttributeError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors).toHaveLength(1);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      phase: "query",
      message: expect.stringContaining(
        `structured type has no attribute "${name}"`,
      ),
    });
    expect(refused?.errors[0]?.message).toContain(
      "meta, date, flag, payee, narration, tags, links and accounts",
    );
    expect(withEntryAccounts(query)).not.toContain("entry.accounts");
  });

  it.each([
    "SELECT entry.date, entry.accounts FROM (SELECT entry FROM postings)",
    "SELECT date AS accounts ORDER BY entry.accounts",
    "SELECT date AS accounts, count(*) GROUP BY entry.accounts",
  ])("refuses the entry.accounts it cannot read as accounts in %p", (query) => {
    expect(withEntryAccounts(query)).toBe(query);
    expect(entryAttributeError(query)?.errors[0]?.message).toMatch(
      /^entry\.accounts is not supported in this form here/,
    );
  });

  it.each([
    "SELECT entry.meta, entry.date, entry.flag, entry.payee, entry.narration, entry.tags, entry.links, entry.accounts",
    "SELECT entry.DATE, entry.Payee FROM postings",
    "SELECT 'entry.bogus' FROM postings",
    "SELECT date FROM postings WHERE narration = 'see entry.bogus'",
    "SELECT entry.bogus FROM #entries",
    "SELECT entry.bogus FROM (SELECT date FROM postings)",
    "SELECT entry.bogus FROM (SELECT date AS e FROM postings)",
    "SELECT date AS entry FROM postings",
  ])("lets %p through", (query) => {
    expect(entryAttributeError(query)).toBeUndefined();
  });
});
