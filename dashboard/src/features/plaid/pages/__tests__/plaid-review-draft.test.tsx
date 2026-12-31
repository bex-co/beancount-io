import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/700, with the real page, hooks and router on a stand-in server.
 * Leaving Bank Sync threw away the accounts chosen for rows that were not
 * submitted, without a question.
 */

const { toasts, toast, hardNavigate } = vi.hoisted(() => {
  const toasts: string[] = [];
  const show = (text: string) => void toasts.push(text);
  return {
    toasts,
    toast: { error: show, success: show },
    hardNavigate: vi.fn(),
  };
});
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({ hardNavigate }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("@/common/server-fn/user", () => ({
  fetchUserProfile: async () => ({
    status: signedOut ? "signed-out" : "signed-in",
  }),
}));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));
// Like the real Combobox, `disabled` reaches the input.
vi.mock("@/common/components/ledger-comboboxes", () => {
  const comboboxAs = (label: string) =>
    function Combobox({
      value,
      onValueChange,
      disabled,
    }: {
      value: string;
      onValueChange: (value: string) => void;
      disabled?: boolean;
    }) {
      return (
        <input
          aria-label={label}
          value={value}
          disabled={disabled}
          onChange={(event) => onValueChange(event.target.value)}
        />
      );
    };
  return {
    AccountCombobox: comboboxAs("account"),
    SourceFileCombobox: comboboxAs("file"),
  };
});

const SOURCE = "Assets:Checking";
const SUGGESTED = "Expenses:Suggested";
const staged = (name: string) => ({
  __typename: "PlaidTransactionType",
  id: `ptxn_${name}`,
  plaidAccountId: "pacc_1",
  transactionId: `plaid_${name}`,
  date: "2026-12-04",
  amount: "4.50",
  merchantName: name,
  name,
  isPending: false,
  accountName: "Checking",
  institutionName: "Home Bank",
  ledgerAccount: SOURCE,
});
const refusal = (code: string) => ({
  data: null,
  errors: [
    new GraphQLError("The server's own words", { extensions: { code } }),
  ],
});

/** The rows the server lists. A write that it takes removes the rows sent. */
let rows: string[];
let signedOut: boolean;
/** The writes under way; each waits for its answer. */
let writes: ((answer: "taken" | "refused") => void)[];
let client: ApolloClient;

beforeEach(async () => {
  rows = ["Cafe", "Grocer"];
  signedOut = false;
  writes = [];
  const reads: Record<string, () => object> = {
    GetPlaidItems: () => ({
      getPlaidItems: [
        {
          __typename: "PlaidItemType",
          id: "pitem_1",
          institutionName: "Home Bank",
          status: "active",
          errorMessage: null,
          createdAt: "2026-10-15T00:00:00Z",
          lastSync: null,
        },
      ],
    }),
    GetPlaidAccountsForLedger: () => ({ getPlaidAccountsForLedger: [] }),
    GetUnsyncedPlaidTransactions: () => ({
      getUnsyncedPlaidTransactions: rows.map(staged),
    }),
    SuggestPlaidTransactionCategories: () => ({
      suggestPlaidTransactionCategories: rows.map((name, rowIndex) => ({
        __typename: "CategorySuggestion",
        rowIndex,
        transactionId: `plaid_${name}`,
        targetAccount: SUGGESTED,
        confidence: 0.9,
        reasoning: null,
      })),
    }),
    SyncPlaidTransactions: () => ({
      syncPlaidTransactions: {
        __typename: "PlaidSyncResult",
        success: true,
        transactionsFetched: 0,
        transactionsAdded: 0,
        message: null,
      },
    }),
  };
  const server = new ApolloLink(
    ({ operationName, variables }) =>
      new Observable((observer) => {
        const reply = (value: object) => {
          observer.next(value);
          observer.complete();
        };
        const take = (ids: string[], data: object) =>
          writes.push((answer) => {
            if (answer === "refused") {
              reply(refusal("INTERNAL_SERVER_ERROR"));
              return;
            }
            rows = rows.filter((name) => !ids.includes(`plaid_${name}`));
            reply({ data });
          });
        if (signedOut) reply(refusal("UNAUTHENTICATED"));
        else if (operationName === "SubmitPlaidTransactionsToLedger") {
          const sent = variables.transactions as { transactionId: string }[];
          take(
            sent.map(({ transactionId }) => transactionId),
            {
              submitPlaidTransactionsToLedger: {
                __typename: "PlaidSubmitResult",
                success: true,
                addedCount: sent.length,
                message: null,
              },
            },
          );
        } else if (operationName === "DeletePlaidTransactions") {
          const ids = variables.transactionIds as string[];
          take(ids, {
            deletePlaidTransactions: {
              __typename: "PlaidDeleteResult",
              success: true,
              deletedCount: ids.length,
              message: null,
            },
          });
        } else reply({ data: reads[operationName]() });
      }),
  );
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
  });
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/link",
      component: PlaidSettingsPage,
    },
    "/ledger/alice/books/link",
    (router) => <ApolloProvider client={client}>{router}</ApolloProvider>,
  );
  await screen.findByText("Cafe");
});
afterEach(() => {
  client.stop();
  toasts.length = 0;
  hardNavigate.mockClear();
});

