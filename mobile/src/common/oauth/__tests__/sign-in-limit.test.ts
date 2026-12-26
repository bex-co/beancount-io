import { installAppClock, settle } from "../../__tests__/fixtures/app-clock";
import { createAuthorizationCompleter } from "../authorization-completer";
import { createAuthorizationLauncher } from "../authorization-launcher";
import type { PendingOAuthAuthorization } from "../authorization-result";
import { createOAuthSessionFromCode } from "../code-exchange";
import type { OAuthDiscovery } from "../discovery";

const issuer = "https://books.example.test";
const discovery: OAuthDiscovery = {
  serverUrl: `${issuer}/`,
  resource: `${issuer}/v1`,
  issuer,
  authorizationEndpoint: `${issuer}/api-gateway/oauth/auth`,
  tokenEndpoint: `${issuer}/api-gateway/oauth/token`,
  revocationEndpoint: `${issuer}/api-gateway/oauth/revoke`,
};

type Answer = { ok: boolean; body: unknown };
type Asked = {
  what: "token" | "user";
  /** The number of the browser visit whose code or token was sent. */
  visit: string;
  signal: AbortSignal;
  /** The start of an answer; its body follows with `answer`, or never. */
  begin: () => Promise<void>;
  answer: (answer?: Answer) => Promise<void>;
};

const clock = installAppClock();

/** The app from the tap on Sign In to the session, over a network the test plays. */
function signedOutApp() {
  const app = {
    pending: null as PendingOAuthAuthorization | null,
    browserOpened: 0,
    asked: [] as Asked[],
    /** What a finished sign-in did, by the refresh token it stored. */
    events: [] as string[],
  };

  const good = (what: Asked["what"], visit: string): Answer => ({
    ok: true,
    body:
      what === "user"
        ? { data: { userProfile: { id: "user-1" } } }
        : {
            access_token: `access-${visit}`,
            refresh_token: `refresh-${visit}`,
            token_type: "Bearer",
            expires_in: 3600,
          },
  });

  // As `fetch` in the app: an abort ends a request only until its answer begins.
  const fetcher = ((url: string, options: RequestInit) => {
    const signal = options.signal!;
    if (signal.aborted) return Promise.reject(new Error("aborted"));
    return new Promise((resolve, reject) => {
      let finish: (answer: Answer) => void = () => undefined;
      const body = new Promise<Answer>((done) => (finish = done));
      const what = url === discovery.tokenEndpoint ? "token" : "user";
      const visit =
        what === "token"
          ? new URLSearchParams(String(options.body)).get("code")!.slice(5)
          : new Headers(options.headers).get("authorization")!.slice(14);
      const begin = async (ok = true) => {
        resolve({ ok, json: async () => (await body).body });
        await settle();
      };
      signal.addEventListener("abort", () => reject(new Error("aborted")));
      app.asked.push({
        what,
        visit,
        signal,
        begin,
        answer: async (answer = good(what, visit)) => {
          finish(answer);
          await begin(answer.ok);
        },
      });
    });
  }) as unknown as typeof fetch;

  const storage = {
    loadPending: async () => app.pending,
    clearPending: async () => {
      app.pending = null;
    },
  };
  const complete = createAuthorizationCompleter({
    ...storage,
    exchange: (pending, code) =>
      createOAuthSessionFromCode(pending, code, fetcher),
    persist: async (session) => {
      app.events.push(`stored ${session.refreshToken}`);
    },
    afterPersist: async () => {
      app.events.push("opened the app");
    },
  });
  const launch = createAuthorizationLauncher({
    ...storage,
    discover: async () => discovery,
    createPkce: async () => ({ codeVerifier: "v", codeChallenge: "c" }),
    createState: () => `state-${app.browserOpened + 1}`,
    redirectUri: () => "io.beancount.ios:/oauth/callback",
    savePending: async (pending) => {
      app.pending = pending;
    },
    openAuthSession: async () => {
      app.browserOpened += 1;
      return { type: "success", url: callback(app.browserOpened) };
    },
    complete,
  });
  const callback = (visit: number) =>
    `io.beancount.ios:/oauth/callback?code=code-${visit}&state=state-${visit}&iss=${encodeURIComponent(issuer)}`;

  const watch = async (attempt: Promise<unknown>) => {
    const watched = { outcome: "waiting" };
    attempt.then(
      () => (watched.outcome = "signed in"),
      (error: Error) => (watched.outcome = error.message),
    );
    await settle();
    return watched;
  };
  return Object.assign(app, {
    tapSignIn: () => watch(launch(`${issuer}/`, "sign_in")),
    openCallback: (visit: number) => watch(complete(callback(visit))),
  });
}

