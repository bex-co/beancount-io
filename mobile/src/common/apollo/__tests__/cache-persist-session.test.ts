/**
 * When the Apollo cache is restored and saved: across launch, token refresh,
 * sign-out and the next sign-in. Runs the app's real splash, session, token,
 * sign-in and sign-out modules with the real persistor; only native modules,
 * React's hooks in the splash, and the network are stand-ins. Every `launch()`
 * loads the modules afresh over the same device storage, as a new process does.
 */
import fs from "fs";
import path from "path";
import Module from "module";
import { ApolloLink, gql, Observable } from "@apollo/client";
import type { FetchResult, Observer } from "@apollo/client";

const SRC = path.join(__dirname, "..", "..", "..");
const CACHE_KEY = "apollo-cache-persist";
const SERVER = "https://beancount.io/";
/** The app waits 1 s after a cache write before it saves; here, 5 ms. */
const SAVE_DEBOUNCE_MS = 5;

// --- The device: storage that outlives a launch, and the network ----------

const sandbox = new Map<string, string>();
const keychain = new Map<string, string>();
let keychainDelayMs = 0;
let keychainReadable = true;
let network: (url: string, body: string) => unknown;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Long enough for a save that is due to have reached storage. */
const settle = () => sleep(60);
const offline = () => {
  throw new TypeError("Network request failed");
};

// One queue, as both platforms run AsyncStorage: operations finish in order.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(operation: () => T): Promise<T> {
  const done = queue.then(() => sleep(1)).then(operation);
  queue = done;
  return done;
}

let splashReady: () => void = () => undefined;

const stubs: Record<string, unknown> = {
  "@react-native-async-storage/async-storage": {
    __esModule: true,
    default: {
      getItem: (key: string) => inOrder(() => sandbox.get(key) ?? null),
      setItem: (key: string, value: string) =>
        inOrder(() => void sandbox.set(key, value)),
      removeItem: (key: string) => inOrder(() => void sandbox.delete(key)),
      getAllKeys: () => inOrder(() => [...sandbox.keys()]),
    },
  },
  "expo-secure-store": {
    getItemAsync: async (key: string) => {
      await sleep(keychainDelayMs);
      if (!keychainReadable) throw new Error("Keychain is locked");
      return keychain.get(key) ?? null;
    },
    setItemAsync: async (key: string, value: string) => {
      await sleep(1);
      keychain.set(key, value);
    },
    deleteItemAsync: async (key: string) => void keychain.delete(key),
  },
  "expo-splash-screen": {
    preventAutoHideAsync: () => undefined,
    setOptions: () => undefined,
    hideAsync: () => undefined,
  },
  "expo-font": { loadAsync: async () => undefined },
  "@expo/vector-icons": { Ionicons: { font: {} } },
  "expo-constants": { __esModule: true, default: { expoConfig: {} } },
  "expo-file-system/legacy": { cacheDirectory: null },
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "expo-router": { router: { replace: () => undefined } },
  "expo-updates": { isEnabled: false },
  "react-native": {
    DevSettings: {},
    I18nManager: { isRTL: false },
    Platform: { OS: "ios", select: (o: { ios?: unknown }) => o.ios },
    StyleSheet: { create: (styles: unknown) => styles },
    View: "View",
  },
};

/** React for the splash alone: mounts it once and reports when it is ready. */
const splashReact = {
  memo: (component: unknown) => component,
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useState: () => [false, () => splashReady()],
};

const loader = Module as unknown as {
  _load(id: string, parent: { filename?: string } | null, main: boolean): any;
  _resolveFilename(id: string, ...rest: unknown[]): string;
};
const load = loader._load;
const resolveFilename = loader._resolveFilename;
const nativeFetch = globalThis.fetch;

function installDevice() {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  loader._resolveFilename = function (id, ...rest) {
    if (!id.startsWith("@/")) return resolveFilename.call(this, id, ...rest);
    const base = path.join(SRC, id.slice(2));
    const file = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
      .map((suffix) => base + suffix)
      .find((name) => fs.existsSync(name) && fs.statSync(name).isFile());
    if (!file) throw new Error(`No module ${id}`);
    return file;
  };
  loader._load = function (id, parent, main) {
    if (id in stubs) return stubs[id];
    if (id === "react" && parent?.filename?.endsWith("splash-provider.tsx")) {
      return splashReact;
    }
    const real = load.call(this, id, parent, main);
    if (id !== "apollo3-cache-persist") return real;
    return {
      AsyncStorageWrapper: real.AsyncStorageWrapper,
      CachePersistor: class extends real.CachePersistor {
        constructor(options: object) {
          super({ ...options, debounce: SAVE_DEBOUNCE_MS });
        }
      },
    };
  };
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) =>
    network(String(url), String(init?.body ?? ""))) as typeof fetch;
}

function removeDevice() {
  loader._load = load;
  loader._resolveFilename = resolveFilename;
  globalThis.fetch = nativeFetch;
}

/** Start the app and wait until the splash hands over to the first screen. */
async function launch() {
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(SRC) && !file.includes("__tests__")) {
      delete require.cache[file];
    }
  }
  const from = (file: string) => require(path.join(SRC, "common", file));
  const ready = new Promise<void>((resolve) => {
    splashReady = resolve;
  });
  from("providers/splash-provider/splash-provider.tsx").SplashProvider({
    children: null,
  });
  await ready;
  const app = {
    client: from("apollo/client.ts")
      .apolloClient as import("@apollo/client").ApolloClient<object>,
    session: from("vars/session.ts").sessionVar as () => {
      userId: string;
      accessToken?: string;
    } | null,
    signIn: from("oauth/authorization-completion.ts")
      .completeOAuthAuthorization as (url: string) => Promise<unknown>,
    signOut: from("server-url-actions.ts")
      .clearServerScopedState as () => Promise<void>,
  };
  return { ...app, inMemory: () => JSON.stringify(app.client.extract()) };
}

