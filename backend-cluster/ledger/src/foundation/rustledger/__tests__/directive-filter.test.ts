import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import {
  filterDirectivesAsync,
  filterDirectives,
  parseDateRange,
  parseTimeWindow,
  TimeFilterParseError,
  AdvancedFilterParseError,
} from "../directive-filter";
import {
  inheritDirectiveSourceId,
  markGeneratedDirective,
  seedDirectiveSourceIds,
} from "../plugins/provenance";
import {
  buildSourceDetailsProbe,
  sourceDetailsFromProbe,
} from "../source-slice";
import directivesFixture from "./directive-filter.directives.json";
import golden from "./directive-filter.golden.json";
import favaDateGolden from "./fava-date-expressions.golden.json";

/**
 * Golden-parity tests for {@link filterDirectives} — a port of Fava's
 * `FavaLedger.get_filtered(account, filter, time)` (`fava/core/filters.py` +
 * `fava/util/date.py`).
 *
 * Both sides consume the SAME source ledger:
 *   - `directive-filter.directives.json` is the exact `DirectiveJson[]` emitted
 *     by the real `@rustledger/wasm` engine
 *     (`withLedger({ "main.bean": SRC }, "main.bean", l => l.getDirectives())`)
 *     for the fixture ledger.
 *   - `directive-filter.golden.json` is the golden result of running the REAL
 *     Python `AccountFilter` / `AdvancedFilter` / `parse_date` (from the in-repo
 *     `beancount-ledger/.venv`) over the SAME source, captured as a stable
 *     correlation key per surviving entry.
 *
 * Because beancount's internal `hash_entry` is not reproducible from a
 * `DirectiveJson`, we correlate the two sides on a `type|date|…` key computed
 * identically here and in the golden generator.
 */

const DIRECTIVES = directivesFixture as unknown as DirectiveJson[];

interface AccountGolden {
  [value: string]: string[];
}
interface FilterGolden {
  [value: string]: string[] | { error: string };
}
interface TimeGolden {
  [value: string]: { range: [string | null, string | null]; keys: string[] };
}
interface Golden {
  all: string[];
  account: AccountGolden;
  filter: FilterGolden;
  time: TimeGolden;
  parse_date: Record<string, [string | null, string | null]>;
}

const GOLDEN = golden as unknown as Golden;

/** Stable cross-engine correlation key — must match the Python generator. */
function directiveKey(directive: DirectiveJson): string {
  const date = directive.date;
  switch (directive.type) {
    case "transaction": {
      const account = directive.postings[0]?.account ?? "";
      return `transaction|${date}|${directive.narration ?? ""}|${account}`;
    }
    case "open":
      return `open|${date}|${directive.account}`;
    case "close":
      return `close|${date}|${directive.account}`;
    case "balance":
      return `balance|${date}|${directive.account}`;
    case "note":
      return `note|${date}|${directive.account}`;
    case "event":
      return `event|${date}|${directive.event_type}`;
    case "price":
      return `price|${date}|${directive.currency}`;
    case "pad":
      return `pad|${date}|${directive.account}`;
    default:
      return `${directive.type}|${date}`;
  }
}

const keysOf = (directives: DirectiveJson[]): string[] =>
  directives.map(directiveKey);

describe("source location filters", () => {
  let directives: DirectiveJson[];

  beforeAll(() => {
    const files = {
      "main.bean": [
        'include "transactions/payments.bean"',
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        "2026-01-01 open Equity:Opening USD",
        "2026-01-02 pad Assets:Cash Equity:Opening",
        "2026-01-03 balance Assets:Cash 100 USD",
        '2026-01-04 * "Main purchase"',
        "  Expenses:Food 1 USD",
        "  Assets:Cash",
        '2026-01-04 document Assets:Cash "receipt.pdf"',
      ].join("\n"),
      "transactions/payments.bean": [
        "; Imported payments",
        "",
        '2026-01-05 * "Included payment"',
        "  Expenses:Food 10 USD",
        '    invoice: "first"',
        "  Assets:Cash",
        "",
        '2026-01-06 * "Written metadata"',
        '  filename: "override"',
        "  Expenses:Food 20 USD",
        '    lineno: "written"',
        "  Assets:Cash",
      ].join("\n"),
    };
    const probe = buildSourceDetailsProbe(files, files, undefined, true);
    const txn = (
      date: string,
      narration: string,
      expenseMeta?: PostingJson["meta"],
      meta?: DirectiveJson["meta"],
    ): Extract<DirectiveJson, { type: "transaction" }> => ({
      type: "transaction",
      date,
      narration,
      flag: "*",
      tags: [],
      links: [],
      postings: [
        { account: "Expenses:Food", meta: expenseMeta },
        { account: "Assets:Cash" },
      ],
      meta,
    });
    const main = txn("2026-01-04", "Main purchase");
    const included = txn("2026-01-05", "Included payment", {
      invoice: "first",
    });
    const written = txn(
      "2026-01-06",
      "Written metadata",
      { lineno: "written" },
      { filename: "override" },
    );
    const document: DirectiveJson = {
      type: "document",
      date: "2026-01-04",
      account: "Assets:Cash",
      path: "receipt.pdf",
    };
    const pad = { ...main, date: "2026-01-03", narration: "Synthetic pad" };
    const booked = [
      [main, "5", ["8", "9"]],
      [document, "6", []],
      [included, "7", ["4", "6"]],
      [written, "8", ["10", "12"]],
    ] as const;
    const probed = booked.map(([entry, marker, lines]): DirectiveJson => ({
      ...entry,
      meta: { ...entry.meta, [probe.markerKey]: marker },
      ...(entry.type === "transaction" && {
        postings: entry.postings.map((posting, index) => ({
          ...posting,
          meta: { ...posting.meta, [probe.markerKey]: lines[index]! },
        })),
      }),
    }));
    // Supply the booked JSON the WASM probe returns. The live verifier
    // exercises those annotations against the actual WASM parser.
    const original = [main, document, included, written];
    seedDirectiveSourceIds(original, sourceDetailsFromProbe(probed, probe));
    inheritDirectiveSourceId(main, pad);
    markGeneratedDirective(pad);
    directives = [...original, pad];
  });

  it.each([
    ['filename:"^transactions/payments\\.bean$"', ["Included payment"]],
    ['lineno:"^3$"', ["Included payment"]],
    ['lineno:"^7$"', ["Main purchase"]],
    ["filename:main", ["Main purchase"]],
    ["any(filename:main)", ["Main purchase"]],
    [
      'any(filename:"^transactions/")',
      ["Included payment", "Written metadata"],
    ],
    ['any(lineno:"^4$" invoice:first)', ["Included payment"]],
    ['any(lineno:"^6$" account:Cash)', ["Included payment"]],
    ['any(lineno:"^4$") all(lineno:"^[46]$")', ["Included payment"]],
    ['any(lineno:"^3$")', []],
    ["filename:override", ["Written metadata"]],
    ["any(lineno:written)", ["Written metadata"]],
    ['any(lineno:"^10$")', []],
    ["lineno>5", []],
    ['filename:"^/"', []],
    ["any(meta:filename)", []],
    ["meta:filename", ["Written metadata"]],
    ['filename:"receipt\\.pdf$"', [undefined]],
  ])("matches %s in the filter worker", async (filter, expected) => {
    const matches = await filterDirectivesAsync(directives, { filter });
    expect(
      matches.map((entry) =>
        entry.type === "transaction" ? entry.narration : undefined,
      ),
    ).toEqual(expected);
    matches.forEach((entry) => expect(directives.includes(entry)).toBe(true));
  });
});

describe("posting cost comparisons", () => {
  function lot(
    narration: string,
    number: NonNullable<PostingJson["cost"]>["number"],
    units = "10",
  ): DirectiveJson {
    return {
      type: "transaction",
      date: "2026-03-19",
      narration,
      flag: "*",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          units: { number: units, currency: "ITOT" },
          cost: number ? { number, currency: "USD" } : undefined,
        },
      ],
    };
  }

  const costed = [
    lot("per unit", { kind: "per_unit", value: "74.93" }),
    lot("booked total", {
      kind: "per_unit_from_total",
      per_unit: "74.93",
      total: "749.30",
    }),
    lot("total on a reduction", { kind: "total", value: "749.30" }, "-10"),
    lot("compound", { kind: "compound", per_unit: "69.93", total: "50" }),
  ];
  const withoutCost = lot("uncosted", undefined);
  const ledger = [...costed, withoutCost];

  it.each([
    "any(cost>70)",
    "any(cost=74.93)",
    "any(units>5 cost>60)",
    'any(cost:"USD")',
  ])("matches the same booked cost for %s", (filter) => {
    expect(filterDirectives(ledger, { filter })).toEqual(costed);
  });

  it("compares per unit, so none of the lots costs over 80", () => {
    expect(filterDirectives(ledger, { filter: "any(cost>80)" })).toEqual([]);
  });

  it("keeps only the costless posting when negated", () => {
    expect(filterDirectives(ledger, { filter: "-any(cost>0)" })).toEqual([
      withoutCost,
    ]);
  });
});

