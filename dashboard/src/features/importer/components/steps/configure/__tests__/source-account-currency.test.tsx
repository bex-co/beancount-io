import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionConfigForm } from "../transaction-config-form";
import type {
  ImportResult,
  ImportTransaction,
  ParsedRow,
} from "../../../../types";
import type { ImportConfigDraft } from "../../../../lib/import-config-draft";

/**
 * On a USD ledger, a card opened `EUR` only stayed at Currency `USD` when
 * picked as Source Account: Import sent `-4.50 USD` and the ledger refused
 * the whole batch only afterwards (w5/1563). The Source Account now sets
 * Currency as a New Entry posting's account does (w0/m13), and a currency an
 * account refuses is said before Import.
 */
const OPEN = "2026-01-01";
const directives = [
  { account: "Assets:Card:Eur", currencies: ["EUR"] },
  { account: "Assets:Broker", currencies: ["GLD", "VHT"] },
  { account: "Assets:Bank:Checking", currencies: [] },
  { account: "Expenses:Travel:Eur", currencies: ["EUR"] },
  { account: "Expenses:Any", currencies: [] },
].map((item) => ({ ...item, openedAt: OPEN, closedAt: null }));

vi.mock("@apollo/client/react", () => ({
  useQuery: (document: { definitions: { name?: { value: string } }[] }) =>
    document.definitions[0]?.name?.value === "GetLedgerAccountDirectives"
      ? { data: { getLedgerAccountDirectives: directives }, loading: false }
      : { data: undefined, loading: false },
}));

vi.mock("../../../../hooks/use-import-duplicates", () => ({
  useImportDuplicates: () => new Set<string>(),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));

// A plain input per combobox; Currency shows the currencies it lists first.
const { field } = vi.hoisted(() => ({
  field:
    (fallback: string) =>
    ({
      value,
      onValueChange,
      placeholder,
      preferred,
      "aria-describedby": describedBy,
    }: {
      value: string;
      onValueChange: (value: string) => void;
      placeholder?: string;
      preferred?: readonly string[];
      "aria-describedby"?: string;
    }) => (
      <input
        aria-label={placeholder ?? fallback}
        aria-describedby={describedBy}
        data-preferred={preferred?.join(" ")}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
    ),
}));

vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: field("Account"),
  CurrencyCombobox: field("Currency"),
}));

vi.mock("../../../../hooks/use-ai-categorization", () => ({
  useAICategorization: () => ({
    categorizeTransactions: vi.fn(),
    loading: false,
  }),
}));

const row = (id: string, date: string, amountInput: string): ParsedRow => ({
  id,
  date,
  payee: id,
  description: id,
  amount: Number(amountInput),
  amountInput,
});

const FILE = [
  row("cafe", "2026-12-01", "-4.50"),
  row("bakery", "2026-12-02", "-3.20"),
];

const onSubmit = vi.fn<
  (transactions: ImportTransaction[]) => Promise<ImportResult>
>(async (transactions) => ({
  success: true,
  message: null,
  successCount: transactions.length,
}));
const onConfigDraftChange = vi.fn<(draft: ImportConfigDraft) => void>();

beforeEach(() => {
  onSubmit.mockClear();
  onConfigDraftChange.mockClear();
});

function renderForm(draft: Partial<ImportConfigDraft> = {}) {
  render(
    <TransactionConfigForm
      rows={FILE}
      ledgerId="owner/ledger"
      configDraft={{
        sourceAccount: "",
        defaultCurrency: "USD",
        rows: {
          cafe: { targetAccount: "Expenses:Any", selected: true },
          bakery: { targetAccount: "Expenses:Any", selected: true },
        },
        ...draft,
      }}
      onConfigDraftChange={onConfigDraftChange}
      onSubmit={onSubmit}
      onBack={() => {}}
    />,
  );
  return userEvent.setup();
}

const sourceField = () =>
  screen.getByRole("textbox", { name: "Select source account..." });
const currencyField = () => screen.getByRole("textbox", { name: "Currency" });
const targetField = (index: number) =>
  screen.getAllByRole("textbox", { name: "Select account..." })[index]!;
