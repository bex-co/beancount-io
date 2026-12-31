import { Script } from "node:vm";
import { BadUserInputError } from "@/shared/errors";
import {
  accountPredicate,
  assertValidAccountPattern,
  isAccountSpelling,
  isLedgerAccountName,
  lexesAsAccount,
  loadsAsAccount,
  writtenAsAccount,
} from "../account-matcher";
import * as pythonPattern from "../python-pattern";

const ROOTS = ["Assets", "Liabilities", "Equity", "Income", "Expenses"];

const matchesAccountPattern = (
  pattern: string | undefined,
  name: string,
  roots: readonly string[],
): boolean => accountPredicate(pattern, roots, [name])(name);

describe("isAccountSpelling", () => {
  it.each([
    ["Assets:Broker:AAPL", true],
    ["Assets:Broker2", true],
    ["Assets", true],
    ["broker", false],
    ["Expenses:(Dining|Groceries)", false],
    ["Assets:Bro$", false],
    ["([", false],
    ["", false],
  ])("%p spells an account: %p", (value, expected) => {
    expect(isAccountSpelling(value, ROOTS)).toBe(expected);
  });

  it("accepts a non-Latin leaf the loader reads as one token", () => {
    expect(isAccountSpelling("Expenses:Food:中餐", ROOTS)).toBe(true);
    expect(isAccountSpelling("Expenses:Kค่า", ROOTS)).toBe(true);
    expect(isAccountSpelling("Assets:Bank:خانه‌ها", ROOTS)).toBe(true);
  });

  it("refuses control and invisible format characters to the regex branch", () => {
    expect(isAccountSpelling("Assets:Nope\u202E", ROOTS)).toBe(false);
    expect(isAccountSpelling("Assets:Bank:Foo\u200bBar", ROOTS)).toBe(false);
  });

  it("accepts a name only a file can open (w23-routine/583)", () => {
    expect(isAccountSpelling("Expenses:食物", ROOTS)).toBe(true);
    expect(isAccountSpelling("Assets:Bank:۱۲۳۴", ROOTS)).toBe(true);
    expect(isAccountSpelling("Assets:Bank:épargne", ROOTS)).toBe(true);
    expect(isAccountSpelling("Assets:Bank:😀", ROOTS)).toBe(true);
  });

  it("sends a value that can name no account to the regex branch", () => {
    // No ledger the engine loads without an error opens one spelled so.
    expect(isAccountSpelling("食物", ROOTS)).toBe(false);
    expect(isAccountSpelling("食物:外卖", ROOTS)).toBe(false);
    expect(isAccountSpelling("Assets:épargne", ROOTS)).toBe(false);
    expect(isAccountSpelling("Expenses:Food:coffee", ROOTS)).toBe(false);
    expect(isAccountSpelling("Expenses:Food:", ROOTS)).toBe(false);
    expect(isAccountSpelling("Expenses:Food::Bar", ROOTS)).toBe(false);
    expect(isAccountSpelling("Expenses:Food:-Bar", ROOTS)).toBe(false);
  });

  it("honors configured roots", () => {
    expect(isAccountSpelling("Aktiv", ["Aktiv"])).toBe(true);
    expect(isAccountSpelling("Aktiv", ROOTS)).toBe(false);
  });
});

