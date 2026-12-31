/**
 * What a failed read of the signed-in user may bring back, and what not
 * (w31-routine/710), and when the page makes way for another user's
 * (w31-routine/720), also one whose sign-in told no tab (w31-routine/722),
 * through the browser's real client and links. The page itself is in
 * `routes/__tests__/user-not-read.test.tsx`.
 */
import { InMemoryCache } from "@apollo/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hardNavigate,
  reloadPage,
} from "@/common/lib/navigation/hard-navigate";
import {
  GetCurrentUserDocument,
  LogoutDocument,
  SignInDocument,
  GetLatestLedgerCommitDocument,
} from "@/graphql/definitions";
import { blockLocalStorage } from "@/test/blocked-storage";
import { stubLocalStorage } from "@/test/stub-local-storage";

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
  reloadPage: vi.fn(),
}));
// The router's own `hydrate` runs here, with no routes and the tab's client.
vi.mock("@/routeTree.gen", async () => {
  const { createRootRoute } = await import("@tanstack/react-router");
  return { routeTree: createRootRoute() };
});
const newest = vi.hoisted(() => ({ client: undefined as unknown }));
vi.mock("@/common/apollo/client", () => ({ getClient: () => newest.client }));

type Name = "alice" | "bob";
const profile = (name: Name) => ({
  __typename: "UserProfileResponse" as const,
  id: `${name}-id`,
  username: name,
  email: `${name}@example.test`,
  firstName: null,
  lastName: null,
  locale: "en",
  defaultCurrency: null,
  emailReportStatus: null,
  tier: "FREE",
  hasEverSubscribed: false,
  limits: {
    __typename: "UserLimits" as const,
    ledgersUsed: 1,
    ledgersMax: 3,
    collaboratorsPerLedgerMax: 3,
    maxDirectives: 1000,
  },
});

/** Answers to the requests that wait, by operation, the oldest first. */
let waiting: { name: string; answer: (body: object | Error) => void }[];
const user = (name: Name | null) => ({
  data: { userProfile: name && profile(name) },
});
const refusal = {
  data: null,
  errors: [{ message: "No", extensions: { code: "UNAUTHENTICATED" } }],
};
const commit = {
  data: {
    getLatestLedgerCommit: {
      __typename: "Commit",
      sha: "one",
      message: "m",
      created: "2026-01-01T00:00:00Z",
    },
  },
};
const lost = new TypeError("Failed to fetch");

/** Answers the oldest request of `name`, once it was sent, and lets it arrive. */
async function reply(name: string, body: object | Error) {
  const sent = await vi.waitFor(() => {
    const found = waiting.find((request) => request.name === name);
    if (!found) throw new Error(`${name} was not sent`);
    return found;
  });
  waiting.splice(waiting.indexOf(sent), 1);
  sent.answer(body);
  await new Promise((done) => setTimeout(done));
}

async function openTab() {
  vi.resetModules();
  const { createApolloCsrClient } =
    await import("@/common/apollo/factory.client");
  const { fetchUserProfile, toAuthContext } =
    await import("@/common/server-fn/user");
  const { forgetPageUser } = await import("@/common/apollo/signed-in-user");
  const client = (newest.client = createApolloCsrClient());
  const ask = async (body: object | Error) => {
    const result = fetchUserProfile(client);
    await reply("GetCurrentUser", body);
    const { userProfile, authStatus } = toAuthContext(await result);
    return userProfile?.username ?? authStatus;
  };
  return {
    client,
    /** Who is signed in on a page that opens after this answer. */
    ask,
    cached: () =>
      client.readQuery({ query: GetCurrentUserDocument })?.userProfile
        ?.username,
    /** What Refresh does before it reads everything again. */
    clear: () => client.cache.evict({ id: "ROOT_QUERY" }),
    /** Another read of the page. */
    read: () =>
      client
        .query({
          query: GetLatestLedgerCommitDocument,
          variables: { ledgerId: "alice/books" },
          fetchPolicy: "network-only",
        })
        .catch(() => undefined),
    /** Bob signs in on this page. */
    signIn: async () => {
      const signIn = client.mutate({
        mutation: SignInDocument,
        variables: { email: "bob@example.test", password: "synthetic" },
      });
      await reply("SignIn", {
        data: {
          signIn: {
            __typename: "TokenAuthResponse",
            token: "synthetic",
            expireAt: "2027-12-31T00:00:00Z",
          },
        },
      });
      await signIn;
    },
    signOut: async () => {
      const logout = client.mutate({ mutation: LogoutDocument });
      await reply("Logout", {
        data: { logout: { __typename: "LogoutResponse", success: true } },
      });
      await logout;
    },
    forget: () => forgetPageUser(client),
  };
}

