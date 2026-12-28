import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionConfigForm } from "../transaction-config-form";
import { ConfigureStep } from "..";
import { parseCSVContent } from "../../../../hooks/use-csv-parser";
import type {
  AmountColumnCurrency,
  ImportResult,
  ImportTransaction,
  ParsedRow,
} from "../../../../types";

// The duplicate check reads the ledger; these rows are new (w2/122).
vi.mock("../../../../hooks/use-import-duplicates", () => ({
  useImportDuplicates: () => new Set<string>(),
}));
// No account directory: the account-availability check stays out of the way.
vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({ data: undefined, loading: false }),
}));

/**
 * A bank file's `€-1.25` was prepared as -1.25 USD: the symbol was stripped to
 * read the number, and every selected row took the one Currency (w4/m44).
 * Configure now refuses a selected row whose own symbol names other
 * currencies, says which rows and why, and sends nothing until the reader
 * chooses the matching currency or deselects the rows.
 */
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    // Parameters are echoed so assertions can see what the message names.
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));

vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({
    value,
    onValueChange,
    placeholder,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    placeholder?: string;
  }) => (
    <input
      aria-label={placeholder ?? "account"}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  ),
  CurrencyCombobox: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      aria-label="currency"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  ),
}));

vi.mock("../../../../hooks/use-ai-categorization", () => ({
  useAICategorization: () => ({
    categorizeTransactions: vi.fn(),
    loading: false,
  }),
}));

const row = (
  id: string,
  amountInput: string,
  options: Partial<ParsedRow> = {},
): ParsedRow => ({
  id,
  date: "2026-10-21",
  payee: `qa ${id}`,
  description: "qa currency token",
  amount: 0,
  amountInput,
  ...options,
});

const MIXED = [row("euro", "€-1.25"), row("pound", "£2.50")];

// The ledger accepts every batch these cases send.
const onSubmit = vi.fn<
  (transactions: ImportTransaction[]) => Promise<ImportResult>
>(async () => ({
  success: true,
  message: null,
  successCount: 1,
}));

function renderForm(rows: ParsedRow[], amountCurrency?: AmountColumnCurrency) {
  render(
    <TransactionConfigForm
      rows={rows}
      amountCurrency={amountCurrency}
      ledgerId="owner/ledger"
      configDraft={null}
      onConfigDraftChange={() => {}}
      onSubmit={onSubmit}
      onBack={() => {}}
    />,
  );
}

async function mapAccounts(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByLabelText("importer.configure.sourceAccountPlaceholder"),
    "Assets:Cash",
  );
  for (const target of screen.getAllByLabelText(
    "importer.accountMapping.selectAccountPlaceholder",
  )) {
    await user.type(target, "Expenses:Food");
  }
}

async function chooseCurrency(
  user: ReturnType<typeof userEvent.setup>,
  currency: string,
) {
  await user.clear(screen.getByLabelText("currency"));
  await user.type(screen.getByLabelText("currency"), currency);
}

const importButton = () =>
  screen.getByRole("button", { name: /importer\.configure\.importButton/ });

const conflictAlert = () =>
  screen
    .queryAllByRole("alert")
    .find((alert) => alert.textContent?.includes("currencyConflictRemedy"));

