/**
 * Refresh put the saved name and description back over what was being typed
 * (w31-routine/698): the page took its form away while the ledger was read
 * again. It now stays. A field that was changed keeps its text, and any other
 * takes the new value, so Save cannot send back a value that someone else has
 * replaced since. The real page, Refresh, Apollo cache, router and toaster
 * run here; only the network answers are scripted.
 */
import type { ReactNode } from "react";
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
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError, type SelectionSetNode } from "graphql";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import en from "@/i18n/locales/en";
import {
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import LedgerSettingsPage from "../index";

const viewer = vi.hoisted(() => ({ isAdmin: true }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => viewer,
}));
vi.mock("@/common/components/authenticated", () => ({
  Authenticated: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));

/** The ledger as the server has it, also when someone else changes it. */
const books = { name: "books", description: "Household", private: true };
const server = {
  ledger: books,
  collaborators: ["carol"],
  canLeave: false,
  username: "alice",
  /** The reads that fail, and how. */
  failing: [] as string[],
  signedIn: true,
  /** While set, a read of the ledger waits here with what it has read. */
  held: undefined as (() => void)[] | undefined,
  /** What each save sent. */
  updates: [] as Record<string, unknown>[],
};

function ledger() {
  const { name } = server.ledger;
  return {
    ...server.ledger,
    __typename: "Ledger",
    // A ledger that was renamed is still found under its old address.
    id: `alice/${name}`,
    fullName: `alice/${name}`,
    permissions: { admin: viewer.isAdmin, pull: true, push: viewer.isAdmin },
  };
}

function answer(name: string, variables: Record<string, unknown>) {
  switch (name) {
    case "GetLedger":
      return { getLedger: ledger() };
    case "UpdateLedger": {
      const { ledgerId: _, ...changes } = variables;
      server.updates.push(changes);
      server.ledger = { ...server.ledger, ...changes };
      return { updateLedger: ledger() };
    }
    case "GetCurrentUser":
      return { userProfile: { username: server.username } };
    case "ListLedgerCollaborators":
      return {
        listLedgerCollaborators:
          variables.page === 1
            ? server.collaborators.map((login) => ({
                login,
                permission: "read",
              }))
            : [],
      };
    case "PreviewLeaveLedger":
      return { leaveLedger: { success: server.canLeave, dryRun: true } };
    default:
      return {};
  }
}

/** `values`, with null for each other field that a query selects. */
function fill(
  selected: SelectionSetNode,
  values: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    selected.selections.flatMap((field) => {
      if (field.kind !== "Field") return [];
      const name = (field.alias ?? field.name).value;
      const value = values[name] ?? null;
      const inner = field.selectionSet;
      if (!inner || !value) return [[name, value]];
      const one = (item: unknown) =>
        fill(inner, item as Record<string, unknown>);
      return [[name, Array.isArray(value) ? value.map(one) : one(value)]];
    }),
  );
}

const link = new ApolloLink(
  ({ operationName = "", query, variables }) =>
    new Observable((observer) => {
      const [definition] = query.definitions;
      if (definition.kind !== "OperationDefinition") return;
      const failed = server.failing.includes(operationName);
      const result = server.signedIn
        ? {
            data: fill(
              definition.selectionSet,
              answer(operationName, variables),
            ),
          }
        : {
            errors: [
              new GraphQLError("Sign in required", {
                extensions: { code: "UNAUTHENTICATED" },
              }),
            ],
          };
      const respond = () => {
        if (failed) {
          observer.error(new TypeError("Failed to fetch"));
          return;
        }
        observer.next(result);
        observer.complete();
      };
      if (server.held && operationName === "GetLedger")
        server.held.push(respond);
      else setTimeout(respond);
    }),
);

function RefreshButton() {
  const clear = useApolloCacheClear();
  return (
    <button type="button" onClick={() => clear({ refetchActive: true })}>
      Refresh
    </button>
  );
}

let client: ApolloClient;
const user = userEvent.setup();

const settle = () => act(() => new Promise((done) => setTimeout(done, 20)));

async function openSettings() {
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/settings",
      component: () => (
        <>
          <RefreshButton />
          <LedgerSettingsPage />
          <Toaster />
        </>
      ),
    },
    "/ledger/alice/books/settings",
    (children) => <ApolloProvider client={client}>{children}</ApolloProvider>,
  );
  await screen.findByRole("textbox", { name: "Description" });
  await settle();
}

const name = () => screen.getByRole("textbox", { name: "Ledger Name" });
const description = () => screen.getByRole("textbox", { name: "Description" });
const save = () => screen.getByRole("button", { name: "Save" });
const visibility = () => screen.getByRole("switch", { name: "Private Ledger" });
const toasts = () =>
  [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")].map(
    (shown) => shown.textContent,
  );
