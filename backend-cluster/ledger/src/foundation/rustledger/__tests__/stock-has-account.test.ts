import type { QueryResult } from "@rustledger/wasm";
import type { EntryAccounts } from "../entry-accounts";
import { hasAccountIds, withStockHasAccount } from "../stock-has-account";

/**
 * `has_account()` on `#entries` and `#transactions`, which the engine lacks
 * (w31-routine/328, w31-routine/621). The answers are pinned against stock by
 * the BQL oracle (`has-account-*`) in `verify:rustledger`; here the rewrite
 * itself.
 */
describe("withStockHasAccount (w31-routine/328)", () => {
  const asked: string[] = [];
  const matching = (pattern: string) => {
    asked.push(pattern);
    return pattern === "'nothing'" ? [] : [3, 7];
  };

  beforeEach(() => {
    asked.length = 0;
  });

  it("runs a literal pattern as findfirst() over accounts, joined by the ids of the other entries", () => {
    expect(
      withStockHasAccount(
        "SELECT date, type, has_account('Cash') FROM #entries WHERE NOT HAS_ACCOUNT( \"Cash\" )",
        matching,
      ),
    ).toBe(
      "SELECT date, type, (findfirst('Cash', accounts) IS NOT NULL OR id IN (3, 7)) FROM #entries WHERE NOT (findfirst(\"Cash\", accounts) IS NOT NULL OR id IN (3, 7))",
    );
    expect(asked).toEqual(["'Cash'", '"Cash"']);
  });

  it("asks for each pattern once and needs no ids when nothing else matches", () => {
    expect(
      withStockHasAccount(
        "SELECT has_account('nothing') FROM entries WHERE has_account('nothing')",
        matching,
      ),
    ).toBe(
      "SELECT (findfirst('nothing', accounts) IS NOT NULL) FROM entries WHERE (findfirst('nothing', accounts) IS NOT NULL)",
    );
    expect(asked).toEqual(["'nothing'"]);
  });

  it("needs no ids where the WHERE keeps the kinds the engine reads as stock", () => {
    expect(
      withStockHasAccount(
        "SELECT has_account('Cash') FROM #entries WHERE type = 'transaction'",
        matching,
      ),
    ).toBe(
      "SELECT (findfirst('Cash', accounts) IS NOT NULL) FROM #entries WHERE type = 'transaction'",
    );
    expect(asked).toEqual([]);
  });

  it("rewrites a subquery over #entries and leaves the SELECT around it", () => {
    expect(
      withStockHasAccount(
        "SELECT * FROM (SELECT date FROM #entries WHERE has_account('Cash'))",
        matching,
      ),
    ).toBe(
      "SELECT * FROM (SELECT date FROM #entries WHERE (findfirst('Cash', accounts) IS NOT NULL OR id IN (3, 7)))",
    );
  });

  it("unwraps balanced grouping parentheses around the pattern literal (w31-routine/543)", () => {
    expect(
      withStockHasAccount(
        "SELECT date FROM #entries WHERE has_account(('Cash'))",
        matching,
      ),
    ).toBe(
      "SELECT date FROM #entries WHERE (findfirst('Cash', accounts) IS NOT NULL OR id IN (3, 7))",
    );
    expect(asked).toEqual(["'Cash'"]);
    asked.length = 0;

    expect(
      withStockHasAccount(
        "SELECT has_account((('Cash'))), HAS_ACCOUNT(( \"Cash\" )) FROM #entries WHERE has_account(('nothing'))",
        matching,
      ),
    ).toBe(
      "SELECT (findfirst('Cash', accounts) IS NOT NULL OR id IN (3, 7)), (findfirst(\"Cash\", accounts) IS NOT NULL OR id IN (3, 7)) FROM #entries WHERE (findfirst('nothing', accounts) IS NOT NULL)",
    );
    expect(asked).toEqual(["'Cash'", '"Cash"', "'nothing'"]);
    asked.length = 0;

    expect(
      withStockHasAccount(
        "SELECT has_account(('Cash')) FROM #entries WHERE type = 'transaction'",
        matching,
      ),
    ).toBe(
      "SELECT (findfirst('Cash', accounts) IS NOT NULL) FROM #entries WHERE type = 'transaction'",
    );
    expect(asked).toEqual([]);

    expect(
      withStockHasAccount(
        "SELECT * FROM (SELECT date FROM #entries WHERE has_account((('Cash'))))",
        matching,
      ),
    ).toBe(
      "SELECT * FROM (SELECT date FROM #entries WHERE (findfirst('Cash', accounts) IS NOT NULL OR id IN (3, 7)))",
    );
  });

  it("rewrites has_account() on #transactions and bare transactions with no extra id lookups (w31-routine/621)", () => {
    expect(
      withStockHasAccount(
        "SELECT date FROM #transactions WHERE has_account('Checking')",
        matching,
      ),
    ).toBe(
      "SELECT date FROM #transactions WHERE (findfirst('Checking', accounts) IS NOT NULL)",
    );
    expect(
      withStockHasAccount(
        "SELECT date FROM transactions WHERE has_account('checking')",
        matching,
      ),
    ).toBe(
      "SELECT date FROM transactions WHERE (findfirst('checking', accounts) IS NOT NULL)",
    );
    expect(
      withStockHasAccount(
        "SELECT date FROM #transactions WHERE NOT has_account('Savings')",
        matching,
      ),
    ).toBe(
      "SELECT date FROM #transactions WHERE NOT (findfirst('Savings', accounts) IS NOT NULL)",
    );
    expect(
      withStockHasAccount(
        "SELECT date FROM #transactions WHERE has_account('^Assets:Bank')",
        matching,
      ),
    ).toBe(
      "SELECT date FROM #transactions WHERE (findfirst('^Assets:Bank', accounts) IS NOT NULL)",
    );
    expect(
      withStockHasAccount(
        "SELECT has_account('Checking'), HAS_ACCOUNT(\"Savings\") FROM #TRANSACTIONS",
        matching,
      ),
    ).toBe(
      "SELECT (findfirst('Checking', accounts) IS NOT NULL), (findfirst(\"Savings\", accounts) IS NOT NULL) FROM #TRANSACTIONS",
    );
    expect(
      withStockHasAccount(
        "SELECT date FROM #transactions WHERE has_account(('Checking'))",
        matching,
      ),
    ).toBe(
      "SELECT date FROM #transactions WHERE (findfirst('Checking', accounts) IS NOT NULL)",
    );
    expect(
      withStockHasAccount(
        "SELECT * FROM (SELECT date FROM #transactions WHERE has_account('Checking'))",
        matching,
      ),
    ).toBe(
      "SELECT * FROM (SELECT date FROM #transactions WHERE (findfirst('Checking', accounts) IS NOT NULL))",
    );
    expect(
      withStockHasAccount(
        "SELECT payee AS from FROM #transactions WHERE has_account('Checking')",
        matching,
      ),
    ).toBe(
      "SELECT payee AS from FROM #transactions WHERE (findfirst('Checking', accounts) IS NOT NULL)",
    );
    expect(asked).toEqual([]);
  });

  it("keeps id lookups for #entries while skipping them for #transactions in the same query (w31-routine/621)", () => {
    expect(
      withStockHasAccount(
        "SELECT has_account('Cash') FROM #entries WHERE date IN (SELECT date FROM #transactions WHERE has_account('Checking'))",
        matching,
      ),
    ).toBe(
      "SELECT (findfirst('Cash', accounts) IS NOT NULL OR id IN (3, 7)) FROM #entries WHERE date IN (SELECT date FROM #transactions WHERE (findfirst('Checking', accounts) IS NOT NULL))",
    );
    expect(asked).toEqual(["'Cash'"]);
  });

  it("leaves the postings table, other tables, other arguments and an unread pattern as written", () => {
    for (const query of [
      "SELECT has_account('Cash')",
      "SELECT has_account(('Cash'))",
      "SELECT has_account('Cash') FROM #postings",
      "SELECT has_account(('Cash')) FROM #postings",
      "SELECT has_account('Cash') FROM postings",
      "SELECT has_account('Cash') FROM #balances",
      "SELECT has_account(narration) FROM #entries",
      "SELECT has_account(narration) FROM #transactions",
      "SELECT has_account((narration)) FROM #entries",
      "SELECT has_account((narration)) FROM #transactions",
      "SELECT has_account(('Cash') + ('Bank')) FROM #entries",
      "SELECT has_account((('Cash') + ('Bank'))) FROM #entries",
      "SELECT has_account(('a'), ('b')) FROM #entries",
      "SELECT has_account(('a'), ('b')) FROM #transactions",
      "SELECT has_account(('a', 'b')) FROM #entries",
      "SELECT has_account(()) FROM #entries",
      "SELECT has_account() FROM #entries",
      "SELECT has_account() FROM #transactions",
      "SELECT has_account('a', 'b') FROM #entries",
      "SELECT t.has_account('Cash') FROM #entries",
      "SELECT t.has_account('Checking') FROM #transactions",
      "SELECT t.has_account(('Cash')) FROM #entries",
      "SELECT has_account(('Cash') FROM #entries",
      "SELECT narration FROM #entries WHERE narration = 'has_account(''x'')'",
      "SELECT narration FROM #transactions WHERE narration = 'has_account(''x'')'",
      "SELECT date FROM has_account('transactions')",
      "SELECT date FROM # transactions WHERE has_account('Checking')",
    ]) {
      expect(withStockHasAccount(query, matching)).toBe(query);
    }
    expect(
      withStockHasAccount(
        "SELECT has_account('[') FROM #entries",
        () => undefined,
      ),
    ).toBe("SELECT has_account('[') FROM #entries");
  });
});

