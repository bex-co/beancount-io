import { stringConcatError } from "../string-concat-guard";

/**
 * w23-routine/154, extended w31-routine/520, w31-routine/538: stock
 * concatenates str+str; the engine only adds numbers.
 */
describe("stringConcatError", () => {
  it.each([
    "SELECT 'a' + 'b' AS s LIMIT 1",
    "SELECT 'a'+'b' AS s LIMIT 1",
    "SELECT payee + '!' AS s FROM postings LIMIT 1",
    "SELECT '!' + payee AS s FROM postings LIMIT 1",
    "SELECT narration + payee AS s FROM postings LIMIT 1",
    "SELECT upper(payee) + lower(narration) AS s FROM postings LIMIT 1",
    "SELECT weekday(date) + '!' AS s FROM postings LIMIT 1",
    "SELECT p.payee + '!' AS s FROM postings p LIMIT 1",
    // w31-routine/520: BALANCES and JOURNAL statements scan the same way.
    "BALANCES FROM payee + '!' = 'NETFLIX!'",
    "BALANCES FROM 'a' + 'b' = 'ab'",
    "BALANCES AT cost FROM payee + '!' = 'NETFLIX!'",
    "BALANCES WHERE account + '!' = 'Assets:Cash!'",
    "BALANCES WHERE upper(account) + '!' = 'ASSETS:CASH!'",
    "BALANCES FROM payee + /* inline */ '!' = 'NETFLIX!'",
    "/* leading */ BALANCES FROM payee + '!' = 'NETFLIX!'",
    "balances from payee + '!' = 'NETFLIX!'",
    "JOURNAL 'Assets:Bank:Checking' FROM payee + '!' = 'NETFLIX!'",
    "JOURNAL 'Assets:Bank:Checking' AT cost FROM narration + '!' = 'sub!'",
    "JOURNAL FROM payee + '!' = 'NETFLIX!'",
    "/* leading */ JOURNAL 'Assets:Bank:Checking' FROM payee + '!' = 'NETFLIX!'",
    "journal 'Assets:Bank:Checking' from payee + '!' = 'NETFLIX!'",
    // w31-routine/538: parenthesized operands and nested calls across SELECT, BALANCES, JOURNAL.
    "SELECT ('a') + ('b') FROM postings LIMIT 1",
    "SELECT (payee) + '!' FROM postings LIMIT 1",
    "SELECT payee + ('!') FROM postings LIMIT 1",
    "SELECT (((('a')))) + ((((payee)))) FROM postings LIMIT 1",
    "BALANCES WHERE ('a') + ('b') = 'ab'",
    "BALANCES FROM (payee) + ('!') = 'NETFLIX!'",
    "JOURNAL 'Assets:Bank:Checking' FROM upper(lower(payee)) + ('!') = 'NETFLIX!'",
    "SELECT upper(lower(payee)) + '!' FROM postings LIMIT 1",
    "SELECT upper((payee)) + '!' FROM postings LIMIT 1",
    "SELECT (upper(lower(payee))) + ('!') FROM postings LIMIT 1",
    "SELECT upper (lower (payee)) + '!' FROM postings LIMIT 1",
    "SELECT ('a' + 'b') + 'c' FROM postings LIMIT 1",
    "SELECT upper('a' + 'b') FROM postings LIMIT 1",
    "SELECT (p.payee) + '!' FROM postings p LIMIT 1",
    "SELECT currency(only('USD', balance)) + '!' FROM postings LIMIT 1",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not bypass the guard.
    "SELECT '/*', 'a' + 'b', '*/' FROM postings LIMIT 1",
    "SELECT '\\', 'a' + 'b', 'x' FROM postings LIMIT 1",
    "SELECT 'a\\' + 'b' FROM postings LIMIT 1",
    "SELECT /* don't */ 'a' + 'b' FROM postings LIMIT 1",
  ])("refuses %p", (query) => {
    const refused = stringConcatError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("String concatenation with +"),
    });
  });

  it.each([
    // Numbers still add; mixed and NULL keep 132's or the engine's refusal.
    "SELECT 1 + 2 AS s LIMIT 1",
    "SELECT number + 1 AS s FROM postings LIMIT 1",
    "SELECT 'a' + 1 AS s LIMIT 1",
    "SELECT 1 + payee AS s FROM postings LIMIT 1",
    "SELECT NULL + 'b' AS s LIMIT 1",
    "SELECT date + 1 AS s FROM postings LIMIT 1",
    // Unknown functions and aggregates abstain (unproven).
    "SELECT nosuchfn(payee) + '!' AS s FROM postings LIMIT 1",
    "SELECT first(payee) + '!' AS s FROM postings LIMIT 1",
    // Other operators co-refuse on both sides already.
    "SELECT 'a' - 'b' AS s LIMIT 1",
    "SELECT 'a' * 2 AS s LIMIT 1",
    // `++` is left for the engine's syntax error.
    "SELECT 'a' ++ 'b' AS s LIMIT 1",
    // An AS alias may retype the name; the guard stays out.
    "SELECT 1 AS payee FROM postings WHERE payee + '!' = 'x'",
    // The plus inside a string literal is not syntax.
    "SELECT narration WHERE narration = 'a+b' LIMIT 1",
    // Valid BALANCES and JOURNAL queries (including regex `+`) pass.
    "BALANCES",
    "BALANCES AT cost",
    "BALANCES FROM year + 1 = 2027",
    "BALANCES FROM date + 7 > 2026-01-01",
    "BALANCES FROM date_add(date, 7) > 2026-01-01",
    "BALANCES FROM payee = 'a+b'",
    "BALANCES WHERE account = 'Assets:Bank+Checking'",
    "BALANCES FROM NULL + '!' = 'x'",
    "BALANCES FROM 1 + payee = 'x'",
    "JOURNAL 'Assets:Bank.+' FROM year = 2026",
    'JOURNAL "Assets:Bank.+" FROM year = 2026',
    "JOURNAL 'Assets:Bank:Checking' FROM year + 1 = 2027",
    // Non-query statements stay out of scope.
    "CHECK 'a' + 'b'",
    "CHECK BALANCES FROM 'a' + 'b' = 'ab'",
    "PRINT FROM payee + '!' = 'NETFLIX!'",
    // w31-routine/538: parenthesized numeric/mixed/shadowed/unproven shapes stay untouched.
    "SELECT (1) + (2) AS s LIMIT 1",
    "SELECT length(upper(payee)) + 1 AS s FROM postings LIMIT 1",
    "SELECT (length(upper(payee))) + (1) AS s FROM postings LIMIT 1",
    "SELECT ('a') + 1 AS s LIMIT 1",
    "SELECT (1) + ('a') AS s LIMIT 1",
    "SELECT (payee) + 1 AS s FROM postings LIMIT 1",
    "SELECT (NULL) + ('b') AS s LIMIT 1",
    "SELECT (first(payee)) + '!' AS s FROM postings LIMIT 1",
    "SELECT (nosuchfn(payee)) + '!' AS s FROM postings LIMIT 1",
    "SELECT ('a') ++ ('b') AS s LIMIT 1",
    "SELECT ('a' - 'b') + 'c' AS s LIMIT 1",
    "SELECT (SELECT 'a' FROM postings LIMIT 1) + 'b' AS s LIMIT 1",
    "SELECT 1 AS payee FROM postings WHERE (payee) + '!' = 'x'",
    "SELECT 1 AS upper FROM postings WHERE upper(lower(payee)) + '!' = 'x'",
    "SELECT __sc_str__ + '!' AS s FROM postings LIMIT 1",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    'SELECT "/*", \'*/\', "a + b" FROM postings LIMIT 1',
    "SELECT '\\', \"payee + 'x'\" FROM postings LIMIT 1",
    "SELECT 'a + b\\' FROM postings LIMIT 1",
    "SELECT /* don't */ \"'a' + 'b'\" FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(stringConcatError(query)).toBeUndefined();
  });
});
