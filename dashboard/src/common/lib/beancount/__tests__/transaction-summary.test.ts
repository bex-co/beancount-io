import { describe, expect, it } from "vitest";
import {
  DirectiveType,
  type JournalPosting,
  type JournalTransaction,
} from "@/common/types/journal";
import { foldLedgerAccountFilter } from "../account-search";
import { MAX_PATTERN_LENGTH } from "../pattern-complexity";
import {
  makeAccountMatcher,
  summarizeTransaction,
} from "../transaction-summary";

function transaction(
  postings: JournalTransaction["postings"],
  flag = "*",
): JournalTransaction {
  return {
    directive_type: DirectiveType.TRANSACTION,
    entry_hash: "hash",
    date: "2026-07-01",
    flag,
    postings,
    tags: [],
    links: [],
  };
}

function posting(account: string, number: string, currency = "USD") {
  return { account, units: { number, currency } };
}

function costedPosting(
  account: string,
  number: string,
  currency: string,
  costNumber: string,
  costCurrency = "USD",
  costDate = "2025-09-08",
): JournalPosting {
  return {
    ...posting(account, number, currency),
    cost: {
      number: costNumber,
      currency: costCurrency,
      date: costDate,
      label: null,
    },
    price: null,
  };
}

const base = {
  accountFilter: "",
  preferredCurrency: "USD",
  incomeRoot: "Income",
  expensesRoot: "Expenses",
};

