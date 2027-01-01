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
 * w31-routine/779. A bank that was connected anew sends its transactions again
 * under new ids. The server refuses those that look like an entry in the ledger
 * until the reader has answered, and the dashboard asks once for all of them.
 */

// The real catalogs, and the real hooks on a stand-in server.
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));
vi.mock("@/common/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));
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

interface Sent {
  transactionId: string;
  allowDuplicate?: boolean;
}
/** The server's words for several rows; one row has the singular. */
const says = (named: string[]) =>
  named.length === 1
    ? `Transaction ${named[0]} may be the same as one that the bank sent under another id, or that was entered by other means, which is in the ledger; compare the two, and delete the staged row if they are the same`
    : `Transactions ${named.map((id) => JSON.stringify(id)).join(", ")} may be the same as ones that the bank sent under other ids, or that were entered by other means, which are in the ledger; compare each pair, and delete the staged rows that are the same`;

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

/** The same when the ledger could not be checked (w31-routine/781). */
const saysUnchecked = (named: string[]) =>
  named.length === 1
    ? `Transaction ${named[0]} may be the same as one that the bank sent under another id, or that was entered by other means: the ledger could not be checked for it, so look for it there, and delete the staged row if you find it`
    : `Transactions ${named.map((id) => JSON.stringify(id)).join(", ")} may be the same as ones that the bank sent under other ids, or that were entered by other means: the ledger could not be checked for them, so look for each there, and delete the staged rows that you find`;

/** The table on a server that stages `names`, all selected with a target. `booked`
 * look like entries that are there. While `checks` is false, its ledger cannot say. */
async function openTable(
  names: string[],
  booked: string[],
  { takesAnswers = true, also = "", checks = true } = {},
) {
  const server = {
    checks,
    staged: names,
    sent: [] as Sent[][],
    written: [] as string[],
    deleted: [] as string[][],
  };
  const submit = (rows: Sent[]) => {
    server.sent.push(rows);
    const unanswered = rows
      .filter(({ allowDuplicate }) => !allowDuplicate)
      .map(({ transactionId }) => transactionId);
    if (!server.checks && unanswered.length > 0)
      return {
        errors: [
          new GraphQLError(saysUnchecked(unanswered), {
            extensions: {
              code: "BAD_USER_INPUT",
              possibleDuplicates: unanswered.map((transactionId) => ({
                transactionId,
                importId: null,
                date: "2026-12-04",
                payee: null,
                narration: null,
                reason: "NOT_CHECKED",
              })),
            },
          }),
        ],
      };
    const asked = unanswered.filter((id) => ids(booked).includes(id));
    if (asked.length > 0)
      return {
        errors: [
          new GraphQLError(also + says(asked), {
            extensions: {
              code: "BAD_USER_INPUT",
              ...(takesAnswers && {
                possibleDuplicates: asked.map((transactionId, index) => ({
                  transactionId,
                  importId: "plaid:old",
                  date: "2026-12-03",
                  payee: index === 0 ? "Booked before" : null,
                  narration: index === 0 ? "text" : null,
                })),
              }),
            },
          }),
        ],
      };
    const taken = rows.map(({ transactionId }) => transactionId);
    server.written.push(...taken);
    server.staged = server.staged.filter(
      (name) => !taken.includes(`plaid_${name}`),
    );
    return {
      data: {
        submitPlaidTransactionsToLedger: {
          __typename: "PlaidSubmitResult",
          success: true,
          addedCount: rows.length,
          message: null,
        },
      },
    };
  };
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const answer = (value: object) =>
            setTimeout(() => {
              observer.next(value);
              observer.complete();
            }, 5);
          switch (operationName) {
            case "GetUnsyncedPlaidTransactions":
              answer({
                data: { getUnsyncedPlaidTransactions: server.staged.map(row) },
              });
              break;
            case "GetPlaidAccountsForLedger":
              answer({ data: { getPlaidAccountsForLedger: [] } });
              break;
            case "SubmitPlaidTransactionsToLedger":
              answer(submit(variables.transactions));
              break;
            case "DeletePlaidTransactions":
              server.deleted.push(variables.transactionIds);
              answer({
                data: {
                  deletePlaidTransactions: {
                    __typename: "PlaidDeleteResult",
                    success: true,
                    deletedCount: variables.transactionIds.length,
                    message: null,
                  },
                },
              });
          }
        }),
    ),
  });
  clients.push(client);
  const { unmount } = render(
    <ApolloProvider client={client}>
      <LocalizationProvider localization={createLocalization()}>
        <TransactionReviewTable ledgerId="owner/ledger" />
      </LocalizationProvider>
    </ApolloProvider>,
  );
  fireEvent.click(await screen.findByRole("checkbox", { name: /select all/i }));
  within(screen.getByRole("table"))
    .getAllByTestId("account-combobox")
    // The pickers come source, target, source, target…
    .filter((_, i) => i % 2 === 1)
    .forEach((input) =>
      fireEvent.change(input, { target: { value: "Expenses:Food" } }),
    );
  return Object.assign(server, { unmount });
}

