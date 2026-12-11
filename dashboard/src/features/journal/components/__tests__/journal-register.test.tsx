import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DirectiveType,
  type JournalBalance,
  type JournalTransaction,
} from "@/common/types/journal";
import {
  LedgerProviderContext,
  type LedgerProviderContextType,
} from "@/common/providers/ledger-provider/context";
import { formatSourceDecimal } from "@/common/lib/format/format-number";
import type { ConversionOption } from "@/common/types/chart";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { JournalTable, type JournalTableItem } from "../journal-table";

/**
 * An account's journal is the Journal's own list — the compact lines or the
 * days, as the reader chose — with what each entry did to the account and
 * where the account then stood. Its figures are the ledger's, in the reader's
 * language, every source digit kept (w2/119, w2/137).
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

afterEach(cleanup);

const LAYOUTS = ["lines", "days"] as const;
type Layout = (typeof LAYOUTS)[number];
type Language = "en" | "de" | "fa";

const account = "Assets:US:BofA:Checking";

const paycheck: JournalTransaction = {
  directive_type: DirectiveType.TRANSACTION,
  entry_hash: "synthetic-paycheck",
  date: "2026-11-01",
  flag: "*",
  payee: "Synthetic Employer",
  narration: "Payroll",
  tags: [],
  links: [],
  postings: [
    { account, units: { number: "2550.60", currency: "USD" } },
    {
      account: "Income:US:Synthetic:Salary",
      units: { number: "-2550.60", currency: "USD" },
    },
  ],
};

const rent: JournalTransaction = {
  ...paycheck,
  entry_hash: "synthetic-rent",
  date: "2026-11-02",
  payee: "Synthetic Landlord",
  narration: "Rent",
  postings: [
    { account, units: { number: "-1200.00", currency: "USD" } },
    {
      account: "Expenses:Home:Rent",
      units: { number: "1200.00", currency: "USD" },
    },
  ],
};

async function renderRegister(
  layout: Layout,
  data: JournalTableItem[],
  {
    language = "en",
    renderCommas = true,
    registerAccount = account,
    conversion,
    recordedScales,
    onEntryClick = vi.fn(),
  }: {
    language?: Language;
    renderCommas?: boolean;
    registerAccount?: string | null;
    conversion?: ConversionOption;
    recordedScales?: ReadonlyMap<string, number>;
    onEntryClick?: Parameters<typeof JournalTable>[0]["onEntryClick"];
  } = {},
) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  const ledger = {
    ledgerData: { options: { renderCommas } },
  } as unknown as LedgerProviderContextType;
  render(
    <LocalizationProvider localization={localization}>
      <LedgerProviderContext.Provider value={ledger}>
        <div dir={localization.i18n.dir()} lang={language}>
          <JournalTable
            layout={layout}
            money={{
              primaryCurrency: "USD",
              incomeRoot: "Income",
              expensesRoot: "Expenses",
              accountFilter: registerAccount ?? "",
            }}
            register={
              registerAccount === null
                ? undefined
                : {
                    account: registerAccount,
                    withChildren: true,
                    conversion,
                    recordedScales,
                  }
            }
            data={data}
            showMetadata={false}
            showPostings={false}
            ledgerOwner="alice"
            ledgerName="books"
            onEntryClick={onEntryClick}
          />
        </div>
      </LedgerProviderContext.Provider>
    </LocalizationProvider>,
  );
  return {
    table: screen.getByRole("table"),
    t: (key: string) => localization.i18n.t(key),
  };
}

/** The entry row whose open control names `payee`, in any language. */
function rowOf(payee: string) {
  const opener = screen.getAllByRole("button").filter(
    (button) =>
      // The postings toggle names the entry too; it discloses.
      !button.hasAttribute("aria-expanded") &&
      (button.getAttribute("aria-label") ?? "").includes(payee),
  );
  expect(opener).toHaveLength(1);
  return opener[0].closest("tr")!;
}

/**
 * The amounts a row writes, each one isolated run of sign, figure and unit
 * (the day layout draws a phone's copy beside the wide one; CSS shows one).
 */
function amountsIn(container: HTMLElement) {
  const runs = Array.from(container.querySelectorAll("bdi"));
  for (const run of runs) expect(run).toHaveAttribute("dir", "ltr");
  return [...new Set(runs.map((run) => run.textContent))];
}

