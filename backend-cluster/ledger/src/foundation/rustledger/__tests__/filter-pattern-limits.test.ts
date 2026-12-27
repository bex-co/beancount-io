import type { DirectiveJson } from "@rustledger/wasm";
import {
  AdvancedFilterParseError,
  filterDirectives,
  filterDirectivesAsync,
} from "../directive-filter";
import * as workerPool from "../rustledger-worker-pool";

/**
 * The journal and report filters refuse a pattern too complex to run (see
 * `pattern-complexity.ts`) with the filter's own parse error, which the
 * services answer as a 400, and still apply ordinary regexes.
 */
const txn = (
  date: string,
  account: string,
  payee: string,
  tags: string[] = [],
): DirectiveJson =>
  ({
    type: "transaction",
    date,
    flag: "*",
    payee,
    narration: `${payee} purchase`,
    tags,
    links: [],
    meta: {},
    postings: [
      { account, units: { number: "1", currency: "USD" }, meta: {} },
      {
        account: "Equity:Opening",
        units: { number: "-1", currency: "USD" },
        meta: {},
      },
    ],
  }) as unknown as DirectiveJson;

const ledger = [
  txn("2026-01-01", "Expenses:Food", "Whole Foods", ["groceries"]),
  txn("2026-01-02", "Expenses:Rent", "Landlord"),
  txn("2026-01-03", "Assets:Cash", "ATM"),
  txn("2026-01-04", "Assets:CashApp", "Friend"),
  txn("2026-01-05", "Expenses:Transport", "Metro"),
];
const dates = (opts: { account?: string; filter?: string }) =>
  filterDirectives(ledger, opts).map((directive) => directive.date);

describe("filter patterns", () => {
  it("refuses an account pattern whose repeats overlap", () => {
    for (const account of ["(.|.)*Z", "^(Expenses:)(\\w+)+$", ".*.*.*Z"]) {
      expect(() => filterDirectives(ledger, { account })).toThrow(
        AdvancedFilterParseError,
      );
      expect(() => filterDirectives(ledger, { account })).toThrow(
        /^Account filter is too complex: /,
      );
    }
  });

  it("refuses one in the advanced filter's strings and keys", () => {
    for (const filter of [
      '"(a+)+$"',
      'payee:"(\\w+\\s?)+$"',
      'narration:"(.|.)*Z"',
      'tag:"(a|a)*b"',
      'account:"(.*)*Z"',
    ]) {
      expect(() => filterDirectives(ledger, { filter })).toThrow(
        /^Filter pattern is too complex: /,
      );
    }
  });

  it("refuses before searching any text, with nothing to search", () => {
    expect(() => filterDirectives([], { account: "(.|.)*Z" })).toThrow(
      AdvancedFilterParseError,
    );
  });

  it("refuses on the request thread, without a worker task", async () => {
    const pool = jest.spyOn(workerPool, "getRustledgerWorkerPool");
    await expect(
      filterDirectivesAsync(ledger, { account: "(.|.)*Z" }),
    ).rejects.toThrow(AdvancedFilterParseError);
    expect(pool).not.toHaveBeenCalled();
    pool.mockRestore();
  });

  it("names the length limit for a longer pattern", () => {
    expect(() =>
      filterDirectives(ledger, { account: `^${"a".repeat(256)}` }),
    ).toThrow("Account filter exceeds 256 characters");
    expect(() =>
      filterDirectives(ledger, { account: "a".repeat(257) }),
    ).toThrow("Account filter exceeds 256 characters");
    expect(() =>
      filterDirectives(ledger, { filter: `payee:"${"a".repeat(257)}"` }),
    ).toThrow("Filter pattern exceeds 256 characters");
  });

  it("counts the length limit in characters, not UTF-16 units", () => {
    // U+20000 is one character in two UTF-16 units.
    expect(() =>
      filterDirectives(ledger, { account: "𠀀".repeat(256) }),
    ).not.toThrow();
    expect(() =>
      filterDirectives(ledger, { account: "𠀀".repeat(257) }),
    ).toThrow("Account filter exceeds 256 characters");
  });

  it("still applies ordinary regex filters", () => {
    expect(dates({ account: "^Expenses:(Food|Rent)" })).toEqual([
      "2026-01-01",
      "2026-01-02",
    ]);
    expect(dates({ account: "Assets:Cash(App)?$" })).toEqual([
      "2026-01-03",
      "2026-01-04",
    ]);
    expect(dates({ account: "Expenses:.*port" })).toEqual(["2026-01-05"]);
    expect(dates({ filter: 'payee:"^Whole\\s+Foods$"' })).toEqual([
      "2026-01-01",
    ]);
    expect(dates({ filter: 'tag:"^groc"' })).toEqual(["2026-01-01"]);
  });
});