describe("accountPredicate", () => {
  it("matches everything without a pattern", () => {
    expect(matchesAccountPattern(undefined, "Assets:Broker", ROOTS)).toBe(true);
    expect(matchesAccountPattern("", "Assets:Broker", ROOTS)).toBe(true);
  });

  it("anchors an account spelling at the start", () => {
    expect(matchesAccountPattern("Assets:Broker", "Assets:Broker", ROOTS)).toBe(
      true,
    );
    expect(
      matchesAccountPattern("Assets:Broker", "Assets:Broker:AAPL", ROOTS),
    ).toBe(true);
    // A prefix sibling is not a descendant (w5/292).
    expect(
      matchesAccountPattern("Assets:Broker", "Assets:Broker2", ROOTS),
    ).toBe(false);
    expect(
      matchesAccountPattern("Assets:Broker", "Assets:Bank:Checking", ROOTS),
    ).toBe(false);
  });

  it("anchors a bare root", () => {
    expect(matchesAccountPattern("Assets", "Assets:Broker", ROOTS)).toBe(true);
    expect(matchesAccountPattern("Assets", "Expenses:Taxes", ROOTS)).toBe(
      false,
    );
  });

  it("searches any other pattern case-insensitively", () => {
    expect(matchesAccountPattern("broker", "Assets:Broker:AAPL", ROOTS)).toBe(
      true,
    );
    expect(
      matchesAccountPattern(
        "Expenses:(Dining|Groceries)",
        "Expenses:Dining",
        ROOTS,
      ),
    ).toBe(true);
    expect(matchesAccountPattern("zzz", "Assets:Broker", ROOTS)).toBe(false);
  });

  // w23-routine/583: a name only a file can open was searched for, so the
  // figures of its prefix sibling were added to its own.
  describe("a name only a file can open", () => {
    const names = [
      "Expenses:食物",
      "Expenses:食物:外卖",
      "Expenses:食物费",
      "Assets:Bank:épargne",
      "Assets:Bank:épargne:A",
      "Assets:Bank:épargne2",
    ];
    it.each([
      ["Expenses:食物", ["Expenses:食物", "Expenses:食物:外卖"]],
      ["Assets:Bank:épargne", ["Assets:Bank:épargne", "Assets:Bank:épargne:A"]],
      // Part of a name, as `Expenses:Foo` is of `Expenses:Food`.
      ["Expenses:食", []],
      // Still searches.
      ["食物", names.slice(0, 3)],
      ["食物:外卖", ["Expenses:食物:外卖"]],
      ["Expenses:食.*", names.slice(0, 3)],
      ["Expenses:(食物|Rent)", names.slice(0, 3)],
      ["épargne", names.slice(3)],
    ])("%j matches %j", (pattern, expected) => {
      expect(names.filter(accountPredicate(pattern, ROOTS, names))).toEqual(
        expected,
      );
    });

    it("does not become a search when the read holds no entry on it", () => {
      const others = ["Expenses:食物费", "Assets:Bank:épargne2"];
      for (const name of ["Expenses:食物", "Assets:Bank:épargne"]) {
        expect(others.filter(accountPredicate(name, ROOTS, others))).toEqual(
          [],
        );
      }
    });
  });

  it("refuses a pattern Python's re refuses instead of comparing it as text", () => {
    expect(() => accountPredicate("([", ROOTS, [])).toThrow(BadUserInputError);
  });

  // w31-routine/280: a value that is no account name is searched as `bea report`'s
  // `account_predicate` searches it, with Python's re.IGNORECASE.
  const NAMES = [
    "Assets:Banka:İzmir",
    "Assets:Bank:Checking",
    "Assets:Broker",
    "Assets:Broker:AAPL",
    "Assets:Yatırım:Hisse",
    "Expenses:Akaryakıt",
    "Expenses:Café",
    "Expenses:Food:日本",
    "Assets:Stock",
  ];
  it.each([
    ["izmir", ["Assets:Banka:İzmir"]],
    ["IZMIR", ["Assets:Banka:İzmir"]],
    ["akaryakit", ["Expenses:Akaryakıt"]],
    ["yatirim", ["Assets:Yatırım:Hisse"]],
    ["\\bcafé\\b", ["Expenses:Café"]],
    ["\\bcaf\\b", []],
    ["\\AAssets:Broker", ["Assets:Broker", "Assets:Broker:AAPL"]],
    ["Broker\\Z", ["Assets:Broker"]],
    ["Che{,3}cking", ["Assets:Bank:Checking"]],
    ["(?i)broker", ["Assets:Broker", "Assets:Broker:AAPL"]],
    ["(?P<b>Bro)ker", ["Assets:Broker", "Assets:Broker:AAPL"]],
    ["Food:\\w+$", ["Expenses:Food:日本"]],
    ["ſtock", ["Assets:Stock"]],
    // The ASCII controls read alike in both dialects.
    ["Hisse", ["Assets:Yatırım:Hisse"]],
    ["^Assets:Bank:Checking", ["Assets:Bank:Checking"]],
    ["Checking$", ["Assets:Bank:Checking"]],
    // Within the ledger service's limits (w31-routine/387).
    [".*Food.*", ["Expenses:Food:日本"]],
    ["^Expenses:(Café|Food)", ["Expenses:Café", "Expenses:Food:日本"]],
    [
      "Assets:.*:.*",
      [
        "Assets:Banka:İzmir",
        "Assets:Bank:Checking",
        "Assets:Broker:AAPL",
        "Assets:Yatırım:Hisse",
      ],
    ],
  ])("searches %j as Python's re does", (pattern, expected) => {
    expect(NAMES.filter(accountPredicate(pattern, ROOTS, NAMES))).toEqual(
      expected,
    );
  });

  describe("the time a read spends matching", () => {
    const names = Array.from(
      { length: 5000 },
      (_, at) => `${ROOTS[at % ROOTS.length]}:Group${at % 50}:Account${at}`,
    );
    let run: jest.SpyInstance;
    beforeEach(() => {
      run = jest.spyOn(Script.prototype, "runInNewContext");
    });
    afterEach(() => run.mockRestore());

    it("matches every name of a large ledger together, in a timed run", () => {
      const pattern = "^(Assets|Expenses):.*7$";
      const inScope = accountPredicate(pattern, ROOTS, [...names, ...names]);
      expect(names.filter(inScope)).toEqual(
        names.filter((name) => new RegExp(pattern, "iu").test(name)),
      );
      // More than one run when other processes keep this one waiting.
      expect(run).toHaveBeenCalled();
      for (const [{ names: matched }, { timeout }] of run.mock.calls) {
        expect(matched).toHaveLength(names.length);
        expect(timeout).toBe(100);
      }
    });

    it("compares an account name without a timed run", () => {
      const inScope = accountPredicate("Assets:Group0", ROOTS, names);
      expect(names.filter(inScope)).toEqual(
        names.filter((name) => name.startsWith("Assets:Group0:")),
      );
      expect(run).not.toHaveBeenCalled();
    });

    describe("when a run times out", () => {
      const timedOut = () => {
        throw Object.assign(new Error("timed out"), {
          code: "ERR_SCRIPT_EXECUTION_TIMEOUT",
        });
      };
      const refusal = expect.objectContaining({
        constructor: BadUserInputError,
        metadata: { field: "account" },
      });
      /** Each run gets `ms` of processor time, whatever time passes. */
      const eachRunGets = (ms: number) =>
        jest
          .spyOn(process, "threadCpuUsage")
          .mockImplementation((since) =>
            since
              ? { user: run.mock.calls.length * ms * 1000, system: 0 }
              : { user: 0, system: 0 },
          );
      afterEach(() => jest.restoreAllMocks());

      // w31-routine/682: 100 ms passed on a busy server while the match itself
      // had run for a few, and an ordinary filter was refused.
      it("runs again after other processes held the processor", () => {
        eachRunGets(5);
        run.mockImplementationOnce(timedOut).mockImplementationOnce(timedOut);
        const inScope = accountPredicate("group7:", ROOTS, names);
        expect(names.filter(inScope)).toEqual(
          names.filter((name) => name.includes(":Group7:")),
        );
        expect(run.mock.calls.length).toBeGreaterThanOrEqual(3);
      });

      it.each([
        ["at once, when it had the processor", 99, 1],
        ["when its runs together had 50 ms of it", 20, 3],
        ["after ten runs, a second, however little it had", 0, 10],
      ])("refuses the filter %s", (_when, ms, runs) => {
        eachRunGets(ms);
        run.mockImplementation(timedOut);
        expect(() => accountPredicate("broker", ROOTS, names)).toThrow(refusal);
        expect(run).toHaveBeenCalledTimes(runs);
      });

      it("throws any other error as it is", () => {
        const other = new RangeError("other");
        run.mockImplementation(() => {
          throw other;
        });
        expect(() => accountPredicate("broker", ROOTS, names)).toThrow(other);
        expect(run).toHaveBeenCalledTimes(1);
      });
    });
  });
});