/** The figures written after a row's "Balance" label. */
function balanceIn(row: HTMLElement, label: string) {
  const named = within(row).getAllByText(label, { exact: false });
  return [...new Set(named.flatMap((name) => amountsIn(name.parentElement!)))];
}

describe.each(LAYOUTS)("an account's journal (%s)", (layout) => {
  it.each(["at_cost", "at_value"] as const)(
    "keeps recorded ETH precision at %s",
    async (conversion) => {
      const change = "0.002345678901234567";
      const balance = "0.003580246791358023";
      const { t } = await renderRegister(
        layout,
        [
          {
            directive: {
              ...paycheck,
              postings: [
                { account, units: { number: change, currency: "ETH" } },
              ],
            },
            change: { ETH: change },
            balance: { ETH: balance },
          },
        ],
        { conversion },
      );
      const row = rowOf("Synthetic Employer");
      expect(amountsIn(row)).toContain(`+${change} ETH`);
      expect(balanceIn(row, t("journal.balanceHeader"))).toEqual([
        `${balance} ETH`,
      ]);
    },
  );

  it("keeps a carried ETH balance at the ledger's precision", async () => {
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "2550.60" },
          balance: { USD: "53999.99683", ETH: "0.003580246791358023" },
        },
      ],
      {
        conversion: "at_cost",
        recordedScales: new Map([
          ["ETH", 18],
          ["USD", 9],
        ]),
      },
    );
    expect(
      balanceIn(rowOf("Synthetic Employer"), t("journal.balanceHeader")),
    ).toEqual(["54,000.00 USD", "0.003580246791358023 ETH"]);
  });

  it("bounds a BTC quotient at the eight recorded decimal places", async () => {
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: {
            ...paycheck,
            postings: [
              { account, units: { number: "0.00000001", currency: "BTC" } },
            ],
          },
          balance: { BTC: "0.003580249123456789012345678" },
        },
      ],
      { conversion: "at_value" },
    );
    expect(
      balanceIn(rowOf("Synthetic Employer"), t("journal.balanceHeader")),
    ).toEqual(["0.00358025 BTC"]);
  });

  it("rounds converted ISO figures using the precision recorded on the page", async () => {
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "-0.00170" },
          balance: { USD: "53999.99683", VACHR: "25" },
        },
      ],
      { conversion: "at_cost" },
    );
    const row = rowOf("Synthetic Employer");

    expect(balanceIn(row, t("journal.balanceHeader"))).toEqual([
      "54,000.00 USD",
      "25 VACHR",
    ]);
    expect(amountsIn(row)).toContain("0.00 USD");
    expect(amountsIn(row)).not.toContain("-0.00170 USD");
  });

  const opening: JournalTransaction = {
    ...rent,
    flag: "S",
    meta: null,
    postings: [
      {
        account,
        units: { number: "14.163", currency: "RGAGX" },
        cost: { number: "76.25", currency: "USD", date: "2016-05-31" },
      },
      {
        account: "Equity:Opening-Balances",
        units: { number: "-1079.92875", currency: "USD" },
      },
    ],
  };

  it.each([
    ["S", "at_cost"],
    ["C", "at_value"],
    ["P", "at_cost"],
  ] as const)(
    "rounds %s report rows and their page at %s using written USD precision",
    async (flag, conversion) => {
      const { t } = await renderRegister(
        layout,
        [
          {
            directive: paycheck,
            change: { USD: "0.00210" },
            balance: { USD: "49799.99931" },
          },
          {
            directive: { ...opening, flag },
            change: { USD: "1079.92875" },
            balance: { USD: "1079.92875" },
          },
        ],
        { conversion },
      );
      const payroll = rowOf("Synthetic Employer");
      expect(amountsIn(payroll)).toContain("0.00 USD");
      expect(balanceIn(payroll, t("journal.balanceHeader"))).toEqual([
        "49,800.00 USD",
      ]);
      expect(amountsIn(rowOf("Synthetic Landlord"))).toContain("+1,079.93 USD");
    },
  );

  it("keeps a source transaction's five-place USD precision with flag S", async () => {
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "0.00210" },
          balance: { USD: "49799.99931" },
        },
        {
          directive: {
            ...opening,
            meta: { filename: "main.bean", lineno: 32 },
          },
          change: { USD: "1079.92875" },
          balance: { USD: "1079.92875" },
        },
      ],
      { conversion: "at_cost" },
    );
    const payroll = rowOf("Synthetic Employer");
    expect(amountsIn(payroll)).toContain("+0.00210 USD");
    expect(balanceIn(payroll, t("journal.balanceHeader"))).toEqual([
      "49,799.99931 USD",
    ]);
  });

  it("uses written sub-cent precision across the whole journal page", async () => {
    const fractional: JournalTransaction = {
      ...rent,
      postings: [
        {
          account,
          units: { number: "0.0040", currency: "USD" },
        },
      ],
    };
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "0.00125" },
          balance: { USD: "53999.99683" },
        },
        {
          directive: fractional,
          change: { USD: "0.0040" },
          balance: { USD: "53999.99853" },
        },
      ],
      { conversion: "at_value" },
    );
    const earlier = rowOf("Synthetic Employer");

    expect(amountsIn(earlier)).toContain("+0.0013 USD");
    expect(balanceIn(earlier, t("journal.balanceHeader"))).toEqual([
      "53,999.9968 USD",
    ]);
    expect(amountsIn(rowOf("Synthetic Landlord"))).toContain("+0.0040 USD");
  });

  const split: JournalTransaction = {
    ...paycheck,
    postings: [
      {
        account,
        units: { number: "3.333333333333333333333333333", currency: "USD" },
      },
      {
        account,
        units: { number: "6.666666666666666666666666667", currency: "USD" },
      },
      { account: "Assets:Cash", units: { number: "-10.00", currency: "USD" } },
    ],
  };

  it.each(["at_cost", "at_value", "units"] as const)(
    "bounds a long ISO amount and balance at %s",
    async (conversion) => {
      const exact = "10.00000000000000000000000000";
      const { t } = await renderRegister(
        layout,
        [
          {
            directive: split,
            change: { USD: exact },
            balance: { USD: exact },
          },
        ],
        { conversion },
      );
      const row = rowOf("Synthetic Employer");
      expect(amountsIn(row)).toContain("+10.00 USD");
      expect(balanceIn(row, t("journal.balanceHeader"))).toEqual(["10.00 USD"]);
    },
  );

  it("excludes long ISO units from the page's recorded precision", async () => {
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: split,
          change: { USD: "10.00" },
          balance: { USD: "10.00" },
        },
        {
          directive: rent,
          change: { USD: "-1200.00" },
          balance: { USD: "12.345678" },
        },
      ],
      { conversion: "at_cost" },
    );
    expect(
      balanceIn(rowOf("Synthetic Landlord"), t("journal.balanceHeader")),
    ).toEqual(["12.35 USD"]);
  });

  it.each([
    ["en", "+2,550.60 USD", "2,754.06 USD"],
    ["de", "+2.550,60 USD", "2.754,06 USD"],
    ["fa", "+۲٬۵۵۰٫۶۰ USD", "۲٬۷۵۴٫۰۶ USD"],
  ] as const)(
    "writes each entry's change and the running balance in %s",
    async (language, change, balance) => {
      const { table, t } = await renderRegister(
        layout,
        [
          {
            directive: paycheck,
            change: { USD: "2550.60" },
            balance: { USD: "2754.06" },
          },
        ],
        { language },
      );

      expect(table).toHaveAccessibleName(t("journal.accountJournalTable"));
      const row = rowOf("Synthetic Employer");
      // The change and the balance; the account holds the entry in the unit
      // its change is in, so no separate Units.
      expect(amountsIn(row).sort()).toEqual([balance, change].sort());
      expect(balanceIn(row, t("journal.balanceHeader"))).toEqual([balance]);
      expect(row).not.toHaveTextContent(t("journal.unitsHeader"));
    },
  );

  it("signs money in with + in the money-in colour, and money out with −", async () => {
    await renderRegister(layout, [
      {
        directive: rent,
        change: { USD: "-1200.00" },
        balance: { USD: "1554.06" },
      },
      {
        directive: paycheck,
        change: { USD: "2550.60" },
        balance: { USD: "2754.06" },
      },
    ]);

    const moneyIn = amountsIn(rowOf("Synthetic Employer"));
    expect(moneyIn).toContain("+2,550.60 USD");
    const moneyOut = amountsIn(rowOf("Synthetic Landlord"));
    expect(moneyOut).toContain("-1,200.00 USD");
    expect(moneyOut).not.toContain("+1,200.00 USD");

    for (const run of screen.getAllByText(
      (_, element) =>
        element?.tagName === "BDI" && element.textContent === "+2,550.60 USD",
    ))
      expect(run.parentElement).toHaveClass("text-chart-2");
    for (const run of screen.getAllByText(
      (_, element) =>
        element?.tagName === "BDI" && element.textContent === "-1,200.00 USD",
    ))
      expect(run.parentElement).not.toHaveClass("text-chart-2");
    // A balance is where the account stands, not money in: never signed.
    expect(amountsIn(rowOf("Synthetic Employer"))).toContain("2,754.06 USD");
  });

  it("keeps the ledger's own decimal when render_commas is off", async () => {
    await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "2550.60" },
          balance: { USD: "2754.06" },
        },
      ],
      { language: "de", renderCommas: false },
    );

    expect(amountsIn(rowOf("Synthetic Employer")).sort()).toEqual(
      ["+2550.60 USD", "2754.06 USD"].sort(),
    );
  });

  it("keeps every source digit of a balance past 2^53", async () => {
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "2550.60" },
          balance: { USD: "9007199254740993.00" },
        },
      ],
      { language: "de" },
    );

    expect(
      balanceIn(rowOf("Synthetic Employer"), t("journal.balanceHeader")),
    ).toEqual(["9.007.199.254.740.993,00 USD"]);
  });

  describe("a balance the entry brings to zero (w5/1253)", () => {
    // The ledger sends an empty inventory for a zero balance.
    const payoff: JournalTransaction = {
      ...paycheck,
      entry_hash: "synthetic-payoff",
      payee: "Synthetic Card",
      narration: "Paying off credit card",
      postings: [
        {
          account: "Liabilities:Card",
          units: { number: "663.81", currency: "USD" },
        },
        { account, units: { number: "-663.81", currency: "USD" } },
      ],
    };

    it.each([
      ["en", "0 USD"],
      ["fa", "۰ USD"],
    ] as const)(
      "reads 0 in the currency it moved, in %s",
      async (language, zero) => {
        const { t } = await renderRegister(
          layout,
          [{ directive: payoff, change: { USD: "663.81" }, balance: {} }],
          { language, registerAccount: "Liabilities:Card" },
        );

        expect(
          balanceIn(rowOf("Synthetic Card"), t("journal.balanceHeader")),
        ).toEqual([zero]);
      },
    );

    it("keeps the currencies the account still holds beside the zero", async () => {
      const { t } = await renderRegister(
        layout,
        [
          {
            directive: payoff,
            change: { USD: "663.81" },
            balance: { EUR: "12.34" },
          },
        ],
        { registerAccount: "Liabilities:Card" },
      );

      expect(
        balanceIn(rowOf("Synthetic Card"), t("journal.balanceHeader")),
      ).toEqual(["12.34 EUR", "0 USD"]);
    });

    it("reads a zero posting's own currency when nothing moved", async () => {
      const contribution: JournalTransaction = {
        ...paycheck,
        entry_hash: "synthetic-zero-contribution",
        payee: "Synthetic Payroll",
        postings: [
          {
            account: "Assets:Retirement",
            units: { number: "0.00", currency: "IRAUSD" },
          },
          {
            account: "Income:Allowance",
            units: { number: "0.00", currency: "IRAUSD" },
          },
        ],
      };
      const { t } = await renderRegister(
        layout,
        [{ directive: contribution, change: {}, balance: {} }],
        { registerAccount: "Assets:Retirement" },
      );

      expect(
        balanceIn(rowOf("Synthetic Payroll"), t("journal.balanceHeader")),
      ).toEqual(["0 IRAUSD"]);
    });

    it("reads a lot received at zero cost in its cost's currency, never its units", async () => {
      const grant: JournalTransaction = {
        ...paycheck,
        entry_hash: "synthetic-zero-cost-grant",
        payee: "Synthetic Grant",
        postings: [
          {
            account: "Assets:Brokerage",
            units: { number: "100", currency: "QAZC" },
            cost: {
              number: "0",
              currency: "USD",
              date: "2026-11-01",
              label: null,
            },
          },
          {
            account: "Income:Grants",
            units: { number: "0", currency: "USD" },
          },
        ],
      };
      const { t } = await renderRegister(
        layout,
        [{ directive: grant, change: {}, balance: {} }],
        { registerAccount: "Assets:Brokerage" },
      );

      const row = rowOf("Synthetic Grant");
      expect(balanceIn(row, t("journal.balanceHeader"))).toEqual(["0 USD"]);
      expect(amountsIn(row)).not.toContain("0 QAZC");
    });
  });

  it("names the units the account holds where they differ from the change", async () => {
    // Bought at cost: the change is in dollars, the account holds shares.
    const purchase: JournalTransaction = {
      ...paycheck,
      entry_hash: "synthetic-purchase",
      payee: "Synthetic Broker",
      narration: "Buy shares",
      postings: [
        {
          account: "Assets:Brokerage:VHT",
          units: { number: "10", currency: "VHT" },
          cost: {
            number: "166.543",
            currency: "USD",
            date: "2026-11-01",
            label: null,
          },
        },
        {
          account: "Assets:Brokerage:Cash",
          units: { number: "-1665.43", currency: "USD" },
        },
      ],
    };
    const { t } = await renderRegister(
      layout,
      [
        {
          directive: purchase,
          change: { USD: "1665.43" },
          balance: { USD: "1665.43" },
        },
      ],
      { registerAccount: "Assets:Brokerage:VHT" },
    );

    const row = rowOf("Synthetic Broker");
    expect(amountsIn(row)).toEqual(
      expect.arrayContaining(["+1,665.43 USD", "10 VHT"]),
    );
    const units = within(row).getAllByText(t("journal.unitsHeader"), {
      exact: false,
    });
    expect(units.length).toBeGreaterThan(0);
    for (const label of units) {
      expect(label).toHaveClass("sr-only");
      expect(amountsIn(label.parentElement!)).toEqual(["10 VHT"]);
    }
  });

  it("isolates every figure under a right-to-left page, and only the figures", async () => {
    const transfer: JournalTransaction = {
      ...paycheck,
      entry_hash: "rtl-account-transaction",
      payee: "رستوران",
      narration: "Synthetic multi-unit transfer",
      postings: [
        {
          account: "Assets:Wallet:BTC",
          units: { number: "-0.00020000", currency: "BTC" },
        },
        {
          account: "Assets:Wallet:VEA",
          units: { number: "4", currency: "VEA" },
        },
        {
          account: "Expenses:Food",
          units: { number: "33.71", currency: "USD" },
        },
      ],
    };
    await renderRegister(
      layout,
      [
        {
          directive: transfer,
          change: { USD: "-33.7100", EUR: "12.3400" },
          balance: { USD: "-98.7654321", EUR: "0.00000000" },
        },
      ],
      { language: "fa", registerAccount: "Assets:Wallet" },
    );

    const row = rowOf("رستوران");
    // Persian digits, as the period table above writes them (w2/137).
    const persian = (number: string, currency: string) =>
      `${formatSourceDecimal(number, true, "fa")} ${currency}`;
    expect(amountsIn(row).sort()).toEqual(
      [
        // The change, signed; the units the wallet holds; the balance.
        persian("-33.7100", "USD"),
        `+${persian("12.3400", "EUR")}`,
        persian("-0.00020000", "BTC"),
        persian("4", "VEA"),
        persian("-98.7654321", "USD"),
        persian("0.00000000", "EUR"),
      ].sort(),
    );
    // The payee takes its own direction (w2/138), never a left-to-right run.
    const payee = within(row).getByText("رستوران");
    expect(payee).toHaveAttribute("translate", "no");
    expect(payee.closest("button")).not.toBeNull();
    expect(payee.closest("bdi")).toBeNull();
    expect(payee.closest("[dir=rtl]")).not.toBeNull();
  });

  it("gives a balance assertion its asserted amount and no running balance", async () => {
    const assertion: JournalBalance = {
      directive_type: DirectiveType.BALANCE,
      entry_hash: "synthetic-balance-assertion",
      date: "2026-11-03",
      account,
      amount: { number: "2754.06", currency: "USD" },
      tolerance: null,
      diff_amount: null,
    };
    await renderRegister(layout, [
      { directive: assertion, change: {}, balance: { USD: "2754.06" } },
    ]);

    const row = screen
      .getByRole("button", { name: /^Open entry 2026-11-03 Balance/ })
      .closest("tr")!;
    // The statement's figure, once; a running balance only moves with a
    // transaction.
    expect(amountsIn(row)).toEqual(["2,754.06 USD"]);
  });

  it("opens an entry from its name and its postings from their toggle", async () => {
    const onEntryClick = vi.fn();
    await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "2550.60" },
          balance: { USD: "2754.06" },
        },
      ],
      { onEntryClick },
    );
    const user = userEvent.setup();
    const row = rowOf("Synthetic Employer");

    await user.click(
      within(row).getByRole("button", {
        name: "Open entry 2026-11-01 Synthetic Employer Payroll (row 1)",
      }),
    );
    expect(onEntryClick).toHaveBeenCalledExactlyOnceWith(
      paycheck,
      expect.any(HTMLElement),
    );

    const toggle = within(row).getByRole("button", { expanded: false });
    await user.click(toggle);
    const postings = document.getElementById(
      toggle.getAttribute("aria-controls")!,
    )!;
    expect(within(postings).getAllByRole("listitem")).toHaveLength(2);
    expect(onEntryClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the Journal's own rows free of an account's change and balance", async () => {
    const { table, t } = await renderRegister(
      layout,
      [
        {
          directive: paycheck,
          change: { USD: "2550.60" },
          balance: { USD: "6377.23" },
        },
      ],
      { registerAccount: null },
    );

    expect(table).toHaveAccessibleName(t("journal.journalTable"));
    expect(table).not.toHaveTextContent(t("journal.balanceHeader"));
    expect(table).not.toHaveTextContent("6,377.23");
  });
});

