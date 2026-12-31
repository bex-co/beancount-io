import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { TransactionReviewTable } from "../transaction-review-table";

/**
 * w31-routine/684. A selected row that had left the server's list, as when a
 * sync in another tab removes a pending charge, refused every Submit and
 * Delete with "Please try again", and the page kept sending it.
 */

// The real catalogs, and the real hooks on a stand-in server.
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

const { mockToast, refreshToast } = vi.hoisted(() => ({
  mockToast: vi.fn(),
  refreshToast: vi.fn(),
}));
vi.mock("@/common/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));
vi.mock("sonner", () => ({ toast: { error: refreshToast } }));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => () => undefined,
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
  SourceFileCombobox: () => null,
}));

const row = (name: string) => ({
  __typename: "PlaidTransactionType",
  id: `ptxn_${name}`,
  plaidAccountId: "pacc_1",
  transactionId: `plaid_${name}`,
  date: "2026-12-04",
  amount: "4.50",
  merchantName: name,
  name: name.toUpperCase(),
  isPending: false,
  accountName: "Checking",
  institutionName: "Chase",
  ledgerAccount: "Assets:Bank:Checking",
});
const ids = (names: string[]) => names.map((name) => `plaid_${name}`);

/** The refusal's words, with and without the names (w31-routine/677). */
const NOT_FOUND = "Some transactions not found in database";
const named = (gone: string[]) =>
  `${NOT_FOUND}: ${gone.map((id) => JSON.stringify(id)).join(", ")}`;

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

/**
 * Shows the table on a server that stages `names`, selects every row and gives
 * each a target account of its own. `refuse` answers a write with a refusal,
 * or with undefined to take it.
 */
async function openTable(
  names: string[],
  refuse: (sent: string[], staged: string[]) => string | undefined = (
    sent,
    staged,
  ) => {
    const gone = sent.filter((id) => !staged.includes(id));
    return gone.length > 0 ? named(gone) : undefined;
  },
) {
  const server = {
    staged: names,
    listFails: false,
    submitted: [] as { transactionId: string; targetAccount: string }[][],
    deleted: [] as string[][],
  };
  const take = <T,>(log: T[], sent: string[], write: T) => {
    const message = refuse(sent, ids(server.staged));
    if (message)
      return {
        errors: [
          new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } }),
        ],
      };
    log.push(write);
    return null;
  };
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const answer = (value: object) =>
            // Not at once, so that a state in between would show.
            setTimeout(() => {
              observer.next(value);
              observer.complete();
            }, 5);
          switch (operationName) {
            case "GetUnsyncedPlaidTransactions":
              if (server.listFails)
                observer.error(new Error("the list did not load"));
              else
                answer({
                  data: {
                    getUnsyncedPlaidTransactions: server.staged.map(row),
                  },
                });
              break;
            case "GetPlaidAccountsForLedger":
              answer({ data: { getPlaidAccountsForLedger: [] } });
              break;
            case "SubmitPlaidTransactionsToLedger": {
              const { transactions } = variables;
              const sent = transactions.map(
                (tx: { transactionId: string }) => tx.transactionId,
              );
              answer(
                take(server.submitted, sent, transactions) ?? {
                  data: {
                    submitPlaidTransactionsToLedger: {
                      __typename: "PlaidSubmitResult",
                      success: true,
                      addedCount: sent.length,
                      message: null,
                    },
                  },
                },
              );
              break;
            }
            case "DeletePlaidTransactions": {
              const { transactionIds } = variables;
              answer(
                take(server.deleted, transactionIds, transactionIds) ?? {
                  data: {
                    deletePlaidTransactions: {
                      __typename: "PlaidDeleteResult",
                      success: true,
                      deletedCount: transactionIds.length,
                      message: null,
                    },
                  },
                },
              );
            }
          }
        }),
    ),
  });
  clients.push(client);
  render(
    <ApolloProvider client={client}>
      <LocalizationProvider localization={createLocalization()}>
        <TransactionReviewTable ledgerId="owner/ledger" />
      </LocalizationProvider>
    </ApolloProvider>,
  );
  fireEvent.click(await screen.findByRole("checkbox", { name: /select all/i }));
  names.forEach((name, index) =>
    fireEvent.change(targetInputs()[index], {
      target: { value: `Expenses:For-${name}` },
    }),
  );
  return server;
}

const table = () => screen.getByRole("table", { hidden: true });
/** The per-row account pickers come source, target, source, target… */
const targetInputs = () =>
  within(table())
    .getAllByTestId("account-combobox")
    .filter((_, i) => i % 2 === 1) as HTMLInputElement[];
/** Each row on screen: its name, whether it is selected, and its target. */
const shown = () =>
  within(table())
    .getAllByRole("checkbox", { name: /select transaction/i, hidden: true })
    .map((box, index) => [
      box.getAttribute("aria-label")?.replace("Select transaction ", ""),
      box.getAttribute("aria-checked"),
      targetInputs()[index].value,
    ]);
const submit = () =>
  fireEvent.click(screen.getByRole("button", { name: /^submit$/i }));
const openDelete = async () => {
  fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
  return screen.findByRole("alertdialog");
};
const confirmDelete = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole("button", { name: /^delete$/i }));
const booked = (names: string[]) =>
  names.map((name) =>
    expect.objectContaining({
      transactionId: `plaid_${name}`,
      targetAccount: `Expenses:For-${name}`,
    }),
  );

