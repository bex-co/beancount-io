import { parseDirectiveText } from "@/features/ledger/utils/directive-text";
import {
  checkBudgetAccountsExist,
  closedBudgetAccount,
  extractDirectiveBudgetAccounts,
  fileBudgetAccounts,
  extractSingleBudget,
  ledgerClosesUnder,
  ledgerOpensUnder,
  unmatchedBudgetCurrency,
  withBudgetIssues,
} from "@/features/ledger/utils/budget-account-check";
import { ValidationError } from "@/shared/errors";

describe("extractDirectiveBudgetAccounts", () => {
  it("extracts custom budget accounts with their directive index and same-call opens and closes", () => {
    const directives = parseDirectiveText(
      [
        "; heading comment",
        '2026-01-01 open Expenses:Travel USD, EUR "FIFO" ; trips',
        "2026-01-01 open Expenses:Home",
        '2026-08-30 custom "fava-option" "default-file" "main.bean"',
        "; budget comment",
        '2026-08-30 custom "budget" Expenses:Food "monthly" 500.00 USD ; note',
        '2026-09-01 custom "budget" Expenses:日本 "monthly" 10000 JPY',
        "2026-08-31 close Expenses:Home ; moved out",
      ].join("\n"),
    );
    expect(extractDirectiveBudgetAccounts(directives)).toEqual({
      budgets: [
        {
          index: 3,
          account: "Expenses:Food",
          date: "2026-08-30",
          currency: "USD",
        },
        {
          index: 4,
          account: "Expenses:日本",
          date: "2026-09-01",
          currency: "JPY",
        },
      ],
      closedInCall: [
        {
          account: "Expenses:Home",
          date: "2026-08-31",
          where: "directive 5 of this call",
        },
      ],
      openedInCall: [
        {
          account: "Expenses:Travel",
          date: "2026-01-01",
          currencies: ["USD", "EUR"],
          where: "directive 0 of this call",
        },
        {
          account: "Expenses:Home",
          date: "2026-01-01",
          currencies: [],
          where: "directive 1 of this call",
        },
      ],
    });
  });

  // w31-routine/450: Fava 1.31 keys a budget by its first value's text,
  // quoted or not, so a quoted one is the budget's account too.
  it("reads a quoted first value as the budget's account", () => {
    const directives = parseDirectiveText(
      [
        '2026-08-30 custom "budget" "Expenses:Fod" "monthly" 100 USD',
        '2026-08-30 custom "budget" "quoted-not-account" "monthly" 100 EUR',
      ].join("\n"),
    );
    expect(extractDirectiveBudgetAccounts(directives).budgets).toEqual([
      {
        index: 0,
        account: "Expenses:Fod",
        date: "2026-08-30",
        currency: "USD",
        quoted: true,
      },
      {
        index: 1,
        account: "quoted-not-account",
        date: "2026-08-30",
        currency: "EUR",
        quoted: true,
      },
    ]);
  });

  it("ignores non-budget custom directives and non-account tokens", () => {
    const directives = parseDirectiveText(
      [
        '2026-08-30 custom "budget-note" Expenses:NoSuch "x"',
        '2026-08-30 custom "budget-note" "Expenses:NoSuch" "x"',
        '2026-08-30 custom "budget" 100.00 USD',
        '2026-08-30 custom "budget" ; comment only',
      ].join("\n"),
    );
    expect(extractDirectiveBudgetAccounts(directives)).toEqual({
      budgets: [],
      openedInCall: [],
      closedInCall: [],
    });
  });
});

