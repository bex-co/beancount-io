import {
  ApolloLink,
  execute,
  gql,
  Observable,
  type FetchResult,
} from "@apollo/client";
import { createAuthErrorLink, sessionOwnerContext } from "../auth-error-link";
import { OAuthRefreshError } from "../../oauth/token-manager";
import type { OAuthSession, Session } from "../../oauth/session-record";

const session: OAuthSession = {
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
  accessToken: "access-old",
  accessTokenExpiresAt: 123,
  refreshToken: "refresh-old",
};

const unauthenticated: FetchResult = {
  errors: [{ message: "expired", extensions: { code: "UNAUTHENTICATED" } }],
};

function observableResult(
  link: ApolloLink,
  context: Record<string, unknown> = sessionOwnerContext(session),
): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    execute(link, {
      query: gql`
        query RefreshTest {
          health
        }
      `,
      context,
    }).subscribe({
      next: resolve,
      error: reject,
    });
  });
}

describe("OAuth Apollo refresh link", () => {
  it("refreshes and replays one operation with the replacement token", async () => {
    let calls = 0;
    let retries = 0;
    const errorLink = createAuthErrorLink({
      getSession: () => session,
      refresh: async () => "access-new",
      teardown: async () => {},
      onTerminalRefreshFailure: () => {},
    });
    const downstream = new ApolloLink((operation) => {
      calls += 1;
      if (calls === 1) return Observable.of(unauthenticated);
      expect(operation.getContext().oauthRetry).toBe(true);
      expect(operation.getContext().headers.authorization).toBe(
        "Bearer access-new",
      );
      retries += 1;
      return Observable.of({ data: { health: "OK" } });
    });

    expect(await observableResult(errorLink.concat(downstream))).toEqual({
      data: { health: "OK" },
    });
    expect(calls).toBe(2);
    expect(retries).toBe(1);
  });

  it("tears down once when the replay is still unauthenticated", async () => {
    let teardownCalls = 0;
    const errorLink = createAuthErrorLink({
      getSession: () => session,
      refresh: async () => "access-new",
      teardown: async () => {
        teardownCalls += 1;
      },
      onTerminalRefreshFailure: () => {},
    });
    const downstream = new ApolloLink(() => Observable.of(unauthenticated));

    await observableResult(errorLink.concat(downstream));
    await Promise.resolve();
    expect(teardownCalls).toBe(1);
  });

  it("does not clear a session for a transient refresh failure", async () => {
    let teardownCalls = 0;
    const errorLink = createAuthErrorLink({
      getSession: () => session,
      refresh: async () => {
        throw new OAuthRefreshError(false);
      },
      teardown: async () => {
        teardownCalls += 1;
      },
      onTerminalRefreshFailure: () => {},
    });
    const downstream = new ApolloLink(() => Observable.of(unauthenticated));

    let failure: unknown;
    try {
      await observableResult(errorLink.concat(downstream));
    } catch (error) {
      failure = error;
    }
    expect(failure instanceof OAuthRefreshError).toBe(true);
    expect(teardownCalls).toBe(0);
  });

  // w21/924: a request still in flight after Log out has no session to end.
  it("leaves a signed-out app alone when a request comes back unauthenticated", async () => {
    let teardownCalls = 0;
    let refreshCalls = 0;
    const errorLink = createAuthErrorLink({
      getSession: () => null,
      refresh: async () => {
        refreshCalls += 1;
        return "access-new";
      },
      teardown: async () => {
        teardownCalls += 1;
      },
      onTerminalRefreshFailure: () => {},
    });
    const downstream = new ApolloLink(() => Observable.of(unauthenticated));

    await observableResult(errorLink.concat(downstream)).catch(() => undefined);
    await Promise.resolve();
    expect(teardownCalls).toBe(0);
    expect(refreshCalls).toBe(0);
  });
});

