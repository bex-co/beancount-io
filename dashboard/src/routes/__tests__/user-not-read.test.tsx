/**
 * After a Refresh that failed for lack of a connection, New Entry opened
 * nothing and took the user menu and the ledger switcher away, as if nobody
 * were signed in (w31-routine/710). "The server could not be asked" keeps the
 * user of this page. "Nobody is signed in" does not, and somebody else gets a
 * page of their own, with nothing left of this one (w31-routine/720). The real
 * routes, pages, Refresh, session link and Apollo cache run here; only the
 * network answers are scripted.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { createSessionLink } from "@/common/apollo/links/session-link";
import {
  hardNavigate,
  reloadPage,
} from "@/common/lib/navigation/hard-navigate";
import { LogoutDocument } from "@/graphql/definitions";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";
import { stubLocalStorage } from "@/test/stub-local-storage";
import { matchesViewport } from "@/test/viewport-media";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
  reloadPage: vi.fn(),
}));

const JOURNAL = "/ledger/alice/books/journal";
const SIGN_IN = "/auth/login?next=%2Fledger%2Falice%2Fbooks%2Fjournal";

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;

function buildRouter(url: string) {
  const localization = createLocalization();
  return createRouter({
    routeTree,
    context: { client, localization },
    isServer: false,
    history: createMemoryHistory({ initialEntries: [url] }),
    Wrap: ({ children }) => (
      <LocalizationProvider localization={localization}>
        <ApolloProvider client={client}>{children}</ApolloProvider>
      </LocalizationProvider>
    ),
  });
}

const settle = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));

async function openPage(url = JOURNAL) {
  window.history.replaceState(null, "", url);
  router = buildRouter(url);
  // Loads the page's code too, which takes real time.
  await router.load();
  render(<RouterProvider router={router} />);
  await settle(1000);
}

// `hidden`, since New Entry covers what is behind it.
const find = (role: string, name: RegExp) =>
  screen.queryAllByRole(role, { name, hidden: true })[0];
const userMenu = () => find("button", /^User menu$/);
const switcher = () => find("combobox", /switch ledger/);
const newEntry = () => find("link", /^New Entry$/);
const logIn = () => find("link", /^Log In/);
const dialog = () => screen.queryByRole("dialog", { name: /New Entry/ });
const notice = () => screen.queryByText(/signed out.*save what you typed/i);
const signedInControls = () =>
  [userMenu(), switcher(), newEntry()].map(Boolean);

const press = async (element: HTMLElement) => {
  fireEvent.click(element);
  await settle();
};
async function menuShows() {
  fireEvent.keyDown(userMenu(), { key: "Enter" });
  await settle();
  const menu = screen.getByRole("menu");
  const text = menu.textContent;
  fireEvent.keyDown(menu, { key: "Escape" });
  await settle();
  return text;
}

/** Someone changed the ledger. The header's Refresh then reads it all again. */
async function refresh(change: Partial<LedgerServer> = {}) {
  server.head += "+";
  await settle(31_000);
  Object.assign(server, change);
  await press(find("button", /^Out of date/));
}
async function tryAgain() {
  const shown = document.querySelector<HTMLElement>("[data-sonner-toast]")!;
  await press(within(shown).getByRole("button", { name: "Try Again" }));
}
/** Loading anew, with nothing on screen and nothing under way until then. */
async function expectPageLeft() {
  expect(reloadPage).toHaveBeenCalledOnce();
  expect(document.body).toHaveTextContent("");
  expect(document.querySelector("input, textarea, a, button")).toBeNull();
  server.requests = [];
  await settle(31_000);
  expect(server.requests).toEqual([]);
  expect(reloadPage).toHaveBeenCalledOnce();
  expect(hardNavigate).not.toHaveBeenCalled();
}
/** Any other page of the ledger, inside the app. */
async function visit(page: string) {
  await act(() => router.navigate({ to: `/ledger/alice/books/${page}` }));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      authErrorLink,
      createSessionLink(vi.fn()),
      scripted.link,
    ]),
  });
  vi.mocked(hardNavigate).mockClear();
  vi.mocked(reloadPage).mockClear();
  stubLocalStorage({});
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await settle(1000);
  cleanup();
  client.stop();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the server cannot be asked who is signed in", () => {
  it("opens New Entry after a failed Refresh, and keeps the user", async () => {
    await openPage();
    await refresh({ down: true });
    await press(newEntry());
    expect(dialog()).toBeVisible();
    expect(signedInControls()).toEqual([true, true, true]);

    await press(within(dialog()!).getByRole("button", { name: "Close" }));
    expect(await menuShows()).toContain("alice@example.test");
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it("keeps the user menu while the answer is awaited", async () => {
    await openPage();
    server.requests = [];
    await refresh({ delay: 5000 });
    expect(server.requests).toContain("GetCurrentUser");
    expect(userMenu()).toBeVisible();
  });

  it("asks again with Try Again, and then no more", async () => {
    await openPage();
    await refresh({ down: true });
    await press(newEntry());
    await press(within(dialog()!).getByRole("button", { name: "Close" }));

    server.down = false;
    server.requests = [];
    await tryAgain();
    expect(server.requests).toContain("GetLedgerJournal");
    expect(server.requests).toContain("GetCurrentUser");

    server.requests = [];
    await visit("errors");
    expect(server.requests).not.toContain("GetCurrentUser");
    expect(signedInControls().slice(0, 2)).toEqual([true, true]);
  });

  it("keeps the user when only that read fails, and asks once per failure", async () => {
    await openPage();
    await refresh({ userDown: true });
    expect(await menuShows()).toContain("alice@example.test");
    server.requests = [];
    await settle(5000);
    expect(server.requests).toEqual([]);

    server.userDown = false;
    await settle(31_000);
    expect(server.requests.filter((name) => /User/.test(name))).toEqual([
      "GetCurrentUser",
    ]);
  });

  it("says neither signed in nor out when it never knew, until it can ask", async () => {
    server.userDown = true;
    await openPage();
    expect([...signedInControls(), Boolean(logIn())]).toEqual([
      false,
      false,
      false,
      false,
    ]);

    server.userDown = false;
    await settle(31_000);
    expect(signedInControls()).toEqual([true, true, true]);
    expect(await menuShows()).toContain("alice@example.test");
  });

  it("offers Log In when it never knew and the answer is nobody", async () => {
    Object.assign(server, { userDown: true, session: null });
    await openPage();
    expect(logIn()).toBeUndefined();

    server.userDown = false;
    await settle(31_000);
    expect(logIn()).toBeVisible();
    expect(signedInControls()).toEqual([false, false, false]);
  });
});

