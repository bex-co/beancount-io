import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { BalanceForm } from "../balance-form";
import { NoteForm } from "../note-form";
import { OpenAccountForm } from "../open-account-form";
import { TransactionForm } from "../transaction-form";

/**
 * An entry saved with "also open this account" went out again without its
 * `open` once a lost answer had landed and the page listed the account: other
 * content under another id, so the ledger held the entry twice
 * (w23-routine/557).
 */
const NEW_ACCOUNT = "Expenses:Books";
const cash = { account: "Assets:Cash", openedAt: "2000-01-01", closedAt: null };
const ledger = vi.hoisted(() => ({ opens: [] as object[] }));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: (document: { definitions: { name?: { value: string } }[] }) =>
    document.definitions[0]?.name?.value === "GetLedgerAccountDirectives"
      ? { data: { getLedgerAccountDirectives: ledger.opens } }
      : {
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
          },
        },
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));

const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
    }: {
      value: string;
      onValueChange: (v: string) => void;
    }) => (
      <input
        aria-label={label}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
    ),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: field("Account"),
  CurrencyCombobox: field("Currency"),
  PayeesCombobox: () => <input aria-label="Payee" />,
  NarrationsCombobox: () => <input aria-label="Narration" />,
}));

type Variables = {
  ledgerId: string;
  requestId: string;
  entries?: { type: string }[];
  text?: string;
};
let mutate: ReturnType<typeof vi.fn>;
const sent = () =>
  mutate.mock.calls.map(
    ([options]) => (options as { variables: Variables }).variables,
  );
/** What a request writes, in order. */
const kinds = ({ entries, text }: Variables) =>
  entries?.map(({ type }) => type) ??
  text!.split("\n").flatMap((line) => {
    if (!/^\d/.test(line)) return [];
    return line.includes(" open ") ? ["OPEN"] : ["TRANSACTION"];
  });

beforeEach(() => {
  ledger.opens = [cash];
  mutate = vi.fn(async () => ({
    data: {
      bulkEntries: { success: true },
      appendLedgerText: { success: true },
    },
  }));
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});
afterEach(() => {
  vi.useRealTimers();
});

const refusal = (code: string, extensions: object = {}) =>
  new CombinedGraphQLErrors({
    errors: [{ message: code, extensions: { code, ...extensions } }],
  });
const lost = () => new TypeError("Failed to fetch");

const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const accountFields = () => screen.getAllByRole("textbox", { name: "Account" });
const amounts = () => screen.getAllByRole("spinbutton");
const postings = (amount: string) => {
  type(accountFields()[0]!, NEW_ACCOUNT);
  type(amounts()[0]!, amount);
  type(accountFields()[1]!, "Assets:Cash");
};

const FORMS = [
  {
    name: "Note",
    Form: NoteForm,
    kind: "NOTE",
    fill: () => {
      type(accountFields()[0]!, NEW_ACCOUNT);
      type(screen.getByRole("textbox", { name: "Note content" }), "Paid");
    },
    edit: () =>
      type(screen.getByRole("textbox", { name: "Note content" }), "Paid twice"),
  },
  {
    name: "Balance",
    Form: BalanceForm,
    kind: "BALANCE",
    fill: () => {
      type(accountFields()[0]!, NEW_ACCOUNT);
      type(amounts()[0]!, "10.00");
    },
    edit: () => type(amounts()[0]!, "11.00"),
  },
  {
    name: "Transaction",
    Form: TransactionForm,
    kind: "TRANSACTION",
    fill: () => postings("12.00"),
    edit: () => type(amounts()[0]!, "13.00"),
  },
  {
    // A total cost has no structured form, so this one is sent as text.
    name: "Transaction at a total cost",
    Form: TransactionForm,
    kind: "TRANSACTION",
    fill: () => postings("2 BOOK {{24.00 USD}}"),
    // Only the text holds a total cost's date: every amount stays the same.
    edit: () => type(amounts()[0]!, "2 BOOK {{24.00 USD, 2026-01-01}}"),
  },
];