type Tab = Awaited<ReturnType<typeof openTab>>;

/** A tab whose page the server has drawn for `name`, nobody, or it cannot say. */
async function loadTab(name: Name | null | undefined) {
  const tab = await openTab();
  const { getRouter } = await import("@/router");
  const cache = new InMemoryCache();
  if (name !== undefined) {
    cache.writeQuery({ query: GetCurrentUserDocument, ...user(name) });
  }
  await getRouter().options.hydrate!({
    language: "en",
    translation: undefined,
    apolloState: cache.extract() as Record<string, string>,
  });
  return tab;
}

let otherTab: BroadcastChannel;
let heard: unknown[];
/** Each test opens its own tab; those of the tests before are closed. */
let channels: BroadcastChannel[] = [];
let closeTabs: AbortController;

beforeEach(() => {
  waiting = [];
  heard = [];
  vi.mocked(hardNavigate).mockClear();
  vi.mocked(reloadPage).mockClear();
  vi.stubGlobal("fetch", (_url: unknown, init: RequestInit) => {
    const { operationName } = JSON.parse(String(init.body)) as {
      operationName: string;
    };
    return new Promise((resolve, reject) => {
      waiting.push({
        name: operationName,
        answer: (body) =>
          body instanceof Error
            ? reject(body)
            : resolve(
                new Response(JSON.stringify(body), {
                  headers: { "content-type": "application/json" },
                }),
              ),
      });
    });
  });
  closeTabs = new AbortController();
  const { signal } = closeTabs;
  const listen = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject) =>
      listen(type, listener, { signal }),
  );
  vi.stubGlobal(
    "BroadcastChannel",
    class extends BroadcastChannel {
      constructor(name: string) {
        super(name);
        channels.push(this);
      }
    },
  );
  otherTab = new BroadcastChannel("beancount-session");
  otherTab.onmessage = ({ data }) => heard.push(data);
});
afterEach(() => {
  channels.forEach((channel) => channel.close());
  channels = [];
  closeTabs.abort();
  vi.mocked(window.addEventListener).mockRestore();
  vi.unstubAllGlobals();
});

