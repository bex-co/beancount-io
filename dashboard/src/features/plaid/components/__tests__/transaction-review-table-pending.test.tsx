import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { TransactionReviewTable } from "../transaction-review-table";
import {
  useUnsyncedTransactions,
  usePlaidAccountsForLedger,
  useSuggestPlaidCategories,
  useSubmitPlaidTransactions,
  useDeletePlaidTransactions,
} from "../../hooks/use-plaid-accounts";

/**
 * w4/m62. What Bank Sync's review table does while AI Fill, Submit or Delete
 * is pending, and with the answer: AI Fill fills each row with its own
 * suggestion (w5/1411), and a refused write says why (w5/1412).
 */

// The real catalogs, so a count reads in its plural form.
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));

vi.mock("@/common/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("../../hooks/use-plaid-accounts", () => ({
  useUnsyncedTransactions: vi.fn(),
  usePlaidAccountsForLedger: vi.fn(),
  useSuggestPlaidCategories: vi.fn(),
  useSubmitPlaidTransactions: vi.fn(),
  useDeletePlaidTransactions: vi.fn(),
}));

vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({
    value,
    onValueChange,
    disabled,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    disabled?: boolean;
  }) => (
    <input
      data-testid="account-combobox"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
      disabled={disabled}
    />
  ),
  SourceFileCombobox: ({
    value,
    onValueChange,
    disabled,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    disabled?: boolean;
  }) => (
    <input
      data-testid="source-file-combobox"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
      disabled={disabled}
    />
  ),
}));

const LEDGER_ID = "owner/ledger";
const COFFEE = "Expenses:Food:Coffee";
const GROCERIES = "Expenses:Food:Groceries";
const SALARY = "Income:Salary";

const row = (n: number, name: string, amount: string) => ({
  id: `ptxn_${n}`,
  plaidAccountId: "pacc_1",
  transactionId: `plaid_${n}`,
  date: "2026-12-04",
  amount,
  merchantName: name,
  name: name.toUpperCase(),
  isPending: false,
  accountName: "Checking",
  institutionName: "Chase",
  ledgerAccount: "Assets:Bank:Checking",
});

/** w5/1411's queue, newest first as the server returns it. */
const ROWS = [
  row(1, "Coffee House", "4.50"),
  row(2, "Grocer", "45.67"),
  row(3, "Payroll", "-2500.00"),
];

type Suggestion = {
  rowIndex: number;
  transactionId: string | null;
  targetAccount: string;
  confidence: number;
  reasoning: string | null;
};
const suggestion = (
  rowIndex: number,
  transactionId: string | null,
  targetAccount: string,
  confidence = 0.95,
): Suggestion => ({
  rowIndex,
  transactionId,
  targetAccount,
  confidence,
  reasoning: null,
});

/** A promise the test settles by hand, so it can act while one is pending. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const refusal = (message: string) =>
  new CombinedGraphQLErrors({
    errors: [{ message, extensions: { code: "BAD_USER_INPUT" } }],
  });

const suggestCategories = vi.fn();
const submitTransactions = vi.fn();
const deleteTransactions = vi.fn();
const refetch = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useUnsyncedTransactions).mockReturnValue({
    transactions: ROWS,
    loading: false,
    refetch,
  } as unknown as ReturnType<typeof useUnsyncedTransactions>);
  vi.mocked(usePlaidAccountsForLedger).mockReturnValue({
    accounts: [
      {
        id: "pacc_1",
        plaidItemId: "pitm_1",
        accountName: "Everyday Checking",
        institutionName: "Chase",
        currency: "USD",
      },
    ],
    loading: false,
    refetch,
  } as unknown as ReturnType<typeof usePlaidAccountsForLedger>);
  vi.mocked(useSuggestPlaidCategories).mockReturnValue({
    suggestCategories,
    loading: false,
  } as unknown as ReturnType<typeof useSuggestPlaidCategories>);
  vi.mocked(useSubmitPlaidTransactions).mockReturnValue({
    submitTransactions,
    loading: false,
  } as unknown as ReturnType<typeof useSubmitPlaidTransactions>);
  vi.mocked(useDeletePlaidTransactions).mockReturnValue({
    deleteTransactions,
    loading: false,
  } as unknown as ReturnType<typeof useDeletePlaidTransactions>);
});

const renderTable = () =>
  render(
    <LocalizationProvider localization={createLocalization()}>
      <TransactionReviewTable ledgerId={LEDGER_ID} />
    </LocalizationProvider>,
  );
const selectAllBox = () =>
  screen.getByRole("checkbox", { name: /select all/i });
const rowBoxes = () =>
  screen.getAllByRole("checkbox", { name: /select transaction/i });
/** The per-row account pickers come source, target, source, target… */
const pickers = () =>
  within(screen.getByRole("table", { hidden: true })).getAllByTestId(
    "account-combobox",
  ) as HTMLInputElement[];