describe("posting cost text searches (w31-routine/277)", () => {
  // The engine's directives for a labelled buy and a FIFO sale booked from it
  // (`-4 AAPL {} @ 170.00 USD` books the lot's cost, date and label), and a
  // lot bought with a total. Fava 1.31 counts are in the comments.
  const lotA = {
    number: { kind: "per_unit", value: "150.00" },
    currency: "USD",
    date: "2026-01-08",
    label: "lot-a",
  } as const;
  const trade = (
    date: string,
    narration: string,
    postings: PostingJson[],
  ): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    payee: "Broker",
    narration,
    tags: [],
    links: [],
    postings,
  });
  const buy = trade("2026-01-08", "Buy AAPL", [
    {
      account: "Assets:Broker:Stocks",
      units: { number: "10", currency: "AAPL" },
      cost: lotA,
    },
    {
      account: "Assets:Bank:Checking",
      units: { number: "-1500.00", currency: "USD" },
    },
  ]);
  const sale = trade("2026-01-12", "Sell AAPL", [
    {
      account: "Assets:Broker:Stocks",
      units: { number: "-4", currency: "AAPL" },
      cost: lotA,
      price: { number: "170.00", currency: "USD" },
    },
    {
      account: "Assets:Broker:Cash",
      units: { number: "680.00", currency: "USD" },
    },
    { account: "Income:Gains", units: { number: "-80.00", currency: "USD" } },
  ]);
  const totalBuy = trade("2026-02-01", "Buy fund", [
    {
      account: "Assets:Broker:Fund",
      units: { number: "3", currency: "ITOT" },
      cost: {
        number: {
          kind: "per_unit_from_total",
          per_unit: "333.33333333333333333333333333",
          total: "1000.00",
        },
        currency: "USD",
        date: "2026-02-01",
      },
    },
    {
      account: "Assets:Bank:Checking",
      units: { number: "-1000.00", currency: "USD" },
    },
  ]);
  const deposit = trade("2026-01-02", "Deposit", [
    {
      account: "Assets:Bank:Checking",
      units: { number: "2500.00", currency: "USD" },
    },
    {
      account: "Income:Salary",
      units: { number: "-2500.00", currency: "USD" },
    },
  ]);
  const ledger = [deposit, buy, sale, totalBuy];
  const keep = (filter: string) => filterDirectives(ledger, { filter });

  it.each([
    'any(cost:"lot-a")', // Fava 2
    "any(cost:lot-a)", // Fava 2
    'any(cost:"150")', // Fava 2
    'any(cost:"150.00")', // Fava 2
    'any(cost:"2026-01-08")', // Fava 0: its text holds datetime.date(2026, 1, 8)
    'postings:"lot-a"', // Fava 2
  ])("finds the lot's buy and the sale booked from it for %s", (filter) => {
    expect(keep(filter)).toEqual([buy, sale]);
  });

  it("reads a total as its booked per-unit cost", () => {
    expect(keep('any(cost:"333.33")')).toEqual([totalBuy]);
    expect(keep('any(cost:"^333\\.33+ USD, 2026-02-01$")')).toEqual([totalBuy]);
  });

  it("keeps the currency and the comparisons as they were", () => {
    expect(keep('any(cost:"USD")')).toEqual([buy, sale, totalBuy]);
    expect(keep("any(cost>100)")).toEqual([buy, sale, totalBuy]);
    expect(keep("any(cost<200)")).toEqual([buy, sale]);
  });

  it("never reads a cost as [object Object]", () => {
    expect(keep('any(cost:"object")')).toEqual([]); // Fava 0
    expect(keep('postings:"object"')).toEqual([]); // Fava 0
  });

  it("keeps every other entry when a label search is negated", () => {
    expect(keep("-any(cost:lot-a)")).toEqual([deposit, totalBuy]);
  });
});

