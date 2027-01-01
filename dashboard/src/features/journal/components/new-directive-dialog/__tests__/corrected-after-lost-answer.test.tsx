import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import { requestIdLedger } from "@/test/request-id-ledger";
import { BalanceForm } from "../balance-form";
import { NoteForm } from "../note-form";
import { OpenAccountForm } from "../open-account-form";
import { TransactionForm } from "../transaction-form";

/**
 * The answer to a save was lost, the user corrected the entry and saved it
 * again: the ledger then held both (w31-routine/784). The real forms run here
 * on a stand-in server that takes one entry under each request id.
 */
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: (document: { definitions: { name?: { value: string } }[] }) =>
    document.definitions[0]?.name?.value === "GetLedgerAccountDirectives"
      ? {
          data: {
            getLedgerAccountDirectives: ["Assets:Cash", "Expenses:Books"].map(
              (account) => ({
                account,
                openedAt: "2000-01-01",
                closedAt: null,
              }),
            ),
          },
        }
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
vi.mock("@/common/components/ui/date-picker-utils", async (original) => ({
  ...(await original<object>()),
  todayIsoDate: () => "2026-08-10",
}));
vi.mock("@/common/components/ui/date-picker", () => ({
  DatePicker: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (day: string) => void;
  }) => (
    <input
      aria-label="Day"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
    }: {
      value: string;
      onValueChange: (value: string) => void;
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
  PayeesCombobox: field("Payee"),
  NarrationsCombobox: field("Narration"),
}));

let server: ReturnType<typeof requestIdLedger>;
beforeEach(() => {
  server = requestIdLedger();
  const mutate = async ({
    variables: { requestId, ...request },
  }: {
    variables: { requestId: string };
  }) => {
    await server.write({ requestId, request });
    return {
      data: {
        bulkEntries: { success: true },
        appendLedgerText: { success: true },
      },
    };
  };
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const accounts = () => screen.getAllByRole("textbox", { name: "Account" });
const amount = () => screen.getAllByRole("spinbutton")[0]!;
const note = () => screen.getByRole("textbox", { name: "Note content" });
const opened = () => screen.getByPlaceholderText("Assets:Bank:Checking");
const postings = (value: string) => {
  type(accounts()[0]!, "Expenses:Books");
  type(amount(), value);
  type(accounts()[1]!, "Assets:Cash");
};

const FORMS = [
  {
    name: "Note",
    Form: NoteForm,
    fill: () => {
      type(accounts()[0]!, "Assets:Cash");
      type(note(), "Payed");
    },
    corrected: note,
    value: "Paid",
  },
  {
    name: "Balance",
    Form: BalanceForm,
    fill: () => {
      type(accounts()[0]!, "Assets:Cash");
      type(amount(), "100.00");
    },
    corrected: amount,
    value: "10.00",
  },
  {
    name: "Transaction",
    Form: TransactionForm,
    fill: () => postings("120.00"),
    corrected: amount,
    value: "12.00",
  },
  {
    // A total cost has no structured form, so the correction goes as text.
    name: "Transaction, corrected to a total cost",
    Form: TransactionForm,
    fill: () => postings("2"),
    corrected: amount,
    value: "2 BOOK {{24.00 USD}}",
  },
  {
    name: "Open",
    Form: OpenAccountForm,
    fill: () => type(opened(), "Assets:Bnk"),
    corrected: opened,
    value: "Assets:Bank",
  },
];
const NOTE = FORMS[0]!;

function start({ Form, fill, corrected, value }: (typeof FORMS)[number]) {
  const onEarlierSave = vi.fn();
  const onSuccess = vi.fn();
  render(
    <Form
      ledgerId="alice/my books"
      onSuccess={onSuccess}
      onEarlierSave={onEarlierSave}
    />,
  );
  fill();
  const press = async (name: string | RegExp) => {
    const button = screen.getByRole("button", { name });
    await waitFor(() => expect(button).toBeEnabled());
    const before = server.sent.length;
    await userEvent.click(button);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Create/ })).not.toHaveClass(
        "relative",
      ),
    );
    return server.sent.length - before;
  };
  return {
    onEarlierSave,
    onSuccess,
    save: () => press(/^Create/),
    saveAnother: () => press("Save as another entry"),
    correct: (to = value) => type(corrected(), to),
    corrected,
  };
}
const question = () =>
  screen
    .queryByText("An earlier save of this entry may already be in your ledger")
    ?.closest('[role="alert"]') ?? null;
const journal = () =>
  screen.getByRole("link", { name: "View Journal" }).getAttribute("href");

