import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { BudgetInterval, LedgerEntryType } from "@/graphql/definitions";
import { accountBudgetCurrencies } from "../account-budget-currencies";
import { AddBudgetDialog } from "../add-budget-dialog";

// The dialog reads the ledger's income root; these budgets use Expenses.
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { nameIncome: "Income" } } }),
}));

/** Budget keeps a pending write's draft in front (w4/295). */
const { mutate, deferred } = vi.hoisted(() => {
  const deferred: Array<{
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  }> = [];
  const mutate = vi.fn(
    () => new Promise((resolve, reject) => deferred.push({ resolve, reject })),
  );
  return { mutate, deferred };
});

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: () => [mutate, { loading: false }],
  useQuery: () => ({ data: undefined, loading: false, error: undefined }),
}));
vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => () => "Connection problem",
}));
vi.mock("@/common/components/ledger-comboboxes/account-combobox", () => ({
  AccountCombobox: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (v: string) => void;
  }) => (
    <input
      aria-label="Account"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    />
  ),
}));
vi.mock("@/common/hooks/use-date-locale", async () => {
  const { enUS } = await import("react-day-picker/locale/en-US");
  return { useDateLocale: () => enUS };
});

function Harness({
  locked = false,
  accountCurrencies,
  accountCurrencyLoading,
}: {
  locked?: boolean;
  accountCurrencies?: ReadonlyMap<string, string>;
  accountCurrencyLoading?: boolean;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        reopen
      </button>
      {/* A route change can close the dialog without asking it. */}
      <button type="button" onClick={() => setOpen(false)}>
        navigate away
      </button>
      <AddBudgetDialog
        open={open}
        onOpenChange={setOpen}
        ledgerId="ledger-1"
        defaultCurrency="USD"
        accountCurrencies={accountCurrencies}
        accountCurrencyLoading={accountCurrencyLoading}
        {...(locked && {
          lockedAccount: "Expenses:Food:Coffee",
          lockedInterval: BudgetInterval.Monthly,
          lockedCurrency: "USD",
        })}
      />
    </>
  );
}

const amount = () => screen.getByRole("spinbutton", { name: /amount/i });
// Add or, from a card, Update.
const submitButton = () =>
  screen.getByRole("button", { name: /^(add|update) budget$/i });
const settle = async (outcome: "success" | "failure") => {
  const pending = deferred.shift()!;
  await act(async () => {
    if (outcome === "success") {
      pending.resolve({ data: { bulkEntries: { success: true } } });
    } else pending.reject(new Error("offline"));
  });
};

/** The server's answer while the first attempt is still writing. */
const inProgress = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: "still in progress",
        extensions: { code: "CONFLICT", requestInProgress: true },
      },
    ],
  });
const sentIds = () =>
  (
    mutate.mock.calls as unknown as [{ variables: { requestId: string } }][]
  ).map(([{ variables }]) => variables.requestId);

async function submit500(locked: boolean) {
  if (!locked) {
    fireEvent.change(screen.getByLabelText("Account"), {
      target: { value: "Expenses:Food:Coffee" },
    });
  }
  fireEvent.change(amount(), { target: { value: "500" } });
  await waitFor(() => expect(submitButton()).toBeEnabled());
  const form = amount().closest("form")!;
  fireEvent.submit(form);
  fireEvent.click(submitButton());
  fireEvent.submit(form);
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
}

