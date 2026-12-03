import { parseDirectiveText } from "@/features/ledger/utils/directive-text";
import {
  checkBudgetAccountsExist,
  extractDirectiveBudgetAccounts,
  fileBudgetAccounts,
  extractSingleBudget,
  ledgerOpensUnder,
  unmatchedBudgetCurrency,
  withBudgetIssues,
} from "@/features/ledger/utils/budget-account-check";
import { ValidationError } from "@/shared/errors";

describe("extractDirectiveBudgetAccounts", () => {
  it("extracts custom budget accounts with their directive index and same-call opens", () => {
    const directives = parseDirectiveText(
      [
        "; heading comment",
        '2026-01-01 open Expenses:Travel USD, EUR "FIFO" ; trips',
        "2026-01-01 open Expenses:Home",
        '2026-08-30 custom "fava-option" "default-file" "main.bean"',
        "; budget comment",
        '2026-08-30 custom "budget" Expenses:Food "monthly" 500.00 USD ; note',
        '2026-08-30 custom "budget" Expenses:日本 "monthly" 10000 JPY',
      ].join("\n"),
    );
    expect(extractDirectiveBudgetAccounts(directives)).toEqual({
      budgets: [
        { index: 3, account: "Expenses:Food", currency: "USD" },
        { index: 4, account: "Expenses:日本", currency: "JPY" },
      ],
      openedInCall: [
        {
          account: "Expenses:Travel",
          currencies: ["USD", "EUR"],
          where: "directive 0 of this call",
        },
        {
          account: "Expenses:Home",
          currencies: [],
          where: "directive 1 of this call",
        },
      ],
    });
  });

  it("ignores non-budget custom directives and non-account tokens", () => {
    const directives = parseDirectiveText(
      [
        '2026-08-30 custom "budget-note" Expenses:NoSuch "x"',
        '2026-08-30 custom "budget" "quoted-not-account" "monthly" 100 USD',
        '2026-08-30 custom "budget" 100.00 USD',
        '2026-08-30 custom "budget" ; comment only',
      ].join("\n"),
    );
    expect(extractDirectiveBudgetAccounts(directives)).toEqual({
      budgets: [],
      openedInCall: [],
    });
  });
});

describe("extractSingleBudget", () => {
  it("extracts a custom budget account after leading blank lines and comments", () => {
    expect(
      extractSingleBudget(
        '\n; monthly budget\r\n2026-02-10 custom "budget" Expenses:Food:Dining "monthly" 100 USD ; note\r\n',
      ),
    ).toEqual({ account: "Expenses:Food:Dining", currency: "USD" });
    expect(
      extractSingleBudget(
        '2026-02-10\tcustom\t"budget"\tExpenses:日本\t"monthly"\t10000 JPY',
      ),
    ).toEqual({ account: "Expenses:日本", currency: "JPY" });
  });

  // w31/276: Beancount reads a number expression wherever a budget's amount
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
    ).toEqual({ account: "Expenses:Food", currency });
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
    ).toEqual({ account: "Expenses:Food" });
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
    "finds a budget under a %s line Beancount skips, %s (w31/099)",
    (start, _case, quote) => {
      expect(
        extractSingleBudget(
          `${start} Monthly caps${quote}\n2026-02-10 custom "budget" Expenses:NoSuch "monthly" 100 USD\n`,
        )?.account,
      ).toBe("Expenses:NoSuch");
    },
  );

  // w31/269: stock's lexer reads a tag line (`#TODO`) as tokens, not as a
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

  // w31/100: the engine reads text past a leading byte-order mark, so a `#`
  // line 1 behind one is still skipped.
  it.each([
    ["without a quote", ""],
    ["with an unmatched quote", ' "q'],
  ])(
    "finds a budget under a first-line # line %s behind a byte-order mark (w31/100)",
    (_case, quote) => {
      expect(
        extractSingleBudget(
          `\uFEFF# a${quote}\n2026-02-10 custom "budget" Expenses:Nope "monthly" 100 USD\n`,
        )?.account,
      ).toBe("Expenses:Nope");
    },
  );

  it("finds a first-line budget behind a byte-order mark (w31/100)", () => {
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
    expect(
      extractSingleBudget(
        '2026-02-10 custom "budget" "quoted" "monthly" 100 USD',
      ),
    ).toBeUndefined();
    expect(extractSingleBudget("; comment only\n")).toBeUndefined();
  });
});

// w31/168: what a file write adds is read from the whole file it leaves.
describe("fileBudgetAccounts", () => {
  it("reads each budget's account and line, and the file's opens, as the engine reads them", () => {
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
      "",
    ].join("\n");
    expect(fileBudgetAccounts(file)).toEqual({
      budgets: [
        { line: 4, account: "Expenses:Food:Grocery", currency: "USD" },
        { line: 13, account: "Expenses:日本", currency: "JPY" },
      ],
      opens: [
        { line: 3, account: "Expenses:Food:Groceries", currencies: ["USD"] },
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
) => ({
  directive_type: "Open",
  account,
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
      openedInCall: [{ account: "Expenses:Travel:Flights", currencies: [] }],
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
      [{ account: "Expenses:Food:Abroad", currencies: ["EUR"] }],
    );
    expect(await widened.issues).toEqual([]);
    const [issue] = await check(
      { account: "Expenses:Travel", currency: "USD" },
      [],
      [
        {
          account: "Expenses:Travel",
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
      { account: "Expenses:Food", currencies: [] },
      {
        account: "Expenses:Food:Abroad",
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