const TOO_LATE = "The server did not answer in time";

describe("a sign-in that gets no answer (w23-routine/560)", () => {
  for (const what of ["token", "user"] as const) {
    for (const begun of [false, true]) {
      it(`ends when the ${what} answer ${begun ? "stops in the middle" : "never comes"}, and the next one works`, async () => {
        const app = signedOutApp();
        const first = await app.tapSignIn();
        if (what === "user") await app.asked[0].answer();
        const held = app.asked[app.asked.length - 1];
        expect(held.what).toBe(what);
        if (begun) await held.begin();
        await clock.pass(119);
        expect(first.outcome).toBe("waiting");
        await clock.pass(6);
        expect(first.outcome).toBe(TOO_LATE);
        expect(held.signal.aborted).toBe(true);
        expect(app.pending).toBe(null);
        expect(clock.running()).toBe(0);

        const asked = app.asked.length;
        const second = await app.tapSignIn();
        expect(app.browserOpened).toBe(2);
        // The late answer to the first one asks, stores and opens nothing.
        await held.answer();
        expect(app.asked.length).toBe(asked + 1);
        expect(app.events).toEqual([]);

        await app.asked[asked].answer();
        await app.asked[asked + 1].answer();
        expect(second.outcome).toBe("signed in");
        expect(app.asked.slice(asked).map(({ visit }) => visit)).toEqual([
          "2",
          "2",
        ]);
        expect(app.events).toEqual(["stored refresh-2", "opened the app"]);
        expect(clock.running()).toBe(0);
      });
    }
  }

  it("ends on the callback page too, which then takes another callback", async () => {
    const app = signedOutApp();
    await app.tapSignIn();
    // The page joins the exchange that the browser's answer has started.
    const page = await app.openCallback(1);
    const refused = await app.openCallback(2);
    expect(page.outcome).toBe("waiting");
    expect(refused.outcome).toBe("Authorization failed");
    await clock.pass(125);
    expect(page.outcome).toBe(TOO_LATE);

    await app.tapSignIn();
    const next = await app.openCallback(2);
    await app.asked[1].answer();
    await app.asked[2].answer();
    expect(next.outcome).toBe("signed in");
  });

  // The profile waits up to 90 seconds for a ledger service that hangs.
  it("takes slow answers", async () => {
    const app = signedOutApp();
    const signIn = await app.tapSignIn();
    await clock.pass(20);
    await app.asked[0].begin();
    await clock.pass(5);
    await app.asked[0].answer();
    await clock.pass(92);
    expect(signIn.outcome).toBe("waiting");
    await app.asked[1].answer();
    expect(signIn.outcome).toBe("signed in");
    expect(app.events).toEqual(["stored refresh-1", "opened the app"]);
    expect(clock.running()).toBe(0);
  });

  it("takes the answer that is there after ten minutes in the background", async () => {
    const app = signedOutApp();
    const signIn = await app.tapSignIn();
    await clock.away(600);
    expect(signIn.outcome).toBe("waiting");
    await app.asked[0].answer();
    await app.asked[1].answer();
    expect(signIn.outcome).toBe("signed in");
  });

  it("ends soon after the return when there is none", async () => {
    const app = signedOutApp();
    const signIn = await app.tapSignIn();
    await clock.pass(10);
    await clock.away(600);
    await clock.pass(4);
    expect(signIn.outcome).toBe("waiting");
    await clock.pass(1);
    expect(signIn.outcome).toBe(TOO_LATE);
  });

  it("fails at once on a refusal, as before", async () => {
    const app = signedOutApp();
    const signIn = await app.tapSignIn();
    await app.asked[0].answer({ ok: false, body: { error: "invalid_grant" } });
    expect(signIn.outcome).toBe("OAuth code exchange failed");
    expect(app.asked.length).toBe(1);
    expect(clock.running()).toBe(0);
  });
});