describe("requests made for another session", () => {
  const otherUser: OAuthSession = {
    ...session,
    userId: "user-2",
    accessToken: "access-other",
    refreshToken: "refresh-other",
  };
  const rotated: OAuthSession = {
    ...session,
    accessToken: "access-new",
    refreshToken: "refresh-new",
  };

  /** Runs one operation for `owner` that the server answers UNAUTHENTICATED. */
  async function run(options: {
    context: Record<string, unknown>;
    current: Session | null;
    /** What the refresh does to the session before it settles. */
    duringRefresh?: () => Session | null;
    refreshError?: Error;
    /** The session by the time the resent request is answered. */
    duringResend?: () => Session | null;
  }) {
    let current = options.current;
    const seen = { sent: 0, refreshes: 0, teardowns: 0, welcomes: 0 };
    const errorLink = createAuthErrorLink({
      getSession: () => current,
      refresh: async () => {
        seen.refreshes += 1;
        await Promise.resolve();
        if (options.duringRefresh) current = options.duringRefresh();
        if (options.refreshError) throw options.refreshError;
        return "access-new";
      },
      teardown: async () => {
        seen.teardowns += 1;
      },
      onTerminalRefreshFailure: () => {
        seen.welcomes += 1;
      },
    });
    const downstream = new ApolloLink(() => {
      seen.sent += 1;
      if (seen.sent === 2 && options.duringResend) {
        current = options.duringResend();
      }
      return Observable.of(unauthenticated);
    });
    let failed = false;
    await observableResult(errorLink.concat(downstream), options.context).catch(
      () => {
        failed = true;
      },
    );
    await Promise.resolve();
    return { ...seen, failed };
  }

  const untouched = {
    sent: 1,
    refreshes: 0,
    teardowns: 0,
    welcomes: 0,
    failed: false,
  };

  it("are left alone after a switch to another user", async () => {
    expect(
      await run({ context: sessionOwnerContext(session), current: otherUser }),
    ).toEqual(untouched);
  });

  it("are left alone after a switch to another server", async () => {
    expect(
      await run({
        context: sessionOwnerContext(session),
        current: { ...session, serverUrl: "https://other.example.test/" },
      }),
    ).toEqual(untouched);
  });

  it("do not end a legacy session of another user", async () => {
    expect(
      await run({
        context: sessionOwnerContext(session),
        current: {
          kind: "legacy",
          userId: "user-2",
          authToken: "legacy-other",
          serverUrl: session.serverUrl,
        },
      }),
    ).toEqual(untouched);
  });

  it("are left alone when they started signed out or name no session", async () => {
    expect(
      await run({ context: sessionOwnerContext(null), current: session }),
    ).toEqual(untouched);
    expect(await run({ context: {}, current: session })).toEqual(untouched);
  });

  it("do not match on a missing user or server", async () => {
    for (const missing of [
      { userId: "" },
      { userId: undefined },
      { serverUrl: undefined },
    ]) {
      const owner = { ...session, ...missing } as OAuthSession;
      const current = { ...otherUser, ...missing } as OAuthSession;
      expect(
        await run({ context: sessionOwnerContext(owner), current }),
      ).toEqual(untouched);
    }
  });

  it("still end a session with no known user when it is the same one", async () => {
    const unknown: Session = {
      kind: "legacy",
      userId: "",
      authToken: "legacy",
    };
    const seen = await run({
      context: sessionOwnerContext(unknown),
      current: unknown,
    });
    expect(seen.teardowns).toBe(1);
    expect(seen.sent).toBe(1);
  });

  it("are not resent when a refresh replaces a session with no known user", async () => {
    const unknown: OAuthSession = { ...session, userId: "" };
    expect(
      await run({
        context: sessionOwnerContext(unknown),
        current: unknown,
        duringRefresh: () => ({ ...unknown, accessToken: "access-new" }),
      }),
    ).toEqual({ ...untouched, refreshes: 1, failed: true });
  });

  it("are resent when the same user's tokens were already replaced", async () => {
    const seen = await run({
      context: sessionOwnerContext(session),
      current: rotated,
      duringRefresh: () => ({ ...rotated, accessToken: "access-newer" }),
    });
    expect(seen.refreshes).toBe(1);
    expect(seen.sent).toBe(2);
    expect(seen.teardowns).toBe(1);
  });

  it("are not resent when the session changes during the refresh", async () => {
    for (const next of [otherUser, null]) {
      expect(
        await run({
          context: sessionOwnerContext(session),
          current: session,
          duringRefresh: () => next,
        }),
      ).toEqual({ ...untouched, refreshes: 1, failed: true });
    }
  });

  it("leave another account's screen in place when their refresh ends the grant", async () => {
    const refreshError = new OAuthRefreshError(true);
    const context = sessionOwnerContext(session);
    const switched = await run({
      context,
      current: session,
      duringRefresh: () => otherUser,
      refreshError,
    });
    expect(switched.welcomes).toBe(0);
    const ended = await run({
      context,
      current: session,
      duringRefresh: () => null,
      refreshError,
    });
    expect(ended.welcomes).toBe(1);
  });

  it("do not end the next session when it starts during the resend", async () => {
    const seen = await run({
      context: sessionOwnerContext(session),
      current: session,
      duringResend: () => otherUser,
    });
    expect(seen.sent).toBe(2);
    expect(seen.teardowns).toBe(0);
  });
});