describe("extractSingleBudget", () => {
  it("extracts a custom budget account after leading blank lines and comments", () => {
    expect(
      extractSingleBudget(
        '\n; monthly budget\r\n2026-02-10 custom "budget" Expenses:Food:Dining "monthly" 100 USD ; note\r\n',
      ),
    ).toEqual({
      account: "Expenses:Food:Dining",
      date: "2026-02-10",
      currency: "USD",
    });
    expect(
      extractSingleBudget(
        '2026-02-10\tcustom\t"budget"\tExpenses:日本\t"monthly"\t10000 JPY',
      ),
    ).toEqual({
      account: "Expenses:日本",
      date: "2026-02-10",
      currency: "JPY",
    });
  });

  // w31-routine/276: Beancount reads a number expression wherever a budget's amount
  // holds a number, and a currency right after it with no space. Each
  // currency below is the one stock beancount 3.2.3 reads for the same text.
  it.each([
    ["40 + 10 USD", "USD"],
    ["(40 + 10) USD", "USD"],
    ["600 / 12 USD", "USD"],
    ["25 * 2 USD", "USD"],
    ["60 - 10 USD", "USD"],
    ["40 +10 USD", "USD"],
    ["-(50) USD", "USD"],
    ["40+10USD", "USD"],
    ["50.00EUR", "EUR"],
    ["1,000.50USD", "USD"],
    ["(40 + 10) EUR", "EUR"],
    ["50\tUSD ; note", "USD"],
    ["50 /ESZ26", "/ESZ26"],
    ["10/6USD", "/6USD"],
  ])("reads the currency of the amount %j as %s", (amount, currency) => {
    expect(
      extractSingleBudget(
        `2026-02-10 custom "budget" Expenses:Food "monthly" ${amount}`,
      ),
    ).toEqual({ account: "Expenses:Food", date: "2026-02-10", currency });
  });

  it.each([
    ["a number alone", "40 + 10"],
    ["a number before a comment", "40 + 10 ; USD"],
    ["a number before a string", '50 "USD"'],
    ["a number on a CRLF line", "50\r"],
    ["no number", "(USD)"],
    ["nothing", ""],
  ])("reads no currency from %s", (_case, amount) => {
    expect(
      extractSingleBudget(
        `2026-02-10 custom "budget" Expenses:Food "monthly" ${amount}`,
      ),
    ).toEqual({ account: "Expenses:Food", date: "2026-02-10" });
  });

  it("finds a budget under an org-mode heading Beancount skips", () => {
    expect(
      extractSingleBudget(
        '* Monthly caps\n2026-02-10 custom "budget" Expenses:NoSuch "monthly" 100 USD\n',
      )?.account,
    ).toBe("Expenses:NoSuch");
  });

  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )(
    "finds a budget under a %s line Beancount skips, %s (w31-routine/099)",
    (start, _case, quote) => {
      expect(
        extractSingleBudget(
          `${start} Monthly caps${quote}\n2026-02-10 custom "budget" Expenses:NoSuch "monthly" 100 USD\n`,
        )?.account,
      ).toBe("Expenses:NoSuch");
    },
  );

  // w31-routine/269: stock's lexer reads a tag line (`#TODO`) as tokens, not as a
  // line it skips, but its parser refuses the tag and reads the budget below.
  it.each(["#TODO Monthly caps", "#2026 caps"])(
    "finds a budget under the tag line %j",
    (line) => {
      expect(
        extractSingleBudget(
          `${line}\n2026-02-10 custom "budget" Expenses:NoSuch "monthly" 100 USD\n`,
        )?.account,
      ).toBe("Expenses:NoSuch");
    },
  );

  // w31-routine/100: the engine reads text past a leading byte-order mark, so a `#`
  // line 1 behind one is still skipped.
  it.each([
    ["without a quote", ""],
    ["with an unmatched quote", ' "q'],
  ])(
    "finds a budget under a first-line # line %s behind a byte-order mark (w31-routine/100)",
    (_case, quote) => {
      expect(
        extractSingleBudget(
          `\uFEFF# a${quote}\n2026-02-10 custom "budget" Expenses:Nope "monthly" 100 USD\n`,
        )?.account,
      ).toBe("Expenses:Nope");
    },
  );

  it("finds a first-line budget behind a byte-order mark (w31-routine/100)", () => {
    expect(
      extractSingleBudget(
        '\uFEFF2026-02-10 custom "budget" Expenses:Nope "monthly" 100 USD',
      )?.account,
    ).toBe("Expenses:Nope");
  });

  it("returns undefined for non-budget directives and non-account tokens", () => {
    expect(
      extractSingleBudget('2026-02-10 * "Cafe"\n  Expenses:Food 5 USD'),
    ).toBeUndefined();
    expect(
      extractSingleBudget(
        '2026-02-10 custom "fava-option" "default-file" "main.bean"',
      ),
    ).toBeUndefined();
    expect(extractSingleBudget("; comment only\n")).toBeUndefined();
  });

  // w31-routine/450: stock reads a quoted first value as a string, and Fava
  // 1.31 keys the budget by its text (`tuple[str, str, Amount]`), each escape
  // read as stock's lexer reads it. One no account is spelled so matches no
  // account, as an unopened one does.
  it.each([
    ['"Expenses:Fod"', "Expenses:Fod"],
    ['"Expenses:F\\"od"', 'Expenses:F"od'],
    ['"Expenses:F\\\\od"', "Expenses:F\\od"],
    ['"Expenses:F\\tod"', "Expenses:F\tod"],
    ['"Expenses:F\\od"', "Expenses:Fod"],
    ['"Food"', "Food"],
    ['""', ""],
  ])("reads the quoted account %s as %j", (written, account) => {
    expect(
      extractSingleBudget(
        `2026-02-10 custom "budget" ${written} "monthly" 100.00 EUR ; note`,
      ),
    ).toEqual({ account, date: "2026-02-10", currency: "EUR", quoted: true });
  });

  it("reads a quoted account written right after the type", () => {
    expect(
      extractSingleBudget(
        '2026/2/10 custom "budget""Expenses:Fod" "monthly" 50.00EUR',
      ),
    ).toEqual({
      account: "Expenses:Fod",
      date: "2026-02-10",
      currency: "EUR",
      quoted: true,
    });
  });

  // w31-routine/551: stock Beancount, rustledger and Fava require no spaces
  // adjacent to quoted strings and unescape string literals (`cunescape`).
  it.each([
    [
      '2026-02-10 custom"budget" Expenses:Food "monthly" 100.00 EUR',
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      String.raw`2026-02-10 custom "bud\get" Expenses:Food "monthly" 100.00 EUR`,
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      String.raw`2026-02-10 custom"bud\get" Expenses:Food "monthly" 100.00 EUR`,
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      '2026-02-10 custom "budget"Expenses:Food "monthly" 100.00 EUR',
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      '2026-02-10 custom "budget" Expenses:Food"monthly" 100.00 EUR',
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      '2026-02-10 custom "budget" "Expenses:Food""monthly" 100.00 EUR',
      {
        account: "Expenses:Food",
        date: "2026-02-10",
        currency: "EUR",
        quoted: true,
      },
    ],
    [
      '2026-02-10 custom "budget" Expenses:Food "monthly"100.00 EUR',
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      '2026-02-10 custom "budget" Expenses:Food "monthly"100.00EUR',
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      String.raw`2026-02-10 custom"bud\get"Expenses:Food"monthly"100.00EUR`,
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      '2026-02-10 custom"budget""Expenses:Food""monthly"100.00EUR',
      {
        account: "Expenses:Food",
        date: "2026-02-10",
        currency: "EUR",
        quoted: true,
      },
    ],
    [
      String.raw`2026-02-10 custom "budget" Expenses:Food "mo\"nthly" 100.00 EUR`,
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      String.raw`2026-02-10 custom "budget" Expenses:Food "mont\hly"100.00 EUR`,
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      '2026-02-10 custom "budget" Expenses:Food "monthly"(40+10)EUR',
      { account: "Expenses:Food", date: "2026-02-10", currency: "EUR" },
    ],
    [
      '2026-02-10 custom "budget" Expenses:Food "monthly"50/ESZ26',
      { account: "Expenses:Food", date: "2026-02-10", currency: "/ESZ26" },
    ],
    [
      '2026-02-10 custom "budget" Expenses:Food "monthly"50"USD"',
      { account: "Expenses:Food", date: "2026-02-10" },
    ],
    [
      '2026-02-10 custom "budget" Expenses:Food "monthly"USD',
      { account: "Expenses:Food", date: "2026-02-10" },
    ],
  ])("reads tight spacing and string escapes: %s", (line, expected) => {
    expect(extractSingleBudget(line)).toEqual(expected);
    expect(
      extractDirectiveBudgetAccounts(parseDirectiveText(line)).budgets,
    ).toEqual([{ index: 0, ...expected }]);
    expect(fileBudgetAccounts(`${line}\n`).budgets).toEqual([
      { line: 1, ...expected },
    ]);
  });

  it.each([
    String.raw`2026-02-10 custom "bud\nget" Expenses:Food "monthly" 100.00 EUR`,
    String.raw`2026-02-10 custom "bud\\get" Expenses:Food "monthly" 100.00 EUR`,
    String.raw`2026-02-10 custom "budge\t" Expenses:Food "monthly" 100.00 EUR`,
    String.raw`2026-02-10 custom "\budget" Expenses:Food "monthly" 100.00 EUR`,
    '2026-02-10 custom"budgets" Expenses:Food "monthly" 100.00 EUR',
  ])("ignores non-budget escaped/tight custom types: %s", (line) => {
    expect(extractSingleBudget(line)).toBeUndefined();
    expect(
      extractDirectiveBudgetAccounts(parseDirectiveText(line)).budgets,
    ).toEqual([]);
    expect(fileBudgetAccounts(`${line}\n`).budgets).toEqual([]);
  });

  // w31-routine/568: stock Beancount and rustledger lex date-glued custom/open/close
  // directives (`2026-01-01custom ...`, `2026-01-01open ...`, `2026-01-01close ...`)
  // cleanly with zero parse errors.
  it.each([
    [
      '2026-01-01custom "budget" Expenses:Food "monthly" 100.00 USD',
      { account: "Expenses:Food", date: "2026-01-01", currency: "USD" },
    ],
    [
      '2026-01-01custom"budget"Expenses:Food"monthly"100.00EUR',
      { account: "Expenses:Food", date: "2026-01-01", currency: "EUR" },
    ],
    [
      String.raw`2026-01-01custom"bud\get""Expenses:Food""monthly"100.00EUR`,
      {
        account: "Expenses:Food",
        date: "2026-01-01",
        currency: "EUR",
        quoted: true,
      },
    ],
  ])("reads date-glued custom budgets: %s", (line, expected) => {
    expect(extractSingleBudget(line)).toEqual(expected);
    expect(
      extractDirectiveBudgetAccounts(parseDirectiveText(line)).budgets,
    ).toEqual([{ index: 0, ...expected }]);
    expect(fileBudgetAccounts(`${line}\n`).budgets).toEqual([
      { line: 1, ...expected },
    ]);
  });

  it("ignores date-glued non-keyword tokens like customs, opens, and closed", () => {
    expect(
      extractSingleBudget(
        '2026-01-01customs "budget" Expenses:Food "monthly" 100.00 USD',
      ),
    ).toBeUndefined();
    expect(
      fileBudgetAccounts(
        [
          '2026-01-01customs "budget" Expenses:Food "monthly" 100.00 USD',
          "2026-01-01opens Expenses:Food USD",
          "2026-01-02closed Expenses:Food",
          "",
        ].join("\n"),
      ),
    ).toEqual({ budgets: [], opens: [], closes: [] });
  });

  // w31-routine/576: stock Beancount 3.2.3 and backend-cluster/ledger accept
  // extended zero-padded dates (`02026-12-12`, `2026-012-012`) with zero errors.
  it.each([
    [
      '02026-12-12 custom "budget" Expenses:Never "monthly" 100.00 USD',
      { account: "Expenses:Never", date: "2026-12-12", currency: "USD" },
    ],
    [
      '2026-012-012 custom "budget" Expenses:Never "monthly" 100.00 USD',
      { account: "Expenses:Never", date: "2026-12-12", currency: "USD" },
    ],
    [
      '02026/006/001 custom "budget" Expenses:Never "monthly" 50.00 EUR',
      { account: "Expenses:Never", date: "2026-06-01", currency: "EUR" },
    ],
    [
      '02026-12-12custom"budget"Expenses:Never"monthly"100.00USD',
      { account: "Expenses:Never", date: "2026-12-12", currency: "USD" },
    ],
    [
      '00001-001-001 custom "budget" Expenses:Ancient "monthly" 10 USD',
      { account: "Expenses:Ancient", date: "0001-01-01", currency: "USD" },
    ],
  ])("reads extended zero-padded budget date: %s", (line, expected) => {
    expect(extractSingleBudget(line)).toEqual(expected);
    expect(fileBudgetAccounts(`${line}\n`).budgets).toEqual([
      { line: 1, ...expected },
    ]);
  });

  it.each([
    '10000-01-01 custom "budget" Expenses:Never "monthly" 100.00 USD',
    '0000-01-01 custom "budget" Expenses:Never "monthly" 100.00 USD',
    '00000-01-01 custom "budget" Expenses:Never "monthly" 100.00 USD',
    '02026-02-030 custom "budget" Expenses:Never "monthly" 100.00 USD',
    '2026-08-255 custom "budget" Expenses:Never "monthly" 100.00 USD',
    '4294969322-01-01 custom "budget" Expenses:Never "monthly" 100.00 USD',
  ])("ignores invalid calendar or out-of-range budget date: %s", (line) => {
    expect(extractSingleBudget(line)).toBeUndefined();
    expect(fileBudgetAccounts(`${line}\n`).budgets).toEqual([]);
  });
});

