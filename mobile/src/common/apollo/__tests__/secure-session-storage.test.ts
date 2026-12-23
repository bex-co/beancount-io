import {
  device,
  installDevice,
  keychain,
  launch,
  oauthSession,
  removeDevice,
  resetDevice,
  sandbox,
  serverFor,
  signInAs,
} from "../../__tests__/fixtures/device";

describe("secureSessionStorage", () => {
  const secureStorePath = require.resolve("expo-secure-store");
  const asyncStoragePath =
    require.resolve("@react-native-async-storage/async-storage");

  let originalSecureStoreModule: NodeModule | undefined;
  let originalAsyncStorageModule: NodeModule | undefined;

  const secureStoreMock = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    getItemAsync: async (_key: string) => null as string | null,
    setItemAsync: async (_key: string, _value: string, _options?: object) => {},
    deleteItemAsync: async (_key: string) => {},
  };

  const asyncStorageMock = {
    getItem: async (_key: string) => null as string | null,
    removeItem: async (_key: string) => {},
  };

  let secureSessionStorage: typeof import("../secure-session-storage").secureSessionStorage;

  beforeEach(() => {
    originalSecureStoreModule = require.cache[secureStorePath];
    originalAsyncStorageModule = require.cache[asyncStoragePath];

    secureStoreMock.getItemAsync = async () => null;
    secureStoreMock.setItemAsync = async () => {};
    secureStoreMock.deleteItemAsync = async () => {};
    asyncStorageMock.getItem = async () => null;
    asyncStorageMock.removeItem = async () => {};

    require.cache[secureStorePath] = {
      exports: secureStoreMock,
    } as NodeModule;
    require.cache[asyncStoragePath] = {
      exports: asyncStorageMock,
    } as NodeModule;

    const modulePath = require.resolve("../secure-session-storage");
    delete require.cache[modulePath];
    ({ secureSessionStorage } = require("../secure-session-storage"));
  });

  afterEach(() => {
    const modulePath = require.resolve("../secure-session-storage");
    delete require.cache[modulePath];

    if (originalSecureStoreModule) {
      require.cache[secureStorePath] = originalSecureStoreModule;
    } else {
      delete require.cache[secureStorePath];
    }

    if (originalAsyncStorageModule) {
      require.cache[asyncStoragePath] = originalAsyncStorageModule;
    } else {
      delete require.cache[asyncStoragePath];
    }
  });

  it("returns the secure value without reading AsyncStorage", async () => {
    const legacyReads: string[] = [];
    secureStoreMock.getItemAsync = async (key: string) =>
      key === "session" ? '{"userId":"u1"}' : null;
    asyncStorageMock.getItem = async (key: string) => {
      legacyReads.push(key);
      return null;
    };

    const value = await secureSessionStorage.getItem("session");

    expect(value).toBe('{"userId":"u1"}');
    expect(legacyReads).toEqual([]);
  });

  it("migrates a legacy AsyncStorage value into secure storage", async () => {
    const secureWrites: Array<{ key: string; value: string }> = [];
    const legacyRemovals: string[] = [];
    asyncStorageMock.getItem = async (key: string) =>
      key === "session" ? '{"userId":"legacy"}' : null;
    secureStoreMock.setItemAsync = async (key: string, value: string) => {
      secureWrites.push({ key, value });
    };
    asyncStorageMock.removeItem = async (key: string) => {
      legacyRemovals.push(key);
    };

    const value = await secureSessionStorage.getItem("session");

    expect(value).toBe('{"userId":"legacy"}');
    expect(secureWrites).toEqual([
      { key: "session", value: '{"userId":"legacy"}' },
    ]);
    expect(legacyRemovals).toEqual(["session"]);
  });

  it("returns null when neither store has a value", async () => {
    const value = await secureSessionStorage.getItem("session");
    expect(value).toBe(null);
  });

  it("writes only to secure storage", async () => {
    const secureWrites: Array<{ key: string; value: string }> = [];
    secureStoreMock.setItemAsync = async (key: string, value: string) => {
      secureWrites.push({ key, value });
    };

    await secureSessionStorage.setItem("session", '{"authToken":"t"}');

    expect(secureWrites).toEqual([
      { key: "session", value: '{"authToken":"t"}' },
    ]);
  });

  it("removes a leftover legacy value when secure storage has one", async () => {
    const legacyRemovals: string[] = [];
    secureStoreMock.getItemAsync = async () => '{"userId":"u1"}';
    asyncStorageMock.removeItem = async (key: string) => {
      legacyRemovals.push(key);
    };

    await secureSessionStorage.getItem("session");

    expect(legacyRemovals).toEqual(["session"]);
  });

  it("removes the legacy value only after the secure write", async () => {
    const calls: string[] = [];
    secureStoreMock.setItemAsync = async () => {
      await Promise.resolve();
      calls.push("secure write");
    };
    asyncStorageMock.removeItem = async () => {
      calls.push("legacy removal");
    };

    await secureSessionStorage.setItem("session", '{"authToken":"t"}');

    expect(calls).toEqual(["secure write", "legacy removal"]);
  });

  it("keeps the legacy value when the secure write fails", async () => {
    const legacyRemovals: string[] = [];
    asyncStorageMock.getItem = async () => '{"userId":"legacy"}';
    asyncStorageMock.removeItem = async (key: string) => {
      legacyRemovals.push(key);
    };
    secureStoreMock.setItemAsync = async () => {
      throw new Error("Keychain is locked");
    };

    const failures: string[] = [];
    const record = (error: Error) => void failures.push(error.message);
    await secureSessionStorage.getItem("session").catch(record);
    await secureSessionStorage.setItem("session", "{}").catch(record);

    expect(failures).toEqual(["Keychain is locked", "Keychain is locked"]);
    expect(legacyRemovals).toEqual([]);
  });

  it("creates entries that stay on this device", async () => {
    const options: unknown[] = [];
    secureStoreMock.setItemAsync = async (_key, _value, option) => {
      options.push(option);
    };
    asyncStorageMock.getItem = async () => '{"userId":"legacy"}';

    await secureSessionStorage.getItem("session");
    await secureSessionStorage.setItem("session", '{"authToken":"t"}');

    const thisDeviceOnly = { keychainAccessible: 6 };
    expect(options).toEqual([thisDeviceOnly, thisDeviceOnly]);
  });

  describe("signing out", () => {
    const { warn } = console;
    let calls: string[];
    beforeEach(() => {
      console.warn = () => undefined;
      calls = [];
      secureStoreMock.setItemAsync = async (_key, value) => {
        await Promise.resolve();
        calls.push(`write ${value}`);
      };
      secureStoreMock.deleteItemAsync = async (key) => {
        await Promise.resolve();
        calls.push(`delete ${key}`);
      };
      asyncStorageMock.removeItem = async () => {
        await Promise.resolve();
        calls.push("legacy removal");
      };
    });
    afterEach(() => {
      console.warn = warn;
    });

    it("overwrites the entry, then deletes it after the legacy one", async () => {
      await secureSessionStorage.setItem("session", "null");
      expect(calls).toEqual(["write null", "legacy removal", "delete session"]);
    });

    it("keeps the overwritten entry while a legacy one remains", async () => {
      asyncStorageMock.removeItem = async () => {
        throw new Error("Storage is unavailable");
      };
      await secureSessionStorage.setItem("session", "null");
      expect(calls).toEqual(["write null"]);
    });

    it("completes when the overwritten entry cannot be deleted", async () => {
      secureStoreMock.deleteItemAsync = async () => {
        throw new Error("Keychain is busy");
      };
      await secureSessionStorage.setItem("session", "null");
      expect(calls).toEqual(["write null", "legacy removal"]);
    });

    it("still deletes the entry when it cannot be overwritten", async () => {
      secureStoreMock.setItemAsync = async () => {
        throw new Error("Keychain is busy");
      };
      await secureSessionStorage.setItem("session", "null");
      expect(calls).toEqual(["legacy removal", "delete session"]);
    });

    it("finishes before a sign-in that follows at once is stored", async () => {
      await Promise.all([
        secureSessionStorage.setItem("session", "null"),
        secureSessionStorage.setItem("session", '{"userId":"bob"}'),
      ]);
      expect(calls).toEqual([
        "write null",
        "legacy removal",
        "delete session",
        'write {"userId":"bob"}',
        "legacy removal",
      ]);
    });
  });

  describe("when the legacy value cannot be removed", () => {
    const { warn } = console;
    beforeEach(() => {
      console.warn = () => undefined;
      asyncStorageMock.removeItem = async () => {
        throw new Error("Storage is unavailable");
      };
    });
    afterEach(() => {
      console.warn = warn;
    });

    it("still returns the secure value", async () => {
      secureStoreMock.getItemAsync = async () => '{"userId":"u1"}';
      expect(await secureSessionStorage.getItem("session")).toBe(
        '{"userId":"u1"}',
      );
    });

    it("still returns the migrated value", async () => {
      asyncStorageMock.getItem = async () => '{"userId":"legacy"}';
      expect(await secureSessionStorage.getItem("session")).toBe(
        '{"userId":"legacy"}',
      );
    });

    it("still completes a write", async () => {
      const secureWrites: string[] = [];
      secureStoreMock.setItemAsync = async (_key: string, value: string) => {
        secureWrites.push(value);
      };
      await secureSessionStorage.setItem("session", '{"authToken":"t"}');
      expect(secureWrites).toEqual(['{"authToken":"t"}']);
    });
  });
});

