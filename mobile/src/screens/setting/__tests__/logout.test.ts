import type { OAuthSession } from "@/common/oauth/session-record";
import {
  device,
  endpoints,
  installDevice,
  keychain,
  launch,
  oauthSession as sessionOf,
  removeDevice,
  resetDevice,
  sandbox,
  serverFor,
} from "../../../common/__tests__/fixtures/device";
import { performLogout, type LogoutDependencies } from "../logout-action";

const oauthSession: OAuthSession = {
  kind: "oauth",
  serverUrl: "https://books.example.test/",
  issuer: "https://books.example.test",
  resource: "https://books.example.test/v1",
  tokenEndpoint: "https://books.example.test/api-gateway/oauth/token",
  revocationEndpoint: "https://books.example.test/api-gateway/oauth/revoke",
  clientId: "beancount-mobile",
  userId: "user-1",
  scopes: ["ledger.read"],
  tokenType: "Bearer",
  accessToken: "opaque-access",
  accessTokenExpiresAt: 123_456,
  refreshToken: "opaque-refresh",
};

function dependencies(events: string[]): LogoutDependencies {
  return {
    cancelRefreshes: async () => {
      events.push("cancel-refreshes");
    },
    revokeOAuth: async () => {
      events.push("revoke-oauth");
    },
    revokeLegacy: async (token) => {
      events.push(`revoke-legacy:${token}`);
    },
    clearLocalState: async () => {
      events.push("clear-local");
    },
    markSignedOut: async () => {
      events.push("mark-signed-out");
    },
  };
}

describe("performLogout", () => {
  it("revokes OAuth refresh access before clearing local account data", async () => {
    const events: string[] = [];
    await performLogout(oauthSession, dependencies(events));
    // w21/153: the next sign-in asks which account, marked after the wipe so
    // the wipe cannot erase it.
    expect(events).toEqual([
      "cancel-refreshes",
      "revoke-oauth",
      "clear-local",
      "mark-signed-out",
    ]);
  });

  it("preserves the legacy server logout path", async () => {
    const events: string[] = [];
    await performLogout(
      { kind: "legacy", userId: "user-1", authToken: "legacy-token" },
      dependencies(events),
    );
    expect(events[0]).toBe("cancel-refreshes");
    expect(events[1]).toBe("revoke-legacy:legacy-token");
    expect(events[2]).toBe("clear-local");
  });

  it("still clears local state when revocation is offline", async () => {
    const events: string[] = [];
    const deps = dependencies(events);
    deps.revokeOAuth = async () => {
      events.push("revoke-failed");
      throw new Error("offline");
    };

    await performLogout(oauthSession, deps);
    expect(events).toEqual([
      "cancel-refreshes",
      "revoke-failed",
      "clear-local",
      "mark-signed-out",
    ]);
  });

  // w21/352: revocation on a network that never answers held the sign-out for
  // the OS request timeout, with the account still on the device.
  it("goes on without a revocation that never answers", async () => {
    const events: string[] = [];
    const deps = dependencies(events);
    deps.revokeTimeoutMs = 10;
    deps.revokeOAuth = () => new Promise<void>(() => undefined);

    await performLogout(oauthSession, deps);
    expect(events).toEqual([
      "cancel-refreshes",
      "clear-local",
      "mark-signed-out",
    ]);
  });

  it("does not wait out the timeout when revocation answers", async () => {
    const events: string[] = [];
    const deps = dependencies(events);
    deps.revokeTimeoutMs = 60_000;
    const started = Date.now();
    await performLogout(oauthSession, deps);
    expect(Date.now() - started < 1000).toBe(true);
    expect(events[1]).toBe("revoke-oauth");
  });

  it("allows about five seconds by default", () => {
    const { REVOKE_TIMEOUT_MS } = require("../logout-action");
    expect(REVOKE_TIMEOUT_MS).toBe(5000);
  });
});