// w31-routine/168: what a file write adds is read from the whole file it leaves.
describe("fileBudgetAccounts", () => {
  it("reads each budget's account, date and line, and the file's opens and closes, as the engine reads them", () => {
    const file = [
      '\uFEFFoption "title" "Home"',
      "* Budgets",
      "2026-01-01 open Expenses:Food:Groceries USD",
      '2026/9/1 custom "budget" Expenses:Food:Grocery "monthly" 500.00 USD',
      '2026-09-01 * "Cafe" "A note',
      '2026-09-01 custom "budget" Expenses:InAString "monthly" 1 USD',
      '  still the note"',
      "  Expenses:Food:Coffee 5 USD",
      '; 2026-09-01 custom "budget" Expenses:Commented "monthly" 1 USD',
      '# 2026-09-01 custom "budget" Expenses:Skipped "monthly" 1 USD',
      '2026-09-01 custom "budget-note" Expenses:Other "x"',
      '2026-09-01 custom "budget" "quoted" "monthly" 1 USD',
      '2026-09-02\tcustom\t"budget"\tExpenses:日本\t"monthly"\t10000 JPY\r',
      "2026/6/30 close Expenses:Food:Groceries ; moved",
      "; 2026-06-30 close Expenses:Commented",
      "",
    ].join("\n");
    expect(fileBudgetAccounts(file)).toEqual({
      budgets: [
        {
          line: 4,
          account: "Expenses:Food:Grocery",
          date: "2026-09-01",
          currency: "USD",
        },
        {
          line: 12,
          account: "quoted",
          date: "2026-09-01",
          currency: "USD",
          quoted: true,
        },
        {
          line: 13,
          account: "Expenses:日本",
          date: "2026-09-02",
          currency: "JPY",
        },
      ],
      opens: [
        {
          line: 3,
          account: "Expenses:Food:Groceries",
          date: "2026-01-01",
          currencies: ["USD"],
        },
      ],
      closes: [
        { line: 14, account: "Expenses:Food:Groceries", date: "2026-06-30" },
      ],
    });
  });

  // w31-routine/568: date-glued, indented, and syntax-recovered budgets, opens,
  // and closes are all parsed by stock Beancount and rustledger.
  it("reads date-glued, indented, and syntax-recovered budgets, opens, and closes (w31-routine/568)", () => {
    const file = [
      "\uFEFF2026-01-01open Expenses:Food USD",
      "2026-03-31close Expenses:Old",
      '2026-01-01custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "",
      "  2026-01-02 open Expenses:Indented EUR",
      '  2026-01-03 custom "budget" Expenses:IndentedUnopened "monthly" 50 EUR',
      '  2026-01-04custom "budget" Expenses:IndentedGlued "monthly" 25 USD',
      "  2026-04-30 close Expenses:Indented",
      'junk 2026-01-05 custom "budget" Expenses:RecoveredJunk "monthly" 10 USD',
      '#TODO 2026-01-06 custom "budget" Expenses:RecoveredTag "monthly" 10 USD',
      "// 2026-01-07 open Expenses:RecoveredOpen GBP",
      'option "title" "x" 2026-01-08 custom "budget" Expenses:RecoveredOption "monthly" 10 USD',
      // Non-recovered date values must NOT be mistaken for budgets:
      '2026-01-09 custom "other" 2026-01-10 custom "budget" Expenses:NotRecoveredCustom "monthly" 1 USD',
      "2026-01-11 open Expenses:MetaHolder USD",
      '  due: 2026-01-12 custom "budget" Expenses:NotRecoveredMeta "monthly" 1 USD',
      "",
    ].join("\n");
    expect(fileBudgetAccounts(file)).toEqual({
      budgets: [
        {
          line: 3,
          account: "Expenses:NeverOpened",
          date: "2026-01-01",
          currency: "USD",
        },
        {
          line: 6,
          account: "Expenses:IndentedUnopened",
          date: "2026-01-03",
          currency: "EUR",
        },
        {
          line: 7,
          account: "Expenses:IndentedGlued",
          date: "2026-01-04",
          currency: "USD",
        },
        {
          line: 9,
          account: "Expenses:RecoveredJunk",
          date: "2026-01-05",
          currency: "USD",
        },
        {
          line: 10,
          account: "Expenses:RecoveredTag",
          date: "2026-01-06",
          currency: "USD",
        },
        {
          line: 12,
          account: "Expenses:RecoveredOption",
          date: "2026-01-08",
          currency: "USD",
        },
      ],
      opens: [
        {
          line: 1,
          account: "Expenses:Food",
          date: "2026-01-01",
          currencies: ["USD"],
        },
        {
          line: 5,
          account: "Expenses:Indented",
          date: "2026-01-02",
          currencies: ["EUR"],
        },
        {
          line: 11,
          account: "Expenses:RecoveredOpen",
          date: "2026-01-07",
          currencies: ["GBP"],
        },
        {
          line: 14,
          account: "Expenses:MetaHolder",
          date: "2026-01-11",
          currencies: ["USD"],
        },
      ],
      closes: [
        { line: 2, account: "Expenses:Old", date: "2026-03-31" },
        { line: 8, account: "Expenses:Indented", date: "2026-04-30" },
      ],
    });
  });

  it("drops an enclosing open when an indented budget recovers inside its body (w31-routine/568)", () => {
    const file = [
      "2026-01-01 open Expenses:Dropped USD",
      '  2026-01-02 custom "budget" Expenses:Dropped "monthly" 50 USD',
      "",
    ].join("\n");
    expect(fileBudgetAccounts(file)).toEqual({
      budgets: [
        {
          line: 2,
          account: "Expenses:Dropped",
          date: "2026-01-02",
          currency: "USD",
        },
      ],
      opens: [],
      closes: [],
    });
  });

  // w31-routine/576: extended zero-padded dates on open, close, and budget
  // normalize to canonical YYYY-MM-DD, while invalid/out-of-range dates are ignored.
  it("reads extended zero-padded opens, closes, and budgets and ignores invalid dates (w31-routine/576)", () => {
    const file = [
      "02026-01-01 open Expenses:QAExt USD",
      "2026-001-002 open Expenses:QAPadded EUR",
      "02026-06-01 close Expenses:QAExt",
      "2026-006-015 close Expenses:QAPadded",
      '02026-12-12 custom "budget" Expenses:Never "monthly" 100.00 USD',
      '2026-012-012 custom "budget" Expenses:Never2 "monthly" 50.00 EUR',
      "",
      '  02026-07-01 custom "budget" Expenses:Indented "monthly" 25 USD',
      'junk 2026-007-002 custom "budget" Expenses:Recovered "monthly" 10 USD',
      // Extended-date custom directive must not recover a trailing date value as a budget:
      '02026-01-09 custom "other" 2026-01-10 custom "budget" Expenses:NotRecovered "monthly" 1 USD',
      // Invalid dates must NOT register as opens, closes, or budgets:
      "10000-01-01 open Expenses:InvalidYear USD",
      "0000-01-01 open Expenses:ZeroYear USD",
      "10000-06-01 close Expenses:QAExt",
      "0000-06-01 close Expenses:QAExt",
      '10000-12-12 custom "budget" Expenses:Never "monthly" 100.00 USD',
      '0000-12-12 custom "budget" Expenses:Never "monthly" 100.00 USD',
      "",
    ].join("\n");
    expect(fileBudgetAccounts(file)).toEqual({
      budgets: [
        {
          line: 5,
          account: "Expenses:Never",
          date: "2026-12-12",
          currency: "USD",
        },
        {
          line: 6,
          account: "Expenses:Never2",
          date: "2026-12-12",
          currency: "EUR",
        },
        {
          line: 8,
          account: "Expenses:Indented",
          date: "2026-07-01",
          currency: "USD",
        },
        {
          line: 9,
          account: "Expenses:Recovered",
          date: "2026-07-02",
          currency: "USD",
        },
      ],
      opens: [
        {
          line: 1,
          account: "Expenses:QAExt",
          date: "2026-01-01",
          currencies: ["USD"],
        },
        {
          line: 2,
          account: "Expenses:QAPadded",
          date: "2026-01-02",
          currencies: ["EUR"],
        },
      ],
      closes: [
        { line: 3, account: "Expenses:QAExt", date: "2026-06-01" },
        { line: 4, account: "Expenses:QAPadded", date: "2026-06-15" },
      ],
    });
  });
});

