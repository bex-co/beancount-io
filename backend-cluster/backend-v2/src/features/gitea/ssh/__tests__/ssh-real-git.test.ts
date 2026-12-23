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

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  gitHttpBackend,
  isolatedGitEnv,
  seedRepos,
} from "@/features/gitea/api/__tests__/git-http-backend";
import { describeWithSsh } from "./openssh-available";
import { startProxy, type Harness } from "./proxy-harness";

/**
 * Git over SSH as users run it: real `git` and OpenSSH through the proxy, in
 * front of `git http-backend` standing in for Gitea's smart HTTP. The relay
 * tests check the framing on bytes; this checks that what real git sends
 * still comes apart into requests and back together into a working clone,
 * fetch and push.
 */
const run = promisify(execFile);

let root: string;
let gitea: http.Server;
let proxy: Harness;
let remote: string;
let sshCommand: string;

async function git(args: string[]) {
  return run("git", args, {
    env: { ...isolatedGitEnv(root), GIT_SSH_COMMAND: sshCommand },
  });
}

let checkouts = 0;
async function clone(): Promise<string> {
  const dir = path.join(root, `checkout-${checkouts++}`);
  await git(["clone", "-q", remote, dir]);
  return dir;
}

async function commit(dir: string, file: string, content: string | Buffer) {
  await writeFile(path.join(dir, file), content);
  await git(["-C", dir, "add", file]);
  await git(["-C", dir, "commit", "-q", "-m", file]);
  return (await git(["-C", dir, "rev-parse", "HEAD"])).stdout.trim();
}

/** Where `main` points on the stand-in Gitea. */
async function upstreamMain(): Promise<string> {
  const bare = path.join(root, "alice", "book.git");
  return (await git(["-C", bare, "rev-parse", "main"])).stdout.trim();
}

describeWithSsh("Git over SSH with real git and OpenSSH", () => {
  jest.setTimeout(60_000);

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ssh-real-git-"));
    await seedRepos(root, ["book"]);
    gitea = http.createServer(gitHttpBackend(root));
    await new Promise<void>((resolve) => gitea.listen(0, "127.0.0.1", resolve));
    proxy = await startProxy((gitea.address() as { port: number }).port);

    const keyFile = path.join(root, "id_client");
    await writeFile(keyFile, proxy.clientKey.privateKey);
    await chmod(keyFile, 0o600);
    remote = `ssh://git@127.0.0.1:${proxy.port}/alice/book.git`;
    sshCommand = [
      "ssh",
      "-F /dev/null",
      `-i ${keyFile}`,
      "-o IdentitiesOnly=yes",
      "-o BatchMode=yes",
      "-o StrictHostKeyChecking=no",
      "-o UserKnownHostsFile=/dev/null",
      "-o LogLevel=ERROR",
    ].join(" ");
  });

  afterAll(async () => {
    await proxy?.close();
    gitea?.closeAllConnections();
    await new Promise<void>((resolve) => gitea?.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });

  it("clones, pushes main, and fetches what another clone pushed", async () => {
    const [mine, theirs] = await Promise.all([clone(), clone()]);
    expect(await readFile(path.join(mine, "main.beancount"), "utf8")).toBe(
      "; ledger\n",
    );

    const pushed = await commit(theirs, "2026.beancount", "; more\n");
    await git(["-C", theirs, "push", "-q", "origin", "main"]);
    expect(await upstreamMain()).toBe(pushed);

    await git(["-C", mine, "fetch", "-q", "origin"]);
    expect(
      (await git(["-C", mine, "rev-parse", "origin/main"])).stdout.trim(),
    ).toBe(pushed);
  });

  it("carries a push larger than the proxy holds at once, intact", async () => {
    // Incompressible, so the pack is as large as the file: twice what one
    // channel can make the proxy hold before the client has to wait. Gitea's
    // side checks every object it receives, so arriving at the same commit
    // means every byte arrived.
    const dir = await clone();
    const pushed = await commit(dir, "receipts.bin", randomBytes(8 << 20));
    await git(["-C", dir, "push", "-q", "origin", "main"]);
    expect(await upstreamMain()).toBe(pushed);
  });
});