describe("a read of the signed-in user that fails", () => {
  it("brings back the user whom a Refresh dropped", async () => {
    const tab = await openTab();
    expect(await tab.ask(user("alice"))).toBe("alice");
    tab.clear();
    expect(await tab.ask(lost)).toBe("alice");
    expect(tab.cached()).toBe("alice");
    const failure = { errors: [{ message: "Internal" }] };
    expect(await tab.ask(failure)).toBe("alice");
  });

  it("brings back nobody when the server has said nobody, or never knew", async () => {
    const tab = await openTab();
    expect(await tab.ask(lost)).toBe("unavailable");
    expect(await tab.ask(user("alice"))).toBe("alice");
    expect(await tab.ask(user(null))).toBe("signed-out");
    tab.clear();
    expect(await tab.ask(lost)).toBe("unavailable");
    expect(tab.cached()).toBeUndefined();
  });

  it.each([
    ["another read was refused", "refused", lost],
    ["another read was refused, and a late answer", "refused", user("alice")],
    ["the user signed out", "signed out", lost],
    ["the user signed out, and a late answer", "signed out", user("alice")],
    ["another user signed in", "signed in", lost],
    ["another user signed in, and a late answer", "signed in", user("alice")],
  ])("brings back nobody after %s", async (_, end, late) => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    // Sent before the session ends, and answered after.
    const sent = tab.client
      .query({ query: GetCurrentUserDocument, fetchPolicy: "network-only" })
      .catch(() => undefined);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    if (end === "refused") {
      const read = tab.read();
      await reply("GetLatestLedgerCommit", refusal);
      await read;
      expect(hardNavigate).toHaveBeenCalledOnce();
    } else if (end === "signed out") {
      const logout = tab.client.mutate({ mutation: LogoutDocument });
      await reply("Logout", {
        data: { logout: { __typename: "LogoutResponse", success: true } },
      });
      await logout;
      await vi.waitFor(() => expect(heard).toEqual(["signed-out"]));
    } else {
      const signIn = tab.client.mutate({
        mutation: SignInDocument,
        variables: { email: "bob@example.test", password: "synthetic" },
      });
      await reply("SignIn", {
        data: {
          signIn: {
            __typename: "TokenAuthResponse",
            token: "synthetic",
            expireAt: "2027-12-31T00:00:00Z",
          },
        },
      });
      await signIn;
      await vi.waitFor(() => expect(heard).toEqual(["signed-in"]));
    }
    await reply("GetCurrentUser", late);
    await sent;
    expect(await tab.ask(lost)).toBe("unavailable");
    tab.clear();
    expect(await tab.ask(lost)).toBe("unavailable");
    expect(tab.cached()).toBeUndefined();

    // The next session is a new one, also of the same user.
    expect(await tab.ask(user("alice"))).toBe("alice");
    tab.clear();
    expect(await tab.ask(lost)).toBe("alice");
  });

  it("is repeated when the server answers a later request, and not for an earlier one", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    const earlier = tab.read();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await tab.ask(lost);
    await reply("GetLatestLedgerCommit", commit);
    await earlier;
    expect(waiting).toEqual([]);

    const later = tab.read();
    await reply("GetLatestLedgerCommit", commit);
    await later;
    await reply("GetCurrentUser", user("alice"));
    await vi.waitFor(() => expect(tab.cached()).toBe("alice"));
    expect(waiting).toEqual([]);
    expect(hardNavigate).not.toHaveBeenCalled();
  });
});

describe("what another tab does to the session", () => {
  it("takes the user away when they sign out there, whatever fails here", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    tab.clear();
    await tab.ask(lost);
    otherTab.postMessage("signed-out");
    await vi.waitFor(() => expect(hardNavigate).toHaveBeenCalledOnce());
    expect(await tab.ask(lost)).toBe("unavailable");
  });

  it("asks at once when somebody signs in there, and keeps nobody until told", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    otherTab.postMessage("signed-in");
    await reply("GetCurrentUser", lost);
    expect(await tab.ask(lost)).toBe("unavailable");

    otherTab.postMessage("signed-in");
    await reply("GetCurrentUser", user("alice"));
    await vi.waitFor(() => expect(tab.cached()).toBe("alice"));
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it("asks nothing on a page that has no user", async () => {
    const tab = await openTab();
    await tab.ask(user(null));
    otherTab.postMessage("signed-in");
    otherTab.postMessage("signed-out");
    await new Promise((done) => setTimeout(done, 50));
    expect(waiting).toEqual([]);
    expect(hardNavigate).not.toHaveBeenCalled();
  });
});

/** The page was emptied, and loads anew. Bob's name never came near it. */
async function expectPageLeft(tab: Tab) {
  await vi.waitFor(() => expect(reloadPage).toHaveBeenCalledOnce());
  expect(tab.cached()).not.toBe("bob");
}