const OFFLINE = en["common.errors.network"];

async function replace(field: HTMLElement, text: string) {
  await user.clear(field);
  if (text) await user.type(field, text);
}
/** Someone else, or an agent, changes the ledger. */
const elsewhere = (changes: Partial<typeof books>) => {
  server.ledger = { ...server.ledger, ...changes };
};
async function refresh() {
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  await settle();
}
async function tryAgain() {
  const shown = document.querySelector<HTMLElement>("[data-sonner-toast]")!;
  fireEvent.click(within(shown).getByRole("button", { name: "Try Again" }));
  await settle();
}

beforeEach(() => {
  viewer.isAdmin = true;
  Object.assign(server, {
    ledger: books,
    collaborators: ["carol"],
    canLeave: false,
    username: "alice",
    failing: [],
    signedIn: true,
    held: undefined,
    updates: [],
  });
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, link]),
  });
  vi.mocked(hardNavigate).mockClear();
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await waitFor(() => expect(toasts()).toEqual([]));
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
});

describe("a Refresh while Ledger Settings are being typed", () => {
  it("keeps a typed description, and Save leaves the name that someone else gave the ledger", async () => {
    await openSettings();
    const field = description();
    await replace(field, "Half typed");
    elsewhere({ name: "household", description: "From an agent" });
    await refresh();

    // The same field, so the caret and the undo history stay too.
    expect(description()).toBe(field);
    expect(field).toHaveValue("Half typed");
    expect(name()).toHaveValue("household");
    expect(reloadIsWarned()).toBe(true);

    await user.click(save());
    await waitFor(() => expect(save()).toBeDisabled());
    expect(server.updates).toEqual([{ description: "Half typed" }]);
    expect(server.ledger.name).toBe("household");
    expect(name()).toHaveValue("household");
    expect(reloadIsWarned()).toBe(false);
  });

  it("keeps a typed name, and Save leaves the description that someone else wrote", async () => {
    await openSettings();
    await replace(name(), "My Books");
    elsewhere({ description: "From an agent" });
    await refresh();
    expect(name()).toHaveValue("My Books");
    expect(description()).toHaveValue("From an agent");

    await user.click(save());
    await waitFor(() =>
      expect(window.location.pathname).toBe("/ledger/alice/my-books/settings"),
    );
    expect(server.updates).toEqual([{ name: "my-books" }]);
    expect(server.ledger.description).toBe("From an agent");
  });

  it("keeps both, also through a second Refresh", async () => {
    await openSettings();
    await replace(name(), "My Books");
    await replace(description(), "Half typed");
    for (const other of ["one", "two"]) {
      elsewhere({ name: other, description: other });
      await refresh();
      expect(name()).toHaveValue("My Books");
      expect(description()).toHaveValue("Half typed");
    }
    await user.click(save());
    await waitFor(() =>
      expect(server.updates).toEqual([
        { name: "my-books", description: "Half typed" },
      ]),
    );
  });

  it.each([
    ["账本", "a name the ledger cannot have"],
    ["", "an emptied name"],
  ])("keeps %j, %s, which cannot be saved", async (typed) => {
    await openSettings();
    await replace(name(), typed);
    elsewhere({ name: "household" });
    await refresh();
    expect(name()).toHaveValue(typed);
    expect(save()).toBeDisabled();
  });

  it.each([
    ["nothing was typed", async () => {}],
    [
      "what was typed was taken back",
      async () => {
        await user.type(name(), "2");
        await user.type(name(), "{Backspace}");
        await user.type(description(), "!");
        await user.type(description(), "{Backspace}");
      },
    ],
    [
      // It would save as "books", the name that someone else has replaced.
      "what was typed saves as the same values",
      async () => {
        await replace(name(), "Books ");
        await user.type(description(), "  ");
      },
    ],
  ])("shows the new values when %s", async (_, type) => {
    await openSettings();
    await type();
    elsewhere({
      name: "household",
      description: "From an agent",
      private: false,
    });
    await refresh();
    expect(name()).toHaveValue("household");
    expect(description()).toHaveValue("From an agent");
    expect(visibility()).not.toBeChecked();
    expect(save()).toBeDisabled();
    expect(reloadIsWarned()).toBe(false);

    await user.type(description(), "!");
    await user.click(save());
    await waitFor(() => expect(save()).toBeDisabled());
    expect(server.updates).toEqual([{ description: "From an agent!" }]);
    expect(server.ledger.name).toBe("household");
  });

  it("shows new values again once the typed one is saved, here or elsewhere", async () => {
    await openSettings();
    await replace(description(), "Typed");
    await user.click(save());
    await waitFor(() => expect(save()).toBeDisabled());
    elsewhere({ description: "Later" });
    await refresh();
    expect(description()).toHaveValue("Later");

    await replace(description(), "Agreed");
    elsewhere({ description: "Agreed" });
    await refresh();
    expect(save()).toBeDisabled();
    elsewhere({ description: "Last" });
    await refresh();
    expect(description()).toHaveValue("Last");
    expect(save()).toBeDisabled();
  });

  it("keeps the text when the Refresh fails, and Try Again reads the other field", async () => {
    await openSettings();
    await replace(description(), "Half typed");
    elsewhere({ name: "household" });
    server.failing = ["GetLedger"];
    await refresh();
    expect(description()).toHaveValue("Half typed");
    expect(name()).toHaveValue("books");
    expect(toasts()).toEqual([expect.stringContaining(OFFLINE)]);
    // The connection may be back for a save before it is for a Refresh.
    expect(save()).toBeEnabled();

    server.failing = [];
    await tryAgain();
    expect(description()).toHaveValue("Half typed");
    expect(name()).toHaveValue("household");
    await waitFor(() => expect(toasts()).toEqual([]));
  });

  it("keeps the text when the session has ended, and saves it after sign-in", async () => {
    await openSettings();
    await replace(description(), "Half typed");
    server.signedIn = false;
    await refresh();
    expect(description()).toHaveValue("Half typed");
    expect(screen.getByText(/signed out.*save what you typed/i)).toBeVisible();
    expect(hardNavigate).not.toHaveBeenCalled();

    server.signedIn = true;
    await user.click(save());
    await waitFor(() =>
      expect(server.updates).toEqual([{ description: "Half typed" }]),
    );
  });

  it("saves only once the Refresh has read, whose answer may be older than the save", async () => {
    await openSettings();
    await replace(description(), "Half typed");
    server.held = [];
    await refresh();
    expect(save()).toBeDisabled();
    expect(visibility()).toBeDisabled();
    await user.type(description(), ", still typing");

    const { held } = server;
    server.held = undefined;
    act(() => held.forEach((respond) => respond()));
    await waitFor(() => expect(save()).toBeEnabled());
    expect(visibility()).toBeEnabled();
    expect(description()).toHaveValue("Half typed, still typing");
  });
});

