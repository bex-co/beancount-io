/**
 * A Refresh that was refused because the session had ended left the page old,
 * and it stayed old, with nothing said, after the user had signed in again in
 * another tab (w31-routine/703). The real page, sign-in notice, Refresh,
 * Apollo cache, router and toaster run here; only the network answers are
 * scripted.
 */
import type { ReactNode } from "react";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider, useQuery } from "@apollo/client/react";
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
import { GetLedgerDocument } from "@/graphql/definitions";
import en from "@/i18n/locales/en";
import { renderAfterJournal } from "@/test/render-after-journal";
import LedgerSettingsPage from "../index";

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: true }),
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

const initialServer = () => ({
  /** Whose session the browser holds, if any. */
  session: "alice" as "alice" | "bob" | null,
  name: "books",
  collaborators: ["carol"],
  offline: false,
  /** While set, the answer to who is signed in waits here. */
  held: undefined as (() => void)[] | undefined,
  /** Every request, in order, and how many wait for their answer. */
  requests: [] as string[],
  waiting: 0,
});
let server = initialServer();

function answer(name: string, variables: Record<string, unknown>) {
  switch (name) {
    case "GetLedger":
      return {
        getLedger: {
          id: "alice/books",
          name: server.name,
          fullName: "alice/books",
          description: "Household",
          private: true,
          permissions: { admin: true, pull: true, push: true },
        },
      };
    case "GetCurrentUser":
      return {
        userProfile: server.session && {
          id: server.session,
          username: server.session,
        },
      };
    case "ListLedgerCollaborators":
      return {
        listLedgerCollaborators:
          variables.page === 1
            ? server.collaborators.map((login) => ({ login }))
            : [],
      };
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
      server.requests.push(operationName);
      const [definition] = query.definitions;
      if (definition.kind !== "OperationDefinition") return;
      const respond = () => {
        server.waiting -= 1;
        if (server.offline && operationName !== "GetCurrentUser") {
          observer.error(new TypeError("Failed to fetch"));
          return;
        }
        // Anyone may ask who is signed in. The rest is Alice's alone.
        const code =
          operationName === "GetCurrentUser" || server.session === "alice"
            ? undefined
            : server.session
              ? "FORBIDDEN"
              : "UNAUTHENTICATED";
        observer.next(
          code
            ? { errors: [new GraphQLError(code, { extensions: { code } })] }
            : {
                data: fill(
                  definition.selectionSet,
                  answer(operationName, variables),
                ),
              },
        );
        observer.complete();
      };
      if (server.held && operationName === "GetCurrentUser") {
        server.held.push(respond);
        return;
      }
      server.waiting += 1;
      setTimeout(respond);
    }),
);

/** What is around the page, which reads the same ledger. */
function Layout() {
  const clear = useApolloCacheClear();
  useQuery(GetLedgerDocument, { variables: { ledgerId: "alice/books" } });
  return (
    <button type="button" onClick={() => clear({ refetchActive: true })}>
      Refresh
    </button>
  );
}

let client: ApolloClient;
const user = userEvent.setup();
const pause = () => act(() => new Promise((done) => setTimeout(done, 20)));
/** Until every read has been answered, and shown. */
async function settle() {
  do await pause();
  while (server.waiting > 0);
  await pause();
}
/** Answers who is signed in. */
function release() {
  const { held = [] } = server;
  server.held = undefined;
  server.waiting += held.length;
  act(() => held.forEach((respond) => respond()));
}

const name = () => screen.getByRole("textbox", { name: "Ledger Name" });
const description = () => screen.getByRole("textbox", { name: "Description" });
const collaborator = (login: string) =>
  screen.queryByRole("cell", { name: new RegExp(login) });
const notice = () => screen.queryByText(/signed out.*save what you typed/i);
const toasts = () =>
  [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")].map(
    (shown) => shown.textContent,
  );

