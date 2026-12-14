import { withStockMetaComparisons } from "../stock-meta-comparisons";

/**
 * w31-routine/372: a metadata value compared with a typed one runs with stock
 * beanquery 0.2.0's conversion written out. The live answers are pinned
 * against stock by the BQL oracle (`meta-compare-*`, fixture
 * `meta-compare.bean`); these cases pin the rewrite.
 */
const NUMBER = (read: string) =>
  `decimal(grep('^[+-]?([0-9]{1,28}([.][0-9]*)?|[.][0-9]+)$', str(${read})))`;
const DATE = (read: string) =>
  `grep('^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$', str(${read}))`;

const rewrite = withStockMetaComparisons;

describe("withStockMetaComparisons", () => {
  it.each(["=", "!=", "<", "<=", ">", ">=", "~", "!~"])(
    "reads the value as text against a string with %s",
    (operator) => {
      expect(
        rewrite(
          `SELECT narration WHERE entry_meta('check') ${operator} '1234'`,
        ),
      ).toBe(
        `SELECT narration WHERE str(entry_meta('check')) ${operator} '1234'`,
      );
    },
  );

  it("converts the side the metadata is on", () => {
    expect(rewrite("SELECT 1 WHERE '1234' = entry_meta('check')")).toBe(
      "SELECT 1 WHERE '1234' = str(entry_meta('check'))",
    );
    expect(rewrite(`SELECT 1 WHERE entry_meta('check')!="1234"`)).toBe(
      `SELECT 1 WHERE str(entry_meta('check'))!="1234"`,
    );
  });

  it.each([
    ["10", "> 10"],
    ["-1234", "= -1234"],
    ["12.5", "<= 12.5"],
    ["5 + 5", ">= 5 + 5"],
    ["year", "= year"],
    ["length(narration)", "< length(narration)"],
  ])("reads a numeral as a decimal against the number %s", (_, tail) => {
    expect(rewrite(`SELECT 1 WHERE entry_meta('num') ${tail}`)).toBe(
      `SELECT 1 WHERE ${NUMBER("entry_meta('num')")} ${tail}`,
    );
  });

  it("reads a YYYY-MM-DD text against a date, as text", () => {
    expect(rewrite("SELECT 1 WHERE entry_meta('memo') = 2026-04-01")).toBe(
      `SELECT 1 WHERE ${DATE("entry_meta('memo')")} = '2026-04-01'`,
    );
    expect(rewrite("SELECT 1 WHERE (2026-04-01) > entry_meta('memo')")).toBe(
      `SELECT 1 WHERE ('2026-04-01') > ${DATE("entry_meta('memo')")}`,
    );
    expect(rewrite("SELECT 1 WHERE entry_meta('due') < date")).toBe(
      `SELECT 1 WHERE ${DATE("entry_meta('due')")} < str(date)`,
    );
    expect(rewrite("SELECT 1 WHERE entry_meta('due') <= today()")).toBe(
      `SELECT 1 WHERE ${DATE("entry_meta('due')")} <= str(today())`,
    );
  });

  it.each([
    ["meta('receipt')"],
    ["any_meta('receipt')"],
    ["open_meta(account, 'number')"],
    ["commodity_meta(currency, 'precision')"],
    ["currency_meta(currency, 'precision')"],
    ["getitem(meta, 'check')"],
    ["getitem(open_meta(account), 'number')"],
    ["meta['check']"],
    ["entry.meta['check']"],
    ["ENTRY_META('check')"],
    ["(entry_meta('check'))"],
  ])("converts %s", (read) => {
    expect(rewrite(`SELECT 1 WHERE ${read} = '1'`)).toBe(
      `SELECT 1 WHERE str(${read}) = '1'`,
    );
  });

  it("converts in every clause, a FROM filter and a JOURNAL", () => {
    expect(
      rewrite(
        "SELECT entry_meta('a') = 'x' AS c, count(*) FROM meta('b') > 1 WHERE NOT entry_meta('c') ~ 'y' GROUP BY c HAVING first(narration) = 'n' ORDER BY entry_meta('d') < 2026-01-01",
      ),
    ).toBe(
      `SELECT str(entry_meta('a')) = 'x' AS c, count(*) FROM ${NUMBER("meta('b')")} > 1 WHERE NOT str(entry_meta('c')) ~ 'y' GROUP BY c HAVING first(narration) = 'n' ORDER BY ${DATE("entry_meta('d')")} < '2026-01-01'`,
    );
    expect(rewrite("JOURNAL 'Assets:Cash' FROM entry_meta('c') = '1'")).toBe(
      "JOURNAL 'Assets:Cash' FROM str(entry_meta('c')) = '1'",
    );
  });

  it("converts each comparison of several", () => {
    expect(
      rewrite(
        "SELECT 1 WHERE (entry_meta('a') = '1' OR entry_meta('b') = 2) AND date > 2026-01-01",
      ),
    ).toBe(
      `SELECT 1 WHERE (str(entry_meta('a')) = '1' OR ${NUMBER("entry_meta('b')")} = 2) AND date > 2026-01-01`,
    );
  });

  it("reads a subquery column that is a metadata value", () => {
    expect(
      rewrite(
        "SELECT narration FROM (SELECT narration, entry_meta('check') AS c) WHERE c = '1234'",
      ),
    ).toBe(
      "SELECT narration FROM (SELECT narration, entry_meta('check') AS c) WHERE str(c) = '1234'",
    );
    // A column the subquery reads from anything else is left alone.
    const other =
      "SELECT narration FROM (SELECT narration, payee AS c) WHERE c = '1234'";
    expect(rewrite(other)).toBe(other);
  });

  it("resolves duplicate AS aliases and bare columns last-wins in a subquery (w31-routine/610)", () => {
    expect(
      rewrite(
        "SELECT * FROM (SELECT account AS m, entry_meta('num') AS m WHERE payee = 'QA-Employer') WHERE m = '5'",
      ),
    ).toBe(
      "SELECT * FROM (SELECT account AS m, entry_meta('num') AS m WHERE payee = 'QA-Employer') WHERE str(m) = '5'",
    );
    expect(
      rewrite(
        "SELECT * FROM (SELECT account, entry_meta('num') AS account) WHERE account = '5'",
      ),
    ).toBe(
      "SELECT * FROM (SELECT account, entry_meta('num') AS account) WHERE str(account) = '5'",
    );
    const scalarLast =
      "SELECT * FROM (SELECT entry_meta('num') AS m, account AS m WHERE payee = 'QA-Employer') WHERE m = '5'";
    expect(rewrite(scalarLast)).toBe(scalarLast);
    const bareLast =
      "SELECT * FROM (SELECT entry_meta('num') AS account, account) WHERE account = '5'";
    expect(rewrite(bareLast)).toBe(bareLast);
  });

  it.each([
    // Stock refuses these too, or converts nothing in them.
    ["a boolean", "SELECT 1 WHERE entry_meta('paid') = TRUE"],
    ["NULL", "SELECT 1 WHERE entry_meta('paid') = NULL"],
    ["another metadata value", "SELECT 1 WHERE entry_meta('a') = meta('b')"],
    ["IN", "SELECT 1 WHERE entry_meta('a') IN ('1', '2')"],
    ["BETWEEN", "SELECT 1 WHERE entry_meta('a') BETWEEN '1' AND '2'"],
    ["ANY", "SELECT 1 WHERE entry_meta('a') = ANY(SELECT '1')"],
    ["IS NULL", "SELECT 1 WHERE entry_meta('a') IS NULL"],
    ["a number with ~", "SELECT 1 WHERE entry_meta('a') ~ 12"],
    ["a date with ~", "SELECT 1 WHERE entry_meta('a') ~ 2026-01-01"],
    // Not one metadata value on its own.
    ["arithmetic", "SELECT 1 WHERE entry_meta('n') + 1 > 10"],
    ["a sign", "SELECT 1 WHERE -entry_meta('n') < 0"],
    ["a call over it", "SELECT 1 WHERE upper(entry_meta('n')) = 'X'"],
    ["a dict", "SELECT 1 WHERE open_meta(account) = 'x'"],
    ["no key", "SELECT 1 WHERE entry_meta() = 'x'"],
    // The other side does not resolve.
    ["a shadowed column", "SELECT payee AS date WHERE entry_meta('a') < date"],
    ["a subquery", "SELECT 1 WHERE entry_meta('a') = (SELECT '1')"],
    ["string arithmetic", "SELECT 1 WHERE entry_meta('a') = '1' + '2'"],
    // Operators stock does not read.
    ["?~", "SELECT 1 WHERE entry_meta('a') ?~ 'x'"],
    ["==", "SELECT 1 WHERE entry_meta('a') == 'x'"],
    ["<>", "SELECT 1 WHERE entry_meta('a') <> 'x'"],
    // No metadata read at all.
    ["a string that names meta", "SELECT 1 WHERE narration = 'meta'"],
    ["an unterminated string", "SELECT 1 WHERE entry_meta('a') = 'x"],
  ])("leaves %s as written", (_, query) => {
    expect(rewrite(query)).toBe(query);
  });
});