const row = (name: string) =>
  within(screen.getByText(name).closest<HTMLElement>("tr")!);
const tick = (name: string) => fireEvent.click(row(name).getByRole("checkbox"));
/** A row's pickers: the account it comes from, then the one it goes to. */
const pickers = (name: string) =>
  row(name).getAllByLabelText<HTMLInputElement>("account");
const chooseSource = (name: string, value: string) =>
  fireEvent.change(pickers(name)[0], { target: { value } });
const chooseTarget = (name: string, value: string) =>
  fireEvent.change(pickers(name)[1], { target: { value } });
const press = (name: string | RegExp) =>
  act(async () => fireEvent.click(screen.getByRole("button", { name })));
const aiFill = async () => {
  await press(/AI Fill/);
  await waitFor(() => expect(pickers("Cafe")[1]).toHaveValue(SUGGESTED));
};
/** The rows on screen, each with its source and target. */
const table = () =>
  Object.fromEntries(
    screen
      .getAllByRole("checkbox", { name: /select transaction/i })
      .map((box) => {
        const inputs = within(box.closest("tr")!).getAllByLabelText("account");
        const name = box
          .getAttribute("aria-label")!
          .replace("Select transaction ", "");
        return [name, inputs.map((input) => (input as HTMLInputElement).value)];
      }),
  );
const submit = async () => {
  await press("Submit");
  expect(writes).toHaveLength(1);
};
const confirmDelete = async () => {
  await press("Delete");
  const dialog = await screen.findByRole("alertdialog");
  await act(async () =>
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" })),
  );
};
const remove = async () => {
  await confirmDelete();
  expect(writes).toHaveLength(1);
};
const settle = (answer: Parameters<(typeof writes)[number]>[0]) =>
  act(async () => writes.shift()!(answer));

const question = () =>
  screen.findByRole("dialog", { name: "Discard what you typed?" });
