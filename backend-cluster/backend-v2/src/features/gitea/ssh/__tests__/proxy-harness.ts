import type { Server } from "ssh2";
import { SshAuthenticator, sshFingerprint } from "../ssh-authenticator";
import { SshProxyServer } from "../ssh-proxy-server";
import { generateTestKeyPair } from "./test-keys";

export interface Harness {
  port: number;
  /** The one key Gitea holds, which signs in as `usr_1`. */
  clientKey: { publicKey: string; privateKey: string };
  /** The ssh2 server under the proxy, to watch its connections. */
  ssh: Server;
  /** What drops a user's cached Latest Updates after a push. */
  feedCacheDel: jest.Mock;
  close: () => Promise<void>;
}

/**
 * A listening proxy in front of the git smart-HTTP server on `giteaPort`,
 * with a stand-in Gitea that holds one client key.
 */
export async function startProxy(giteaPort: number): Promise<Harness> {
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
  await server.listen();
  const ssh = (server as unknown as { server: Server }).server;
  return {
    port: (ssh.address() as { port: number }).port,
    clientKey,
    ssh,
    feedCacheDel,
    close: () => server.close(),
  };
}