const conflictParams = () =>
  within(conflictAlert()!)
    .queryAllByText(/importer\.configure\.currencyConflict \{/)
    .map((line) => JSON.parse(line.textContent!.replace(/^[^{]*/, "")));

describe("Configure refuses a currency the bank file contradicts", () => {
  beforeEach(() => onSubmit.mockClear());

  it("names each conflicting row and sends nothing for a euro/pound file under USD", async () => {
    const user = userEvent.setup();
    renderForm(MIXED);
    await mapAccounts(user);

    expect(conflictParams()).toEqual([
      { count: 1, rows: "1", symbol: "€", currencies: "EUR", currency: "USD" },
      {
        count: 1,
        rows: "2",
        symbol: "£",
        currencies: "GBP, GIP, FKP, SHP, or EGP",
        currency: "USD",
      },
    ]);

    await user.click(importButton());
    // The refusal moves focus to the explanation, and nothing is sent.
    await waitFor(() => expect(conflictAlert()).toHaveFocus());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("still refuses the pound row under EUR, and imports the euro row once it is deselected", async () => {
    const user = userEvent.setup();
    renderForm(MIXED);
    await mapAccounts(user);
    await chooseCurrency(user, "EUR");

    expect(conflictParams().map((conflict) => conflict.symbol)).toEqual(["£"]);
    await user.click(importButton());
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("checkbox", {
        name: "importer.accountMapping.selectTransaction 2",
      }),
    );
    expect(conflictAlert()).toBeUndefined();
    await user.click(importButton());

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ amount: "-1.25", currency: "EUR" }),
    ]);
  });

  it.each([
    ["-€4.50£", "EUR", "£"],
    ["-€4.50£", "GBP", "€"],
    ["-£4.50€", "EUR", "£"],
    ["-£4.50€", "GBP", "€"],
  ])(
    "refuses %s under %s, naming the other symbol (w4/1002)",
    async (amountInput, currency, symbol) => {
      const user = userEvent.setup();
      renderForm([row("both", amountInput), row("plain", "-1")]);
      await mapAccounts(user);
      await chooseCurrency(user, currency);

      expect(conflictParams()).toEqual([
        expect.objectContaining({ rows: "1", symbol, currency }),
      ]);
      await user.click(importButton());
      await waitFor(() => expect(conflictAlert()).toHaveFocus());
      expect(onSubmit).not.toHaveBeenCalled();

      // Deselected, the contradicting row no longer holds the import back.
      await user.click(
        screen.getByRole("checkbox", {
          name: "importer.accountMapping.selectTransaction 1",
        }),
      );
      expect(conflictAlert()).toBeUndefined();
      await user.click(importButton());
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0]![0]).toEqual([
        expect.objectContaining({ amount: "-1", currency }),
      ]);
    },
  );

  it("refuses the five symbols the CLI already reads under USD", async () => {
    const user = userEvent.setup();
    const cells = ["-₾4.50", "-₸4.50", "-₮4.50", "-₼4.50", "-₲4.50"];
    renderForm(cells.map((cell, index) => row(`s${index}`, cell)));
    await mapAccounts(user);

    expect(
      conflictParams().map(({ symbol, currencies, rows }) => [
        symbol,
        currencies,
        rows,
      ]),
    ).toEqual([
      ["₾", "GEL", "1"],
      ["₸", "KZT", "2"],
      ["₮", "MNT", "3"],
      ["₼", "AZN", "4"],
      ["₲", "PYG", "5"],
    ]);
    await user.click(importButton());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("clears once the source amount no longer names a currency", async () => {
    const user = userEvent.setup();
    // What Preview hands Configure after the reader edits `€-1.25` to `-1.25`.
    renderForm([row("euro", "-1.25")]);
    await mapAccounts(user);

    expect(conflictAlert()).toBeUndefined();
    await user.click(importButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ amount: "-1.25", currency: "USD" }),
    ]);
  });

  it.each([
    [
      "euro amounts under EUR",
      [row("a", "€-1.25"), row("b", "-4,50 €", { decimalComma: true })],
      "EUR",
      ["-1.25", "-4.50"],
    ],
    [
      "dollar and yen symbols under EUR",
      [row("a", "$-1.25"), row("b", "¥500")],
      "EUR",
      ["-1.25", "500"],
    ],
    [
      "repeated, ambiguous-dollar and suffix euros under EUR",
      [row("a", "-€4.50€"), row("b", "-$4.50€"), row("c", "-4.50€")],
      "EUR",
      ["-4.50", "-4.50", "-4.50"],
    ],
    ["a lari amount under GEL", [row("a", "-₾4.50")], "GEL", ["-4.50"]],
  ])(
    "imports %s with their exact amounts",
    async (_name, rows, currency, amounts) => {
      const user = userEvent.setup();
      renderForm(rows);
      await mapAccounts(user);
      await chooseCurrency(user, currency);

      expect(conflictAlert()).toBeUndefined();
      await user.click(importButton());
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(
        onSubmit.mock.calls[0]![0].map(
          (txn: { amount: string; currency: string }) => [
            txn.amount,
            txn.currency,
          ],
        ),
      ).toEqual(amounts.map((amount) => [amount, currency]));
    },
  );
});

/**
 * mBank writes each amount with its ISO code: `-1 234,56 PLN`. The code names
 * the currency as `€` does, so Configure imports those rows in PLN and
 * refuses them under any other currency, naming the code once, as
 * `bea import` does (w1/582, w1/583).
 */
