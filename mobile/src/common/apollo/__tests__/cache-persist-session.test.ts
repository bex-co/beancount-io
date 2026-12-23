/**
 * When the Apollo cache is restored and saved: across launch, token refresh,
 * sign-out and the next sign-in. Runs the app's real splash, session, token,
 * sign-in and sign-out modules with the real persistor; only native modules,
 * React's hooks in the splash, and the network are stand-ins. Every `launch()`
 * loads the modules afresh over the same device storage, as a new process does.
 */
import { ApolloLink, gql, Observable } from "@apollo/client";
import type { FetchResult, Observer } from "@apollo/client";

import {
  device,
  installDevice,
  keychain,
  launch,
  oauthSession,
  offline,
  profile,
  removeDevice,
  resetDevice,
  sandbox,
  serverFor,
  settle,
  signInAs,
  sleep,
} from "../../__tests__/fixtures/device";

const CACHE_KEY = "apollo-cache-persist";

const PROFILE = gql`
  query CurrentUser {
    userProfile {
      id
      email
    }
  }
`;
const RENAME = gql`
  mutation Rename {
    updateProfile {
      id
      email
    }
  }
`;
const saved = () => sandbox.get(CACHE_KEY) ?? null;
/** Wait for a save that holds `text`; a busy machine may take a while. */
async function savedWith(text: string) {
  for (let i = 0; i < 100 && !saved()?.includes(text); i++) await sleep(20);
  await settle();
  expect(saved()?.includes(text)).toBe(true);
}

/** Alice has used the app online: signed in, a ledger selected, cache saved. */
async function aliceUsedTheApp() {
  sandbox.set("install-marker", "1");
  sandbox.set("ledgerId", JSON.stringify("alice/books"));
  keychain.set("session", JSON.stringify(oauthSession("alice")));
  device.network = serverFor("alice");
  const app = await launch();
  await app.client.query({ query: PROFILE });
  await savedWith("alice@example.test");
  return app;
}

const aliceProfile = { userProfile: profile("alice") };

