import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DirectiveType,
  type JournalDirectiveType,
  type JournalTransaction,
} from "@/common/types/journal";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import {
  LedgerProviderContext,
  type LedgerProviderContextType,
} from "@/common/providers/ledger-provider/context";
import { JournalTable } from "../journal-table";
import { JournalFilters } from "../journal-filters";

/**
 * The Journal for reconciling: one line per entry with its date and status,
 * and balance assertions in the flow as checkpoints. Uses the real table,
 * formatter and translations.
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const ledger = {
  ledgerData: { options: { renderCommas: true } },
} as unknown as LedgerProviderContextType;

const posting = (account: string, number: string) => ({
  account,
  units: { number, currency: "USD" },
  cost: null,
  price: null,
  flag: null,
  meta: {},
});

const dinner: JournalTransaction = {
  entry_hash: "dinner",
  directive_type: DirectiveType.TRANSACTION,
  date: "2025-10-11",
  flag: "!",
  payee: "Uncle Boons",
  narration: "Eating out",
  postings: [
    posting("Expenses:Food:Restaurant", "45.19"),
    posting("Liabilities:US:Chase:Slate", "-45.19"),
  ],
  tags: [],
  links: [],
  meta: {},
};

// Sixteen postings to sixteen accounts: a row names two and counts the rest.
const payroll: JournalTransaction = {
  ...dinner,
  entry_hash: "payroll",
  flag: "*",
  payee: "Hoogle",
  narration: "Payroll",
  postings: [
    posting("Assets:US:BofA:Checking", "4500.00"),
    ...Array.from({ length: 15 }, (_, index) =>
      posting(`Income:US:Hoogle:Line${index + 1}`, "-300.00"),
    ),
  ],
};

const balance = (
  hash: string,
  diff: { number: string; currency: string } | null,
) =>
  ({
    entry_hash: hash,
    directive_type: DirectiveType.BALANCE,
    date: "2025-10-08",
    account: "Assets:US:BofA:Checking",
    amount: { number: "2962.67", currency: "USD" },
    diff_amount: diff,
    meta: {},
  }) as unknown as JournalDirectiveType;

async function renderLines(
  entries: JournalDirectiveType[],
  accountFilter = "",
  language = "en",
  clickable = true,
) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  render(
    <LocalizationProvider localization={localization}>
      <LedgerProviderContext.Provider value={ledger}>
        <JournalTable
          layout="lines"
          money={{
            primaryCurrency: "USD",
            incomeRoot: "Income",
            expensesRoot: "Expenses",
            accountFilter,
          }}
          data={entries.map((directive) => ({ directive }))}
          openedAccounts={new Map([["Assets:US:BofA:Checking", "2025-01-01"]])}
          showMetadata={false}
          showPostings={false}
          onEntryClick={clickable ? vi.fn() : undefined}
          ledgerOwner="owner"
          ledgerName="book"
        />
      </LedgerProviderContext.Provider>
    </LocalizationProvider>,
  );
}

describe("the Journal's compact lines", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("marks the pinned column heading for focus scrolling", async () => {
    await renderLines([dinner]);

    const heading = screen
      .getByRole("columnheader", { name: "Date" })
      .closest("thead");
    expect(heading).toHaveAttribute("data-pinned-journal-heading");
    expect(heading).toHaveClass("sticky");
  });

  it.each([true, false])(
    "lets the payee use the width left by its narration (clickable: %s)",
    async (clickable) => {
      let resize: ResizeObserverCallback | undefined;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: ResizeObserverCallback) {
            resize = callback;
          }
          observe() {}
          disconnect() {}
        },
      );
      const narration = "A long description of the brokerage transaction";
      await renderLines(
        [
          { ...dinner, payee: "Broker", narration },
          { ...payroll, payee: null, narration: "Narration without a payee" },
        ],
        "",
        "en",
        clickable,
      );

      const payeeText = screen.getByText("Broker", { exact: true });
      expect(payeeText).toHaveAttribute("translate", "no");
      const payee = clickable ? payeeText.closest("button")! : payeeText;
      expect(payee).toHaveAttribute("title", "Broker");
      expect(payee).toHaveAttribute("dir", "auto");
      const line = payee.parentElement!;
      line.style.columnGap = "8px";
      const description = within(line).getByTitle(narration);
      expect(description).toHaveClass("truncate");
      expect(description.closest('[translate="no"]')).toBeNull();

      // jsdom has no layout. Supply the intrinsic narration width, then
      // resize it as a browser would after a font or container change.
      vi.spyOn(description, "getClientRects").mockReturnValue({
        length: 1,
      } as DOMRectList);
      const narrationWidth = vi.spyOn(description, "scrollWidth", "get");
      narrationWidth.mockReturnValue(80);
      expect(resize).toBeDefined();
      resize?.([], {} as ResizeObserver);
      await waitFor(() =>
        expect(line.style.getPropertyValue("--journal-details-width")).toBe(
          "88px",
        ),
      );
      narrationWidth.mockReturnValue(280);
      resize?.([], {} as ResizeObserver);
      await waitFor(() =>
        expect(line.style.getPropertyValue("--journal-details-width")).toBe(
          "288px",
        ),
      );
      expect(
        screen
          .getByText("Narration without a payee")
          .parentElement!.style.getPropertyValue("--journal-details-width"),
      ).toBe("");
    },
  );

  it("lets wide compact marks share the entry cell and keeps every mark available", async () => {
    const tags = ["trip-new-york-2026", "tax-deductible-travel"];
    const links = ["invoice-2026-0042"];
    await renderLines([{ ...dinner, tags, links }]);

    const marks = [
      ...tags.map((tag) => `#${tag}`),
      ...links.map((link) => `^${link}`),
    ];
    const payee = screen.getByText(dinner.payee!).closest("button")!;
    const wideMarks = within(payee.parentElement!).getByText(marks[0]!, {
      exact: true,
    }).parentElement!;
    expect(wideMarks).toHaveClass("min-w-0", "max-w-[50%]", "flex-wrap");
    expect(wideMarks).not.toHaveClass("shrink-0");
    expect(wideMarks).toHaveAttribute("title", marks.join(" "));
    expect(
      within(wideMarks)
        .getAllByText(/^[#^]/)
        .map((mark) => mark.textContent),
    ).toEqual(marks);
  });

  it("preserves a space for copying before the unit hidden on a phone", async () => {
    await renderLines([dinner]);

    const row = screen.getByRole("row", { name: /Uncle Boons/ });
    const unit = row.querySelector(".max-sm\\:sr-only")!;
    const amount = unit.closest("bdi");
    expect(amount).toHaveTextContent("-45.19 USD");
    expect(unit.textContent).toBe("USD");
    expect(unit.previousElementSibling?.textContent).toBe(" ");
    expect(unit.previousElementSibling).toHaveClass("whitespace-pre");
  });

  it("keeps directive labels and separates non-transaction details on one line", async () => {
    const date = "2026-05-01";
    await renderLines([
      {
        entry_hash: "event",
        directive_type: DirectiveType.EVENT,
        date,
        type: "location",
        description: "New Metropolis",
      },
      {
        entry_hash: "budget",
        directive_type: DirectiveType.CUSTOM,
        date,
        type: "budget",
        values: [
          "Expenses:Food:Restaurant",
          "monthly",
          { number: "600", currency: "USD" },
        ],
      },
      {
        entry_hash: "pad",
        directive_type: DirectiveType.PAD,
        date,
        account: "Equity:OtherComprehensiveIncome",
        source_account: "Equity:Opening-Balances",
      },
      {
        entry_hash: "commodity",
        directive_type: DirectiveType.COMMODITY,
        date,
        currency: "IRAUSD",
        meta: { name: "US 401k and IRA Contributions" },
      },
    ]);

    for (const [label, details] of [
      ["Event", "location · New Metropolis"],
      ["Custom", "Expenses:Food:Restaurant · monthly · 600 USD"],
      ["Pad", "Equity:OtherComprehensiveIncome · from Equity:Opening-Balances"],
      ["Commodity", "IRAUSD · US 401k and IRA Contributions"],
    ]) {
      const button = screen.getByRole("button", {
        name: new RegExp(`^Open entry .* ${label} `),
      });
      expect(button).toHaveTextContent(label);
      expect(button).toHaveClass("shrink-0");
      expect(button.closest("tr")).toHaveTextContent(details);
    }
    expect(
      screen.queryByText("Unknown directive type"),
    ).not.toBeInTheDocument();
  });

  it("gives every line its date and status in columns of their own", async () => {
    await renderLines([dinner]);

    expect(
      screen.getAllByRole("columnheader").map((cell) => cell.textContent),
    ).toEqual([
      "Date",
      "Flag",
      "Entry",
      "Account",
      // The amount and the entry's postings share the last column; a phone
      // leaves the ledger's currency off each figure, so the heading names it.
      "Amount · USDPostings",
    ]);
    const line = screen
      .getByRole("button", { name: /^Open entry .*Uncle Boons/ })
      .closest("tr")!;
    const cells = within(line).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent("2025-10-11");
    // The flag, named for what it means.
    expect(cells[1]).toHaveTextContent("!");
    expect(cells[1]).toHaveTextContent("Pending");
    expect(line).toHaveTextContent("-45.19 USD");
  });

  it.each([
    ["de", "Datum"],
    ["nl", "Datum"],
    ["sk", "Dátum"],
  ])("keeps the %s Date heading on one line", async (language, heading) => {
    await renderLines([dinner], "", language);
    expect(screen.getByRole("columnheader", { name: heading })).toHaveClass(
      "whitespace-nowrap",
    );
  });

  it("marks a balance assertion that matches, and one that is off by how much", async () => {
    await renderLines([
      balance("ok", null),
      balance("off", { number: "12.00", currency: "USD" }),
    ]);

    const [matching, off] = screen
      .getAllByRole("button", {
        name: /^Open entry .* Balance .*Assets:US:BofA:Checking/,
      })
      .map((element) => element.closest("tr")!);
    expect(matching).toHaveTextContent("Matches");
    expect(matching).toHaveTextContent("2,962.67 USD");
    expect(off).toHaveTextContent(
      "Failed · accumulated 2,974.67 USD · 12.00 USD too much",
    );
  });

  // w5/1263: a custom directive's amount read "[object Object]" on its line,
  // and its boolean "true" there and in the button's name.
  it("shows and names a custom directive's amount and boolean as the ledger writes them", async () => {
    await renderLines([
      {
        entry_hash: "goal",
        directive_type: DirectiveType.CUSTOM,
        date: "2026-08-30",
        type: "goal",
        values: [
          "Assets:Bank:Savings",
          { number: "12000.00", currency: "USD" },
          true,
          "3",
          "emergency fund",
        ],
      },
    ]);

    const details = "Assets:Bank:Savings 12,000.00 USD TRUE 3 emergency fund";
    const button = screen.getByRole("button", {
      name: `Open entry 2026-08-30 Custom goal ${details} (row 1)`,
    });
    expect(button.closest("tr")).toHaveTextContent(`goal · ${details}`);
    expect(button.closest("tr")).not.toHaveTextContent("[object Object]");
  });

  it("gives a long note the empty columns and shows its account underneath", async () => {
    const comment =
      "Called the bank about the duplicate charge; refund expected in 5 days";
    await renderLines([
      {
        entry_hash: "note",
        directive_type: DirectiveType.NOTE,
        date: "2026-11-27",
        account: "Assets:Cash",
        comment,
      },
      balance("ok", null),
    ]);

    const line = screen
      .getByRole("button", { name: /^Open entry .* Note / })
      .closest("tr")!;
    const cells = within(line).getAllByRole("cell");
    expect(cells).toHaveLength(3);
    const entry = cells[2];
    expect(entry).toHaveAttribute("colspan", "3");
    expect(
      within(entry).getByText(comment).closest(".whitespace-pre-wrap"),
    ).toBeInTheDocument();
    const secondLine = entry.querySelector("p")!;
    expect(secondLine).toHaveTextContent(/^Assets:Cash$/);
    expect(secondLine.parentElement).not.toHaveClass("@4xl/journal:hidden");
  });

  it("localizes the balance label and the cleared transaction tooltip in Persian", async () => {
    await renderLines(
      [balance("ok", null), { ...dinner, flag: "*" }],
      "",
      "fa",
    );

    expect(
      screen.getByText("مانده", { selector: "button" }),
    ).toBeInTheDocument();
    expect(screen.getByTitle("تأییدشده")).toHaveTextContent(/^\*/);
  });

  // The posting count and the accounts left out printed `String(n)`, and the
  // row position stayed Latin in the buttons' names, beside Persian amounts
  // and the Persian pager (w5/1272).
  it("writes the posting count, the accounts left out and the row in Persian digits", async () => {
    await renderLines([dinner, payroll], "", "fa");

    const toggle = screen.getByRole("button", {
      name: /^نمایش ۱۶ ردیف حسابداری برای .* \(ردیف ۲\)$/,
    });
    expect(toggle).toHaveTextContent(/^۱۶$/);
    expect(screen.getAllByText("+۱۴").length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("button", { name: /\(ردیف ۱\)$/ }).length,
    ).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent(/\+14|\b16\b/);
    for (const button of screen.getAllByRole("button")) {
      expect(button).not.toHaveAccessibleName(/ردیف \d/);
    }
  });

  it("keeps English counts and rows as they were", async () => {
    await renderLines([dinner, payroll]);

    expect(
      screen.getByRole("button", {
        name: /^Show 16 postings for .* \(row 2\)$/,
      }),
    ).toHaveTextContent(/^16$/);
    expect(screen.getAllByText("+14").length).toBeGreaterThan(0);
  });

  // In Beancount `*` marks a confirmed entry. Fourteen catalogs once called it
  // erased, "Gelöscht" and "已清除", beside every such line and on the
  // Status filter (w5/1222).
  it.each([
    ["de", "Bestätigt", "Bestätigte Transaktionen", "Gelöscht"],
    ["zh", "已确认", "已确认的交易", "已清除"],
  ])(
    "names a cleared entry and its filter as confirmed in %s",
    async (language, word, filterName, erased) => {
      await renderLines([{ ...dinner, flag: "*" }], "", language);
      const localization = createLocalization();
      await localization.changeLanguage(language);
      render(
        <LocalizationProvider localization={localization}>
          <JournalFilters
            selectedDirectiveTypes={[DirectiveType.TRANSACTION]}
            onDirectiveTypesChange={vi.fn()}
            selectedTransactionSubtypes={[]}
            onTransactionSubtypesChange={vi.fn()}
            selectedDocumentSubtypes={[]}
            onDocumentSubtypesChange={vi.fn()}
            selectedCustomSubtypes={[]}
            onCustomSubtypesChange={vi.fn()}
            showMetadata={false}
            onShowMetadataChange={vi.fn()}
            showPostings={false}
            onShowPostingsChange={vi.fn()}
          />
        </LocalizationProvider>,
      );

      // The row's flag: its tooltip and the words a screen reader hears.
      expect(screen.getByTitle(word)).toHaveTextContent(`* ${word}`);
      // The filter's visible word sits inside its accessible name.
      expect(
        screen.getByRole("button", { name: filterName }),
      ).toHaveTextContent(`*${word}`);
      expect(document.body).not.toHaveTextContent(erased);
    },
  );
});