const answer = async (name: "Keep editing" | "Discard") => {
  fireEvent.click(within(await question()).getByRole("button", { name }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const expectJournal = async () =>
  expect(
    await screen.findByRole("heading", { name: "Journal" }),
  ).toBeInTheDocument();
/** Presses Back, which must leave for Journal without a question. */
const expectLeavesAtOnce = async () => {
  expect(reloadIsWarned()).toBe(false);
  pressBack();
  await expectJournal();
  expect(screen.queryByRole("dialog")).toBeNull();
};
/** Presses Back, which must ask, and keep the page until Discard. */
const expectAsks = async () => {
  const before = table();
  expect(reloadIsWarned()).toBe(true);
  pressBack();
  await answer("Keep editing");
  expect(table()).toEqual(before);

  pressBack();
  await answer("Discard");
  await expectJournal();
};

describe("leaving asks first about", () => {
  it.each<[string, () => void | Promise<void>, string[]]>([
    [
      "a target account",
      () => chooseTarget("Cafe", "Expenses:Food"),
      [SOURCE, "Expenses:Food"],
    ],
    [
      "a source account",
      () => chooseSource("Cafe", "Assets:Joint"),
      ["Assets:Joint", ""],
    ],
    [
      "a target of Set for selected",
      async () => {
        await press(/set for selected/i);
        const panel = within(await screen.findByRole("dialog"));
        fireEvent.change(panel.getByLabelText("account"), {
          target: { value: "Expenses:Food" },
        });
        fireEvent.click(panel.getByRole("button", { name: "Apply" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      },
      [SOURCE, "Expenses:Food"],
    ],
    [
      "a suggestion that was changed",
      async () => {
        await aiFill();
        chooseTarget("Cafe", "Expenses:Food");
      },
      [SOURCE, "Expenses:Food"],
    ],
    [
      "an account whose row was unticked since",
      () => {
        chooseTarget("Cafe", "Expenses:Food");
        tick("Cafe");
      },
      [SOURCE, "Expenses:Food"],
    ],
  ])("%s", async (_, choose, held) => {
    tick("Cafe");
    await choose();
    expect(table().Cafe).toEqual(held);
    await expectAsks();
  });
});

describe("leaving asks nothing", () => {
  it.each<[string, () => void | Promise<void>]>([
    ["when nothing was touched", () => {}],
    ["about ticked rows alone", () => void ["Cafe", "Grocer"].forEach(tick)],
    [
      "about unchanged suggestions",
      async () => {
        tick("Cafe");
        await aiFill();
      },
    ],
    [
      "about accounts that were put back",
      async () => {
        tick("Cafe");
        await aiFill();
        chooseTarget("Cafe", "Expenses:Food");
        chooseTarget("Cafe", SUGGESTED);
        chooseSource("Cafe", "Assets:Joint");
        chooseSource("Cafe", SOURCE);
        tick("Grocer");
        chooseTarget("Grocer", "Expenses:Food");
        chooseTarget("Grocer", "");
      },
    ],
    [
      "about the target file and a search",
      () => {
        fireEvent.change(screen.getByLabelText("file"), {
          target: { value: "2026.bean" },
        });
        fireEvent.change(screen.getByRole("searchbox"), {
          target: { value: "Cafe" },
        });
      },
    ],
    [
      "about a row that left the list",
      async () => {
        tick("Cafe");
        chooseTarget("Cafe", "Expenses:Food");
        rows = ["Grocer"];
        await press("Sync");
        await waitFor(() => expect(screen.queryByText("Cafe")).toBeNull());
      },
    ],
  ])("%s", async (_, touch) => {
    await touch();
    await expectLeavesAtOnce();
  });
});

describe.each([
  ["Submit", submit],
  ["Delete", remove],
])("after %s", (_, write) => {
  it("asks nothing about the rows it took", async () => {
    tick("Cafe");
    chooseTarget("Cafe", "Expenses:Food");
    chooseSource("Cafe", "Assets:Joint");
    await write();
    await settle("taken");
    await waitFor(() => expect(table()).toEqual({ Grocer: [SOURCE, ""] }));
    await expectLeavesAtOnce();
  });

  it("keeps the accounts of the other rows, and asks about them", async () => {
    tick("Cafe");
    chooseTarget("Cafe", "Expenses:Food");
    tick("Grocer");
    chooseSource("Grocer", "Assets:Joint");
    chooseTarget("Grocer", "Expenses:Groceries");
    tick("Grocer");
    await write();
    await settle("taken");
    await waitFor(() =>
      expect(table()).toEqual({
        Grocer: ["Assets:Joint", "Expenses:Groceries"],
      }),
    );
    await expectAsks();
  });
});

describe("leaving while a Submit is under way", () => {
  it("waits for a refusal, whose accounts it then asks about", async () => {
    tick("Cafe");
    chooseTarget("Cafe", "Expenses:Food");
    await submit();
    expect(reloadIsWarned()).toBe(true);
    pressBack();
    // Long enough for Back to have left, or asked.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByRole("heading", { name: "Journal" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    await settle("refused");
    expect(screen.getByText("Submission Failed")).toBeInTheDocument();
    await expectAsks();
  });

  it("goes at once when only suggestions were sent", async () => {
    tick("Cafe");
    await aiFill();
    await submit();
    await expectLeavesAtOnce();
  });
});

/** With something to lose, the page stays and asks the reader to sign in, as
 * the dashboard's other drafts do. */
describe("a session that has ended", () => {
  it.each([
    ["Submit", () => press("Submit")],
    ["Delete", confirmDelete],
    ["AI Fill", () => press(/AI Fill/)],
    ["Sync", () => press("Sync")],
  ])("keeps the accounts at %s, and says so once", async (_, start) => {
    tick("Cafe");
    chooseTarget("Cafe", "Expenses:Food");
    signedOut = true;
    await start();

    // Not hidden behind the Delete confirmation.
    expect(
      await screen.findByRole("link", { name: "Sign In" }),
    ).toBeInTheDocument();
    expect(table().Cafe).toEqual([SOURCE, "Expenses:Food"]);
    expect(screen.queryByText("Submission Failed")).toBeNull();
    expect(toasts).toEqual([]);
    expect(hardNavigate).not.toHaveBeenCalled();

    // Back from signing in, in another tab.
    signedOut = false;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Sign In" })).toBeNull(),
    );
    expect(table().Cafe).toEqual([SOURCE, "Expenses:Food"]);
    await submit();
  });
});