describe("directive-filter fixture integrity", () => {
  it("rustledger directives correlate 1:1 with the Python 'all' set", () => {
    expect(keysOf(DIRECTIVES)).toEqual(GOLDEN.all);
  });

  it("all correlation keys are unique in the fixture", () => {
    const keys = keysOf(DIRECTIVES);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("filterDirectives — AccountFilter parity", () => {
  for (const value of Object.keys(GOLDEN.account)) {
    it(`account="${value}" matches Python AccountFilter`, () => {
      const result = filterDirectives(DIRECTIVES, { account: value });
      expect(keysOf(result)).toEqual(GOLDEN.account[value]);
    });
  }

  it("empty account string is a no-op (keeps all)", () => {
    const result = filterDirectives(DIRECTIVES, { account: "" });
    expect(keysOf(result)).toEqual(GOLDEN.all);
  });

  it("rejects oversized user regex programs before matching ledger text", () => {
    expect(() =>
      filterDirectives(DIRECTIVES, { account: "a".repeat(257) }),
    ).toThrow(AdvancedFilterParseError);
  });

  it("translates common Python-only named-group regex syntax", () => {
    const result = filterDirectives(DIRECTIVES, {
      account: "(?P<account>Checking)",
    });
    expect(result.length).toBeGreaterThan(0);
    expect(
      result.every((directive) =>
        directive.type === "transaction"
          ? directive.postings.some((posting) =>
              posting.account.includes("Checking"),
            )
          : "account" in directive &&
            typeof directive.account === "string" &&
            directive.account.includes("Checking"),
      ),
    ).toBe(true);
  });

  it("translates Python global inline regex flags", () => {
    const result = filterDirectives(DIRECTIVES, {
      account: "(?i)assets:checking",
    });
    expect(result.length).toBeGreaterThan(0);
  });
});

/**
 * w31-routine/281: an `account` value Python's `re` cannot compile is refused, as
 * `bea report` refuses it. Fava compares it as plain text, which no account
 * name is, so `*Food*` answered every statement and journal with nothing.
 */
describe("filterDirectives — an account pattern Python cannot compile", () => {
  const food = {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    payee: null,
    narration: "*Food*",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "5", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
    ],
  } as unknown as DirectiveJson;
  const truck = {
    ...food,
    date: "2026-01-03",
    narration: "taco",
    postings: [
      {
        account: "Expenses:FoodTruck",
        units: { number: "7", currency: "USD" },
      },
      { account: "Assets:Cash", units: { number: "-7", currency: "USD" } },
    ],
  } as unknown as DirectiveJson;
  const ledger = [food, truck];

  it.each([
    ["*Food*", "nothing to repeat"],
    ["Fo)(od", "unbalanced parenthesis"],
    ["\\1", "invalid group reference 1"],
    ["[", "unterminated character set"],
  ])("refuses account=%j with Python's reason", (account, reason) => {
    expect(() => filterDirectives(ledger, { account })).toThrow(
      AdvancedFilterParseError,
    );
    expect(() => filterDirectives(ledger, { account })).toThrow(
      `Invalid account filter '${account}': ${reason}. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.`,
    );
  });

  it("refuses before any entry is searched", () => {
    expect(() => filterDirectives([], { account: "*Food*" })).toThrow(
      AdvancedFilterParseError,
    );
  });

  it.each([
    [".*Food.*", [food, truck]],
    ["Food", [food]],
    ["Expenses:Food", [food]],
    ["^Expenses:Food", [food, truck]],
  ])("still selects with account=%j", (account, expected) => {
    expect(filterDirectives(ledger, { account })).toEqual(expected);
  });

  it("keeps Fava's plain-text reading inside the filter expression", () => {
    expect(filterDirectives(ledger, { filter: 'account:"*Food*"' })).toEqual(
      [],
    );
    expect(filterDirectives(ledger, { filter: '"*Food*"' })).toEqual([food]);
  });
});

describe("filterDirectives — AdvancedFilter parity", () => {
  for (const value of Object.keys(GOLDEN.filter)) {
    const expected = GOLDEN.filter[value];
    if (Array.isArray(expected)) {
      it(`filter="${value}" matches Python AdvancedFilter`, () => {
        const result = filterDirectives(DIRECTIVES, { filter: value });
        expect(keysOf(result)).toEqual(expected);
      });
    }
  }

  it("blank filter is a no-op (keeps all)", () => {
    const result = filterDirectives(DIRECTIVES, { filter: "   " });
    expect(keysOf(result)).toEqual(GOLDEN.all);
  });

  // #6: an unparseable advanced filter must raise (mirrors Fava's
  // FilterParseError), NOT silently keep every entry — which would masquerade as
  // a filter that matched everything.
  for (const bad of ["(", "account:", "any(", "#a )"]) {
    it(`throws AdvancedFilterParseError on the illegal filter ${JSON.stringify(bad)}`, () => {
      expect(() => filterDirectives(DIRECTIVES, { filter: bad })).toThrow(
        AdvancedFilterParseError,
      );
    });
  }

  // w1/215: a bare word with a combining mark — every Hindi and Thai word,
  // Arabic with harakat, decomposed Latin — was refused "Illegal character".
  describe("bare words with combining marks", () => {
    const narrated = (narration: string): DirectiveJson =>
      ({
        type: "transaction",
        date: "2026-01-02",
        flag: "*",
        payee: null,
        narration,
        tags: [],
        links: [],
        postings: [],
      }) as unknown as DirectiveJson;
    const nfdEcole = "e\u0301cole";

    it.each(["हिंदी", "บัญชี", "مَطعم", nfdEcole, "Tie\u0302\u0301ng"])(
      "matches %p bare, as it does quoted",
      (word) => {
        const entry = narrated(`Lunch at ${word}`);
        const other = narrated("Something else");
        expect(filterDirectives([entry, other], { filter: word })).toEqual([
          entry,
        ]);
        expect(
          filterDirectives([entry, other], { filter: `"${word}"` }),
        ).toEqual([entry]);
      },
    );

    it.each(["#", "'"])("still refuses a stray %p", (bad) => {
      expect(() =>
        filterDirectives([narrated("x")], { filter: `a ${bad}` }),
      ).toThrow(AdvancedFilterParseError);
    });

    it("suggests quoting a letter-like character it still cannot take", () => {
      // A leading combining mark has no letter to attach to.
      expect(() =>
        filterDirectives([narrated("x")], { filter: "\u0301x" }),
      ).toThrow('quote the whole value, e.g. "\u0301x"');
    });
  });

  // w31-routine/162: punctuation in a bare word (`Amazon.com`, `AT&T`, the `!` flag)
  // was refused with no fix, and the hints that did exist quoted only the
  // character or the digits — `payee:"7"eleven` then parses as `payee:"7"`
  // AND a bare `eleven`, a different filter accepted without a word.
  describe("refusals quote the whole value they name", () => {
    const paid = (payee: string, narration = "x"): DirectiveJson =>
      ({
        type: "transaction",
        date: "2026-01-02",
        flag: "!",
        payee,
        narration,
        tags: [],
        links: [],
        postings: [],
      }) as unknown as DirectiveJson;
    const entries = [
      paid("ACME.CORP", "first"),
      paid("ACME.CORP", "second"),
      paid("AT&T"),
      paid("TRADER.JOES"),
      paid("7eleven", "3M.Co tape"),
      paid("other"),
    ];
    const refusal = (filter: string): string => {
      try {
        filterDirectives(entries, { filter });
      } catch (error) {
        expect(error).toBeInstanceOf(AdvancedFilterParseError);
        return (error as Error).message;
      }
      throw new Error(`${filter} was accepted`);
    };
    const matched = (filter: string): number =>
      filterDirectives(entries, { filter }).length;

    it.each([
      ["ACME.CORP", '"."', '"ACME.CORP"', 2],
      ["payee:TRADER.JOES", '"."', 'payee:"TRADER.JOES"', 1],
      ["narration:3M.Co", '"."', 'narration:"3M.Co"', 1],
      ["AT&T", '"&"', '"AT&T"', 1],
      ["flag:!", '"!"', 'flag:"!"', 6],
      ["Rent$", '"$"', '"Rent$"', 0],
      ["-AT&T", '"&"', '"AT&T"', 1],
      ["(ACME.CORP)", '"."', '"ACME.CORP"', 2],
      ["other,H&M", '"&"', '"H&M"', 0],
      ["account:Assets:Bank.X", '"."', 'account:"Assets:Bank.X"', 0],
      ["🍕", '"🍕"', '"🍕"', 0],
    ])(
      "refuses %p naming filter, with an example that runs",
      (filter, char, example, count) => {
        expect(refusal(filter)).toBe(
          `Illegal character ${char} in filter — quote the whole value, e.g. ${example}`,
        );
        expect(matched(example)).toBe(count);
      },
    );

    it("echoes a digit-led value whole, key outside the quotes", () => {
      expect(refusal("payee:7eleven")).toBe(
        'Unexpected 7 after "payee:" in filter — quote the whole value when it starts with a digit, e.g. payee:"7eleven"',
      );
      expect(matched('payee:"7eleven"')).toBe(1);
      expect(refusal("date:2026-01")).toMatch(/e\.g\. date:"2026-01"$/);
    });

    it("does not tell a comparison to quote its number", () => {
      for (const filter of ["amount>$5", ">$5"]) {
        expect(refusal(filter)).toBe(
          'Illegal character "$" in filter — a comparison takes a plain number, e.g. >100',
        );
      }
    });

    it("asks for a plain space instead of quoting a stray blank", () => {
      expect(refusal("Whole\u00a0Foods")).toBe(
        'Illegal character "\u00a0" in filter — separate terms with plain spaces',
      );
    });
  });

  // w31-routine/261: inside `any(...)`/`all(...)` the test runs against each
  // posting, which has no tags, links, payee or narration. A `#tag`, `^link`
  // or word there matched nothing, so `any(#travel)` answered "no entries",
  // `all(#travel)` every open and balance, and `-any(#travel)` everything —
  // a wrong answer, not a refusal. Fava 1.31 refuses them, and nested
  // quantifiers, with `Unexpected '#travel'` (`_FilterParser._atom`).
  describe("any(...) and all(...) take posting tests only", () => {
    const posting = (account: string, number: string): PostingJson =>
      ({
        account,
        units: { number, currency: "USD" },
        cost: null,
        price: null,
        flag: null,
        meta: {},
      }) as unknown as PostingJson;
    const txn = (
      narration: string,
      tags: string[],
      links: string[],
      postings: PostingJson[],
    ): DirectiveJson =>
      ({
        type: "transaction",
        date: "2026-01-02",
        flag: "*",
        payee: "Coffee Shop",
        narration,
        tags,
        links,
        postings,
      }) as unknown as DirectiveJson;
    const tripFood = txn(
      "trip lunch",
      ["travel"],
      ["inv-1"],
      [posting("Expenses:Food", "12"), posting("Assets:Cash", "-12")],
    );
    const homeFood = txn(
      "groceries",
      [],
      [],
      [posting("Expenses:Food", "40"), posting("Assets:Cash", "-40")],
    );
    const tripHotel = txn(
      "hotel",
      ["travel"],
      [],
      [posting("Expenses:Hotel", "90"), posting("Assets:Bank", "-90")],
    );
    const open = {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Cash",
      currencies: [],
      booking: null,
      meta: {},
    } as unknown as DirectiveJson;
    const entries = [open, tripFood, homeFood, tripHotel];
    const refusal = (filter: string): string => {
      try {
        filterDirectives(entries, { filter });
      } catch (error) {
        expect(error).toBeInstanceOf(AdvancedFilterParseError);
        return (error as Error).message;
      }
      throw new Error(`${filter} was accepted`);
    };
    const entryTerm = (term: string, quantifier: string, example: string) =>
      `Unexpected token ${term} inside ${quantifier}(...) in filter — ` +
      `tags, links and words test the entry, not a posting, so write ` +
      `${term} outside the parentheses, e.g. ${example}`;

    it.each([
      ["any(#travel)", "#travel", "any", "#travel any(account:Food)"],
      ["any(coffee)", "coffee", "any", "coffee any(account:Food)"],
      ["any(^inv-1)", "^inv-1", "any", "^inv-1 any(account:Food)"],
      [
        "any(account:Food #travel)",
        "#travel",
        "any",
        "#travel any(account:Food)",
      ],
      ["all(#travel)", "#travel", "all", "#travel all(account:Food)"],
      ['all("x")', '"x"', "all", '"x" all(account:Food)'],
      ["-any(#travel)", "#travel", "any", "#travel any(account:Food)"],
      [
        "any('coffee shop')",
        "'coffee shop'",
        "any",
        "'coffee shop' any(account:Food)",
      ],
      [
        "any(account:Food, #travel)",
        "#travel",
        "any",
        "#travel any(account:Food)",
      ],
      ["any(-#travel)", "#travel", "any", "#travel any(account:Food)"],
      ["any((^inv-1))", "^inv-1", "any", "^inv-1 any(account:Food)"],
    ])(
      "refuses %p with a fix that runs",
      (filter, term, quantifier, example) => {
        expect(refusal(filter)).toBe(entryTerm(term, quantifier, example));
        // The dashboard classifies the refusal by its prefix
        // (`dashboard/src/common/lib/errors/error-message.ts`).
        expect(refusal(filter)).toMatch(/^Unexpected token /);
        expect(() =>
          filterDirectives(entries, { filter: example }),
        ).not.toThrow();
      },
    );

    it("refuses a nested any(...) or all(...)", () => {
      expect(refusal("any(any(account:Cash))")).toBe(
        "Unexpected token any( inside any(...) in filter — any(...) and " +
          "all(...) cannot nest: put every posting test in one of them, " +
          "e.g. any(account:Cash)",
      );
      expect(refusal("all(account:Assets any(account:Cash))")).toMatch(
        /^Unexpected token any\( inside all\(\.\.\.\) in filter — /,
      );
      expect(refusal("any(-all(account:Cash))")).toMatch(
        /^Unexpected token all\( inside any\(\.\.\.\) in filter — /,
      );
    });

    it("the example's shape answers the question the filter meant", () => {
      expect(
        filterDirectives(entries, { filter: "#travel any(account:Food)" }),
      ).toEqual([tripFood]);
      expect(filterDirectives(entries, { filter: "-#travel" })).toEqual([
        open,
        homeFood,
      ]);
    });

    it.each([
      ["any(account:Food)", [tripFood, homeFood]],
      ["any(account:Food >20)", [homeFood]],
      ["any(-account:Cash)", [tripFood, homeFood, tripHotel]],
      ["any((account:Hotel, account:Bank))", [tripHotel]],
      [
        "all(account:Expenses, account:Assets)",
        [open, tripFood, homeFood, tripHotel],
      ],
      ["#travel any(account:Food), any(account:Hotel)", [tripFood, tripHotel]],
      ["any(account:Food) any(account:Cash)", [tripFood, homeFood]],
      ["(#travel) any(account:Food) ^inv-1 lunch", [tripFood]],
    ])("still reads the posting test %p", (filter, expected) => {
      expect(filterDirectives(entries, { filter })).toEqual(expected);
    });
  });

  // w31-routine/180: a word or `key:value` value is Fava's `Match`, a case-insensitive
  // regular expression searched anywhere, so a card processor's payee as a
  // bank import spells it (`SQ *COFFEE`) needs its `*` escaped. The served
  // `filter` description (backend-v2 `journal-filter-description.ts`) shows
  // `payee:"SQ \*COFFEE"`; these are its claims, run.
  describe("values are regular expressions", () => {
    const paid = (payee: string): DirectiveJson =>
      ({
        type: "transaction",
        date: "2026-08-30",
        flag: "*",
        payee,
        narration: "card",
        tags: [],
        links: [],
        postings: [],
      }) as unknown as DirectiveJson;
    const square = paid("SQ *COFFEE");
    const spaced = paid("SQ COFFEE");
    const roasters = paid("SQ *COFFEE ROASTERS");
    const amazon = paid("AMZN Mktp US*QA1");
    const dunkin = paid("Dunkin (Main St)");
    const cash = paid("Ca$h App");
    const said = paid('Say "hi" Cafe');
    const entries = [square, spaced, roasters, amazon, dunkin, cash, said];
    const found = (filter: string): DirectiveJson[] =>
      filterDirectives(entries, { filter });

    it("matches a literal `*` only when it is escaped", () => {
      expect(found('payee:"SQ \\*COFFEE"')).toEqual([square, roasters]);
      expect(found('"SQ \\*COFFEE"')).toEqual([square, roasters]);
      // Unescaped, `*` repeats the space before it: the payee as written is
      // missed and a different one is found.
      expect(found('payee:"SQ *COFFEE"')).toEqual([spaced]);
      expect(found('"SQ *COFFEE"')).toEqual([spaced]);
    });

    it("matches case-insensitively, as a substring unless anchored", () => {
      expect(found('payee:"sq \\*coffee"')).toEqual([square, roasters]);
      expect(found('payee:"^SQ \\*COFFEE$"')).toEqual([square]);
    });

    it.each([
      ["AMZN Mktp US*QA1", "AMZN Mktp US\\*QA1", amazon],
      ["Dunkin (Main St)", "Dunkin \\(Main St\\)", dunkin],
      ["Ca$h App", "Ca\\$h App", cash],
    ])("finds %p escaped but not as written", (payee, escaped, entry) => {
      expect(found(`payee:"${payee}"`)).toEqual([]);
      expect(found(`payee:"${escaped}"`)).toEqual([entry]);
    });

    it("carries a double quote inside single quotes", () => {
      expect(found(`payee:'Say "hi"'`)).toEqual([said]);
    });
  });

  // w31-routine/278: Fava compiles a value with Python's `re`, where `\b` and `\w`
  // know every script and `\A`/`\Z` are the text's ends. Read as JavaScript,
  // `"\bcafé\b"` found nothing, `"\bcaf\b"` found Café, and `"\ASalary"`
  // looked for the text "ASalary". The expected payees are what Fava 1.31's
  // AdvancedFilter and AccountFilter find on the same ledger.
  describe("values are read as Python's re reads them", () => {
    const entry = (
      payee: string,
      narration: string,
      account = "Expenses:Food",
    ): DirectiveJson =>
      ({
        type: "transaction",
        date: "2026-01-02",
        flag: "*",
        payee,
        narration,
        tags: [],
        links: [],
        postings: [
          { account, units: { number: "1", currency: "USD" } },
          { account: "Assets:Cash", units: { number: "-1", currency: "USD" } },
        ],
      }) as unknown as DirectiveJson;
    const ledger = [
      entry("Café Ünïcode", "flat white"),
      entry("Mamá", "family dinner"),
      entry("星巴克", "Latte"),
      entry("Crêpe", "lunch out"),
      entry("拿铁", "coffee to go"),
      entry("Employer", "Salary December", "Income:Job"),
      entry("Bakery", "almond croissant"),
      entry("AT&T", "phone bill", "Expenses:Phone"),
      // Python cannot compile `a{3,2}`, so Fava compares it as plain text.
      entry("SQ *COFFEE", "a{3,2}"),
    ];
    const payees = (opts: { account?: string; filter?: string }) =>
      filterDirectives(ledger, opts).map((directive) =>
        directive.type === "transaction" ? directive.payee : directive.type,
      );

    it.each([
      ['"\\bcafé\\b"', ["Café Ünïcode"]],
      ['payee:"\\bcafé\\b"', ["Café Ünïcode"]],
      ['"\\bcaf\\b"', []],
      ['"\\bmamá\\b"', ["Mamá"]],
      ['"\\bmam\\b"', []],
      ['"\\b星巴克\\b"', ["星巴克"]],
      ['"^\\w+$"', ["Mamá", "星巴克", "Crêpe", "拿铁", "Employer", "Bakery"]],
      ['"\\ASalary"', ["Employer"]],
      ['"croissant\\Z"', ["Bakery"]],
      ['"\\Bé"', ["Café Ünïcode"]],
      [
        '"^[^\\W\\d_]+$"',
        ["Mamá", "星巴克", "Crêpe", "拿铁", "Employer", "Bakery"],
      ],
      ['"(?#note)Latte"', ["星巴克"]],
      ['"(?x) L a t t e"', ["星巴克"]],
      ['"Lat{,2}e"', ["星巴克"]],
      ['"(?u)\\bcafé\\b"', ["Café Ünïcode"]],
      // Python 3.12 has no `(?<name>…)`: plain text, which no payee is.
      ['"(?<n>Mamá)"', []],
      ['"a{3,2}"', ["SQ *COFFEE"]],
      // Controls, found before and after.
      ["星巴克", ["星巴克"]],
      ['"^Salary"', ["Employer"]],
      ['"croissant$"', ["Bakery"]],
      ['"AT\\&T"', ["AT&T"]],
      ['payee:"SQ \\*COFFEE"', ["SQ *COFFEE"]],
    ])("filter %s finds what Fava 1.31 finds", (filter, expected) => {
      expect(payees({ filter })).toEqual(expected);
    });

    it("reads an account pattern the same way", () => {
      expect(payees({ account: "^Income:\\w+\\Z" })).toEqual(["Employer"]);
      expect(payees({ account: "^Expenses:\\w+$" })).toEqual([
        "Café Ünïcode",
        "Mamá",
        "星巴克",
        "Crêpe",
        "拿铁",
        "Bakery",
        "AT&T",
        "SQ *COFFEE",
      ]);
    });

    it("names the Account filter when its pattern uses an unsupported construct", () => {
      expect(() => payees({ account: "(?a)\\w" })).toThrow(
        "Account filter uses (?a), Python's ASCII-only mode",
      );
    });

    it.each([
      ['"(?a)\\w"', "Filter pattern uses (?a), Python's ASCII-only mode"],
      ['"(?-i:Latte)"', "Filter pattern uses (?-i:...)"],
      [
        '"\\N{LATIN SMALL LETTER E WITH ACUTE}"',
        "Filter pattern uses \\N{...}",
      ],
      ['"(?>Lat)te"', "Filter pattern uses an atomic group"],
      ['"Lat++e"', "Filter pattern uses a possessive repeat"],
      ['"(L)?(?(1)atte|x)"', "Filter pattern uses a conditional group"],
      ['"(a)?b\\1"', "Filter pattern refers back to a group"],
    ])(
      "refuses %s by name rather than matching other text",
      (filter, message) => {
        expect(() => payees({ filter })).toThrow(AdvancedFilterParseError);
        expect(() => payees({ filter })).toThrow(message);
      },
    );
  });

  it("matches tags and links carried by document directives", () => {
    const document: DirectiveJson = {
      type: "document",
      date: "2024-04-01",
      account: "Expenses:Food",
      path: "receipts/r1.pdf",
      tags: ["receipt"],
      links: ["invoice-1"],
    };

    expect(filterDirectives([document], { filter: "#receipt" })).toEqual([
      document,
    ]);
    expect(filterDirectives([document], { filter: "^invoice-1" })).toEqual([
      document,
    ]);
  });

  // w21/640: the mobile search sends a lone `#tag` as the exact tag, a
  // case-insensitive prefix of any one tag through `tags:`, or the text. The
  // `tags:` attribute reads the list as "a, b"; this pins the form it relies on.
  it("matches the search box's case-insensitive tag and link prefix", () => {
    const tagged = {
      type: "transaction",
      date: "2026-10-12",
      flag: "*",
      payee: "QA Ichiran",
      narration: "ramen",
      tags: ["Trip", "Japan2026"],
      links: ["receipt-abc"],
      postings: [],
    } as DirectiveJson;
    const other = {
      ...tagged,
      narration: "other",
      tags: ["nihon-japan"],
      links: [],
    } as DirectiveJson;
    const search = (filter: string) =>
      filterDirectives([tagged, other], { filter }).map((directive) =>
        directive.type === "transaction" ? directive.narration : "",
      );
    expect(search('#japan2026,tags:"(?:^|, )japan2026","#japan2026"')).toEqual([
      "ramen",
    ]);
    expect(search('#japan,tags:"(?:^|, )japan","#japan"')).toEqual(["ramen"]);
    expect(search('^receipt,links:"(?:^|, )receipt","\\^receipt"')).toEqual([
      "ramen",
    ]);
  });

  // w21/655: rustledger's note has no tags or links; the parse restores them.
  it("matches tags and links the parse restored on a note", () => {
    const note = {
      type: "note",
      date: "2024-02-01",
      account: "Assets:Cash",
      comment: "dispute filed",
      tags: ["dispute", "trip"],
      links: ["case-42"],
    } as DirectiveJson;

    for (const filter of ["#dispute", "#trip", "^case-42"]) {
      expect(filterDirectives([note], { filter })).toEqual([note]);
    }
    expect(filterDirectives([note], { filter: "#other" })).toEqual([]);
  });

  // w31-routine/416: Beancount 3's Note, like its Document and Transaction, has
  // `tags` and `links` attributes, so Fava 1.31's `tags:`/`links:` read them
  // (pushed tags included) and never the metadata. Expected sets are Fava's
  // `FilteredLedger` on the same text.
  it("matches the tags: and links: attributes of notes and documents as Fava does", () => {
    const own = {
      type: "note",
      date: "2026-08-30",
      account: "Assets:Cash",
      comment: "tagged note",
      tags: ["trip", "food"],
      links: ["case-1"],
    } as DirectiveJson;
    // Inside `pushtag #away`: the parse restored the pushed tag (w21/655).
    const pushed = {
      type: "note",
      date: "2026-08-31",
      account: "Assets:Cash",
      comment: "pushed note",
      tags: ["away"],
    } as DirectiveJson;
    // The attribute shadows a metadata key of the same name.
    const plain = {
      type: "note",
      date: "2026-09-01",
      account: "Assets:Cash",
      comment: "plain note",
      meta: { tags: "metatag" },
    } as DirectiveJson;
    const document = {
      type: "document",
      date: "2026-09-02",
      account: "Assets:Cash",
      path: "statements/2026-01.pdf",
      tags: ["trip"],
      links: ["case-1"],
    } as DirectiveJson;
    const bareDocument = {
      type: "document",
      date: "2026-09-03",
      account: "Assets:Cash",
      path: "statements/2026-01.pdf",
    } as DirectiveJson;
    const txn = {
      type: "transaction",
      date: "2026-09-04",
      flag: "*",
      narration: "tagged control",
      tags: ["trip"],
      links: ["case-1"],
      postings: [],
    } as DirectiveJson;
    const open = {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Cash",
    } as DirectiveJson;
    const all = [own, pushed, plain, document, bareDocument, txn, open];
    const kept = (filter: string) => filterDirectives(all, { filter });

    expect(kept("tags:trip")).toEqual([own, document, txn]);
    expect(kept("tags:away")).toEqual([pushed]);
    expect(kept("links:case-1")).toEqual([own, document, txn]);
    expect(kept("-tags:trip")).toEqual([pushed, plain, bareDocument, open]);
    expect(kept("-tags:away")).toEqual([
      own,
      plain,
      document,
      bareDocument,
      txn,
      open,
    ]);
    expect(kept("-links:case-1")).toEqual([pushed, plain, bareDocument, open]);
    expect(kept('tags:"^$"')).toEqual([plain, bareDocument]);
    expect(kept('links:"^$"')).toEqual([pushed, plain, bareDocument]);
    expect(kept("tags:metatag")).toEqual([]);
    expect(kept("tags:trip comment:note")).toEqual([own]);
  });

  it("does not expose Object prototype members as directive attributes", () => {
    expect(
      filterDirectives(DIRECTIVES, { filter: "constructor:native" }),
    ).toEqual([]);
  });

  // w23-routine/m2: a deliberate deviation from Fava, where bare `account:` sees
  // only directives that HAVE an account attribute and silently misses
  // every transaction. Here it also scans posting accounts, like the
  // top-level `account` param agents already use.
  it("matches account: against posting accounts as well as directive accounts", () => {
    const txn = {
      type: "transaction",
      date: "2024-05-01",
      flag: "*",
      payee: "Bank",
      narration: "deposit",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Bank:Checking",
          units: { number: "1", currency: "USD" },
        },
        { account: "Income:Salary", units: { number: "-1", currency: "USD" } },
      ],
    } as DirectiveJson;
    const open = {
      type: "open",
      date: "2024-01-01",
      account: "Assets:Bank:Checking",
      currencies: ["USD"],
    } as DirectiveJson;
    expect(
      filterDirectives([txn, open], { filter: "account:Checking" }),
    ).toEqual([txn, open]);
    expect(filterDirectives([txn, open], { filter: "account:Salary" })).toEqual(
      [txn],
    );
    expect(filterDirectives([txn, open], { filter: "account:Nope" })).toEqual(
      [],
    );
  });

  // w23-routine/m2/t002: Fava has no `tag`/`link` attribute on entries, so the
  // singular keys silently matched nothing; here they member-match each
  // entry's tags/links (case-insensitive, per member). Posting shapes carry
  // no tags/links, so matching is entry-level only.
  it("matches tag: and link: against entry tags and links", () => {
    const txn = {
      type: "transaction",
      date: "2024-05-01",
      flag: "*",
      payee: "",
      narration: "groceries",
      tags: ["qafilt", "Trip"],
      links: ["qal1nk"],
      postings: [],
    } as DirectiveJson;
    const document = {
      type: "document",
      date: "2024-04-01",
      account: "Expenses:Food",
      path: "receipts/r1.pdf",
      tags: ["receipt"],
      links: ["invoice-1"],
    } as DirectiveJson;
    const entries = [txn, document];
    expect(filterDirectives(entries, { filter: "tag:qafilt" })).toEqual([txn]);
    expect(filterDirectives(entries, { filter: "tag:QAFILT" })).toEqual([txn]);
    expect(filterDirectives(entries, { filter: "tag:trip" })).toEqual([txn]);
    expect(filterDirectives(entries, { filter: "tag:receipt" })).toEqual([
      document,
    ]);
    expect(filterDirectives(entries, { filter: "link:qal1nk" })).toEqual([txn]);
    expect(filterDirectives(entries, { filter: "link:invoice-1" })).toEqual([
      document,
    ]);
    expect(filterDirectives(entries, { filter: "tag:missing" })).toEqual([]);
    expect(filterDirectives(entries, { filter: "link:missing" })).toEqual([]);
  });

  // w23-routine/m2/t007: `tag:`/`link:` see the tags/links the parse restored on
  // notes, like `#tag`/`^link` do (w21/655).
  it("matches tag: and link: against a note's restored tags and links", () => {
    const note = {
      type: "note",
      date: "2024-02-01",
      account: "Assets:Cash",
      comment: "dispute filed",
      tags: ["dispute", "trip"],
      links: ["case-42"],
    } as DirectiveJson;
    expect(filterDirectives([note], { filter: "tag:trip" })).toEqual([note]);
    expect(filterDirectives([note], { filter: "link:case-42" })).toEqual([
      note,
    ]);
    expect(filterDirectives([note], { filter: "tag:other" })).toEqual([]);
  });

  // w23-routine/m2/t007: the singular keys apply a per-member Match
  // (case-insensitive substring regex), so anchors bind to one tag — unlike
  // the plural `tags:`, which sees the joined "a, b" list (w21/640).
  it("matches tag: per member, so anchors bind to one tag", () => {
    const txn = {
      type: "transaction",
      date: "2024-05-01",
      flag: "*",
      narration: "groceries",
      tags: ["trip", "japan2026"],
      links: [],
      postings: [],
    } as DirectiveJson;
    expect(filterDirectives([txn], { filter: "tag:rip" })).toEqual([txn]);
    expect(filterDirectives([txn], { filter: 'tag:"^trip$"' })).toEqual([txn]);
    expect(filterDirectives([txn], { filter: 'tag:"^rip$"' })).toEqual([]);
  });

  // w23-routine/m2/t002: a sigil after the colon is a syntax slip, not a bare
  // "Expected STRING, got TAG" lexer error.
  it("hints at the bare name when a sigil follows tag: or link:", () => {
    expect(() =>
      filterDirectives(DIRECTIVES, { filter: "tag:#qafilt" }),
    ).toThrow(/tag:qafilt/);
    expect(() =>
      filterDirectives(DIRECTIVES, { filter: "link:^qal1nk" }),
    ).toThrow(/link:qal1nk/);
  });

  // w23-routine/m2/t003: a full a:b:c path is expressible quoted; the grammar has
  // no escape sequences, so quoting is the only way to carry a colon.
  it("matches a quoted full account path", () => {
    const txn = {
      type: "transaction",
      date: "2024-05-01",
      flag: "*",
      narration: "deposit",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Bank:Checking",
          units: { number: "1", currency: "USD" },
        },
        { account: "Income:Salary", units: { number: "-1", currency: "USD" } },
      ],
    } as DirectiveJson;
    expect(
      filterDirectives([txn], { filter: 'account:"Assets:Bank:Checking"' }),
    ).toEqual([txn]);
    expect(
      filterDirectives([txn], { filter: "account:'Assets:Bank:Checking'" }),
    ).toEqual([txn]);
    expect(
      filterDirectives([txn], { filter: 'account:"Assets:Bank:Savings"' }),
    ).toEqual([]);
  });

  // w23-routine/m2/t003: an unquoted colon is a second lookup, not part of the
  // value — the refusal must say so and point at quoting.
  it("hints at quoting when an unquoted value carries a colon", () => {
    expect(() =>
      filterDirectives(DIRECTIVES, { filter: "account:Assets:Bank:Checking" }),
    ).toThrow(/quote/);
  });

  // w23-routine/m2/t003: malformed quotes refuse with a quote-specific error.
  it("refuses malformed quotes with a quote-specific error", () => {
    for (const bad of ['account:"Checking', "account:'Checking", 'tag:"a']) {
      expect(() => filterDirectives(DIRECTIVES, { filter: bad })).toThrow(
        /[Qq]uot/,
      );
    }
  });

  // w23-routine/m2/t005: a value starting with a digit lexes as NUMBER, which a
  // `key:` lookup cannot take — the refusal must point at quoting.
  // Quoted, the same value matches (dates, numeric names).
  it("hints at quoting when a colon value starts with a digit", () => {
    const dated = {
      type: "transaction",
      date: "2026-01-02",
      flag: "*",
      payee: "9lives",
      narration: "cat food",
      tags: [],
      links: [],
      postings: [],
    } as DirectiveJson;
    expect(filterDirectives([dated], { filter: 'date:"2026"' })).toEqual([
      dated,
    ]);
    expect(filterDirectives([dated], { filter: 'payee:"9lives"' })).toEqual([
      dated,
    ]);
    expect(() => filterDirectives(DIRECTIVES, { filter: "date:2026" })).toThrow(
      /date:"2026"/,
    );
  });

  it("accepts Unicode unquoted filter words", () => {
    const unicode: DirectiveJson[] = [
      {
        type: "transaction",
        date: "2024-04-01",
        flag: "*",
        payee: "Bäckerei",
        narration: "咖啡",
        tags: [],
        links: [],
        postings: [],
      },
    ];
    expect(filterDirectives(unicode, { filter: "Bäckerei" })).toEqual(unicode);
    expect(filterDirectives(unicode, { filter: "咖啡" })).toEqual(unicode);
  });

  // w21/569: the regex `i` flag never matches `i` against the Turkish `İ`.
  it("finds a payee with a Turkish dotted capital İ by its plain i", () => {
    const turkish = (payee: string): DirectiveJson => ({
      type: "transaction",
      date: "2024-04-01",
      flag: "*",
      payee,
      narration: "",
      tags: [],
      links: [],
      postings: [],
    });
    const isbank = turkish("İşBank ATM");
    const izmir = turkish("İZMİR Kahve");
    const other = turkish("Starbucks");
    const all = [isbank, izmir, other];
    expect(filterDirectives(all, { filter: "iş" })).toEqual([isbank]);
    expect(filterDirectives(all, { filter: "izmir" })).toEqual([izmir]);
    // A search typed with the dotted capital finds it too.
    expect(filterDirectives(all, { filter: "İş" })).toEqual([isbank]);
    // And the plain ASCII rule is untouched.
    expect(filterDirectives(all, { filter: "STAR" })).toEqual([other]);
  });

  // w31-routine/279: Python's re.IGNORECASE reads i, I, ı and İ as one letter, so a
  // Turkish name typed on another keyboard finds the bank's spelling. Each
  // answer is Fava 1.31's AdvancedFilter on the same ledger.
  it("finds a Turkish dotless ı by its plain i, and the other way round", () => {
    const entry = (payee: string, narration: string): DirectiveJson => ({
      type: "transaction",
      date: "2026-01-02",
      flag: "*",
      payee,
      narration,
      tags: [],
      links: [],
      postings: [],
    });
    const yapi = entry("Yapı Kredi", "Maaş yatırma");
    const fuel = entry("ISPARTA GIDA", "Akaryakıt");
    const all = [yapi, fuel];
    const found = (filter: string) => filterDirectives(all, { filter });
    expect(found('"yapi kredi"')).toEqual([yapi]);
    expect(found('payee:"yapi"')).toEqual([yapi]);
    expect(found('"yatirma"')).toEqual([yapi]);
    expect(found('"akaryakit"')).toEqual([fuel]);
    expect(found('"ısparta"')).toEqual([fuel]);
    // As written, the control.
    expect(found('"yapı kredi"')).toEqual([yapi]);
    // Escaped, and inside a range, the letter still reads as all four.
    expect(found('"yap\\u0131"')).toEqual([yapi]);
    expect(found('"[\\u0100-\\u017f]"')).toEqual(all);
    // To Python, ı is no character outside ASCII under IGNORECASE; only the
    // ş of "Maaş" is.
    expect(found('"[^\\x00-\\x7f]"')).toEqual([yapi]);
  });

  // w21/785: the Persian keyboard types ی and ک where Arabic keyboards and bank
  // exports write ي and ك; digits, harakat and the non-joiner vary too.
  it("finds Arabic-script text however its letters, digits and marks are written", () => {
    const entry = (payee: string, narration = ""): DirectiveJson => ({
      type: "transaction",
      date: "2026-10-20",
      flag: "*",
      payee,
      narration,
      tags: [],
      links: [],
      postings: [],
    });
    const zwnj = "\u200c";
    const pairs: [string, string][] = [
      ["کافی", "كافي شاپ"],
      ["كافي", "کافی شاپ"],
      ["۱۰۴۲", "Check 1042"],
      ["1042", "چک ۱۰۴۲"],
      ["١٠٤٢", "Check 1042"],
      [`می${zwnj}خرم`, "می خرم"],
      ["می\\s+خرم", `می${zwnj}خرم`],
      ["احمد", "أحمد"],
      ["أحمد", "احمد"],
      ["محمد", "مُحَمَّد"],
      ["مدرسه", "مدرسة"],
    ];
    const other = entry("Starbucks");
    for (const [search, payee] of pairs) {
      const found = entry(payee);
      expect([
        search,
        payee,
        filterDirectives([found, other], { filter: `"${search}"` }),
      ]).toEqual([search, payee, [found]]);
    }
    // Latin search is untouched, and a different word still misses.
    expect(filterDirectives([other], { filter: "STAR" })).toEqual([other]);
    expect(filterDirectives([entry("كافي شاپ")], { filter: '"قهوه"' })).toEqual(
      [],
    );
  });

  // w21/912: exports write full-width Latin and half-width katakana.
  it("finds full-width and half-width Japanese text by its ordinary form, both ways", () => {
    const entry = (payee: string): DirectiveJson => ({
      type: "transaction",
      date: "2026-10-20",
      flag: "*",
      payee,
      narration: "",
      tags: [],
      links: [],
      postings: [],
    });
    const other = entry("Starbucks");
    const pairs: [string, string][] = [
      ["amazon", "ＡＭＡＺＯＮ．ＣＯ．ＪＰ"],
      ["amazon\\.co\\.jp", "ＡＭＡＺＯＮ．ＣＯ．ＪＰ"],
      ["スターバックス", "ｽﾀｰﾊﾞｯｸｽ 渋谷"],
      ["abc", "ＡＢＣ"],
      ["ｽﾀｰﾊﾞｯｸｽ", "スターバックス渋谷"],
      ["ＡＢＣ", "abc"],
    ];
    for (const [search, payee] of pairs) {
      const found = entry(payee);
      expect([
        search,
        payee,
        filterDirectives([found, other], { filter: `"${search}"` }),
      ]).toEqual([search, payee, [found]]);
    }
  });

  // w23-routine/590: the width fold turned the brackets of "星巴克（国贸三期店）"
  // into a group, so a filter that named the payee as written found nothing.
  describe("a full-width sign in a pattern", () => {
    const entry = (
      payee: string,
      account = "Expenses:Food",
    ): DirectiveJson => ({
      type: "transaction",
      date: "2026-10-20",
      flag: "*",
      payee,
      narration: "",
      tags: [],
      links: [],
      postings: [{ account }],
    });
    const found = (filter: string, ...payees: string[]): string[] =>
      filterDirectives(
        payees.map((payee) => entry(payee)),
        { filter },
      ).map((directive) => (directive as { payee: string }).payee);

    it.each([..."（）［］｛｝＊＋？｜＾＄．＼－，＃＂"])(
      "reads %s as text, escaped or not, anchored or not",
      (sign) => {
        const payee = `国贸${sign}店`;
        const others = ["国贸店", "国贸x店", "国", "店"];
        for (const filter of [
          `payee:"${payee}"`,
          `payee:"^\\s*(?:${payee})\\s*$"`,
          `payee:"^\\s*(?:国贸\\${sign}店)\\s*$"`,
          `payee:"^国贸[${sign}]店$"`,
          `payee:"^国贸[a\\${sign}]店$"`,
          `"${payee}"`,
        ]) {
          expect([filter, found(filter, payee, ...others)]).toEqual([
            filter,
            [payee],
          ]);
        }
      },
    );

    it("finds a payee whose full-width signs would make one construct", () => {
      for (const payee of [
        "星巴克（国贸三期店）",
        "店｛3｝",
        "店［a－z］",
        "店｛1，3｝",
        "＼d（？：店）",
      ]) {
        expect(found(`payee:"^${payee}$"`, payee, "星巴克国贸三期店")).toEqual([
          payee,
        ]);
      }
    });

    it("matches the ordinary sign, and the ordinary sign matches it", () => {
      const both = ["A（B）", "A(B)"];
      expect(found('payee:"^A（B）$"', ...both, "AB")).toEqual(both);
      expect(found('payee:"^A\\(B\\)$"', ...both, "AB")).toEqual(both);
    });

    it("leaves ordinary syntax and full-width letters and digits as they were", () => {
      const payees = ["AB", "A（B）", "Ａ３"];
      expect(found('payee:"^A(B)$"', ...payees)).toEqual(["AB"]);
      expect(found('payee:"^Ａ[０-９]$"', ...payees)).toEqual(["Ａ３"]);
    });

    it("is plain text beside a pattern Python cannot compile", () => {
      expect(found('payee:"*（B）"', "*(B)", "B")).toEqual(["*(B)"]);
    });

    it("finds an account by its own name in the filter's account key", () => {
      const lunch = entry("x", "Expenses:外食（昼）");
      const filter = 'any(account:"^Expenses:外食（昼）$")';
      expect(filterDirectives([lunch, entry("y")], { filter })).toEqual([
        lunch,
      ]);
    });
  });

  // w23-routine/429: a bank export or a Mac writes "Café" decomposed ("Cafe" +
  // U+0301), a phone composes it (U+00E9). `cafe` matched the decomposed
  // spelling's base letters and none of the composed ones, so a search for it
  // listed one of five identical-looking entries.
  it("finds a composed and a decomposed payee together or not at all", () => {
    const entry = (payee: string): DirectiveJson => ({
      type: "transaction",
      date: "2026-11-28",
      flag: "*",
      payee,
      narration: "",
      tags: [],
      links: [],
      postings: [],
    });
    const composed = entry("Café");
    const decomposed = entry("Café");
    const capital = entry("CAFÉ ");
    const other = entry("Starbucks");
    const cafes = [composed, decomposed, capital];
    const found = (filter: string) =>
      filterDirectives([...cafes, other], { filter });
    for (const filter of ["cafe", '"cafe"', 'payee:"cafe"', '"cafe$"']) {
      expect([filter, found(filter)]).toEqual([filter, []]);
    }
    for (const filter of [
      "café",
      "café",
      '"café"',
      '"café"',
      'payee:"CAFÉ"',
      '"caf"',
      // One letter to a pattern, however it was written.
      '"^caf.\\s*$"',
    ]) {
      expect([filter, found(filter)]).toEqual([filter, cafes]);
    }
  });

  // The account filter is not a text search: the engine keeps the composed
  // and decomposed spellings as two accounts (w21/256), and the dashboard's
  // and mobile's copies of this filter compare them as written.
  it("keeps a composed and a decomposed account apart in the account filter", () => {
    const paid = (account: string): DirectiveJson => ({
      type: "transaction",
      date: "2026-11-28",
      flag: "*",
      payee: "Lunch",
      narration: "",
      tags: [],
      links: [],
      postings: [{ account, units: { number: "5", currency: "USD" } }],
    });
    const composed = paid("Expenses:Café");
    const decomposed = paid("Expenses:Café");
    const both = [composed, decomposed];
    expect(filterDirectives(both, { account: "Expenses:Café" })).toEqual([
      composed,
    ]);
    expect(filterDirectives(both, { account: "Café" })).toEqual([decomposed]);
    expect(filterDirectives(both, { account: "^Expenses:Café$" })).toEqual([
      composed,
    ]);
  });

  // Python's `casefold`, which `bea`'s account filter folds with, spells ß
  // and the capital sharp S as "ss", so `strasse` names the same component as
  // `Straße` and `STRAẞE` there. The plain run matcher folded with neither,
  // so no spelling of one found the other here.
  it("reads ß and ẞ as ss in a plain account filter, as bea's casefold does", () => {
    const paid = (account: string): DirectiveJson => ({
      type: "transaction",
      date: "2026-11-28",
      flag: "*",
      payee: "Lunch",
      narration: "",
      tags: [],
      links: [],
      postings: [{ account, units: { number: "5", currency: "USD" } }],
    });
    const small = paid("Assets:Straße:Cash");
    const capital = paid("Assets:STRAẞE:Cash");
    const plain = paid("Assets:Strasse:Cash");
    expect(filterDirectives([small], { account: "strasse" })).toEqual([small]);
    expect(filterDirectives([small], { account: "straße" })).toEqual([small]);
    expect(filterDirectives([capital], { account: "strasse" })).toEqual([
      capital,
    ]);
    expect(filterDirectives([capital], { account: "straße" })).toEqual([
      capital,
    ]);
    expect(filterDirectives([plain], { account: "straße" })).toEqual([plain]);
    expect(filterDirectives([plain], { account: "STRAẞE" })).toEqual([plain]);
  });

  it("compares only Amount-shaped metadata values", () => {
    const primitiveMeta = {
      type: "note",
      date: "2024-04-01",
      account: "Assets:Cash",
      comment: "primitive",
      meta: { shares: "100" },
    } as DirectiveJson;
    const amountMeta = {
      ...primitiveMeta,
      comment: "amount",
      meta: { shares: { number: "100", currency: "HOOL" } },
    } as DirectiveJson;
    expect(
      filterDirectives([primitiveMeta, amountMeta], { filter: "shares>50" }),
    ).toEqual([amountMeta]);
  });

  it("matches the full duck-typed directive attributes used by Fava", () => {
    const pending: DirectiveJson = {
      type: "transaction",
      date: "2024-04-02",
      flag: "P",
      payee: "Cafe",
      narration: "Pending lunch",
      tags: [],
      links: [],
      // An actual tuple attribute takes precedence over same-named metadata.
      meta: { flag: "metadata-value" },
      postings: [
        {
          account: "Expenses:Food",
          units: { number: "12.50", currency: "USD" },
          flag: "P",
        },
      ],
    };
    const balance: DirectiveJson = {
      type: "balance",
      date: "2024-04-03",
      account: "Assets:Cash",
      amount: { number: "20", currency: "USD" },
    };
    const event: DirectiveJson = {
      type: "event",
      date: "2024-04-04",
      event_type: "location",
      value: "Paris",
    };

    expect(
      filterDirectives([pending, balance, event], { filter: "flag:P" }),
    ).toEqual([pending]);
    expect(
      filterDirectives([pending, balance, event], {
        filter: "flag:metadata-value",
      }),
    ).toEqual([]);
    expect(
      filterDirectives([pending, balance, event], { filter: "amount>10" }),
    ).toEqual([balance]);
    expect(
      filterDirectives([pending, balance, event], { filter: "type:location" }),
    ).toEqual([event]);
    expect(
      filterDirectives([pending, balance, event], { filter: "any(flag:P)" }),
    ).toEqual([pending]);
  });
});

describe("filterDirectives — TimeFilter (date-range) parity", () => {
  for (const value of Object.keys(GOLDEN.time)) {
    it(`time="${value}" keeps entries in the Python-parsed range`, () => {
      const result = filterDirectives(DIRECTIVES, { time: value });
      expect(keysOf(result)).toEqual(GOLDEN.time[value].keys);
    });
  }

  it("throws TimeFilterParseError on an unparseable time string", () => {
    expect(() => filterDirectives(DIRECTIVES, { time: "garbage" })).toThrow(
      TimeFilterParseError,
    );
  });

  // w1/216: the refusal named neither the argument nor a form it takes. The
  // prefix stays, since the dashboard maps it to its own words.
  it("names time and the forms it takes, keeping the prefix", () => {
    expect(() => filterDirectives(DIRECTIVES, { time: "last year" })).toThrow(
      /^Failed to parse date: last year — time takes .* 2016-Q1, 2016-01 .* 2016-01 - 2016-03$/,
    );
  });

  it.each(["2016-12 - 2016-01", "2017 - 2016", "2016-01-31 - 2016-01-01"])(
    "explains why the Time range %s is refused",
    (time) => {
      expect(() => filterDirectives(DIRECTIVES, { time })).toThrow(
        `Failed to parse date: ${time} — the range ends before it begins. Put the earlier period first`,
      );
    },
  );

  it.each([
    ["2016-02-30", "day is out of range for month"],
    ["2016-13", "month must be in 1..12"],
    ["2016-W53", "Invalid week: 53"],
    ["2016-Q5", "time takes a year"],
    ["(", "time takes a year"],
    ["2017 - 2016 - 2015", "time takes a year"],
  ])("explains an invalid Time expression %s", (time, explanation) => {
    expect(() => filterDirectives(DIRECTIVES, { time })).toThrow(
      `Failed to parse date: ${time} — ${explanation}`,
    );
  });
});

describe("parseDateRange — util/date.parse_date parity", () => {
  for (const value of Object.keys(GOLDEN.parse_date)) {
    const [begin, end] = GOLDEN.parse_date[value];
    it(`parse_date(${JSON.stringify(value)})`, () => {
      if (begin === null || end === null) {
        expect(() => parseDateRange(value)).toThrow(TimeFilterParseError);
      } else {
        expect(parseDateRange(value)).toEqual({ begin, end });
      }
    });
  }

  it.each([
    "0000",
    "2024-00",
    "2024-13",
    "2024-99",
    "2023-02-29",
    "2024-02-30",
    "2024-02-31",
    "2024-W00",
    "2021-W53",
    "2024-W99",
    "2024 to 2023",
  ])("rejects impossible or reversed date range %s", (value) => {
    expect(() => parseDateRange(value)).toThrow(TimeFilterParseError);
  });

  it("accepts leap days and the 53rd ISO week only when they exist", () => {
    expect(parseDateRange("2024-02-29")).toEqual({
      begin: "2024-02-29",
      end: "2024-03-01",
    });
    expect(parseDateRange("2020-W53")).toEqual({
      begin: "2020-12-28",
      end: "2021-01-04",
    });
  });
});

// w21/674: the mobile balance surfaces count entries through today with
// `0001 - <today>`, so a later-dated entry stays out of a balance read.
describe("parseDateRange — a range through a day", () => {
  it("ends after the named day and begins at the earliest year", () => {
    expect(parseDateRange("0001 - 2026-10-22")).toEqual({
      begin: "0001-01-01",
      end: "2026-10-23",
    });
  });

  it("carries across a month and year end", () => {
    expect(parseDateRange("0001 - 2026-12-31")).toEqual({
      begin: "0001-01-01",
      end: "2027-01-01",
    });
  });
});

// w23-routine/480: a balance series reads through a last day the caller names.
describe("parseTimeWindow — whether the end names a day", () => {
  const endsOnDay = (time: string) =>
    parseTimeWindow(time, undefined, "2026-12-24").endsOnDay;

  it.each([
    "2026-12-25",
    "2026-12-01 - 2026-12-25",
    "2026-12-01 to 2026-12-31",
    "2026 - 2026-12-25",
    "day",
    "month - day+1",
    "(month)-25",
  ])("does in %s", (time) => expect(endsOnDay(time)).toBe(true));

  it.each([
    "2026",
    "2026-12",
    "2026-Q4",
    "2026-W52",
    "FY2026",
    "month",
    "2026-12-01 - 2026-12",
  ])("does not in %s", (time) => expect(endsOnDay(time)).toBe(false));
});

describe("filterDirectives — composition (account + filter + time)", () => {
  it("applies account, then filter, then time in order", () => {
    // #income transactions in 2024 touching Assets → only the Jan 2024 salary
    // and the March 2024 bonus are #income; time=2024 keeps both.
    const result = filterDirectives(DIRECTIVES, {
      account: "Assets",
      filter: "#income",
      time: "2024",
    });
    const keys = keysOf(result);
    expect(keys).toContain(
      "transaction|2024-01-10|Salary January|Assets:Checking",
    );
    expect(keys).toContain("transaction|2024-03-01|Q1 bonus|Assets:Savings");
    // 2023 #income salary is excluded by time=2024.
    expect(keys).not.toContain(
      "transaction|2023-06-15|Salary June|Assets:Checking",
    );
  });

  it("empty opts returns the input unchanged", () => {
    expect(filterDirectives(DIRECTIVES, {})).toBe(DIRECTIVES);
  });
});

describe("parseDateRange — relative variables + fiscal year end", () => {
  it("substitutes 'year' against the provided today", () => {
    expect(parseDateRange("year", undefined, "2024-06-15")).toEqual({
      begin: "2024-01-01",
      end: "2025-01-01",
    });
  });

  it("substitutes 'year-1' (previous year)", () => {
    expect(parseDateRange("year-1", undefined, "2024-06-15")).toEqual({
      begin: "2023-01-01",
      end: "2024-01-01",
    });
  });

  it("substitutes 'month' against the provided today", () => {
    expect(parseDateRange("month", undefined, "2024-06-15")).toEqual({
      begin: "2024-06-01",
      end: "2024-07-01",
    });
  });

  it("honors a non-default fiscal_year_end for FY ranges", () => {
    // FYE 06-30: FY2024 runs 2023-07-01 .. 2024-07-01.
    expect(parseDateRange("FY2024", "06-30")).toEqual({
      begin: "2023-07-01",
      end: "2024-07-01",
    });
  });

  it("preserves Fava's cross-year fiscal month offset", () => {
    // Fava accepts month 15 as March in the following year.
    expect(parseDateRange("FY2024", "15-31")).toEqual({
      begin: "2024-04-01",
      end: "2025-04-01",
    });
  });

  it("keeps the calendar year for a month outside 1-24 (Fava 1.31, w31-routine/211)", () => {
    // `FiscalYearEnd.__init__` refuses the month, so the option keeps its
    // default: `00-31` no longer moves FY2026 to 2025 nor `99-31` to
    // 2033-04-01, and the relative fiscal terms are calendar years too.
    for (const fye of ["00-31", "25-31", "99-31"]) {
      expect(parseDateRange("FY2026", fye)).toEqual({
        begin: "2026-01-01",
        end: "2027-01-01",
      });
      expect(parseDateRange("FY2026-Q2", fye)).toEqual({
        begin: "2026-04-01",
        end: "2026-07-01",
      });
      expect(parseDateRange("fiscal_year", fye, "2026-06-15")).toEqual({
        begin: "2026-01-01",
        end: "2027-01-01",
      });
    }
  });

  it("numbers today's fiscal year under a year end in the next calendar year", () => {
    // `15-31`: 2026-01-15 is in FY2025 (2025-04-01 .. 2026-04-01); `24-31`:
    // every 2026 day is in FY2025 (2026-01-01 .. 2027-01-01).
    expect(parseDateRange("fiscal_year", "15-31", "2026-01-15")).toEqual({
      begin: "2025-04-01",
      end: "2026-04-01",
    });
    expect(parseDateRange("fiscal_year", "15-31", "2026-04-01")).toEqual({
      begin: "2026-04-01",
      end: "2027-04-01",
    });
    expect(parseDateRange("fiscal_year", "24-31", "2026-05-01")).toEqual({
      begin: "2026-01-01",
      end: "2027-01-01",
    });
    expect(parseDateRange("FY2025", "24-31")).toEqual({
      begin: "2026-01-01",
      end: "2027-01-01",
    });
  });
});

describe("parseDateRange — fiscal_quarter substitution (util/date parity)", () => {
  // Fava: quarter = (target.month - fye.month_of_year - 1) // 3 % 4 + 1.
  // With the default FYE 12-31 fiscal quarters ARE calendar quarters, so every
  // month of 2024 must resolve to its calendar quarter's [begin, end) range.
  const CALENDAR_QUARTER_RANGES: Record<
    number,
    { begin: string; end: string }
  > = {
    1: { begin: "2024-01-01", end: "2024-04-01" },
    2: { begin: "2024-04-01", end: "2024-07-01" },
    3: { begin: "2024-07-01", end: "2024-10-01" },
    4: { begin: "2024-10-01", end: "2025-01-01" },
  };

  for (let month = 1; month <= 12; month += 1) {
    const quarter = Math.floor((month - 1) / 3) + 1;
    const today = `2024-${String(month).padStart(2, "0")}-15`;
    it(`default FYE 12-31: today=${today} resolves to calendar Q${quarter}`, () => {
      expect(parseDateRange("fiscal_quarter", undefined, today)).toEqual(
        CALENDAR_QUARTER_RANGES[quarter],
      );
    });
  }

  // FYE 06-30: the fiscal year starts in July, so FY2025-Q1 = Jul–Sep 2024,
  // Q2 = Oct–Dec 2024, Q3 = Jan–Mar 2025 (i.e. FY2024-Q3 for early 2024), and
  // Q4 = Apr–Jun. Spot-check one month from each fiscal quarter plus both
  // boundary months (July = first month of the FY, June = last).
  const FYE_JUN30_CASES: Array<{
    today: string;
    label: string;
    begin: string;
    end: string;
  }> = [
    // FY2025-Q1 (Jul–Sep 2024)
    {
      today: "2024-07-15",
      label: "FY2025-Q1",
      begin: "2024-07-01",
      end: "2024-10-01",
    },
    {
      today: "2024-08-15",
      label: "FY2025-Q1",
      begin: "2024-07-01",
      end: "2024-10-01",
    },
    {
      today: "2024-09-15",
      label: "FY2025-Q1",
      begin: "2024-07-01",
      end: "2024-10-01",
    },
    // FY2025-Q2 (Oct–Dec 2024)
    {
      today: "2024-11-15",
      label: "FY2025-Q2",
      begin: "2024-10-01",
      end: "2025-01-01",
    },
    // FY2024-Q3 (Jan–Mar 2024)
    {
      today: "2024-01-15",
      label: "FY2024-Q3",
      begin: "2024-01-01",
      end: "2024-04-01",
    },
    // FY2024-Q4 (Apr–Jun 2024), including the FY's final month.
    {
      today: "2024-04-15",
      label: "FY2024-Q4",
      begin: "2024-04-01",
      end: "2024-07-01",
    },
    {
      today: "2024-06-15",
      label: "FY2024-Q4",
      begin: "2024-04-01",
      end: "2024-07-01",
    },
  ];

  for (const { today, label, begin, end } of FYE_JUN30_CASES) {
    it(`FYE 06-30: today=${today} resolves to ${label}`, () => {
      expect(parseDateRange("fiscal_quarter", "06-30", today)).toEqual({
        begin,
        end,
      });
    });
  }

  it("applies a -1 offset across the fiscal-year boundary (default FYE)", () => {
    // Jan 2024 minus one quarter → Oct 2023 → FY2023-Q4.
    expect(parseDateRange("fiscal_quarter-1", undefined, "2024-01-15")).toEqual(
      { begin: "2023-10-01", end: "2024-01-01" },
    );
  });

  it("applies a +1 offset across the fiscal-year boundary (default FYE)", () => {
    // Dec 2024 plus one quarter → Mar 2025 → FY2025-Q1.
    expect(parseDateRange("fiscal_quarter+1", undefined, "2024-12-15")).toEqual(
      { begin: "2025-01-01", end: "2025-04-01" },
    );
  });

  it("refuses when the fiscal year end does not fall on a month boundary", () => {
    // Fava raises FyeHasNoQuartersError for e.g. FYE 02-15; we surface it as a
    // TimeFilterParseError.
    expect(() =>
      parseDateRange("fiscal_quarter", "02-15", "2024-06-15"),
    ).toThrow(TimeFilterParseError);
    expect(() => parseDateRange("FY2024-Q1", "02-15")).toThrow(
      TimeFilterParseError,
    );
  });
});

describe("parseDateRange — early years (w5/936)", () => {
  // Fava 1.31 reads four digits after a variable as a year, never as an
  // offset (w31-routine/221), so years before 1000 are named directly. Mirror of
  // `cli/tests/test_report_early_year_periods.py`.
  it.each([
    ["0999", "0999-01-01", "1000-01-01"],
    ["0001", "0001-01-01", "0002-01-01"],
    ["FY0999", "0999-01-01", "1000-01-01"],
    ["0999-Q2", "0999-04-01", "0999-07-01"],
    ["0999-06", "0999-06-01", "0999-07-01"],
    ["FY0999-Q2", "0999-04-01", "0999-07-01"],
    ["0999-W24", "0999-06-10", "0999-06-17"],
  ])("'%s' is %s to %s", (value, begin, end) => {
    expect(parseDateRange(value, undefined, "2026-06-15")).toEqual({
      begin,
      end,
    });
  });

  it("refuses year zero", () => {
    expect(() => parseDateRange("0000", undefined, "2026-06-15")).toThrow(
      TimeFilterParseError,
    );
    expect(() => parseDateRange("FY0000", undefined, "2026-06-15")).toThrow(
      TimeFilterParseError,
    );
  });
});

describe("parseDateRange — leap-day parity with fava/util/date (w5/966)", () => {
  // `02-28` is February's last day, so leap day is still in the fiscal year
  // that ends on it. Mirror of `cli/tests/test_fiscal_year_leap_day.py`.
  it("keeps leap day in the February fiscal year that ends on it", () => {
    expect(parseDateRange("fiscal_year", "02-28", "2024-02-29")).toEqual({
      begin: "2023-03-01",
      end: "2024-03-01",
    });
  });

  it("advances to the next fiscal year on March 1", () => {
    expect(parseDateRange("fiscal_year", "02-28", "2024-03-01")).toEqual({
      begin: "2024-03-01",
      end: "2025-03-01",
    });
  });

  it("applies offsets to the corrected leap-day base", () => {
    expect(parseDateRange("fiscal_year-1", "02-28", "2024-02-29")).toEqual({
      begin: "2022-03-01",
      end: "2023-03-01",
    });
    expect(parseDateRange("fiscal_year+1", "02-28", "2024-02-29")).toEqual({
      begin: "2024-03-01",
      end: "2025-03-01",
    });
  });

  it("keeps leap day for a cross-year fiscal month offset too", () => {
    // Fava accepts month 14 as February of the following year.
    expect(parseDateRange("fiscal_year", "14-28", "2024-02-29")).toEqual(
      parseDateRange("FY2023", "14-28"),
    );
    expect(parseDateRange("FY2023", "14-28")).toEqual({
      begin: "2023-03-01",
      end: "2024-03-01",
    });
  });
});

// w31-routine/221: the hosted parser was a port of the regex grammar Fava replaced in
// 1.31. It took any number of digits as an offset, so `month-2027-03` (this
// month through March 2027) read as the single day 1858-01-03, and it
// refused `2026-3`, `month - 1` and `(year)-3`, which Fava 1.31 reads.
describe("parseDateRange — Fava 1.31 date expressions (w31-routine/221)", () => {
  const TODAY = "2026-12-01";

  it.each([
    // Once read as a period thousands of months or days back.
    ["month-2027-03", "2026-12-01", "2027-04-01"],
    ["month-2027", "2026-12-01", "2028-01-01"],
    ["day-2027", "2026-12-01", "2028-01-01"],
    // Once refused.
    ["year-2027", "2026-01-01", "2028-01-01"],
    ["quarter-2027-q2", "2026-10-01", "2027-07-01"],
    ["week-2027-w05", "2026-11-30", "2027-02-08"],
    ["day-2026-12-31", "2026-12-01", "2027-01-01"],
    ["month-2027-03-15", "2026-12-01", "2027-03-16"],
    ["2026-3", "2026-03-01", "2026-04-01"],
    ["2026-3-5", "2026-03-05", "2026-03-06"],
    ["2026-03-5", "2026-03-05", "2026-03-06"],
    ["month - 1", "2026-11-01", "2026-12-01"],
    ["month -1", "2026-11-01", "2026-12-01"],
    ["year +1", "2027-01-01", "2028-01-01"],
    ["( month )", "2026-12-01", "2027-01-01"],
    ["(year)-3", "2026-03-01", "2026-04-01"],
    ["(year+3)-3-3", "2029-03-03", "2029-03-04"],
    ["(month)-013", "2026-12-13", "2026-12-14"],
    // An end past 9999 stops at 9999-12-31, as Fava's `get_next` does.
    ["9999", "9999-01-01", "9999-12-31"],
    ["9999-12", "9999-12-01", "9999-12-31"],
    // Unchanged.
    ["2026-12 - 2027-03", "2026-12-01", "2027-04-01"],
    ["month-1", "2026-11-01", "2026-12-01"],
    ["(month)-10", "2026-12-10", "2026-12-11"],
    ["FY2026", "2026-01-01", "2027-01-01"],
  ])("'%s' is %s to %s", (value, begin, end) => {
    expect(parseDateRange(value, "12-31", TODAY)).toEqual({ begin, end });
  });

  it("reads a range from this month through March without an error", () => {
    const march = filterDirectives(
      [
        { ...DIRECTIVES[0], date: "2026-12-15" },
        { ...DIRECTIVES[0], date: "2027-03-31" },
        { ...DIRECTIVES[0], date: "2027-04-01" },
      ] as DirectiveJson[],
      { time: "month-2027-03", today: TODAY },
    );
    expect(march.map((directive) => directive.date)).toEqual([
      "2026-12-15",
      "2027-03-31",
    ]);
  });

  it.each([
    ["fiscal_quarter-2027", "03-31", "2026-10-01", "2028-01-01"],
    ["fiscal_year-2028", "06-30", "2026-07-01", "2029-01-01"],
    ["(fiscal_year)-q2", "06-30", "2026-10-01", "2027-01-01"],
    ["FY2027-Q4", "03-31", "2027-01-01", "2027-04-01"],
  ])("'%s' under %s is %s to %s", (value, fye, begin, end) => {
    expect(parseDateRange(value, fye, TODAY)).toEqual({ begin, end });
  });

  it.each([
    "2026-02-30",
    "2026-W99",
    "FY2026-Q5",
    "2027 - 2026",
    // Four digits after a variable start a range: here a reversed one.
    "year-1027",
    "week+1000",
    "2026-1-1 - 2025",
    "month-1-32",
    "2026-q1-3",
    "2026 - 2027 - 2028",
    "monthly",
  ])("refuses '%s' as Fava does", (value) => {
    expect(() => parseDateRange(value, "12-31", TODAY)).toThrow(
      TimeFilterParseError,
    );
  });

  it("keeps `to` as a range separator, which Fava 1.31 dropped", () => {
    expect(parseDateRange("2026 to 2027", "12-31", TODAY)).toEqual({
      begin: "2026-01-01",
      end: "2028-01-01",
    });
    expect(parseDateRange("month TO 2027-3", "12-31", TODAY)).toEqual({
      begin: "2026-12-01",
      end: "2027-04-01",
    });
    expect(() => parseDateRange("2026 to 3", "12-31", TODAY)).toThrow(
      TimeFilterParseError,
    );
  });

  it("names the relative forms in its refusal", () => {
    expect(() =>
      filterDirectives(DIRECTIVES, { time: "last month", today: TODAY }),
    ).toThrow(/^Failed to parse date: last month — .* month-1 .*\(month\)-10/);
  });

  // 2,100 expressions across fiscal year ends 12-31, 03-31 and 06-30, with
  // Fava 1.31's answer to each (`fava-date-expressions.golden.json`).
  const corpus = favaDateGolden as unknown as {
    cases: Array<[string, string, string, string | null, string | null]>;
  };

  it("answers every expression of the corpus as Fava 1.31 does", () => {
    expect(corpus.cases.length).toBeGreaterThanOrEqual(2000);
    const differences = corpus.cases.filter(
      ([value, fye, today, begin, end]) => {
        let range;
        try {
          range = parseDateRange(value, fye, today);
        } catch (error) {
          if (!(error instanceof TimeFilterParseError)) throw error;
          return begin !== null;
        }
        if (begin === null && /fy0001\s*-\s*q/i.test(value)) {
          // The quarter of a fiscal year that starts in year 0 (w5/932).
          return !range.begin.startsWith("0001-");
        }
        const expected = begin === null ? undefined : { begin, end };
        return JSON.stringify(range) !== JSON.stringify(expected);
      },
    );
    expect(differences).toEqual([]);
  });

  it("answers a quarter of a fiscal year that starts in year 0 (w5/932)", () => {
    expect(parseDateRange("FY0001-Q3", "06-30", TODAY)).toEqual({
      begin: "0001-01-01",
      end: "0001-04-01",
    });
    expect(() => parseDateRange("FY0001-Q1", "06-30", TODAY)).toThrow(
      TimeFilterParseError,
    );
    expect(() => parseDateRange("FY0001", "06-30", TODAY)).toThrow(
      TimeFilterParseError,
    );
    expect(parseDateRange("FY0001", "12-31", TODAY)).toEqual({
      begin: "0001-01-01",
      end: "0002-01-01",
    });
  });
});

// w31-routine/490 audit: amount filters must not throw BigNumber errors on
// postings whose units the engine left empty (unfilled).
describe("filterDirectives — amount comparisons on unfilled postings (w31-routine/490)", () => {
  it("does not throw when filtering by amount over a posting with unfilled units", () => {
    const unfilled: DirectiveJson[] = [
      {
        type: "transaction",
        date: "2026-08-21",
        flag: "*",
        narration: "buy",
        tags: [],
        links: [],
        postings: [
          { account: "Assets:Broker", units: { number: "", currency: "QACT" } },
          {
            account: "Assets:Cash",
            units: { number: "-5.00", currency: "USD" },
          },
        ],
      },
      {
        type: "transaction",
        date: "2026-08-22",
        flag: "*",
        narration: "pay",
        tags: [],
        links: [],
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "50.00", currency: "USD" },
          },
          {
            account: "Income:Salary",
            units: { number: "-50.00", currency: "USD" },
          },
        ],
      },
    ];
    expect(
      filterDirectives(unfilled, { filter: ">10" }).map((d) => d.date),
    ).toEqual(["2026-08-22"]);
  });

  // w31-routine/491: all five comparison operators (`>`, `>=`, `<`, `<=`, `=`)
  // and posting-level comparisons skip unfilled empty units rather than
  // throwing or coercing `""` to zero.
  it.each([
    [">10", ["2026-08-21", "2026-08-22"]],
    [">=55", ["2026-08-21"]],
    ["=55", ["2026-08-21"]],
    ["<10", ["2026-08-22"]],
    ["<=5", ["2026-08-22"]],
    ["=5", ["2026-08-22"]],
    ["=0", []],
    ["<=0", []],
    ["any(units>10)", ["2026-08-21", "2026-08-22"]],
    ["any(units=0)", []],
    ["any(units<10)", ["2026-08-22"]],
  ])(
    "evaluates %p on a ledger with an unfilled QACT {{55 USD}} posting without throwing",
    (filter, expectedDates) => {
      const directives: DirectiveJson[] = [
        {
          type: "transaction",
          date: "2026-08-21",
          flag: "*",
          narration: "unfilled",
          tags: [],
          links: [],
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "", currency: "QACT" },
              cost: {
                number: { kind: "compound", per_unit: "0", total: "55" },
                currency: "USD",
              },
            },
            {
              account: "Assets:Cash",
              units: { number: "-55.00", currency: "USD" },
            },
          ],
        },
        {
          type: "transaction",
          date: "2026-08-22",
          flag: "*",
          narration: "booked",
          tags: [],
          links: [],
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "5", currency: "QACU" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-50.00", currency: "USD" },
            },
          ],
        },
      ];
      expect(
        filterDirectives(directives, { filter }).map((d) => d.date),
      ).toEqual(expectedDates);
    },
  );
});
