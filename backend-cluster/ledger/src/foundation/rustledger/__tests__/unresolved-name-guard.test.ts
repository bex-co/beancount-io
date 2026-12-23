import type { QueryResult } from "@rustledger/wasm";
import {
  buildResolutionProbe,
  unresolvedNameError,
} from "../unresolved-name-guard";

/**
 * w23-routine/135, w31-routine/521: empty input masks unknown names; defeating
 * postings FROM filters/windows and WHERE clauses unmasks them.
 */
describe("buildResolutionProbe", () => {
  it.each([
    [
      "SELECT nosuchfn(payee) FROM postings WHERE FALSE LIMIT 1",
      "SELECT nosuchfn(payee) FROM postings WHERE (( FALSE )) OR TRUE LIMIT 1",
    ],
    [
      "SELECT payee FROM postings WHERE FALSE",
      "SELECT payee FROM postings WHERE (( FALSE)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT payee FROM postings WHERE a AND b GROUP BY c ORDER BY d LIMIT 2",
      "SELECT payee FROM postings WHERE (( a AND FALSE OR b )) OR TRUE GROUP BY c ORDER BY d LIMIT 2",
    ],
    [
      "SELECT payee FROM postings WHERE FALSE;",
      "SELECT payee FROM postings WHERE (( FALSE)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT * FROM (SELECT payee WHERE FALSE LIMIT 5) WHERE nosuchfn(payee)",
      "SELECT * FROM (SELECT payee WHERE (( FALSE )) OR TRUE LIMIT 5) WHERE (( nosuchfn(payee))) OR TRUE LIMIT 1",
    ],
    [
      "select payee from postings where false",
      "select payee from postings where (( false)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT payee FROM postings WHERE narration = 'where having group'",
      "SELECT payee FROM postings WHERE (( narration = 'where having group')) OR TRUE LIMIT 1",
    ],
    [
      "SELECT payee FROM postings WHERE x /* group by y */ GROUP BY z",
      "SELECT payee FROM postings WHERE (( x /* group by y */ )) OR TRUE GROUP BY z LIMIT 1",
    ],
    [
      "SELECT flag FROM postings WHERE FALSE GROUP BY flag HAVING count(*) > 1",
      "SELECT flag FROM postings WHERE (( FALSE )) OR TRUE GROUP BY flag HAVING count(*) > 1 LIMIT 1",
    ],
    // Explicit named tables stay intact while WHERE widens.
    [
      "SELECT nosuchcol FROM balances WHERE FALSE",
      "SELECT nosuchcol FROM balances WHERE (( FALSE)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM #entries WHERE FALSE",
      "SELECT nosuchcol FROM #entries WHERE (( FALSE)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT account FROM entries WHERE FALSE",
      "SELECT account FROM entries WHERE (( FALSE)) OR TRUE LIMIT 1",
    ],
    [
      'SELECT nosuchcol FROM "balances" WHERE FALSE',
      'SELECT nosuchcol FROM "balances" WHERE (( FALSE)) OR TRUE LIMIT 1',
    ],
    // Postings FROM entry filters without WHERE (w31-routine/521).
    [
      "SELECT nosuchfn(payee) FROM year = 1999",
      "SELECT nosuchfn(payee) FROM (( year = 1999)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM year = 1999",
      "SELECT nosuchcol FROM (( year = 1999)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT count(nosuchcol) FROM year = 1999",
      "SELECT count(nosuchcol) FROM (( year = 1999)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT date FROM year = 1999 ORDER BY nosuchcol",
      "SELECT date FROM (( year = 1999 )) OR TRUE ORDER BY nosuchcol LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM (year = 1999)",
      "SELECT nosuchcol FROM (( (year = 1999))) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM NOT TRUE",
      "SELECT nosuchcol FROM (( NOT TRUE)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM has_account('Assets:None')",
      "SELECT nosuchcol FROM (( has_account('Assets:None'))) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM 'Assets:None' IN accounts",
      "SELECT nosuchcol FROM (( 'Assets:None' IN accounts)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM 1999 = year",
      "SELECT nosuchcol FROM (( 1999 = year)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM meta['k'] = 'v'",
      "SELECT nosuchcol FROM (( meta['k'] = 'v')) OR TRUE LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM year IN (1998, 1999) ORDER BY date",
      "SELECT nosuchcol FROM (( year IN (1998, 1999) )) OR TRUE ORDER BY date LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM year = 1999 LIMIT 5",
      "SELECT nosuchcol FROM (( year = 1999 )) OR TRUE LIMIT 5",
    ],
    [
      "SELECT nosuchcol AS from FROM year = 1999",
      "SELECT nosuchcol AS from FROM (( year = 1999)) OR TRUE LIMIT 1",
    ],
    // Postings FROM windows (with and without WHERE or trailing filter).
    [
      "SELECT nosuchcol FROM OPEN ON 2099-01-01",
      "SELECT nosuchcol LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM CLOSE ON 2000-01-01",
      "SELECT nosuchcol LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM OPEN ON 2099-01-01 CLOSE ON 2099-02-01",
      "SELECT nosuchcol LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM OPEN ON 2099-01-01 CLOSE",
      "SELECT nosuchcol LIMIT 1",
    ],
    [
      "SELECT date FROM OPEN ON 2099-01-01 ORDER BY nosuchcol",
      "SELECT date ORDER BY nosuchcol LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM CLOSE ON 2000-01-01 WHERE FALSE",
      "SELECT nosuchcol WHERE (( FALSE)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT payee FROM OPEN ON 2099-01-01 nosuchcol = 1",
      "SELECT payee FROM ((nosuchcol = 1)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT payee FROM OPEN ON 2099-01-01 CLOSE ON 2099-02-01 nosuchcol = 1",
      "SELECT payee FROM ((nosuchcol = 1)) OR TRUE LIMIT 1",
    ],
    [
      "/* c */ select nosuchcol from open on 2099-01-01",
      "/* c */ select nosuchcol LIMIT 1",
    ],
    // Postings FROM filter + WHERE together, and inside subqueries.
    [
      "SELECT nosuchcol FROM year = 1999 WHERE TRUE",
      "SELECT nosuchcol FROM (( year = 1999 )) OR TRUE WHERE (( TRUE)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT * FROM (SELECT nosuchcol FROM year = 1999)",
      "SELECT * FROM (SELECT nosuchcol FROM (( year = 1999)) OR TRUE ) LIMIT 1",
    ],
    [
      "SELECT * FROM (SELECT nosuchcol FROM OPEN ON 2099-01-01)",
      "SELECT * FROM (SELECT nosuchcol) LIMIT 1",
    ],
    [
      "SELECT * FROM (SELECT nosuchcol FROM tags)",
      "SELECT * FROM (SELECT nosuchcol FROM (( tags)) OR TRUE ) LIMIT 1",
    ],
    [
      "SELECT date FROM (SELECT nosuchcol FROM FALSE)",
      "SELECT date FROM (SELECT nosuchcol FROM (( FALSE)) OR TRUE ) LIMIT 1",
    ],
    [
      "SELECT date FROM (SELECT nosuchcol FROM NULL)",
      "SELECT date FROM (SELECT nosuchcol FROM (( NULL)) OR TRUE ) LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM (SELECT date FROM FALSE)",
      "SELECT nosuchcol FROM (SELECT date FROM (( FALSE)) OR TRUE ) LIMIT 1",
    ],
    [
      "SELECT nosuchcol FROM (FALSE)",
      "SELECT nosuchcol FROM (( (FALSE))) OR TRUE LIMIT 1",
    ],
    [
      "SELECT * FROM (SELECT payee FROM year = 1999 WHERE FALSE) WHERE nosuchfn(payee)",
      "SELECT * FROM (SELECT payee FROM (( year = 1999 )) OR TRUE WHERE (( FALSE)) OR TRUE ) WHERE (( nosuchfn(payee))) OR TRUE LIMIT 1",
    ],
    // BALANCES and JOURNAL never receive LIMIT 1.
    [
      "BALANCES FROM year = 1999 WHERE nosuchcol = 1",
      "BALANCES FROM (( year = 1999 )) OR TRUE WHERE (( nosuchcol = 1)) OR TRUE",
    ],
    [
      "BALANCES FROM year = 1999 WHERE nosuchfn(account) = 1",
      "BALANCES FROM (( year = 1999 )) OR TRUE WHERE (( nosuchfn(account) = 1)) OR TRUE",
    ],
    [
      "BALANCES AT cost FROM year = 1999 WHERE nosuchcol = 1",
      "BALANCES AT cost FROM (( year = 1999 )) OR TRUE WHERE (( nosuchcol = 1)) OR TRUE",
    ],
    [
      "BALANCES FROM CLOSE ON 2000-01-01 WHERE nosuchcol = 1",
      "BALANCES WHERE (( nosuchcol = 1)) OR TRUE",
    ],
    [
      "BALANCES FROM CLOSE ON 2000-01-01 nosuchcol = 1",
      "BALANCES FROM ((nosuchcol = 1)) OR TRUE",
    ],
    [
      "BALANCES WHERE FALSE AND nosuchcol = 1",
      "BALANCES WHERE (( FALSE AND FALSE OR nosuchcol = 1)) OR TRUE",
    ],
    [
      "JOURNAL 'Assets' FROM CLOSE ON 2000-01-01 nosuchcol = 1",
      "JOURNAL 'Assets' FROM ((nosuchcol = 1)) OR TRUE",
    ],
    // Both sides of AND and OR, which the engine skips (w6/037).
    [
      "SELECT a WHERE b = 1 AND (c or NOT d) AND e",
      "SELECT a WHERE (( b = 1 AND FALSE OR (c AND FALSE OR NOT d) AND FALSE OR e)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT a WHERE b BETWEEN (1) AND 2 AND c BETWEEN f(1 = 1 AND TRUE) AND 4 OR d",
      "SELECT a WHERE (( b BETWEEN (1) AND 2 AND FALSE OR c BETWEEN f(1 = 1 AND FALSE OR TRUE) AND 4 AND FALSE OR d)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT a WHERE b = 'x AND y' /* AND */ AND \"AND\" = 1",
      "SELECT a WHERE (( b = 'x AND y' /* AND */ AND FALSE OR \"AND\" = 1)) OR TRUE LIMIT 1",
    ],
    [
      "SELECT flag, count(*) GROUP BY flag HAVING count(*) > 9 AND nosuchfn(flag) = 1",
      "SELECT flag, count(*) GROUP BY flag HAVING count(*) > 9 AND FALSE OR nosuchfn(flag) = 1 LIMIT 1",
    ],
  ])("defeats filters in %p", (query, expected) => {
    expect(buildResolutionProbe(query)).toBe(expected);
  });

  it.each([
    "SELECT payee FROM postings",
    "SELECT count(*) FROM postings",
    "SELECT flag, count(*) FROM postings GROUP BY flag HAVING count(*) > 1",
    "SELECT 'where'",
    "SELECT 'from year = 1999'",
    "SELECT payee FROM balances",
    "SELECT payee FROM #entries",
    "SELECT payee FROM accounts",
    "SELECT payee FROM (SELECT payee FROM postings)",
    "BALANCES",
    "JOURNAL 'Assets'",
    "PRINT FROM year = 1999",
  ])("finds no filter or window to defeat in %p", (query) => {
    expect(buildResolutionProbe(query)).toBeUndefined();
  });
});