describe("the saved Apollo cache and the session", () => {
  const { warn } = console;
  beforeAll(installDevice);
  afterAll(removeDevice);
  beforeEach(() => {
    resetDevice();
    // The splash warns when it opens offline.
    console.warn = () => undefined;
  });
  afterEach(async () => {
    await settle();
    console.warn = warn;
  });

  it("shows the saved cache on a signed-in launch with no network", async () => {
    await aliceUsedTheApp();
    device.network = offline;
    // The session is read before the cache is, however long that takes.
    device.keychainDelayMs = 30;
    const app = await launch();
    expect(app.session()?.userId).toBe("alice");
    expect(app.client.readQuery({ query: PROFILE })).toEqual(aliceProfile);
    await settle();
    expect(saved()?.includes("alice@example.test")).toBe(true);
  });

  it("shows it for a session stored by an app from before server selection", async () => {
    await aliceUsedTheApp();
    keychain.clear();
    sandbox.set(
      "session",
      JSON.stringify({ userId: "alice", authToken: "legacy" }),
    );
    device.network = offline;
    const app = await launch();
    expect(app.session()?.userId).toBe("alice");
    expect(app.client.readQuery({ query: PROFILE })).toEqual(aliceProfile);
  });

  it("leaves the saved cache unread and in place on a signed-out launch", async () => {
    await aliceUsedTheApp();
    const before = saved();
    device.keychainReadable = false;
    const { error } = console;
    console.error = () => undefined;
    const signedOut = await launch();
    console.error = error;
    expect(signedOut.session()).toBe(null);
    expect(signedOut.client.extract()).toEqual({});
    // Signed out, a cache write saves nothing over it either.
    signedOut.client.writeQuery({
      query: PROFILE,
      data: { userProfile: profile("nobody") },
    });
    await settle();
    expect(saved()).toBe(before);

    // The Keychain answers again at the next launch: nothing was lost.
    device.keychainReadable = true;
    device.network = offline;
    const app = await launch();
    expect(app.client.readQuery({ query: PROFILE })).toEqual(aliceProfile);
  });

  /** Alice's session cannot be read at this launch; her saved cache stays. */
  async function launchWithoutAlicesSession() {
    await aliceUsedTheApp();
    device.keychainReadable = false;
    const { error } = console;
    console.error = () => undefined;
    const app = await launch();
    console.error = error;
    device.keychainReadable = true;
    expect(app.session()).toBe(null);
    expect(saved()?.includes("alice@example.test")).toBe(true);
    return app;
  }

  it("starts the next account from an empty saved cache, even if its first save fails", async () => {
    const app = await launchWithoutAlicesSession();
    device.unwritableKey = CACHE_KEY;
    // The persistor rethrows a failed save where nothing can catch it.
    const failedSaves: unknown[] = [];
    const onFailedSave = (reason: unknown) => void failedSaves.push(reason);
    process.on("unhandledRejection", onFailedSave);
    try {
      await signInAs(app, "bob");
      for (let i = 0; i < 100 && !failedSaves.length; i++) await sleep(20);
      await settle();
    } finally {
      process.off("unhandledRejection", onFailedSave);
    }
    expect(failedSaves.length > 0).toBe(true);

    device.unwritableKey = "";
    device.network = offline;
    const next = await launch();
    expect(next.session()?.userId).toBe("bob");
    expect(next.inMemory().includes("alice")).toBe(false);
    expect(saved()).toBe(null);
  });

  it("signs in and saves the new account's cache when the old one cannot be deleted", async () => {
    const app = await launchWithoutAlicesSession();
    let refused = 0;
    sandbox.delete = (key) => {
      if (key !== CACHE_KEY) return Map.prototype.delete.call(sandbox, key);
      refused++;
      throw new Error("Storage is busy");
    };
    try {
      await signInAs(app, "bob");
    } finally {
      Reflect.deleteProperty(sandbox, "delete");
    }
    expect(refused).toBe(1);
    expect(app.session()?.userId).toBe("bob");
    await savedWith("bob/books");
    expect(saved()?.includes("alice")).toBe(false);
  });

  it("keeps the cache and saves new reads when launch refreshes the token", async () => {
    await aliceUsedTheApp();
    keychain.set("session", JSON.stringify(oauthSession("alice", -1)));
    // Only what this launch reads can put the ledger back.
    sandbox.set(CACHE_KEY, saved()!.replace(/alice\/books/g, "alice/older"));
    device.network = serverFor("alice");
    const app = await launch();
    expect(app.session()?.accessToken).toBe("alice-access-2");
    await savedWith("alice/books");
    expect(saved()?.includes("alice@example.test")).toBe(true);
  });

  it("stays signed in with the cache when the token cannot be refreshed offline", async () => {
    await aliceUsedTheApp();
    keychain.set("session", JSON.stringify(oauthSession("alice", -1)));
    device.network = offline;
    const app = await launch();
    expect(app.session()?.userId).toBe("alice");
    expect(app.client.readQuery({ query: PROFILE })).toEqual(aliceProfile);
    await settle();
    expect(saved()?.includes("alice@example.test")).toBe(true);
  });

  const requests = {
    query: (client: import("@apollo/client").ApolloClient<object>) =>
      client.query({ query: PROFILE, fetchPolicy: "network-only" }),
    mutation: (client: import("@apollo/client").ApolloClient<object>) =>
      client.mutate({ mutation: RENAME }),
  };
  for (const [kind, send] of Object.entries(requests)) {
    it(`saves nothing once signed out, and starts the next sign-in from an empty store (${kind})`, async () => {
      const app = await aliceUsedTheApp();
      const online = app.client.link;
      let observer: Observer<FetchResult> | undefined;
      app.client.setLink(
        new ApolloLink(
          () =>
            new Observable<FetchResult>((o) => {
              observer = o;
            }),
        ),
      );
      const request = send(app.client).catch(() => undefined);
      const field = kind === "query" ? "userProfile" : "updateProfile";
      const stop = app.client.onClearStore(async () => {
        observer?.next?.({ data: { [field]: profile("alice") } });
        observer?.complete?.();
      });
      await app.signOut();
      stop();
      await request;
      await settle();
      expect(app.session()).toBe(null);
      expect(saved()).toBe(null);

      app.client.setLink(online);
      await signInAs(app, "bob");
      expect(app.session()?.userId).toBe("bob");
      expect(app.inMemory().includes("alice")).toBe(false);
      await savedWith("bob/books");
      expect(saved()?.includes("alice")).toBe(false);

      device.network = offline;
      const next = await launch();
      expect(next.session()?.userId).toBe("bob");
      expect(next.inMemory().includes("bob/books")).toBe(true);
    });
  }
});