describe("summarizeTransaction", () => {
  it("shows expenses as money out", () => {
    const summary = summarizeTransaction({
      ...base,
      transaction: transaction([
        posting("Assets:Checking", "-45"),
        posting("Expenses:Food", "45"),
      ]),
    });
    expect(summary.kind).toBe("expense");
    expect(summary.amounts).toMatchObject([{ currency: "USD", value: -45 }]);
  });

  it("shows income as money in", () => {
    const summary = summarizeTransaction({
      ...base,
      transaction: transaction([
        posting("Assets:Checking", "1000"),
        posting("Income:Salary", "-1000"),
      ]),
    });
    expect(summary.kind).toBe("income");
    expect(summary.amounts).toMatchObject([{ currency: "USD", value: 1000 }]);
  });

  it("uses the selected account subtree when one is active", () => {
    const summary = summarizeTransaction({
      ...base,
      accountFilter: "Assets:Bank",
      transaction: transaction([
        posting("Assets:Bank:Checking", "250"),
        posting("Income:Salary", "-250"),
      ]),
    });
    expect(summary.amounts).toMatchObject([{ currency: "USD", value: 250 }]);
    expect(summary.accounts).toEqual(["Income:Salary"]);
  });

  it("recognizes a simple same-currency transfer", () => {
    const summary = summarizeTransaction({
      ...base,
      transaction: transaction([
        posting("Assets:Checking", "-300"),
        posting("Assets:Savings", "300"),
      ]),
    });
    expect(summary.kind).toBe("transfer");
    expect(summary.amounts).toMatchObject([{ currency: "USD", value: 300 }]);
  });

  it("does not invent one amount for an ambiguous multi-currency entry", () => {
    const summary = summarizeTransaction({
      ...base,
      transaction: transaction([
        posting("Assets:USD", "-100", "USD"),
        posting("Assets:EUR", "90", "EUR"),
      ]),
    });
    expect(summary.kind).toBe("mixed");
    expect(summary.amounts).toEqual([]);
  });

  describe("costed commodity trades with expenses", () => {
    const purchase = transaction([
      costedPosting("Assets:Brokerage:ACME", "100", "ACME", "84.60"),
      posting("Expenses:Brokerage:Commissions", "4.95"),
      posting("Assets:Brokerage:Cash", "-8464.95"),
    ]);
    const lossSale = transaction([
      costedPosting(
        "Assets:Brokerage:NWRB",
        "-100",
        "NWRB",
        "10.45",
        "USD",
        "2024-03-12",
      ),
      posting("Assets:Brokerage:Cash", "910.00"),
      posting("Assets:Brokerage:Cash", "-4.95"),
      posting("Expenses:Brokerage:Commissions", "4.95"),
      posting("Expenses:CapitalLoss:LongTerm", "135.00"),
    ]);

    it.each([
      ["purchase", purchase],
      ["loss sale", lossSale],
    ] as const)(
      "does not summarize the %s as its expenses or cash",
      (_, trade) => {
        const summary = summarizeTransaction({ ...base, transaction: trade });

        expect(summary.kind).toBe("mixed");
        expect(summary.amounts).toEqual([]);
        expect(summary.accounts).toEqual(
          Array.from(new Set(trade.postings.map((p) => p.account))),
        );
      },
    );

    it.each([
      ["purchase", purchase, -8464.95],
      ["loss sale", lossSale, 905.05],
    ] as const)(
      "keeps the %s cash movement when the reader explicitly filters cash",
      (_, trade, value) => {
        const summary = summarizeTransaction({
          ...base,
          transaction: trade,
          accountFilter: "Assets:Brokerage:Cash",
        });

        expect(summary.amounts).toMatchObject([{ currency: "USD", value }]);
        expect(summary.accounts).not.toContain("Assets:Brokerage:Cash");
      },
    );

    it("keeps the purchased commodity units under an explicit account filter", () => {
      const summary = summarizeTransaction({
        ...base,
        transaction: purchase,
        accountFilter: "Assets:Brokerage:ACME",
      });

      expect(summary.amounts).toMatchObject([{ currency: "ACME", value: 100 }]);
    });

    it("keeps ordinary fee-only expenses and split-expense payments", () => {
      const fee = summarizeTransaction({
        ...base,
        transaction: transaction([
          posting("Assets:Brokerage:Cash", "-4.95"),
          posting("Expenses:Brokerage:Commissions", "4.95"),
        ]),
      });
      expect(fee.kind).toBe("expense");
      expect(fee.amounts).toMatchObject([{ currency: "USD", value: -4.95 }]);

      const payment = summarizeTransaction({
        ...base,
        transaction: transaction([
          posting("Assets:Checking", "-45"),
          posting("Expenses:Food", "30"),
          posting("Expenses:Household", "15"),
        ]),
      });
      expect(payment.kind).toBe("expense");
      expect(payment.amounts).toMatchObject([{ currency: "USD", value: -45 }]);
    });

    it("does not treat a same-unit cost annotation as a commodity trade", () => {
      const summary = summarizeTransaction({
        ...base,
        transaction: transaction([
          costedPosting("Assets:Cash", "-4.95", "USD", "1"),
          posting("Expenses:Fees", "4.95"),
        ]),
      });

      expect(summary.kind).toBe("expense");
      expect(summary.amounts).toMatchObject([
        { currency: "USD", value: -4.95 },
      ]);
    });

    it("does not treat an expense-side cost or price-only posting as a costed trade", () => {
      const costedExpense = summarizeTransaction({
        ...base,
        transaction: transaction([
          posting("Assets:Cash", "-10"),
          costedPosting("Expenses:Supplies", "2", "SUPPLY", "5"),
        ]),
      });
      expect(costedExpense.kind).toBe("expense");
      expect(costedExpense.amounts).toMatchObject([
        { currency: "SUPPLY", value: -2 },
      ]);

      const priceOnly = summarizeTransaction({
        ...base,
        transaction: transaction([
          {
            ...posting("Assets:Commodity", "1", "ACME"),
            price: { number: "10", currency: "USD" },
            cost: null,
          },
          posting("Expenses:Fees", "4.95"),
          posting("Assets:Cash", "-14.95"),
        ]),
      });
      expect(priceOnly.kind).toBe("expense");
      expect(priceOnly.amounts).toMatchObject([
        { currency: "USD", value: -4.95 },
      ]);
    });

    it("honors configured income and expense account roots", () => {
      const summary = summarizeTransaction({
        ...base,
        expensesRoot: "Costs",
        incomeRoot: "Revenue",
        transaction: transaction([
          costedPosting("Assets:Brokerage:ACME", "100", "ACME", "84.60"),
          posting("Costs:Brokerage:Commissions", "4.95"),
          posting("Assets:Brokerage:Cash", "-8464.95"),
        ]),
      });
      expect(summary.kind).toBe("mixed");
      expect(summary.amounts).toEqual([]);
    });
  });
  describe("entries with both income and expense postings", () => {
    /** The public example ledger's Hoogle payroll, main.bean:5544. */
    const payroll = transaction([
      posting("Assets:US:BofA:Checking", "2550.60"),
      posting("Income:US:Hoogle:Salary", "-4639.70"),
      posting("Expenses:Health:Dental:Insurance", "150.70"),
      posting("Expenses:Taxes:Y2017:US:Federal", "1938.40"),
      posting("Assets:US:Hoogle:Vacation", "5", "VACHR"),
      posting("Income:US:Hoogle:Vacation", "-5", "VACHR"),
    ]);

    it("does not report a salary as its deductions", () => {
      const summary = summarizeTransaction({ ...base, transaction: payroll });
      // 150.70 + 1938.40 = 2089.10 — the number this used to show, which is
      // neither the gross salary nor the cash received.
      expect(summary.kind).toBe("mixed");
      expect(summary.amounts).toEqual([]);
      expect(
        summary.amounts.some((amount) => Math.abs(amount.value) === 2089.1),
      ).toBe(false);
    });

    it("keeps the exact selected-account total when a filter is active", () => {
      const summary = summarizeTransaction({
        ...base,
        accountFilter: "Assets:US:BofA:Checking",
        transaction: payroll,
      });
      expect(summary.amounts).toMatchObject([
        { currency: "USD", value: 2550.6 },
      ]);
    });

    it("does not report a sale as its commission", () => {
      // The stock-example sale: a capital gain and a 4.95 commission.
      const summary = summarizeTransaction({
        ...base,
        transaction: transaction([
          costedPosting("Assets:Brokerage:ACME", "-40", "ACME", "84.60"),
          posting("Assets:Brokerage:Cash", "3670.00"),
          posting("Assets:Brokerage:Cash", "-4.95"),
          posting("Expenses:Financial:Commissions", "4.95"),
          posting("Income:Investment:CapitalGains", "-286.00"),
        ]),
      });
      expect(summary.kind).toBe("mixed");
      expect(summary.amounts).toEqual([]);
    });

    it("keeps the cash total for that sale under an account filter", () => {
      const summary = summarizeTransaction({
        ...base,
        accountFilter: "Assets:Brokerage:Cash",
        transaction: transaction([
          costedPosting("Assets:Brokerage:ACME", "-40", "ACME", "84.60"),
          posting("Assets:Brokerage:Cash", "3670.00"),
          posting("Assets:Brokerage:Cash", "-4.95"),
          posting("Expenses:Financial:Commissions", "4.95"),
          posting("Income:Investment:CapitalGains", "-286.00"),
        ]),
      });
      expect(summary.amounts).toMatchObject([
        { currency: "USD", value: 3665.05 },
      ]);
    });

    it("leaves a pure expense and a pure income alone", () => {
      const expense = summarizeTransaction({
        ...base,
        transaction: transaction([
          posting("Assets:Checking", "-33.71"),
          posting("Expenses:Food:Restaurant", "33.71"),
        ]),
      });
      expect(expense.kind).toBe("expense");
      expect(expense.amounts).toMatchObject([
        { currency: "USD", value: -33.71 },
      ]);

      const income = summarizeTransaction({
        ...base,
        transaction: transaction([
          posting("Assets:Checking", "1000"),
          posting("Income:Consulting", "-1000"),
        ]),
      });
      expect(income.kind).toBe("income");
      expect(income.amounts).toMatchObject([{ currency: "USD", value: 1000 }]);
    });
  });
  describe("account filters the search box accepts", () => {
    /** The public example ledger's bank fee: Checking -4, Fees +4. */
    const bankFee = transaction([
      posting("Assets:US:BofA:Checking", "-4"),
      posting("Expenses:Financial:Fees", "4"),
    ]);

    const payroll = transaction([
      posting("Assets:US:BofA:Checking", "2550.60"),
      posting("Income:US:Hoogle:Salary", "-4639.70"),
      posting("Expenses:Taxes:Y2017:US:Federal", "2089.10"),
    ]);

    it("matches a bare account component, as the ledger does", () => {
      // Typing `Checking` returns these transactions; the summary has to agree
      // about which posting was selected, or the row loses its amount.
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "Checking",
          transaction: bankFee,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: -4 }]);
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "Checking",
          transaction: payroll,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: 2550.6 }]);
    });

    it("gives the full path the same answer as the component", () => {
      const byComponent = summarizeTransaction({
        ...base,
        accountFilter: "Checking",
        transaction: payroll,
      });
      const byFullPath = summarizeTransaction({
        ...base,
        accountFilter: "Assets:US:BofA:Checking",
        transaction: payroll,
      });
      expect(byComponent.amounts).toEqual(byFullPath.amounts);
    });

    it("keeps an exact subtree selection", () => {
      const nested = transaction([
        posting("Assets:US:BofA:Checking", "-10"),
        posting("Assets:US:BofA:Checking:Sub", "-5"),
        posting("Expenses:Food", "15"),
      ]);
      // Both Checking postings, and nothing else.
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "Assets:US:BofA:Checking",
          transaction: nested,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: -15 }]);
    });

    it("accepts a case-insensitive pattern", () => {
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "checking",
          transaction: bankFee,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: -4 }]);
    });

    it("falls back to literal equality for a pattern that cannot compile", () => {
      const literal = transaction([
        posting("Assets:Weird[", "-7"),
        posting("Expenses:Food", "7"),
      ]);
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "Assets:Weird[",
          transaction: literal,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: -7 }]);
    });

    it("selects nothing when no posting matches", () => {
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "Liabilities:Mortgage",
          transaction: bankFee,
        }).amounts,
      ).toEqual([]);
    });

    it("never lets an unrelated posting into the total", () => {
      // Matching every posting would net the transaction to zero.
      const summary = summarizeTransaction({
        ...base,
        accountFilter: "Checking",
        transaction: bankFee,
      });
      expect(summary.amounts).not.toEqual([{ currency: "USD", value: 0 }]);
      expect(summary.accounts).toContain("Expenses:Financial:Fees");
    });

    // The summary's matcher is a deliberately small copy of the ledger's
    // account rule (`backend-cluster/ledger/.../directive-filter.ts`,
    // anchored for plain names in w21/113): a plain name matches its account,
    // its children, or a whole run of components, case-insensitively, and a
    // value written as a pattern keeps Fava's unanchored search. The journal
    // filters through the ledger, so the summary must select the same
    // postings or its amount disagrees with the rows above it.
    it("does not select a longer sibling, as the anchored ledger filter does", () => {
      const move = transaction([
        posting("Assets:Cash", "-100"),
        posting("Assets:CashApp", "60"),
        posting("Expenses:Food", "40"),
      ]);
      const summary = summarizeTransaction({
        ...base,
        accountFilter: "Cash",
        transaction: move,
      });
      expect(summary.amounts).toMatchObject([{ currency: "USD", value: -100 }]);
      expect(summary.accounts).toContain("Assets:CashApp");
    });

    it("matches no partial name, as the anchored ledger filter does", () => {
      const move = transaction([
        posting("Assets:Cash", "-100"),
        posting("Assets:CashApp", "60"),
        posting("Expenses:Food", "40"),
      ]);
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "Cas",
          transaction: move,
        }).amounts,
      ).toEqual([]);
    });

    it("keeps Fava's search for a value written as a pattern", () => {
      const move = transaction([
        posting("Assets:Cash", "-100"),
        posting("Assets:CashApp", "60"),
        posting("Expenses:Food", "40"),
      ]);
      const summary = summarizeTransaction({
        ...base,
        accountFilter: "^Assets:Cash",
        transaction: move,
      });
      expect(summary.amounts).toMatchObject([{ currency: "USD", value: -40 }]);
    });

    // The ledger folds width variants before matching a pattern (w21/912),
    // so a full-width filter selects the same postings there. The summary
    // must agree or rows the journal returned lose their amounts.
    it("matches a full-width pattern the way the ledger folds it", () => {
      const dinner = transaction([
        posting("Assets:US:BofA:Checking", "-45"),
        posting("Expenses:Food", "45"),
      ]);
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "(Ｆｏｏｄ|Ｒｅｎｔ)",
          transaction: dinner,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: 45 }]);
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "^Ｅｘｐｅｎｓｅｓ",
          transaction: dinner,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: 45 }]);
    });

    // Fava's re.IGNORECASE reads i, I, ı and İ as one letter, and the ledger
    // folds them for a plain name and a pattern alike (w31-routine/279), so
    // `Akaryakit` returns the fuel rows there. The summary must select the
    // same posting or those rows lose their amounts.
    it("reads a Turkish ı or İ as its plain i, the way the ledger folds it", () => {
      const fuel = transaction([
        posting("Expenses:Akaryakıt", "500", "TRY"),
        posting("Assets:Banka:İzmir", "-500", "TRY"),
      ]);
      const amounts = (accountFilter: string) =>
        summarizeTransaction({
          ...base,
          preferredCurrency: "TRY",
          accountFilter,
          transaction: fuel,
        }).amounts;
      for (const name of ["Expenses:Akaryakit", "Akaryakit", "Akaryak[iı]t"]) {
        expect(amounts(name)).toMatchObject([{ currency: "TRY", value: 500 }]);
      }
      for (const name of ["izmir", "Assets:Banka:Izmir", "ızmir"]) {
        expect(amounts(name)).toMatchObject([{ currency: "TRY", value: -500 }]);
      }
      // As written, the control; and still no partial name.
      expect(amounts("Akaryakıt")).toMatchObject([
        { currency: "TRY", value: 500 },
      ]);
      expect(amounts("Akarya")).toEqual([]);
    });

    // The ledger translates Fava's Python-only constructs instead of
    // degrading to literal equality, so `(?P<w>…)` and a leading `(?i)`
    // select postings there. The summary must select the same ones.
    it("translates Python-only patterns the way the ledger does", () => {
      const dinner = transaction([
        posting("Assets:US:BofA:Checking", "-45"),
        posting("Expenses:Food", "45"),
      ]);
      for (const accountFilter of ["(?P<w>Expenses)", "(?i)expenses"]) {
        expect(
          summarizeTransaction({ ...base, accountFilter, transaction: dinner })
            .amounts,
        ).toMatchObject([{ currency: "USD", value: 45 }]);
      }
    });

    // The ledger translates `\A` and `\Z` to `^` and `$`, `{,n}` to `{0,n}`,
    // and drops `(?#…)` comments and `(?x)` whitespace (w31-routine/278), so those
    // spellings select postings there. JavaScript reads `\A` as a literal A
    // and `{,n}` as literal text, so without the same translations the
    // summary selects nothing — or a literal "AFood" the ledger refuses —
    // and a filtered row falls back to the whole entry's size.
    it("reads Python's anchors, repeats and comments the way the ledger does", () => {
      const move = transaction([
        posting("Assets:Cash", "-100"),
        posting("Assets:CashApp", "60"),
        posting("Expenses:Food", "40"),
      ]);
      for (const accountFilter of [
        "\\AExpenses:Food",
        "Expenses:Food\\Z",
        "(?#fee)Expenses:Food",
        "(?x) Expenses : Food",
      ]) {
        expect(
          summarizeTransaction({ ...base, accountFilter, transaction: move })
            .amounts,
        ).toMatchObject([{ currency: "USD", value: 40 }]);
      }
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "Cas{,2}h",
          transaction: move,
        }).amounts,
      ).toMatchObject([{ currency: "USD", value: -40 }]);
      // Anchored past the end, or a longer sibling past `\Z`, selects
      // nothing: the ledger's `^`/`$` read the same full account names.
      expect(
        summarizeTransaction({
          ...base,
          accountFilter: "\\AExpenses:Food:Bar",
          transaction: move,
        }).amounts,
      ).toEqual([]);
    });

    // The ledger's translator pins these (`python-pattern-cases.ts`): an
    // anchor never matches its own letter, and a bounded repeat matches.
    it("never reads an anchor as its own letter, as the ledger pins", () => {
      expect(makeAccountMatcher("\\AFood")("Expenses:AFood")).toBe(false);
      expect(makeAccountMatcher("\\AAssets:Bank")("Assets:Bank:Checking")).toBe(
        true,
      );
      expect(
        makeAccountMatcher("\\AAssets:Bank")("Liabilities:Assets:Bank"),
      ).toBe(false);
      expect(makeAccountMatcher("Checking\\Z")("Assets:Bank:Checking")).toBe(
        true,
      );
      expect(
        makeAccountMatcher("Checking\\Z")("Assets:Bank:Checking:Old"),
      ).toBe(false);
      expect(makeAccountMatcher("Checking\\Z")("Assets:Bank:CheckingZ")).toBe(
        false,
      );
      expect(makeAccountMatcher("Cas{,2}h")("Assets:Cash")).toBe(true);
    });

    // w31-routine/481: a colon at either end of a plain filter is the
    // component boundary on that side, as the ledger's
    // `makeComponentRunMatcher` reads it. Wrapping the run anyway asked for
    // an empty component next to the colon, so the summary selected none of
    // the postings the ledger returned.
    it("reads a colon at either end as the boundary there, as the ledger does", () => {
      expect(makeAccountMatcher("Assets:Bank:")("Assets:Bank:Checking")).toBe(
        true,
      );
      expect(makeAccountMatcher("Assets:Bank:")("Assets:Bank")).toBe(false);
      expect(makeAccountMatcher("Bank:")("Assets:Bank:Checking")).toBe(true);
      expect(makeAccountMatcher("Bank:")("Assets:FooBank:Main")).toBe(false);
      expect(makeAccountMatcher(":Checking")("Assets:Bank:Checking")).toBe(
        true,
      );
      expect(makeAccountMatcher(":Checking")("Assets:Cash")).toBe(false);
      expect(makeAccountMatcher(":Bank:")("Assets:Bank:Checking")).toBe(true);
      expect(makeAccountMatcher(":Bank:")("Assets:FooBank:Main")).toBe(false);
      expect(makeAccountMatcher(":Assets")("Assets:Bank")).toBe(false);
    });

    // Python's `casefold`, which `bea`'s account filter folds with, spells ß
    // and the capital sharp S as "ss", so `strasse` names the same component
    // as `Straße` and `STRAẞE` there, as the ledger's plain run reads it.
    it("reads ß and ẞ as ss in a plain account filter, as bea's casefold does", () => {
      expect(makeAccountMatcher("strasse")("Assets:Straße:Cash")).toBe(true);
      expect(makeAccountMatcher("straße")("Assets:Straße:Cash")).toBe(true);
      expect(makeAccountMatcher("strasse")("Assets:STRAẞE:Cash")).toBe(true);
      expect(makeAccountMatcher("straße")("Assets:STRAẞE:Cash")).toBe(true);
      expect(makeAccountMatcher("straße")("Assets:Strasse:Cash")).toBe(true);
      expect(makeAccountMatcher("STRAẞE")("Assets:Strasse:Cash")).toBe(true);
      expect(makeAccountMatcher("strasse")("Assets:Strassen:Cash")).toBe(false);
    });

    // A pattern keeps Python `re`'s reading: ß matches ẞ, but never "ss"
    // (the ledger folds the pair to one letter with its `iu` flags; the `i`
    // flag here folds neither spelling to the other, so both sides fold
    // ẞ to ß).
    it("reads ß and ẞ as one letter in a pattern filter, never as ss", () => {
      expect(makeAccountMatcher("^Assets:Straße$")("Assets:STRAẞE")).toBe(true);
      expect(makeAccountMatcher("^Assets:STRAẞE$")("Assets:Straße")).toBe(true);
      expect(makeAccountMatcher("^Assets:Straße$")("Assets:Strasse")).toBe(
        false,
      );
      expect(makeAccountMatcher("^Assets:Strasse$")("Assets:Straße")).toBe(
        false,
      );
    });

    // Python's `\w` and `\b` know every script, as the ledger's translated
    // pattern reads them (`python-pattern.ts`): `\w+` covers the `é` in
    // `Café`, where JavaScript's ASCII `\w` stops at it and every row lost
    // its amount while the ledger returned the transactions.
    it("reads \\w and \\b as Python's unicode word class, not ASCII", () => {
      expect(makeAccountMatcher("^Expenses:\\w+$")("Expenses:Café")).toBe(true);
      expect(makeAccountMatcher("^Expenses:\\w+$")("Expenses:Food")).toBe(true);
      expect(makeAccountMatcher("^Expenses:\\w+$")("Expenses:Café:Bar")).toBe(
        false,
      );
      expect(makeAccountMatcher("\\bCafé\\b")("Expenses:Café")).toBe(true);
      expect(makeAccountMatcher("^[\\w]+$")("Café")).toBe(true);
      expect(makeAccountMatcher("^\\w+$")("Café")).toBe(true);
      expect(makeAccountMatcher("^Expenses:\\d+$")("Expenses:١٢٣")).toBe(true);
    });

    // A class of escapes alone still ends at its `]`: read as open, the `\w`
    // after it was written as class items and selected nothing.
    it("reads what follows a class of escapes outside the class", () => {
      for (const pattern of [
        "^[\\w]+:\\w+:\\w+$",
        "^Assets:[\\w\\-]+:\\w+$",
        "[\\w\\s]+:\\bChecking\\b",
      ]) {
        const matches = makeAccountMatcher(pattern);
        expect(matches("Assets:Bank:Checking")).toBe(true);
        expect(matches("Expenses:Food")).toBe(false);
      }
    });

    // Python reads an escaped punctuation mark as the mark itself, so the
    // pattern the ledger honors must keep selecting here.
    it("reads a punctuation escape as its character, as Python does", () => {
      expect(makeAccountMatcher("Assets\\:Bank")("Assets:Bank:Checking")).toBe(
        true,
      );
      expect(makeAccountMatcher("Expenses\\-Food")("Expenses-Food:Bar")).toBe(
        true,
      );
    });
  });
});

