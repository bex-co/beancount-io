import { mixedComparisonError } from "../mixed-comparison-guard";

/** w23-routine/132: the engine answers mixed-type equality without coercing. */
describe("mixedComparisonError", () => {
  it.each([
    "SELECT payee FROM postings WHERE date = '2026-01-01'",
    "SELECT count(*) FROM postings WHERE date != '2026-01-01'",
    "SELECT '2026-01-01' = date AS e FROM postings LIMIT 1",
    "SELECT count(*) FROM postings WHERE number = '3000'",
    "SELECT count(*) FROM postings WHERE cost_number = '1.5'",
    "select count(*) from postings where date = '2026-01-01'",
    "SELECT 1 = '1' AS e FROM postings LIMIT 1",
    "SELECT year(date) = '2024' AS e FROM postings LIMIT 1",
    "SELECT flag = 1 AS e FROM postings LIMIT 1",
    "SELECT true = 1 AS e FROM postings LIMIT 1",
    "SELECT payee FROM postings WHERE date = 2024-1-1",
    "SELECT sum(number) = 'x' AS e FROM postings LIMIT 1",
    "SELECT NOT (date = '2026-01-01') AS e FROM postings LIMIT 1",
    "SELECT weight = 'x' AS e FROM postings LIMIT 1",
    "SELECT tags = 1 AS e FROM postings LIMIT 1",
    // w31-routine/530: parenthesized boolean predicate groups classify as bool
    // after their inner comparisons are checked.
    "SELECT account FROM postings WHERE (1 = 1) = 'true'",
    "SELECT account FROM postings WHERE (1 = 1) != 'true'",
    "SELECT account FROM postings WHERE 'true' = (1 = 1)",
    "SELECT account FROM postings WHERE (1 < 2) = 'true'",
    "SELECT account FROM postings WHERE (NOT true) = 'false'",
    "SELECT account FROM postings WHERE (date = '2026-08-28') = true",
    "SELECT account FROM postings WHERE ((1 = 1)) = 'true'",
    "SELECT account FROM postings WHERE (date IN (2026-08-28)) = 'true'",
    "SELECT account FROM postings WHERE (payee ~ 'NET') = 'true'",
    "SELECT account FROM postings WHERE (payee IS NULL) = 'false'",
    "SELECT account FROM postings WHERE ((((date)))) = '2026-08-28'",
    "SELECT account FROM postings WHERE str(date = '2026-08-28') = 'true'",
  ])("refuses %p", (query) => {
    const refused = mixedComparisonError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("Mixed-type comparison"),
    });
  });

  it.each([
    "SELECT count(*) FROM postings WHERE date IN ('2026-01-01')",
    "SELECT count(*) FROM postings WHERE number IN ('3000')",
    "SELECT count(*) FROM postings WHERE date NOT IN ('2026-01-01', '2026-01-02')",
    "SELECT count(*) FROM postings WHERE 2024-01-15 IN (payee)",
    // w31-routine/530: parenthesized IN / NOT IN operands and elements.
    "SELECT account FROM postings WHERE (date) IN ('2026-08-28')",
    "SELECT account FROM postings WHERE (date) NOT IN ('2026-08-28')",
    "SELECT account FROM postings WHERE ((date)) IN ('2026-08-28')",
    "SELECT account FROM postings WHERE ((((date)))) NOT IN (('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (NULL, ('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (lower('2026-08-28'))",
    "SELECT account FROM postings WHERE (year) IN ('2026')",
    "SELECT account FROM postings WHERE (year) NOT IN ('2026')",
    "SELECT account FROM postings WHERE -(year) IN ('2026')",
    "SELECT account FROM postings WHERE (year(date)) IN ('2026')",
    "SELECT account FROM postings WHERE (date IN ('2026-08-28')) = true",
  ])("refuses %p", (query) => {
    expect(mixedComparisonError(query)?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("IN compares"),
    });
  });

  it.each([
    "SELECT payee FROM postings WHERE date = 2026-01-01",
    "SELECT payee FROM postings WHERE date = date('2026-01-01')",
    "SELECT count(*) FROM postings WHERE number = 3000",
    "SELECT count(*) FROM postings WHERE number = 3000.00",
    "SELECT * FROM postings WHERE payee = 'x' LIMIT 1",
    "SELECT * FROM postings WHERE payee != '' LIMIT 1",
    "SELECT length(payee) = 3 AS e FROM postings LIMIT 1",
    "SELECT year(date) = 2024 AS e FROM postings LIMIT 1",
    "SELECT count(*) = 2 AS e FROM postings LIMIT 1",
    "SELECT 1 = 1 AS e FROM postings LIMIT 1",
    // NULL comparisons belong to the NULL-note family.
    "SELECT count(*) FROM postings WHERE date = NULL",
    "SELECT count(*) FROM postings WHERE payee != NULL",
    "SELECT count(*) FROM postings WHERE (1 = 1) = NULL",
    // Same-composite-type defers to the composite guard.
    "SELECT tags = tags AS e FROM postings LIMIT 1",
    "SELECT weight = weight AS e FROM postings LIMIT 1",
    // An AS alias may retype the name.
    "SELECT 'a' AS date FROM postings WHERE date = 'x'",
    "SELECT 'a' AS date FROM postings WHERE (date) IN ('2026-08-28')",
    // IN lists stock answers leniently (or correctly) stay untouched.
    "SELECT count(*) FROM postings WHERE payee IN ('a', 'b')",
    "SELECT count(*) FROM postings WHERE payee IN ('a', 1)",
    "SELECT count(*) FROM postings WHERE payee IN (1, 2)",
    "SELECT count(*) FROM postings WHERE (payee) IN (1, 2)",
    "SELECT count(*) FROM postings WHERE number IN (3000, 3000.00)",
    "SELECT count(*) FROM postings WHERE date IN (date('2024-01-15'))",
    "SELECT count(*) FROM postings WHERE date IN (NULL, date('2024-01-15'))",
    // w31-routine/530: valid parenthesized same-typed IN and bool comparisons.
    "SELECT account FROM postings WHERE (date) IN (2026-08-28)",
    "SELECT account FROM postings WHERE date IN ((2026-08-28))",
    "SELECT account FROM postings WHERE (date) IN (date('2026-08-28'))",
    "SELECT account FROM postings WHERE date IN (SELECT date FROM postings)",
    "SELECT account FROM postings WHERE date + 1 IN (2026-08-29)",
    "SELECT account FROM postings WHERE (date + 1) IN (2026-08-29)",
    "SELECT account FROM postings WHERE (1 = 1) IN ('true', 'false')",
    // Inequalities are already strict; LIKE is out of scope.
    "SELECT count(*) FROM postings WHERE date > '2026-01-01'",
    "SELECT count(*) FROM postings WHERE payee LIKE 'x%'",
    // Unknown shapes abstain (engine is loud or correct on each).
    "SELECT meta('x') = 1 AS e FROM postings LIMIT 1",
    "SELECT (payee = 'x') = (narration = 'y') AS e FROM postings LIMIT 1",
    // A parenthesized predicate is a bool operand, not a stripped group (w23-routine/193).
    "SELECT (1 < 2) = TRUE AS e FROM postings LIMIT 1",
    "SELECT (1 = 1) != FALSE AS e FROM postings LIMIT 1",
    "SELECT (payee = 'NETFLIX') = TRUE AS e FROM postings LIMIT 1",
    "SELECT (date IN (2026-08-28)) = TRUE AS e FROM postings LIMIT 1",
    "SELECT (number > 5 AND number < 9) = FALSE AS e FROM postings LIMIT 1",
    "SELECT TRUE = (1 < 2) AS e FROM postings LIMIT 1",
    "SELECT count(*) FROM postings WHERE (date > 2026-01-01) != TRUE",
    "SELECT nosuchcol = 'x' AS e FROM postings LIMIT 1",
    "SELECT __mc_date__ = 'x' AS e FROM postings LIMIT 1",
    "SELECT __mc_composite__ = 'x' AS e FROM postings LIMIT 1",
    "SELECT * FROM postings LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(mixedComparisonError(query)).toBeUndefined();
  });

  it("still refuses a real mixed comparison beside a parenthesized predicate", () => {
    expect(
      mixedComparisonError(
        "SELECT count(*) FROM postings WHERE (number > 5) AND date = 3000",
      )?.errors[0]?.message,
    ).toContain("date compared to number");
  });

  it("reports the exact bool-vs-str and inner mismatch reasons (w31-routine/530)", () => {
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE (1 = 1) = 'true'",
      )?.errors[0]?.message,
    ).toContain("bool compared to str with =");
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE (1 = 1) != 'true'",
      )?.errors[0]?.message,
    ).toContain("bool compared to str with !=");
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE 'true' = (1 = 1)",
      )?.errors[0]?.message,
    ).toContain("str compared to bool with =");
    expect(
      mixedComparisonError(
        "SELECT account FROM postings WHERE (date = '2026-08-28') = true",
      )?.errors[0]?.message,
    ).toContain("date compared to str with =");
  });
});
