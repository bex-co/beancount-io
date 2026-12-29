import { chmod, writeFile } from "node:fs/promises";
import type { Server as NetServer, Socket } from "node:net";
import path from "node:path";
import { Client, type ClientChannel, type Server } from "ssh2";
import { clearRateLimitStores } from "@/shared/rate-limiter";
import { SshAuthenticator, sshFingerprint } from "../ssh-authenticator";
import { SshProxyServer, type SshConnectionLimits } from "../ssh-proxy-server";
import { generateTestKeyPair } from "./test-keys";

export interface Harness {
  port: number;
  /** The one key Gitea holds, which signs in as `usr_1`. */
  clientKey: { publicKey: string; privateKey: string };
  /** The ssh2 server under the proxy, to watch its connections. */
  ssh: Server;
  /** {@link appearFrom} on this proxy. */
  appearFrom: (ip: string) => () => void;
  /** What drops a user's cached Latest Updates after a push. */
  feedCacheDel: jest.Mock;
  close: () => Promise<void>;
}

/**
 * A listening proxy in front of the git smart-HTTP server on `giteaPort`,
 * with a stand-in Gitea that holds one client key. The per-address limits are
 * module state that outlives a proxy, so each one starts with none charged.
 *
 * No user owns the pushed ledger unless `ledgerOwnerId` names one, and then
 * every ledger is theirs; their limits come from whatever the test makes
 * `getUserTierLimits` answer.
 */
export async function startProxy(
  giteaPort: number,
  {
    limits,
    ledgerOwnerId,
  }: { limits?: Partial<SshConnectionLimits>; ledgerOwnerId?: string } = {},
): Promise<Harness> {
  clearRateLimitStores();
  const clientKey = generateTestKeyPair("client");
  const blob = Buffer.from(clientKey.publicKey.split(" ")[1], "base64");
  const giteaFactory = {
    getAdminApiClient: () => ({
      user: {
        userCurrentListKeys: async ({
          fingerprint,
        }: {
          fingerprint: string;
        }) => ({
          data:
            fingerprint === sshFingerprint(blob)
              ? [{ fingerprint, user: { login: "un_alice" } }]
              : [],
        }),
      },
    }),
  };
  const userModel = {
    getUserByUsername: async () => ({
      id: "usr_1",
      ledger_username: "un_alice",
      ledger_password: "pw",
    }),
  };
  const feedCacheDel = jest.fn().mockResolvedValue(undefined);
  const server = new SshProxyServer(
    {
      port: 0,
      hostKeys: [generateTestKeyPair("test-host").privateKey],
      gitea: { host: "127.0.0.1", port: giteaPort },
      ledgerApiBaseUrl: "http://ledger.invalid",
      limits,
    },
    new SshAuthenticator(
      giteaFactory as never,
      userModel as never,
      {} as never,
    ),
    // Without `ledgerOwnerId` no user matches the repo owner, so the push
    // limits fail open on every push here. Deliberate: the tests that leave it
    // out assert the transport, which no verdict may change.
    {
      models: {
        user: {
          getUserByUsername: async () =>
            ledgerOwnerId ? { id: ledgerOwnerId } : null,
        },
      },
      db: {},
      stripe: {},
      stores: {},
      cacheHelper: { del: feedCacheDel },
    } as never,
  );
  // eslint-disable-next-line no-restricted-syntax -- SshProxyServer.listen() binds 0.0.0.0 itself; unlike a hostless listen, that IPv4 wildcard is not handed a port held on 127.0.0.1.
  const port = await server.listen();
  return {
    port,
    clientKey,
    ssh: (server as unknown as { server: Server }).server,
    appearFrom: (ip) => appearFrom(server, ip),
    feedCacheDel,
    close: () => server.close(),
  };
}

/**
 * Makes the sockets `proxy` accepts from now on appear to come from `ip`, to
 * its own limits and to ssh2 alike. Returns what stops it.
 */
export function appearFrom(proxy: SshProxyServer, ip: string): () => void {
  const { listener } = proxy as unknown as { listener: NetServer };
  const rewrite = (socket: Socket) =>
    Object.defineProperty(socket, "remoteAddress", { value: ip });
  listener.prependListener("connection", rewrite);
  return () => listener.removeListener("connection", rewrite);
}

/** Signs in once, with the key the stand-in Gitea holds. */
export async function connectClient(harness: Harness): Promise<Client> {
  const client = new Client();
  await new Promise<void>((resolve, reject) => {
    client.once("error", reject);
    client.once("ready", () => {
      client.removeListener("error", reject);
      client.on("error", () => {});
      resolve();
    });
    client.connect({
      host: "127.0.0.1",
      port: harness.port,
      username: "git",
      privateKey: harness.clientKey.privateKey,
      readyTimeout: 5000,
    });
  });
  return client;
}

/** Opens an exec channel, or rejects with the error ssh2 reports for a refusal. */
export function openExec(
  client: Client,
  command = "git-upload-pack '/alice/ledger.git'",
  env?: Record<string, string>,
): Promise<ClientChannel> {
  return new Promise((resolve, reject) =>
    client.exec(command, { env }, (err, stream) =>
      err ? reject(err) : resolve(stream),
    ),
  );
}

/**
 * The `GIT_SSH_COMMAND` for real git through `harness`: OpenSSH signing in
 * with the key the stand-in Gitea holds, written into `dir`, and no host or
 * user configuration of this machine.
 */
export async function sshCommandFor(
  harness: Harness,
  dir: string,
): Promise<string> {
  const keyFile = path.join(dir, "id_client");
  await writeFile(keyFile, harness.clientKey.privateKey);
  await chmod(keyFile, 0o600);
  return [
    "ssh",
    "-F /dev/null",
    `-i ${keyFile}`,
    "-o IdentitiesOnly=yes",
    "-o BatchMode=yes",
    "-o StrictHostKeyChecking=no",
    "-o UserKnownHostsFile=/dev/null",
    "-o LogLevel=ERROR",
  ].join(" ");
}