const targetInputs = () => pickers().filter((_, i) => i % 2 === 1);
const targets = () => targetInputs().map((input) => input.value);
const setTarget = (index: number, account: string) =>
  fireEvent.change(targetInputs()[index], { target: { value: account } });
const aiFill = () => screen.getByRole("button", { name: /AI Fill/ });
const submitButton = () => screen.getByRole("button", { name: /^submit$/i });
const toastDescription = () => mockToast.mock.calls.at(-1)?.[0]?.description;

describe("AI Fill", () => {
  it("keeps a target picked while it runs and leaves a low-confidence guess blank", async () => {
    const answer = deferred<Suggestion[]>();
    suggestCategories.mockReturnValue(answer.promise);
    renderTable();
    fireEvent.click(selectAllBox());

    fireEvent.click(aiFill());
    // While "AI..." shows, the reader picks Payroll's target.
    setTarget(2, SALARY);
    answer.resolve([
      suggestion(0, "plaid_1", COFFEE),
      suggestion(1, "plaid_2", GROCERIES, 0.2),
    ]);

    await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(1));
    expect(targets()).toEqual([COFFEE, "", SALARY]);
    expect(toastDescription()).toBe("AI suggested accounts for 1 transaction.");
  });

  it("keeps a target applied with Set for selected while it runs", async () => {
    const answer = deferred<Suggestion[]>();
    suggestCategories.mockReturnValue(answer.promise);
    renderTable();
    fireEvent.click(rowBoxes()[2]);

    fireEvent.click(aiFill());
    fireEvent.click(screen.getByRole("button", { name: /set for selected/i }));
    const panel = await screen.findByRole("dialog");
    fireEvent.change(within(panel).getByTestId("account-combobox"), {
      target: { value: SALARY },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Apply" }));
    answer.resolve([suggestion(2, "plaid_3", GROCERIES)]);

    await waitFor(() =>
      expect(toastDescription()).toBe(
        "No suggestion was confident enough to fill a target account.",
      ),
    );
    expect(targets()).toEqual(["", "", SALARY]);
  });

  it("fills each row with its own suggestion when the server read a longer queue", async () => {
    // A purchase staged since the page loaded is the server's row 0, so each
    // position is one ahead of the page's; the transaction ids are not.
    suggestCategories.mockResolvedValue([
      suggestion(0, "plaid_new", "Expenses:Entertainment:Streaming"),
      suggestion(1, "plaid_1", COFFEE),
      suggestion(2, "plaid_2", GROCERIES),
      suggestion(3, "plaid_3", SALARY),
    ]);
    renderTable();
    fireEvent.click(selectAllBox());

    fireEvent.click(aiFill());

    await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(1));
    expect(targets()).toEqual([COFFEE, GROCERIES, SALARY]);
    expect(toastDescription()).toBe(
      "AI suggested accounts for 3 transactions.",
    );
  });

  it("fills nothing from a suggestion that names no row", async () => {
    suggestCategories.mockResolvedValue([suggestion(0, null, COFFEE)]);
    renderTable();
    fireEvent.click(selectAllBox());

    fireEvent.click(aiFill());

    await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(1));
    expect(targets()).toEqual(["", "", ""]);
    expect(toastDescription()).toBe(
      "No suggestion was confident enough to fill a target account.",
    );
  });

  it("says the AI allowance is spent instead of asking for another try", async () => {
    suggestCategories.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [
          {
            message:
              "AI CFO Token limit reached. Maximum: 20000, Current: 20000.",
            extensions: {
              code: "RESOURCE_LIMIT_REACHED",
              limitOwner: "REQUESTER",
            },
          },
        ],
      }),
    );
    renderTable();

    fireEvent.click(aiFill());

    await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(1));
    expect(mockToast.mock.calls[0][0].variant).toBe("destructive");
    expect(toastDescription()).not.toMatch(/try again/i);
    expect(toastDescription()).toMatch(/limit/i);
  });
});

