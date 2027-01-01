/**
 * A save whose answer was lost said only "try again". The entry may be in the
 * ledger by then, and one that is changed first is written beside it
 * (w31-routine/783).
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { CloseAccountDialog } from "../accounts/close-account-dialog";
import { OpenAccountDialog } from "../accounts/open-account-dialog";
import { AddBudgetDialog } from "../budget/add-budget-dialog";

const { mutate, refetchQueries } = vi.hoisted(() => ({
  mutate: vi.fn(),
  refetchQueries: vi.fn(async () => []),
}));
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries }),
  useMutation: () => [mutate, { loading: false }],
  useQuery: () => ({
    data: {
      getLedger: {
        options: {
          nameAssets: "Assets",
          nameLiabilities: "Liabilities",
          nameEquity: "Equity",
          nameIncome: "Income",
          nameExpenses: "Expenses",
        },
      },
      getLedgerAccountDirectives: [],
    },
    loading: false,
  }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { nameIncome: "Income" } } }),
}));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/components/ledger-comboboxes/account-combobox", () => ({
  AccountCombobox: () => <input aria-label="Account" />,
}));

const shown = { open: true, onOpenChange: () => {}, ledgerId: "alice/books" };
const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const DIALOGS = [
  {
    name: "Open Account",
    dialog: <OpenAccountDialog {...shown} onSuccess={() => {}} />,
    fill: () => type(screen.getByLabelText("Account Name"), "Assets:Savings"),
    button: "Open Account",
  },
  {
    name: "Close Account",
    dialog: (
      <CloseAccountDialog
        {...shown}
        onSuccess={() => {}}
        account={{
          account: "Assets:Checking",
          openedAt: "2023-01-01",
          closedAt: null,
          entryCount: 0,
          referenceCount: 0,
          entryHash: "abc",
          closeEntryHash: null,
        }}
      />
    ),
    fill: () => {},
    button: "Close Account",
  },
  {
    name: "Update Budget",
    dialog: (
      <AddBudgetDialog
        {...shown}
        defaultCurrency="USD"
        lockedAccount="Expenses:Food"
        lockedCurrency="USD"
      />
    ),
    fill: () => type(screen.getByRole("spinbutton", { name: /amount/i }), "9"),
    button: "Update Budget",
  },
];

beforeEach(() => {
  mutate.mockReset();
  refetchQueries.mockClear();
});

describe.each(DIALOGS)("$name", ({ dialog, fill, button }) => {
  const save = async (error: Error) => {
    mutate.mockRejectedValueOnce(error);
    render(dialog);
    fill();
    const submit = screen.getByRole("button", { name: button });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  };

  it("says that the entry may be there, and reads the journal again", async () => {
    await save(new TypeError("Failed to fetch"));
    expect(
      await screen.findByText(
        "Connection problem. Please check your internet connection and try again. This entry was still being saved, so it may already be in your ledger. Check the journal before saving it again.",
      ),
    ).toBeVisible();
    expect(refetchQueries).toHaveBeenCalledWith({ include: "active" });
  });

  it("does not when the ledger refused it", async () => {
    await save(
      new CombinedGraphQLErrors({
        errors: [{ message: "no", extensions: { code: "FORBIDDEN" } }],
      }),
    );
    expect(
      await screen.findByText(
        "You don't have permission to perform this action.",
      ),
    ).toBeVisible();
    expect(refetchQueries).not.toHaveBeenCalled();
  });
});