describe.each([
  ["Add", false],
  ["Update", true],
])("%s Budget while its write is pending", (_, locked) => {
  beforeEach(() => {
    mutate.mockClear();
    deferred.length = 0;
  });

  it("submits once, locks the draft and dismissal, then closes on success", async () => {
    render(<Harness locked={locked} />);
    await submit500(locked);

    expect(amount()).toBeDisabled();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeDisabled();
    fireEvent.keyDown(amount(), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(amount()).toHaveValue("500");

    await settle("success");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      (
        mutate.mock.calls[0] as unknown as [
          {
            variables: {
              entries: { budget: { amount: { number: string } } }[];
            };
          },
        ]
      )[0].variables.entries[0].budget.amount.number,
    ).toBe("500");
  });

  it("keeps the draft editable for a retry after a failure", async () => {
    render(<Harness locked={locked} />);
    await submit500(locked);

    await settle("failure");
    expect(await screen.findByText("Connection problem")).toBeInTheDocument();
    expect(amount()).toBeEnabled();
    expect(amount()).toHaveValue("500");
    fireEvent.click(submitButton());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
  });

  it("does not let an old success close or clear a later opening", async () => {
    render(<Harness locked={locked} />);
    await submit500(locked);

    fireEvent.click(
      screen.getByRole("button", { name: "navigate away", hidden: true }),
    );
    fireEvent.click(screen.getByRole("button", { name: "reopen" }));
    expect(amount()).toHaveValue("");
    expect(amount()).toBeDisabled();

    await settle("success");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(amount()).toBeEnabled();
    fireEvent.change(amount(), { target: { value: "900" } });
    expect(amount()).toHaveValue("900");
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it("retries under one id though closed meanwhile, and gives a later opening its own (w23-routine/553)", async () => {
    render(<Harness locked={locked} />);
    await submit500(locked);
    await act(async () => deferred.shift()!.reject(inProgress()));
    fireEvent.click(
      screen.getByRole("button", { name: "navigate away", hidden: true }),
    );
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2), {
      timeout: 3000,
    });
    await settle("failure");

    const [first, retry] = sentIds();
    mutate.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "reopen" }));
    await submit500(locked);
    const [reopened] = sentIds();
    expect(retry).toBe(first);
    expect(reopened).not.toBe(first);
  });
});

