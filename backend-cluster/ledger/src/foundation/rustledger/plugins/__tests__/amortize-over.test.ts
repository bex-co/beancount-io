import BigNumber from "bignumber.js";
import type {
  DirectiveJson,
  LedgerOptions,
  MetaValueJson,
} from "@rustledger/wasm";
import { buildEntryIdMap } from "../../entry-hash";
import {
  AMORTIZE_REFUSED_CODE,
  amortizeOver,
  MAX_AMORTIZE_MONTHS,
} from "../amortize-over";
import { isGeneratedDirective, seedDirectiveSourceIds } from "../provenance";

const OPTS = {} as LedgerOptions;
const FAR_FUTURE = "2099-01-01";

/** Build a 2-posting amortized transaction (second posting elided by default). */
function amortizeTxn(over: {
  date?: string;
  narration?: string;
  months?: MetaValueJson;
  first?: { account: string; number: string; currency?: string };
  second?: { account: string; number?: string; currency?: string };
}): DirectiveJson {
  const first = over.first ?? {
    account: "Assets:Prepaid-Expenses",
    number: "-600.00",
    currency: "USD",
  };
  const second = over.second ?? { account: "Expenses:Insurance:Auto" };
  return {
    type: "transaction",
    date: over.date ?? "2017-06-01",
    flag: "*",
    narration: over.narration ?? "Amortize car insurance",
    tags: [],
    links: [],
    meta:
      over.months === undefined ? undefined : { amortize_months: over.months },
    postings: [
      {
        account: first.account,
        units: { number: first.number, currency: first.currency ?? "USD" },
      },
      second.number === undefined
        ? { account: second.account }
        : {
            account: second.account,
            units: {
              number: second.number,
              currency: second.currency ?? "USD",
            },
          },
    ],
  } as DirectiveJson;
}