describe("Submit and Delete", () => {
  /** Select every row and give each a target, ready to submit. */
  const readyAll = () => {
    fireEvent.click(selectAllBox());
    setTarget(0, COFFEE);
    setTarget(1, GROCERIES);
    setTarget(2, SALARY);
  };

  it("shows a partial selection as mixed", () => {
    renderTable();
    fireEvent.click(rowBoxes()[0]);

    expect(selectAllBox()).toHaveAttribute("aria-checked", "mixed");
  });

  it("locks the table while a submit runs, so the accounts sent are the accounts shown", async () => {
    const write = deferred<{ success: boolean; addedCount: number }>();
    submitTransactions.mockReturnValue(write.promise);
    renderTable();
    readyAll();

    fireEvent.click(submitButton());

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /submitting/i }),
      ).toBeDisabled(),
    );
    for (const picker of pickers()) expect(picker).toBeDisabled();
    for (const box of rowBoxes()) expect(box).toBeDisabled();
    expect(selectAllBox()).toBeDisabled();
    expect(aiFill()).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /set for selected/i }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: /^delete$/i })).toBeDisabled();
    expect(screen.getByTestId("source-file-combobox")).toBeDisabled();

    write.resolve({ success: true, addedCount: 3 });
    await waitFor(() => expect(refetch).toHaveBeenCalled());
  });

  it("shows why a refused submit was refused, naming the row, and keeps every pick", async () => {
    submitTransactions.mockRejectedValue(
      refusal("Transaction plaid_3 already synced to ledger"),
    );
    renderTable();
    readyAll();
    submitButton().focus();

    fireEvent.click(submitButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Submission Failed");
    expect(alert).toHaveTextContent(
      /Payroll \(Dec 4, 2026\) is already in your ledger/,
    );
    expect(alert).not.toHaveTextContent(/try again/i);
    expect(targets()).toEqual([COFFEE, GROCERIES, SALARY]);
    expect(
      rowBoxes().every((box) => box.getAttribute("aria-checked") === "true"),
    ).toBe(true);
    await waitFor(() => expect(submitButton()).toHaveFocus());
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("names the bank account a refused submit could not book from", async () => {
    submitTransactions.mockRejectedValue(
      refusal("Account pacc_1 not mapped to ledger account"),
    );
    renderTable();
    readyAll();

    fireEvent.click(submitButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Everyday Checking has no ledger account.",
    );
  });

  it("keeps the try-again copy for a failure it has no words for", async () => {
    submitTransactions.mockRejectedValue(new Error("socket hang up"));
    renderTable();
    readyAll();

    fireEvent.click(submitButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to submit transactions. Please try again.",
    );
  });

  it("keeps the delete confirmation open while it runs and shows why a refused delete was refused", async () => {
    const write = deferred<never>();
    deleteTransactions.mockReturnValue(write.promise);
    renderTable();
    fireEvent.click(rowBoxes()[0]);

    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: /^delete$/i });
    confirm.focus();
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: /deleting/i }),
      ).toBeDisabled(),
    );
    expect(
      within(dialog).getByRole("button", { name: /cancel/i }),
    ).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    // The modal hides the page from the accessibility tree meanwhile.
    expect(
      screen.getByRole("button", { name: /^submit$/i, hidden: true }),
    ).toBeDisabled();
    for (const picker of pickers()) expect(picker).toBeDisabled();

    write.reject(
      refusal(
        "Transaction plaid_1 already synced to ledger and cannot be deleted",
      ),
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Deletion Failed");
    expect(alert).toHaveTextContent(
      /Coffee House \(Dec 4, 2026\) is already in your ledger, so it can't be deleted/,
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: /^delete$/i }),
      ).toHaveFocus(),
    );
  });

  it("closes the delete confirmation once the delete lands, with focus on the table", async () => {
    deleteTransactions.mockResolvedValue({ success: true, deletedCount: 1 });
    renderTable();
    fireEvent.click(rowBoxes()[0]);

    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^delete$/i }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(deleteTransactions).toHaveBeenCalledWith(LEDGER_ID, ["plaid_1"]);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("table").closest("[data-slot=card]"),
      ),
    );
  });
});