describe("the Private Ledger switch follows its change, not the read after it (w31-routine/702)", () => {
  const change = async (isPrivate: boolean) => {
    await user.click(visibility());
    if (!isPrivate)
      await user.click(screen.getByRole("button", { name: "Make public" }));
    await settle();
  };

  it.each([
    ["public", false],
    ["private", true],
  ])("says %s when only the read fails", async (_, isPrivate) => {
    server.ledger = { ...books, private: !isPrivate };
    await openSettings();
    server.failing = ["GetLedger"];
    await change(isPrivate);
    expect(server.updates).toEqual([{ private: isPrivate }]);
    expect(visibility()).toHaveAttribute("aria-checked", `${isPrivate}`);
    expect(toasts()).toEqual([expect.stringContaining(OFFLINE)]);

    server.failing = [];
    await tryAgain();
    expect(visibility()).toHaveAttribute("aria-checked", `${isPrivate}`);
    await waitFor(() => expect(toasts()).toEqual([]));
  });

  it("says public when the answer to the change is lost", async () => {
    await openSettings();
    server.failing = ["UpdateLedger"];
    await change(false);
    expect(server.ledger.private).toBe(false);
    expect(toasts()).toEqual([expect.stringContaining(OFFLINE)]);
    expect(visibility()).not.toBeChecked();
  });
});

describe("what Ledger Settings read by themselves is read again on a Refresh", () => {
  it("the collaborators, which stay when that fails", async () => {
    await openSettings();
    expect(screen.getByRole("cell", { name: /carol/ })).toBeVisible();
    server.collaborators = ["carol", "dave"];
    await refresh();
    expect(screen.getByRole("cell", { name: /dave/ })).toBeVisible();

    server.collaborators = ["carol"];
    server.failing = ["ListLedgerCollaborators"];
    await refresh();
    expect(screen.getByRole("cell", { name: /dave/ })).toBeVisible();
    server.failing = [];
    await tryAgain();
    expect(screen.queryByRole("cell", { name: /dave/ })).toBeNull();
  });

  it("whether a reader of a public ledger can leave it", async () => {
    viewer.isAdmin = false;
    server.username = "carol";
    server.ledger = { ...books, private: false };
    await openSettings();
    const leave = () => screen.queryByRole("button", { name: /^Leave/ });
    expect(leave()).toBeNull();
    server.canLeave = true;
    await refresh();
    expect(leave()).toBeVisible();
  });
});
