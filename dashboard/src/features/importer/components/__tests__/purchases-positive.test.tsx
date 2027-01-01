/**
 * Amex, Discover and Apple Card list a 40.00 purchase as `40.00`. Booked as
 * written it lowered what the card owes, and only retyping each amount
 * helped (w32/003). These cases drive the real container, parser, duplicate
 * check, AI Fill and submit hook; the ledger's answers and the account
 * pickers are stubbed.
 */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderAfterJournal } from "@/test/render-after-journal";
import { ImportWorkflowContainer } from "../import-workflow-container";

const { options } = vi.hoisted(() => ({
  options: { nameLiabilities: "Liabilities" },
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options } }),
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => () => {},
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => {
  type Props = {
    placeholder?: string;
    value: string;
    onValueChange: (value: string) => void;
  };
  const Field = ({ placeholder, value, onValueChange }: Props) => (
    <input
      aria-label={placeholder ?? "Currency"}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  );
  return { AccountCombobox: Field, CurrencyCombobox: Field };
});

const AMEX = [
  "Date,Description,Amount",
  "01/31/2025,SHELL OIL,40.00",
  "02/03/2025,CAFE,5.10",
  "02/05/2025,ONLINE PAYMENT - THANK YOU,-200.00",
];
const BANK_SIGNED = [
  "Date,Description,Amount",
  "01/31/2025,SHELL OIL,-40.00",
  "02/03/2025,CAFE,-5.10",
];
const SWITCH = "This file lists purchases as positive amounts";
const QUESTION = /^The signs look reversed\./;

/** The card payment, as booked from the checking account's own file. */
const BOOKED_PAYMENT = {
  directive_type: "Transaction",
  date: "2025-02-05",
  entry_hash: "payment",
  flag: "*",
  payee: "",
  narration: "Card payment",
  tags: [],
  links: [],
  postings: [
    {
      account: "Assets:Checking",
      units: { number: "-200.00", currency: "USD" },
    },
    {
      account: "Liabilities:Card",
      units: { number: "200.00", currency: "USD" },
    },
  ],
};

const openAccount = (account: string) => ({
  __typename: "LedgerAccountItem",
  account,
  openedAt: "2020-01-01",
  closedAt: null,
  balance: null,
  entryCount: 0,
  referenceCount: null,
  entryHash: account,
  closeEntryHash: null,
  currencies: [],
});
const ANSWERS: Record<string, unknown> = {
  GetLedgerAccountDirectives: {
    getLedgerAccountDirectives: [
      "Assets:Checking",
      "Liabilities:Card",
      "Passiva:Card",
      "Expenses:Misc",
    ].map(openAccount),
  },
  GetLedgerJournal: {
    getLedgerJournal: {
      __typename: "JournalResponse",
      total: 1,
      data: [BOOKED_PAYMENT],
      is_empty: false,
    },
  },
  SuggestTransactionCategories: { suggestTransactionCategories: [] },
  BulkEntries: {
    bulkEntries: { __typename: "MutationResponse", success: true, message: "" },
  },
};

type Sent = Record<string, { amount: number }[] | unknown>;
/** AI Fill waits until the test answers it. */
let answerAiFill: () => void;
let sent: { name: string; variables: Sent }[];

async function configure(lines: string[], account: string) {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const name = operationName ?? "";
          sent.push({ name, variables });
          const answer = () => {
            observer.next({ data: ANSWERS[name] ?? { getLedger: null } });
            observer.complete();
          };
          if (name === "SuggestTransactionCategories") answerAiFill = answer;
          else answer();
        }),
    ),
  });
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/import",
      component: () => (
        <ApolloProvider client={client}>
          <ImportWorkflowContainer
            ledgerId="alice/books"
            ledgerOwner="alice"
            ledgerName="books"
          />
        </ApolloProvider>
      ),
    },
    "/ledger/alice/books/import",
  );
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File([lines.join("\n")], "card.csv")] },
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Continue to Configure" }),
  );
  chooseSource(account);
  for (const target of screen.getAllByLabelText("Select account...")) {
    fireEvent.change(target, { target: { value: "Expenses:Misc" } });
  }
  return user;
}

const chooseSource = (value: string) =>
  fireEvent.change(screen.getByLabelText("Select source account..."), {
    target: { value },
  });
const purchases = () => screen.getByRole("switch", { name: SWITCH });
const rowBox = (row: number) =>
  screen.getByRole("checkbox", { name: `Select transaction ${row}` });
const shownAmounts = () =>
  Array.from(
    screen.getByRole("table").querySelectorAll("tbody bdi"),
    (amount) => amount.textContent,
  );
const variablesOf = (name: string) =>
  sent.filter((operation) => operation.name === name).at(-1)?.variables;

async function importedPostings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^Import \d/ }));
  await screen.findByRole("heading", { name: "Import Successful!" });
  const entries = variablesOf("BulkEntries")!.entries as {
    transaction: {
      postings: { account: string; units: { number: string } }[];
    };
  }[];
  return entries.map(({ transaction }) =>
    transaction.postings.map(({ account, units }) => [account, units.number]),
  );
}

beforeEach(() => {
  sent = [];
  options.nameLiabilities = "Liabilities";
  // Skip the importer's minimum two-second "Importing…" state.
  let clock = 0;
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 10_000));
});
afterEach(() => vi.restoreAllMocks());