describe("amortizeOver", () => {
  it("splits a 600.00/3-month transaction into three signed monthly copies (docstring example)", () => {
    const { directives, errors } = amortizeOver(
      [amortizeTxn({ months: "3" })],
      OPTS,
      {
        today: FAR_FUTURE,
      },
    );
    expect(errors).toEqual([]);
    expect(
      directives.map((d) =>
        d.type === "transaction" ? [d.date, d.narration] : null,
      ),
    ).toEqual([
      ["2017-06-01", "Amortize car insurance (1/3)"],
      ["2017-07-01", "Amortize car insurance (2/3)"],
      ["2017-08-01", "Amortize car insurance (3/3)"],
    ]);
    directives.forEach((d) => {
      if (d.type !== "transaction") throw new Error("expected transaction");
      expect(d.postings[0].units).toEqual({
        number: "-200.00",
        currency: "USD",
      });
      expect(d.postings[1].units).toEqual({
        number: "200.00",
        currency: "USD",
      });
      expect(d.postings[1].account).toBe("Expenses:Insurance:Auto");
    });
  });

  it("distributes the rounding residue (100.00/3 -> 33.33/33.34/33.33, banker's rounding)", () => {
    const txn = amortizeTxn({
      months: "3",
      first: { account: "Assets:Prepaid", number: "-100.00" },
    });
    const { directives } = amortizeOver([txn], OPTS, { today: FAR_FUTURE });
    expect(
      directives.map((d) =>
        d.type === "transaction" ? d.postings[0].units?.number : null,
      ),
    ).toEqual(["-33.33", "-33.34", "-33.33"]);
  });

  it("clamps to the last day of each month (2020-01-31 + n months)", () => {
    const txn = amortizeTxn({ date: "2020-01-31", months: "3" });
    const { directives } = amortizeOver([txn], OPTS, { today: FAR_FUTURE });
    expect(directives.map((d) => d.date)).toEqual([
      "2020-01-31",
      "2020-02-29", // leap year
      "2020-03-31",
    ]);
  });

  it("preserves years below 100 while adding calendar months", () => {
    const txn = amortizeTxn({ date: "0050-01-31", months: "2" });
    const { directives } = amortizeOver([txn], OPTS, { today: FAR_FUTURE });
    expect(directives.map((directive) => directive.date)).toEqual([
      "0050-01-31",
      "0050-02-28",
    ]);
  });

  it("drops copies dated after `today`", () => {
    const txn = amortizeTxn({ date: "2017-06-01", months: "3" });
    const { directives } = amortizeOver([txn], OPTS, { today: "2017-07-25" });
    expect(directives.map((d) => d.date)).toEqual(["2017-06-01", "2017-07-01"]);
  });

  describe("a series that steps past 9999-12-31 (w31-routine/478)", () => {
    it("books none of a year-9999 policy before today, though its last months fall in year 10000", () => {
      const txn = amortizeTxn({
        date: "9999-06-15",
        months: "12",
        first: { account: "Assets:Prepaid", number: "-1200.00" },
        second: { account: "Expenses:Insurance", number: "1200.00" },
      });
      const { directives, errors } = amortizeOver([txn], OPTS, {
        today: "2026-12-11",
      });
      expect(errors).toEqual([]);
      expect(directives).toEqual([]);
    });

    it("books only the months up to today, so no copy is dated past 9999", () => {
      const txn = amortizeTxn({
        date: "9999-06-15",
        months: "12",
        first: { account: "Assets:Prepaid", number: "-1200.00" },
        second: { account: "Expenses:Insurance", number: "1200.00" },
      });
      const { directives } = amortizeOver([txn], OPTS, {
        today: "9999-08-01",
      });
      expect(
        directives.map((d) =>
          d.type === "transaction" ? [d.date, d.narration] : null,
        ),
      ).toEqual([
        ["9999-06-15", "Amortize car insurance (1/12)"],
        ["9999-07-15", "Amortize car insurance (2/12)"],
      ]);
    });

    it("stops at 9999-12 even when today is the last day there is", () => {
      const txn = amortizeTxn({ date: "9999-11-30", months: "3" });
      const { directives } = amortizeOver([txn], OPTS, {
        today: "9999-12-31",
      });
      expect(directives.map((d) => d.date)).toEqual([
        "9999-11-30",
        "9999-12-30",
      ]);
    });
  });

  it("follows each posting's sign (positive first posting -> negated second)", () => {
    const txn = amortizeTxn({
      months: "2",
      first: { account: "Assets:Prepaid", number: "600.00" },
    });
    const { directives } = amortizeOver([txn], OPTS, { today: FAR_FUTURE });
    directives.forEach((d) => {
      if (d.type !== "transaction") throw new Error("expected transaction");
      expect(d.postings[0].units?.number).toBe("300.00");
      expect(d.postings[1].units?.number).toBe("-300.00");
    });
  });

  it("honours an explicit second posting's own sign", () => {
    const txn = amortizeTxn({
      months: "2",
      first: { account: "A", number: "-600.00" },
      second: { account: "B", number: "600.00" },
    });
    const { directives } = amortizeOver([txn], OPTS, { today: FAR_FUTURE });
    if (directives[0].type !== "transaction")
      throw new Error("expected transaction");
    expect(directives[0].postings[0].units?.number).toBe("-300.00");
    expect(directives[0].postings[1].units?.number).toBe("300.00");
  });

  it("preserves a transaction that does not have exactly two postings, with an error", () => {
    const bad = {
      ...amortizeTxn({ months: "3" }),
    } as Extract<DirectiveJson, { type: "transaction" }>;
    bad.postings = [
      { account: "A", units: { number: "-600.00", currency: "USD" } },
      { account: "B", units: { number: "300.00", currency: "USD" } },
      { account: "C", units: { number: "300.00", currency: "USD" } },
    ];
    const { directives, errors } = amortizeOver([bad], OPTS, {
      today: FAR_FUTURE,
    });
    expect(directives).toEqual([bad]);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toMatch(/exactly two postings/);
    expect(errors[0].phase).toBe("plugin");
  });

  it("errors without dropping the transaction when neither posting has units", () => {
    const bad = amortizeTxn({ months: "3" }) as Extract<
      DirectiveJson,
      { type: "transaction" }
    >;
    bad.postings = [{ account: "A" }, { account: "B" }];
    const { directives, errors } = amortizeOver([bad], OPTS, {
      today: FAR_FUTURE,
    });
    expect(directives).toEqual([bad]);
    expect(errors[0].message).toMatch(/must have units specified/);
  });

  it("derives an elided first posting from the explicit second posting", () => {
    const txn = amortizeTxn({ months: "3" }) as Extract<
      DirectiveJson,
      { type: "transaction" }
    >;
    txn.postings = [
      { account: "Assets:Prepaid-Expenses" },
      {
        account: "Expenses:Insurance:Auto",
        units: { number: "600.00", currency: "USD" },
      },
    ];

    const { directives, errors } = amortizeOver([txn], OPTS, {
      today: FAR_FUTURE,
    });

    expect(errors).toEqual([]);
    expect(directives).toHaveLength(3);
    directives.forEach((directive) => {
      if (directive.type !== "transaction") {
        throw new Error("expected transaction");
      }
      expect(directive.postings[0].units).toEqual({
        number: "-200.00",
        currency: "USD",
      });
      expect(directive.postings[1].units).toEqual({
        number: "200.00",
        currency: "USD",
      });
    });
  });

  it("passes through transactions without the amortize_months metadata unchanged", () => {
    const plain = amortizeTxn({}); // no months
    const { directives, errors } = amortizeOver([plain], OPTS, {
      today: FAR_FUTURE,
    });
    expect(directives).toEqual([plain]);
    expect(errors).toEqual([]);
  });

  it.each(["0", "-2", "3.5", "not-a-number"])(
    "reports invalid amortize_months=%s without dropping the transaction",
    (months) => {
      const txn = amortizeTxn({ months });
      const { directives, errors } = amortizeOver([txn], OPTS, {
        today: FAR_FUTURE,
      });
      expect(directives).toEqual([txn]);
      expect(errors).toHaveLength(1);
      expect(errors[0].severity).toBe("error");
      expect(errors[0].message).toMatch(/positive integer/);
    },
  );

  it("accepts an integral decimal amortize_months value like Python", () => {
    const txn = amortizeTxn({ months: "3.00" });
    const { directives, errors } = amortizeOver([txn], OPTS, {
      today: FAR_FUTURE,
    });
    expect(errors).toEqual([]);
    expect(directives).toHaveLength(3);
  });

  // `bea` reads amortize_months as a number or ASCII digits, between the
  // whitespace Python's str.strip() removes; the port reads the same (w31-routine/320).
  it.each<[string, MetaValueJson]>([
    ["an Amount (3 USD)", { number: "3", currency: "USD" }],
    ["an Amount in another currency (2 EUR)", { number: "2", currency: "EUR" }],
    ["an Amount past the cap (1201 USD)", { number: "1201", currency: "USD" }],
    ["an Arabic-Indic three", "\u0663"],
    ["a one and an Arabic-Indic zero", "1\u0660"],
    ["a fullwidth one", "\uff11"],
    ["a mathematical bold three", "\u{1d7d1}"],
    ["a three after U+FEFF, which Python does not strip", "\ufeff3"],
  ])("refuses %s and keeps the transaction whole", (_label, months) => {
    const txn = amortizeTxn({ months });
    const { directives, errors } = amortizeOver([txn], OPTS, {
      today: FAR_FUTURE,
    });
    expect(directives).toEqual([txn]);
    expect(errors.map((error) => error.message)).toEqual([
      "amortize_months must be a positive integer.",
    ]);
  });

  it.each(["\x1c3", "3\x1f", "\x853", "\u30003\t", " +03.00 "])(
    "splits %j in three, as Python's strip and Decimal read it",
    (months) => {
      const { directives, errors } = amortizeOver(
        [amortizeTxn({ months })],
        OPTS,
        { today: FAR_FUTURE },
      );
      expect(errors).toEqual([]);
      expect(
        directives.map((d) => (d.type === "transaction" ? d.narration : null)),
      ).toEqual([
        "Amortize car insurance (1/3)",
        "Amortize car insurance (2/3)",
        "Amortize car insurance (3/3)",
      ]);
    },
  );

  it.each([
    ["12345678901234567890", "12345678901234567890"],
    ["9007199254740993", "9007199254740993"],
    ["+01201.00", "1201"],
  ])("names a count of %s past the cap as %s, as bea does", (months, named) => {
    const txn = amortizeTxn({ months });
    const { directives, errors } = amortizeOver([txn], OPTS, {
      today: FAR_FUTURE,
    });
    expect(directives).toEqual([txn]);
    expect(errors.map((error) => error.message)).toEqual([
      `amortize_months is ${named}, which exceeds the maximum of ${MAX_AMORTIZE_MONTHS} months; the transaction was not amortized.`,
    ]);
  });

  describe("split exactness (banker's rounding parts sum EXACTLY to the original)", () => {
    /** First-leg amounts of every emitted copy. */
    const firstLegs = (directives: DirectiveJson[]): string[] =>
      directives.map((d) => {
        if (d.type !== "transaction" || d.postings[0].units === undefined) {
          throw new Error("expected transaction with units");
        }
        return d.postings[0].units.number;
      });

    it.each([
      ["-600.00", 7],
      ["100.01", 3],
      ["-0.05", 4],
    ])("parts of %s over %i periods sum back exactly", (amount, months) => {
      const txn = amortizeTxn({
        months: String(months),
        first: { account: "Assets:Prepaid", number: amount },
      });
      const { directives, errors } = amortizeOver([txn], OPTS, {
        today: FAR_FUTURE,
      });
      expect(errors).toEqual([]);
      const parts = firstLegs(directives);
      expect(parts).toHaveLength(months);
      // Every part keeps the ORIGINAL amount's decimal places...
      parts.forEach((part) => expect(part).toMatch(/^-?\d+\.\d{2}$/));
      // ...and the parts sum EXACTLY to the original amount (no lost cents).
      const sum = parts.reduce((acc, part) => acc.plus(part), new BigNumber(0));
      expect(sum.toFixed(2)).toBe(amount);
      // Each copy stays internally balanced (second leg mirrors the first).
      directives.forEach((d) => {
        if (d.type !== "transaction") throw new Error("expected transaction");
        const [a, b] = d.postings;
        if (a.units === undefined || b.units === undefined)
          throw new Error("expected units");
        expect(
          new BigNumber(b.units.number).plus(a.units.number).isZero(),
        ).toBe(true);
      });
    });

    it("splits 100.01/3 as 33.34/33.34/33.33 (banker's rounding on the 33.335 tie)", () => {
      const txn = amortizeTxn({
        months: "3",
        first: { account: "Assets:Prepaid", number: "100.01" },
      });
      const { directives } = amortizeOver([txn], OPTS, { today: FAR_FUTURE });
      expect(firstLegs(directives)).toEqual(["33.34", "33.34", "33.33"]);
    });
  });

  describe("amortize_months cap (unbounded split must not crash the ledger)", () => {
    it("emits a plugin error and passes the transaction through UNTRANSFORMED when over the cap", () => {
      const txn = amortizeTxn({ months: "100000" });
      const { directives, errors } = amortizeOver([txn], OPTS, {
        today: FAR_FUTURE,
      });
      expect(directives).toEqual([txn]); // untransformed, not dropped
      expect(errors).toHaveLength(1);
      expect(errors[0].phase).toBe("plugin");
      expect(errors[0].severity).toBe("error");
      expect(errors[0].message).toContain(String(MAX_AMORTIZE_MONTHS));
    });

    it("handles the cap boundary itself (1200 periods, iterative — no stack overflow)", () => {
      const txn = amortizeTxn({ months: String(MAX_AMORTIZE_MONTHS) });
      const { directives, errors } = amortizeOver([txn], OPTS, {
        today: "2999-01-01",
      });
      expect(errors).toEqual([]);
      expect(directives).toHaveLength(MAX_AMORTIZE_MONTHS);
      const sum = directives.reduce((acc, d) => {
        if (d.type !== "transaction" || d.postings[0].units === undefined) {
          throw new Error("expected transaction with units");
        }
        return acc.plus(d.postings[0].units.number);
      }, new BigNumber(0));
      expect(sum.toFixed(2)).toBe("-600.00"); // still sums exactly
    });
  });

  it("passes through non-transaction directives unchanged", () => {
    const open: DirectiveJson = {
      type: "open",
      date: "2017-01-01",
      account: "Assets:Prepaid-Expenses",
      currencies: [],
    } as DirectiveJson;
    const { directives } = amortizeOver([open], OPTS, { today: FAR_FUTURE });
    expect(directives).toEqual([open]);
  });
});