describe("a selected row that is gone", () => {
  it.each([
    ["a server that names the rows", named],
    ["a server that does not", () => NOT_FOUND],
  ])("leaves the list at a refused Submit by %s", async (_, says) => {
    const server = await openTable(
      ["Cafe", "Grocer", "Payroll"],
      (sent, on) => {
        const gone = sent.filter((id) => !on.includes(id));
        return gone.length > 0 ? says(gone) : undefined;
      },
    );
    const mounted = table();
    server.staged = ["Cafe", "Payroll", "New"];

    submit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /Grocer \(Dec 4, 2026\) is no longer in this list\./,
    );
    expect(alert).toHaveTextContent(/your other selections are unchanged/);
    expect(alert).not.toHaveTextContent(/try again|Cafe|Payroll/i);
    expect(shown()).toEqual([
      [expect.stringMatching(/CAFE/), "true", "Expenses:For-Cafe"],
      [expect.stringMatching(/PAYROLL/), "true", "Expenses:For-Payroll"],
      [expect.stringMatching(/NEW/), "false", ""],
    ]);
    // The list was read again in place, not behind a loading view.
    expect(table()).toBe(mounted);

    submit();

    await waitFor(() =>
      expect(server.submitted).toEqual([booked(["Cafe", "Payroll"])]),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names ten rows and counts the rest", async () => {
    const names = Array.from({ length: 13 }, (_, i) => `Shop${i}`);
    const server = await openTable(names);
    server.staged = ["Shop12"];

    submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Shop0 \(Dec 4, 2026\), .*Shop9 \(Dec 4, 2026\), and 2 more are no longer in this list/,
    );
  });

  it("is named when it was the last one of the list", async () => {
    const server = await openTable(["Cafe", "Grocer"]);
    server.staged = [];

    submit();

    expect(await screen.findByText("No Bank Transactions")).toBeInTheDocument();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /Cafe \(Dec 4, 2026\) and Grocer \(Dec 4, 2026\) are no longer in this list/,
    );
    expect(alert).not.toHaveTextContent(/other selections/);
  });

  it("leaves the Delete confirmation, which then deletes the rest", async () => {
    const server = await openTable(["Cafe", "Grocer", "Payroll"]);
    server.staged = ["Cafe", "Payroll"];
    const dialog = await openDelete();
    expect(dialog).toHaveTextContent(/3 selected transactions/);

    confirmDelete(dialog);

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /Grocer \(Dec 4, 2026\) is no longer in this list\..*unchanged/,
    );
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    expect(dialog).toHaveTextContent(/2 selected transactions/);

    confirmDelete(dialog);

    await waitFor(() =>
      expect(server.deleted).toEqual([ids(["Cafe", "Payroll"])]),
    );
  });

  it("closes the Delete confirmation when nothing is left to delete", async () => {
    const server = await openTable(["Cafe", "Grocer"]);
    server.staged = ["New"];

    confirmDelete(await openDelete());

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast.mock.calls[0][0]).toMatchObject({
      title: "Deletion Failed",
      description: expect.stringMatching(
        /^Cafe \(Dec 4, 2026\) and Grocer \(Dec 4, 2026\) are no longer in this list/,
      ),
    });
    expect(shown()).toEqual([[expect.stringMatching(/NEW/), "false", ""]]);
  });

  it("goes at the next try when the list could not be read", async () => {
    const server = await openTable(["Cafe", "Grocer"]);
    server.staged = ["Cafe"];
    server.listFails = true;

    submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to submit transactions. Please try again.",
    );
    expect(refreshToast).toHaveBeenCalledTimes(1);
    expect(shown()).toHaveLength(2);

    server.listFails = false;
    submit();

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Grocer \(Dec 4, 2026\) is no longer in this list/,
      ),
    );
    submit();
    await waitFor(() => expect(server.submitted).toEqual([booked(["Cafe"])]));
  });
});

describe("a batch with several booked rows", () => {
  it("names them all, and drops those the server no longer lists", async () => {
    const synced = ids(["Cafe", "Grocer"]);
    const held = ids(["Payroll", "Rent"]);
    const server = await openTable(
      ["Cafe", "Grocer", "Payroll", "Rent", "Gym"],
      (sent) =>
        sent.length === 5
          ? `Transactions "${synced.join('", "')}" already synced to ledger. ` +
            `Transactions "${held.join('", "')}" are already in the ledger (import-id plaid:<transactionId>); delete the staged rows instead of submitting them again`
          : undefined,
    );
    server.staged = ["Payroll", "Rent", "Gym"];

    submit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /Cafe \(Dec 4, 2026\) and Grocer \(Dec 4, 2026\) are already in your ledger, perhaps from an earlier submit/,
    );
    expect(alert).toHaveTextContent(
      /Payroll \(Dec 4, 2026\) and Rent \(Dec 4, 2026\) are already in your ledger\. Delete them from this list/,
    );
    expect(shown().map(([, selected]) => selected)).toEqual([
      "true",
      "true",
      "true",
    ]);

    // The reader deselects the two that stay, and the rest goes through.
    for (const name of [/PAYROLL/, /RENT/])
      fireEvent.click(screen.getByRole("checkbox", { name }));
    submit();
    await waitFor(() => expect(server.submitted).toEqual([booked(["Gym"])]));
  });

  it("names every row that stays, however many", async () => {
    const names = Array.from({ length: 12 }, (_, i) => `Shop${i}`);
    await openTable(
      names,
      () =>
        `Transactions "${ids(names).join('", "')}" are already in the ledger (import-id plaid:<transactionId>); delete the staged rows instead of submitting them again`,
    );

    submit();

    const alert = await screen.findByRole("alert");
    for (const name of names)
      expect(alert).toHaveTextContent(`${name} (Dec 4, 2026)`);
  });
});