const importButton = () => screen.getByRole("button", { name: /^Import \d/ });
const pick = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const lastDraft = () => onConfigDraftChange.mock.lastCall?.[0];

describe("Smart Import: the Source Account's currency (w5/1563)", () => {
  it("sets Currency to a EUR-only Source Account's EUR and imports in EUR", async () => {
    const user = renderForm();
    expect(currencyField()).toHaveValue("USD");

    pick(sourceField(), "Assets:Card:Eur");

    expect(currencyField()).toHaveValue("EUR");
    expect(currencyField()).toHaveAttribute("data-preferred", "EUR");
    expect(screen.queryByText(/is open for/)).not.toBeInTheDocument();
    expect(lastDraft()).toMatchObject({
      defaultCurrency: "EUR",
      currencySetBy: "account",
    });

    await user.click(importButton());

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(
      onSubmit.mock.calls[0]![0].map(
        (txn) =>
          `${txn.sourceAccount} ${txn.amount} ${txn.currency} / ${txn.targetAccount}`,
      ),
    ).toEqual([
      "Assets:Card:Eur -4.50 EUR / Expenses:Any",
      "Assets:Card:Eur -3.20 EUR / Expenses:Any",
    ]);
  });

  it("returns Currency to the ledger's when the next Source Account takes any", () => {
    renderForm();

    pick(sourceField(), "Assets:Card:Eur");
    expect(currencyField()).toHaveValue("EUR");

    pick(sourceField(), "Assets:Bank:Checking");
    expect(currencyField()).toHaveValue("USD");
    expect(currencyField()).toHaveAttribute("data-preferred", "");
    expect(lastDraft()?.currencySetBy).toBeUndefined();

    // Several currencies: nothing to choose between, but they come first.
    pick(sourceField(), "Assets:Broker");
    expect(currencyField()).toHaveValue("USD");
    expect(currencyField()).toHaveAttribute("data-preferred", "GLD VHT");
  });

  it("keeps a currency the reader chose first and says the source refuses it, with Import available", async () => {
    const user = renderForm();

    await user.clear(currencyField());
    await user.type(currencyField(), "USD");
    pick(sourceField(), "Assets:Card:Eur");

    expect(currencyField()).toHaveValue("USD");
    const notice = screen.getByText(
      "Assets:Card:Eur is open for EUR only, so the ledger will refuse USD.",
    );
    expect(notice).toHaveAttribute("role", "status");
    expect(currencyField()).toHaveAttribute(
      "aria-describedby",
      expect.stringContaining(notice.id),
    );
    expect(lastDraft()?.currencySetBy).toBe("reader");
    expect(importButton()).toBeEnabled();

    await user.click(importButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0].map((txn) => txn.currency)).toEqual([
      "USD",
      "USD",
    ]);
  });

  it("keeps the reader's Currency restored from their draft", () => {
    renderForm({ defaultCurrency: "USD", currencySetBy: "reader" });

    pick(sourceField(), "Assets:Card:Eur");

    expect(currencyField()).toHaveValue("USD");
    expect(
      screen.getByText(
        "Assets:Card:Eur is open for EUR only, so the ledger will refuse USD.",
      ),
    ).toBeInTheDocument();
  });

  it("says on its row that a target account refuses the import's currency", async () => {
    const user = renderForm({
      sourceAccount: "Assets:Bank:Checking",
      rows: {
        cafe: { targetAccount: "Expenses:Travel:Eur", selected: true },
        bakery: { targetAccount: "Expenses:Any", selected: true },
      },
    });

    const notice = screen.getByText(
      "Expenses:Travel:Eur is open for EUR only, so the ledger will refuse USD.",
    );
    expect(targetField(0).closest("tr")).toContainElement(notice);
    expect(targetField(0)).toHaveAttribute(
      "aria-describedby",
      expect.stringContaining(notice.id),
    );
    expect(targetField(1)).not.toHaveAttribute("aria-describedby");
    expect(screen.getAllByText(/is open for/)).toHaveLength(1);
    expect(importButton()).toBeEnabled();

    // The import's own Currency in EUR clears it.
    await user.clear(currencyField());
    await user.type(currencyField(), "EUR");
    expect(screen.queryByText(/is open for/)).not.toBeInTheDocument();
  });
});