/**
 * A letter that can be written composed or decomposed, as the mobile app sends
 * it. `mobile/src/__tests__/plain-search-filter.test.ts` pins the same text
 * from the app's own filters.
 */
const bothForms = (word: string) =>
  [...word]
    .map((letter) => `(?:${letter}|${letter.normalize("NFD")})`)
    .join("");

// w23-routine/572: composed, the two forms are one letter, which each group
// could then read in two ways, so seven of them were 128 ways and refused.
describe("the mobile app's filters", () => {
  const found = (payee: string, filter: string) => {
    const entries = [payee, payee.normalize("NFD"), "Starbucks"].map((name) =>
      txn("2026-01-01", "Expenses:Food", name),
    );
    return filterDirectives(entries, { filter }).map((entry) =>
      entries.indexOf(entry),
    );
  };

  it("finds a word of many letters with two forms, however it is written", () => {
    for (const word of [
      "스타벅스강남점",
      "가".repeat(40),
      "がぎぐげござじ",
      "ấềỗ".repeat(3),
      "أإآؤئ".repeat(2),
      // Folded to an `i`, which the pattern writes as a class.
      "İ".repeat(8),
    ]) {
      // The app cuts a pattern to the letters that fit in 256 characters.
      const sent = bothForms([...word].slice(0, 28).join(""));
      expect([word, found(word, `"${sent}"`)]).toEqual([word, [0, 1]]);
    }
  });

  it("finds a whole payee of several such words", () => {
    const filter = `payee:"^\\s*${bothForms("스타벅스")}\\s+${bothForms("강남점")}\\s*$"`;
    expect(found("스타벅스 강남점", filter)).toEqual([0, 1]);
    expect(found("스타벅스 강남점앞", filter)).toEqual([]);
  });

  it("changes no other text a pattern may hold", () => {
    const payees = ["(", "x:é", "é", "è"];
    const entries = payees.map((name) =>
      txn("2026-01-01", "Expenses:Food", name),
    );
    for (const [pattern, expected] of [
      ["^(?:é|è)$", ["é", "è"]],
      // Characters of a class, also after an escaped bracket in it.
      ["^[(?:é|é)]$", ["(", "é"]],
      ["^[\\](?:é|é)]$", ["(", "é"]],
      // An optional bracket, in a group of its own.
      ["^x(\\(?:é|é)$", ["x:é"]],
    ] as const) {
      const matched = filterDirectives(entries, {
        filter: `payee:"${pattern}"`,
      }) as { payee?: string }[];
      expect([pattern, matched.map(({ payee }) => payee)]).toEqual([
        pattern,
        expected,
      ]);
    }
  });

  it("still refuses other alternatives that read one text in many ways", () => {
    for (const filter of ['"(a|a){32}"', '"(é|é)*b"', '"(?:éa|éa){7}"']) {
      expect(() => filterDirectives(ledger, { filter })).toThrow(
        /^Filter pattern is too complex: /,
      );
    }
  });

  // backend-v2 and the clients judge the same value with their own copies.
  it("does not read an account filter so", () => {
    expect(() =>
      filterDirectives(ledger, { account: "(?:é|é)".repeat(7) }),
    ).toThrow(/^Account filter is too complex: /);
  });
});
