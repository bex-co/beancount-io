import { settle, installAppClock } from "../../__tests__/fixtures/app-clock";
import type { OAuthSession, Session } from "../session-record";
import {
  OAuthRefreshError,
  OAuthTokenManager,
  revokeOAuthSession,
} from "../token-manager";

const serverUrl = "https://books.example.test/";

function oauth(overrides: Partial<OAuthSession> = {}): OAuthSession {
  return {
    kind: "oauth",
    serverUrl,
    issuer: "https://books.example.test",
    resource: "https://books.example.test/v1",
    tokenEndpoint: "https://books.example.test/api-gateway/oauth/token",
    revocationEndpoint: "https://books.example.test/api-gateway/oauth/revoke",
    clientId: "beancount-mobile",
    userId: "user-1",
    scopes: ["ledger.read"],
    tokenType: "Bearer",
    accessToken: "access-old",
    accessTokenExpiresAt: 1_000,
    refreshToken: "refresh-old",
    ...overrides,
  };
}

function jsonResponse(ok: boolean, body: object): Response {
  return { ok, json: async () => body } as Response;
}

async function captureFailure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("OAuthTokenManager", () => {
  it("shares one refresh and releases callers after rotated credentials persist", async () => {
    let current: Session | null = oauth();
    let fetches = 0;
    const events: string[] = [];
    const manager = new OAuthTokenManager({
      getSession: () => current,
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      fetcher: (async () => {
        fetches += 1;
        return jsonResponse(true, {
          access_token: "access-new",
          refresh_token: "refresh-new",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "ledger.read",
        });
      }) as typeof fetch,
      persistSession: async (session) => {
        await Promise.resolve();
        current = session;
        events.push("persisted");
      },
      onTerminalFailure: async () => {
        events.push("terminal");
      },
    });

    const [first, second] = await Promise.all([
      manager.getAccessToken(),
      manager.getAccessToken(),
    ]);
    events.push("released");
    expect([first, second]).toEqual(["access-new", "access-new"]);
    expect(fetches).toBe(1);
    expect(events).toEqual(["persisted", "released"]);
    expect((current as OAuthSession).refreshToken).toBe("refresh-new");
  });

  it("keeps the session on offline and server failures", async () => {
    const session = oauth();
    let terminalCalls = 0;
    const manager = new OAuthTokenManager({
      getSession: () => session,
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      fetcher: (async () => {
        throw new Error("offline");
      }) as typeof fetch,
      persistSession: async () => {
        throw new Error("must not persist");
      },
      onTerminalFailure: async () => {
        terminalCalls += 1;
      },
    });
    const error = await captureFailure(manager.getAccessToken());
    expect(error instanceof OAuthRefreshError).toBe(true);
    expect((error as OAuthRefreshError).terminal).toBe(false);
    expect(terminalCalls).toBe(0);
  });

  it("clears exactly once for concurrent invalid_grant callers", async () => {
    const session = oauth();
    let terminalCalls = 0;
    const manager = new OAuthTokenManager({
      getSession: () => session,
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      fetcher: (async () =>
        jsonResponse(false, { error: "invalid_grant" })) as typeof fetch,
      persistSession: async () => {},
      onTerminalFailure: async () => {
        terminalCalls += 1;
      },
    });
    await Promise.all([
      captureFailure(manager.getAccessToken()),
      captureFailure(manager.getAccessToken()),
    ]);
    expect(terminalCalls).toBe(1);
  });

  // w21/329: a Log out that races an in-flight refresh invalidates it, but the
  // server's invalid_grant for it still ran the terminal callback and showed
  // "Your session ended" over a deliberate sign-out.
  it("does not report a terminal failure for a refresh a sign-out superseded", async () => {
    let current: Session | null = oauth();
    let terminalCalls = 0;
    let finishBody!: () => void;
    const manager = new OAuthTokenManager({
      getSession: () => current,
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      // The response has arrived; its body is still being read when the user
      // logs out.
      fetcher: (async () => ({
        ok: false,
        json: () =>
          new Promise<object>((resolve) => {
            finishBody = () => resolve({ error: "invalid_grant" });
          }),
      })) as unknown as typeof fetch,
      persistSession: async () => {},
      onTerminalFailure: async () => {
        terminalCalls += 1;
      },
    });
    const pending = captureFailure(manager.getAccessToken());
    await new Promise((resolve) => setTimeout(resolve, 0));
    manager.invalidatePendingRefreshes();
    current = null;
    finishBody();
    const error = await pending;
    expect(error instanceof OAuthRefreshError).toBe(true);
    expect(terminalCalls).toBe(0);
  });

  it("never sends a credential to another selected server or resource", async () => {
    let fetches = 0;
    const manager = new OAuthTokenManager({
      getSession: () => oauth({ resource: "https://attacker.example/v1" }),
      getServerUrl: () => serverUrl,
      fetcher: (async () => {
        fetches += 1;
        return jsonResponse(true, {});
      }) as typeof fetch,
      persistSession: async () => {},
      onTerminalFailure: async () => {},
    });
    expect(await manager.getAccessToken()).toBe(undefined);
    expect(fetches).toBe(0);
  });

  it("refreshes and revokes without cookies or redirects", async () => {
    const requests: Array<{ url: string; options?: RequestInit }> = [];
    const fetcher = (async (
      input: RequestInfo | URL,
      options?: RequestInit,
    ) => {
      requests.push({ url: String(input), options });
      return jsonResponse(true, {
        access_token: "access-new",
        refresh_token: "refresh-new",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "ledger.read",
      });
    }) as typeof fetch;
    let current: Session | null = oauth();
    const manager = new OAuthTokenManager({
      getSession: () => current,
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      fetcher,
      persistSession: async (session) => {
        current = session;
      },
      onTerminalFailure: async () => {},
    });

    await manager.getAccessToken();
    await revokeOAuthSession(oauth(), fetcher);

    expect(
      requests.map(({ url, options }) => [
        url,
        options?.credentials,
        options?.redirect,
      ]),
    ).toEqual([
      [oauth().tokenEndpoint, "omit", "error"],
      [oauth().revocationEndpoint, "omit", "error"],
    ]);
  });

  it("never sends a credential to a token or revocation endpoint off issuer", async () => {
    let fetches = 0;
    const unsafe = oauth({
      tokenEndpoint: "https://attacker.example/token",
      revocationEndpoint: "https://attacker.example/revoke",
    });
    const fetcher = (async () => {
      fetches += 1;
      return jsonResponse(true, {});
    }) as typeof fetch;
    const manager = new OAuthTokenManager({
      getSession: () => unsafe,
      getServerUrl: () => serverUrl,
      fetcher,
      persistSession: async () => {},
      onTerminalFailure: async () => {},
    });

    expect(await manager.getAccessToken()).toBe(undefined);
    expect(
      await captureFailure(revokeOAuthSession(unsafe, fetcher)),
    ).toBeTruthy();
    expect(fetches).toBe(0);
  });

  it("treats durable rotation failure as transient and does not release a token", async () => {
    const manager = new OAuthTokenManager({
      getSession: () => oauth(),
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      fetcher: (async () =>
        jsonResponse(true, {
          access_token: "access-new",
          refresh_token: "refresh-new",
          token_type: "Bearer",
          expires_in: 3600,
        })) as typeof fetch,
      persistSession: async () => {
        throw new Error("secure store unavailable");
      },
      onTerminalFailure: async () => {},
    });

    const error = await captureFailure(manager.getAccessToken());
    expect(error instanceof OAuthRefreshError).toBe(true);
    expect((error as OAuthRefreshError).terminal).toBe(false);
  });

  it("rejects scope drift and non-finite expiries without persisting", async () => {
    for (const responseBody of [
      {
        access_token: "access-expanded",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "ledger.read ledger.write",
      },
      {
        access_token: "access-unbounded",
        token_type: "Bearer",
        expires_in: Number.POSITIVE_INFINITY,
        scope: "ledger.read",
      },
    ]) {
      let persists = 0;
      const manager = new OAuthTokenManager({
        getSession: () => oauth(),
        getServerUrl: () => serverUrl,
        now: () => 10_000,
        fetcher: (async () => jsonResponse(true, responseBody)) as typeof fetch,
        persistSession: async () => {
          persists += 1;
        },
        onTerminalFailure: async () => {},
      });

      const error = await captureFailure(manager.getAccessToken());
      expect(error instanceof OAuthRefreshError).toBe(true);
      expect((error as OAuthRefreshError).terminal).toBe(false);
      expect(persists).toBe(0);
    }
  });

  it("returns a valid token without refreshing", async () => {
    const manager = new OAuthTokenManager({
      getSession: () => oauth({ accessTokenExpiresAt: 100_000 }),
      getServerUrl: () => serverUrl,
      now: () => 1_000,
      persistSession: async () => {},
      onTerminalFailure: async () => {},
    });
    expect(await manager.getAccessToken()).toBe("access-old");
  });

  it("cannot persist an old refresh after logout starts", async () => {
    let current: Session | null = oauth();
    let releaseResponse!: (response: Response) => void;
    let persists = 0;
    const manager = new OAuthTokenManager({
      getSession: () => current,
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      fetcher: (() =>
        new Promise<Response>((resolve) => {
          releaseResponse = resolve;
        })) as typeof fetch,
      persistSession: async (session) => {
        persists += 1;
        current = session;
      },
      onTerminalFailure: async () => {},
    });

    const refresh = manager.getAccessToken();
    const cancellation = manager.cancelPendingRefreshes();
    current = null;
    releaseResponse(
      jsonResponse(true, {
        access_token: "access-too-late",
        refresh_token: "refresh-too-late",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );

    const error = await captureFailure(refresh);
    await cancellation;
    expect(error instanceof OAuthRefreshError).toBe(true);
    expect(persists).toBe(0);
    expect(current).toBe(null);
  });

  it("does not let a new account join an old account's refresh", async () => {
    let current: Session | null = oauth();
    let releaseOld!: (response: Response) => void;
    let fetches = 0;
    const manager = new OAuthTokenManager({
      getSession: () => current,
      getServerUrl: () => serverUrl,
      now: () => 10_000,
      fetcher: (() => {
        fetches += 1;
        if (fetches === 1) {
          return new Promise<Response>((resolve) => {
            releaseOld = resolve;
          });
        }
        return Promise.resolve(
          jsonResponse(true, {
            access_token: "access-user-2",
            refresh_token: "refresh-user-2-rotated",
            token_type: "Bearer",
            expires_in: 3600,
          }),
        );
      }) as typeof fetch,
      persistSession: async (session) => {
        current = session;
      },
      onTerminalFailure: async () => {},
    });

    const oldRefresh = manager.getAccessToken();
    current = oauth({
      userId: "user-2",
      accessToken: "access-user-2-old",
      refreshToken: "refresh-user-2",
    });
    expect(await manager.getAccessToken()).toBe("access-user-2");
    releaseOld(
      jsonResponse(true, {
        access_token: "access-user-1-too-late",
        refresh_token: "refresh-user-1-too-late",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );

    const error = await captureFailure(oldRefresh);
    expect(error instanceof OAuthRefreshError).toBe(true);
    expect(fetches).toBe(2);
    expect((current as OAuthSession).userId).toBe("user-2");
    expect((current as OAuthSession).refreshToken).toBe(
      "refresh-user-2-rotated",
    );
  });
});

/**
 * w23-routine/555: on a connection that went dead after the refresh left, every
 * request of the app waited on it until the app was restarted.
 */
describe("a token refresh that gets no answer", () => {
  const clock = installAppClock();

  /** A signed-in app whose token has run out; the test answers its refreshes. */
  function signedIn() {
    const asked: {
      refreshToken: string | null;
      signal: AbortSignal;
      answer: (response: Response) => Promise<void>;
      fail: () => Promise<void>;
    }[] = [];
    const app = {
      session: oauth({ accessTokenExpiresAt: 0 }) as Session | null,
      signOuts: 0,
      /** Whether the server answers anything else. */
      reachable: true,
      checks: 0,
    };
    // An abort settles nothing, as on iOS once an answer has begun to arrive.
    const fetcher = (url: string, options: RequestInit) => {
      if (url !== oauth().tokenEndpoint) {
        app.checks += 1;
        expect(url).toBe("https://books.example.test/api-gateway/");
        expect(String(options.body).includes("refresh")).toBe(false);
        return app.reachable
          ? Promise.resolve(jsonResponse(true, {}))
          : new Promise<Response>(() => {});
      }
      return new Promise<Response>((resolve, reject) => {
        asked.push({
          refreshToken: new URLSearchParams(String(options.body)).get(
            "refresh_token",
          ),
          signal: options.signal!,
          answer: async (response) => {
            resolve(response);
            await settle();
          },
          fail: async () => {
            reject(new Error("The network connection was lost."));
            await settle();
          },
        });
      });
    };
    const manager = new OAuthTokenManager({
      getSession: () => app.session,
      getServerUrl: () => serverUrl,
      fetcher: fetcher as unknown as typeof fetch,
      persistSession: async (session) => {
        app.session = session;
      },
      onTerminalFailure: async () => {
        app.signOuts += 1;
        app.session = null;
      },
    });
    /** Asks for a token as a request does, and says how that went. */
    const request = () => {
      const sent = { outcome: "waiting" };
      manager.getAccessToken().then(
        (token) => (sent.outcome = `sent with ${token}`),
        (error: OAuthRefreshError) =>
          (sent.outcome = error.terminal ? "signed out" : "failed"),
      );
      return sent;
    };
    return Object.assign(app, { asked, manager, request });
  }

  const rotated = () =>
    jsonResponse(true, {
      access_token: "access-new",
      refresh_token: "refresh-new",
      token_type: "Bearer",
      expires_in: 3600,
    });

  it("fails the requests that wait on it, and keeps the session", async () => {
    const app = signedIn();
    const first = app.request();
    await clock.pass(20);
    const second = app.request();
    await clock.pass(9);
    expect([first.outcome, second.outcome]).toEqual(["waiting", "waiting"]);
    await clock.pass(6);
    expect([first.outcome, second.outcome]).toEqual(["failed", "failed"]);
    expect(app.asked.length).toBe(1);
    expect(app.signOuts).toBe(0);
    expect(app.session).toEqual(oauth({ accessTokenExpiresAt: 0 }));
  });

  // The server has replaced the refresh token: the app's old one is spent.
  it("takes an answer that comes after they failed", async () => {
    const app = signedIn();
    const failed = app.request();
    await clock.pass(120);
    expect(failed.outcome).toBe("failed");
    expect(app.asked[0].signal.aborted).toBe(false);
    await app.asked[0].answer(rotated());
    expect((app.session as OAuthSession).refreshToken).toBe("refresh-new");
    const next = app.request();
    await settle();
    expect(next.outcome).toBe("sent with access-new");
    expect(app.asked.length).toBe(1);
    expect(clock.running()).toBe(0);
  });

  it("fails a request that comes later after one look at the clock", async () => {
    const app = signedIn();
    app.request();
    await clock.pass(40);
    const later = app.request();
    await clock.pass(4);
    expect(later.outcome).toBe("waiting");
    await clock.pass(1);
    expect(later.outcome).toBe("failed");
    expect(app.asked.length).toBe(1);
  });

  // One refresh token that comes in twice more than 30 seconds apart ends the
  // grant. In a tunnel, both the refresh and its answer can still be under way.
  it("is not repeated while the server cannot be reached", async () => {
    const app = signedIn();
    app.reachable = false;
    for (let minute = 0; minute < 20; minute += 1) {
      app.request();
      await clock.pass(60);
    }
    app.reachable = true;
    // The longest pause before lost data is sent again.
    await clock.pass(120);
    app.request();
    expect(app.asked.length).toBe(1);
    await app.asked[0].answer(rotated());
    expect((app.session as OAuthSession).refreshToken).toBe("refresh-new");
    expect(app.signOuts).toBe(0);
  });

  it("is given up when the server answers all else, and the next request asks again", async () => {
    const app = signedIn();
    app.request();
    await clock.pass(179);
    expect(app.asked[0].signal.aborted).toBe(false);
    await clock.pass(1);
    expect(app.asked[0].signal.aborted).toBe(true);
    const next = app.request();
    expect(app.asked.map(({ refreshToken }) => refreshToken)).toEqual([
      "refresh-old",
      "refresh-old",
    ]);
    await app.asked[1].answer(rotated());
    expect(next.outcome).toBe("sent with access-new");
    expect(app.signOuts).toBe(0);
    expect(clock.running()).toBe(0);
  });

  it("starts that count again when the server was out of reach in between", async () => {
    const app = signedIn();
    app.request();
    await clock.pass(145);
    app.reachable = false;
    await clock.pass(30);
    app.reachable = true;
    await clock.pass(150);
    expect(app.asked[0].signal.aborted).toBe(false);
    await clock.pass(40);
    expect(app.asked[0].signal.aborted).toBe(true);
  });

  it("takes the answer that is there after ten minutes in the background", async () => {
    const app = signedIn();
    const request = app.request();
    await clock.pass(10);
    await clock.away(600);
    expect(request.outcome).toBe("waiting");
    await app.asked[0].answer(rotated());
    expect(request.outcome).toBe("sent with access-new");
    expect(app.asked.length).toBe(1);
  });

  it("does not count the time away as time without an answer", async () => {
    const app = signedIn();
    const request = app.request();
    await clock.pass(100);
    await clock.away(600);
    await clock.pass(5);
    expect(request.outcome).toBe("failed");
    await clock.pass(140);
    expect(app.asked[0].signal.aborted).toBe(false);
    await clock.pass(10);
    expect(app.asked[0].signal.aborted).toBe(true);
  });

  it("ends the session when the late answer is a refusal", async () => {
    const app = signedIn();
    const request = app.request();
    await clock.pass(60);
    await app.asked[0].answer(jsonResponse(false, { error: "invalid_grant" }));
    expect(app.signOuts).toBe(1);
    // The request had already failed, as an offline one.
    expect(request.outcome).toBe("failed");
  });

  it("does not hold a sign-out", async () => {
    const app = signedIn();
    const request = app.request();
    let cancelled = false;
    void app.manager.cancelPendingRefreshes().then(() => (cancelled = true));
    await settle();
    expect(cancelled).toBe(true);
    expect(request.outcome).toBe("failed");
    expect(clock.running()).toBe(0);
  });

  it("offline, each request fails at once and the next asks again", async () => {
    const app = signedIn();
    for (const attempt of [0, 1]) {
      const request = app.request();
      await app.asked[attempt].fail();
      expect(request.outcome).toBe("failed");
    }
    expect(app.asked.length).toBe(2);
    expect(app.checks).toBe(0);
    expect(clock.running()).toBe(0);
  });

  it("asks and times nothing when signed out", async () => {
    const app = signedIn();
    app.session = null;
    const request = app.request();
    expect(clock.running()).toBe(0);
    await settle();
    expect(request.outcome).toBe("sent with undefined");
    expect(app.asked.length + app.checks).toBe(0);
  });
});