describe("a page whose user is no longer the one signed in", () => {
  it("loads anew, and takes and sends nothing meanwhile", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    const settled = vi.fn();
    for (const ledgerId of ["alice/books", "alice/house"]) {
      tab.client
        .query({
          query: GetLatestLedgerCommitDocument,
          variables: { ledgerId },
        })
        .then(settled, settled);
    }
    void tab.ask(user("bob")).then(settled);
    await expectPageLeft(tab);
    expect(tab.cached()).toBe("alice");

    await reply("GetLatestLedgerCommit", commit);
    await reply("GetLatestLedgerCommit", lost);
    expect(
      tab.client.readQuery({
        query: GetLatestLedgerCommitDocument,
        variables: { ledgerId: "alice/books" },
      }),
    ).toBeNull();
    void tab.read();
    otherTab.postMessage("signed-in");
    await new Promise((done) => setTimeout(done, 50));
    expect(waiting).toEqual([]);
    expect(settled).not.toHaveBeenCalled();
    expect(reloadPage).toHaveBeenCalledOnce();
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it.each([
    ["they were still signed in", () => undefined],
    ["a Refresh had dropped them", (tab: Tab) => tab.clear()],
    ["they had signed out", (tab: Tab) => tab.ask(user(null))],
  ])("loads anew after a sign-in elsewhere when %s", async (_, before) => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    await before(tab);
    otherTab.postMessage("signed-in");
    await reply("GetCurrentUser", user("bob"));
    await expectPageLeft(tab);
  });

  it("loads anew when the server had drawn it for them, and a Refresh finds somebody else", async () => {
    const tab = await openTab();
    tab.client.writeQuery({
      query: GetCurrentUserDocument,
      data: { userProfile: profile("alice") },
    });
    void tab.read();
    await reply("GetLatestLedgerCommit", commit);
    tab.clear();
    void tab.ask(user("bob"));
    await expectPageLeft(tab);
  });

  it("loads anew after signing out and in again as somebody else elsewhere", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    otherTab.postMessage("signed-out");
    await vi.waitFor(() => expect(hardNavigate).toHaveBeenCalledOnce());
    // The sign-in page has not loaded, or a draft has kept this one.
    otherTab.postMessage("signed-in");
    await reply("GetCurrentUser", user("bob"));
    await expectPageLeft(tab);
  });

  it("loads anew when somebody else signs in on it", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    await tab.ask(user(null));
    await tab.signIn();
    void tab.ask(user("bob"));
    await expectPageLeft(tab);
  });

  it("loads anew when it never knew its user", async () => {
    const tab = await openTab();
    await tab.ask(lost);
    otherTab.postMessage("signed-in");
    await new Promise((done) => setTimeout(done, 50));
    void tab.ask(user("bob"));
    await expectPageLeft(tab);
  });

  it("is not taken for theirs by an answer from before they came", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    void tab.client.query({
      query: GetCurrentUserDocument,
      fetchPolicy: "network-only",
    });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    otherTab.postMessage("signed-in");
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    await reply("GetCurrentUser", user("alice"));
    expect(reloadPage).not.toHaveBeenCalled();
    await reply("GetCurrentUser", user("bob"));
    await expectPageLeft(tab);
  });

  it("loads anew once, however many answers name somebody else", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    void tab.client.query({
      query: GetCurrentUserDocument,
      fetchPolicy: "network-only",
    });
    otherTab.postMessage("signed-in");
    otherTab.postMessage("signed-in");
    await vi.waitFor(() => expect(waiting).toHaveLength(3));
    for (const { answer } of waiting.splice(0).reverse()) answer(user("bob"));
    await expectPageLeft(tab);
    await new Promise((done) => setTimeout(done, 50));
    expect(waiting).toEqual([]);
    expect(reloadPage).toHaveBeenCalledOnce();
  });
});

describe("a page that stays", () => {
  afterEach(() => expect(reloadPage).not.toHaveBeenCalled());

  it("keeps its user, who signed in again after somebody else", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    const asked = tab.client.query({
      query: GetCurrentUserDocument,
      fetchPolicy: "network-only",
    });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    otherTab.postMessage("signed-in");
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    const [first, second] = waiting.splice(0);
    second.answer(user("alice"));
    // Bob's was the session when it was asked, and no longer is.
    first.answer(user("bob"));
    await reply("GetCurrentUser", user("alice"));
    expect((await asked).data?.userProfile?.username).toBe("alice");
    expect(tab.cached()).toBe("alice");
  });

  it("shows whoever signs in when it had no user", async () => {
    const tab = await openTab();
    await tab.ask(user(null));
    expect(await tab.ask(user("bob"))).toBe("bob");
    expect(tab.cached()).toBe("bob");
  });

  it("goes on with another user when it has dropped what it held", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    await tab.signOut();
    await tab.client.clearStore();
    tab.forget();
    await tab.signIn();
    expect(await tab.ask(user("bob"))).toBe("bob");
  });
});

