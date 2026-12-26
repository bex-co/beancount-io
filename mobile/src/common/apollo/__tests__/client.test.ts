import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as apollo from "@apollo/client";
import * as apolloContext from "@apollo/client/link/context";
import { buildAuthHeaders } from "../auth-headers";
import * as authErrorLink from "../auth-error-link";
import * as refusedAccess from "../refused-access";
import * as unconfirmedWrites from "../unconfirmed-writes";
import * as writeLimit from "../write-limit";
import { ledgerWriteFailureMessage } from "../../ledger-refusal";
import type { Session } from "../../oauth/session-record";

describe("Apollo authorization headers", () => {
  it("adds the token manager result without dropping operation headers", () => {
    expect(
      buildAuthHeaders({ "x-request-id": "request-1" }, "opaque-access"),
    ).toEqual({
      "x-request-id": "request-1",
      "x-app-id": "beancount-mobile",
      authorization: "Bearer opaque-access",
    });
  });

  it("does not create an authorization header for a signed-out request", () => {
    expect(buildAuthHeaders({}, undefined)).toEqual({
      "x-app-id": "beancount-mobile",
    });
  });
});

describe("Apollo requests", () => {
  // The real client.ts and HttpLink; only the modules that need the native
  // runtime are replaced.
  function loadClient({
    getSession = () => null,
    getAccessToken = async () => "opaque-access",
    onErrorLink,
  }: {
    getSession?: () => Session | null;
    getAccessToken?: () => Promise<string | undefined>;
    onErrorLink?: apollo.ApolloLink;
  } = {}): apollo.ApolloClient<unknown> {
    const passThrough = new apollo.ApolloLink((operation, forward) =>
      forward(operation),
    );
    const modules: Record<string, unknown> = {
      "@apollo/client": apollo,
      "@apollo/client/link/context": apolloContext,
      "@/common/request": {
        getEndpoint: (route: string) => `https://books.example.test/${route}`,
      },
      "@/common/apollo/error-handling": {
        onErrorLink: onErrorLink ?? passThrough,
      },
      "@/common/apollo/auth-error-link": authErrorLink,
      "@/common/vars/session": { sessionVar: getSession },
      "@/common/apollo/refused-access": refusedAccess,
      "@/common/apollo/server-answers": { serverAnswerLink: passThrough },
      "@/common/apollo/unconfirmed-writes": unconfirmedWrites,
      "@/common/apollo/write-limit": writeLimit,
      "@/common/apollo/cache": { cache: new apollo.InMemoryCache() },
      "@/common/apollo/default-options": { APOLLO_DEFAULT_OPTIONS: {} },
      "@/common/oauth/oauth-token-manager": {
        oauthTokenManager: { getAccessToken },
      },
      "@/common/apollo/auth-headers": { buildAuthHeaders },
    };
    const source = ts.transpileModule(
      fs.readFileSync(path.join(__dirname, "..", "client.ts"), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText;
    const exports: Record<string, any> = {};
    vm.runInNewContext(source, {
      exports,
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected import: ${id}`);
        return modules[id];
      },
    });
    return exports.apolloClient;
  }

  it("carry the bearer token without cookies or redirects", async () => {
    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; options?: RequestInit }> = [];
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      options?: RequestInit,
    ) => {
      requests.push({ url: String(input), options });
      return new Response(JSON.stringify({ data: { health: "OK" } }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const client = loadClient();
    try {
      await client.query({
        query: apollo.gql`
          query Health {
            health
          }
        `,
      });
    } finally {
      client.stop();
      globalThis.fetch = originalFetch;
    }

    expect(requests.length).toBe(1);
    const { url, options } = requests[0];
    expect(url).toBe("https://books.example.test/api-gateway/");
    expect((options?.headers as Record<string, string>).authorization).toBe(
      "Bearer opaque-access",
    );
    expect(options?.credentials).toBe("omit");
    expect(options?.redirect).toBe("error");
  });

  // w23-routine/532: the next form would open on "can write" from before.
  it("forget a ledger's permissions once its read is refused", async () => {
    const read = {
      query: apollo.gql`
        query GetLedger($ledgerId: String!) {
          getLedger(ledgerId: $ledgerId) {
            id
            permissions {
              push
            }
          }
        }
      `,
      variables: { ledgerId: "alice/books" },
      fetchPolicy: "network-only" as const,
    };
    const getLedger = {
      __typename: "Ledger",
      id: "alice/books",
      permissions: { __typename: "Permission", push: true },
    };
    const answers: object[] = [
      { data: { getLedger } },
      {
        data: null,
        errors: [{ message: "No", extensions: { code: "FORBIDDEN" } }],
      },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(answers.shift()), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const client = loadClient();
    try {
      await client.query(read);
      expect(client.readQuery(read)).toEqual({ getLedger });
      await client.query(read).catch(() => undefined);
      expect(client.readQuery(read)).toBe(null);
    } finally {
      client.stop();
      globalThis.fetch = originalFetch;
    }
  });

  // w23-routine/550: what the write's screen is told decides what is noted.
  it("note a ledger write that left and got no answer, not one that never left", async () => {
    const save = async (getAccessToken: () => Promise<string>) => {
      unconfirmedWrites.unconfirmedWritesVar([]);
      const client = loadClient({ getAccessToken });
      await client
        .mutate({
          mutation: apollo.gql`
            mutation addEntries($ledgerId: String!) {
              addEntries(ledgerId: $ledgerId)
            }
          `,
          variables: { ledgerId: "alice/books" },
        })
        .catch(() => undefined);
      client.stop();
      return unconfirmedWrites
        .unconfirmedWritesVar()
        .map(({ ledgerId }) => ledgerId);
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    try {
      expect(await save(async () => "opaque-access")).toEqual(["alice/books"]);
      expect(
        await save(async () => {
          throw new TypeError("Network request failed");
        }),
      ).toEqual([]);
    } finally {
      unconfirmedWrites.unconfirmedWritesVar([]);
      globalThis.fetch = originalFetch;
    }
  });

  const oauthSession = (userId: string): Session => ({
    kind: "oauth",
    serverUrl: "https://books.example.test/",
    issuer: "https://books.example.test",
    resource: "https://books.example.test/v1",
    tokenEndpoint: "https://books.example.test/api-gateway/oauth/token",
    revocationEndpoint: "https://books.example.test/api-gateway/oauth/revoke",
    clientId: "beancount-mobile",
    userId,
    scopes: ["ledger.write"],
    tokenType: "Bearer",
    accessToken: `access-${userId}`,
    accessTokenExpiresAt: 123,
    refreshToken: `refresh-${userId}`,
  });

  // w23-routine/552: whichever hop never answers, the write ends, and once the
  // app has said so nothing of it is sent any more.
  it("end a write that no one answers, and send nothing of it later", async () => {
    const original = {
      fetch: globalThis.fetch,
      now: Date.now,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
    };
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const session = oauthSession("user-1");
    const save = async (silent: "token" | "answer" | "refresh" | "replay") => {
      let now = 0;
      const ticks = new Set<() => void>();
      Date.now = () => now;
      globalThis.setInterval = ((tick: () => void) => {
        ticks.add(tick);
        return tick;
      }) as unknown as typeof setInterval;
      globalThis.clearInterval = ((tick: unknown) =>
        ticks.delete(tick as () => void)) as typeof clearInterval;
      let arrive: (token: string) => void = () => undefined;
      const never = new Promise<string>((resolve) => (arrive = resolve));
      const signals: (AbortSignal | null | undefined)[] = [];
      globalThis.fetch = ((_input: unknown, options?: RequestInit) => {
        signals.push(options?.signal);
        return silent === "answer" || signals.length > 1
          ? new Promise(() => {})
          : Promise.resolve(
              new Response(
                JSON.stringify({
                  errors: [
                    { message: "old", extensions: { code: "UNAUTHENTICATED" } },
                  ],
                }),
                { headers: { "content-type": "application/json" } },
              ),
            );
      }) as unknown as typeof fetch;
      unconfirmedWrites.unconfirmedWritesVar([]);
      const client = loadClient({
        getSession: () => session,
        getAccessToken: async () => (silent === "token" ? never : "old"),
        onErrorLink: authErrorLink.createAuthErrorLink({
          getSession: () => session,
          refresh: async () => (silent === "refresh" ? never : "new"),
          teardown: async () => {},
          onTerminalRefreshFailure: () => {},
        }),
      });
      let message: string | null = null;
      client
        .mutate({
          mutation: apollo.gql`
            mutation addEntries($ledgerId: String!) {
              addEntries(ledgerId: $ledgerId)
            }
          `,
          variables: { ledgerId: "alice/books" },
        })
        .catch((error: unknown) => {
          message = ledgerWriteFailureMessage(error, { t: (key) => key });
        });
      await settle();
      while (now < 200_000) {
        now += 5_000;
        for (const tick of [...ticks]) tick();
        await settle();
      }
      const sent = signals.length;
      arrive("new");
      await settle();
      client.stop();
      return {
        message,
        sent,
        sentLater: signals.length - sent,
        aborted: signals[signals.length - 1]?.aborted ?? null,
        noted: unconfirmedWrites.unconfirmedWritesVar().length,
      };
    };
    try {
      expect(await save("token")).toEqual({
        message: "ledgerWriteOffline",
        sent: 0,
        sentLater: 0,
        aborted: null,
        noted: 0,
      });
      expect(await save("answer")).toEqual({
        message: "ledgerWriteUnconfirmed",
        sent: 1,
        sentLater: 0,
        aborted: true,
        noted: 1,
      });
      // The server refused the old token: nothing was written.
      expect(await save("refresh")).toEqual({
        message: "ledgerWriteOffline",
        sent: 1,
        sentLater: 0,
        aborted: false,
        noted: 0,
      });
      expect(await save("replay")).toEqual({
        message: "ledgerWriteUnconfirmed",
        sent: 2,
        sentLater: 0,
        aborted: true,
        noted: 1,
      });
    } finally {
      unconfirmedWrites.unconfirmedWritesVar([]);
      globalThis.fetch = original.fetch;
      Date.now = original.now;
      globalThis.setInterval = original.setInterval;
      globalThis.clearInterval = original.clearInterval;
    }
  });

  // Sends one mutation as user-1; `next` is the session once it is answered.
  async function mutateAcross(next: Session, duringToken = false) {
    let current = oauthSession("user-1");
    let teardowns = 0;
    let refreshes = 0;
    const authorizations: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (
      _input: RequestInfo | URL,
      options?: RequestInit,
    ) => {
      authorizations.push(
        (options?.headers as Record<string, string>).authorization,
      );
      current = next;
      return new Response(
        JSON.stringify({
          errors: [
            { message: "expired", extensions: { code: "UNAUTHENTICATED" } },
          ],
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const client = loadClient({
      getSession: () => current,
      getAccessToken: async () => {
        const token = "access-user-1";
        if (duringToken) {
          await Promise.resolve();
          current = next;
        }
        return token;
      },
      onErrorLink: authErrorLink.createAuthErrorLink({
        getSession: () => current,
        refresh: async () => {
          refreshes += 1;
          return "access-new";
        },
        teardown: async () => {
          teardowns += 1;
        },
        onTerminalRefreshFailure: () => {},
      }),
    });
    try {
      await client
        .mutate({
          mutation: apollo.gql`
            mutation Rename {
              rename
            }
          `,
        })
        .catch(() => undefined);
    } finally {
      client.stop();
      globalThis.fetch = originalFetch;
    }
    return { authorizations, refreshes, teardowns };
  }

  it("stay with the session they were made for", async () => {
    for (const duringToken of [false, true]) {
      expect(await mutateAcross(oauthSession("user-2"), duringToken)).toEqual({
        authorizations: ["Bearer access-user-1"],
        refreshes: 0,
        teardowns: 0,
      });
    }
  });

  it("are resent once for the same user after a refresh", async () => {
    expect(await mutateAcross(oauthSession("user-1"))).toEqual({
      authorizations: ["Bearer access-user-1", "Bearer access-new"],
      refreshes: 1,
      teardowns: 1,
    });
  });
});
