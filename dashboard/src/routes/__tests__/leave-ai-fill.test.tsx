/**
 * Leaving Bank Sync while AI Fill ran lost the suggestions without a question
 * and then reported a failure. Back to Preview did the same to Smart Import's
 * without a word, and its button lost the keyboard focus (w31-routine/746). The
 * real pages, hooks, session link and router run here on a stand-in server,
 * which counts the requests; no model is asked.
 */
import {
  ApolloClient,
  ApolloLink,
  gql,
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
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import ImportPage from "@/features/importer/pages/import-page";
import { AI_CATEGORIZATION_BATCH_SIZE } from "@/features/importer/utils/categorize-in-batches";
import { PlaidSettingsPage } from "@/features/plaid/pages/plaid-settings";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";

const { toast, hardNavigate } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  hardNavigate: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({ hardNavigate }));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({}),
}));
vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => true,
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({
    authStatus: "signed-in",
    isAdmin: true,
    canWrite: true,
  }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: (props: {
    placeholder?: string;
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      aria-label={props.placeholder}
      value={props.value}
      onChange={(event) => props.onValueChange(event.target.value)}
    />
  ),
  CurrencyCombobox: () => null,
  SourceFileCombobox: () => null,
}));
// More rows than one request takes are parsed and sent, and two of them shown:
// a full page of 100 brought those tests near the time limit in CI.
vi.mock("@/features/importer/lib/row-pages", async (original) => ({
  ...(await original<object>()),
  ROWS_PER_PAGE: 2,
}));

type Answer = { data: object | null; errors?: GraphQLError[] };
const refused = (code = "INTERNAL_SERVER_ERROR"): Answer => ({
  data: null,
  errors: [new GraphQLError("The server's words", { extensions: { code } })],
});

/** Another request of the page, which finds the session ended. */
const PROBE = gql`
  query Probe {
    probe
  }
`;
const ROWS = ["Cafe", "Grocer"];
/** What the pages read by themselves, answered at once. */
const READS: Record<string, object> = {
  GetPlaidItems: {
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
  },
  GetPlaidAccountsForLedger: { getPlaidAccountsForLedger: [] },
  GetUnsyncedPlaidTransactions: {
    getUnsyncedPlaidTransactions: ROWS.map((name) => ({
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
    })),
  },
};

/** Every other request waits for its answer. */
let waiting: { name: string; answer: (value: Answer) => void }[];
let asked: string[];
let client: ApolloClient;
const times = (name: string) => asked.filter((each) => each === name).length;

beforeEach(() => {
  waiting = [];
  asked = [];
  const server = new ApolloLink(
    ({ operationName }) =>
      new Observable((observer) => {
        const answer = (value: Answer) => {
          observer.next(value);
          observer.complete();
        };
        asked.push(operationName!);
        const read = READS[operationName!];
        if (read) answer({ data: read });
        else waiting.push({ name: operationName!, answer });
      }),
  );
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  client.stop();
  vi.restoreAllMocks();
  toast.success.mockReset();
  toast.error.mockReset();
  hardNavigate.mockReset();
});