describe("makeAccountMatcher pattern limits", () => {
  const LONG_ACCOUNT = "Expenses:Health:Insurance:GroupTermLife";

  // `probe` is a short text the pattern matches if it runs, so a pattern that
  // is no longer refused fails there, before it meets the long account.
  it.each([
    ["(.|.)*Z", "Z"],
    ["[^](.|.)*Z]", "aZ]"],
    ["[]|(.|.)*Zs]", "Zs]"],
    ["a(?#\\)(.|.)*Z|$", "aZ"],
    // These compile only once their Python syntax is rewritten.
    ["(?i)(.|.)*Z", "Z"],
    ["(?P<name>.|.)*Z", "Z"],
    // Full-width syntax folds to ASCII before it compiles.
    ["(．｜．)＊Z", "Z"],
  ])("compares %s as plain text", (filter, probe) => {
    const matches = makeAccountMatcher(filter);
    expect(matches(probe)).toBe(false);
    expect(matches(foldLedgerAccountFilter(filter))).toBe(true);
    const start = performance.now();
    expect(matches(LONG_ACCOUNT)).toBe(false);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it("limits a pattern's length as the ledger does", () => {
    const pattern = (length: number) => `^${"A".repeat(length - 1)}`;
    const account = "A".repeat(MAX_PATTERN_LENGTH);
    expect(makeAccountMatcher(pattern(MAX_PATTERN_LENGTH))(account)).toBe(true);
    expect(makeAccountMatcher(pattern(MAX_PATTERN_LENGTH + 1))(account)).toBe(
      false,
    );
  });

  it.each([
    "^Expenses:(Food|Rent|Health)",
    ".*health.*",
    "Expenses:.*:.*Life$",
    "\\AExpenses:.*Life\\Z",
    "(?i)insurance:",
    "(?P<leaf>GroupTermLife)$",
    "Health(?#a comment):",
    "[^:]+:Health:",
  ])("runs the ordinary pattern %s", (filter) => {
    expect(makeAccountMatcher(filter)(LONG_ACCOUNT)).toBe(true);
    expect(makeAccountMatcher(filter)("Assets:Cash")).toBe(false);
  });
});

/**
 * Recent activity sums the ledger's decimals (w4/1034): as doubles
 * +9007199254740993 − 9007199254740992 was 0, so a filtered one-dollar net
 * vanished, and large income and transfers lost a digit.
 */
describe("summarizeTransaction exact totals", () => {
  it("keeps a large income's every digit", () => {
    const summary = summarizeTransaction({
      ...base,
      transaction: transaction([
        posting("Assets:QaCash", "9007199254740993"),
        posting("Income:QaSalary", "-9007199254740993"),
      ]),
    });
    expect(summary.kind).toBe("income");
    expect(summary.amounts).toEqual([
      { currency: "USD", value: 9007199254740992, exact: "9007199254740993" },
    ]);
  });

  it("keeps a filtered account's one-dollar net beside amounts a double cannot hold", () => {
    const summary = summarizeTransaction({
      ...base,
      accountFilter: "Assets:QaCash",
      transaction: transaction([
        posting("Assets:QaCash", "9007199254740993"),
        posting("Assets:QaCash", "-9007199254740992"),
        posting("Equity:QaOpening", "-1"),
      ]),
    });
    expect(summary.amounts).toEqual([
      { currency: "USD", value: 1, exact: "1" },
    ]);
  });

  it("keeps the small-net control and drops a genuinely zero net", () => {
    const control = summarizeTransaction({
      ...base,
      accountFilter: "Assets:QaCash",
      transaction: transaction([
        posting("Assets:QaCash", "10.00"),
        posting("Assets:QaCash", "-9.00"),
        posting("Equity:QaOpening", "-1.00"),
      ]),
    });
    expect(control.amounts).toEqual([
      { currency: "USD", value: 1, exact: "1.00" },
    ]);
    const zero = summarizeTransaction({
      ...base,
      accountFilter: "Assets:QaCash",
      transaction: transaction([
        posting("Assets:QaCash", "9007199254740993"),
        posting("Assets:QaCash", "-9007199254740993"),
      ]),
    });
    expect(zero.amounts).toEqual([]);
  });

  it("states a large transfer from its source decimal", () => {
    const summary = summarizeTransaction({
      ...base,
      transaction: transaction([
        posting("Assets:QaCash", "-9007199254740993"),
        posting("Assets:QaReserve", "9007199254740993"),
      ]),
    });
    expect(summary.kind).toBe("transfer");
    expect(summary.amounts).toEqual([
      { currency: "USD", value: 9007199254740992, exact: "9007199254740993" },
    ]);
  });
});