/** The user is typing when the session ends, and a Refresh is refused. */
async function refusedRefresh() {
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/settings",
      component: () => (
        <>
          <Layout />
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
  await user.type(description(), ", half typed");
  server.session = null;
  // Meanwhile an agent renames the ledger, and someone joins it.
  server.name = "household";
  server.collaborators = ["carol", "dave"];
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  await settle();
  expect(notice()).toBeVisible();
  expect(name()).toHaveValue("books");
  description().focus();
  server.requests = [];
}

/** Back from the tab with the sign-in page. */
async function comeBack(session: typeof server.session) {
  server.session = session;
  fireEvent.focus(window);
  await settle();
}

beforeEach(() => {
  server = initialServer();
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

describe("coming back signed in after a Refresh was refused", () => {
  it("reads again what was refused, once, and keeps the draft and the focus", async () => {
    await refusedRefresh();
    const field = description();
    await comeBack("alice");

    expect(notice()).toBeNull();
    expect(name()).toHaveValue("household");
    expect(collaborator("dave")).toBeVisible();
    expect(description()).toBe(field);
    expect(field).toHaveValue("Household, half typed");
    expect(field).toHaveFocus();
    expect(toasts()).toEqual([]);
    expect(server.requests.toSorted()).toEqual([
      "GetCurrentUser",
      "GetLedger",
      "ListLedgerCollaborators",
      "ListLedgerCollaborators",
      "ListLedgers",
    ]);

    server.requests = [];
    fireEvent.focus(window);
    await settle();
    expect(server.requests).toEqual([]);
  });

  it("says so when they fail for another reason, and Try Again reads them", async () => {
    await refusedRefresh();
    server.offline = true;
    await comeBack("alice");
    expect(notice()).toBeNull();
    expect(name()).toHaveValue("books");
    expect(description()).toHaveValue("Household, half typed");
    expect(toasts()).toEqual([
      expect.stringContaining(en["common.errors.network"]),
    ]);

    server.offline = false;
    const shown = document.querySelector<HTMLElement>("[data-sonner-toast]")!;
    fireEvent.click(within(shown).getByRole("button", { name: "Try Again" }));
    await settle();
    expect(name()).toHaveValue("household");
    expect(collaborator("dave")).toBeVisible();
    expect(description()).toHaveValue("Household, half typed");
  });

  it("repeats nothing for another user, also when the first one follows", async () => {
    await refusedRefresh();
    await comeBack("bob");
    expect(server.requests).toEqual(["GetCurrentUser"]);
    expect(notice()).toBeNull();
    expect(name()).toHaveValue("books");
    expect(collaborator("dave")).toBeNull();
    expect(description()).toHaveValue("Household, half typed");
    expect(toasts()).toEqual([]);

    // It was the wrong account: signed out there, and in again as Alice.
    server.session = null;
    await user.click(screen.getByRole("button", { name: "Save" }));
    await settle();
    expect(notice()).toBeVisible();
    await comeBack("alice");
    expect(name()).toHaveValue("household");
    expect(collaborator("dave")).toBeVisible();
    expect(description()).toHaveValue("Household, half typed");
  });

  it("goes on asking to sign in while nobody is, and repeats nothing", async () => {
    await refusedRefresh();
    await comeBack(null);
    expect(notice()).toBeVisible();
    expect(server.requests).toEqual(["GetCurrentUser"]);
    expect(name()).toHaveValue("books");
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it("reads again when the draft is taken back before the session was checked", async () => {
    await refusedRefresh();
    server.held = [];
    await comeBack("alice");
    fireEvent.change(description(), { target: { value: "Household" } });
    expect(notice()).toBeNull();
    release();
    await settle();
    expect(name()).toHaveValue("household");
    expect(collaborator("dave")).toBeVisible();
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it("asks again when the session ends before they were read, and signs in once the draft is gone", async () => {
    await refusedRefresh();
    server.held = [];
    await comeBack("alice");
    release();
    server.session = null;
    await settle();
    expect(notice()).toBeVisible();
    expect(description()).toHaveValue("Household, half typed");
    expect(hardNavigate).not.toHaveBeenCalled();

    fireEvent.change(description(), { target: { value: "Household" } });
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await settle();
    expect(hardNavigate).toHaveBeenCalledWith(
      expect.stringMatching(/^\/auth\/login\?next=/),
    );
  });
});