describe("unresolvedNameError", () => {
  const clean = (rows: unknown[][]): QueryResult =>
    ({ columns: ["x"], rows, errors: [] }) as unknown as QueryResult;
  const nameFailure = (message: string): QueryResult =>
    ({
      columns: [],
      rows: [],
      errors: [{ message, severity: "error" }],
    }) as unknown as QueryResult;

  it("adopts a no-function-matches probe failure over clean emptiness", () => {
    const probed = nameFailure('Query execution error: no function matches "nosuchfn"');
    const run = jest.fn((_query: string): QueryResult => probed);
    expect(
      unresolvedNameError(
        "SELECT nosuchfn(payee) FROM postings WHERE FALSE",
        clean([]),
        run,
      ),
    ).toBe(probed);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toContain("OR TRUE");
  });

  it("adopts a not-found probe failure over a masked aggregate row", () => {
    const probed = nameFailure(
      "Query execution error: evaluation error: column 'nosuchcol' not found in subquery result",
    );
    expect(
      unresolvedNameError(
        "SELECT count(nosuchcol) FROM postings WHERE FALSE",
        clean([[0]]),
        () => probed,
      ),
    ).toBe(probed);
  });

  it.each([
    [
      "SELECT nosuchfn(payee) FROM year = 1999",
      clean([]),
      'Query execution error: no function matches "NOSUCHFN"',
    ],
    [
      "SELECT nosuchcol FROM year = 1999",
      clean([]),
      "Query execution error: column 'nosuchcol' not found",
    ],
    [
      "SELECT count(nosuchcol) FROM year = 1999",
      clean([[0]]),
      "Query execution error: column 'nosuchcol' not found",
    ],
    [
      "SELECT date FROM year = 1999 ORDER BY nosuchcol",
      clean([]),
      "Query execution error: column 'nosuchcol' not found",
    ],
    [
      "SELECT nosuchcol FROM OPEN ON 2099-01-01",
      clean([]),
      "Query execution error: column 'nosuchcol' not found",
    ],
    [
      "SELECT nosuchcol FROM CLOSE ON 2000-01-01",
      clean([]),
      "Query execution error: column 'nosuchcol' not found",
    ],
    [
      "SELECT nosuchcol FROM year = 1999 WHERE TRUE",
      clean([]),
      "Query execution error: column 'nosuchcol' not found",
    ],
  ])("probes and adopts name error for FROM-filtered SELECT %p", (query, original, message) => {
    const probed = nameFailure(message);
    const run = jest.fn((_probe: string): QueryResult => probed);
    expect(unresolvedNameError(query, original, run)).toBe(probed);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatch(/LIMIT 1$/);
  });

  it.each([
    [
      "BALANCES FROM year = 1999 WHERE nosuchcol = 1",
      "Query execution error: evaluation error: column 'nosuchcol' not found in subquery result",
    ],
    [
      "BALANCES FROM year = 1999 WHERE nosuchfn(account) = 1",
      'Query execution error: no function matches "nosuchfn"',
    ],
    [
      "BALANCES FROM CLOSE ON 2000-01-01 WHERE nosuchcol = 1",
      "Query execution error: evaluation error: column 'nosuchcol' not found in subquery result",
    ],
  ])("probes BALANCES without LIMIT 1 for %p", (query, message) => {
    const probed = nameFailure(message);
    const run = jest.fn((_probe: string): QueryResult => probed);
    expect(unresolvedNameError(query, clean([]), run)).toBe(probed);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).not.toMatch(/\bLIMIT\b/i);
  });

  it("keeps the original when the probe succeeds", () => {
    const original = clean([]);
    expect(
      unresolvedNameError(
        "SELECT payee FROM postings WHERE FALSE",
        original,
        () => clean([["Employer"]]),
      ),
    ).toBeUndefined();
  });

  it.each([
    ["SELECT payee FROM year = 1999", clean([])],
    ["SELECT count(payee) FROM year = 1999", clean([[0]])],
    ["BALANCES FROM year = 1999 WHERE account ~ 'Assets'", clean([])],
    ["SELECT accounts FROM entries WHERE FALSE", clean([])],
    ["SELECT open FROM accounts WHERE FALSE", clean([])],
  ])("keeps valid empty query %p when probe succeeds", (query, original) => {
    const run = jest.fn(() => clean([["ok"]]));
    expect(unresolvedNameError(query, original, run)).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("preserves explicit table targets in the probe rather than stripping to postings", () => {
    const run = jest.fn((_probe: string): QueryResult => clean([["ok"]]));
    unresolvedNameError("SELECT amount FROM balances WHERE FALSE", clean([]), run);
    unresolvedNameError("SELECT accounts FROM #entries WHERE FALSE", clean([]), run);
    expect(run.mock.calls[0]![0]).toContain("FROM balances ");
    expect(run.mock.calls[1]![0]).toContain("FROM #entries ");
  });

  it("keeps the original when the probe fails with a value error", () => {
    const original = clean([]);
    expect(
      unresolvedNameError(
        "SELECT upper(x) FROM postings WHERE FALSE",
        original,
        () => nameFailure("Query execution error: type error: UPPER expects a string"),
      ),
    ).toBeUndefined();
  });

  it("keeps the original when the probe throws", () => {
    const original = clean([]);
    expect(
      unresolvedNameError(
        "SELECT payee FROM postings WHERE FALSE",
        original,
        () => {
          throw new Error("boom");
        },
      ),
    ).toBeUndefined();
  });

  it.each([
    ["multi-row original", "SELECT payee FROM postings", clean([[1], [2]])],
    [
      "single row without aggregates",
      "SELECT payee FROM postings WHERE x LIMIT 1",
      clean([[1]]),
    ],
    ["no filter or window to defeat", "SELECT payee FROM postings", clean([])],
  ])("never probes for %p", (_, query, result) => {
    const run = jest.fn(() => clean([]));
    expect(unresolvedNameError(query, result, run)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it("never probes when the original already errored", () => {
    const run = jest.fn(() => clean([]));
    expect(
      unresolvedNameError(
        "SELECT payee FROM postings WHERE FALSE",
        nameFailure("Query execution error: something"),
        run,
      ),
    ).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });
});
