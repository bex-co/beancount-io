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
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);
jest.mock("@/foundation/redis/redis-admission", () => mockFakeRedisAdmission);
jest.mock("@/features/stripe/operations/get-user-tier", () => ({
  getUserTierLimits: jest.fn(async () => ({
    maxDirectives: -1,
    maxRepoSizeKb: 256,
  })),
}));

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { clearRateLimitStores } from "@/shared/rate-limiter";
import { MAY_PUSH, MAY_READ } from "../../api/__tests__/gitea-repository-api";
import { startHttpsProxy } from "../../api/__tests__/https-proxy-harness";
import {
  gitHttpBackend,
  isolatedGitEnv,
  seedRepos,
} from "../../api/__tests__/git-http-backend";
import { describeWithSsh } from "../../ssh/__tests__/openssh-available";
import {
  sshCommandFor,
  startProxy,
  type Harness,
} from "../../ssh/__tests__/proxy-harness";

/**
 * The push limits as a pusher meets them: real `git`, over HTTPS and over
 * OpenSSH, through each proxy to `git http-backend` standing in for Gitea.
 * The owner's size limit is lowered to 256 KB, so one push, and the owner's
 * pushes in a day, may carry 768 KB.
 */
const run = promisify(execFile);
const ONE_PUSH = 768 * 1024;

let root: string;
/** What Gitea says the pusher may do. */
let repository: object;
let gitea: http.Server;
let httpsProxy: http.Server;
let ssh: Harness;
let sshCommand: string;
const remotes = {} as Record<"https" | "ssh", string>;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "push-allowance-real-git-"));
  await seedRepos(root, ["book"]);
  gitea = http.createServer(gitHttpBackend(root, () => repository));
  await new Promise<void>((resolve) => gitea.listen(0, "127.0.0.1", resolve));
  const giteaPort = (gitea.address() as { port: number }).port;

  const https = await startHttpsProxy(`http://127.0.0.1:${giteaPort}`, "usr_1");
  httpsProxy = https.server;
  remotes.https = `${https.url.replace("//", "//alice:pw@")}/git/alice/book.git`;

  ssh = await startProxy(giteaPort, { ledgerOwnerId: "usr_1" });
  remotes.ssh = `ssh://git@127.0.0.1:${ssh.port}/alice/book.git`;
  sshCommand = await sshCommandFor(ssh, root);
});

afterAll(async () => {
  await ssh?.close();
  for (const server of [httpsProxy, gitea]) {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  }
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  clearRateLimitStores();
  fakeRedisCounterState.reset();
  repository = MAY_PUSH;
});

async function git(args: string[]) {
  return run("git", ["-c", "credential.helper=", ...args], {
    env: { ...isolatedGitEnv(root), GIT_SSH_COMMAND: sshCommand },
  });
}

/** Run git and return how it ended and what it printed, never throwing. */
async function attempt(args: string[]) {
  try {
    const { stderr } = await git(args);
    return { ok: true, stderr };
  } catch (error) {
    return { ok: false, stderr: (error as { stderr: string }).stderr };
  }
}

let checkouts = 0;
async function clone(transport: "https" | "ssh") {
  const dir = path.join(root, `checkout-${checkouts++}`);
  await git(["clone", "-q", remotes[transport], dir]);
  return dir;
}

async function commit(dir: string, change: () => Promise<unknown>) {
  await change();
  await git(["-C", dir, "add", "-A"]);
  await git(["-C", dir, "commit", "-q", "-m", "change"]);
}

/** Commits `bytes` of incompressible data, so the pack is as large. */
const addFile = (dir: string, name: string, bytes: number) =>
  commit(dir, () => writeFile(path.join(dir, name), randomBytes(bytes)));

const upstreamMain = async () =>
  (
    await git(["-C", path.join(root, "alice", "book.git"), "rev-parse", "main"])
  ).stdout.trim();

describeWithSsh("the push limits, as real git prints them", () => {
  jest.setTimeout(60_000);

  it.each([
    ["HTTPS, streamed chunked", "https", ["-c", "http.postBuffer=65536"]],
    [
      "HTTPS, sent whole with its length",
      "https",
      ["-c", "http.postBuffer=8M"],
    ],
    ["SSH", "ssh", []],
  ] as const)(
    "refuses a push past the cap over %s, saying why, and lands nothing",
    async (_how, transport, config) => {
      const dir = await clone(transport);
      const before = await upstreamMain();
      await addFile(dir, "scans.bin", ONE_PUSH + 64 * 1024);
      const result = await attempt([
        "-C",
        dir,
        ...config,
        "push",
        "origin",
        "main",
      ]);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("This push is larger than 0.8 MB");
      expect(result.stderr).toContain("Push the history in parts");
      expect(await upstreamMain()).toBe(before);

      // Nothing of it counts against the day: the same clone can push again
      // once the push is smaller.
      await git(["-C", dir, "reset", "-q", "--hard", "HEAD~1"]);
      await addFile(dir, "scans.bin", ONE_PUSH / 2);
      expect(
        await attempt(["-C", dir, "push", "-q", "origin", "main"]),
      ).toMatchObject({ ok: true });
    },
  );

  it.each([
    ["HTTPS, streamed chunked", "https", ["-c", "http.postBuffer=65536"]],
    ["SSH", "ssh", []],
  ] as const)(
    "refuses a reader's push over %s, saying why, and lands nothing",
    async (_how, transport, config) => {
      const dir = await clone(transport);
      const before = await upstreamMain();
      await addFile(dir, "scans.bin", ONE_PUSH / 2);
      const push = () =>
        attempt(["-C", dir, ...config, "push", "origin", "main"]);

      repository = MAY_READ;
      const reader = await push();
      expect(reader.ok).toBe(false);
      expect(reader.stderr).toContain("you can read this ledger but not push");
      expect(reader.stderr).toContain("Ask its owner to make you a collabor");

      // An answer without permissions, as from a Gitea that is failing.
      repository = {};
      const unchecked = await push();
      expect(unchecked.ok).toBe(false);
      expect(unchecked.stderr).toContain("could not check your access");
      expect(unchecked.stderr).toContain("Nothing was pushed. Try again");

      expect(await upstreamMain()).toBe(before);
      expect(fakeRedisCounterState.windows.size).toBe(0);
    },
  );

  it("holds the owner to a day's pushes across transports, while a push that only deletes files still lands", async () => {
    const dir = await clone("https");
    await addFile(dir, "january.bin", (ONE_PUSH * 2) / 3);
    expect(
      await attempt(["-C", dir, "push", "-q", "origin", "main"]),
    ).toMatchObject({ ok: true });

    await git(["-C", dir, "remote", "set-url", "origin", remotes.ssh]);
    await addFile(dir, "february.bin", (ONE_PUSH * 2) / 3);
    const refused = await attempt(["-C", dir, "push", "origin", "main"]);
    expect(refused.ok).toBe(false);
    expect(refused.stderr).toContain("the most a day allows");
    const landed = await upstreamMain();

    await git(["-C", dir, "reset", "-q", "--hard", "HEAD~1"]);
    await commit(dir, () => git(["-C", dir, "rm", "-q", "january.bin"]));
    expect(
      await attempt(["-C", dir, "push", "-q", "origin", "main"]),
    ).toMatchObject({ ok: true });
    expect(await upstreamMain()).not.toBe(landed);
  });
});