/** Answers a request that waits, also one whose page has gone. */
const answer = async (name: string, value: Answer) => {
  await waitFor(() => expect(waiting.map((w) => w.name)).toContain(name));
  await act(async () => {
    const index = waiting.findIndex((each) => each.name === name);
    waiting.splice(index, 1)[0].answer(value);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** As with the keyboard. A locked button loses the focus in a browser, and
 * jsdom lets go only of what is removed. */
const press = async (name: string | RegExp) => {
  const pressed = button(name);
  pressed.focus();
  await act(async () => fireEvent.click(pressed));
  if (!pressed.matches(":disabled")) return;
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  field.remove();
  expect(document.body).toHaveFocus();
};
const open = (page: string, Page: () => React.ReactNode) =>
  renderAfterJournal(
    {
      path: `/ledger/$ledgerOwner/$ledgerName/${page}`,
      component: () => (
        <main id={MAIN_CONTENT_ID} tabIndex={-1}>
          <Page />
        </main>
      ),
    },
    `/ledger/alice/books/${page}`,
    (shown) => <ApolloProvider client={client}>{shown}</ApolloProvider>,
  );
/** The one question, in 725's words. */
const question = async () => {
  const asks = await screen.findByRole("dialog", {
    name: "Leave while AI is working?",
  });
  expect(asks).toHaveAccessibleDescription(
    /the result is lost.*uses AI tokens again/,
  );
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
};
const back = async () => {
  pressBack();
  await question();
};
const stay = async () => {
  await press("Stay");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const onJournal = () => screen.findByRole("heading", { name: "Journal" });
const expectNothingSaid = () => {
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
};
const SUGGESTED = "Expenses:Food";
const CHOSEN = "Expenses:Mine";
const inputs = (label: string) =>
  screen.getAllByLabelText<HTMLInputElement>(label);

const BANK_SYNC = {
  page: "link",
  component: PlaidSettingsPage,
  asks: "SuggestPlaidTransactionCategories",
  start: async () => {
    await screen.findByText("Cafe");
  },
  suggestions: (): Answer => ({
    data: {
      suggestPlaidTransactionCategories: ROWS.map((name, rowIndex) => ({
        __typename: "CategorySuggestion",
        rowIndex,
        transactionId: `plaid_${name}`,
        targetAccount: SUGGESTED,
        confidence: 0.9,
        reasoning: null,
      })),
    },
  }),
  /** Each row has its source first. */
  targets: () =>
    inputs("Select account...").filter((_, position) => position % 2 === 1),
};
const csv = (rowCount: number) =>
  new File(
    [
      [
        "Date,Payee,Description,Amount",
        ...Array.from(
          { length: rowCount },
          (_, index) => `2026-08-01,Cafe ${index},Coffee,-${index + 1}.50`,
        ),
        "",
      ].join("\n"),
    ],
    "bank.csv",
  );
const configure = async (rowCount = 2) => {
  await waitFor(() =>
    expect(document.querySelector('input[type="file"]')).toBeEnabled(),
  );
  await act(async () =>
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [csv(rowCount)] },
    }),
  );
  await screen.findByRole("button", { name: "Continue to Configure" });
  await press("Continue to Configure");
};
const SMART_IMPORT = {
  page: "import",
  component: ImportPage,
  asks: "SuggestTransactionCategories",
  start: () => configure(),
  suggestions: (rows = [0, 1]): Answer => ({
    data: {
      suggestTransactionCategories: rows.map((rowIndex) => ({
        __typename: "TransactionCategorySuggestion",
        rowIndex,
        targetAccount: SUGGESTED,
        confidence: 0.9,
        reasoning: null,
        source: "ai",
      })),
    },
  }),
  targets: () => inputs("Select account..."),
};

describe.each([
  ["Bank Sync", BANK_SYNC],
  ["Smart Import", SMART_IMPORT],
])("AI Fill on %s", (_, kind) => {
  const fill = async (time = 1) => {
    await press("AI Fill");
    await waitFor(() => expect(times(kind.asks)).toBe(time));
  };
  const begin = async () => {
    const router = await open(kind.page, kind.component);
    await kind.start();
    expect(reloadIsWarned()).toBe(false);
    await fill();
    return router;
  };
  const targets = () => kind.targets().map((input) => input.value);
  const choose = () =>
    fireEvent.change(kind.targets()[0], { target: { value: CHOSEN } });

  it("asks before it is left, and Stay brings the suggestions", async () => {
    await begin();
    expect(reloadIsWarned()).toBe(true);
    await back();
    await stay();
    await answer(kind.asks, kind.suggestions());
    expect(targets()).toEqual([SUGGESTED, SUGGESTED]);
    expect(toast.success).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
    expect(times(kind.asks)).toBe(1);
  });

  it("says nothing once the page was left, and asks AI again only when told to", async () => {
    const router = await begin();
    await back();
    await press("Leave page");
    await onJournal();
    expect(reloadIsWarned()).toBe(false);
    await answer(kind.asks, kind.suggestions());
    expectNothingSaid();
    expect(times(kind.asks)).toBe(1);

    await act(() =>
      router.navigate({ to: `/ledger/alice/books/${kind.page}` as "/" }),
    );
    await kind.start();
    expect(times(kind.asks)).toBe(1);
    await fill(2);
    await answer(kind.asks, kind.suggestions());
    expect(targets()).toEqual([SUGGESTED, SUGGESTED]);
    expect(times(kind.asks)).toBe(2);
  });

  it.each([
    ["it fails", refused()],
    ["it ends", kind.suggestions()],
  ])(
    "says nothing when %s while the next page is still loading",
    async (_end, value) => {
      const router = await begin();
      let load = () => {};
      router.routesByPath[
        "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
      ].options.loader = () => new Promise<void>((resolve) => (load = resolve));
      act(
        () =>
          void router.navigate({
            to: "/ledger/alice/books/files/tree/main/" as "/",
          }),
      );
      await question();
      await press("Leave page");
      await answer(kind.asks, value);
      expect(button("AI Fill")).toBeInTheDocument();
      await act(async () => load());
      await screen.findByRole("heading", { name: "Files" });
      expectNothingSaid();
    },
  );

  it.each([
    ["after Stay", "Stay", 1],
    ["not after Leave page", "Leave page", 0],
  ])(
    "reports a failure behind the question %s",
    async (_when, reply, reports) => {
      await begin();
      await back();
      await answer(kind.asks, refused());
      expectNothingSaid();
      await press(reply);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(reports));
      expect(times(kind.asks)).toBe(1);
    },
  );

  it("asks one question when the user has chosen accounts too", async () => {
    await begin();
    choose();
    await back();
    await stay();
    expect(targets()).toEqual([CHOSEN, ""]);
    await back();
    await press("Leave page");
    await onJournal();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes to sign in when it was refused because the session has ended", async () => {
    await begin();
    await answer(kind.asks, refused("UNAUTHENTICATED"));
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledOnce());
  });

  it("keeps the page then when the user has chosen accounts, and says so once", async () => {
    await begin();
    choose();
    const other = client.query({ query: PROBE }).catch(() => {});
    await answer("Probe", refused("UNAUTHENTICATED"));
    await other;
    expect(screen.getAllByText(/signed out/)).toHaveLength(1);

    await answer(kind.asks, refused("UNAUTHENTICATED"));
    expect(screen.getAllByText(/signed out/)).toHaveLength(1);
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(targets()).toEqual([CHOSEN, ""]);
  });

  describe("the focus", () => {
    it.each([
      ["the suggestions are there", kind.suggestions()],
      ["it was refused", refused()],
    ])("is on its button again when %s", async (_end, value) => {
      await begin();
      await answer(kind.asks, value);
      await waitFor(() => expect(button("AI Fill")).toHaveFocus());
    });

    it("is on its button also after Stay", async () => {
      await begin();
      await back();
      await stay();
      await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
      await answer(kind.asks, kind.suggestions());
      await waitFor(() => expect(button("AI Fill")).toHaveFocus());
    });

    it("stays where the user has gone meanwhile", async () => {
      await begin();
      const search = screen.getByRole("searchbox");
      search.focus();
      await answer(kind.asks, kind.suggestions());
      await waitFor(() => expect(button("AI Fill")).toBeEnabled());
      expect(search).toHaveFocus();
    });
  });
});

