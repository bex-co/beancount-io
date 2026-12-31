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
  within,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { TransactionReviewTable } from "../transaction-review-table";

/**
 * w31-routine/691. The table takes each row's currency and the options of its
 * filters from the ledger's bank accounts. While they were unread a EUR row
 * said "USD", and nothing said that the read had failed.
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

const row = (name: string, bank: string) => ({
  __typename: "PlaidTransactionType",
  id: `ptxn_${name}`,
  plaidAccountId: `pacc_${bank}`,
  transactionId: `plaid_${name}`,
  date: "2026-12-04",
  amount: "4.50",
  merchantName: name,
  name: name.toUpperCase(),
  isPending: false,
  accountName: "Checking",
  institutionName: bank,
  ledgerAccount: "Assets:Bank:Checking",
});
const account = (bank: string, currency: string) => ({
  __typename: "PlaidAccountWithInstitutionType",
  id: `pacc_${bank}`,
  plaidItemId: `pitem_${bank}`,
  accountName: "Checking",
  mask: null,
  institutionName: bank,
  currency,
});

const ROWS = [row("Cafe", "Sparkasse"), row("Grocer", "Chase")];
const ACCOUNTS = [account("Sparkasse", "EUR"), account("Chase", "USD")];

type Failure = "a dropped connection" | "a server error";
type Answer = object[] | Failure;

const FIELDS = {
  rows: "getUnsyncedPlaidTransactions",
  accounts: "getPlaidAccountsForLedger",
};
type List = keyof typeof FIELDS;

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

/**
 * Shows the table on a server whose reads wait: `settle` answers the one of
 * that list. `refresh` does what Refresh does on an out-of-date page, and
 * `reopen` leaves the page and comes back.
 */
function openTable() {
  const reads: Record<List, ((answer: Answer) => void)[]> = {
    rows: [],
    accounts: [],
  };
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const list: List =
            operationName === "GetPlaidAccountsForLedger" ? "accounts" : "rows";
          reads[list].push((answer) => {
            if (answer === "a dropped connection") {
              observer.error(new TypeError("Failed to fetch"));
              return;
            }
            observer.next(
              answer === "a server error"
                ? {
                    data: null,
                    errors: [
                      new GraphQLError("the list did not load", {
                        extensions: { code: "INTERNAL_SERVER_ERROR" },
                      }),
                    ],
                  }
                : { data: { [FIELDS[list]]: answer } },
            );
            observer.complete();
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
  const page = (open: boolean) => (
    <ApolloProvider client={client}>
      <LocalizationProvider localization={createLocalization()}>
        <LedgerHeader />
        {open && <TransactionReviewTable ledgerId="owner/ledger" />}
      </LocalizationProvider>
    </ApolloProvider>
  );
  const { rerender } = render(page(true));
  return {
    refresh: () => act(async () => refresh()),
    reopen: () => {
      rerender(page(false));
      rerender(page(true));
    },
    settle: async (list: List, answer: Answer) => {
      await waitFor(() => expect(reads[list]).toHaveLength(1));
      await act(async () => reads[list].shift()?.(answer));
    },
  };
}

/** The row's own amount cell, sign and unit included. */
const amountOf = async (name: string) => {
  const box = await screen.findByRole("checkbox", {
    name: new RegExp(`select transaction ${name}`, "i"),
  });
  return within(box.closest("tr") as HTMLElement).getByText(/4\.50/);
};
const tryAgain = () => screen.getByRole("button", { name: /try again/i });
const filters = () => [
  screen.queryByRole("combobox", { name: "Filter by bank" }),
  screen.queryByRole("button", { name: "Filter by bank account" }),
];

/** What each filter offers, opened as the keyboard opens it. */
const filterOptions = async () => {
  const [bank, bankAccount] = filters();
  const offered = async (trigger: HTMLElement | null, role: string) => {
    fireEvent.keyDown(trigger as HTMLElement, { key: "Enter" });
    const names = (await screen.findAllByRole(role)).map(
      (option) => option.textContent,
    );
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole(role)).toBeNull());
    return names;
  };
  return [
    await offered(bank, "option"),
    await offered(bankAccount, "menuitemcheckbox"),
  ];
};

describe("bank accounts that are not read yet", () => {
  it("shows the number alone, then the currency", async () => {
    const { settle } = openTable();
    await settle("rows", ROWS);

    expect((await amountOf("CAFE")).textContent).toBe("-4.50");
    expect((await amountOf("GROCER")).textContent).toBe("-4.50");
    // Slow is not failed.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await settle("accounts", ACCOUNTS);
    expect((await amountOf("CAFE")).textContent).toBe("-4.50 EUR");
    expect((await amountOf("GROCER")).textContent).toBe("-4.50 USD");
  });
});

