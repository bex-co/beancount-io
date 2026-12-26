import { fetchUntil } from "../fetch-until";
import { discoverWithTimeout } from "../oauth/bounded-discovery";
import type { OAuthDiscoveryError } from "../oauth/discovery";
import { installAppClock, settle } from "./fixtures/app-clock";

const SERVER = "https://books.example.test";
const clock = installAppClock();

type Asked = {
  path: string;
  signal: AbortSignal;
  answer: (body?: unknown) => Promise<void>;
  fail: () => Promise<void>;
};

/** A network that answers when the test says so; an abort ends a request. */
function network() {
  const asked: Asked[] = [];
  const fetcher = ((input: string, init: RequestInit) => {
    const signal = init.signal!;
    if (signal.aborted) return Promise.reject(new Error("aborted"));
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")));
      asked.push({
        path: String(input).replace(SERVER, ""),
        signal,
        answer: async (body = {}) => {
          resolve({ ok: true, status: 200, json: async () => body });
          await settle();
        },
        fail: async () => {
          reject(new Error("connection lost"));
          await settle();
        },
      });
    });
  }) as unknown as typeof fetch;
  /** The requests that go on, by path. */
  const open = () =>
    asked.filter(({ signal }) => !signal.aborted).map(({ path }) => path);
  return { asked, fetcher, open };
}

const outcome = (request: Promise<unknown>) => {
  const seen = { is: "waiting" };
  request.then(
    () => (seen.is = "answered"),
    (error: Error) => (seen.is = error.message),
  );
  return seen;
};

// w23-routine/561: over an HTTP/2 connection that went dead every new Sign In
// failed, because iOS never saw a request wait long enough on it.
describe("fetchUntil", () => {
  let net: ReturnType<typeof network>;
  let limit: AbortController;
  let unhandled: unknown[];
  const onUnhandled = (error: unknown) => unhandled.push(error);

  /** One try: its requests, given up on together. */
  const tryAgain = (...paths: string[]) => {
    limit = new AbortController();
    const ask = fetchUntil(limit.signal, net.fetcher);
    return paths.map((path) => outcome(ask(SERVER + path)));
  };
  const giveUp = async () => {
    limit.abort();
    await settle();
  };

  beforeEach(() => {
    net = network();
    unhandled = [];
    process.on("unhandledRejection", onUnhandled);
  });
  afterEach(async () => {
    // Ends what a test left running, so that the next one starts with nothing.
    await clock.pass(70);
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toEqual([]);
    expect(clock.running()).toBe(0);
  });

  it("fails for the caller at the limit, and goes on for a minute", async () => {
    const [seen] = tryAgain("/a");
    await clock.pass(8);
    expect(seen.is).toBe("waiting");
    await giveUp();
    expect(seen.is).toBe("The server did not answer in time");
    await clock.pass(45);
    expect(net.open()).toEqual(["/a"]);
    // The minute began with the request, not with the limit.
    await clock.pass(12);
    expect(net.open()).toEqual([]);
  });

  it("leaves one request of a try running and aborts the others", async () => {
    tryAgain("/a", "/b", "/c");
    await giveUp();
    expect(net.open()).toEqual(["/a"]);
  });

  it("leaves one running for each server", async () => {
    tryAgain("/a");
    outcome(fetchUntil(limit.signal, net.fetcher)("https://other.test/b"));
    await giveUp();
    expect(net.open()).toEqual(["/a", "https://other.test/b"]);
  });

  // iOS lets a new request wait for the connection that an older one is still
  // opening. Left running, the first try held up every later one.
  it("ends it before the next request to the server starts", async () => {
    tryAgain("/first");
    await giveUp();
    let openAtStart: string[] = [];
    const fetcher = ((input: string, init: RequestInit) => {
      openAtStart = net.open();
      return net.fetcher(input, init);
    }) as typeof fetch;
    limit = new AbortController();
    outcome(fetchUntil(limit.signal, fetcher)(`${SERVER}/second`));
    expect(openAtStart).toEqual([]);
    await giveUp();
    expect(net.open()).toEqual(["/second"]);
    tryAgain("/third");
    expect(net.open()).toEqual(["/third"]);
    await giveUp();
  });

  it("counts a request that the next one ended out at once", async () => {
    tryAgain("/first");
    await giveUp();
    // Both in one step: the first has not yet reported its end.
    tryAgain("/second");
    limit.abort();
    await settle();
    expect(net.open()).toEqual(["/second"]);
    tryAgain("/third");
    expect(net.open()).toEqual(["/third"]);
    await giveUp();
  });

  for (const end of ["answer", "fail"] as const) {
    it(`takes no notice of a late ${end}`, async () => {
      const [seen] = tryAgain("/a");
      await giveUp();
      await net.asked[0][end]();
      expect(seen.is).toBe("The server did not answer in time");
      expect(clock.running()).toBe(0);
      // The body of a late answer is not downloaded either.
      expect(net.open()).toEqual([]);
    });
  }

  it("leaves the one that still waits running when another has failed", async () => {
    tryAgain("/failed", "/waits");
    await net.asked[0].fail();
    await giveUp();
    expect(net.asked[1].signal.aborted).toBe(false);
  });

  it("passes an answer in time on, and ends its body at the limit", async () => {
    const [seen] = tryAgain("/a");
    await net.asked[0].answer();
    expect(seen.is).toBe("answered");
    expect(net.open()).toEqual(["/a"]);
    await giveUp();
    expect(net.open()).toEqual([]);
    expect(clock.running()).toBe(0);
  });

  it("starts nothing after the limit", async () => {
    tryAgain();
    await giveUp();
    const seen = outcome(
      fetchUntil(limit.signal, net.fetcher)(`${SERVER}/late`),
    );
    await settle();
    expect(seen.is).toBe("aborted");
    expect(net.asked.length).toBe(0);
  });

  it("aborts at once when the request's own signal says so", async () => {
    limit = new AbortController();
    const dropped = new AbortController();
    const ask = fetchUntil(limit.signal, net.fetcher);
    const seen = outcome(ask(`${SERVER}/a`, { signal: dropped.signal }));
    dropped.abort();
    await settle();
    expect(seen.is).toBe("aborted");
    await giveUp();
    expect(net.open()).toEqual([]);
    expect(clock.running()).toBe(0);
  });

  describe("the search for the server at Sign In", () => {
    const search = async (signal?: AbortSignal) => {
      const failure = { reason: "none" as string | undefined };
      const ended = discoverWithTimeout(`${SERVER}/`, {
        timeoutMs: 5,
        fetcher: net.fetcher,
        signal,
      }).catch((error: OAuthDiscoveryError) => {
        failure.reason = error.detail?.reason;
      });
      return { ended, failure };
    };

    it("asks nothing more once it has given up", async () => {
      const { ended, failure } = await search();
      await ended;
      expect(failure.reason).toBe("timeout");
      expect(net.open().length).toBe(1);
      await net.asked[0].answer({
        resource: `${SERVER}/v1`,
        authorization_servers: [SERVER],
        scopes_supported: ["ledger.read", "ledger.write", "ledger.admin"],
      });
      expect(net.asked.length).toBe(1);
    });

    it("leaves nothing running when the server is changed", async () => {
      const dropped = new AbortController();
      const { ended, failure } = await search(dropped.signal);
      dropped.abort();
      await ended;
      expect(failure.reason).toBe(undefined);
      expect(net.open()).toEqual([]);
    });
  });
});