describe.each([
  {
    name: "Star",
    operation: "StarLedger",
    page: "/ledger/alice/books",
    answers: { StarLedger: { starLedger: { success: true, isStarred: true } } },
    success: "Ledger starred successfully",
    failure: /^Connection problem/,
  },
  {
    name: "Follow",
    operation: "FollowUser",
    page: "/ledger/alice",
    answers: {
      GetUserProfile: {
        getUserProfile: {
          profile: { username: "alice", followersCount: 0 },
          isFollowing: false,
          activities: [],
          repositories: [],
        },
      },
      FollowUser: { followUser: { success: true } },
    },
    success: "Successfully followed alice",
    failure: "Failed to follow user",
  },
])(
  "$name, for a reader of $page (w31-routine/732)",
  ({ name, operation, page, answers, success, failure }) => {
    const button = () => screen.getByRole("button", { name });
    const signIn = `/auth/login?next=${encodeURIComponent(page)}`;
    async function open(state: Partial<LedgerServer>) {
      Object.assign(server, { session: "bob", answers, ...state });
      await openPage(page);
    }

    it("says that it did not work when the server cannot be asked", async () => {
      await open({ userDown: true });
      server.down = true;
      await press(button());
      expect(screen.getByText(failure)).toBeVisible();
      expect(button()).toBeEnabled();
      expect(router.state.location.href).toBe(page);
      expect(hardNavigate).not.toHaveBeenCalled();
    });

    it("works when the server takes it all the same", async () => {
      await open({ userDown: true });
      await press(button());
      expect(screen.getByText(success)).toBeVisible();
      expect(router.state.location.href).toBe(page);
      expect(hardNavigate).not.toHaveBeenCalled();
    });

    it("leads to sign-in once the server says that nobody is signed in", async () => {
      await open({ userDown: true, session: null });
      await press(button());
      expect(hardNavigate).toHaveBeenCalledExactlyOnceWith(signIn);
    });

    it("leads nobody to sign-in without asking when there was no failure", async () => {
      await open({ session: null });
      server.requests = [];
      await press(button());
      expect(router.state.location.href).toBe(signIn);
      expect(server.requests).not.toContain(operation);
    });
  },
);

