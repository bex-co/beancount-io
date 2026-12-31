/**
 * What a failed read of the signed-in user may bring back, and what not
 * (w31-routine/710), through the browser's real client and links. The page
 * itself is in `routes/__tests__/user-not-read.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import {
  GetCurrentUserDocument,
  LogoutDocument,
  SignInDocument,
  GetLatestLedgerCommitDocument,
} from "@/graphql/definitions";

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));

type Name = "alice" | "bob";
const profile = (name: Name) => ({
  __typename: "UserProfileResponse",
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
    __typename: "UserLimits",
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
  const client = createApolloCsrClient();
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
  };
}

let otherTab: BroadcastChannel;
let heard: unknown[];
/** Each test opens its own tab; those of the tests before are closed. */
let channels: BroadcastChannel[] = [];

beforeEach(() => {
  waiting = [];
  heard = [];
  vi.mocked(hardNavigate).mockClear();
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

  it("brings back the newer user, also straight after the answer", async () => {
    const tab = await openTab();
    await tab.ask(user("alice"));
    await tab.ask(user("bob"));
    tab.clear();
    expect(await tab.ask(lost)).toBe("bob");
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
    await reply("GetCurrentUser", user("bob"));
    await vi.waitFor(() => expect(tab.cached()).toBe("bob"));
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
    await reply("GetCurrentUser", user("bob"));
    await vi.waitFor(() => expect(tab.cached()).toBe("bob"));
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
