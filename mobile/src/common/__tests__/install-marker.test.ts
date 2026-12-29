import { onFreshInstall, type SandboxStorage } from "../install-marker";
import {
  device,
  endpoints,
  installDevice,
  keychain,
  launch,
  oauthSession,
  removeDevice,
  resetDevice,
  sandbox,
  serverFor,
  signInAs,
  sleep,
} from "./fixtures/device";

/**
 * w21/154: iOS keeps Keychain items across an uninstall, so a reinstall
 * restored the previous account's session.
 */
describe("onFreshInstall", () => {
  function storageWith(initial: Record<string, string>) {
    const values = { ...initial };
    const calls: string[] = [];
    const storage: SandboxStorage = {
      getItem: async (key) => values[key] ?? null,
      setItem: async (key, value) => {
        calls.push(`set ${key}`);
        values[key] = value;
      },
      getAllKeys: async () => Object.keys(values),
    };
    const forget = async () => void calls.push("forget");
    return { storage, values, calls, forget };
  }

  it("forgets once in an empty sandbox, then records the install", async () => {
    const { storage, calls, forget } = storageWith({});
    await onFreshInstall(storage, forget);
    expect(calls).toEqual(["forget", "set install-marker"]);
    await onFreshInstall(storage, forget);
    expect(calls).toEqual(["forget", "set install-marker"]);
  });

  it("records nothing until forgetting has finished", async () => {
    const { storage, values } = storageWith({});
    let finish: () => void = () => undefined;
    const run = onFreshInstall(
      storage,
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    await sleep(5);
    expect(values).toEqual({});
    finish();
    await run;
    expect(values).toEqual({ "install-marker": "1" });
  });

  it("records the install when forgetting fails", async () => {
    const { storage, values } = storageWith({});
    await onFreshInstall(storage, () => Promise.reject(new Error("no")));
    expect(values).toEqual({ "install-marker": "1" });
  });

  it("never forgets in a sandbox that holds anything", async () => {
    const { storage, calls, forget } = storageWith({ ledger: '"alice/books"' });
    await onFreshInstall(storage, forget);
    expect(calls).toEqual(["set install-marker"]);
  });

  it("neither forgets nor records when the sandbox cannot be read", async () => {
    const { storage, calls, forget } = storageWith({});
    storage.getAllKeys = () => Promise.reject(new Error("unreadable"));
    const outcome = await onFreshInstall(storage, forget).then(
      () => "done",
      () => "failed",
    );
    expect(outcome).toBe("failed");
    expect(calls).toEqual([]);
  });
});

describe("the first launch of an install", () => {
  const { error } = console;
  beforeAll(installDevice);
  afterAll(removeDevice);
  beforeEach(() => {
    resetDevice();
    device.network = serverFor("alice");
    // The app reports a session it could not read, as some of these launches do.
    console.error = (...args: unknown[]) => {
      if (!String(args[0]).startsWith("Failed to load session")) error(...args);
    };
  });
  afterEach(() => {
    console.error = error;
  });

  const storeSession = (who: string) =>
    keychain.set("session", JSON.stringify(oauthSession(who)));

  describe("after an update", () => {
    /** What an app from before the marker existed leaves for this one. */
    function installedBeforeTheMarker() {
      storeSession("alice");
      sandbox.set("ledgerId", JSON.stringify("alice/books"));
    }

    it("keeps an install from before the marker signed in", async () => {
      installedBeforeTheMarker();
      expect((await launch()).session()?.userId).toBe("alice");
      expect(sandbox.get("install-marker")).toBe("1");
      expect(keychain.has("oauth-account-choice-next")).toBe(false);
      expect((await launch()).session()?.userId).toBe("alice");
    });

    it("keeps an install that has the marker signed in", async () => {
      storeSession("alice");
      sandbox.set("install-marker", "1");
      expect((await launch()).session()?.userId).toBe("alice");
      expect((await launch()).session()?.userId).toBe("alice");
    });

    it("keeps a session stored before the Keychain held it", async () => {
      const legacy = { userId: "alice", authToken: "legacy" };
      sandbox.set("session", JSON.stringify(legacy));
      expect((await launch()).session()?.userId).toBe("alice");
      expect((await launch()).session()?.userId).toBe("alice");
    });

    it("keeps the session of a launch that could not read it", async () => {
      installedBeforeTheMarker();
      device.keychainReadable = false;
      await launch();
      device.keychainReadable = true;
      expect((await launch()).session()?.userId).toBe("alice");
    });

    it("stays signed in when the marker cannot be written", async () => {
      installedBeforeTheMarker();
      device.unwritableKey = "install-marker";
      expect((await launch()).session()?.userId).toBe("alice");
      expect((await launch()).session()?.userId).toBe("alice");
    });
  });

  describe("after a reinstall", () => {
    it("opens signed out, and records the install last", async () => {
      storeSession("alice");
      keychain.set("oauth-pending-authorization", "{}");
      const revoked: string[] = [];
      device.network = (url, body) => {
        if (url === endpoints.revocationEndpoint) revoked.push(body);
        return serverFor("alice")(url, body);
      };
      expect((await launch()).session()).toBe(null);
      // w21/318: the next Sign In asks for an account choice.
      expect(device.writes).toEqual([
        "keychain set oauth-account-choice-next",
        "keychain set session",
        "keychain delete session",
        "keychain delete oauth-pending-authorization",
        "sandbox set install-marker",
      ]);
      expect(keychain.has("oauth-pending-authorization")).toBe(false);
      expect(revoked.length).toBe(1);
      expect(revoked[0].includes("token=alice-refresh&")).toBe(true);
      expect((await launch()).session()).toBe(null);
    });

    it("opens signed out when the session could not be deleted", async () => {
      storeSession("alice");
      // iOS resolves a delete that failed.
      keychain.delete = (key) =>
        key === "session" ? false : Map.prototype.delete.call(keychain, key);
      try {
        expect((await launch()).session()).toBe(null);
        expect(keychain.get("session")).toBe("null");
        expect((await launch()).session()).toBe(null);
      } finally {
        Reflect.deleteProperty(keychain, "delete");
      }
    });

    // w21/442: Android finds none after an uninstall, yet keeps the browser's
    // cookies.
    it("asks for an account choice when it finds no session", async () => {
      expect((await launch()).session()).toBe(null);
      expect(keychain.get("oauth-account-choice-next")).toBe("1");
    });

    it("opens signed out when the stored session cannot be read", async () => {
      storeSession("alice");
      device.keychainReadable = false;
      expect((await launch()).session()).toBe(null);
      expect(keychain.has("session")).toBe(false);
      device.keychainReadable = true;
      expect((await launch()).session()).toBe(null);
    });

    it("counts a launch that never finished as not yet made", async () => {
      storeSession("alice");
      const cutShort = new Promise<void>((reached) => {
        device.beforeKeychainDelete = () => {
          reached();
          return new Promise(() => undefined);
        };
      });
      await Promise.race([cutShort, launch()]);
      expect(device.writes).toEqual([
        "keychain set oauth-account-choice-next",
        "keychain set session",
      ]);
      expect(sandbox.size).toBe(0);
      device.beforeKeychainDelete = async () => undefined;
      expect((await launch()).session()).toBe(null);
      expect(sandbox.get("install-marker")).toBe("1");
    });
  });

  describe("then a sign-in", () => {
    it("stays signed in at the next launch", async () => {
      storeSession("alice");
      await signInAs(await launch(), "bob");
      expect((await launch()).session()?.userId).toBe("bob");
      expect((await launch()).session()?.userId).toBe("bob");
    });

    it("stays signed in though the marker could not be written", async () => {
      device.unwritableKey = "install-marker";
      await signInAs(await launch(), "bob");
      // Whatever the signed-in app saves makes the sandbox a known one.
      for (let i = 0; i < 100 && !sandbox.has("ledgerId"); i++) await sleep(20);
      expect((await launch()).session()?.userId).toBe("bob");
      expect((await launch()).session()?.userId).toBe("bob");
      expect(sandbox.has("install-marker")).toBe(false);
    });
  });
});