describe("hasAccountIds (w31-routine/328)", () => {
  const accounts: EntryAccounts = {
    byId: new Map([
      [0, ["Assets:Cash"]],
      [2, ["Assets:Bank:Checking"]],
      [5, ["Assets:Bank:Checking", "Assets:Cash"]],
    ]),
    byAccount: new Map([
      ["Assets:Cash", [0, 5]],
      ["Assets:Bank:Checking", [2, 5]],
    ]),
  };
  const answer = (row: unknown[], errors: QueryResult["errors"] = []) =>
    ({ columns: [], rows: [row], errors }) as unknown as QueryResult;

  it("matches each account with the engine's ~ in one query and returns the sorted ids", () => {
    const ran: string[] = [];
    const ids = hasAccountIds(accounts, "'cash'", (text) => {
      ran.push(text);
      return answer([true, false]);
    });
    expect(ran).toEqual([
      "SELECT 'Assets:Cash' ~ 'cash', 'Assets:Bank:Checking' ~ 'cash' FROM #entries LIMIT 1",
    ]);
    expect(ids).toEqual([0, 5]);
    expect(
      hasAccountIds(accounts, "'^assets'", () => answer([true, true])),
    ).toEqual([0, 2, 5]);
  });

  it("asks nothing when no other entry names an account", () => {
    const none: EntryAccounts = { byId: new Map(), byAccount: new Map() };
    expect(
      hasAccountIds(none, "'x'", () => {
        throw new Error("no query expected");
      }),
    ).toEqual([]);
  });

  it("reads undefined when the engine refuses the pattern", () => {
    expect(
      hasAccountIds(accounts, "'['", () => ({
        columns: [],
        rows: [],
        errors: [
          {
            message: "invalid regex",
            severity: "error",
          } as QueryResult["errors"][number],
        ],
      })),
    ).toBeUndefined();
  });
});
