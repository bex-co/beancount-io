import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
  fakeRedisAdmission as mockFakeRedisAdmission,
} from "@/foundation/redis/__tests__/fake-redis-counter";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
    warn: jest.fn(),
  },
}));
// The owner's day is shared through Redis by both proxies.
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);
jest.mock("@/foundation/redis/redis-admission", () => mockFakeRedisAdmission);
jest.mock("@/features/stripe/operations/get-user-tier", () => ({
  getUserTierLimits: jest.fn(),
}));

import { once } from "node:events";
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { ClientChannel } from "ssh2";
import { formatLedgerBytes, KB } from "@/foundation/fava";
import { getUserTierLimits } from "@/features/stripe/operations/get-user-tier";
import { CACHE_KEYS, TTL } from "@/shared/cache";
import { clearRateLimitStores } from "@/shared/rate-limiter";
import { pktLine as pkt } from "../../api/git-proxy-handler";
import { startHttpsProxy } from "../../api/__tests__/https-proxy-harness";
import {
  connectClient,
  startProxy,
  type Harness,
} from "../../ssh/__tests__/proxy-harness";

/**
 * What a push past its limits does to the bytes, on both transports at once:
 * real sockets from a client through each proxy to a stand-in Gitea that
 * counts what reaches it. The owner's plan is lowered to a 64 KB size limit,
 * so one push may carry 192 KB, and so may the owner's pushes in a day.
 */
const tier = getUserTierLimits as jest.Mock;
const LIMIT_KB = 64;
const CAP = 3 * LIMIT_KB * KB;
const OWNER = "usr_1";

interface Post {
  /** The ledger pushed to. */
  repo: string;
  /** Bytes Gitea read of the body. */
  received: number;
  /** Whether the body reached its end, rather than being cut off. */
  ended: boolean;
  /** Set once Gitea is done with the request, however it ended. */
  settled: boolean;
  body: Buffer;
}

const posts: Post[] = [];
/**
 * Whether Gitea starts answering a push before it has all of it, as it does
 * when it reports progress while unpacking.
 */
let answerEarly = false;
let gitea: http.Server;
let ssh: Harness;
let httpsProxy: http.Server;
let httpsUrl: string;

const ADVERT =
  pkt("# service=git-receive-pack\n") +
  "0000" +
  pkt("cafe refs/heads/main\0report-status side-band-64k\n") +
  "0000";

async function listen(server: http.Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as { port: number }).port;
}

beforeAll(async () => {
  gitea = http.createServer((req, res) => {
    if (req.method === "GET") {
      res.end(ADVERT);
      return;
    }
    const post: Post = {
      repo: (req.url ?? "").split("/")[2].replace(/\.git$/, ""),
      received: 0,
      ended: false,
      settled: false,
      body: Buffer.alloc(0),
    };
    posts.push(post);
    req.once("close", () => (post.settled = true));
    if (answerEarly) {
      res.writeHead(200);
      res.write(pkt("\x02Unpacking objects:   0%\n"));
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      post.received += chunk.length;
      chunks.push(chunk);
    });
    req.on("end", () => {
      post.ended = true;
      post.body = Buffer.concat(chunks);
      res.end(pkt("unpack ok\n") + pkt("ok refs/heads/main\n") + "0000");
    });
  });
  const giteaPort = await listen(gitea);
  ssh = await startProxy(giteaPort, { ledgerOwnerId: OWNER });
  ({ url: httpsUrl, server: httpsProxy } = await startHttpsProxy(
    `http://127.0.0.1:${giteaPort}`,
    OWNER,
  ));
});

afterAll(async () => {
  await ssh?.close();
  for (const server of [httpsProxy, gitea]) {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  }
});

beforeEach(() => {
  answerEarly = false;
  clearRateLimitStores();
  fakeRedisCounterState.reset();
  tier.mockResolvedValue({ maxDirectives: -1, maxRepoSizeKb: LIMIT_KB });
});

/** A push to `ref` whose pack is `packBytes` of incompressible data. */
function pushBody(packBytes: number, ref = "refs/heads/main"): Buffer {
  return Buffer.concat([
    Buffer.from(
      pkt(`old new ${ref}\0report-status side-band-64k\n`) + "0000PACK",
    ),
    randomBytes(packBytes),
  ]);
}

/** A push that only deletes a file: a commit and a tree, a few hundred bytes. */
const DELETE_ONLY = pushBody(300);

