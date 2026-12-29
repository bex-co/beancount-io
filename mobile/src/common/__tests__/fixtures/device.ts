/**
 * A device for the app's real start-up: storage that outlives a launch, a
 * network, and stand-ins for the native modules and for React's hooks in the
 * splash. Every `launch()` loads the app's modules afresh over the same storage,
 * as a new process does; `resetDevice()` erases the device.
 */
import fs from "fs";
import path from "path";
import Module from "module";

const SRC = path.join(__dirname, "..", "..", "..");
const SERVER = "https://beancount.io/";
/** The app waits 1 s after a cache write before it saves; here, 5 ms. */
const SAVE_DEBOUNCE_MS = 5;

/** AsyncStorage: uninstalling the app erases it. */
export const sandbox = new Map<string, string>();
/** SecureStore: on iOS it outlives an uninstall. */
export const keychain = new Map<string, string>();

const HEALTHY = {
  /** An AsyncStorage key whose writes fail. */
  unwritableKey: "",
  keychainReadable: true,
  keychainDelayMs: 0,
  /** Runs before a Keychain delete; one that never settles stops it there. */
  beforeKeychainDelete: async () => undefined as void,
};
export const device = {
  ...HEALTHY,
  network: offline as (url: string, body: string) => unknown,
  /** Every storage write, in order. */
  writes: [] as string[],
};

/** The process now running; `resetDevice` and the next `launch` end it. */
let running = 0;

export function resetDevice() {
  running++;
  sandbox.clear();
  keychain.clear();
  Object.assign(device, HEALTHY, { network: offline, writes: [] });
}

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));
/** Long enough for a save that is due to have reached storage. */
export const settle = () => sleep(60);
export function offline(): never {
  throw new TypeError("Network request failed");
}

// One queue, as both platforms run AsyncStorage: operations finish in order.
let queue: Promise<unknown> = Promise.resolve();
function nextTurn(): Promise<unknown> {
  queue = queue.then(() => sleep(1));
  return queue;
}

let splashReady: () => void = () => undefined;

/** Storage as process `id` sees it. Once that ends, nothing it began happens. */
function storageStubs(id: number) {
  const after = async <T>(wait: Promise<unknown>, operation: () => T) => {
    await wait;
    if (id !== running) await new Promise(() => undefined);
    return operation();
  };
  return {
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: {
        getItem: (key: string) =>
          after(nextTurn(), () => sandbox.get(key) ?? null),
        setItem: (key: string, value: string) =>
          after(nextTurn(), () => {
            if (key === device.unwritableKey) throw new Error("No space left");
            sandbox.set(key, value);
            device.writes.push(`sandbox set ${key}`);
          }),
        removeItem: (key: string) =>
          after(nextTurn(), () => void sandbox.delete(key)),
        getAllKeys: () => after(nextTurn(), () => [...sandbox.keys()]),
      },
    },
    "expo-secure-store": {
      getItemAsync: (key: string) =>
        after(sleep(device.keychainDelayMs), () => {
          if (!device.keychainReadable) throw new Error("Keychain is locked");
          return keychain.get(key) ?? null;
        }),
      setItemAsync: (key: string, value: string) =>
        after(sleep(1), () => {
          keychain.set(key, value);
          device.writes.push(`keychain set ${key}`);
        }),
      deleteItemAsync: (key: string) =>
        after(device.beforeKeychainDelete(), () => {
          keychain.delete(key);
          device.writes.push(`keychain delete ${key}`);
        }),
    },
  };
}

const stubs: Record<string, unknown> = {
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
  "expo-web-browser": {},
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
  useState: () => [false, splashReady],
};

const loader = Module as unknown as {
  _load(id: string, parent: { filename?: string } | null, main: boolean): any;
  _resolveFilename(id: string, ...rest: unknown[]): string;
};
const load = loader._load;
const resolveFilename = loader._resolveFilename;
const nativeFetch = globalThis.fetch;

export function installDevice() {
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
    device.network(String(url), String(init?.body ?? ""))) as typeof fetch;
}

export function removeDevice() {
  loader._load = load;
  loader._resolveFilename = resolveFilename;
  globalThis.fetch = nativeFetch;
}

/** Start the app and wait until the splash hands over to the first screen. */
export async function launch() {
  Object.assign(stubs, storageStubs(++running));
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
type LaunchedApp = Awaited<ReturnType<typeof launch>>;

// --- Accounts ---------------------------------------------------------------

export const profile = (who: string) => ({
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

export const endpoints = {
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
export const oauthSession = (who: string, expiresInMs = 3_600_000) => ({
  ...endpoints,
  kind: "oauth",
  userId: who,
  tokenType: "Bearer",
  accessToken: `${who}-access`,
  accessTokenExpiresAt: Date.now() + expiresInMs,
  refreshToken: `${who}-refresh`,
});

/** The server, answering as `who`. */
export const serverFor = (who: string) => (url: string, body: string) => {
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
  if (url === endpoints.revocationEndpoint) return reply({});
  const { operationName, query } = JSON.parse(body);
  if (operationName === "GetLedger")
    return reply({ data: { getLedger: ledger(who) } });
  if (operationName === "ListLedgers")
    return reply({ data: { listLedgers: [ledger(who)] } });
  if (query.includes("userProfile"))
    return reply({ data: { userProfile: profile(who) } });
  throw new Error(`Unexpected operation ${operationName}`);
};

/** Come back from the browser signed in as `who`. */
export async function signInAs(
  app: LaunchedApp,
  who: string,
  network: typeof device.network = serverFor(who),
) {
  device.network = network;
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
}