describe("a card's file that lists purchases as positive", () => {
  it("points the switch out, and turns every amount once it is on", async () => {
    const user = await configure(AMEX, "Liabilities:Card");

    // Asked, never turned on by itself.
    expect(purchases()).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent(QUESTION);
    expect(purchases()).toHaveAccessibleDescription(
      expect.stringMatching(
        /^Turning this on changes the sign of every amount.*The signs look reversed\./,
      ),
    );
    expect(shownAmounts()).toEqual(["40.00", "5.10", "-200.00"]);
    // The payment misses the transfer booked from checking.
    await waitFor(() => expect(variablesOf("GetLedgerJournal")).toBeDefined());
    expect(rowBox(3)).toBeChecked();

    purchases().focus();
    await user.keyboard(" ");

    expect(purchases()).toBeChecked();
    expect(purchases()).toHaveFocus();
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(shownAmounts()).toEqual(["-40.00", "-5.10", "200.00"]);
    // Turned, it is that transfer.
    await waitFor(() => expect(rowBox(3)).not.toBeChecked());
    expect(
      screen.getByText("Already in the ledger on 2/5/2025"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "AI Fill" }));
    await waitFor(() =>
      expect(
        (
          variablesOf("SuggestTransactionCategories")!.transactions as {
            amount: number;
          }[]
        ).map(({ amount }) => amount),
      ).toEqual([-40, -5.1, 200]),
    );
    // It read these signs, so they hold until it answers.
    expect(purchases()).toBeDisabled();
    act(() => answerAiFill());
    await waitFor(() => expect(purchases()).toBeEnabled());

    screen.getByRole("combobox", { name: "Filter by amount" }).focus();
    await user.keyboard("{Enter}");
    await user.click(
      await screen.findByRole("option", { name: "Negative only" }),
    );
    expect(shownAmounts()).toEqual(["-40.00", "-5.10"]);

    expect(await importedPostings(user)).toEqual([
      [
        ["Liabilities:Card", "-40.00"],
        ["Expenses:Misc", "40.00"],
      ],
      [
        ["Liabilities:Card", "-5.10"],
        ["Expenses:Misc", "5.10"],
      ],
    ]);
  });

  it("restores the file's amounts and rows when it is turned off again", async () => {
    const user = await configure(AMEX, "Liabilities:Card");
    await user.click(purchases());
    await waitFor(() => expect(rowBox(3)).not.toBeChecked());

    await user.click(purchases());
    expect(shownAmounts()).toEqual(["40.00", "5.10", "-200.00"]);
    expect(screen.getByRole("status")).toHaveTextContent(QUESTION);
    await waitFor(() => expect(rowBox(3)).toBeChecked());
    expect((await importedPostings(user)).map(([card]) => card![1])).toEqual([
      "40.00",
      "5.10",
      "-200.00",
    ]);
  });

  it("stays on through Preview, and turns nothing for an account that is no card", async () => {
    const user = await configure(AMEX, "Liabilities:Card");
    await user.click(purchases());

    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(
      await screen.findByRole("button", { name: "Continue to Configure" }),
    );
    expect(purchases()).toBeChecked();
    expect(shownAmounts()).toEqual(["-40.00", "-5.10", "200.00"]);

    chooseSource("Assets:Checking");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(shownAmounts()).toEqual(["40.00", "5.10", "-200.00"]);
    // The payment is booked on this account too (w31-routine/782).
    await waitFor(() => expect(rowBox(3)).not.toBeChecked());
    expect((await importedPostings(user))[0]).toEqual([
      ["Assets:Checking", "40.00"],
      ["Expenses:Misc", "-40.00"],
    ]);
  });
});

describe("the switch", () => {
  it("is there without the question for a file that looks right", async () => {
    const user = await configure(BANK_SIGNED, "Liabilities:Card");
    expect(purchases()).not.toBeChecked();
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect((await importedPostings(user))[0]).toEqual([
      ["Liabilities:Card", "-40.00"],
      ["Expenses:Misc", "40.00"],
    ]);
  });

  it("goes by the ledger's own name for liabilities", async () => {
    options.nameLiabilities = "Passiva";
    await configure(AMEX, "Passiva:Card");
    expect(purchases()).toBeVisible();
    chooseSource("Liabilities:Card");
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("still asks after the payment's row was edited in Preview", async () => {
    // Only the category says that the second row is a payment.
    const user = await configure(
      [
        "Trans. Date,Post Date,Description,Amount,Category",
        "01/31/2025,01/31/2025,SHELL OIL,40.00,Gasoline",
        "02/05/2025,02/05/2025,DIRECTPAY,-200.00,Payments and Credits",
      ],
      "Liabilities:Card",
    );
    expect(screen.getByText(QUESTION)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Back" }));
    const table = await screen.findByRole("table");
    await user.click(within(table).getByText("DIRECTPAY"));
    await user.type(within(table).getByRole("textbox"), " FULL BALANCE");
    await user.tab();
    await user.click(
      screen.getByRole("button", { name: "Continue to Configure" }),
    );
    expect(screen.getByText("DIRECTPAY FULL BALANCE")).toBeVisible();
    expect(screen.getByText(QUESTION)).toBeVisible();
  });
});