describe("An entry that is corrected after a lost answer (w31-routine/784)", () => {
  it.each(FORMS)(
    "$name: is not saved beside the first one, and nothing typed is lost",
    async (form) => {
      server.outcomes.push("answer lost");
      const { save, correct, corrected, onSuccess, onEarlierSave } =
        start(form);
      await save();
      expect(question()).toBeNull();

      correct();
      await save();
      expect(server.entries).toHaveLength(1);
      expect(question()).toHaveFocus();
      expect(question()).toHaveTextContent(
        /Nothing was saved this time\. If the Journal shows the entry, correct it there\./,
      );
      expect(journal()).toBe(
        "/ledger/alice/my%20books/journal?time=2026-08-10",
      );
      // In a tab of its own, so that the form stays.
      expect(screen.getByRole("link")).toHaveAttribute("target", "_blank");
      expect(corrected()).toHaveValue(form.value);
      expect(onEarlierSave).toHaveBeenCalledTimes(1);

      // Nor is it when the form's own button is pressed again.
      await save();
      expect(server.sent).toHaveLength(3);
      expect(server.entries).toHaveLength(1);
      expect(question()).toHaveFocus();
      expect(onSuccess).not.toHaveBeenCalled();
    },
  );

  it.each(FORMS)(
    "$name: is saved as another entry when the user says so",
    async (form) => {
      server.outcomes.push("answer lost");
      const { save, saveAnother, correct, onSuccess } = start(form);
      await save();
      correct();
      await save();
      await saveAnother();

      expect(server.entries).toHaveLength(2);
      expect(JSON.stringify(server.entries[1])).toContain(
        form.value.replace(/^2 .*/, "{{24.00 USD}}"),
      );
      expect(question()).toBeNull();
      expect(onSuccess).toHaveBeenCalledTimes(1);
    },
  );

  it.each(FORMS)(
    "$name: is saved once, without a question, when the first one never arrived",
    async (form) => {
      server.outcomes.push("never arrives");
      const { save, correct, onSuccess } = start(form);
      await save();
      correct();
      await save();

      expect(server.sent).toHaveLength(2);
      expect(server.entries).toEqual([server.sent[1]!.request]);
      expect(question()).toBeNull();
      expect(onSuccess).toHaveBeenCalledTimes(1);
    },
  );

  it.each(FORMS)(
    "$name: the first one, sent again as it was, is there once",
    async (form) => {
      server.outcomes.push("answer lost");
      const { save, onSuccess } = start(form);
      await save();
      await save();

      expect(server.entries).toHaveLength(1);
      expect(question()).toBeNull();
      expect(onSuccess).toHaveBeenCalledTimes(1);
    },
  );

  it.each(FORMS)(
    "$name: asks nothing after a refusal, which wrote nothing",
    async (form) => {
      server.outcomes.push("refused");
      const { save, correct } = start(form);
      await save();
      correct();
      await save();

      expect(server.entries).toEqual([server.sent[1]!.request]);
      expect(question()).toBeNull();
    },
  );

  it("waits for a first one that is still being written", async () => {
    server.outcomes.push("still writing");
    const { save, correct, onSuccess } = start(NOTE);
    await save();
    correct();
    await save();
    expect(server.entries).toHaveLength(0);
    expect(question()).toBeInTheDocument();

    // It comes to nothing, so the same press now saves the correction.
    server.finish(false);
    await save();
    expect(server.entries).toEqual([server.sent[2]!.request]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("does not come beside a first one that lands after the question", async () => {
    server.outcomes.push("still writing");
    const { save, correct } = start(NOTE);
    await save();
    correct();
    await save();
    server.finish(true);
    await save();
    expect(server.entries).toEqual([server.sent[0]!.request]);
  });

  it("can be saved when the server cannot tell what became of the first one", async () => {
    server.outcomes.push("ledger silent");
    const { save, saveAnother, correct } = start(NOTE);
    await save();
    correct();
    await save();
    await save();
    expect(server.entries).toHaveLength(0);
    expect(question()).toBeInTheDocument();

    await saveAnother();
    expect(server.entries).toEqual([server.sent.at(-1)!.request]);
  });

  it("names the days of all saves without an answer", async () => {
    server.outcomes.push("never arrives", "answer lost");
    const { save, correct } = start(NOTE);
    const day = () => screen.getByRole("textbox", { name: "Day" });
    await save();
    type(day(), "2026-08-07");
    await save();
    type(day(), "2026-08-20");
    correct();
    await save();

    // One of the first two is there, and this one is not.
    expect(server.entries).toEqual([server.sent[1]!.request]);
    expect(journal()).toBe(
      "/ledger/alice/my%20books/journal?time=2026-08-07%20-%202026-08-10",
    );
  });

  it("is still held back after a refusal that came before the server looked for the first one", async () => {
    server.outcomes.push("answer lost", "refused before the look");
    const { save, correct } = start(NOTE);
    await save();
    correct("Paid \u0000");
    await save();
    expect(question()).toBeNull();
    correct();
    await save();

    expect(server.entries).toEqual([server.sent[0]!.request]);
    expect(question()).toBeInTheDocument();
  });

  it("is saved without a question once the first one itself was refused", async () => {
    server.outcomes.push("ledger silent", "refused");
    const { save, correct } = start(NOTE);
    await save();
    await save();
    correct();
    await save();

    expect(server.entries).toEqual([server.sent[2]!.request]);
    expect(question()).toBeNull();
  });

  it("asks before it saves anything a day later, when the server has forgotten the first one", async () => {
    server.outcomes.push("answer lost");
    const { save, saveAnother, correct } = start(NOTE);
    await save();
    const sent = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(sent + 24 * 60 * 60 * 1000);
    server.forgetIds();

    expect(await save()).toBe(0);
    expect(question()).toHaveFocus();
    correct();
    expect(await save()).toBe(0);
    expect(server.entries).toHaveLength(1);

    await saveAnother();
    expect(server.entries).toHaveLength(2);
  });

  it("offers to save another entry only when the form can be saved", async () => {
    server.outcomes.push("answer lost");
    const { save, correct } = start(NOTE);
    await save();
    correct();
    await save();
    correct("");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save as another entry" }),
      ).toBeDisabled(),
    );
  });

  it("gives the focus back to the form's button when saving another entry fails", async () => {
    server.outcomes.push("answer lost");
    const { save, saveAnother, correct } = start(NOTE);
    await save();
    correct();
    await save();
    server.outcomes.push("refused");
    await saveAnother();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Create/ })).toHaveFocus(),
    );

    // The user has said that it is another one.
    await save();
    expect(server.entries).toHaveLength(2);
  });
});
