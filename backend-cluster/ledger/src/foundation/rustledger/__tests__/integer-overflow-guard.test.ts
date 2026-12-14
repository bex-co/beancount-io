import { integerOverflowError } from "../integer-overflow-guard";

const MAX = "79228162514264337593543950335";

/** w23-routine/133: past-MAX literals misreport and constant overflow goes NULL. */
describe("integerOverflowError", () => {
  it.each([
    "SELECT * FROM postings LIMIT 4294967296",
    "SELECT * FROM postings LIMIT 4294967297",
    "SELECT * FROM postings LIMIT 9223372036854775807",
    "SELECT * FROM postings LIMIT 9223372036854775808",
    "SELECT * FROM postings LIMIT 79228162514264337593543950336",
    "select * from postings limit 4294967296",
    "SELECT count(*) FROM (SELECT * FROM postings LIMIT 8589934592)",
  ])("refuses %p", (query) => {
    const refused = integerOverflowError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("32-bit page"),
    });
  });

  it.each([
    `(${MAX} - 1) * 2`,
    `${MAX} - (1 - 2)`,
    "(40000000000000000000000000000 + 40000000000000000000000000000) * 1",
    `${MAX} + 5 - 5`,
    `${MAX}\n+ 1`,
    `(${MAX} /* keep the original span */ - 1) * 2`,
    `(((${MAX} - 1) * (2 + (1 - 1))))`,
  ])("quotes the grouped arithmetic %s on overflow", (expression) => {
    const query = `SELECT 'a (quoted) expression', ${expression} AS total`;
    expect(integerOverflowError(query)?.errors[0]?.message).toContain(
      `integer arithmetic ${expression} overflows the maximum`,
    );
  });

  it.each([
    `2 * (${MAX} - ${MAX})`,
    `(${MAX} - ${MAX}) * 2`,
    `${MAX} - (5 - 5)`,
    `2 * (${MAX} / ${MAX})`,
    `2 * (${MAX} % ${MAX})`,
    `2 * (${MAX} - 7922816251426433759354395033.5)`,
    `2 * (${MAX} - number)`,
    `2 * (${MAX} - abs(${MAX}))`,
    `2 * abs (${MAX})`,
    `2 * (${MAX} - )`,
  ])("leaves grouped arithmetic %s to the engine", (expression) => {
    expect(integerOverflowError(`SELECT ${expression}`)).toBeUndefined();
  });

  it.each([
    "SELECT 79228162514264337593543950336",
    "SELECT -79228162514264337593543950336",
    "SELECT - 79228162514264337593543950336",
    "SELECT 00079228162514264337593543950336",
    "SELECT count(*) FROM postings WHERE number = 79228162514264337593543950336",
    "SELECT count(*) FROM postings WHERE number = -79228162514264337593543950336",
    "SELECT 79228162514264337593543950335.5",
    "SELECT 99999999999999999999999999999.5",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not hide out-of-range literals.
    "SELECT '/*', 79228162514264337593543950336, '*/' FROM postings LIMIT 1",
    "SELECT '\\', 79228162514264337593543950336, 'x' FROM postings LIMIT 1",
  ])("refuses %p", (query) => {
    const refused = integerOverflowError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("79228162514264337593543950335"),
    });
  });

  it.each([
    "SELECT 79228162514264337593543950335 + 1",
    "SELECT 79228162514264337593543950335 + 5 - 5",
    "SELECT 79228162514264337593543950335 + 1 - 1",
    "SELECT 2 * 79228162514264337593543950335",
    "SELECT 79228162514264337593543950335 * 2 - 79228162514264337593543950335",
    "SELECT (79228162514264337593543950335 + 1)",
    "SELECT 79228162514264337593543950335 - -1",
    "SELECT -79228162514264337593543950335 - 1",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not hide constant overflow.
    "SELECT '/*', 79228162514264337593543950335 + 5 - 5, '*/' FROM postings LIMIT 1",
    "SELECT '\\', 79228162514264337593543950335 + 5 - 5, 'x' FROM postings LIMIT 1",
    "SELECT /* don't */ 79228162514264337593543950335 + 5 - 5 FROM postings LIMIT 1",
  ])("refuses %p", (query) => {
    const refused = integerOverflowError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("overflows the maximum"),
    });
  });

  // w23-routine/160: in-range but unholdable — the engine silently rounds
  // (half-up past MAX's mantissa, to zero past the 28-place scale).
  it.each([
    "SELECT 79228162514264337593543950334.9",
    "SELECT 79228162514264337593543950334.90",
    "SELECT 79228162514264337593543950334.1",
    "SELECT 79228162514264337593543950334.5",
    "SELECT 7922816251426433759354395033.49",
    "SELECT 792281625142643375935439503.49",
    "SELECT -79228162514264337593543950334.9",
    "SELECT 0.00000000000000000000000000001",
    "SELECT 0.123456789012345678901234567890123456789",
    "SELECT 79228162514264337593543950334.90000",
    "SELECT count(*) FROM postings WHERE number = 79228162514264337593543950334.9",
  ])("refuses %p", (query) => {
    const refused = integerOverflowError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("decimal precision"),
    });
  });

  it.each([
    "SELECT 79228162514264337593543950335",
    "SELECT -79228162514264337593543950335",
    "SELECT 79228162514264337593543950335.0",
    "SELECT 79228162514264337593543950335.00",
    // The engine normalizes trailing zeros before the boundary bites.
    "SELECT 7922816251426433759354395033.50",
    "SELECT 1.00000000000000000000000000000",
    "SELECT 0.00000000000000000000000000010",
    // The rule is mantissa-vs-MAX: 29 digits below MAX stay exact.
    "SELECT 7922816251426433759354395033.5",
    "SELECT 192281625142643375935439503.49",
    "SELECT 1.0000000000000000000000000001",
    "SELECT 0.0000000000000000000000000001",
    "SELECT 9007199254740992",
    "SELECT 9223372036854775807",
    "SELECT 5 - 3",
    "SELECT -5",
    "SELECT 2 * 3 + 4",
    "SELECT 5 / 2",
    "SELECT 10 % 3",
    "SELECT 1.5 + 2.5",
    "SELECT 0.5 * 99999999999999999999999999",
    "SELECT * FROM postings LIMIT 5",
    "SELECT * FROM postings LIMIT 2147483647",
    "SELECT * FROM postings LIMIT 4294967295",
    "SELECT * FROM postings LIMIT 0",
    "SELECT * FROM postings LIMIT -5",
    "SELECT * FROM postings LIMIT 2.5",
    "SELECT payee FROM postings WHERE date = 2026-01-01",
    "SELECT '79228162514264337593543950336'",
    'SELECT "79228162514264337593543950336"',
    "SELECT 5 /* 79228162514264337593543950336 */",
    "SELECT col79228162514264337593543950336 FROM postings",
    "SELECT 79228162514264337593543950336col FROM postings",
    "SELECT 1e40",
    "SELECT decimal('9007199254740992')",
    "SELECT int('79228162514264337593543950336')",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', '9999999999999999999999999999999' FROM postings LIMIT 1",
    "SELECT '\\', '9999999999999999999999999999999' FROM postings LIMIT 1",
    "SELECT '9999999999999999999999999999999\\' FROM postings LIMIT 1",
    "SELECT /* don't */ '9999999999999999999999999999999' FROM postings LIMIT 1",
    // w31-routine/616: precedence, left-associativity, safe BETWEEN, and malformed syntax controls.
    "SELECT number + 1 * 2 FROM postings LIMIT 1",
    "SELECT number * 100 + 1 FROM postings LIMIT 1",
    `SELECT number * ${MAX} + 1 FROM postings LIMIT 1`,
    "SELECT number * 1000000000000000 + 1 FROM postings LIMIT 1",
    `SELECT number + ${MAX} + 1 FROM postings LIMIT 1`,
    `SELECT number - ${MAX} - 1 FROM postings LIMIT 1`,
    "SELECT number * 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
    "SELECT 2 / 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
    "SELECT 0.0001 * 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
    "SELECT number + 0 * 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
    `SELECT number + 2 * (${MAX} - ${MAX}) FROM postings LIMIT 1`,
    "SELECT date FROM postings WHERE year BETWEEN 2020 AND 2030",
    "SELECT date FROM postings WHERE date BETWEEN 2026-01-01 AND 2026-12-31",
    `SELECT .5 * ${MAX} * 2 FROM postings LIMIT 1`,
    "SELECT 1000000000000000 * 1000000000000000 + FROM postings LIMIT 1",
    "SELECT 1000000000000000 * 1000000000000000 total FROM postings LIMIT 1",
    `SELECT (${MAX} - ) + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1`,
    `SELECT abs(1)(${MAX} + 1) FROM postings LIMIT 1`,
  ])("leaves %p alone", (query) => {
    expect(integerOverflowError(query)).toBeUndefined();
  });

  // w31-routine/616: constant integer overflow inside compound expressions and BETWEEN bounds.
  it.each<[string, string]>([
    [
      "SELECT number + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT 1000000000000000 * 1000000000000000 + number FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT number - 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT number + -1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "-1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT 1000000000000000 * 1000000000000000 * number FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [`SELECT ${MAX} + 1 + number FROM postings LIMIT 1`, `${MAX} + 1`],
    [`SELECT ${MAX} + 1 - 1 + number FROM postings LIMIT 1`, `${MAX} + 1 - 1`],
    [
      `SELECT number + (${MAX} - 1) * 2 FROM postings LIMIT 1`,
      `(${MAX} - 1) * 2`,
    ],
    [
      "SELECT abs(number + 1000000000000000 * 1000000000000000) FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT abs(1) + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT count(*) + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT entry.year + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT entry.meta['k'] + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT sum(number) OVER (ORDER BY date) + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT (SELECT 1 FROM postings) + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT number / 2 + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT number + 1000000000000000 * 1000000000000000 / 2 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT (number + 1000000000000000 * 1000000000000000) + 1 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT 1.5 + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT number + 1000000000000000 * 1000000000000000 * 0 FROM postings LIMIT 1",
      "1000000000000000 * 1000000000000000 * 0",
    ],
    [
      `SELECT date FROM postings WHERE year BETWEEN ${MAX} + 1 AND 2030`,
      `${MAX} + 1`,
    ],
    [
      `SELECT date FROM postings WHERE year BETWEEN 2000 AND ${MAX} + 1`,
      `${MAX} + 1`,
    ],
    [
      `SELECT date FROM postings WHERE year BETWEEN (${MAX} - 1) * 2 AND 2030`,
      `(${MAX} - 1) * 2`,
    ],
    [
      "SELECT date FROM postings WHERE year BETWEEN number + 1000000000000000 * 1000000000000000 AND 2030",
      "1000000000000000 * 1000000000000000",
    ],
    [
      "SELECT date FROM postings WHERE number + 1000000000000000 * 1000000000000000 BETWEEN 0 AND 100",
      "1000000000000000 * 1000000000000000",
    ],
    [
      `SELECT date FROM postings WHERE NOT year BETWEEN ${MAX} + 1 AND 2030`,
      `${MAX} + 1`,
    ],
  ])("refuses compound or BETWEEN overflow %p", (query, quoted) => {
    const refused = integerOverflowError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining(
        `integer arithmetic ${quoted} overflows the maximum`,
      ),
    });
  });
});