describe("an account's compact lines", () => {
  it.each([true, false])(
    "gives large figures room to wrap inside the amount column (register: %s)",
    async (register) => {
      const amount = "1500000000.00";
      await renderRegister(
        "lines",
        [
          {
            directive: {
              ...paycheck,
              postings: [
                { account, units: { number: amount, currency: "IDR" } },
                {
                  account: "Income:Contract",
                  units: { number: "-" + amount, currency: "IDR" },
                },
              ],
            },
            change: { IDR: amount },
            balance: { IDR: amount },
          },
        ],
        { registerAccount: register ? account : null },
      );

      const row = rowOf("Synthetic Employer");
      const figures = within(row)
        .getAllByRole("cell")
        .at(-1)!.firstElementChild!;
      // jsdom has no layout. The browser check measures where these figures
      // wrap when their column no longer fits them side by side (w5/1623).
      expect(figures).toHaveClass("sm:flex-wrap");
      expect(figures.firstElementChild).toHaveClass("max-w-full");
      if (register) {
        expect(figures.children[1]).toHaveClass("sm:min-w-36", "max-w-full");
      }
      expect(figures).toHaveTextContent("+1,500,000,000.00 IDR");
    },
  );

  it("names the balance beside the amount in the heading", async () => {
    await renderRegister("lines", [
      {
        directive: paycheck,
        change: { USD: "2550.60" },
        balance: { USD: "2754.06" },
      },
    ]);

    // The amount, the account's balance and the entry's postings share the
    // last column, in that order; a phone names the currency instead.
    expect(
      screen.getAllByRole("columnheader").map((cell) => cell.textContent),
    ).toEqual([
      "Date",
      "Flag",
      "Entry",
      "Account",
      "Amount · USDBalancePostings",
    ]);
  });

  it("gives a note the Account column's width and names its account underneath", async () => {
    const comment = "Called the bank about the duplicate charge";
    await renderRegister("lines", [
      {
        directive: {
          directive_type: DirectiveType.NOTE,
          entry_hash: "synthetic-note",
          date: "2026-11-04",
          account,
          comment,
        },
        change: {},
        balance: { USD: "2754.06" },
      },
    ]);

    const row = screen
      .getByRole("button", { name: /^Open entry 2026-11-04 Note/ })
      .closest("tr")!;
    const cells = within(row).getAllByRole("cell");
    expect(cells).toHaveLength(4);
    expect(cells[2]).toHaveAttribute("colspan", "2");
    expect(within(cells[2]).getByText(comment)).toBeInTheDocument();
    expect(cells[2].querySelector("p")).toHaveTextContent(account);
    expect(cells[3].textContent).toBe("");
  });

  it("leaves the heading's currency off each figure on a phone, still read out", async () => {
    await renderRegister("lines", [
      {
        directive: paycheck,
        change: { USD: "2550.60", VACHR: "8" },
        balance: { USD: "2754.06", VACHR: "16" },
      },
    ]);

    const row = rowOf("Synthetic Employer");
    const currency = (code: string) =>
      Array.from(row.querySelectorAll("bdi > span")).filter(
        (unit) => unit.textContent?.trim() === code,
      );
    // The ledger's own currency: named once, in the heading.
    expect(currency("USD")).toHaveLength(2);
    for (const unit of currency("USD"))
      expect(unit).toHaveClass("max-sm:sr-only");
    // Any other unit stays, under its figure.
    expect(currency("VACHR")).toHaveLength(2);
    for (const unit of currency("VACHR"))
      expect(unit).toHaveClass("max-sm:block");
  });
});
