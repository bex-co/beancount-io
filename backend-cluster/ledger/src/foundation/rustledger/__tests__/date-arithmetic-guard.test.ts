import { dateArithmeticError } from "../date-arithmetic-guard";

/**
 * w23-routine/165, extended w31-routine/520, w31-routine/538: stock shifts
 * dates by day counts; the engine adds numbers only. Every fire/skip rule below
 * was probed against stock beanquery 0.2.0 (see the module header); the live
 * script pins the engine side.
 */
describe("dateArithmeticError", () => {
  it.each([
    "SELECT date + 7 LIMIT 1",
    "SELECT date - 7 LIMIT 1",
    "SELECT 7 + date LIMIT 1",
    "SELECT date - date LIMIT 1",
    "SELECT date+7 LIMIT 1",
    "SELECT date-7 LIMIT 1",
    "SELECT 7+date LIMIT 1",
    "SELECT date-date LIMIT 1",
    "SELECT date + -7 LIMIT 1",
    "SELECT date + - 7 LIMIT 1",
    "SELECT date --7 LIMIT 1",
    "SELECT +date + 7 LIMIT 1",
    "SELECT (+date) + 7 LIMIT 1",
    "SELECT (date) + (7) LIMIT 1",
    "SELECT ((date)) + 7 LIMIT 1",
    "SELECT min(date) + 1 LIMIT 1",
    "SELECT min (date) + 1 LIMIT 1",
    "SELECT max(date) - min(date) LIMIT 1",
    "SELECT (date + 1) + 1 LIMIT 1",
    "SELECT date + year FROM postings LIMIT 1",
    "SELECT date + month FROM postings LIMIT 1",
    "SELECT date + day FROM postings LIMIT 1",
    "SELECT date + lineno FROM postings LIMIT 1",
    "SELECT 2026-01-08 + 7 LIMIT 1",
    "SELECT +2026-01-08 + 7 LIMIT 1",
    "SELECT date - 2026-01-01 LIMIT 1",
    "SELECT cost_date + 7 FROM postings LIMIT 1",
    "SELECT date_add(date, 1) + 1 LIMIT 1",
    "SELECT date + date_diff(date, date) LIMIT 1",
    "SELECT payee FROM postings WHERE date > date - 30 LIMIT 1",
    "select DATE + 7 LIMIT 1",
    // Block comments strip in-guard, so they join the pair for direct
    // engine callers that skip the service normalize.
    "SELECT date + /* inline */ 7 LIMIT 1",
    // w31-routine/520: BALANCES and JOURNAL statements scan the same way.
    "BALANCES FROM date + 7 > 2026-01-01",
    "BALANCES FROM date - 7 < 2026-01-01",
    "BALANCES FROM 7 + date > 2026-01-01",
    "BALANCES FROM date - date = 0",
    "BALANCES FROM date - 2026-01-01 > 0",
    "BALANCES FROM +date + 7 > 2026-01-01",
    "BALANCES FROM (date + 7) > 2026-01-01",
    "BALANCES FROM (date) + 7 > 2026-01-01",
    "BALANCES FROM NOT date + 7 > 2026-01-01",
    "BALANCES AT cost FROM date + 7 > 2026-01-01",
    "BALANCES WHERE date + 7 > 2026-01-01",
    "BALANCES FROM date + /* inline */ 7 > 2026-01-01",
    "/* leading */ BALANCES FROM date + 7 > 2026-01-01",
    "balances from date + 7 > 2026-01-01",
    "JOURNAL 'Assets:Bank:Checking' FROM date + 7 > 2026-01-01",
    "JOURNAL 'Assets:Bank:Checking' FROM date - 1 < 2026-01-10",
    "JOURNAL 'Assets:Bank:Checking' FROM date - 2026-01-01 > 0",
    "JOURNAL 'Assets:Bank:Checking' AT cost FROM date + 7 > 2026-01-01",
    "JOURNAL FROM date + 7 > 2026-01-01",
    "/* leading */ JOURNAL 'Assets:Bank:Checking' FROM date + 7 > 2026-01-01",
    "journal 'Assets:Bank:Checking' from date - 7 < 2026-01-01",
    // w31-routine/538: arbitrary paren depth and nested function calls.
    "SELECT ((((date)))) + 1 FROM postings LIMIT 1",
    "SELECT ((((date)))) - 1 FROM postings LIMIT 1",
    "SELECT 1 + ((((date)))) FROM postings LIMIT 1",
    "SELECT ((((date)))) - ((((date)))) FROM postings LIMIT 1",
    "SELECT date_add(min(date), 1) + 1 FROM postings LIMIT 1",
    "SELECT date_trunc('month', min(date)) + 1 FROM postings LIMIT 1",
    "SELECT date + length(upper(payee)) FROM postings LIMIT 1",
    "SELECT date + (length(upper(payee))) FROM postings LIMIT 1",
    "SELECT date - length(upper(payee)) FROM postings LIMIT 1",
    "SELECT length(upper(payee)) + date FROM postings LIMIT 1",
    "SELECT min((date)) + 1 FROM postings LIMIT 1",
    "SELECT min((((date)))) + 1 FROM postings LIMIT 1",
    "SELECT min(date_add(date, 1)) + 1 FROM postings LIMIT 1",
    "SELECT date + min(length(upper(payee))) FROM postings LIMIT 1",
    "SELECT ((+date)) + 1 FROM postings LIMIT 1",
    "SELECT date + -(1) FROM postings LIMIT 1",
    "SELECT date - -(1) FROM postings LIMIT 1",
    "SELECT date + (-1) FROM postings LIMIT 1",
    "SELECT date - (+date) FROM postings LIMIT 1",
    "SELECT ((date + 1)) + 1 FROM postings LIMIT 1",
    "SELECT date - (date - 1) FROM postings LIMIT 1",
    "SELECT date_add(date + 1, 1) FROM postings LIMIT 1",
    "SELECT +min(date) + 1 FROM postings LIMIT 1",
    "BALANCES FROM ((((date)))) + 1 > 2026-01-01",
    "BALANCES WHERE date_add(min(date), 1) + 1 > 2026-01-01",
    "JOURNAL 'Assets:Bank:Checking' FROM date + length(upper(payee)) > 2026-01-01",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not bypass the guard.
    "SELECT '/*', date + 1, '*/' FROM postings LIMIT 1",
    "SELECT '\\', date + 1, 'x' FROM postings LIMIT 1",
    "SELECT /* don't */ date + 1 FROM postings LIMIT 1",
  ])("refuses %p", (query) => {
    const refused = dateArithmeticError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      phase: "query",
      message: expect.stringContaining("Date arithmetic with + and -"),
      hint: expect.stringContaining("date_add(date, days)"),
    });
  });

  it("points at the date_add/date_diff workaround", () => {
    const refused = dateArithmeticError("SELECT date + 7 LIMIT 1");
    expect(refused?.errors[0]?.message).toContain(
      "date_add(date, days) and date_diff(first, second)",
    );
  });

  it.each([
    // Numbers still add; other operators co-refuse on both sides already.
    "SELECT 1 + 2 AS s LIMIT 1",
    "SELECT 1 - 2 AS s LIMIT 1",
    "SELECT -date LIMIT 1",
    // neg(date) refuses in stock too.
    "SELECT -date + 7 LIMIT 1",
    "SELECT (-date) + 7 LIMIT 1",
    "SELECT -2026-01-08 + 7 LIMIT 1",
    "SELECT neg(date) + 1 LIMIT 1",
    "SELECT date - neg(date) LIMIT 1",
    // Every other date pairing refuses in stock too.
    "SELECT 7 - date LIMIT 1",
    "SELECT 1 + 2 - date LIMIT 1",
    "SELECT date + date LIMIT 1",
    "SELECT date + TRUE LIMIT 1",
    "SELECT date + 1.5 LIMIT 1",
    "SELECT date + number FROM postings LIMIT 1",
    "SELECT date + id FROM postings LIMIT 1",
    "SELECT date * 2 LIMIT 1",
    "SELECT 2 * date + 7 LIMIT 1",
    "SELECT 2 * +date + 7 LIMIT 1",
    "SELECT date + 'x' LIMIT 1",
    "SELECT 'x' + date LIMIT 1",
    // The workarounds themselves pass.
    "SELECT date_add(date, 7) LIMIT 1",
    "SELECT date_diff(date, date) LIMIT 1",
    // `++` is left for the engine's syntax error, like w23-routine/154.
    "SELECT date ++ 7 LIMIT 1",
    // `sum` may widen; unproven names and calls abstain.
    "SELECT sum(year) + date FROM postings LIMIT 1",
    "SELECT open_date + 7 LIMIT 1",
    "SELECT nosuchfn(date) + 7 LIMIT 1",
    // Stock has no table aliases — dotted refs parse-error there.
    "SELECT p.date + 7 FROM postings p LIMIT 1",
    // A paren holding an operator stays put — no forged cross-paren pairs.
    "SELECT date - (7 - date) LIMIT 1",
    "SELECT (7 - date) + 1 LIMIT 1",
    // An AS alias may retype the name; the guard stays out.
    "SELECT payee AS date, date + 7 LIMIT 1",
    // The pair inside a string literal or comment is not syntax.
    "SELECT 'date+7' LIMIT 1",
    "SELECT date /* + 7 */ LIMIT 1",
    // `open` and `close` are BQL columns, not expression boundaries.
    "SELECT open + date + 7 FROM postings LIMIT 1",
    "SELECT close + date + 7 FROM postings LIMIT 1",
    // Valid BALANCES and JOURNAL queries (and stock-refused shapes) pass.
    "BALANCES",
    "BALANCES AT cost",
    "BALANCES FROM date_add(date, 7) > 2026-01-01",
    "BALANCES FROM date_diff(date, 2026-01-01) > 0",
    "BALANCES FROM year + 1 = 2027",
    "BALANCES FROM -date + 7 > 2026-01-01",
    "BALANCES FROM 7 - date > 2026-01-01",
    "BALANCES FROM date + date > 2026-01-01",
    "BALANCES FROM OPEN ON 2026-01-01 CLOSE ON 2026-12-31",
    "BALANCES FROM OPEN ON 2026-01-01 + 7",
    "BALANCES FROM payee = 'date + 7'",
    "BALANCES FROM date /* + 7 */ > 2026-01-01",
    "JOURNAL 'Assets:Bank.+' FROM year = 2026",
    "JOURNAL 'Assets:Bank:Checking' FROM date_add(date, 7) > 2026-01-01",
    "JOURNAL 'Assets:Bank:Checking' FROM year + 1 = 2027",
    "JOURNAL 'Assets:Bank:Checking' FROM -date + 7 > 2026-01-01",
    // Non-query statements stay out of scope.
    "CHECK date + 7",
    "CHECK BALANCES FROM date + 7 > 2026-01-01",
    "PRINT FROM date + 7 > 2026-01-01",
    // w31-routine/538: parenthesized numeric, negated-date, invalid, and shadowed shapes stay untouched.
    "SELECT (1) + (2) AS s LIMIT 1",
    "SELECT length(upper(payee)) + 1 FROM postings LIMIT 1",
    "SELECT 1 + length(upper(payee)) FROM postings LIMIT 1",
    "SELECT -date + 1 FROM postings LIMIT 1",
    "SELECT -(date) + 1 FROM postings LIMIT 1",
    "SELECT ((-date)) + 1 FROM postings LIMIT 1",
    "SELECT (-(date)) + 1 FROM postings LIMIT 1",
    "SELECT -(+date) + 1 FROM postings LIMIT 1",
    "SELECT -(-date) + 1 FROM postings LIMIT 1",
    "SELECT -min(date) + 1 FROM postings LIMIT 1",
    "SELECT min(-date) + 1 FROM postings LIMIT 1",
    "SELECT date - (-date) FROM postings LIMIT 1",
    "SELECT date - -(date) FROM postings LIMIT 1",
    "SELECT 7 - (date) FROM postings LIMIT 1",
    "SELECT 7 - ((((date)))) FROM postings LIMIT 1",
    "SELECT (7) - (date) FROM postings LIMIT 1",
    "SELECT length(upper(payee)) - date FROM postings LIMIT 1",
    "SELECT (date) + (date) FROM postings LIMIT 1",
    "SELECT 2 * (date) + 7 FROM postings LIMIT 1",
    "SELECT 2 * (+date) + 7 FROM postings LIMIT 1",
    "SELECT (2 * date) + 7 FROM postings LIMIT 1",
    "SELECT (date) - (7 - date) FROM postings LIMIT 1",
    "SELECT (p.date) + 1 FROM postings p LIMIT 1",
    "SELECT (neg(date)) + 1 FROM postings LIMIT 1",
    "SELECT min(neg(date)) + 1 FROM postings LIMIT 1",
    "SELECT (sum(year)) + date FROM postings LIMIT 1",
    "SELECT min(date, 1) + 1 FROM postings LIMIT 1",
    "SELECT (SELECT date FROM postings LIMIT 1) + 1 FROM postings LIMIT 1",
    "SELECT payee AS date, ((((date)))) + 1 FROM postings LIMIT 1",
    "SELECT 1 AS date_add, date_add(min(date), 1) + 1 FROM postings LIMIT 1",
    "SELECT __da_date__ + 1 FROM postings LIMIT 1",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', 'date + 1' FROM postings LIMIT 1",
    "SELECT '\\', 'date + 1' FROM postings LIMIT 1",
    "SELECT 'date + 1\\' FROM postings LIMIT 1",
    "SELECT /* don't */ 'date + 1' FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(dateArithmeticError(query)).toBeUndefined();
  });
});