// w21/443: a copy shares its source's identity, so clients must be told it is one.
describe("amortizeOver provenance", () => {
  it("marks every monthly copy as generated, and the plain transaction not", () => {
    const plain = amortizeTxn({});
    const result = amortizeOver([amortizeTxn({ months: "3" }), plain], OPTS, {
      today: FAR_FUTURE,
    });
    const copies = result.directives.filter((directive) =>
      (directive as { narration?: string }).narration?.includes("("),
    );
    expect(copies).toHaveLength(3);
    expect(copies.every((copy) => isGeneratedDirective(copy))).toBe(true);
    expect(isGeneratedDirective(plain)).toBe(false);
  });
});

/** Give each directive the source file and line the engine indexed it at. */
function placeAt(
  placed: Array<[DirectiveJson, { filename: string; lineno: number }]>,
): void {
  const directives = placed.map(([directive]) => directive);
  const ids = buildEntryIdMap(directives);
  seedDirectiveSourceIds(
    directives,
    new Map(placed.map(([directive, at]) => [ids.get(directive)!, at])),
  );
}

// w31-routine/319: `bea check` names each refused transaction at its own line, so
// two refusals can be told apart and a client can open the entry to fix.
describe("amortizeOver refusals name the refused transaction's own line", () => {
  function withPostings(
    postings: Extract<DirectiveJson, { type: "transaction" }>["postings"],
  ): DirectiveJson {
    return {
      ...amortizeTxn({ months: "3" }),
      postings,
    } as DirectiveJson;
  }

  it.each([
    {
      reason: "amortize_months 0",
      txn: () => amortizeTxn({ months: "0" }),
      message: "amortize_months must be a positive integer.",
    },
    {
      reason: "amortize_months 2.5",
      txn: () => amortizeTxn({ months: "2.5" }),
      message: "amortize_months must be a positive integer.",
    },
    {
      reason: "amortize_months over the cap",
      txn: () => amortizeTxn({ months: String(MAX_AMORTIZE_MONTHS + 1) }),
      message: `amortize_months is ${MAX_AMORTIZE_MONTHS + 1}, which exceeds the maximum of ${MAX_AMORTIZE_MONTHS} months; the transaction was not amortized.`,
    },
    {
      reason: "three postings",
      txn: () =>
        withPostings([
          { account: "A", units: { number: "-600.00", currency: "USD" } },
          { account: "B", units: { number: "300.00", currency: "USD" } },
          { account: "C", units: { number: "300.00", currency: "USD" } },
        ]),
      message: "Amortized transactions must have exactly two postings.",
    },
    {
      reason: "no posting with units",
      txn: () => withPostings([{ account: "A" }, { account: "B" }]),
      message:
        "At least one posting of an amortized transaction must have units specified.",
    },
  ])("$reason is an error at its file and line", ({ txn, message }) => {
    const refused = txn();
    placeAt([[refused, { filename: "f1.bean", lineno: 24 }]]);
    const { directives, errors } = amortizeOver([refused], OPTS, {
      today: FAR_FUTURE,
    });
    expect(directives).toEqual([refused]);
    expect(errors).toEqual([
      expect.objectContaining({
        message,
        code: AMORTIZE_REFUSED_CODE,
        severity: "error",
        phase: "plugin",
        file: "f1.bean",
        line: 24,
      }),
    ]);
  });

  it("tells two refused transactions in two files apart", () => {
    const car = amortizeTxn({ narration: "Car insurance", months: "0" });
    const home = amortizeTxn({ narration: "Home insurance", months: "-3" });
    const fine = amortizeTxn({ narration: "Rent", months: "2" });
    placeAt([
      [car, { filename: "a.bean", lineno: 2 }],
      [fine, { filename: "a.bean", lineno: 7 }],
      [home, { filename: "b.bean", lineno: 1 }],
    ]);
    const { errors } = amortizeOver([car, fine, home], OPTS, {
      today: FAR_FUTURE,
    });
    expect(
      errors.map((error) => [error.file, error.line, error.message]),
    ).toEqual([
      ["a.bean", 2, "amortize_months must be a positive integer."],
      ["b.bean", 1, "amortize_months must be a positive integer."],
    ]);
  });

  it("still refuses, unplaced, a transaction with no source", () => {
    const { errors } = amortizeOver([amortizeTxn({ months: "0" })], OPTS, {
      today: FAR_FUTURE,
    });
    expect(errors).toMatchObject([
      { code: AMORTIZE_REFUSED_CODE, file: null, line: null },
    ]);
  });
});
