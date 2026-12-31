import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ServerError } from "@apollo/client/errors";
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
import { registerProtectedDraft } from "@/common/lib/auth/draft-session";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import {
  REFRESHED,
  UNTOUCHED,
  refreshAfterSeed,
  seedReadsBeforeWrite,
} from "@/test/ledger-write-refresh";
import { pressBack, renderAfterJournal } from "@/test/render-after-journal";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/712, with the real page, hooks and router on a stand-in server.
 * A Submit or Delete that was refused after the reader had left Bank Sync said
 * nothing, and one whose answer was lost read as refused.
 */

// The real catalogs, so a count reads in its plural form.
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

const { toast, hardNavigate } = vi.hoisted(() => ({
  toast: { error: vi.fn(), success: vi.fn() },
  hardNavigate: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({ hardNavigate }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({ value }: { value: string }) => (
    <input aria-label="account" value={value} readOnly />
  ),
  SourceFileCombobox: () => null,
}));

const LEDGER_ID = "alice/books";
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
  ledgerAccount: "Assets:Checking",
});

type Answer = object | Error;
const refused = (code: string, message = "The server's own words"): Answer => ({
  data: null,
  errors: [new GraphQLError(message, { extensions: { code } })],
});
const TAKEN: Record<string, Answer> = {
  Submit: {
    data: {
      submitPlaidTransactionsToLedger: {
        __typename: "PlaidSubmitResult",
        success: true,
        addedCount: 2,
        message: null,
      },
    },
  },
  Delete: {
    data: {
      deletePlaidTransactions: {
        __typename: "PlaidDeleteResult",
        success: true,
        deletedCount: 2,
        message: null,
      },
    },
  },
};
/** Each leaves it open whether the ledger was written. */
const LOST: [string, Answer][] = [
  ["a dropped connection", new TypeError("Failed to fetch")],
  [
    "a 504",
    new ServerError("status 504", {
      response: new Response(null, { status: 504 }),
      bodyText: "<html></html>",
    }),
  ],
  ["SERVICE_UNAVAILABLE", refused("SERVICE_UNAVAILABLE")],
  ["INTERNAL_SERVER_ERROR", refused("INTERNAL_SERVER_ERROR")],
];

/** The rows the server lists. */
let rows: string[];
/** The writes under way; each waits for its answer. */
let writes: ((answer: Answer) => void)[];
let client: ApolloClient;
let router: Awaited<ReturnType<typeof renderAfterJournal>>;

beforeEach(async () => {
  rows = ["Cafe", "Grocer"];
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
        targetAccount: "Expenses:Suggested",
        confidence: 0.9,
        reasoning: null,
      })),
    }),
  };
  const server = new ApolloLink(
    ({ operationName }) =>
      new Observable((observer) => {
        const answer = (value: Answer) => {
          if (value instanceof Error) {
            observer.error(value);
            return;
          }
          observer.next(value);
          observer.complete();
        };
        if (operationName in reads) answer({ data: reads[operationName]() });
        else writes.push(answer);
      }),
  );
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
  });
  router = await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/link",
      component: PlaidSettingsPage,
    },
    `/ledger/${LEDGER_ID}/link`,
    (page) => (
      <ApolloProvider client={client}>
        <LocalizationProvider localization={createLocalization()}>
          {page}
        </LocalizationProvider>
      </ApolloProvider>
    ),
  );
  await screen.findByText("Cafe");
});
afterEach(() => {
  client.stop();
  vi.clearAllMocks();
});

const press = (name: string | RegExp, within_ = within(document.body)) =>
  act(async () => fireEvent.click(within_.getByRole("button", { name })));
/** Sends every row, with suggested accounts only, which leaving does not ask
 * about. */
