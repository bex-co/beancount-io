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
import { PlaidConnectionsPage } from "../plaid-connections";

/**
 * w31-routine/697, with the real page, hooks and router on a stand-in server.
 * A changed account mapping on Manage Banks was thrown away without a question
 * by Edit on another account and by leaving the page, and a save that was
 * refused after the reader opened another account lost its draft.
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
    OperatingCurrencyCombobox: comboboxAs("unit"),
  };
});

const bank = (institutionName: string) => ({
  __typename: "PlaidItemType",
  id: `pitem_${institutionName}`,
  institutionName,
  status: "active",
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
});
const account = (accountName: string, ledgerAccount: string | null) => ({
  __typename: "PlaidAccountType",
  id: `pacc_${accountName}`,
  accountName,
  accountType: "depository",
  mask: null,
  ledgerAccount,
  currency: "USD",
  enabled: true,
});
/** The accounts of each bank. Travel has no account in the ledger yet. */
const ACCOUNTS: Record<string, ReturnType<typeof account>[]> = {
  "pitem_Home Bank": [
    account("Checking", "Assets:Checking"),
    account("Savings", "Assets:Savings"),
    account("Travel", null),
  ],
  "pitem_Card Bank": [account("Card", "Liabilities:Card")],
};
/** Who is signed in when the page asks. */
const ALICE = {
  __typename: "UserProfileResponse",
  id: "alice-id",
  username: "alice",
  email: "alice@example.test",
  firstName: "Alice",
  lastName: null,
  locale: "en",
  defaultCurrency: "USD",
  emailReportStatus: null,
  tier: "FREE",
  hasEverSubscribed: false,
  limits: null,
};
const refusal = (code: string) => ({
  data: null,
  errors: [
    new GraphQLError("The server's own words", { extensions: { code } }),
  ],
});

/** The saves under way; each waits for its answer. */
let writes: ((answer: "saved" | "refused" | "signed out") => void)[];
let client: ApolloClient;

beforeEach(async () => {
  writes = [];
  const server = new ApolloLink(
    ({ operationName, variables }) =>
      new Observable((observer) => {
        const reply = (value: object) => {
          observer.next(value);
          observer.complete();
        };
        if (operationName === "GetPlaidItems") {
          reply({
            data: { getPlaidItems: [bank("Home Bank"), bank("Card Bank")] },
          });
        } else if (operationName === "GetPlaidAccounts") {
          reply({
            data: { getPlaidAccounts: ACCOUNTS[variables.itemId as string] },
          });
        } else if (operationName === "SuggestPlaidAccountMapping") {
          reply({
            data: {
              suggestPlaidAccountMapping: [
                {
                  __typename: "PlaidAccountMappingSuggestionType",
                  accountId: "pacc_Travel",
                  suggestedAccount: "Assets:Travel",
                  confidence: 0.9,
                  reasoning: null,
                },
              ],
            },
          });
        } else if (operationName === "UpdatePlaidAccountMapping") {
          writes.push((answer) =>
            reply(
              answer === "saved"
                ? { data: { updatePlaidAccountMapping: true } }
                : refusal(
                    answer === "refused"
                      ? "INTERNAL_SERVER_ERROR"
                      : "UNAUTHENTICATED",
                  ),
            ),
          );
        } else if (operationName === "GetCurrentUser") {
          reply({ data: { userProfile: ALICE } });
        }
      }),
  );
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
  });
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
      component: PlaidConnectionsPage,
    },
    "/ledger/alice/books/plaid-connections",
    (router) => <ApolloProvider client={client}>{router}</ApolloProvider>,
  );
  await screen.findByText(/^AI suggests/);
});
afterEach(() => {
  client.stop();
  toasts.length = 0;
  hardNavigate.mockClear();
});

/** The row of an account, which holds its editor when that is open. */
const row = (accountName: string) =>
  within(screen.getByText(accountName).closest<HTMLElement>(".py-4")!);