describe("Configure reads an ISO code beside the amount (w1/583)", () => {
  beforeEach(() => onSubmit.mockClear());

  /** An mBank-shaped account history, shortened, with synthetic rows. */
  const MBANK = [
    "Date;Description;Amount;Saldo",
    "2026-01-05;QA SYNTHETIC SKLEP;-1 234,56 PLN;8 765,44 PLN",
    "2026-01-09;QA SYNTHETIC WYPLATA;5 000,00 PLN;13 765,44 PLN",
  ].join("\n");

  const codeConflictParams = () =>
    within(conflictAlert()!)
      .queryAllByText(/importer\.configure\.currencyCodeConflict \{/)
      .map((line) => JSON.parse(line.textContent!.replace(/^[^{]*/, "")));

  const submitted = () =>
    onSubmit.mock.calls[0]![0].map((txn) => [txn.amount, txn.currency]);

  function renderParsed(text: string) {
    render(
      <ConfigureStep
        parseResult={parseCSVContent(text, "dmy")}
        ledgerId="owner/ledger"
        configDraft={null}
        onConfigDraftChange={() => {}}
        onSubmit={onSubmit}
        onBack={() => {}}
      />,
    );
  }

  it("imports the mBank-shaped file in PLN with its exact amounts", async () => {
    const user = userEvent.setup();
    renderParsed(MBANK);
    await mapAccounts(user);
    await chooseCurrency(user, "PLN");

    expect(conflictAlert()).toBeUndefined();
    await user.click(importButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(submitted()).toEqual([
      ["-1234.56", "PLN"],
      ["5000.00", "PLN"],
    ]);
  });

  it("refuses the file under another currency, naming the code once", async () => {
    const user = userEvent.setup();
    renderParsed(MBANK);
    await mapAccounts(user);

    expect(codeConflictParams()).toEqual([
      { count: 2, rows: "1, 2", code: "PLN", currency: "USD" },
    ]);
    expect(conflictParams()).toEqual([]);
    await user.click(importButton());
    await waitFor(() => expect(conflictAlert()).toHaveFocus());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each(["-12,50 EUR", "EUR -12,50"])(
    "refuses %s under PLN as it refuses a contradicting euro sign",
    async (cell) => {
      const user = userEvent.setup();
      renderForm([
        row("code", cell, { decimalComma: true }),
        row("plain", "-1", { decimalComma: true }),
      ]);
      await mapAccounts(user);
      await chooseCurrency(user, "PLN");

      expect(codeConflictParams()).toEqual([
        { count: 1, rows: "1", code: "EUR", currency: "PLN" },
      ]);
      await user.click(importButton());
      await waitFor(() => expect(conflictAlert()).toHaveFocus());
      expect(onSubmit).not.toHaveBeenCalled();

      // Deselected, the contradicting row no longer holds the import back.
      await user.click(
        screen.getByRole("checkbox", {
          name: "importer.accountMapping.selectTransaction 1",
        }),
      );
      expect(conflictAlert()).toBeUndefined();
      await user.click(importButton());
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted()).toEqual([["-1", "PLN"]]);
    },
  );

  it("refuses the euro-sign control under PLN with the symbol's message", async () => {
    const user = userEvent.setup();
    renderForm([row("euro", "-12,50 €", { decimalComma: true })]);
    await mapAccounts(user);
    await chooseCurrency(user, "PLN");

    expect(conflictParams()).toEqual([
      { count: 1, rows: "1", symbol: "€", currencies: "EUR", currency: "PLN" },
    ]);
    expect(codeConflictParams()).toEqual([]);
  });

  it("imports code rows in the currency their code names", async () => {
    const user = userEvent.setup();
    renderForm([
      row("a", "-12,50 EUR", { decimalComma: true }),
      row("b", "EUR 5 000,00", { decimalComma: true }),
    ]);
    await mapAccounts(user);
    await chooseCurrency(user, "EUR");

    expect(conflictAlert()).toBeUndefined();
    await user.click(importButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(submitted()).toEqual([
      ["-12.50", "EUR"],
      ["5000.00", "EUR"],
    ]);
  });
});

/**
 * N26's `Amount (EUR)` names the currency of every amount in its column.
 * Posting those rows in the ledger's USD would book euros as dollars with no
 * conversion, which `bea import` refuses since w1/559 (w1/561).
 */
describe("Configure refuses a currency the amount header contradicts", () => {
  beforeEach(() => onSubmit.mockClear());
  const N26 = { column: "Amount (EUR)", currencies: ["EUR"] };
  const N26_ROWS = [row("a", "-23.40"), row("b", "2500.00")];

  const headerConflict = () =>
    within(conflictAlert()!)
      .queryAllByText(/importer\.configure\.headerCurrencyConflict \{/)
      .map((line) => JSON.parse(line.textContent!.replace(/^[^{]*/, "")));

  it("names the column and its currency, and sends nothing under USD", async () => {
    const user = userEvent.setup();
    renderForm(N26_ROWS, N26);
    await mapAccounts(user);

    expect(headerConflict()).toEqual([
      { column: "Amount (EUR)", headerCurrency: "EUR", currency: "USD" },
    ]);
    await user.click(importButton());
    await waitFor(() => expect(conflictAlert()).toHaveFocus());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("imports every row in the header's currency once it is chosen", async () => {
    const user = userEvent.setup();
    renderForm(N26_ROWS, N26);
    await mapAccounts(user);
    await chooseCurrency(user, "EUR");

    expect(conflictAlert()).toBeUndefined();
    await user.click(importButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(
      onSubmit.mock.calls[0]![0].map((txn) => [txn.amount, txn.currency]),
    ).toEqual([
      ["-23.40", "EUR"],
      ["2500.00", "EUR"],
    ]);
  });

  it("reaches Configure from the parsed file", async () => {
    const user = userEvent.setup();
    const parsed = parseCSVContent(
      "Date,Description,Amount (EUR)\n2026-09-01,Sample Market,-23.40\n",
      "mdy",
    );
    render(
      <ConfigureStep
        parseResult={parsed}
        ledgerId="owner/ledger"
        configDraft={null}
        onConfigDraftChange={() => {}}
        onSubmit={onSubmit}
        onBack={() => {}}
      />,
    );
    await mapAccounts(user);

    expect(headerConflict()).toEqual([
      { column: "Amount (EUR)", headerCurrency: "EUR", currency: "USD" },
    ]);
    await user.click(importButton());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("reaches Configure from DKB's Betrag (€) header (w1/566)", async () => {
    const user = userEvent.setup();
    const parsed = parseCSVContent(
      "Buchungstag;Verwendungszweck;Betrag (€)\n01.09.2026;Kaffee;-4,50\n",
      "dmy",
    );
    render(
      <ConfigureStep
        parseResult={parsed}
        ledgerId="owner/ledger"
        configDraft={null}
        onConfigDraftChange={() => {}}
        onSubmit={onSubmit}
        onBack={() => {}}
      />,
    );
    await mapAccounts(user);

    expect(headerConflict()).toEqual([
      { column: "Betrag (€)", headerCurrency: "EUR", currency: "USD" },
    ]);
    await user.click(importButton());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("names every currency a pound header can mean, and imports in one (w1/566)", async () => {
    const user = userEvent.setup();
    renderForm([row("a", "-12.34")], {
      column: "Amount (£)",
      currencies: ["GBP", "GIP", "FKP", "SHP", "EGP"],
    });
    await mapAccounts(user);

    expect(headerConflict()).toEqual([
      {
        column: "Amount (£)",
        headerCurrency: "GBP, GIP, FKP, SHP, or EGP",
        currency: "USD",
      },
    ]);
    await chooseCurrency(user, "GBP");
    expect(conflictAlert()).toBeUndefined();
    await user.click(importButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(
      onSubmit.mock.calls[0]![0].map((txn) => [txn.amount, txn.currency]),
    ).toEqual([["-12.34", "GBP"]]);
  });

  it("still refuses a cell symbol the header's currency rules out", async () => {
    const user = userEvent.setup();
    renderForm([row("a", "£2.50"), row("b", "-1")], N26);
    await mapAccounts(user);
    await chooseCurrency(user, "EUR");

    expect(headerConflict()).toEqual([]);
    expect(conflictParams()).toEqual([
      expect.objectContaining({ rows: "1", symbol: "£", currency: "EUR" }),
    ]);
  });
});