describe("the Journal filtered to one account", () => {
  it("signs each line as that account's change, as a statement does", async () => {
    const pay: JournalTransaction = {
      ...dinner,
      entry_hash: "pay",
      flag: "*",
      payee: "Hooli",
      narration: "Payroll",
      postings: [
        posting("Assets:US:BofA:Checking", "2550.60"),
        posting("Income:US:Hooli:Salary", "-2550.60"),
      ],
    };
    const fee: JournalTransaction = {
      ...dinner,
      entry_hash: "fee",
      flag: "*",
      payee: "BANK FEES",
      narration: "Monthly bank fee",
      postings: [
        posting("Expenses:Financial:Fees", "4.00"),
        posting("Assets:US:BofA:Checking", "-4.00"),
      ],
    };
    await renderLines([pay, fee], "Assets:US:BofA:Checking");

    const row = (name: RegExp) =>
      screen
        .getByRole("button", {
          name: new RegExp(`^Open entry .*${name.source}`),
        })
        .closest("tr")!;
    expect(row(/Hooli/)).toHaveTextContent("+2,550.60 USD");
    expect(row(/BANK FEES/)).toHaveTextContent("-4.00 USD");
  });
});

describe("the Journal's layout choice", () => {
  it("switches between compact lines and the day layout", async () => {
    const onDensityChange = vi.fn();
    const localization = createLocalization();
    await localization.changeLanguage("en");
    render(
      <LocalizationProvider localization={localization}>
        <JournalFilters
          selectedDirectiveTypes={[DirectiveType.TRANSACTION]}
          onDirectiveTypesChange={vi.fn()}
          selectedTransactionSubtypes={[]}
          onTransactionSubtypesChange={vi.fn()}
          selectedDocumentSubtypes={[]}
          onDocumentSubtypesChange={vi.fn()}
          selectedCustomSubtypes={[]}
          onCustomSubtypesChange={vi.fn()}
          showMetadata={false}
          onShowMetadataChange={vi.fn()}
          showPostings={false}
          onShowPostingsChange={vi.fn()}
          density="compact"
          onDensityChange={onDensityChange}
        />
      </LocalizationProvider>,
    );

    const layout = screen.getByRole("group", { name: "Layout" });
    expect(
      within(layout).getByRole("button", { name: "Compact" }),
    ).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(
      within(layout).getByRole("button", { name: "Comfortable" }),
    );
    expect(onDensityChange).toHaveBeenCalledWith("comfortable");
  });
});