describe("the Settings log out button", () => {
  it("ignores repeat taps and shows a busy state", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs
      .readFileSync(path.join(__dirname, "../main-content.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      src.includes(
        "if(loggingOutRef.current)return;loggingOutRef.current=true;setLoggingOut(true);",
      ),
    ).toBe(true);
    expect(src.includes("busy={loggingOut}")).toBe(true);
    const button = fs
      .readFileSync(path.join(__dirname, "../list-item.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(button.includes("onPress={onPress}disabled={busy}")).toBe(true);
  });
});

// w21/967: a failing step of the wipe left the user signed in on a revoked token.
describe("performLogout when the local wipe fails", () => {
  it("still marks the sign-out and does not reject", async () => {
    const events: string[] = [];
    const deps = dependencies(events);
    deps.clearLocalState = async () => {
      events.push("clear-local");
      throw new Error("Keychain locked");
    };
    await performLogout(oauthSession, deps);
    expect(events).toEqual([
      "cancel-refreshes",
      "revoke-oauth",
      "clear-local",
      "mark-signed-out",
    ]);
  });

  it("clears the session even when the pending authorization will not delete, and the handler still routes", () => {
    const fs = require("fs");
    const path = require("path");
    const read = (...parts: string[]) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", "..", ...parts), "utf8")
        .replace(/\s+/g, "");
    const actions = read("common", "server-url-actions.ts");
    expect(
      actions.includes(
        "awaitclearPendingAuthorization().catch(()=>undefined);ledgerVar(null);",
      ),
    ).toBe(true);
    const content = read("screens", "setting", "main-content.tsx");
    expect(content.includes("try{awaitactionLogout(session);}catch{")).toBe(
      true,
    );
    expect(
      content.includes(
        'setLoggingOut(false);}router.replace("/auth/welcome");',
      ),
    ).toBe(true);
  });
});

describe("the refresh token a sign-out revokes", () => {
  let revoked: (string | null)[];
  let whileRevoking: () => Promise<unknown>;

  beforeAll(installDevice);
  afterAll(removeDevice);
  beforeEach(() => {
    resetDevice();
    sandbox.set("install-marker", "1");
    keychain.set("session", JSON.stringify(sessionOf("alice")));
    revoked = [];
    whileRevoking = async () => undefined;
    device.network = async (url, body) => {
      if (url === endpoints.revocationEndpoint) {
        revoked.push(new URLSearchParams(body).get("token"));
        if (revoked.length === 1) await whileRevoking();
      }
      return serverFor("alice")(url, body);
    };
  });

  /** The launched app, and the session its Log out button was drawn with. */
  async function signedIn() {
    await launch();
    const { sessionVar } =
      require("../../../common/vars/session") as typeof import("../../../common/vars/session");
    const { oauthTokenManager } =
      require("../../../common/oauth/oauth-token-manager") as typeof import("../../../common/oauth/oauth-token-manager");
    const { actionLogout } = require("../logout") as typeof import("../logout");
    return {
      sessionVar,
      drawnWith: sessionVar()!,
      refresh: () => oauthTokenManager.getAccessToken(true),
      actionLogout,
    };
  }

  it("is the one from a refresh since the button was drawn", async () => {
    const app = await signedIn();
    await app.refresh();
    await app.actionLogout(app.drawnWith);
    expect(revoked).toEqual(["alice-refresh-2"]);
    expect(app.sessionVar()).toBe(null);
  });

  it("is the one a refresh is still storing", async () => {
    const app = await signedIn();
    let signOut: Promise<void> | undefined;
    keychain.set = (key, value) => {
      if (value.includes("alice-refresh-2")) {
        signOut ??= app.actionLogout(app.drawnWith);
      }
      return Map.prototype.set.call(keychain, key, value);
    };
    try {
      await app.refresh().catch(() => undefined);
      await signOut;
    } finally {
      Reflect.deleteProperty(keychain, "set");
    }
    expect(revoked).toEqual(["alice-refresh-2"]);
    expect(app.sessionVar()).toBe(null);
    expect(keychain.has("session")).toBe(false);
  });

  it("includes one issued while the first was being revoked", async () => {
    const app = await signedIn();
    whileRevoking = app.refresh;
    await app.actionLogout(app.drawnWith);
    expect(revoked).toEqual(["alice-refresh", "alice-refresh-2"]);
    expect(app.sessionVar()).toBe(null);
  });

  it("is never that of another user or server", async () => {
    const others = [
      { userId: "bob" },
      { serverUrl: "https://books.example.test/" },
    ];
    for (const other of others) {
      revoked = [];
      keychain.set("session", JSON.stringify(sessionOf("alice")));
      const app = await signedIn();
      app.sessionVar({
        ...(app.drawnWith as OAuthSession),
        ...other,
        refreshToken: "other-refresh",
      });
      await app.actionLogout(app.drawnWith);
      expect(revoked).toEqual(["alice-refresh"]);
    }
  });
});