const press = (name: RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const box = (name: string) =>
  screen.getByRole("checkbox", { name: new RegExp(name, "i") });
const rowOf = (name: string) => box(name).closest("tr")!;

describe("rows that look like transactions in the ledger", () => {
  it("are marked with what they look like, and asked about once", async () => {
    const server = await openTable(
      ["Cafe", "Grocer", "New"],
      ["Cafe", "Grocer"],
    );

    press(/^submit$/i);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /2 selected transactions may already be in your ledger/,
    );
    expect(alert).toHaveTextContent(/would count the money twice/);
    // One question, and no failure beside it.
    expect(alert).not.toHaveTextContent(/Submission Failed|by hand/i);
    expect(rowOf("Cafe")).toHaveTextContent(
      "Looks like Booked before (Dec 3, 2026) in your ledger",
    );
    // An entry without a text goes by the row's own name.
    expect(rowOf("Grocer")).toHaveTextContent(
      "Looks like Grocer (Dec 3, 2026) in your ledger",
    );
    expect(rowOf("New")).not.toHaveTextContent(/Looks like/);
    // No answer is sent before there is a question: an older API has no field for it.
    expect(server.sent[0].some((one) => "allowDuplicate" in one)).toBe(false);
  });

  it("stay selected for Delete when only the others are submitted", async () => {
    const server = await openTable(
      ["Cafe", "Grocer", "New"],
      ["Cafe", "Grocer"],
    );
    press(/^submit$/i);
    await screen.findByRole("alert");

    press(/submit only the others/i);

    await waitFor(() => expect(server.written).toEqual(ids(["New"])));
    await waitFor(() =>
      expect(screen.queryByText("New")).not.toBeInTheDocument(),
    );
    expect(box("Cafe")).toBeChecked();
    expect(box("Grocer")).toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent(/^2 selected/);
    expect(
      screen.queryByRole("button", { name: /submit only the others/i }),
    ).not.toBeInTheDocument();

    press(/^delete$/i);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^delete$/i }));
    await waitFor(() =>
      expect(server.deleted).toEqual([ids(["Cafe", "Grocer"])]),
    );
  });

  it("are submitted all the same with one press, each with its answer", async () => {
    const server = await openTable(
      ["Cafe", "Grocer", "New"],
      ["Cafe", "Grocer"],
    );
    press(/^submit$/i);
    await screen.findByRole("alert");

    press(/submit anyway/i);

    await waitFor(() =>
      expect(server.written).toEqual(ids(["Cafe", "Grocer", "New"])),
    );
    expect(server.sent[1].map(({ allowDuplicate }) => allowDuplicate)).toEqual([
      true,
      true,
      undefined,
    ]);
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });

  it("are left out of the question once the reader unselects them", async () => {
    const server = await openTable(["Cafe", "Grocer"], ["Cafe", "Grocer"]);
    press(/^submit$/i);
    await screen.findByRole("alert");

    fireEvent.click(box("Cafe"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^1 selected transaction may/,
    );
    press(/submit anyway/i);

    await waitFor(() => expect(server.written).toEqual(ids(["Grocer"])));
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(rowOf("Cafe")).toHaveTextContent(/Looks like/);
  });

  it("say so beside the other reasons of one refusal", async () => {
    await openTable(["Cafe", "Grocer"], ["Cafe"], {
      also: "Transaction plaid_Grocer is already in the ledger (import-id plaid:plaid_Grocer); delete the staged row instead of submitting it again. ",
    });
    press(/^submit$/i);

    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      expect.stringMatching(/^Submission FailedGrocer \(Dec 4, 2026\) is alr/),
      expect.stringMatching(/^1 selected transaction may/),
    ]);
  });

  it("are explained as before by a server that takes no answer", async () => {
    await openTable(["Cafe"], ["Cafe"], { takesAnswers: false });
    press(/^submit$/i);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /may have sent Cafe \(Dec 4, 2026\) twice.*add it to your ledger by hand/,
    );
    expect(
      screen.queryByRole("button", { name: /submit anyway/i }),
    ).not.toBeInTheDocument();
  });

  it("are told of in a toast after the reader has left", async () => {
    const server = await openTable(["Cafe"], ["Cafe"]);
    press(/^submit$/i);
    server.unmount();

    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(mockToast.mock.calls[0][0].description).toMatch(
      /^1 selected transaction may already be in your ledger\nThe list shows/,
    );
  });
});

describe("rows that the ledger could not be checked for", () => {
  it("say so, and go through with the same answer", async () => {
    const server = await openTable(["Cafe", "New"], [], { checks: false });
    press(/^submit$/i);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /^2 selected transactions may already be in your ledgerNothing was submitted, because your ledger could not be checked/,
    );
    // Nothing is compared that nobody has found.
    expect(alert).not.toHaveTextContent(/looks like/i);
    for (const name of ["Cafe", "New"]) {
      expect(rowOf(name)).toHaveTextContent("Not checked against your ledger");
      expect(rowOf(name)).not.toHaveTextContent(/looks like/i);
    }

    press(/submit anyway/i);
    await waitFor(() => expect(server.written).toEqual(ids(["Cafe", "New"])));
  });

  it("are checked when they are submitted again", async () => {
    const server = await openTable(["Cafe", "New"], ["Cafe"], {
      checks: false,
    });
    press(/^submit$/i);
    await screen.findByRole("alert");

    server.checks = true;
    press(/^submit$/i);

    await waitFor(() =>
      expect(rowOf("Cafe")).toHaveTextContent(/Looks like Booked before/),
    );
    expect(rowOf("New")).not.toHaveTextContent(/Not checked/);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/not be checked/);
    expect(server.written).toEqual([]);
  });

  it("are told of in a toast after the reader has left", async () => {
    const server = await openTable(["Cafe"], [], { checks: false });
    press(/^submit$/i);
    server.unmount();

    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(mockToast.mock.calls[0][0].description).toMatch(
      /^1 selected transaction may already be in your ledger\nNothing was submitted/,
    );
  });
});
