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
import type { GetPlaidAccountsQuery } from "@/graphql/definitions";
import { AccountMappingForm } from "../account-mapping-form";

/**
 * w31-routine/693, with the real hooks on a stand-in server. A bank whose
 * accounts could not be read was said to have none, and a mapping that was
 * saved was reported as failed when only the read after it failed.
 */

interface Toast {
  text: string;
  id?: string;
  action?: { label: string; onClick: () => void };
}
/** The toasts in the order they were raised: the last one is on top. */
const { toasts, toast } = vi.hoisted(() => {
  const toasts: Toast[] = [];
  const show = (text: string, options?: Omit<Toast, "text">) =>
    void toasts.push({ ...options, text });
  return { toasts, toast: { error: show, success: show } };
});
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/components/ledger-comboboxes", () => {
  const comboboxAs = (label: string) =>
    function Combobox({
      value,
      onValueChange,
    }: {
      value: string;
      onValueChange: (value: string) => void;
    }) {
      return (
        <input
          aria-label={label}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
        />
      );
    };
  return {
    AccountCombobox: comboboxAs("account"),
    OperatingCurrencyCombobox: comboboxAs("unit"),
  };
});

type Account = GetPlaidAccountsQuery["getPlaidAccounts"][number];
const account = (accountName: string, ledgerAccount: string | null) =>
  ({
    __typename: "PlaidAccountType",
    id: `pacc_${accountName}`,
    accountName,
    accountType: "depository",
    mask: null,
    ledgerAccount,
    currency: "USD",
    enabled: true,
  }) satisfies Account;
const CHECKING = account("Checking", "Assets:Checking");
const SAVINGS = account("Savings", null);
const TRAVEL = account("Travel", null);

type Failure = "a dropped connection" | "a server error";
const FAILURES: Failure[] = ["a dropped connection", "a server error"];
const refusal = () => ({
  data: null,
  errors: [
    new GraphQLError("The server's own words", {
      extensions: { code: "INTERNAL_SERVER_ERROR" },
    }),
  ],
});

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  toasts.length = 0;
});

/**
 * Shows the form on a server whose reads of the accounts wait: `settle` answers
 * the one under way. `refresh` does what Refresh does on an out-of-date page,
 * and `reopen` leaves the page and comes back.
 */