it("holds Bank Sync without a question while chosen accounts are submitted", async () => {
  await open(BANK_SYNC.page, BANK_SYNC.component);
  await BANK_SYNC.start();
  fireEvent.click(
    within(screen.getByText("Cafe").closest("tr")!).getByRole("checkbox"),
  );
  fireEvent.change(BANK_SYNC.targets()[0], { target: { value: CHOSEN } });
  await press("AI Fill");
  await press("Submit");
  const go = vi.spyOn(window.history, "go");
  pressBack();
  await waitFor(() => expect(go).toHaveBeenCalledWith(1));
  expect(screen.queryByRole("dialog")).toBeNull();

  // The accounts come back, and AI Fill still runs.
  await answer("SubmitPlaidTransactionsToLedger", refused());
  await back();
});

it("ends AI Fill also when the next page is Bank Sync of another ledger", async () => {
  const router = await open(BANK_SYNC.page, BANK_SYNC.component);
  const goTo = (ledger: string) =>
    act(
      () => void router.navigate({ to: `/ledger/alice/${ledger}/link` as "/" }),
    );
  const isAt = (ledger: string) =>
    waitFor(() => expect(router.state.location.pathname).toContain(ledger));
  // Both lists are in the cache, so neither page shows a loading view.
  await BANK_SYNC.start();
  for (const ledger of ["work", "books"]) {
    goTo(ledger);
    await isAt(ledger);
    await BANK_SYNC.start();
  }
  await press("AI Fill");
  goTo("work");
  await question();
  await press("Leave page");
  await isAt("work");
  await waitFor(() => expect(button("AI Fill")).toBeEnabled());
  expect(reloadIsWarned()).toBe(false);
  await answer(BANK_SYNC.asks, BANK_SYNC.suggestions());
  expect(BANK_SYNC.targets().map((input) => input.value)).toEqual(["", ""]);
  expectNothingSaid();
});