/**
 * Every push goes to a ledger of its own (all the owner's), so what Gitea
 * read of each is told apart even when an aborted request reaches it late.
 */
let ledgers = 0;
const nextLedger = () => `book-${ledgers++}`;

/**
 * What Gitea read of each push to `repo`, once it is done with them. A push
 * cut off early may never reach Gitea at all, so waiting for one gives up
 * after a while and finds none.
 */
async function received(repo: string): Promise<Post[]> {
  const mine = () => posts.filter((p) => p.repo === repo);
  const giveUp = Date.now() + 2_000;
  while (Date.now() < giveUp) {
    if (mine().length > 0 && mine().every((p) => p.settled)) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return mine();
}

interface Outcome {
  /** The ledger it went to. */
  repo: string;
  /** What the client was answered with: SSH's stdout, or the HTTP body. */
  answer: string;
  /** SSH's stderr. */
  stderr: string;
  /** SSH's exit status, or the HTTP status. */
  code: number | null;
}

/** Pushes `body` over SSH a chunk at a time, as git writes a pack. */
async function overSsh(
  body: Buffer,
  { chunk = 16 * KB } = {},
): Promise<Outcome> {
  const repo = nextLedger();
  const client = await connectClient(ssh);
  const channel = await new Promise<ClientChannel>((resolve, reject) =>
    client.exec(`git-receive-pack '/alice/${repo}.git'`, (err, stream) =>
      err ? reject(err) : resolve(stream),
    ),
  );
  const stdout: Buffer[] = [];
  let stderr = "";
  let closed = false;
  channel.on("data", (c: Buffer) => stdout.push(c));
  channel.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
  const done = new Promise<number | null>((resolve) =>
    channel.on("close", (code?: number | null) => {
      closed = true;
      resolve(code ?? null);
    }),
  );
  for (let at = 0; at < body.length && !closed; at += chunk) {
    if (!channel.write(body.subarray(at, at + chunk))) {
      await Promise.race([once(channel, "drain"), done]);
    }
  }
  if (!closed) channel.end();
  const code = await done;
  client.end();
  return { repo, answer: Buffer.concat(stdout).toString(), stderr, code };
}

/**
 * Pushes `body` over HTTPS, chunked as git streams a large pack, or with its
 * length declared as git sends one it holds whole.
 */
async function overHttps(
  body: Buffer,
  { declareLength = false, chunk = 16 * KB } = {},
): Promise<Outcome> {
  const repo = nextLedger();
  const req = http.request(
    `${httpsUrl}/git/alice/${repo}.git/git-receive-pack`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from("alice:pw").toString("base64")}`,
        "Content-Type": "application/x-git-receive-pack-request",
        ...(declareLength ? { "Content-Length": String(body.length) } : {}),
      },
    },
  );
  const response = new Promise<Outcome>((resolve, reject) => {
    req.once("error", reject);
    req.once("response", (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () =>
        resolve({
          repo,
          answer: Buffer.concat(chunks).toString(),
          stderr: "",
          code: res.statusCode ?? null,
        }),
      );
    });
  });
  // Node reports no `drain` once the whole response is in.
  let answered = false;
  const answer = response.then(() => (answered = true));
  for (let at = 0; at < body.length; at += chunk) {
    if (!req.write(body.subarray(at, at + chunk)) && !answered) {
      await Promise.race([once(req, "drain"), answer]);
    }
  }
  // Git reads the answer only once the proxy has taken the whole push.
  await new Promise<void>((resolve) => req.end(resolve));
  return response;
}

const transports = [
  ["SSH", overSsh],
  ["HTTPS", overHttps],
] as const;

describe.each(transports)("one push over %s", (_name, push) => {
  jest.setTimeout(20_000);

  it("is refused once past three times the owner's size limit, naming that cap, and Gitea gets no more than the cap", async () => {
    const result = await push(pushBody(CAP + 64 * KB));
    expect(result.answer + result.stderr).toContain(formatLedgerBytes(CAP));
    const gitea = await received(result.repo);
    expect(gitea.every((p) => !p.ended)).toBe(true);
    expect(gitea.reduce((n, p) => n + p.received, 0)).toBeLessThanOrEqual(CAP);
  });

  it("is still refused with the reason when Gitea started answering before it had the push", async () => {
    answerEarly = true;
    const result = await push(pushBody(CAP + 64 * KB));
    expect(result.answer + result.stderr).toContain(formatLedgerBytes(CAP));
    const gitea = await received(result.repo);
    expect(gitea.reduce((n, p) => n + p.received, 0)).toBeLessThanOrEqual(CAP);
  });

  it("is forwarded byte for byte under the cap", async () => {
    const body = pushBody(CAP - 1 * KB);
    const result = await push(body);
    expect(result.answer).toContain("ok refs/heads/main");
    const gitea = await received(result.repo);
    expect(gitea).toHaveLength(1);
    expect(gitea[0].body.equals(body)).toBe(true);
  });

  it("is never refused for an owner whose plan has no size limit", async () => {
    tier.mockResolvedValue({ maxDirectives: -1, maxRepoSizeKb: -1 });
    const body = pushBody(2 * CAP);
    const result = await push(body);
    expect(result.answer).toContain("ok refs/heads/main");
    expect((await received(result.repo))[0].body.equals(body)).toBe(true);
  });

  it("that only deletes files still lands once the owner's day is spent", async () => {
    expect((await push(pushBody(CAP - 1 * KB))).answer).toContain(
      "ok refs/heads/main",
    );
    expect((await push(pushBody(4 * KB))).answer).not.toContain(
      "ok refs/heads/main",
    );
    const deleted = await push(DELETE_ONLY);
    expect(deleted.answer).toContain("ok refs/heads/main");
    expect((await received(deleted.repo))[0].body.equals(DELETE_ONLY)).toBe(
      true,
    );
  });
});

it.each(transports)(
  "a large push to another branch over %s is refused with the reason, and Gitea gets none of it",
  async (_name, push) => {
    // More than the sockets hold: the proxy has to read on after refusing.
    const result = await push(pushBody(4 * 1024 * KB, "refs/heads/draft"));
    expect(result.answer).toContain(
      "ng refs/heads/draft only refs/heads/main may be pushed",
    );
    expect(posts.filter((p) => p.repo === result.repo)).toEqual([]);
  },
);

describe("the owner's day, across transports", () => {
  jest.setTimeout(20_000);
  const most = pushBody((CAP * 2) / 3);

  it.each([
    ["SSH then HTTPS", overSsh, overHttps],
    ["HTTPS then SSH", overHttps, overSsh],
  ])(
    "refuses the push that takes it past the budget: %s",
    async (_order, first, second) => {
      const landed = await first(most);
      expect(landed.answer).toContain("ok refs/heads/main");
      const refused = await second(most);
      expect(refused.answer + refused.stderr).toContain(
        "the most a day allows",
      );
      const gitea = [
        ...(await received(landed.repo)),
        ...(await received(refused.repo)),
      ];
      expect(gitea.filter((p) => p.ended)).toHaveLength(1);
      expect(gitea.reduce((n, p) => n + p.received, 0)).toBeLessThanOrEqual(
        CAP,
      );
    },
  );

  it.each(transports)(
    "refuses over %s before forwarding a byte once small pushes take it a tenth past the budget",
    async (_name, push) => {
      fakeRedisCounterState.windows.set(
        CACHE_KEYS.git.pushedBytesByOwner(OWNER),
        new Map([[Math.floor(Date.now() / TTL.HOUR_1), Math.ceil(CAP * 1.1)]]),
      );
      const result = await push(DELETE_ONLY);
      // A protocol refusal, which git prints beside the ref.
      expect(result.answer).toContain("ng refs/heads/main over the");
      expect(result.answer).toContain("dashboard");
      expect(await received(result.repo)).toHaveLength(0);
    },
  );
});

describe("a push over HTTPS that declares its length", () => {
  it("is refused before a byte is forwarded when that length is past the cap", async () => {
    const result = await overHttps(pushBody(CAP + 1 * KB), {
      declareLength: true,
    });
    expect(result.code).toBe(200);
    expect(result.answer).toContain(
      `ng refs/heads/main larger than the ${formatLedgerBytes(CAP)}`,
    );
    expect(await received(result.repo)).toHaveLength(0);
  });

  it("is forwarded whole under it", async () => {
    const body = pushBody(CAP - 1 * KB);
    const result = await overHttps(body, { declareLength: true });
    expect(result.answer).toContain("ok refs/heads/main");
    expect((await received(result.repo))[0].body.equals(body)).toBe(true);
  });
});