describe("a page that loads for a user of whom no other tab was told", () => {
  let store: Map<string, string>;
  /** Lets every tab hear what was stored, and ask. */
  const settle = () => new Promise((done) => setTimeout(done, 50));

  beforeEach(() => {
    store = stubLocalStorage({});
    // As a browser tells the other tabs. The one that writes hears it here
    // too, and must not mind.
    const change = (key: string, newValue: string | null) => {
      const oldValue = store.get(key) ?? null;
      if (oldValue === newValue) return;
      if (newValue === null) store.delete(key);
      else store.set(key, newValue);
      window.dispatchEvent(
        new StorageEvent("storage", { key, oldValue, newValue }),
      );
    };
    localStorage.setItem = change;
    localStorage.removeItem = (key) => change(key, null);
  });

  it.each([
    ["at once", async () => undefined],
    ["after a sign-in page", () => loadTab(null)],
  ])("makes the page of somebody else load anew, %s", async (_, between) => {
    const tab = await loadTab("alice");
    await between();
    await loadTab("bob");
    await reply("GetCurrentUser", user("bob"));
    await expectPageLeft(tab);
    await settle();
    expect(waiting).toEqual([]);
    expect(heard).toEqual([]);
  });

  it("does so too when it could not be drawn for them, and learns it later", async () => {
    const tab = await loadTab("alice");
    const late = await loadTab(undefined);
    expect(await late.ask(lost)).toBe("unavailable");
    expect(await late.ask(user("bob"))).toBe("bob");
    await reply("GetCurrentUser", user("bob"));
    await expectPageLeft(tab);
  });

  it("leaves the page of the same user alone", async () => {
    const tab = await loadTab("alice");
    await loadTab("alice");
    await loadTab(null);
    await loadTab("alice");
    await settle();
    expect(waiting).toEqual([]);
    expect(tab.cached()).toBe("alice");
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("leaves the same user's pages alone that could not be drawn for them", async () => {
    await loadTab("alice");
    const first = await loadTab(undefined);
    const second = await loadTab(undefined);
    expect(await first.ask(user("alice"))).toBe("alice");
    await settle();
    expect(await second.ask(user("alice"))).toBe("alice");
    await settle();
    expect(waiting).toEqual([]);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("brings the same user back to a page that was signed out", async () => {
    const tab = await loadTab("alice");
    otherTab.postMessage("signed-out");
    await vi.waitFor(() => expect(hardNavigate).toHaveBeenCalledOnce());
    await loadTab(null);
    await loadTab("alice");
    await reply("GetCurrentUser", user("alice"));
    await settle();
    expect(waiting).toEqual([]);
    expect(reloadPage).not.toHaveBeenCalled();
    // The session is theirs again: a failed read keeps them on the page.
    tab.clear();
    expect(await tab.ask(lost)).toBe("alice");
  });

  it("asks nothing of a page that has no user", async () => {
    await loadTab(null);
    await loadTab("bob");
    await settle();
    expect(waiting).toEqual([]);
  });

  it("does not make two tabs ask in turns when each is told of another user", async () => {
    await loadTab("bob");
    await loadTab("alice");
    await reply("GetCurrentUser", user("bob"));
    await settle();
    expect(waiting).toEqual([]);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("stores the user's id and nothing else, until they sign out", async () => {
    const tab = await loadTab("alice");
    expect([...store.values()]).toEqual(["alice-id"]);
    const late = tab.client.query({
      query: GetCurrentUserDocument,
      fetchPolicy: "network-only",
    });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await tab.signOut();
    await reply("GetCurrentUser", user("alice"));
    await late;
    expect(store.size).toBe(0);
  });

  it("opens where the browser blocks storage", async () => {
    const unblock = blockLocalStorage();
    try {
      const tab = await loadTab("alice");
      expect(tab.cached()).toBe("alice");
      expect(await tab.ask(user(null))).toBe("signed-out");
      expect(await tab.ask(user("alice"))).toBe("alice");
    } finally {
      unblock();
    }
  });
});