const edit = (accountName: string) =>
  fireEvent.click(
    row(accountName).getByRole("button", { name: /^(Edit|Set Mapping)$/ }),
  );
const type = (accountName: string, value: string) =>
  fireEvent.change(row(accountName).getByLabelText("account"), {
    target: { value },
  });
const press = (accountName: string, name: string) =>
  act(async () =>
    fireEvent.click(row(accountName).getByRole("button", { name })),
  );
/** The accounts whose editors are open, with what they hold. */
const drafts = () =>
  Object.fromEntries(
    Object.values(ACCOUNTS)
      .flat()
      .flatMap(({ accountName }) =>
        row(accountName)
          .queryAllByLabelText<HTMLInputElement>("account")
          .map(({ value }) => [accountName, value]),
      ),
  );
/** Starts to save "Assets:Joint" as the account of Checking. */
const saveChecking = async () => {
  edit("Checking");
  type("Checking", "Assets:Joint");
  await press("Checking", "Save");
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
/** Presses Back, which must leave for Journal without a question. */
const expectLeavesAtOnce = async () => {
  expect(reloadIsWarned()).toBe(false);
  pressBack();
  expect(
    await screen.findByRole("heading", { name: "Journal" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).toBeNull();
};

describe("a changed account mapping", () => {
  beforeEach(() => {
    edit("Checking");
    type("Checking", "Assets:Half-Typed");
  });

  it("is dropped by Edit on another account only after a question", async () => {
    edit("Savings");
    await answer("Keep editing");
    expect(drafts()).toEqual({ Checking: "Assets:Half-Typed" });

    edit("Savings");
    await answer("Discard");
    expect(drafts()).toEqual({ Savings: "Assets:Savings" });
    expect(screen.getByText("Assets:Checking")).toBeInTheDocument();
  });

  it("is dropped by leaving the page only after a question", async () => {
    expect(reloadIsWarned()).toBe(true);
    pressBack();
    await answer("Keep editing");
    expect(drafts()).toEqual({ Checking: "Assets:Half-Typed" });

    pressBack();
    await answer("Discard");
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeInTheDocument();
  });

  it("asks once when another bank holds one too", async () => {
    // Each bank keeps its own editor.
    edit("Card");
    type("Card", "Liabilities:Half-Typed");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(drafts()).toEqual({
      Checking: "Assets:Half-Typed",
      Card: "Liabilities:Half-Typed",
    });

    pressBack();
    await answer("Discard");
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeInTheDocument();
  });

  it("asks about nothing once it was cancelled", async () => {
    await press("Checking", "Cancel");
    expect(drafts()).toEqual({});
    await expectLeavesAtOnce();
  });
});

describe.each([
  ["nothing was typed", "Checking", () => {}],
  [
    "what was typed was put back",
    "Checking",
    () => {
      type("Checking", "Assets:Half-Typed");
      type("Checking", "Assets:Checking");
    },
  ],
  ["only the suggestion fills", "Travel", () => {}],
])("an editor in which %s", (_, accountName, touch) => {
  beforeEach(() => {
    edit(accountName);
    touch();
  });

  it("closes without a question for another account", () => {
    edit("Savings");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(drafts()).toEqual({ Savings: "Assets:Savings" });
  });

  it("lets the reader leave the page", expectLeavesAtOnce);
});

describe("a save that is refused", () => {
  it("keeps its draft and names its account when another was opened since", async () => {
    await saveChecking();
    edit("Savings");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(drafts()).toEqual({ Savings: "Assets:Savings" });
    await settle("refused");

    expect(toasts).toEqual(["Checking: Failed to save account mapping."]);
    expect(drafts()).toEqual({
      Checking: "Assets:Joint",
      Savings: "Assets:Savings",
    });

    // Both can be changed, and the draft is asked about like any other.
    type("Savings", "Assets:Rainy-Day");
    type("Checking", "Assets:Shared");
    edit("Travel");
    await answer("Keep editing");
    expect(drafts()).toEqual({
      Checking: "Assets:Shared",
      Savings: "Assets:Rainy-Day",
    });

    // A finished save closes only its own editor.
    await press("Checking", "Save");
    await settle("saved");
    expect(drafts()).toEqual({ Savings: "Assets:Rainy-Day" });
  });

  it("keeps its draft when its account was opened again", async () => {
    await saveChecking();
    edit("Savings");
    edit("Checking");
    expect(drafts()).toEqual({ Checking: "Assets:Joint" });
    await settle("refused");
    expect(drafts()).toEqual({ Checking: "Assets:Joint" });
  });

  it("keeps its draft when the session has ended, and asks to sign in", async () => {
    await saveChecking();
    edit("Savings");
    await settle("signed out");

    expect(drafts()).toEqual({
      Checking: "Assets:Joint",
      Savings: "Assets:Savings",
    });
    expect(screen.getByRole("link", { name: "Sign In" })).toBeInTheDocument();
    expect(hardNavigate).not.toHaveBeenCalled();
    // The notice says it; no toast repeats it.
    expect(toasts).toEqual([]);
  });
});

/** w31-routine/713: the notice went away with the save, and nothing was said. */
describe("an unchanged suggestion whose save finds the session ended", () => {
  const signIn = () => screen.queryByRole("link", { name: "Sign In" });
  beforeEach(async () => {
    edit("Travel");
    await press("Travel", "Save");
    await settle("signed out");
  });

  it("stays, asks to sign in, and can be saved after that", async () => {
    expect(drafts()).toEqual({ Travel: "Assets:Travel" });
    expect(signIn()).toBeInTheDocument();
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);

    // Back from signing in, in another tab.
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(signIn()).toBeNull());
    expect(drafts()).toEqual({ Travel: "Assets:Travel" });

    await press("Travel", "Save");
    await settle("saved");
    expect(drafts()).toEqual({});
    expect(toasts).toEqual([
      "Mapping Saved: Travel mapped to Assets:Travel (USD)",
    ]);
  });

  it("lets the reader leave the page", async () => {
    expect(signIn()).toBeInTheDocument();
    await expectLeavesAtOnce();
  });

  it("closes without a question for another account", () => {
    expect(signIn()).toBeInTheDocument();
    edit("Savings");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(drafts()).toEqual({ Savings: "Assets:Savings" });
  });
});

/**
 * w31-routine/724: the notice stood at the top of the bank, out of view after a
 * Save further down, and Accept all called the ended session a failed save.
 */
describe("the notice to sign in again", () => {
  const reveal = vi.mocked(Element.prototype.scrollIntoView);
  beforeEach(() => void reveal.mockClear());

  const FAILED = "Error: Failed to save account mapping.";
  const notice = () => screen.getByRole("alert");
  const signIn = { name: "Sign In" };
  const acceptAll = () => screen.getAllByRole("button", { name: /^Accept/ })[0];
  const pressAcceptAll = () =>
    act(async () => {
      // As a browser does; the editor opened last would hold the focus.
      acceptAll().focus();
      fireEvent.click(acceptAll());
    });
  /** One notice, in the editor of that account, just before its Save. */
  const expectBesideSaveOf = (accountName: string) => {
    expect(row(accountName).getByRole("alert")).toBe(notice());
    expect(notice().parentElement!.nextElementSibling).toContainElement(
      row(accountName).getByRole("button", { name: "Save" }),
    );
  };
  const expectBesideAcceptAll = () =>
    expect(notice().parentElement!.nextElementSibling).toContainElement(
      acceptAll(),
    );
  /** The notice was brought into view that many times, and nothing else was. */
  const expectRevealed = (times: number) => {
    expect(reveal).toHaveBeenCalledTimes(times);
    if (times === 0) return;
    expect(reveal).toHaveBeenLastCalledWith({ block: "nearest" });
    expect(reveal.mock.contexts.at(-1)).toContainElement(notice());
  };
  /** Neither the page nor the notice was given up when the notice moved. */
  const expectKept = async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(within(notice()).getByRole("link", signIn)).toBeVisible();
    expect(hardNavigate).not.toHaveBeenCalled();
  };

  it("goes to the Save that was pressed, and then to Accept all", async () => {
    edit("Travel");
    type("Travel", "Assets:Trip");
    await press("Travel", "Save");
    await settle("signed out");
    expectBesideSaveOf("Travel");
    expectRevealed(1);

    // Going on typing beside it does not pull the page back to it.
    type("Travel", "Assets:Trips");
    expectRevealed(1);

    await pressAcceptAll();
    await settle("signed out");
    expectBesideAcceptAll();
    expectRevealed(2);
    await expectKept();

    await press("Travel", "Save");
    // Already during the save: a browser would show it at the top first, and a
    // screen reader would say it twice.
    expect(row("Travel").getByRole("alert")).toBe(notice());
    await settle("signed out");
    expectBesideSaveOf("Travel");
    expectRevealed(3);
    await expectKept();
    expect(drafts()).toEqual({ Travel: "Assets:Trips" });
    expect(toasts).toEqual([]);
  });

  it("goes to the editor that was opened during the save", async () => {
    await saveChecking();
    edit("Savings");
    await settle("signed out");
    expectBesideSaveOf("Savings");
    expectRevealed(1);
    await expectKept();
  });

  it("does not take the page away from another bank", async () => {
    await saveChecking();
    edit("Card");
    await settle("signed out");
    expectBesideSaveOf("Checking");
    expectRevealed(0);
  });

  it("is in the bank whose Accept all was refused, also without a draft there", async () => {
    edit("Card");
    type("Card", "Liabilities:Half-Typed");
    await pressAcceptAll();
    await settle("signed out");
    // The bank that holds the draft shows it too.
    const [home, card] = screen.getAllByRole("alert");
    expect(home.parentElement!.nextElementSibling).toContainElement(
      acceptAll(),
    );
    expect(
      screen.getByText("Card Bank").closest("[data-slot=card]"),
    ).toContainElement(card);
    expect(reveal.mock.contexts).toEqual([home.parentElement]);
    expect(toasts).toEqual([]);

    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    // Nothing holds the page any more once the draft is gone.
    await press("Card", "Cancel");
    await pressAcceptAll();
    await settle("signed out");
    expect(hardNavigate).toHaveBeenCalledOnce();
  });

  it("is not there when Accept all fails for another reason", async () => {
    await pressAcceptAll();
    await settle("refused");
    expect(toasts).toEqual([FAILED]);
    expect(screen.queryByRole("alert")).toBeNull();
    expectRevealed(0);
  });

  it("keeps the message of another failure while it is up", async () => {
    edit("Travel");
    await press("Travel", "Save");
    await settle("signed out");
    await pressAcceptAll();
    await settle("refused");
    expect(toasts).toEqual([FAILED]);
  });
});

/** w31-routine/724: at 320 px the heading ran one letter per line. */
it("lets Accept all go below the heading and break its text", () => {
  const button = screen.getAllByRole("button", { name: /^Accept/ })[0];
  expect(button.parentElement).toHaveClass("flex-wrap");
  expect(button).toHaveClass("h-auto", "max-w-full", "whitespace-normal");
  expect(button).not.toHaveClass("h-8");
});

describe("leaving while a save is under way", () => {
  const expectHeld = async () => {
    expect(reloadIsWarned()).toBe(true);
    pressBack();
    // Long enough for Back to have left, or asked.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByRole("heading", { name: "Journal" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  };

  it("waits for a refusal, whose draft it then asks about", async () => {
    await saveChecking();
    await expectHeld();
    await settle("refused");
    expect(drafts()).toEqual({ Checking: "Assets:Joint" });

    pressBack();
    expect(await question()).toBeVisible();
  });

  it("is free once the mapping was saved", async () => {
    await saveChecking();
    await expectHeld();
    await settle("saved");
    expect(drafts()).toEqual({});
    await expectLeavesAtOnce();
  });
});