/** The form filled for an account the ledger lacks, "also open" ticked. */
async function start({ Form, fill }: (typeof FORMS)[number]) {
  const user = userEvent.setup({ delay: null });
  const page = render(<Form ledgerId="owner/ledger" />);
  fill();
  await user.click(await screen.findByRole("checkbox", { name: /^Also open/ }));
  let saves = 0;
  return {
    save: async (attempts = 1) => {
      const button = screen.getByRole("button", { name: /^Create/ });
      await waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      // The waits between the retries of one save: 1, 2 and 4 seconds.
      if (attempts > 1) {
        await act(() => vi.advanceTimersByTimeAsync(7000));
      }
      saves += attempts;
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(saves));
      // The lock lifts once the save is settled, either way.
      await waitFor(() => expect(button.closest("fieldset")).toBeEnabled());
    },
    /** The page reads a ledger again, and the account is there. */
    accountAppears: (ledgerId = "owner/ledger") => {
      ledger.opens = [
        cash,
        { account: NEW_ACCOUNT, openedAt: "2000-01-01", closedAt: null },
      ];
      page.rerender(<Form ledgerId={ledgerId} />);
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    },
  };
}

describe("New Entry saves again after an answer that was lost (w23-routine/557)", () => {
  it.each(FORMS)(
    "$name: the unchanged entry is the first request, its open included",
    async (form) => {
      mutate.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
      const { save, accountAppears } = await start(form);

      await save();
      accountAppears();
      await save();
      await save();

      expect(kinds(sent()[0]!)).toEqual(["OPEN", form.kind]);
      expect(sent()[1]).toEqual(sent()[0]);
      expect(sent()[2]).toEqual(sent()[0]);
    },
  );

  it.each(FORMS)(
    "$name: a changed entry goes without the open, under the id of the first one (w31-routine/784)",
    async (form) => {
      mutate.mockRejectedValueOnce(lost());
      const { save, accountAppears } = await start(form);

      await save();
      accountAppears();
      form.edit();
      await save();

      expect(kinds(sent()[1]!)).toEqual([form.kind]);
      expect(sent()[1]!.requestId).toBe(sent()[0]!.requestId);
    },
  );

  it.each(FORMS)(
    "$name: a refused entry is built anew from the account list",
    async (form) => {
      mutate.mockRejectedValueOnce(refusal("VALIDATION_FAILED"));
      const { save, accountAppears } = await start(form);

      await save();
      accountAppears();
      await save();

      expect(kinds(sent()[0]!)).toEqual(["OPEN", form.kind]);
      expect(kinds(sent()[1]!)).toEqual([form.kind]);
    },
  );

  it.each(FORMS)(
    "$name: the same entry in another ledger is that ledger's own",
    async (form) => {
      mutate.mockRejectedValueOnce(lost());
      const { save, accountAppears } = await start(form);

      await save();
      accountAppears("owner/other");
      await save();

      expect(sent()[1]!.ledgerId).toBe("owner/other");
      expect(kinds(sent()[1]!)).toEqual([form.kind]);
    },
  );

  it.each(FORMS)(
    "$name: says that the entry may be there, but not of one that was refused (w31-routine/783)",
    async (form) => {
      mutate
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(refusal("FORBIDDEN"));
      const { save } = await start(form);

      await save();
      expect(
        screen.getByText(
          "Connection problem. Please check your internet connection and try again. This entry was still being saved, so it may already be in your ledger. Check the journal before saving it again.",
        ),
      ).toBeVisible();

      form.edit();
      await save();
      expect(
        screen.getByText("You don't have permission to perform this action."),
      ).toBeVisible();
    },
  );

  it("Open: says so too (w31-routine/783)", async () => {
    mutate.mockRejectedValueOnce(lost());
    render(<OpenAccountForm ledgerId="owner/ledger" />);
    type(screen.getByPlaceholderText("Assets:Bank:Checking"), NEW_ACCOUNT);
    const button = screen.getByRole("button", { name: /^Create/ });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /try again\. This entry was still being saved, so it may already be in your ledger\./,
    );
  });

  it("Note: a save still in progress after every retry is resent as it was", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const writing = () => refusal("CONFLICT", { requestInProgress: true });
    for (let i = 0; i < 4; i++) mutate.mockRejectedValueOnce(writing());
    const { save, accountAppears } = await start(FORMS[0]!);

    await save(4);
    expect(await screen.findByRole("alert")).toHaveTextContent(/already/);
    accountAppears();
    await save();

    expect(sent()).toHaveLength(5);
    expect(kinds(sent()[4]!)).toEqual(["OPEN", "NOTE"]);
    expect(sent()[4]).toEqual(sent()[0]);
  });
});