describe("Back to Preview while AI Fill runs", () => {
  const { asks, suggestions, targets: cells } = SMART_IMPORT;
  const targets = () => cells().map((input) => input.value);
  const onPreview = () =>
    screen.findByRole("button", { name: "Continue to Configure" });
  const begin = async (rowCount?: number) => {
    await open("import", ImportPage);
    await configure(rowCount);
    await press("AI Fill");
    await waitFor(() => expect(times(asks)).toBe(1));
  };
  const stepBack = async () => {
    await press("Back");
    await question();
  };

  it("asks, and Stay brings the suggestions", async () => {
    await begin();
    await stepBack();
    await stay();
    expect(button("Back")).toHaveFocus();
    await answer(asks, suggestions());
    expect(targets()).toEqual([SUGGESTED, SUGGESTED]);
    expect(button("Back")).toHaveFocus();
    expect(times(asks)).toBe(1);

    // With nothing to lose it goes back at once.
    await press("Back");
    await onPreview();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes back with Leave page, says nothing, and keeps the chosen accounts", async () => {
    await begin();
    fireEvent.change(cells()[0], { target: { value: CHOSEN } });
    await stepBack();
    await press("Leave page");
    await onPreview();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Preview Imported Data" }),
    ).toHaveFocus();
    await answer(asks, suggestions());

    await press("Continue to Configure");
    expect(targets()).toEqual([CHOSEN, ""]);
    expectNothingSaid();
    expect(times(asks)).toBe(1);

    await press("AI Fill");
    await answer(asks, suggestions([1]));
    await waitFor(() => expect(targets()).toEqual([CHOSEN, SUGGESTED]));
    expect(times(asks)).toBe(2);
  });

  it("finds the suggestions on return when they came behind the question", async () => {
    await begin();
    await stepBack();
    await answer(asks, suggestions());
    await press("Leave page");
    await onPreview();
    await press("Continue to Configure");
    expect(targets()).toEqual([SUGGESTED, SUGGESTED]);
    expect(times(asks)).toBe(1);
  });

  it.each([
    ["Stay", 2],
    ["Leave page", 1],
  ])(
    "waits with the next request of a long file, after %s %i in all",
    async (reply, requests) => {
      await begin(AI_CATEGORIZATION_BATCH_SIZE + 1);
      await stepBack();
      await answer(
        asks,
        suggestions(
          Array.from({ length: AI_CATEGORIZATION_BATCH_SIZE }, (_, i) => i),
        ),
      );
      expect(times(asks)).toBe(1);
      await press(reply);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(times(asks)).toBe(requests));
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it("asks one question when the browser's Back follows, and leaves the page", async () => {
    await begin();
    await stepBack();
    pressBack();
    await waitFor(() =>
      expect(window.location.pathname).toBe("/ledger/alice/books/journal"),
    );
    await question();
    await press("Leave page");
    await onJournal();
    expect(screen.queryByRole("dialog")).toBeNull();
    expectNothingSaid();
  });
});
