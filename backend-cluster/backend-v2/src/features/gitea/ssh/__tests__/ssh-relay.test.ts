import {
  createServer,
  type Server as HttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { randomBytes } from "node:crypto";
import type { Socket } from "node:net";
import { Client } from "ssh2";
import type { ClientChannel, Connection } from "ssh2";
import { TTL } from "@/shared/cache";
import { RequestSplitter } from "../git-http-bridge";
import { connectClient, startProxy, type Harness } from "./proxy-harness";
import { buildRejectionReport } from "@/features/gitea/api/git-proxy-handler";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

/**
 * The bridge is the part that cannot be reasoned about from a unit test: a real
 * git client's session has to come apart into HTTP requests and back together
 * without losing framing. So these drive a real ssh2 client through the proxy
 * into a real HTTP server standing in for Gitea, and assert on the bytes each
 * side actually saw.
 */

/** One pkt-line; the length counts bytes, which differs once `s` leaves ASCII. */
const pkt = (s: string) =>
  (Buffer.byteLength(s) + 4).toString(16).padStart(4, "0") + s;

/** HTTP's advertisement carries a preamble that SSH's does not. */
const ADVERT_PREAMBLE = (service: string) =>
  pkt(`# service=${service}\n`) + "0000";
const ADVERT_BODY = pkt("cafe HEAD\0report-status side-band-64k\n") + "0000";

interface FakeGitea {
  port: number;
  close: () => Promise<void>;
  /** Every POST body received, in order. */
  posts: Buffer[];
  paths: string[];
  protocols: (string | undefined)[];
  auth: (string | undefined)[];
  /** Override the next POST response. */
  postStatus: number;
  postBody: string;
  /** Handles POSTs in place of the above, for a test that drives the reply. */
  onPost: ((req: IncomingMessage, res: ServerResponse) => void) | null;
}

async function startFakeGitea(): Promise<FakeGitea> {
  const state: Partial<FakeGitea> = {
    posts: [],
    paths: [],
    protocols: [],
    auth: [],
    postStatus: 200,
    postBody: "upstream-reply",
    onPost: null,
  };

  const server: HttpServer = createServer((req: IncomingMessage, res) => {
    state.paths!.push(req.url ?? "");
    state.protocols!.push(req.headers["git-protocol"] as string | undefined);
    state.auth!.push(req.headers.authorization as string | undefined);

    if (req.method === "GET") {
      const service =
        new URL(req.url ?? "", "http://x").searchParams.get("service") ?? "";
      res.writeHead(200);
      res.end(ADVERT_PREAMBLE(service) + ADVERT_BODY);
      return;
    }
    if (state.onPost) return state.onPost(req, res);
    const body: Buffer[] = [];
    req.on("data", (c: Buffer) => body.push(c));
    req.on("end", () => {
      state.posts!.push(Buffer.concat(body));
      res.writeHead(state.postStatus!);
      res.end(state.postBody!);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.port = (server.address() as { port: number }).port;
  state.close = () => new Promise((r) => server.close(() => r()));
  return state as FakeGitea;
}

const UPLOAD = "git-upload-pack '/alice/ledger.git'";
const RECEIVE = "git-receive-pack '/alice/ledger.git'";

/** Opens an exec channel, or rejects with the error ssh2 reports for a refusal. */
function openExec(
  client: Client,
  command = UPLOAD,
  env?: Record<string, string>,
): Promise<ClientChannel> {
  return new Promise((resolve, reject) =>
    client.exec(command, { env }, (err, stream) =>
      err ? reject(err) : resolve(stream),
    ),
  );
}

/** Whether the server refused to open another channel on `client`. */
async function refused(client: Client): Promise<boolean> {
  return openExec(client).then(
    (channel) => {
      channel.close();
      return false;
    },
    () => true,
  );
}

interface Outcome {
  stdout: Buffer;
  stderr: string;
  /** Null when the channel closed without an exit status. */
  code: number | null;
}

/** What a channel prints until it closes. `live` shows stdout so far. */
function outcome(channel: ClientChannel): {
  done: Promise<Outcome>;
  live: () => string;
} {
  const stdout: Buffer[] = [];
  let stderr = "";
  channel.on("data", (c: Buffer) => stdout.push(c));
  channel.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
  return {
    done: new Promise((resolve) =>
      // `close` carries the status ssh2 recorded. `exit` can fire before the
      // caller of `openExec` resumes, too early for a listener added here.
      channel.on("close", (code?: number | null) =>
        resolve({
          stdout: Buffer.concat(stdout),
          stderr,
          code: code ?? null,
        }),
      ),
    ),
    live: () => Buffer.concat(stdout).toString(),
  };
}

/** Runs one command on its own connection, sending `body` and then EOF. */
async function run(
  harness: Harness,
  command: string,
  body: string | Buffer,
  opts: { env?: Record<string, string> } = {},
): Promise<Outcome> {
  const client = await connectClient(harness);
  const channel = await openExec(client, command, opts.env);
  const { done } = outcome(channel);
  channel.write(body);
  channel.end();
  const result = await done;
  client.end();
  return result;
}

/** Ends a held upload-pack channel with an empty request, resolving its exit code. */
async function finish(channel: ClientChannel): Promise<number | null> {
  const { done } = outcome(channel);
  channel.end("0000");
  return (await done).code;
}

/** Finishes every channel, expecting each to succeed. */
async function finishAll(channels: ClientChannel[]): Promise<void> {
  expect(await Promise.all(channels.map(finish))).toEqual(
    channels.map(() => 0),
  );
}

/** One turn of the event loop, which fake timers leave alone. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Resolves once `ready()` holds, checking between turns of the event loop, for
 * up to ten seconds of real time (the tests never fake `Date`).
 */
async function until(ready: () => boolean): Promise<void> {
  const giveUp = Date.now() + 10_000;
  while (!ready() && Date.now() < giveUp) await tick();
  if (!ready()) throw new Error("condition never held");
}

/**
 * Signs in three times and holds ten sessions, the account's limit: four on
 * each of the first two connections, two on the third.
 */
async function fillAccount(harness: Harness) {
  const clients = await Promise.all(
    [0, 1, 2].map(() => connectClient(harness)),
  );
  const held = await Promise.all(
    [4, 4, 2].map((n, i) =>
      Promise.all(Array.from({ length: n }, () => openExec(clients[i]))),
    ),
  );
  return { clients, held };
}

/** Resolves for each connection the proxy accepts from now on, once it closes. */
function serverCloses(harness: Harness): Promise<void>[] {
  const closes: Promise<void>[] = [];
  harness.ssh.on("connection", (conn: Connection) =>
    closes.push(new Promise((resolve) => conn.once("close", () => resolve()))),
  );
  return closes;
}

/** Fakes only the timers the request deadline and ssh2's keepalive use. */
function fakeDeadlineTimers(): void {
  jest.useFakeTimers({
    doNotFake: [
      "Date",
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "setImmediate",
      "clearImmediate",
    ],
  });
}

const MAIN_PUSH =
  pkt("old new refs/heads/main\0report-status side-band-64k\n") +
  "0000PACKDATA";
const BRANCH_PUSH =
  pkt("old new refs/heads/wip\0report-status side-band-64k\n") + "0000PACKDATA";
const TAG_PUSH =
  pkt("old new refs/tags/v1\0report-status side-band-64k\n") + "0000PACKDATA";

describe("SSH to HTTP bridge", () => {
  jest.setTimeout(20000);

  let gitea: FakeGitea;
  let proxy: Harness;

  beforeEach(async () => {
    gitea = await startFakeGitea();
    proxy = await startProxy(gitea.port);
  });

  afterEach(async () => {
    await proxy?.close();
    await gitea?.close();
  });

  it("sends the advertisement without HTTP's service preamble", async () => {
    // SSH clients do not expect `# service=`; leaving it in makes git bail out
    // before it has said anything.
    const result = await run(
      proxy,
      "git-upload-pack '/alice/ledger.git'",
      "0000",
    );
    expect(result.stdout.toString()).toContain("cafe HEAD");
    expect(result.stdout.toString()).not.toContain("# service=");
    expect(gitea.paths[0]).toBe(
      "/alice/ledger.git/info/refs?service=git-upload-pack",
    );
  });

  it("authenticates to Gitea as the user, not as us", async () => {
    await run(proxy, "git-upload-pack '/alice/ledger.git'", "0000");
    const expected = "Basic " + Buffer.from("un_alice:pw").toString("base64");
    expect(gitea.auth[0]).toBe(expected);
  });

  it("forwards a push to main and returns the upstream's reply", async () => {
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      MAIN_PUSH,
    );

    expect(gitea.posts).toHaveLength(1);
    expect(gitea.posts[0].toString()).toBe(MAIN_PUSH);
    expect(result.stdout.toString()).toContain("upstream-reply");
    expect(result.code).toBe(0);
  });

  it("drops the pusher's cached Latest Updates after a push, not after a fetch", async () => {
    proxy.feedCacheDel.mockClear();
    await run(proxy, "git-upload-pack '/alice/ledger.git'", "0000");
    expect(proxy.feedCacheDel).not.toHaveBeenCalled();

    await run(proxy, "git-receive-pack '/alice/ledger.git'", MAIN_PUSH);
    expect(proxy.feedCacheDel).toHaveBeenCalledWith("feed:gitea:all:usr_1");
  });

  it("delivers exit-status before closing the channel", async () => {
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      MAIN_PUSH,
    );
    expect(result.code).toBe(0);
  });

  it.each([
    ["a branch", BRANCH_PUSH, "refs/heads/wip"],
    ["a tag", TAG_PUSH, "refs/tags/v1"],
  ])("rejects %s without POSTing anything", async (_l, body, ref) => {
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      body,
    );

    // The point of the proxy: the pack never reaches Gitea.
    expect(gitea.posts).toHaveLength(0);
    expect(result.stdout.toString()).toContain(
      `ng ${ref} only refs/heads/main may be pushed`,
    );
  });

  // git refuses only ASCII spaces and control characters in a ref name, so
  // `main` followed by any other space is a different branch to Gitea.
  describe.each([
    ["a no-break space", "\u00a0"],
    ["an ideographic space", "\u3000"],
    ["a zero-width no-break space", "\ufeff"],
  ])("a ref of main followed by %s", (_label, space) => {
    const ref = `refs/heads/main${space}`;

    it.each([
      [
        "the first command",
        pkt(`old new ${ref}\0report-status side-band-64k\n`),
      ],
      [
        "a later, newline-terminated command",
        pkt("old new refs/heads/main\0report-status side-band-64k\n") +
          pkt(`old new ${ref}\n`),
      ],
    ])("is refused as %s without POSTing anything", async (_l, commands) => {
      const result = await run(proxy, RECEIVE, commands + "0000PACKDATA");

      expect(gitea.posts).toHaveLength(0);
      expect(result.stdout.toString()).toContain(
        `ng ${ref} only refs/heads/main may be pushed`,
      );
    });
  });

  it.each([
    ["with", "old new refs/heads/main\n"],
    ["without", "old new refs/heads/main"],
  ])("forwards a push to main %s a trailing newline", async (_l, command) => {
    const body = pkt(command) + "0000PACKDATA";
    const result = await run(proxy, RECEIVE, body);

    expect(gitea.posts.map((p) => p.toString())).toEqual([body]);
    expect(result.code).toBe(0);
  });

  it("rejects with bytes identical to the HTTP path", async () => {
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      BRANCH_PUSH,
    );
    const http = buildRejectionReport(
      ["refs/heads/wip"],
      ["report-status", "side-band-64k"],
    );
    expect(result.stdout.subarray(result.stdout.length - http.length)).toEqual(
      http,
    );
  });

  it("passes protocol v2 through to Gitea", async () => {
    // v2 is what makes incremental fetch expressible as stateless POSTs.
    await run(proxy, "git-upload-pack '/alice/ledger.git'", "0000", {
      env: { GIT_PROTOCOL: "version=2" },
    });
    expect(gitea.protocols[0]).toBe("version=2");
  });

  it("turns each v2 command into its own POST", async () => {
    const lsRefs = pkt("command=ls-refs\n") + "0000";
    const fetch = pkt("command=fetch\n") + "0000";
    await run(proxy, "git-upload-pack '/alice/ledger.git'", lsRefs + fetch, {
      env: { GIT_PROTOCOL: "version=2" },
    });

    expect(gitea.posts.map((p) => p.toString())).toEqual([lsRefs, fetch]);
  });

  it("refuses a v0 incremental fetch instead of silently fetching nothing", async () => {
    // The real shape: wants, flush, haves, flush — the second flush is the
    // client closing a round and waiting for an ACK. HTTP has no conversation
    // to continue, so the only honest answer is an error the user can read.
    const result = await run(
      proxy,
      "git-upload-pack '/alice/ledger.git'",
      pkt("want cafe\n") + "0000" + pkt("have dead\n") + pkt("done\n"),
    );

    expect(gitea.posts).toHaveLength(0);
    expect(result.stderr).toContain("protocol v2");
    expect(result.code).toBe(1);
  });

  it("carries a fresh v0 clone: wants, flush, then done", async () => {
    // Byte order matters and an earlier version of this test had it wrong,
    // putting `done` before the flush. It passed while real v0 clones were
    // refused, which only a real Gitea exposed.
    const body = pkt("want cafe\n") + "0000" + pkt("done\n");
    const result = await run(
      proxy,
      "git-upload-pack '/alice/ledger.git'",
      body,
    );

    expect(gitea.posts.map((p) => p.toString())).toEqual([body]);
    expect(result.code).toBe(0);
  });

  it("reports Gitea's refusal rather than pretending to succeed", async () => {
    gitea.postStatus = 403;
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      MAIN_PUSH,
    );
    expect(result.stderr).toContain("403");
    expect(result.code).toBe(1);
  });

  it("answers when Gitea is unreachable rather than leaving the client hanging", async () => {
    await gitea.close();
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      MAIN_PUSH,
    );
    expect(result.stderr).toContain("Could not reach the git backend");
    expect(result.code).toBe(1);
  });

  it("refuses a command list that never completes", async () => {
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      Buffer.from("0010" + "x".repeat(64 * 1024 + 16)),
    );
    expect(gitea.posts).toHaveLength(0);
    expect(result.code).toBe(1);
  });

  it("carries a pack far larger than any buffer we would want to hold", async () => {
    // Correctness under size, and the reason the body is a stream rather than a
    // string: a real pack is megabytes, and a push must not depend on the proxy
    // being willing to hold all of it at once.
    const pack = "P".repeat(2 * 1024 * 1024);
    const body =
      pkt("old new refs/heads/main\0report-status\n") + "0000PACK" + pack;

    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      body,
    );

    expect(gitea.posts).toHaveLength(1);
    expect(gitea.posts[0].length).toBe(Buffer.byteLength(body));
    expect(gitea.posts[0].toString()).toBe(body);
    expect(result.code).toBe(0);
  });

  it("survives a client that disconnects mid-push", async () => {
    // A cancelled push closes the channel without ending it, and during the
    // command-list read nothing has been forwarded yet. The half-read request
    // must not reach Gitea, and the proxy must still serve whoever comes next.
    const client = new Client();
    await new Promise<void>((resolve, reject) => {
      client.once("error", reject);
      client.once("ready", resolve);
      client.connect({
        host: "127.0.0.1",
        port: proxy.port,
        username: "git",
        privateKey: proxy.clientKey.privateKey,
        readyTimeout: 5000,
      });
    });
    await new Promise<void>((resolve, reject) => {
      client.exec("git-receive-pack '/alice/ledger.git'", (err, stream) => {
        if (err) return reject(err);
        stream.write(MAIN_PUSH.slice(0, 20));
        setTimeout(() => {
          client.destroy();
          resolve();
        }, 50);
      });
    });

    expect(gitea.posts).toHaveLength(0);

    const after = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      MAIN_PUSH,
    );
    expect(after.code).toBe(0);
  });

  it("reports a rejected push as a failure, not a success", async () => {
    // Every failure path ends the channel with exit(1); serve() used to follow
    // that with an unconditional exit(0). It worked only because SSH honours
    // the first exit-status — one library change from reporting a refused
    // request as success, on the path where success means the policy lapsed.
    gitea.postStatus = 403;
    const result = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      MAIN_PUSH,
    );

    expect(result.code).toBe(1);
    expect(result.code).not.toBe(0);
  });

  it("stays healthy across repeated abrupt disconnects", async () => {
    // An abrupt disconnect fires close, often error, and never end. Waiting only
    // on end parked the pump forever, holding its buffer and listeners for the
    // life of the process — one leak per abandoned push, on exactly the path a
    // flaky network exercises.
    //
    // The parked promise itself is not observable from here: the client is gone,
    // so only the server knows. What this asserts is the consequence that is
    // observable — nothing half-read reaches Gitea, and the proxy keeps serving.
    // The fix is structural: close and error set `ended` and wake the waiter.
    for (let i = 0; i < 5; i++) {
      const client = new Client();
      await new Promise<void>((resolve, reject) => {
        client.once("error", reject);
        client.once("ready", resolve);
        client.connect({
          host: "127.0.0.1",
          port: proxy.port,
          username: "git",
          privateKey: proxy.clientKey.privateKey,
          readyTimeout: 5000,
        });
      });
      await new Promise<void>((resolve, reject) => {
        client.exec("git-receive-pack '/alice/ledger.git'", (err, stream) => {
          if (err) return reject(err);
          stream.write(MAIN_PUSH.slice(0, 20));
          setTimeout(() => {
            client.destroy();
            resolve();
          }, 20);
        });
      });
    }

    expect(gitea.posts).toHaveLength(0);
    const after = await run(
      proxy,
      "git-receive-pack '/alice/ledger.git'",
      MAIN_PUSH,
    );
    expect(after.code).toBe(0);
    expect(gitea.posts).toHaveLength(1);
  });

  describe("what one account can hold open", () => {
    // A git operation opens one session; these limits are what keep one
    // account from holding unbounded channels in the process that also serves
    // GraphQL, REST and MCP.

    it("refuses a fifth session on one connection while the four open ones still complete", async () => {
      const client = await connectClient(proxy);
      const open = () => Promise.all([0, 1, 2, 3].map(() => openExec(client)));
      const held = await open();

      expect(await refused(client)).toBe(true);
      await finishAll(held);
      // Every slot is free again.
      await finishAll(await open());
      client.end();
    });

    it("refuses an account its eleventh session across connections, until one closes", async () => {
      const { clients, held } = await fillAccount(proxy);

      // The third connection holds only two, so this is the account's limit.
      expect(await refused(clients[2])).toBe(true);
      expect(await finish(held[2].pop()!)).toBe(0);
      held[2].push(await openExec(clients[2]));
      expect(await refused(clients[2])).toBe(true);

      await finishAll(held.flat());
      for (const client of clients) client.end();
    });

    it("frees every slot a connection held when it drops", async () => {
      const closes = serverCloses(proxy);

      // Dropped abruptly, mid-request, the way a lost network drops them.
      const first = await fillAccount(proxy);
      for (const channel of first.held.flat()) channel.write("0010");
      for (const client of first.clients) client.destroy();
      await Promise.all(closes);

      const second = await fillAccount(proxy);
      expect(await refused(second.clients[2])).toBe(true);
      await finishAll(second.held.flat());
      for (const client of second.clients) client.end();
    });
  });

  describe("a request that never completes", () => {
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it("is closed once its deadline passes, freeing its slot, while channels that sent nothing stay open", async () => {
      const client = await connectClient(proxy);
      const idle = [
        await openExec(client),
        await openExec(client),
        await openExec(client),
      ];
      let idleClosed = 0;
      for (const channel of idle) channel.on("close", () => (idleClosed += 1));
      const stalled = await openExec(client);
      const result = outcome(stalled).done;

      fakeDeadlineTimers();
      const pushed = jest.spyOn(RequestSplitter.prototype, "push");
      // The start of a pkt-line, and then nothing.
      stalled.write("0032want ");
      await until(() => pushed.mock.calls.length > 0);
      jest.advanceTimersByTime(TTL.MIN_5);

      expect((await result).code).toBe(1);
      expect(gitea.posts).toHaveLength(0);
      expect(idleClosed).toBe(0);
      // The connection was at its limit, so this needs the stalled slot.
      const next = await openExec(client);
      jest.useRealTimers();
      for (const channel of [...idle, next]) {
        expect(await finish(channel)).toBe(0);
      }
      client.end();
    });

    it("does not cut off a clone whose response takes longer than the deadline", async () => {
      let reply: ServerResponse | null = null;
      gitea.onPost = (req, res) => {
        req.resume();
        res.writeHead(200);
        res.write("first,");
        reply = res;
      };
      const client = await connectClient(proxy);
      const channel = await openExec(client);
      const result = outcome(channel);

      fakeDeadlineTimers();
      const pushed = jest.spyOn(RequestSplitter.prototype, "push");
      // The request in two pieces, so the deadline is armed and then cleared
      // once it is complete.
      const request = pkt("want cafe\n") + "0000" + pkt("done\n");
      channel.write(request.slice(0, 10));
      await until(() => pushed.mock.calls.length === 1);
      channel.end(request.slice(10));
      await until(() => result.live().endsWith("first,"));
      // Under the HTTP client's own five-minute idle limit, over ours.
      jest.advanceTimersByTime(2 * TTL.MIN_1);
      await tick();
      reply!.end("last");

      const { code, stdout } = await result.done;
      expect(code).toBe(0);
      expect(stdout.toString()).toMatch(/first,last$/);
      client.end();
    });

    it("does not cut off a push whose pack takes longer than the deadline", async () => {
      const client = await connectClient(proxy);
      const channel = await openExec(client, RECEIVE);
      const result = outcome(channel).done;
      const commands = pkt("old new refs/heads/main\0report-status\n") + "0000";

      fakeDeadlineTimers();
      const pushed = jest.spyOn(RequestSplitter.prototype, "push");
      // The command list in two pieces, so the deadline is armed and then
      // cleared once the list is complete.
      channel.write(commands.slice(0, 10));
      await until(() => pushed.mock.calls.length === 1);
      channel.write(commands.slice(10));
      await until(() => pushed.mock.calls.length === 2);
      jest.advanceTimersByTime(2 * TTL.MIN_1);
      await tick();
      channel.end("PACKDATA");

      expect((await result).code).toBe(0);
      expect(gitea.posts.map((p) => p.toString())).toEqual([
        commands + "PACKDATA",
      ]);
      client.end();
    });
  });

  describe("a client that stops answering", () => {
    // The proxy asks a quiet signed-in connection every 15 seconds whether its
    // client is still there. A session waiting for a request is never timed
    // (only a request in progress is), so this is all that frees the slots of
    // a client that went away between requests.
    const INTERVAL = 15_000;

    /** The TCP socket under an ssh2 client or server connection. */
    const socketOf = (conn: Client | Connection) =>
      (conn as unknown as { _sock: Socket })._sock;

    /**
     * Clients told to stop reading. Their own `destroy()` does nothing once
     * ssh2 thinks the socket unwritable, so the socket is closed directly.
     */
    let silenced: Client[] = [];

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
      for (const client of silenced) socketOf(client).destroy();
      silenced = [];
    });

    it("is dropped on the third silent interval, freeing every slot it held", async () => {
      let closed = 0;
      proxy.ssh.on("connection", (conn: Connection) =>
        conn.once("close", () => (closed += 1)),
      );
      // Before signing in, so the keepalive ssh2 arms at sign-in is fake too.
      fakeDeadlineTimers();
      const first = await fillAccount(proxy);
      // Reading nothing, it answers nothing and never sees the server hang
      // up: a laptop asleep, as the server sees one.
      silenced = first.clients;
      for (const client of silenced) socketOf(client).pause();

      for (let i = 0; i < 2; i++) jest.advanceTimersByTime(INTERVAL);
      for (let i = 0; i < 20; i++) await tick();
      expect(closed).toBe(0);
      jest.advanceTimersByTime(INTERVAL);
      await until(() => closed === first.clients.length);

      jest.useRealTimers();
      const second = await fillAccount(proxy);
      expect(await refused(second.clients[2])).toBe(true);
      await finishAll(second.held.flat());
      for (const client of second.clients) client.end();
    });

    it("keeps one that answers, so a slow clone outlasts several intervals and a stalled request still meets its deadline", async () => {
      let reply: ServerResponse | null = null;
      gitea.onPost = (req, res) => {
        req.resume();
        res.writeHead(200);
        res.write("first,");
        reply = res;
      };
      let server: Socket | undefined;
      let closed = false;
      proxy.ssh.on("connection", (conn: Connection) => {
        server = socketOf(conn);
        conn.once("close", () => (closed = true));
      });
      fakeDeadlineTimers();
      const client = await connectClient(proxy);
      const clone = await openExec(client);
      const cloning = outcome(clone);
      clone.end(pkt("want cafe\n") + "0000" + pkt("done\n"));
      await until(() => cloning.live().endsWith("first,"));

      const pushed = jest.spyOn(RequestSplitter.prototype, "push");
      const stalled = await openExec(client);
      const stalling = outcome(stalled).done;
      // The start of a pkt-line, and then nothing.
      stalled.write("0032want ");
      await until(() => pushed.mock.calls.length > 0);

      // Twice what a silent client is given, each ask answered before the next.
      for (let i = 0; i < 6; i++) {
        const before = server!.bytesRead;
        jest.advanceTimersByTime(INTERVAL);
        await until(() => server!.bytesRead > before);
      }

      // Answering keeps the connection, not a request that stopped coming.
      expect((await stalling).code).toBe(1);
      reply!.end("last");
      const { code, stdout } = await cloning.done;
      expect(code).toBe(0);
      expect(stdout.toString()).toMatch(/first,last$/);
      expect(closed).toBe(false);
      client.end();
    });
  });

  describe("a signed-in connection with no session open", () => {
    // Long enough that a loaded runner opens a session well inside it.
    const IDLE = 500;

    beforeEach(async () => {
      await proxy.close();
      proxy = await startProxy(gitea.port, { limits: { idleMs: IDLE } });
    });

    it("is closed once the idle period passes", async () => {
      const client = await connectClient(proxy);
      await new Promise<void>((resolve) =>
        client.once("close", () => resolve()),
      );
    });

    it("is never closed while a session is open, however long it runs, and is once it closes", async () => {
      let reply: ServerResponse | null = null;
      gitea.onPost = (req, res) => {
        req.resume();
        res.writeHead(200);
        res.write("first,");
        reply = res;
      };
      const client = await connectClient(proxy);
      let closed = false;
      const connectionClosed = new Promise<void>((resolve) =>
        client.once("close", () => {
          closed = true;
          resolve();
        }),
      );
      const channel = await openExec(client);
      const result = outcome(channel);
      channel.end(pkt("want cafe\n") + "0000" + pkt("done\n"));
      await until(() => result.live().endsWith("first,"));

      // Three idle periods into the transfer.
      await new Promise((resolve) => setTimeout(resolve, 3 * IDLE));
      expect(closed).toBe(false);
      reply!.end("last");
      const { code, stdout } = await result.done;
      expect(code).toBe(0);
      expect(stdout.toString()).toMatch(/first,last$/);
      await connectionClosed;
    });
  });

  it("holds a push back while Gitea is not reading it, then carries it byte for byte", async () => {
    // The pack is read off the channel only as the request to Gitea takes it.
    // Read eagerly, it would all be taken off the channel into memory and the
    // client would never have to wait.
    let release: () => void = () => {};
    gitea.onPost = (req, res) => {
      req.pause();
      const body: Buffer[] = [];
      release = () => {
        req.on("data", (c: Buffer) => body.push(c));
        req.resume();
      };
      req.on("end", () => {
        gitea.posts.push(Buffer.concat(body));
        res.writeHead(200);
        res.end("upstream-reply");
      });
    };
    // More than the stream, the request to Gitea and both sockets between
    // them can hold, so only holding the client back keeps it from all
    // being sent.
    const body = Buffer.concat([
      Buffer.from(pkt("old new refs/heads/main\0report-status\n") + "0000"),
      randomBytes(32 * 1024 * 1024),
    ]);
    const client = await connectClient(proxy);
    const channel = await openExec(client, RECEIVE);
    const result = outcome(channel).done;
    channel.write(body);
    channel.end();

    // Out of window with bytes still to send, and still so a while later.
    const window = () =>
      (channel as unknown as { outgoing: { window: number } }).outgoing.window;
    await until(() => window() === 0);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(window()).toBe(0);
    expect(channel.writableLength).toBeGreaterThan(0);
    expect(gitea.posts).toHaveLength(0);

    release();
    expect((await result).code).toBe(0);
    expect(gitea.posts).toHaveLength(1);
    expect(gitea.posts[0].equals(body)).toBe(true);
    client.end();
  });
});