describe("assertValidAccountPattern", () => {
  it("accepts spellings and compilable patterns", () => {
    expect(() => assertValidAccountPattern("Assets:Broker:AAPL")).not.toThrow();
    expect(() => assertValidAccountPattern("broker")).not.toThrow();
    expect(() =>
      assertValidAccountPattern("Expenses:(Dining|Groceries)"),
    ).not.toThrow();
  });

  it("refuses a pattern that does not compile", () => {
    expect(() => assertValidAccountPattern("([")).toThrow(BadUserInputError);
    expect(() => assertValidAccountPattern("([")).toThrow(
      "Invalid account filter '(['",
    );
  });

  // w31-routine/280: Python's re compiles each, JavaScript's did not.
  it.each(["(?i)broker", "(?P<b>Bro)ker", "(?#note)Broker", "(?x)Bro ker"])(
    "accepts %j, which Python's re compiles",
    (pattern) => {
      expect(() => assertValidAccountPattern(pattern)).not.toThrow();
    },
  );

  it.each(["[", "*Food*", "Fo)(od", "\\1", "a{3,2}"])(
    "refuses %j, which Python's re refuses, naming the account argument",
    (pattern) => {
      let refusal: unknown;
      try {
        assertValidAccountPattern(pattern);
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(BadUserInputError);
      expect(refusal).toMatchObject({
        metadata: { field: "account" },
        message: expect.stringContaining(
          `Invalid account filter '${pattern}': `,
        ),
      });
    },
  );

  it.each([
    ["(?-i:Broker)", "(?-i:...)"],
    ["(?a)\\w", "(?a)"],
    ["(?>Bro)ker", "atomic group"],
  ])(
    "refuses %j, which the port cannot match as Python does, by name",
    (pattern, name) => {
      expect(() => assertValidAccountPattern(pattern)).toThrow(
        BadUserInputError,
      );
      expect(() => assertValidAccountPattern(pattern)).toThrow(name);
    },
  );

  it("refuses a pattern nested past what compiles, by its length", () => {
    const deep = `${"(".repeat(20000)}a${")".repeat(20000)}`;
    expect(() => assertValidAccountPattern(deep)).toThrow(BadUserInputError);
  });

  // w31-routine/387: the value runs on the API process's one thread against every
  // account a read checks, and `(.|.)*Z` took 22.8 s on one 31-character
  // name. The ledger service's journal and statements refuse these values,
  // and so do the register, holdings and capital gains, in the same words.
  const ONE_TEXT_TWO_WAYS =
    "Account filter is too complex: a repeated part can match the same text in more than one way, as in (a+)+ or (a|a)*";
  const TOO_LONG = "Account filter exceeds 256 characters";
  it.each([
    ["(.|.)*Z", "(.|.)*Z", ONE_TEXT_TWO_WAYS],
    ["(a+)+$", "(a+)+$", ONE_TEXT_TWO_WAYS],
    ["Assets:(\\w+\\s?)+$", "Assets:(\\w+\\s?)+$", ONE_TEXT_TWO_WAYS],
    [
      ".*.*.*Z",
      ".*.*.*Z",
      "Account filter is too complex: more than 2 repeats in a row can match the same text, as in .*.*.*",
    ],
    [
      "(.|.){32}",
      "(.|.){32}",
      "Account filter is too complex: it can match the same text in more than 64 ways",
    ],
    ["257 characters", "a".repeat(257), TOO_LONG],
    ["257 astral characters", "𠀀".repeat(257), TOO_LONG],
    [
      "an alternative padded past 256 characters",
      `^Assets:Bank:Checking$|${"x".repeat(300)}`,
      TOO_LONG,
    ],
    [
      "an account name past 256 characters",
      `Assets:${"A".repeat(250)}`,
      TOO_LONG,
    ],
  ])(
    "refuses %s as the ledger service does, naming the account argument",
    (_label, pattern, words) => {
      let refusal: unknown;
      try {
        assertValidAccountPattern(pattern);
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(BadUserInputError);
      expect(refusal).toMatchObject({
        message: words,
        metadata: { field: "account" },
      });
      expect(() => accountPredicate(pattern, ROOTS, [])).toThrow(words);
    },
  );

  it.each([
    "^Expenses:(Food|Rent)",
    ".*Food.*",
    "Expenses:Food$",
    "Expenses:Food",
    "Assets:Banka:İzmir",
    "\\bbank\\b",
    "a".repeat(256),
    // U+20000: one character in two UTF-16 units, at the limit in characters.
    "𠀀".repeat(256),
  ])("accepts %j, within the limits", (pattern) => {
    expect(() => assertValidAccountPattern(pattern)).not.toThrow();
  });

  it("refuses a 1 MiB value by its length, before reading it", () => {
    const translate = jest.spyOn(pythonPattern, "translatePythonPattern");
    try {
      expect(() => assertValidAccountPattern("a".repeat(2 ** 20))).toThrow(
        TOO_LONG,
      );
      expect(translate).not.toHaveBeenCalled();
    } finally {
      translate.mockRestore();
    }
  });
});

describe("lexesAsAccount and loadsAsAccount (w31-routine/013)", () => {
  it.each([
    // [name, one lexer token, loads in stock Beancount]
    ["Assets:Bank:Checking", true, true],
    ["Expenses:Food:日本", true, true],
    ["Expenses:Food:Café", true, true],
    ["Assets:Bank:Épargne", true, true],
    ["Assets:Bank:ǅ", true, true],
    ["Assets:Bank:X١", true, true],
    ["Assets:Bank:خانه‌ها", true, true],
    ["Assets:Bank:Foo\u200dBar", true, true],
    ["Assets:Bank:Foo—Bar", true, true],
    ["Assets:Bank:Foo€Bar", true, true],
    ["Assets:Bank:Foo😀Bar", true, true],
    ["Expenses:2026:日本", true, true],
    ["Expenses:Food:خرید\u200cها", true, true],
    ["Aktiva:Bank", true, true],
    ["Épargne:Bank", true, true],
    // The grammar needs a capital or a digit to start the first component.
    ["Expenses:日本", true, false],
    ["日本:Food", true, false],
    ["ǅ:Bank", true, false],
    // No write opens these (w31-routine/081). A later part such as `éclair`
    // loads where a file opens it: `writtenAsAccount` below.
    ["Expenses:Food:coffee", false, false],
    ["Expenses:Food:éclair", false, false],
    ["Assets:Bank:épargne", false, false],
    ["Assets:épargne", false, false],
    ["épargne:Bank", false, false],
    ["١:Bank", false, false],
    // Another script's digit: stock and the engine load it, and no write
    // opens one (w31-routine/212).
    ["Assets:Bank:١", false, false],
    ["Assets:Bank:۱۲۳۴", false, false],
    ["Assets:Bank:１２", false, false],
    ["Assets:Bank:२०२६", false, false],
    ["Assets:١٢", false, false],
    ["Assets:１Bank:Sub", false, false],
    ["Assets:Bank:€", false, false],
    ["Assets:Bank:😀", false, false],
    ["Assets:Bank:—", false, false],
    ["Assets:Bank:「Foo」", false, false],
    ["Assets:Bank:ʰ", false, false],
    ["Assets:Bank:Ⅰ", false, false],
    ["Assets:Bank:²", false, false],
    ["Assets:Bank:\u0301", false, false],
    ["Assets:Bank:\u200cFoo", false, false],
    ["Assets:Bank:\u200dFoo", false, false],
    ["assets:Bank", false, false],
    ["Expenses:Food:", false, false],
    ["Expenses:Food::日本", false, false],
    ["Expenses:Food:-Bar", false, false],
    ["Expenses:Food:Bar$", false, false],
    ["Expenses", false, false],
    ["", false, false],
    // Spaces, controls, and format characters (except inner ZWNJ/ZWJ) are refused.
    ["Expenses:Food:日 本", false, false],
    ["Expenses:Food:日\u3000本", false, false],
    ["Expenses:Food:日\u00a0本", false, false],
    ["Expenses:Food:日\u0085本", false, false],
    ["Expenses:Food:日本\u202e", false, false],
    ["Assets:Bank:Foo\u200bBar", false, false],
    ["Assets:Bank:Foo\u00adBar", false, false],
  ])("%p: lexes %p, loads %p", (name, lexes, loads) => {
    expect(lexesAsAccount(name)).toBe(lexes);
    expect(loadsAsAccount(name)).toBe(loads);
  });
});

describe("isLedgerAccountName (w23-routine/581)", () => {
  it.each([
    "Assets:Bank:Checking",
    "Expenses:Food:日本",
    "Épargne:Bank",
    // Open in a ledger that loads, though no write opens one.
    "Expenses:食物",
    "Expenses:ǅx",
    "Assets:Bank:۱۲۳۴",
    "Assets:१२",
    "Assets:Bank:épargne",
    "Assets:Cash:🍕",
  ])("takes %p", (name) => {
    expect(isLedgerAccountName(name)).toBe(true);
  });

  it.each([
    // No option can name these roots.
    "日本:Food",
    "ǅ:Bank",
    "Assets\u200cX:Bank",
    "日本:Bank:épargne",
    "Assets:épargne",
    "Assets:Bank:Foo\u200bBar",
    "Expenses:食 物",
    "Expenses:食物:",
    "Expenses",
    "",
  ])("refuses %p", (name) => {
    expect(isLedgerAccountName(name)).toBe(false);
  });
});

describe("writtenAsAccount (w31-routine/212)", () => {
  it.each([
    // Read by the hosted engine.
    "Assets:Bank:Checking",
    "Expenses:日本",
    "Assets:Bank:X١",
    // A part that starts with another script's digit: written in a ledger
    // stock loads, and renamed out of.
    "Assets:Bank:١",
    "Assets:Bank:۱۲۳۴",
    "Assets:Bank:１２",
    "Assets:Bank:२०२६",
    "Assets:١٢",
    "Assets:１Bank:Sub",
    // A later part that starts with any other non-ASCII character, as the
    // engine and stock read it (w23-routine/583).
    "Assets:Bank:épargne",
    "Expenses:日本:épicerie:água",
    "Assets:Bank:²",
    "Assets:Bank:€",
    "Assets:Bank:🍕",
    "Assets:Bank:ʰ",
    "Assets:Bank:ａ",
    "Assets:Bank:Ⅰ",
    "Assets:Bank:「Foo」",
    "Assets:Bank:\u0301",
    "Assets:Bank:\u200cFoo",
    "Assets:Bank:\u200dFoo",
  ])("takes %p", (name) => {
    expect(writtenAsAccount(name)).toBe(true);
  });

  it.each([
    // The first part still starts with a letter or a digit.
    "Assets:épargne",
    "Assets:épargne:Bank",
    "Assets:²",
    "Assets:€",
    "Assets:\u0301x",
    "Assets:Bank:coffee",
    "Assets:Bank:-x",
    "Assets:Bank::épargne",
    "Assets:Bank:é.x",
    "Assets:Bank:\u00a0x",
    "Assets:Bank:\u200bx",
    "Assets:Bank:",
    "١:Bank",
    "Assets:Bank:۱۲ ۳۴",
    "Assets:Bank:۱۲\u200b",
  ])("refuses %p", (name) => {
    expect(writtenAsAccount(name)).toBe(false);
  });
});