describe("a leftover legacy session across launches", () => {
  const { warn } = console;
  const legacySession = JSON.stringify({ userId: "alice", authToken: "old" });

  beforeAll(installDevice);
  afterAll(removeDevice);
  beforeEach(() => {
    resetDevice();
    sandbox.set("install-marker", "1");
    sandbox.set("session", legacySession);
    console.warn = () => undefined;
  });
  afterEach(() => {
    console.warn = warn;
  });

  it("is removed at launch when the Keychain already has a session", async () => {
    keychain.set("session", JSON.stringify(oauthSession("bob")));
    device.network = serverFor("bob");

    const app = await launch();

    expect(app.session()?.userId).toBe("bob");
    expect(sandbox.has("session")).toBe(false);
  });

  it("does not sign the user back in after a sign-out", async () => {
    // The Keychain cannot be read at this launch, so nothing is migrated.
    device.keychainReadable = false;
    const app = await launch();
    expect(app.session()).toBe(null);
    expect(sandbox.get("session")).toBe(legacySession);

    device.keychainReadable = true;
    await signInAs(app, "bob");
    expect(app.session()?.userId).toBe("bob");
    expect(sandbox.has("session")).toBe(false);

    await app.signOut();
    expect((await launch()).session()).toBe(null);

    // Nor when the Keychain holds no entry at all.
    keychain.delete("session");
    expect((await launch()).session()).toBe(null);
  });

  it("stays signed out when the legacy entry cannot be removed", async () => {
    keychain.set("session", JSON.stringify(oauthSession("bob")));
    device.network = serverFor("bob");
    sandbox.delete = (key) => {
      if (key !== "session") return Map.prototype.delete.call(sandbox, key);
      throw new Error("Storage is busy");
    };
    try {
      const app = await launch();
      expect(app.session()?.userId).toBe("bob");
      await app.signOut();
      expect(sandbox.get("session")).toBe(legacySession);
      expect((await launch()).session()).toBe(null);
    } finally {
      Reflect.deleteProperty(sandbox, "delete");
    }
  });
});

describe("the session entry across a sign-out", () => {
  beforeAll(installDevice);
  afterAll(removeDevice);
  beforeEach(() => {
    resetDevice();
    sandbox.set("install-marker", "1");
    keychain.set("session", JSON.stringify(oauthSession("alice")));
    device.network = serverFor("alice");
  });

  it("is kept at launch, deleted at sign-out and created at sign-in", async () => {
    const app = await launch();
    expect(app.session()?.userId).toBe("alice");
    expect(device.writes.includes("keychain delete session")).toBe(false);

    await app.signOut();
    expect(keychain.has("session")).toBe(false);
    const next = await launch();
    expect(next.session()).toBe(null);

    await signInAs(next, "bob");
    expect((await launch()).session()?.userId).toBe("bob");
  });

  it("reads as signed out when the entry could not be deleted", async () => {
    // iOS resolves a delete that failed.
    keychain.delete = (key) =>
      key === "session" ? false : Map.prototype.delete.call(keychain, key);
    try {
      await (await launch()).signOut();
      expect(keychain.get("session")).toBe("null");
      expect((await launch()).session()).toBe(null);
    } finally {
      Reflect.deleteProperty(keychain, "delete");
    }
  });
});
