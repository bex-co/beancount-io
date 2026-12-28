import path from "path";
import {
  device,
  installDevice,
  keychain,
  launch,
  removeDevice,
  resetDevice,
  sandbox,
  settle,
  signInAs,
} from "./fixtures/device";

const DEFAULT = "https://beancount.io/";
const CUSTOM = "https://ledger.example.com/";
const KEY = "serverUrlOverride";

type Actions = typeof import("../server-url-actions");
type ServerUrl = typeof import("../vars/server-url");

/** The modules of the app now running; `launch()` loads them afresh. */
const actions = (): Actions =>
  require(path.join(__dirname, "..", "server-url-actions.ts"));
const address = (): ServerUrl =>
  require(path.join(__dirname, "..", "vars", "server-url.ts"));

const outcomeOf = (change: Promise<void>) =>
  change.then(
    () => "resolved",
    () => "rejected",
  );

describe("changing the server address", () => {
  const consoleError = console.error;
  let unhandled: unknown[] = [];
  let listeners: NodeJS.UnhandledRejectionListener[] = [];

  beforeEach(() => {
    resetDevice();
    installDevice();
    console.error = () => undefined;
    unhandled = [];
    listeners = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", (reason) => unhandled.push(reason));
  });

  afterEach(() => {
    process.removeAllListeners("unhandledRejection");
    for (const listener of listeners)
      process.on("unhandledRejection", listener);
    console.error = consoleError;
    removeDevice();
  });

  it("stores the new address and uses it", async () => {
    await launch();
    expect(await outcomeOf(actions().selectServerUrl(CUSTOM))).toBe("resolved");
    expect(address().getServerUrl()).toBe(CUSTOM);
    expect(sandbox.get(KEY)).toBe(JSON.stringify(CUSTOM));
  });

  it("reports an address it could not store, each time, and keeps the old one", async () => {
    await launch();
    device.unwritableKey = KEY;
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await outcomeOf(actions().selectServerUrl(CUSTOM))).toBe(
        "rejected",
      );
      expect(address().getServerUrl()).toBe(DEFAULT);
    }
    device.unwritableKey = "";
    expect(await outcomeOf(actions().selectServerUrl(CUSTOM))).toBe("resolved");
    expect(address().getServerUrl()).toBe(CUSTOM);
    await settle();
    expect(unhandled).toEqual([]);
  });

  it("reports a default it could not restore and keeps the chosen server", async () => {
    sandbox.set(KEY, JSON.stringify(CUSTOM));
    await launch();
    device.unwritableKey = KEY;
    expect(await outcomeOf(actions().restoreDefaultServerUrl())).toBe(
      "rejected",
    );
    expect(address().getServerUrl()).toBe(CUSTOM);
    device.unwritableKey = "";
    expect(await outcomeOf(actions().restoreDefaultServerUrl())).toBe(
      "resolved",
    );
    expect(address().getServerUrl()).toBe(DEFAULT);
    expect(sandbox.get(KEY)).toBe("null");
    await settle();
    expect(unhandled).toEqual([]);
  });

  it("is signed out on the old server after a failure, and a sign-in there lasts", async () => {
    const app = await launch();
    await signInAs(app, "alice");
    device.unwritableKey = KEY;
    expect(await outcomeOf(actions().selectServerUrl(CUSTOM))).toBe("rejected");
    expect(app.session()).toBe(null);
    expect((keychain.get("session") ?? "null").includes("alice")).toBe(false);
    expect(address().getServerUrl()).toBe(DEFAULT);

    await signInAs(app, "bob");
    await settle();
    const next = await launch();
    expect(address().getServerUrl()).toBe(DEFAULT);
    expect(next.session()?.userId).toBe("bob");
  });
});

describe("other persistent values", () => {
  it("still finish their flush when the write fails", async () => {
    resetDevice();
    installDevice();
    const consoleError = console.error;
    console.error = () => undefined;
    try {
      await launch();
      device.unwritableKey = "ledgerId";
      const { ledgerVar, flushLedger } = require(
        path.join(__dirname, "..", "vars", "ledger.ts"),
      );
      ledgerVar("alice/books");
      expect(await outcomeOf(flushLedger())).toBe("resolved");
      expect(sandbox.has("ledgerId")).toBe(false);
    } finally {
      console.error = consoleError;
      removeDevice();
    }
  });
});