const START: Record<string, () => Promise<void>> = {
  Submit: async () => {
    fireEvent.click(screen.getByRole("checkbox", { name: /select all/i }));
    await press(/AI Fill/);
    await waitFor(() =>
      expect(screen.getAllByDisplayValue("Expenses:Suggested")).toHaveLength(2),
    );
    await press("Submit");
    toast.success.mockClear();
  },
  Delete: async () => {
    fireEvent.click(screen.getByRole("checkbox", { name: /select all/i }));
    await press("Delete");
    await press("Delete", within(await screen.findByRole("alertdialog")));
  },
};
const start = async (write: string) => {
  await START[write]();
  expect(writes).toHaveLength(1);
};
const leave = async () => {
  pressBack();
  expect(
    await screen.findByRole("heading", { name: "Journal" }),
  ).toBeInTheDocument();
};
const settle = (answer: Answer) =>
  act(async () => {
    writes.shift()!(answer);
    // Long enough for the list to be read again.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
/** The only toast there was, as the reader sees it: on one line. */
const onlyToast = (kind: keyof typeof toast) => {
  expect([toast.error, toast.success].flatMap((t) => t.mock.calls)).toEqual(
    toast[kind].mock.calls,
  );
  expect(toast[kind]).toHaveBeenCalledTimes(1);
  return (toast[kind].mock.calls[0][0] as string).replaceAll("\n", " ");
};

const SAYS = {
  Submit: {
    title: "Submission Failed",
    open: "The submission may have gone through anyway, so check the Journal before submitting again.",
    done: "Transactions Submitted: 2 transactions added to your ledger.",
    booked: ["already synced to ledger", "are already in your ledger, perhaps"],
  },
  Delete: {
    title: "Deletion Failed",
    open: "The deletion may have gone through anyway. It is safe to delete again.",
    done: "Transactions Deleted: 2 transactions removed from this list.",
    booked: [
      "already synced to ledger and cannot be deleted",
      "are already in your ledger, so they can't be deleted",
    ],
  },
};

describe.each(["Submit", "Delete"] as const)("a %s", (write) => {
  const { title, open, done, booked } = SAYS[write];
  const [server, page] = booked;
  const bookedRefusal = refused(
    "BAD_USER_INPUT",
    `Transactions "plaid_Cafe", "plaid_Grocer" ${server}`,
  );
  const bookedText = `Cafe (Dec 4, 2026) and Grocer (Dec 4, 2026) ${page}`;

  it("refused after the page was left says so in one toast, which leads back", async () => {
    await start(write);
    await leave();
    await settle(bookedRefusal);

    const says = onlyToast("error");
    expect(says).toContain(`${title}: ${bookedText}`);
    expect(says).not.toContain(open);

    const { action } = toast.error.mock.calls[0][1];
    expect(action.label).toBe("Bank Sync");
    await act(async () => action.onClick());
    expect(router.state.location.pathname).toBe(`/ledger/${LEDGER_ID}/link`);
    expect(await screen.findByText("Cafe")).toBeInTheDocument();
  });

  it("refused on the page says so there, without a toast", async () => {
    await start(write);
    await settle(bookedRefusal);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(title);
    expect(alert).toHaveTextContent(bookedText);
    expect(alert).not.toHaveTextContent(open);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("refused for a row that is gone does not speak of selections that are gone too", async () => {
    await start(write);
    await leave();
    rows = ["Cafe"];
    await settle(
      refused(
        "BAD_USER_INPUT",
        'Some transactions not found in database: "plaid_Grocer"',
      ),
    );

    const says = onlyToast("error");
    expect(says).toContain(
      `${title}: Grocer (Dec 4, 2026) is no longer in this list.`,
    );
    expect(says).not.toMatch(/selections/);
  });

  it("refused after the reader came back is said by a toast, not by the new page", async () => {
    await start(write);
    await leave();
    await act(async () => window.history.forward());
    await screen.findByText("Cafe");
    await settle(bookedRefusal);

    expect(onlyToast("error")).toContain(bookedText);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // The notice of a draft on the new page only asks to sign in.
  it("refused since the session ended is said over another page's draft", async () => {
    await start(write);
    await leave();
    const release = registerProtectedDraft();
    await settle(refused("UNAUTHENTICATED"));
    release();

    expect(onlyToast("error")).toBe(`${title}: Please sign in to continue.`);
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it("taken after the page was left is announced once", async () => {
    await start(write);
    await leave();
    await settle(TAKEN[write]);

    expect(onlyToast("success")).toBe(done);
  });

  describe.each(LOST)("whose answer was lost to %s", (_, lost) => {
    it("may have been made, says the toast after the page was left", async () => {
      await start(write);
      await leave();
      const clears = seedReadsBeforeWrite(client, LEDGER_ID);
      await settle(lost);

      const says = onlyToast("error");
      expect(says).toMatch(new RegExp(`^${title}: `));
      expect(says).toContain(open);
      // The Journal that it sends the reader to is read again.
      expect(refreshAfterSeed(client, clears)).toEqual(
        write === "Submit" ? REFRESHED : UNTOUCHED,
      );
    });

    it("may have been made, says the page, without a toast", async () => {
      await start(write);
      await settle(lost);

      expect(await screen.findByRole("alert")).toHaveTextContent(open);
      expect(toast.error).not.toHaveBeenCalled();
    });
  });
});
