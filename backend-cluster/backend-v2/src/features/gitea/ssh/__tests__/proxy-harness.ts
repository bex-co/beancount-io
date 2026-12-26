import type { Server as NetServer, Socket } from "node:net";
import { Client, type Server } from "ssh2";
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
 */
export async function startProxy(
  giteaPort: number,
  limits?: Partial<SshConnectionLimits>,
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
    // No user matches the repo owner, so the shadow directive-limit check fails
    // open on every push here. Deliberate: these tests assert the transport, and
    // a verdict must never be able to change whether a push is forwarded.
    {
      models: { user: { getUserByUsername: async () => null } },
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