// --- Two accounts ----------------------------------------------------------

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
const profile = (who: string) => ({
  __typename: "UserProfileResponse",
  id: who,
  email: `${who}@example.test`,
});
const ledger = (who: string) => ({
  __typename: "Ledger",
  id: `${who}/books`,
  name: "books",
  fullName: `${who}/books`,
  private: true,
  empty: false,
  size: 1,
  createdAt: "2026-01-01T00:00:00Z",
  description: null,
  permissions: {
    __typename: "LedgerPermissions",
    admin: true,
    pull: true,
    push: true,
  },
});

const endpoints = {
  serverUrl: SERVER,
  issuer: "https://beancount.io",
  resource: "https://beancount.io/v1",
  tokenEndpoint: "https://beancount.io/api-gateway/oauth/token",
  revocationEndpoint: "https://beancount.io/api-gateway/oauth/revoke",
  clientId: "beancount-mobile",
  scopes: [
    "openid",
    "offline_access",
    "ledger.read",
    "ledger.write",
    "ledger.admin",
  ],
};
const oauthSession = (who: string, expiresInMs = 3_600_000) => ({
  ...endpoints,
  kind: "oauth",
  userId: who,
  tokenType: "Bearer",
  accessToken: `${who}-access`,
  accessTokenExpiresAt: Date.now() + expiresInMs,
  refreshToken: `${who}-refresh`,
});

/** The server, answering as `who`. */
const serverFor = (who: string) => (url: string, body: string) => {
  const reply = (value: unknown) =>
    new Response(JSON.stringify(value), {
      headers: { "content-type": "application/json" },
    });
  if (url === endpoints.tokenEndpoint) {
    return reply({
      access_token: `${who}-access-2`,
      refresh_token: `${who}-refresh-2`,
      token_type: "Bearer",
      expires_in: 3600,
    });
  }
  const { operationName, query } = JSON.parse(body);
  if (operationName === "GetLedger")
    return reply({ data: { getLedger: ledger(who) } });
  if (operationName === "ListLedgers")
    return reply({ data: { listLedgers: [ledger(who)] } });
  if (query.includes("userProfile"))
    return reply({ data: { userProfile: profile(who) } });
  throw new Error(`Unexpected operation ${operationName}`);
};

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
  network = serverFor("alice");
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
    sandbox.clear();
    keychain.clear();
    keychainDelayMs = 0;
    keychainReadable = true;
    // The splash warns when it opens offline.
    console.warn = () => undefined;
  });
  afterEach(async () => {
    await settle();
    console.warn = warn;
  });

  it("shows the saved cache on a signed-in launch with no network", async () => {
    await aliceUsedTheApp();
    network = offline;
    // The session is read before the cache is, however long that takes.
    keychainDelayMs = 30;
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
    network = offline;
    const app = await launch();
    expect(app.session()?.userId).toBe("alice");
    expect(app.client.readQuery({ query: PROFILE })).toEqual(aliceProfile);
  });

  it("leaves the saved cache unread and in place on a signed-out launch", async () => {
    await aliceUsedTheApp();
    const before = saved();
    keychainReadable = false;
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
    keychainReadable = true;
    network = offline;
    const app = await launch();
    expect(app.client.readQuery({ query: PROFILE })).toEqual(aliceProfile);
  });

  it("keeps the cache and saves new reads when launch refreshes the token", async () => {
    await aliceUsedTheApp();
    keychain.set("session", JSON.stringify(oauthSession("alice", -1)));
    // Only what this launch reads can put the ledger back.
    sandbox.set(CACHE_KEY, saved()!.replace(/alice\/books/g, "alice/older"));
    network = serverFor("alice");
    const app = await launch();
    expect(app.session()?.accessToken).toBe("alice-access-2");
    await savedWith("alice/books");
    expect(saved()?.includes("alice@example.test")).toBe(true);
  });

  it("stays signed in with the cache when the token cannot be refreshed offline", async () => {
    await aliceUsedTheApp();
    keychain.set("session", JSON.stringify(oauthSession("alice", -1)));
    network = offline;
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
      network = serverFor("bob");
      const redirectUri = "io.beancount.ios:/oauth/callback";
      keychain.set(
        "oauth-pending-authorization",
        JSON.stringify({
          ...endpoints,
          flow: "sign_in",
          authorizationEndpoint: "https://beancount.io/api-gateway/oauth/auth",
          redirectUri,
          state: "state",
          codeVerifier: "verifier",
          createdAt: Date.now(),
        }),
      );
      const iss = encodeURIComponent(endpoints.issuer);
      await app.signIn(`${redirectUri}?code=code&state=state&iss=${iss}`);
      expect(app.session()?.userId).toBe("bob");
      expect(app.inMemory().includes("alice")).toBe(false);
      await savedWith("bob/books");
      expect(saved()?.includes("alice")).toBe(false);

      network = offline;
      const next = await launch();
      expect(next.session()?.userId).toBe("bob");
      expect(next.inMemory().includes("bob/books")).toBe(true);
    });
  }
});
