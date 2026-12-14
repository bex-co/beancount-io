import { ordinalRangeError } from "../ordinal-range-guard";

describe("ordinalRangeError (w23-routine/187)", () => {
  it.each([
    ["SELECT flag ORDER BY 9223372036854775808 LIMIT 1", "ORDER BY"],
    ["SELECT flag ORDER BY 9223372036854775808 DESC", "ORDER BY"],
    ["SELECT COUNT(*) GROUP BY 99999999999999999999999", "GROUP BY"],
    ["SELECT flag, COUNT(*) GROUP BY flag, 18446744073709551616", "GROUP BY"],
    [
      "SELECT flag, month(date), COUNT(*) GROUP BY 1, 2 PIVOT BY 9223372036854775808, 2",
      "PIVOT BY",
    ],
    // At or past 2^32 the engine traps (`GROUP BY 4294967296` is
    // `unreachable`) or silently mis-answers (`GROUP BY 4294967297`
    // collapses to one group, `ORDER BY 4294967296` sorts nothing), where
    // stock beanquery reports out-of-range loudly — so the guard refuses.
    ["SELECT COUNT(*) GROUP BY 4294967296", "GROUP BY"],
    ["SELECT COUNT(*) GROUP BY 9007199254740992", "GROUP BY"],
    ["SELECT COUNT(*) GROUP BY 0004294967296", "GROUP BY"],
    ["SELECT flag ORDER BY 4294967296", "ORDER BY"],
    ["SELECT flag ORDER BY 9007199254740992 DESC", "ORDER BY"],
    ["SELECT flag ORDER BY 4294967296 LIMIT 5", "ORDER BY"],
    [
      "SELECT flag, month(date), COUNT(*) GROUP BY 1, 2 PIVOT BY 4294967296, 2",
      "PIVOT BY",
    ],
    [
      "SELECT flag, month(date), COUNT(*) GROUP BY 1, 2 PIVOT BY 0, 2",
      "PIVOT BY",
    ],
    [
      "select flag, month(date), count(*) group by 1, 2 pivot by 1, 00",
      "PIVOT BY",
    ],
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not bypass the guard.
    [
      "SELECT * FROM (SELECT '/*', account FROM postings ORDER BY 4294967296) WHERE account != '*/' LIMIT 2",
      "ORDER BY",
    ],
    [
      "SELECT * FROM (SELECT '\\', account FROM postings ORDER BY 4294967296) WHERE account != 'x' LIMIT 2",
      "ORDER BY",
    ],
    ["SELECT /* don't */ flag ORDER BY 4294967296", "ORDER BY"],
    // w31-routine/548: `limit` / `having` aliases, dotted attributes, and
    // expressions inside GROUP BY / ORDER BY / PIVOT BY do not prematurely
    // close the key list and bypass ordinal validation.
    [
      "SELECT account AS limit, count(*) GROUP BY limit, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT account AS having, count(*) GROUP BY having, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT account AS limit, count(*) GROUP BY limit, 99999999999999999999999",
      "GROUP BY",
    ],
    [
      "SELECT account AS having, count(*) GROUP BY having, 99999999999999999999999",
      "GROUP BY",
    ],
    [
      "SELECT account AS limit, count(*) GROUP BY limit, 4294967296",
      "GROUP BY",
    ],
    [
      "SELECT account AS having, count(*) GROUP BY having, 4294967296",
      "GROUP BY",
    ],
    [
      "SELECT account, count(*) GROUP BY account, entry.limit, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT account, count(*) GROUP BY account, entry.having, 99999999999999999999999",
      "GROUP BY",
    ],
    [
      "SELECT account, count(*) GROUP BY account, entry . limit, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT account, count(*) GROUP BY account, #limit, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT count(*) FROM (SELECT number AS limit) GROUP BY 1 + limit, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT count(*) FROM (SELECT number AS limit) GROUP BY limit -1, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT count(*) FROM (SELECT number > 0 AS having) GROUP BY NOT having, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT count(*) FROM (SELECT number > 0 AS having) GROUP BY true AND having, 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT account AS limit ORDER BY limit, 9223372036854775808 LIMIT 2",
      "ORDER BY",
    ],
    [
      "SELECT account AS having ORDER BY having, 9223372036854775808 LIMIT 2",
      "ORDER BY",
    ],
    [
      "SELECT account AS limit ORDER BY limit DESC, 9007199254740993 LIMIT 2",
      "ORDER BY",
    ],
    [
      "SELECT account AS having ORDER BY having ASC, 9007199254740993 LIMIT 2",
      "ORDER BY",
    ],
    [
      "SELECT account ORDER BY account, entry.limit, 9223372036854775808 LIMIT 2",
      "ORDER BY",
    ],
    [
      "SELECT account ORDER BY account, entry.having, 9223372036854775808 LIMIT 2",
      "ORDER BY",
    ],
    [
      "SELECT row_number() OVER (ORDER BY limit, 9007199254740993) FROM postings",
      "ORDER BY",
    ],
    [
      "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY limit, 0",
      "PIVOT BY",
    ],
    [
      "SELECT year, account AS having, sum(number) GROUP BY year, having PIVOT BY having, 0",
      "PIVOT BY",
    ],
    [
      "SELECT year, account, sum(number) GROUP BY year, account PIVOT BY entry.limit, 0",
      "PIVOT BY",
    ],
    [
      "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY limit, 9007199254740993",
      "PIVOT BY",
    ],
  ])("refuses %p", (query, clause) => {
    const refused = ordinalRangeError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining(`Invalid ${clause} column index`),
    });
  });

  it.each([
    // Below 2^32 and i64::MAX itself the engine reports out-of-range loudly,
    // so they stay the engine's error.
    "SELECT flag ORDER BY 9223372036854775807",
    "SELECT flag ORDER BY 4294967295",
    "SELECT COUNT(*) GROUP BY 2147483648",
    "SELECT flag ORDER BY 1",
    "SELECT flag, COUNT(*) GROUP BY 1 ORDER BY 2 DESC LIMIT 5",
    "SELECT flag, month(date), COUNT(*) GROUP BY 1, 2 PIVOT BY 1, 2",
    // GROUP/ORDER 0 already refuses loudly on the engine; not this guard's job.
    "SELECT flag GROUP BY 0",
    // Numerals outside a key list, inside calls, or in literals are not ordinals.
    "SELECT flag WHERE number > 9223372036854775808",
    "SELECT flag GROUP BY round(number, 99999999999999999999999)",
    "SELECT flag, month(date), COUNT(*) GROUP BY 1, 2 PIVOT BY foo(x, 0), 2",
    "SELECT narration WHERE narration = 'ORDER BY 9223372036854775808'",
    "SELECT flag /* GROUP BY 99999999999999999999999 */ GROUP BY 1",
    // A later clause's numeral is not part of the key list.
    "SELECT flag GROUP BY flag LIMIT 99999999999999999999999",
    "SELECT flag GROUP BY flag ORDER BY flag LIMIT 5",
    // w31-routine/540: comment delimiters or trailing backslashes inside strings do not flip quote parity.
    "SELECT \"/*\", '*/', 'ORDER BY 4294967296' FROM postings LIMIT 1",
    "SELECT '\\', 'ORDER BY 4294967296' FROM postings LIMIT 1",
    "SELECT 'ORDER BY 4294967296\\' FROM postings LIMIT 1",
    "SELECT /* don't */ 'ORDER BY 4294967296' FROM postings LIMIT 1",
    // w31-routine/548: genuine HAVING and LIMIT clauses after `limit`/`having`
    // keys still close the key list so their numerals are not read as ordinals.
    "SELECT account AS limit, count(*) GROUP BY limit LIMIT 9007199254740993",
    "SELECT account AS having, count(*) GROUP BY having LIMIT 99999999999999999999999",
    "SELECT account AS limit, count(*) GROUP BY limit HAVING count(*) > 9007199254740993",
    "SELECT account AS having, count(*) GROUP BY having HAVING having != '' LIMIT 5",
    "SELECT account, count(*) GROUP BY account HAVING (count(*) > 9007199254740993)",
    "SELECT account AS limit ORDER BY limit DESC LIMIT 9007199254740993",
    "SELECT account AS having ORDER BY having ASC LIMIT 9223372036854775808",
    "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY year, limit LIMIT 9007199254740993",
    "SELECT account, count(*) GROUP BY entry.limit LIMIT 9007199254740993",
    "SELECT account, count(*) GROUP BY entry.having HAVING count(*) > 0",
  ])("leaves %p alone", (query) => {
    expect(ordinalRangeError(query)).toBeUndefined();
  });
});