describe.each<Failure>(["a dropped connection", "a server error"])(
  "bank accounts that could not be read, by %s",
  (failure) => {
    it("offers Try Again over the rows, which brings the currency and the filters", async () => {
      const { settle } = openTable();
      await settle("rows", ROWS);
      await settle("accounts", failure);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("bank accounts could not be loaded");
      expect((await amountOf("CAFE")).textContent).toBe("-4.50");
      expect(filters()).toEqual([null, null]);

      const box = screen.getByRole("checkbox", { name: /CAFE/ });
      fireEvent.click(box);
      // The first row's source, then its target.
      const target = screen.getAllByTestId("account-combobox")[1];
      fireEvent.change(target, { target: { value: "Expenses:Food" } });

      // The alert stays in place while the accounts are read, and after a
      // second failure.
      fireEvent.click(tryAgain());
      await waitFor(() => expect(tryAgain()).toBeDisabled());
      await settle("accounts", failure);
      await waitFor(() => expect(tryAgain()).toBeEnabled());
      expect(alert).toBeInTheDocument();

      fireEvent.click(tryAgain());
      await settle("accounts", ACCOUNTS);
      expect((await amountOf("CAFE")).textContent).toBe("-4.50 EUR");
      expect(alert).not.toBeInTheDocument();
      expect(box).toBeChecked();
      expect(target).toHaveValue("Expenses:Food");
      expect(await filterOptions()).toEqual([
        ["All banks", "Chase", "Sparkasse"],
        ["All bank accounts", "Chase · Checking", "Sparkasse · Checking"],
      ]);
      // The page itself said it; no toast repeats it.
      expect(refreshToast).not.toHaveBeenCalled();
    });

    it("needs one Try Again when the rows failed with them", async () => {
      const { settle } = openTable();
      await settle("accounts", failure);
      await settle("rows", failure);

      fireEvent.click(tryAgain());
      await settle("rows", ROWS);
      await settle("accounts", ACCOUNTS);

      expect((await amountOf("CAFE")).textContent).toBe("-4.50 EUR");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps the accounts of an earlier read and reports the refresh", async () => {
      const { settle, refresh } = openTable();
      await settle("rows", ROWS);
      await settle("accounts", ACCOUNTS);

      await refresh();
      await settle("rows", ROWS);
      await settle("accounts", failure);

      await waitFor(() => expect(refreshToast).toHaveBeenCalledTimes(1));
      expect((await amountOf("CAFE")).textContent).toBe("-4.50 EUR");
      expect(filters()).not.toContain(null);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();

      act(() => refreshToast.mock.calls[0][1].action.onClick());
      await settle("accounts", [
        account("Sparkasse", "CHF"),
        account("Chase", "USD"),
      ]);
      expect((await amountOf("CAFE")).textContent).toBe("-4.50 CHF");
    });

    it("reads both lists again from the toast when a refresh lost both", async () => {
      const { settle, refresh } = openTable();
      await settle("rows", ROWS);
      await settle("accounts", ACCOUNTS);

      await refresh();
      await settle("rows", failure);
      await settle("accounts", failure);
      await waitFor(() => expect(refreshToast).toHaveBeenCalled());

      act(() => refreshToast.mock.lastCall?.[1].action.onClick());
      await settle("rows", [row("Bakery", "Sparkasse")]);
      await settle("accounts", [account("Sparkasse", "CHF")]);
      expect((await amountOf("BAKERY")).textContent).toBe("-4.50 CHF");
    });
  },
);

describe("a bank connected since the accounts were read", () => {
  it("shows its rows in its currency when the page is opened again", async () => {
    const { settle, reopen } = openTable();
    await settle("rows", ROWS);
    await settle("accounts", ACCOUNTS);

    reopen();
    // What was read before shows at once.
    expect((await amountOf("CAFE")).textContent).toBe("-4.50 EUR");
    await settle("rows", [...ROWS, row("Museum", "Barclays")]);
    await settle("accounts", [...ACCOUNTS, account("Barclays", "GBP")]);

    expect((await amountOf("MUSEUM")).textContent).toBe("-4.50 GBP");
    expect(filters()).not.toContain(null);
  });

  it("keeps the accounts it knew when that read fails", async () => {
    const { settle, reopen } = openTable();
    await settle("rows", ROWS);
    await settle("accounts", ACCOUNTS);

    reopen();
    await settle("rows", ROWS);
    await settle("accounts", "a dropped connection");

    await waitFor(() => expect(refreshToast).toHaveBeenCalledTimes(1));
    expect((await amountOf("CAFE")).textContent).toBe("-4.50 EUR");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