/** A ledger `open` as the journal answers it with `include_source`. */
const journalOpen = (
  account: string,
  currencies: string[] | null,
  path = "main.bean",
  lineno = 1,
  date = "2026-01-01",
) => ({
  directive_type: "Open",
  account,
  date,
  currencies,
  source: { path, lineno },
});

describe("checkBudgetAccountsExist", () => {
  const clientWithAccounts = (
    accounts: string[],
    opens: ReturnType<typeof journalOpen>[] = accounts.map((account) =>
      journalOpen(account, null),
    ),
  ) => {
    const getLedgerAccounts = jest.fn(async () => ({
      data: {
        success: true,
        data: Object.fromEntries(accounts.map((a) => [a, {}])),
      },
    }));
    // The journal's account filter is a search: it answers a superset.
    const getJournal = jest.fn(async () => ({
      data: { success: true, data: { items: opens, total: opens.length } },
    }));
    return {
      getLedgerAccounts,
      getJournal,
      favaApiClient: {
        reports: { getLedgerAccounts },
        journal: { getJournal },
      } as never,
    };
  };

  it("skips reading accounts when there are no budgets", async () => {
    const { favaApiClient, getLedgerAccounts } = clientWithAccounts([]);
    const issues = await checkBudgetAccountsExist({
      favaApiClient,
      ledgerOwner: "alice",
      ledgerName: "main",
      budgets: [],
      openedInCall: [],
      field: "text",
      itemLabel: "directive",
    });
    expect(issues).toEqual([]);
    expect(getLedgerAccounts).not.toHaveBeenCalled();
  });

  it("reports unopened budget accounts with nearest opened siblings", async () => {
    const { favaApiClient } = clientWithAccounts([
      "Assets:Cash",
      "Expenses:Food:Coffee",
      "Expenses:Food:Groceries",
      "Expenses:Food:Dining",
      "Expenses:Food:Bakery",
    ]);
    const issues = await checkBudgetAccountsExist({
      favaApiClient,
      ledgerOwner: "alice",
      ledgerName: "main",
      budgets: [
        { index: 0, account: "Expenses:Food" },
        { index: 1, account: "Expenses:Food:Grocery" },
        { index: 2, account: "Expenses:Travel" },
      ],
      openedInCall: [
        {
          account: "Expenses:Travel:Flights",
          date: "2026-01-01",
          currencies: [],
        },
      ],
      field: "text",
      itemLabel: "directive",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toBeInstanceOf(ValidationError);
    expect(issues[0]).toMatchObject({
      category: "VALIDATION_FAILED",
      message: expect.stringContaining(
        "directive 1: budget account Expenses:Food:Grocery is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Bakery, Expenses:Food:Coffee, Expenses:Food:Dining",
      ),
      metadata: expect.objectContaining({
        directive: 1,
        account: "Expenses:Food:Grocery",
        hint: expect.stringContaining("allowInvalid: true"),
      }),
    });
  });

  it("uses single-entry open guidance for field=newContent", async () => {
    const { favaApiClient } = clientWithAccounts(["Expenses:Food:Coffee"]);
    const issues = await checkBudgetAccountsExist({
      favaApiClient,
      ledgerOwner: "alice",
      ledgerName: "main",
      budgets: [{ index: 0, account: "Expenses:DoesNotExist" }],
      openedInCall: [],
      field: "newContent",
      itemLabel: "entry",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      category: "VALIDATION_FAILED",
      metadata: expect.objectContaining({
        field: "newContent",
        entry: 0,
        account: "Expenses:DoesNotExist",
        hint: expect.stringContaining("open the account first"),
      }),
    });
    expect(String(issues[0].metadata?.hint)).not.toContain("same call");
  });
});

// w1/444: the CLI's w1/443 rule. Every open at or under a budget's account
// names currencies and none is the budget's, so it can only ever read 0.
describe("a budget's currency", () => {
  const FOOD = journalOpen("Expenses:Food", ["USD"], "main.bean", 3);
  const check = (
    budget: { account: string; currency?: string },
    opens: ReturnType<typeof journalOpen>[],
    openedInCall: Parameters<
      typeof checkBudgetAccountsExist
    >[0]["openedInCall"] = [],
  ) => {
    const getJournal = jest.fn(async () => ({
      data: { success: true, data: { items: opens, total: opens.length } },
    }));
    const accounts = opens.map(({ account }) => account);
    return {
      getJournal,
      issues: checkBudgetAccountsExist({
        favaApiClient: {
          reports: {
            getLedgerAccounts: async () => ({
              data: {
                success: true,
                data: Object.fromEntries(accounts.map((a) => [a, {}])),
              },
            }),
          },
          journal: { getJournal },
        } as never,
        ledgerOwner: "alice",
        ledgerName: "main",
        budgets: [{ index: 0, ...budget }],
        openedInCall,
        field: "entries",
        itemLabel: "entry",
      }),
    };
  };

  it("refuses one its account's open forbids, naming the open, its line and currencies", async () => {
    const { issues, getJournal } = check(
      { account: "Expenses:Food", currency: "USDD" },
      [FOOD, journalOpen("Expenses:Travel", ["EUR"])],
    );
    const [issue, ...rest] = await issues;
    expect(rest).toEqual([]);
    expect(issue).toBeInstanceOf(ValidationError);
    expect(issue).toMatchObject({
      category: "VALIDATION_FAILED",
      metadata: expect.objectContaining({
        field: "entries",
        entry: 0,
        account: "Expenses:Food",
        currency: "USDD",
        reason:
          "entry 0: Expenses:Food is opened at main.bean:3 for USD only, so a USDD budget on Expenses:Food would match no spending: budget reports never convert currencies.",
        hint: "Budget in USD, or widen that open; or pass `allowInvalid: true` to record the budget anyway.",
      }),
    });
    expect(getJournal).toHaveBeenCalledWith("alice", "main", {
      account: "Expenses:Food",
      directive_types: ["Open"],
      include_source: true,
      limit: 200,
      offset: 0,
    });
  });

  it("names every limiting open under a parent and the currencies they allow", async () => {
    const opens = [
      journalOpen("Expenses:Food:Groceries", ["USD"], "main.bean", 4),
      journalOpen("Expenses:Food:Abroad", ["EUR", "USD"], "travel.bean", 2),
    ];
    const [issue] = await check(
      { account: "Expenses:Food", currency: "GBP" },
      opens,
    ).issues;
    expect(issue?.metadata).toMatchObject({
      reason:
        "entry 0: Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:Abroad at travel.bean:2 for EUR, USD; Expenses:Food:Groceries at main.bean:4 for USD), so a GBP budget on Expenses:Food would match no spending: budget reports never convert currencies.",
      hint: "Budget in EUR or USD, or widen one of those opens; or pass `allowInvalid: true` to record the budget anyway.",
    });
  });

  it.each([
    [
      "the open's own currency",
      { account: "Expenses:Food", currency: "USD" },
      [FOOD],
    ],
    [
      "a currency a child is opened for",
      { account: "Expenses:Food", currency: "EUR" },
      [FOOD, journalOpen("Expenses:Food:Abroad", ["EUR"])],
    ],
    [
      "any currency on an account opened without a list",
      { account: "Expenses:Misc", currency: "GBP" },
      [journalOpen("Expenses:Misc", null)],
    ],
    [
      "any currency when one account under it takes any",
      { account: "Expenses:Food", currency: "GBP" },
      [FOOD, journalOpen("Expenses:Food:Snacks", null)],
    ],
    [
      "an amount whose currency did not parse",
      { account: "Expenses:Food" },
      [FOOD],
    ],
  ])("accepts %s", async (_case, budget, opens) => {
    expect(await check(budget, opens).issues).toEqual([]);
  });

  it("ignores an open the journal's search matched outside the subtree", async () => {
    const [issue] = await check({ account: "Expenses:Food", currency: "EUR" }, [
      FOOD,
      journalOpen("Expenses:FoodCourt", ["EUR"]),
    ]).issues;
    expect(issue?.metadata?.reason).toContain(
      "Expenses:Food is opened at main.bean:3 for USD only",
    );
  });

  it("refuses an unopened account for that, without reading its opens", async () => {
    const { issues, getJournal } = check(
      { account: "Expenses:Nope", currency: "USD" },
      [FOOD],
    );
    expect((await issues)[0]?.metadata?.reason).toContain(
      "budget account Expenses:Nope is not opened",
    );
    expect(getJournal).not.toHaveBeenCalled();
  });

  it("judges the ledger as the call leaves it: an open in the same call counts", async () => {
    const widened = check(
      { account: "Expenses:Food", currency: "EUR" },
      [FOOD],
      [
        {
          account: "Expenses:Food:Abroad",
          date: "2026-01-01",
          currencies: ["EUR"],
        },
      ],
    );
    expect(await widened.issues).toEqual([]);
    const [issue] = await check(
      { account: "Expenses:Travel", currency: "USD" },
      [],
      [
        {
          account: "Expenses:Travel",
          date: "2026-01-01",
          currencies: ["EUR"],
          where: "entry 1 of this call",
        },
      ],
    ).issues;
    expect(issue?.metadata?.reason).toBe(
      "entry 0: Expenses:Travel is opened at entry 1 of this call for EUR only, so a USD budget on Expenses:Travel would match no spending: budget reports never convert currencies.",
    );
  });
});

describe("checkBudgetAccountsExist's reads of the opens", () => {
  it("reads a subtree's opens once however many budgets share it", async () => {
    const getJournal = jest.fn(async () => ({
      data: {
        success: true,
        data: {
          items: [journalOpen("Expenses:Food", ["USD"], "main.bean", 3)],
          total: 1,
        },
      },
    }));
    const issues = await checkBudgetAccountsExist({
      favaApiClient: {
        reports: {
          getLedgerAccounts: async () => ({
            data: { success: true, data: { "Expenses:Food": {} } },
          }),
        },
        journal: { getJournal },
      } as never,
      ledgerOwner: "alice",
      ledgerName: "main",
      budgets: [
        { index: 0, account: "Expenses:Food", currency: "USD" },
        { index: 1, account: "Expenses:Food", currency: "EUR" },
        { index: 2, account: "Expenses:Food", currency: "USD" },
      ],
      openedInCall: [],
      field: "entries",
      itemLabel: "entry",
    });
    expect(issues.map((issue) => issue.metadata?.entry)).toEqual([1]);
    expect(getJournal).toHaveBeenCalledTimes(1);
  });
});

/** A ledger `close` as the journal answers it with `include_source`. */
const journalClose = (
  account: string,
  date: string,
  path = "main.bean",
  lineno = 9,
) => ({
  directive_type: "Close",
  account,
  date,
  source: { path, lineno },
});

// w1/468: `bea add custom`'s w1/467 rule. Beancount refuses every posting to
// an account after its `close`, so a budget dated on or after the close of its
// account, and of every account under it, reads 0 actual forever.
describe("checkBudgetAccountsExist on an account closed by the budget's date", () => {
  const LEDGER = [
    "Assets:Cash",
    "Expenses:Food",
    "Expenses:Home:Rent",
    "Expenses:Rent",
  ];
  const check = (
    budget: { account: string; date: string; currency?: string },
    {
      accounts = LEDGER,
      journal = [journalClose("Expenses:Rent", "2026-03-31")],
      openedInCall = [],
      closedInCall = [],
      field = "entries",
    }: {
      accounts?: string[];
      journal?: (
        | ReturnType<typeof journalClose>
        | ReturnType<typeof journalOpen>
      )[];
      openedInCall?: { account: string; date: string; currencies: string[] }[];
      closedInCall?: { account: string; date: string; where?: string }[];
      field?: "entries" | "newContent";
    } = {},
  ) => {
    // The journal answers the directive types it is asked for.
    const getJournal = jest.fn(
      async (_owner, _name, query: { directive_types: string[] }) => {
        const items = journal.filter((item) =>
          query.directive_types.includes(item.directive_type),
        );
        return {
          data: { success: true, data: { items, total: items.length } },
        };
      },
    );
    const issues = checkBudgetAccountsExist({
      favaApiClient: {
        reports: {
          getLedgerAccounts: async () => ({
            data: {
              success: true,
              data: Object.fromEntries(accounts.map((a) => [a, {}])),
            },
          }),
        },
        journal: { getJournal },
      } as never,
      ledgerOwner: "alice",
      ledgerName: "main",
      budgets: [{ index: 0, ...budget }],
      openedInCall,
      closedInCall,
      field,
      itemLabel: "entry",
    });
    return { issues, getJournal };
  };
  const RENT_CLOSED = (day: string) =>
    `entry 0: budget account Expenses:Rent is closed on 2026-03-31 at main.bean:9, on or before the budget's date ${day}, so a budget report would match no spending to it: Beancount refuses every posting to a closed account.`;

  it.each(["2026-04-01", "2026-03-31"])(
    "refuses one dated %s, naming the close, where it is, and the accounts still open",
    async (day) => {
      const { issues, getJournal } = check({
        account: "Expenses:Rent",
        date: day,
        currency: "USD",
      });
      const [issue, ...rest] = await issues;
      expect(rest).toEqual([]);
      expect(issue).toBeInstanceOf(ValidationError);
      expect(issue).toMatchObject({
        category: "VALIDATION_FAILED",
        metadata: expect.objectContaining({
          field: "entries",
          entry: 0,
          account: "Expenses:Rent",
          date: day,
          reason: RENT_CLOSED(day),
          hint: `Budget an account still open on ${day} (nearest open: Expenses:Food, Expenses:Home:Rent), or open a new one first; or pass \`allowInvalid: true\` to record the budget anyway.`,
        }),
      });
      // The closes are read once, under the account's root.
      expect(getJournal).toHaveBeenCalledWith("alice", "main", {
        account: "Expenses",
        directive_types: ["Close"],
        include_source: true,
        limit: 200,
        offset: 0,
      });
    },
  );

  it("accepts one dated before the close", async () => {
    expect(
      await check({ account: "Expenses:Rent", date: "2026-03-30" }).issues,
    ).toEqual([]);
  });

  it("accepts a parent while any account under it is still open, and refuses it once none is", async () => {
    const accounts = [...LEDGER, "Expenses:Home:Power"];
    const homeRent = journalClose(
      "Expenses:Home:Rent",
      "2026-03-31",
      "a.bean",
      10,
    );
    expect(
      await check(
        { account: "Expenses:Home", date: "2026-04-01" },
        { accounts, journal: [homeRent] },
      ).issues,
    ).toEqual([]);
    const [issue] = await check(
      { account: "Expenses:Home", date: "2026-05-01" },
      {
        accounts,
        journal: [
          homeRent,
          journalClose("Expenses:Home:Power", "2026-04-30", "b.bean", 3),
        ],
      },
    ).issues;
    expect(issue?.metadata?.reason).toBe(
      "entry 0: Every account opened at or under Expenses:Home is closed on or before the budget's date 2026-05-01 (Expenses:Home:Power on 2026-04-30 at b.bean:3; Expenses:Home:Rent on 2026-03-31 at a.bean:10), so a budget report would match no spending to it: Beancount refuses every posting to a closed account.",
    );
    expect(issue?.metadata?.hint).toContain(
      "Budget an account still open on 2026-05-01 (nearest open: Expenses:Food, Expenses:Rent), or open a new one first",
    );
  });

  // w23-routine/542: the close counted whatever opened the account after it.
  describe("when the ledger opens an account again", () => {
    const RENT = ["Expenses:Rent"];
    const open = (date: string, account = "Expenses:Rent") =>
      journalOpen(account, ["USD"], "main.bean", 1, date);
    const FIRST = [
      open("2026-01-01"),
      journalClose("Expenses:Rent", "2026-03-31"),
    ];
    const refusal = async (
      date: string,
      journal: (
        | ReturnType<typeof journalClose>
        | ReturnType<typeof journalOpen>
      )[],
      openedInCall?: { account: string; date: string; currencies: string[] }[],
    ) =>
      (
        await check(
          { account: "Expenses:Rent", date, currency: "USD" },
          { accounts: RENT, journal, openedInCall },
        ).issues
      )[0]?.metadata?.reason;

    it.each([
      ["after it is opened again", "2026-10-15", "2026-09-01"],
      ["on the day it is opened again", "2026-09-01", "2026-09-01"],
      [
        "before that, whose later months it can match",
        "2026-07-15",
        "2026-09-01",
      ],
    ])("accepts a budget dated %s", async (_case, day, reopened) => {
      expect(await refusal(day, [...FIRST, open(reopened)])).toBeUndefined();
    });

    it("accepts one an `open` in the same call opens again", async () => {
      expect(
        await refusal("2026-10-15", FIRST, [
          { account: "Expenses:Rent", date: "2026-10-01", currencies: [] },
        ]),
      ).toBeUndefined();
    });

    it("refuses one after it is closed again, naming that close", async () => {
      const journal = [
        ...FIRST,
        open("2026-09-01"),
        journalClose("Expenses:Rent", "2026-10-31", "main.bean", 12),
      ];
      expect(await refusal("2026-10-15", journal)).toBeUndefined();
      expect(await refusal("2026-11-01", journal)).toContain(
        "budget account Expenses:Rent is closed on 2026-10-31 at main.bean:12, on or before the budget's date 2026-11-01",
      );
    });

    it("refuses one when the second open is on the day of the close", async () => {
      expect(
        await refusal("2026-04-01", [...FIRST, open("2026-03-31")]),
      ).toContain("is closed on 2026-03-31 at main.bean:9");
    });

    it("accepts one on an account opened twice, or closed only later", async () => {
      expect(
        await refusal("2026-10-15", [open("2026-01-01"), open("2026-09-01")]),
      ).toBeUndefined();
      expect(
        await refusal("2026-10-15", [
          open("2026-01-01"),
          journalClose("Expenses:Rent", "2027-03-31"),
        ]),
      ).toBeUndefined();
    });

    it("still judges its currency, by its opens", async () => {
      const [issue] = await check(
        { account: "Expenses:Rent", date: "2026-10-15", currency: "EUR" },
        { accounts: RENT, journal: [...FIRST, open("2026-09-01")] },
      ).issues;
      expect(issue?.metadata?.reason).toContain(
        "so a EUR budget on Expenses:Rent would match no spending",
      );
    });

    it("suggests it beside another account that stays closed", async () => {
      const [issue] = await check(
        { account: "Expenses:Gym", date: "2026-10-15" },
        {
          accounts: ["Expenses:Gym", ...RENT],
          journal: [
            ...FIRST,
            open("2026-09-01"),
            journalClose("Expenses:Gym", "2026-03-31"),
          ],
        },
      ).issues;
      expect(issue?.metadata?.hint).toContain("(nearest open: Expenses:Rent)");
    });

    it("reads the opens only for a budget its closes would refuse", async () => {
      const journal = [...FIRST, open("2026-09-01")];
      const early = check(
        { account: "Expenses:Rent", date: "2026-02-01" },
        { accounts: RENT, journal },
      );
      await early.issues;
      expect(early.getJournal).toHaveBeenCalledTimes(1);
      const late = check(
        { account: "Expenses:Rent", date: "2026-10-15" },
        { accounts: RENT, journal },
      );
      await late.issues;
      expect(late.getJournal).toHaveBeenCalledTimes(2);
    });
  });

  it("judges the ledger as the call leaves it: a close in the same call counts", async () => {
    const [issue] = await check(
      { account: "Expenses:Food", date: "2026-04-01" },
      {
        journal: [],
        closedInCall: [
          {
            account: "Expenses:Food",
            date: "2026-03-31",
            where: "entry 1 of this call",
          },
        ],
      },
    ).issues;
    expect(issue?.metadata?.reason).toContain(
      "budget account Expenses:Food is closed on 2026-03-31 at entry 1 of this call, on or before the budget's date 2026-04-01",
    );
  });

  it("refuses an unopened account for that, without reading the closes", async () => {
    const { issues, getJournal } = check({
      account: "Expenses:Nope",
      date: "2026-04-01",
    });
    expect((await issues)[0]?.metadata?.reason).toContain(
      "budget account Expenses:Nope is not opened",
    );
    expect(getJournal).not.toHaveBeenCalled();
  });

  it("counts an account closed by the budget's date toward no currency", async () => {
    const journal = [
      journalOpen("Expenses:Food", ["USD"], "main.bean", 3),
      journalOpen("Expenses:Food:Abroad", ["EUR"], "main.bean", 4),
      journalClose("Expenses:Food:Abroad", "2026-03-31"),
    ];
    const accounts = ["Expenses:Food", "Expenses:Food:Abroad"];
    expect(
      await check(
        { account: "Expenses:Food", date: "2026-03-01", currency: "EUR" },
        { accounts, journal },
      ).issues,
    ).toEqual([]);
    const [issue] = await check(
      { account: "Expenses:Food", date: "2026-04-01", currency: "EUR" },
      { accounts, journal },
    ).issues;
    expect(issue?.metadata?.reason).toBe(
      "entry 0: Expenses:Food is opened at main.bean:3 for USD only, so a EUR budget on Expenses:Food would match no spending: budget reports never convert currencies.",
    );
  });
});

describe("closedBudgetAccount", () => {
  const noOpens = async () => [];

  it("names three closes and counts the rest, and suggests nothing with no account open nearby", async () => {
    const leaves = ["A", "B", "C", "D", "E"].map(
      (leaf) => `Expenses:Food:${leaf}`,
    );
    const refused = await closedBudgetAccount(
      "Expenses:Food",
      "2026-04-01",
      leaves,
      leaves.map((account) => ({ account, date: "2026-01-31" })),
      noOpens,
    );
    expect(refused?.reason).toContain(
      "(Expenses:Food:A on 2026-01-31; Expenses:Food:B on 2026-01-31; Expenses:Food:C on 2026-01-31; and 2 more)",
    );
    expect(refused?.remedy).toBe(
      "Budget an account still open on 2026-04-01, or open a new one first",
    );
  });

  it("names an account's first close on or before the date", async () => {
    const refused = await closedBudgetAccount(
      "Expenses:Rent",
      "2026-04-01",
      ["Expenses:Rent"],
      [
        { account: "Expenses:Rent", date: "2026-05-31", where: "late.bean:1" },
        { account: "Expenses:Rent", date: "2026-03-31", where: "main.bean:9" },
      ],
      noOpens,
    );
    expect(refused?.reason).toContain(
      "is closed on 2026-03-31 at main.bean:9,",
    );
  });
});

describe("ledgerClosesUnder", () => {
  it("keeps the subtree's closes with their date and place", async () => {
    const getJournal = jest.fn(async () => ({
      data: {
        success: true,
        data: {
          items: [
            journalClose("Expenses:Rent", "2026-03-31", "main.bean", 9),
            journalClose("ExpensesOld:Rent", "2025-01-31"),
            { ...journalClose("Expenses:Gym", "2026-02-28"), source: null },
            journalOpen("Expenses:Food", null),
          ],
          total: 4,
        },
      },
    }));
    expect(
      await ledgerClosesUnder(
        { journal: { getJournal } } as never,
        "alice",
        "main",
        "Expenses",
      ),
    ).toEqual([
      {
        account: "Expenses:Rent",
        date: "2026-03-31",
        path: "main.bean",
        where: "main.bean:9",
      },
      { account: "Expenses:Gym", date: "2026-02-28" },
    ]);
  });
});

describe("ledgerOpensUnder", () => {
  it("pages through the journal and keeps the subtree's opens", async () => {
    const page = (items: unknown[]) => ({
      data: { success: true, data: { items, total: 201 } },
    });
    const getJournal = jest
      .fn()
      .mockResolvedValueOnce(
        page([
          ...Array.from({ length: 199 }, () =>
            journalOpen("Expenses:FoodCourt", ["USD"]),
          ),
          { ...journalOpen("Expenses:Food", null), source: null },
        ]),
      )
      .mockResolvedValueOnce(
        page([journalOpen("Expenses:Food:Abroad", ["EUR"], "trip.bean", 9)]),
      );
    expect(
      await ledgerOpensUnder(
        { journal: { getJournal } } as never,
        "alice",
        "main",
        "Expenses:Food",
      ),
    ).toEqual([
      { account: "Expenses:Food", date: "2026-01-01", currencies: [] },
      {
        account: "Expenses:Food:Abroad",
        date: "2026-01-01",
        currencies: ["EUR"],
        path: "trip.bean",
        where: "trip.bean:9",
      },
    ]);
    expect(getJournal).toHaveBeenCalledTimes(2);
    expect(getJournal).toHaveBeenLastCalledWith(
      "alice",
      "main",
      expect.objectContaining({ offset: 200, limit: 200 }),
    );
  });
});

describe("unmatchedBudgetCurrency", () => {
  it("names three limiting opens and counts the rest", () => {
    const opens = ["A", "B", "C", "D", "E"].map((leaf) => ({
      account: `Expenses:Food:${leaf}`,
      date: "2026-01-01",
      currencies: ["USD"],
    }));
    expect(
      unmatchedBudgetCurrency("Expenses:Food", "EUR", opens)?.reason,
    ).toContain(
      "(Expenses:Food:A for USD; Expenses:Food:B for USD; Expenses:Food:C for USD; and 2 more)",
    );
  });
});

describe("withBudgetIssues", () => {
  it("appends budget findings, increments errorsAfter, and sets valid to false", () => {
    const issue = new ValidationError("text", "directive 0: budget account X");
    expect(
      withBudgetIssues(
        { errorsBefore: 1, errorsAfter: 1, newErrors: [], valid: true },
        [issue],
      ),
    ).toEqual({
      errorsBefore: 1,
      errorsAfter: 2,
      newErrors: [{ message: issue.message }],
      valid: false,
    });
  });
});