describe("Add Budget currency defaults", () => {
  const tree = (
    account: string,
    children: Array<Record<string, unknown>> = [],
  ) => ({
    __typename: "SerializableTreeNode" as const,
    account,
    balance: {},
    balanceChildren: { EUR: "-12.00" },
    children,
    hasTxns: false,
    cost: null,
    costChildren: null,
  });
  const trialBalance = {
    __typename: "TrialBalanceData" as const,
    valuationAdjustment: null,
    roundingResidual: null,
    assetsHierarchyData: tree("Assets", [
      { account: "Assets:Dollars", balance: { USD: 5 } },
      { account: "Assets:Mixed", balance: { USD: 5, EUR: "10" } },
      { account: "Assets:VTI", balance: { VTI: "5" } },
      { account: "Assets:Empty", balance: { EUR: "0.00" } },
    ]),
    liabilitiesHierarchyData: tree("Liabilities"),
    equityHierarchyData: tree("Equity"),
    incomeHierarchyData: tree("Income", [
      { account: "Income:Dividends", balance: { EUR: "-12.00" } },
    ]),
    expensesHierarchyData: tree("Expenses", [
      tree("Expenses:Food", [
        {
          account: "Expenses:Food:Coffee",
          balance: { JPY: "150", EUR: "0.00" },
        },
      ]),
      { account: "Expenses:Travel:Europe", balance: { GBP: "5", EUR: "10" } },
      { account: "Expenses:Travel:Refused", balance: { EUR: "3" } },
      { account: "Expenses:Travel:Allowed", balance: { EUR: "3" } },
      { account: "Expenses:Travel:Mixed", balance: { JPY: "3" } },
    ]),
  };
  const accountCurrencies = accountBudgetCurrencies(
    trialBalance,
    [
      { account: "Expenses:Travel:Japan", currencies: ["JPY"] },
      { account: "Expenses:Travel:Europe", currencies: ["EUR", "GBP"] },
      { account: "Expenses:Travel:Dollars", currencies: ["JPY", "USD"] },
      { account: "Expenses:Travel:Refused", currencies: ["JPY"] },
      { account: "Expenses:Travel:Allowed", currencies: ["EUR", "USD"] },
      { account: "Expenses:Travel:Mixed", currencies: ["EUR", "USD"] },
    ],
    "USD",
  );
  const pick = (value: string) =>
    fireEvent.change(screen.getByLabelText("Account"), { target: { value } });
  const currency = () => screen.getByRole("combobox", { name: /currency/i });

  beforeEach(() => {
    mutate.mockClear();
    deferred.length = 0;
  });

  it("uses the account currency for an income budget and saves it", async () => {
    const user = userEvent.setup();
    render(<Harness accountCurrencies={accountCurrencies} />);
    pick("Income:Dividends");
    expect(currency()).toHaveValue("EUR");
    await user.type(amount(), "10");
    await waitFor(() => expect(submitButton()).toBeEnabled());
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({
        variables: expect.objectContaining({
          entries: [
            {
              type: LedgerEntryType.Budget,
              budget: expect.objectContaining({
                account: "Income:Dividends",
                amount: { number: "-10", currency: "EUR" },
              }),
            },
          ],
        }),
      }),
    );
    await settle("success");
  });

  it.each([
    ["Japan", "JPY"],
    ["Europe", "EUR"],
    ["Dollars", "USD"],
    ["Refused", "JPY"],
    ["Allowed", "EUR"],
    ["Mixed", "USD"],
  ])("starts %s in the currency allowed by its open", (account, expected) => {
    render(<Harness accountCurrencies={accountCurrencies} />);
    pick(`Expenses:Travel:${account}`);
    expect(currency()).toHaveValue(expected);
  });

  it.each([
    "Assets:Dollars",
    "Assets:Mixed",
    "Assets:VTI",
    "Assets:Empty",
    "Income",
  ])("returns to the ledger currency for %s", (account) => {
    render(<Harness accountCurrencies={accountCurrencies} />);
    pick("Income:Dividends");
    expect(currency()).toHaveValue("EUR");
    pick(account);
    expect(currency()).toHaveValue("USD");
  });

  it("preserves a typed currency even if the lookup arrives later", () => {
    const { rerender } = render(<Harness accountCurrencyLoading />);
    fireEvent.change(currency(), { target: { value: "GBP" } });
    pick("Income:Dividends");
    rerender(<Harness accountCurrencies={accountCurrencies} />);
    pick("Expenses:Food:Coffee");
    expect(currency()).toHaveValue("GBP");
  });

  it("lets the reader choose the ledger currency and resets that choice on reopen", () => {
    render(<Harness accountCurrencies={accountCurrencies} />);
    pick("Income:Dividends");
    fireEvent.change(currency(), { target: { value: "USD" } });
    pick("Expenses:Food:Coffee");
    expect(currency()).toHaveValue("USD");
    fireEvent.click(
      screen.getByRole("button", { name: "navigate away", hidden: true }),
    );
    fireEvent.click(screen.getByRole("button", { name: "reopen" }));
    pick("Expenses:Food:Coffee");
    expect(currency()).toHaveValue("JPY");
  });

  it("waits for the account lookup before saving an automatic default", async () => {
    const { rerender } = render(<Harness accountCurrencyLoading />);
    pick("Income:Dividends");
    fireEvent.change(amount(), { target: { value: "10" } });
    expect(submitButton()).toBeDisabled();
    rerender(<Harness accountCurrencies={accountCurrencies} />);
    expect(currency()).toHaveValue("EUR");
    await waitFor(() => expect(submitButton()).toBeEnabled());
  });

  it("keeps the existing currency locked when updating a budget", () => {
    render(<Harness locked accountCurrencies={accountCurrencies} />);
    expect(screen.getByLabelText(/currency/i)).toBeDisabled();
    expect(screen.getByLabelText(/currency/i)).toHaveValue("USD");
  });
});