it("does not send a user on from the sign-in page, whom the server may send back", async () => {
  server.userDown = true;
  await openPage(SIGN_IN);
  server.requests = [];
  server.userDown = false;
  await settle(31_000);
  expect(server.requests).toEqual([]);
  expect(router.state.location.pathname).toBe("/auth/login");
});

describe("a user who is no longer signed in", () => {
  it("does not stay once the server says so", async () => {
    await openPage();
    await refresh({ down: true });
    await press(newEntry());
    await press(within(dialog()!).getByRole("button", { name: "Close" }));
    expect(hardNavigate).not.toHaveBeenCalled();

    Object.assign(server, { down: false, session: null });
    await tryAgain();
    expect(hardNavigate).toHaveBeenCalledExactlyOnceWith(SIGN_IN);
    await visit("errors");
    expect(signedInControls()).toEqual([false, false, false]);
    expect(logIn()).toBeVisible();
  });

  it("does not stay when the session was refused and that read fails", async () => {
    server.public = false;
    await openPage();
    await refresh({ session: null, userDown: true });
    expect(hardNavigate).toHaveBeenCalledWith(SIGN_IN);
    await visit("errors");
    expect(signedInControls()).toEqual([false, false, false]);
  });

  it("does not come back after signing out", async () => {
    await openPage();
    await act(() => client.mutate({ mutation: LogoutDocument }));
    server.session = null;
    await visit("errors");
    expect(signedInControls()).toEqual([false, false, false]);
    expect(logIn()).toBeVisible();

    client.cache.evict({ id: "ROOT_QUERY" });
    server.down = true;
    await visit("journal");
    expect(signedInControls()).toEqual([false, false, false]);
  });

  it("gives way to somebody else", async () => {
    await openPage();
    await refresh({ down: true });
    await visit("errors");
    Object.assign(server, { down: false, session: "bob" });
    await settle(31_000);
    await expectPageLeft();
  });

  it("gives way to somebody else whom a Refresh finds", async () => {
    await openPage();
    await refresh({ session: "bob" });
    await expectPageLeft();
  });

  describe("with a draft in New Entry", () => {
    const tab = (name: string) => {
      fireEvent.mouseDown(within(dialog()!).getByRole("tab", { name }));
      return settle();
    };
    const text = () => within(dialog()!).getByPlaceholderText("Note content");
    async function typeNote() {
      await press(newEntry());
      await tab("Note");
      fireEvent.change(text(), { target: { value: "half typed" } });
      await settle();
    }
    /** The tabs of New Entry are in the address, so each is a navigation. */
    async function keepsDraft() {
      expect(notice()).toBeVisible();
      await tab("Balance");
      await tab("Note");
      expect(text()).toHaveValue("half typed");
      expect(notice()).toBeVisible();
      expect(hardNavigate).not.toHaveBeenCalled();
    }

    it("is asked to sign in again when the server can be asked", async () => {
      await openPage();
      await refresh({ down: true });
      await typeNote();
      Object.assign(server, { down: false, session: null });
      await settle(31_000);
      await keepsDraft();
    });

    it("is not shown to somebody else", async () => {
      server.public = false;
      await openPage();
      await typeNote();
      server.session = null;
      await settle(31_000);
      await keepsDraft();

      server.session = "bob";
      fireEvent.focus(window);
      await settle();
      await expectPageLeft();
    });

    it("is kept for the user when they sign in again", async () => {
      server.public = false;
      await openPage();
      await typeNote();
      server.session = null;
      await settle(31_000);
      await keepsDraft();

      server.session = "alice";
      fireEvent.focus(window);
      await settle();
      expect(notice()).toBeNull();
      expect(text()).toHaveValue("half typed");
      expect(signedInControls()).toEqual([true, true, true]);
      expect(reloadPage).not.toHaveBeenCalled();
    });

    it("is not kept on the next page, also when that read fails", async () => {
      server.public = false;
      await openPage();
      await typeNote();
      Object.assign(server, { session: null, userDown: true });
      await settle(31_000);
      await keepsDraft();

      await act(() =>
        router.navigate({
          to: "/ledger/alice/books/errors",
          ignoreBlocker: true,
        }),
      );
      await settle();
      expect(signedInControls()).toEqual([false, false, false]);
    });
  });
});
