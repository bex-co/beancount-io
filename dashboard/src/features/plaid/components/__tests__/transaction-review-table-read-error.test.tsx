import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { TransactionReviewTable } from "../transaction-review-table";

/**
 * w31-routine/688. When the staged rows could not be read, the page said that
 * every transaction had been synced, with no error and no way to try again.
 */

// The real catalogs, and the real hooks on a stand-in server.
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

const { refreshToast } = vi.hoisted(() => ({ refreshToast: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: refreshToast } }));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (v: string) => void;
  }) => (
    <input
      data-testid="account-combobox"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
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

type Failure = "a dropped connection" | "a server error";
type Answer = { staged: string[] } | { fails: Failure };

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

/**
 * Shows the table on a server whose reads of the list wait: `settle` answers
 * the one under way. `refresh` does what Refresh does on an out-of-date page.
 */
function openTable() {
  const reads: ((answer: Answer) => void)[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const reply = (value: object) => {
            observer.next(value);
            observer.complete();
          };
          if (operationName !== "GetUnsyncedPlaidTransactions") {
            reply({ data: { getPlaidAccountsForLedger: [] } });
            return;
          }
          reads.push((answer) => {
            if ("staged" in answer)
              reply({
                data: { getUnsyncedPlaidTransactions: answer.staged.map(row) },
              });
            else if (answer.fails === "a server error")
              reply({
                data: null,
                errors: [
                  new GraphQLError("the list did not load", {
                    extensions: { code: "INTERNAL_SERVER_ERROR" },
                  }),
                ],
              });
            else observer.error(new TypeError("Failed to fetch"));
          });
        }),
    ),
  });
  clients.push(client);
  let refresh = () => {};
  function LedgerHeader() {
    const clear = useApolloCacheClear();
    refresh = () => clear({ refetchActive: true });
    return null;
  }
  render(
    <ApolloProvider client={client}>
      <LocalizationProvider localization={createLocalization()}>
        <LedgerHeader />
        <TransactionReviewTable ledgerId="owner/ledger" />
      </LocalizationProvider>
    </ApolloProvider>,
  );
  return {
    refresh: () => act(async () => refresh()),
    settle: async (answer: Answer) => {
      await waitFor(() => expect(reads).toHaveLength(1));
      await act(async () => reads.shift()?.(answer));
    },
  };
}

const EMPTY = "No Bank Transactions";
const tryAgain = () => screen.getByRole("button", { name: /try again/i });
const cafe = () =>
  screen.findByRole("checkbox", { name: /select transaction CAFE/i });

describe.each<Failure>(["a dropped connection", "a server error"])(
  "a list that could not be read, by %s",
  (fails) => {
    it("shows an error whose Try Again loads the rows", async () => {
      const { settle } = openTable();
      await settle({ fails });

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Error loading data");
      expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();

      // The error stays in place while the list is read, and after a second
      // failure.
      fireEvent.click(tryAgain());
      await waitFor(() => expect(tryAgain()).toBeDisabled());
      expect(screen.getByRole("alert")).toBe(alert);
      await settle({ fails });
      await waitFor(() => expect(tryAgain()).toBeEnabled());
      expect(screen.getByRole("alert")).toBe(alert);

      fireEvent.click(tryAgain());
      await settle({ staged: ["Cafe"] });
      expect(await cafe()).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      // The page itself said it; no toast repeats it.
      expect(refreshToast).not.toHaveBeenCalled();
    });

    it("says that there are none once a read has found none", async () => {
      const { settle } = openTable();
      await settle({ fails });
      fireEvent.click(tryAgain());
      expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
      await settle({ staged: [] });

      expect(await screen.findByText(EMPTY)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps the rows, selections and accounts of an earlier read", async () => {
      const { settle, refresh } = openTable();
      await settle({ staged: ["Cafe", "Grocer"] });
      const box = await cafe();
      fireEvent.click(box);
      // The first row's source, then its target.
      const target = screen.getAllByTestId("account-combobox")[1];
      fireEvent.change(target, { target: { value: "Expenses:Food" } });

      await refresh();
      await settle({ fails });

      await waitFor(() => expect(refreshToast).toHaveBeenCalledTimes(1));
      expect(await cafe()).toBe(box);
      expect(box).toBeChecked();
      expect(target).toHaveValue("Expenses:Food");
      expect(screen.getAllByRole("checkbox")).toHaveLength(3);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("is reported over an empty list, whose Try again loads the rows", async () => {
      const { settle, refresh } = openTable();
      await settle({ staged: [] });
      await screen.findByText(EMPTY);

      await refresh();
      await settle({ fails });

      await waitFor(() => expect(refreshToast).toHaveBeenCalledTimes(1));
      expect(screen.getByText(EMPTY)).toBeInTheDocument();

      act(() => refreshToast.mock.calls[0][1].action.onClick());
      await settle({ staged: ["Cafe"] });
      expect(await cafe()).toBeInTheDocument();
    });
  },
);