function openForm() {
  const reads: ((answer: Account[] | Failure) => void)[] = [];
  /** The accounts whose saves the server refuses. */
  const refused = new Set<unknown>();
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const reply = (value: object) => {
            observer.next(value);
            observer.complete();
          };
          if (operationName === "GetPlaidAccounts") {
            reads.push((answer) => {
              if (answer === "a dropped connection")
                observer.error(new TypeError("Failed to fetch"));
              else if (answer === "a server error") reply(refusal());
              else reply({ data: { getPlaidAccounts: answer } });
            });
          } else if (operationName === "SuggestPlaidAccountMapping") {
            reply({
              data: {
                suggestPlaidAccountMapping: [SAVINGS, TRAVEL].map((to) => ({
                  __typename: "PlaidAccountMappingSuggestionType",
                  accountId: to.id,
                  suggestedAccount: `Assets:${to.accountName}`,
                  confidence: 0.9,
                  reasoning: null,
                })),
              },
            });
          } else if (refused.has(variables.accountId)) reply(refusal());
          else
            reply({
              data: {
                [operationName === "UpdatePlaidAccountCurrency"
                  ? "updatePlaidAccountCurrency"
                  : "updatePlaidAccountMapping"]: true,
              },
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
      <LedgerHeader />
      {open && (
        <AccountMappingForm
          itemId="pitem_1"
          ledgerId="owner/ledger"
          onManageAccounts={() => {}}
        />
      )}
    </ApolloProvider>
  );
  const { rerender } = render(page(true));
  return {
    reads,
    refused,
    refresh: () => act(async () => refresh()),
    reopen: () => {
      rerender(page(false));
      rerender(page(true));
    },
    settle: async (answer: Account[] | Failure) => {
      await waitFor(() => expect(reads).toHaveLength(1));
      await act(async () => reads.shift()?.(answer));
    },
  };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) =>
  act(async () => fireEvent.click(button(name)));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const texts = () => toasts.map(({ text }) => text);

/** What an empty bank shows. */
const expectEmpty = (empty: boolean) => {
  const shown = empty ? 1 : 0;
  expect(screen.queryAllByText("No accounts found for this bank")).toHaveLength(
    shown,
  );
  expect(
    screen.queryAllByRole("button", { name: "Add accounts" }),
  ).toHaveLength(shown);
};

/** Presses Try Again on the refresh toast, which must be the last one. */
const retryFromToast = () => {
  const { id, action } = toasts[toasts.length - 1];
  expect(id).toMatch(/^ledger-refresh-failed/);
  expect(action?.label).toBe("Try Again");
  act(() => action?.onClick());
};

describe.each(FAILURES)("a read that fails by %s", (failure) => {
  it("offers Try Again in place until the accounts were read once", async () => {
    const { settle } = openForm();
    expectEmpty(false);
    await settle(failure);

    const alert = await screen.findByRole("alert");
    expectEmpty(false);
    fireEvent.click(button("Try Again"));
    await waitFor(() => expect(button("Try Again")).toBeDisabled());
    await settle(failure);
    await waitFor(() => expect(button("Try Again")).toBeEnabled());
    expect(alert).toBeInTheDocument();
    expectEmpty(false);

    fireEvent.click(button("Try Again"));
    await settle([CHECKING]);
    expect(await screen.findByText("Assets:Checking")).toBeInTheDocument();
    expect(alert).not.toBeInTheDocument();
    // The form itself said it; no toast repeats it.
    expect(toasts).toEqual([]);
  });

  it("keeps an open editor, with its draft and focus, and raises the refresh toast", async () => {
    const { settle, refresh } = openForm();
    await settle([CHECKING]);
    await press("Edit");
    type("account", "Assets:Draft");
    const field = screen.getByLabelText("account");
    field.focus();
    const expectEditor = () => {
      expect(field).toHaveFocus();
      expect(field).toHaveValue("Assets:Draft");
    };

    await refresh();
    expectEditor();
    await settle(failure);
    await waitFor(() => expect(toasts).toHaveLength(1));
    expectEditor();

    retryFromToast();
    expectEditor();
    await settle([CHECKING, SAVINGS]);
    expect(await screen.findByText("Savings")).toBeInTheDocument();
    expectEditor();
    expect(toasts).toHaveLength(1);
  });

  it("keeps saying that a bank has no accounts once that was read", async () => {
    const { settle, refresh } = openForm();
    await settle([]);
    expectEmpty(true);

    await refresh();
    expectEmpty(true);
    await settle(failure);
    await waitFor(() => expect(toasts).toHaveLength(1));
    expectEmpty(true);

    retryFromToast();
    await settle([CHECKING]);
    expect(await screen.findByText("Assets:Checking")).toBeInTheDocument();
    expectEmpty(false);
  });
});

const SAVES = [
  {
    what: "a mapping",
    save: async () => {
      await press("Edit");
      type("account", "Assets:Joint");
      await press("Save");
    },
    done: "Mapping Saved: Checking mapped to Assets:Joint (USD)",
    shown: ["Assets:Joint", "USD"],
    gone: "Assets:Checking",
  },
  {
    what: "a currency",
    save: async () => {
      await press("Edit");
      type("unit", "EUR");
      await press("Save");
    },
    done: "Mapping Saved: Checking mapped to Assets:Checking (EUR)",
    shown: ["Assets:Checking", "EUR"],
    gone: null,
  },
  {
    what: "an accepted set of suggestions",
    save: () => press(/^Accept all/i),
    done: "Suggestions Accepted: Mapped 2 accounts using AI suggestions.",
    shown: ["Assets:Savings", "Assets:Travel"],
    gone: /^AI suggests/,
  },
];

describe.each(SAVES)("$what that was saved", ({ save, done, shown, gone }) => {
  const expectSaved = () => {
    for (const text of shown)
      expect(screen.getAllByText(text)).not.toHaveLength(0);
    if (gone) expect(screen.queryByText(gone)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("account")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Accept all/i }),
    ).not.toBeInTheDocument();
  };
  const open = async () => {
    const form = openForm();
    await form.settle(
      done.startsWith("Mapping") ? [CHECKING] : [CHECKING, SAVINGS, TRAVEL],
    );
    await save();
    return form;
  };

  it.each(FAILURES)(
    "is reported as saved and shown when the read after it fails by %s",
    async (failure) => {
      const { settle } = await open();
      await settle(failure);
      await waitFor(() =>
        expect(texts()).toEqual([done, expect.any(String) as string]),
      );
      expectSaved();

      retryFromToast();
      // The server has the last word.
      await settle([account("Checking", "Assets:Elsewhere")]);
      expect(await screen.findByText("Assets:Elsewhere")).toBeInTheDocument();
      expect(toasts).toHaveLength(2);
    },
  );

  it("is shown before that read answers, also when the page is opened again", async () => {
    const { reopen } = await open();
    expectSaved();
    reopen();
    expectSaved();
  });
});

describe("a save that was refused", () => {
  it("says so once, and keeps the editor", async () => {
    const { settle, refused, reads } = openForm();
    await settle([CHECKING]);
    refused.add(CHECKING.id);
    await press("Edit");
    type("account", "Assets:Joint");
    await press("Save");

    await waitFor(() =>
      expect(texts()).toEqual(["Checking: Failed to save account mapping."]),
    );
    expect(screen.getByLabelText("account")).toHaveValue("Assets:Joint");
    expect(reads).toHaveLength(0);
  });

  it("offers only the suggestions that are left", async () => {
    const { settle, refused } = openForm();
    await settle([SAVINGS, TRAVEL]);
    refused.add(TRAVEL.id);
    await press(/^Accept all/i);

    await waitFor(() =>
      expect(texts()).toEqual(["Error: Failed to save account mapping."]),
    );
    expect(screen.getByText("Assets:Savings")).toBeInTheDocument();
    expect(screen.getAllByText(/^AI suggests/)).toHaveLength(1);
  });
});
