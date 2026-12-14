import { routeIntegerLiterals } from "../bql-int-literals";

describe("routeIntegerLiterals", () => {
  it.each([
    ["SELECT 9007199254740992", "SELECT decimal('9007199254740992')"],
    ["SELECT 9223372036854775807", "SELECT decimal('9223372036854775807')"],
    ["SELECT -9007199254740992", "SELECT -decimal('9007199254740992')"],
    ["SELECT - 9007199254740992", "SELECT - decimal('9007199254740992')"],
    ["SELECT 5 - 9007199254740992", "SELECT 5 - decimal('9007199254740992')"],
    [
      "SELECT count(*) FROM postings WHERE number = 9007199254740992",
      "SELECT count(*) FROM postings WHERE number = decimal('9007199254740992')",
    ],
    [
      "SELECT 9223372036854775807, 'x'",
      "SELECT decimal('9223372036854775807'), 'x'",
    ],
    [
      "SELECT int('9007199254740992')",
      "SELECT decimal('9007199254740992')",
    ],
    [
      "SELECT int('-9007199254740992')",
      "SELECT decimal('-9007199254740992')",
    ],
    [
      "SELECT int('+9007199254740992')",
      "SELECT decimal('9007199254740992')",
    ],
    [
      'SELECT int("9007199254740992")',
      "SELECT decimal('9007199254740992')",
    ],
    ["SELECT int(9007199254740992)", "SELECT decimal('9007199254740992')"],
    ["SELECT int(-9007199254740992)", "SELECT decimal('-9007199254740992')"],
    ["SELECT -int(9007199254740992)", "SELECT -decimal('9007199254740992')"],
    [
      "SELECT int( '9007199254740992' )",
      "SELECT decimal('9007199254740992')",
    ],
    [
      "SELECT INT('9007199254740992')",
      "SELECT decimal('9007199254740992')",
    ],
  ])("routes %p through decimal()", (query, expected) => {
    expect(routeIntegerLiterals(query)).toBe(expected);
  });

  it.each([
    ["SELECT * FROM postings LIMIT 4294967296", "SELECT * FROM postings LIMIT 2147483647"],
    ["SELECT * FROM postings LIMIT 4294967297", "SELECT * FROM postings LIMIT 2147483647"],
    ["SELECT * FROM postings LIMIT 9223372036854775807", "SELECT * FROM postings LIMIT 2147483647"],
    ["SELECT * FROM postings LIMIT 9007199254740992", "SELECT * FROM postings LIMIT 2147483647"],
    [
      "SELECT * FROM postings LIMIT 79228162514264337593543950336",
      "SELECT * FROM postings LIMIT 2147483647",
    ],
    ["select * from postings limit 4294967296", "select * from postings limit 2147483647"],
    [
      "SELECT count(*) FROM (SELECT * FROM postings LIMIT 4294967297)",
      "SELECT count(*) FROM (SELECT * FROM postings LIMIT 2147483647)",
    ],
  ])("caps %p", (query, expected) => {
    expect(routeIntegerLiterals(query)).toBe(expected);
  });

  it.each([
    "SELECT 9007199254740991",
    "SELECT 5",
    "SELECT 0",
    "SELECT 007",
    "SELECT 9223372036854775808",
    "SELECT 79228162514264337593543950335",
    "SELECT 79228162514264337593543950336",
    "SELECT 1.5",
    "SELECT '9007199254740992'",
    'SELECT "9007199254740992"',
    "SELECT q9007199254740992 FROM postings",
    "SELECT 9007199254740992x FROM postings",
    "SELECT a.9007199254740992 FROM postings",
    "SELECT 1e5",
    "SELECT 9007199254740992e0",
    "SELECT 1_000",
    "SELECT int('5')",
    "SELECT int('9223372036854775808')",
    "SELECT int(5)",
    "SELECT int(1.5)",
    "SELECT int('')",
    "SELECT int()",
    "SELECT int('5', 6)",
    "SELECT int(' 5')",
    "SELECT point('5')",
    "SELECT 1 AS int",
    "SELECT 1 AS int(2)",
    "SELECT a.int('9007199254740992') FROM postings",
    "SELECT * FROM postings LIMIT 5",
    "SELECT * FROM postings LIMIT 2147483647",
    "SELECT * FROM postings LIMIT 4294967295",
    "SELECT * FROM postings LIMIT 0",
    "SELECT * FROM postings LIMIT -5",
    "SELECT * FROM postings LIMIT 2.5",
    "SELECT * FROM postings LIMIT 5x",
    "SELECT * FROM postings LIMIT 4294967296x",
    "SELECT payee, count(*) FROM postings GROUP BY 9007199254740992",
    "SELECT payee, count(*) FROM postings GROUP BY payee, 9007199254740992",
    "SELECT payee, count(*) FROM postings GROUP BY 9007199254740992, 9007199254740992",
    "SELECT * FROM postings ORDER BY 9007199254740992",
    "SELECT * FROM postings ORDER BY 9007199254740992, 1",
    // A direction does not make an ordinal an expression: these stay bare
    // for the ordinal-range guard instead of hiding as constants.
    "SELECT * FROM postings ORDER BY 9007199254740992 DESC",
    "SELECT * FROM postings ORDER BY 9007199254740992 ASC",
    "SELECT * FROM postings ORDER BY payee, 9007199254740992 desc",
    // PIVOT BY ordinals — and GROUP BY ordinals followed by PIVOT BY — must
    // stay bare so ordinalRangeError refuses them instead of decimal() hiding them.
    "SELECT flag, month(date), COUNT(*) GROUP BY 1, 2 PIVOT BY 9007199254740992, 2",
    "SELECT flag, month(date), COUNT(*) GROUP BY 9007199254740992 PIVOT BY 1, 2",
  ])("leaves %p alone", (query) => {
    expect(routeIntegerLiterals(query)).toBe(query);
  });

  it("rewrites expression keys under GROUP BY", () => {
    expect(
      routeIntegerLiterals(
        "SELECT count(*) FROM postings GROUP BY number + 9007199254740992",
      ),
    ).toBe(
      "SELECT count(*) FROM postings GROUP BY number + decimal('9007199254740992')",
    );
  });

  // w31-routine/381: a key list runs to its end, so a later `GROUP BY` inside an
  // earlier list starts a list of its own, read for its first key alone.
  it.each([
    "SELECT x GROUP BY y GROUP BY 9007199254740993",
    "SELECT x GROUP BY y GROUP BY 9007199254740993 DESC, z",
    "SELECT x GROUP BY 1, y GROUP BY z, 9007199254740993",
    "SELECT x ORDER BY 9007199254740993, GROUP BY 9007199254740993",
    "SELECT x GROUP BY y) GROUP BY 9007199254740993",
    'SELECT "x" GROUP BY 9007199254740993',
  ])("leaves the ordinal of a later key list in %p alone", (query) => {
    expect(routeIntegerLiterals(query)).toBe(query);
  });

  it.each([
    [
      "SELECT x GROUP BY y GROUP BY 9007199254740993 + 1",
      "SELECT x GROUP BY y GROUP BY decimal('9007199254740993') + 1",
    ],
    // A `GROUP BY` inside a string literal starts no list.
    [
      "SELECT 'group by' , 9007199254740993",
      "SELECT 'group by' , decimal('9007199254740993')",
    ],
  ])("rewrites a key that is not an ordinal: %p", (query, expected) => {
    expect(routeIntegerLiterals(query)).toBe(expected);
  });

  it("returns an unterminated literal unchanged", () => {
    const query = "SELECT 9007199254740992 WHERE narration = 'oops";
    expect(routeIntegerLiterals(query)).toBe(query);
  });

  // w31-routine/528: GROUP BY / ORDER BY / PIVOT BY ordinal exemption must
  // track parenthesis depth and string literals, so inner `)` does not end the
  // key list and nested call arguments are not falsely exempted as ordinals.
  describe("paren- and quote-aware ordinal exemption (w31-routine/528)", () => {
    it.each([
      "SELECT account FROM postings ORDER BY lower(account), 9007199254740993",
      "SELECT account FROM postings ORDER BY lower(account), 9007199254740993 DESC",
      "SELECT account FROM postings ORDER BY lower(account), 9007199254740993 ASC",
      "SELECT account FROM postings ORDER BY (account), 9007199254740993",
      "SELECT account FROM postings ORDER BY ((account)), 9007199254740993 DESC",
      "SELECT account FROM postings ORDER BY lower(trim(account)), 9007199254740993",
      "SELECT account FROM postings ORDER BY(account), 9007199254740993",
      "SELECT lower(account), count(*) FROM postings GROUP BY lower(account), 9007199254740993",
      "SELECT flag, month(date), COUNT(*) FROM postings GROUP BY 1, 2 PIVOT BY lower(account), 9007199254740993",
      "SELECT account FROM postings ORDER BY coalesce(payee, 'a), limit'), 9007199254740993",
    ])("exempts dead-zone ordinal after parenthesized key in %p", (query) => {
      expect(routeIntegerLiterals(query)).toBe(query);
    });

    it.each([
      [
        "SELECT * FROM (SELECT account FROM postings ORDER BY lower(account), 9007199254740993) WHERE number = 9007199254740993",
        "SELECT * FROM (SELECT account FROM postings ORDER BY lower(account), 9007199254740993) WHERE number = decimal('9007199254740993')",
      ],
      [
        "SELECT row_number() OVER (ORDER BY lower(account), 9007199254740993), 9007199254740993 FROM postings",
        "SELECT row_number() OVER (ORDER BY lower(account), 9007199254740993), decimal('9007199254740993') FROM postings",
      ],
      [
        "SELECT lower(account), count(*) FROM postings GROUP BY lower(account), 9007199254740993 HAVING count(*) > 9007199254740993",
        "SELECT lower(account), count(*) FROM postings GROUP BY lower(account), 9007199254740993 HAVING count(*) > decimal('9007199254740993')",
      ],
      [
        "SELECT account FROM postings ORDER BY lower(account), 9007199254740993 LIMIT 9007199254740993",
        "SELECT account FROM postings ORDER BY lower(account), 9007199254740993 LIMIT 2147483647",
      ],
    ])(
      "keeps subquery/window/clause boundaries accurate for %p",
      (query, expected) => {
        expect(routeIntegerLiterals(query)).toBe(expected);
      },
    );

    it.each([
      [
        "SELECT account FROM postings ORDER BY maxwidth(account, 9007199254740993)",
        "SELECT account FROM postings ORDER BY maxwidth(account, decimal('9007199254740993'))",
      ],
      [
        "SELECT account FROM postings ORDER BY coalesce(number, 9007199254740993)",
        "SELECT account FROM postings ORDER BY coalesce(number, decimal('9007199254740993'))",
      ],
      [
        "SELECT account FROM postings ORDER BY fn(account, 9007199254740993), 9007199254740993",
        "SELECT account FROM postings ORDER BY fn(account, decimal('9007199254740993')), 9007199254740993",
      ],
      [
        "SELECT account FROM postings ORDER BY fn('x)', 9007199254740993)",
        "SELECT account FROM postings ORDER BY fn('x)', decimal('9007199254740993'))",
      ],
      [
        "SELECT account, count(*) FROM postings GROUP BY coalesce(number, 9007199254740993)",
        "SELECT account, count(*) FROM postings GROUP BY coalesce(number, decimal('9007199254740993'))",
      ],
    ])(
      "rewrites dead-zone call argument inside key list: %p",
      (query, expected) => {
        expect(routeIntegerLiterals(query)).toBe(expected);
      },
    );
  });

  // w31-routine/548: `limit` / `having` aliases, dotted attributes, and
  // expressions inside GROUP BY / ORDER BY / PIVOT BY must not close the key
  // list prematurely and let dead-zone ordinals rewrite to `decimal(...)`.
  describe("limit/having alias and attribute keys (w31-routine/548)", () => {
    it.each([
      "SELECT account AS limit, count(*) GROUP BY limit, 9007199254740993",
      "SELECT account AS having, count(*) GROUP BY having, 9007199254740993",
      "SELECT account, count(*) GROUP BY account, entry.limit, 9007199254740993",
      "SELECT account, count(*) GROUP BY account, entry.having, 9007199254740993",
      "SELECT account, count(*) GROUP BY account, entry . limit, 9007199254740993",
      "SELECT account, count(*) GROUP BY account, #having, 9007199254740993",
      "SELECT count(*) FROM (SELECT number AS limit) GROUP BY 1 + limit, 9007199254740993",
      "SELECT count(*) FROM (SELECT number AS limit) GROUP BY limit -1, 9007199254740993",
      "SELECT count(*) FROM (SELECT number > 0 AS having) GROUP BY NOT having, 9007199254740993",
      "SELECT count(*) FROM (SELECT number > 0 AS having) GROUP BY true AND having, 9007199254740993",
      "SELECT account AS limit ORDER BY limit, 9007199254740993 LIMIT 2",
      "SELECT account AS having ORDER BY having, 9007199254740993 LIMIT 2",
      "SELECT account AS limit ORDER BY limit DESC, 9007199254740993",
      "SELECT account AS having ORDER BY having ASC, 9007199254740993 DESC",
      "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY limit, 9007199254740993",
      "SELECT year, account AS having, sum(number) GROUP BY year, having PIVOT BY having, 9007199254740993",
    ])("exempts dead-zone ordinal past limit/having key in %p", (query) => {
      expect(routeIntegerLiterals(query)).toBe(query);
    });

    it.each([
      [
        "SELECT account AS limit, count(*) GROUP BY limit HAVING count(*) > 9007199254740993",
        "SELECT account AS limit, count(*) GROUP BY limit HAVING count(*) > decimal('9007199254740993')",
      ],
      [
        "SELECT account AS having, count(*) GROUP BY having HAVING having > 9007199254740993",
        "SELECT account AS having, count(*) GROUP BY having HAVING having > decimal('9007199254740993')",
      ],
      [
        "SELECT account, count(*) GROUP BY account HAVING (count(*) > 9007199254740993)",
        "SELECT account, count(*) GROUP BY account HAVING (count(*) > decimal('9007199254740993'))",
      ],
      [
        "SELECT account AS limit, count(*) GROUP BY limit, 9007199254740993 HAVING count(*) > 9007199254740993",
        "SELECT account AS limit, count(*) GROUP BY limit, 9007199254740993 HAVING count(*) > decimal('9007199254740993')",
      ],
      [
        "SELECT account AS limit, count(*) GROUP BY limit LIMIT 9007199254740993",
        "SELECT account AS limit, count(*) GROUP BY limit LIMIT 2147483647",
      ],
      [
        "SELECT account AS limit ORDER BY limit DESC LIMIT 9007199254740993",
        "SELECT account AS limit ORDER BY limit DESC LIMIT 2147483647",
      ],
      [
        "SELECT account AS limit ORDER BY limit, 9007199254740993 LIMIT 9007199254740993",
        "SELECT account AS limit ORDER BY limit, 9007199254740993 LIMIT 2147483647",
      ],
      [
        "SELECT account, count(*) GROUP BY entry.limit LIMIT 9007199254740993",
        "SELECT account, count(*) GROUP BY entry.limit LIMIT 2147483647",
      ],
      [
        "SELECT row_number() OVER (ORDER BY limit, 9007199254740993), 9007199254740993 FROM postings",
        "SELECT row_number() OVER (ORDER BY limit, 9007199254740993), decimal('9007199254740993') FROM postings",
      ],
    ])(
      "still rewrites HAVING literals and caps LIMIT after limit/having keys: %p",
      (query, expected) => {
        expect(routeIntegerLiterals(query)).toBe(expected);
      },
    );
  });
});
