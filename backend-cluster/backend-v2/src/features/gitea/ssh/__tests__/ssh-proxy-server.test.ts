import { BaseAgent, Client, utils } from "ssh2";
import type {
  ClientInfo,
  Connection,
  IdentityCallback,
  ParsedKey,
  Server,
  SignCallback,
} from "ssh2";
import { SshProxyServer } from "../ssh-proxy-server";
import { generateTestKeyPair } from "./test-keys";
import { sshFingerprint } from "../ssh-authenticator";
import { SshAuthenticator } from "../ssh-authenticator";
import { clearRateLimitStores } from "@/shared/rate-limiter";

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
 * These drive a real ssh2 server with a real ssh2 client, because the parts
 * worth testing here are the ones the pure functions cannot cover: that an
 * unindexed key is actually refused at the protocol level, and that a shell
 * request is actually rejected rather than merely intended to be.
 */

function rsaHostKey(): string {
  // Generated through ssh2 rather than the ssh-keygen binary: the CI runner has
  // no OpenSSH tooling, and a host key is not what these tests are about.
  return generateTestKeyPair("test-host").privateKey;
}

function makeServer(indexed: Record<string, string>) {
  // A stand-in for Gitea: it answers a fingerprint search with the owner, which
  // is the only thing the authenticator asks anyone.
  const lookups = jest
    .fn()
    .mockImplementation(async ({ fingerprint }: { fingerprint: string }) => ({
      data: indexed[fingerprint]
        ? [
            {
              fingerprint,
              user: { login: `login-${indexed[fingerprint]}` },
            },
          ]
        : [],
    }));
  const giteaFactory = {
    getAdminApiClient: () => ({ user: { userCurrentListKeys: lookups } }),
  };
  const userModel = {
    getUserByUsername: jest
      .fn()
      .mockImplementation(async (_db: unknown, login: string) =>
        login.startsWith("login-")
          ? {
              id: login.slice("login-".length),
              ledger_username: login,
              ledger_password: "pw",
            }
          : null,
      ),
  };
  const server = new SshProxyServer(
    {
      port: 0,
      hostKeys: [rsaHostKey()],
      gitea: { host: "127.0.0.1", port: 1 },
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
      cacheHelper: {},
    } as never,
  );
  return { server, lookups };
}

function connect(
  port: number,
  privateKey: string,
): Promise<{ client: Client } | { error: Error }> {
  return new Promise((resolve) => {
    const client = new Client();
    client.once("ready", () => resolve({ client }));
    client.once("error", (error) => resolve({ error }));
    client.connect({
      host: "127.0.0.1",
      port,
      username: "git",
      privateKey,
      readyTimeout: 5000,
    });
  });
}

/**
 * Offers each key in turn on one connection, the way ssh offers the keys in an
 * agent. Resolves true if one was accepted, false once the connection closes.
 */
function offerKeys(port: number, privateKeys: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const client = new Client();
    client.once("ready", () => {
      resolve(true);
      client.end();
    });
    // A refusal surfaces as an error and then a close; only the close matters.
    client.on("error", () => {});
    client.once("close", () => resolve(false));
    client.connect({
      host: "127.0.0.1",
      port,
      readyTimeout: 5000,
      username: "git",
      authHandler: privateKeys.map((key) => ({
        type: "publickey" as const,
        username: "git",
        key,
      })),
    });
  });
}

describe("SshProxyServer", () => {
  let server: SshProxyServer;
  let port: number;
  let clientKey: { publicKey: string; privateKey: string };

  // The per-address limit is module state that outlives a server.
  beforeEach(() => clearRateLimitStores());

  afterEach(async () => {
    await server?.close();
    clearRateLimitStores();
  });

  async function start(indexUser: string | null) {
    clientKey = generateTestKeyPair("client");
    const blob = Buffer.from(clientKey.publicKey.split(" ")[1], "base64");
    const indexed = indexUser ? { [sshFingerprint(blob)]: indexUser } : {};
    const made = makeServer(indexed);
    server = made.server;
    await server.listen();
    port = (
      server as unknown as { server: { address(): { port: number } } }
    ).server.address().port;
    return made;
  }

  it("accepts a key Gitea holds", async () => {
    await start("user-1");
    const result = await connect(port, clientKey.privateKey);
    expect("client" in result).toBe(true);
    if ("client" in result) result.client.end();
  });

  it("refuses a key Gitea does not hold", async () => {
    // Fail closed: an unattributable key must not reach Gitea at all.
    await start(null);
    const result = await connect(port, clientKey.privateKey);
    expect("error" in result).toBe(true);
  });

  describe("key lookups", () => {
    it("asks Gitea about a key once per connection", async () => {
      // ssh2 asks about the key twice: once to check it, then with a signature.
      const { lookups } = await start("user-1");

      for (const lookupsSoFar of [1, 2]) {
        const result = await connect(port, clientKey.privateKey);
        if (!("client" in result)) throw new Error("expected to connect");
        result.client.end();
        expect(lookups).toHaveBeenCalledTimes(lookupsSoFar);
      }
    });

    it("refuses a key on the next connection once Gitea no longer holds it", async () => {
      const { lookups } = await start("user-1");
      const first = await connect(port, clientKey.privateKey);
      if (!("client" in first)) throw new Error("expected to connect");
      first.client.end();

      lookups.mockResolvedValueOnce({ data: [] });
      expect("error" in (await connect(port, clientKey.privateKey))).toBe(true);
    });

    it("still checks the signature on the request that reuses the lookup", async () => {
      const { lookups } = await start("user-1");
      const held = utils.parseKey(clientKey.publicKey) as ParsedKey;
      const unrelated = utils.parseKey(
        generateTestKeyPair("unrelated").privateKey,
      ) as ParsedKey;

      // Offers the held public key but signs with a different private key.
      class MismatchedAgent extends BaseAgent<ParsedKey> {
        getIdentities(cb: IdentityCallback<ParsedKey>): void {
          cb(undefined, [held]);
        }
        sign(_key: ParsedKey, data: Buffer, ...rest: unknown[]): void {
          (rest[rest.length - 1] as SignCallback)(
            undefined,
            unrelated.sign(data),
          );
        }
      }

      const accepted = await new Promise<boolean>((resolve) => {
        const client = new Client();
        client.once("ready", () => {
          resolve(true);
          client.end();
        });
        client.on("error", () => {});
        client.once("close", () => resolve(false));
        client.connect({
          host: "127.0.0.1",
          port,
          readyTimeout: 5000,
          username: "git",
          agent: new MismatchedAgent(),
        });
      });

      expect(accepted).toBe(false);
      expect(lookups).toHaveBeenCalledTimes(1);
    });
  });

  it("rejects a shell request", async () => {
    // A shell here would be a foothold on the proxy itself, not on Gitea.
    await start("user-1");
    const result = await connect(port, clientKey.privateKey);
    if (!("client" in result)) throw new Error("expected to connect");

    const rejected = await new Promise<boolean>((resolve) => {
      result.client.shell((err) => resolve(Boolean(err)));
    });
    expect(rejected).toBe(true);
    result.client.end();
  });

  it("rejects an exec that is not a git service", async () => {
    await start("user-1");
    const result = await connect(port, clientKey.privateKey);
    if (!("client" in result)) throw new Error("expected to connect");

    const rejected = await new Promise<boolean>((resolve) => {
      result.client.exec("bash -c 'id'", (err) => resolve(Boolean(err)));
    });
    expect(rejected).toBe(true);
    result.client.end();
  });

  // The exit-status ordering that this file used to assert by reading its own
  // source is now covered behaviourally in ssh-relay.test.ts, where a real
  // client observes exit arriving before close.

  // Accepting an exec and everything after it is covered in ssh-relay.test.ts,
  // against a real HTTP upstream. Repeating it here with an unreachable one
  // would assert nothing this file is about.

  describe("authentication limits", () => {
    /** Makes the next connections appear to come from `ip`. */
    function appearFrom(ip: string): () => void {
      const ssh = (server as unknown as { server: Server }).server;
      const rewrite = (_client: Connection, info: ClientInfo) => {
        info.ip = ip;
      };
      ssh.prependListener("connection", rewrite);
      return () => ssh.removeListener("connection", rewrite);
    }

    const unheldKeys = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => generateTestKeyPair(`unheld-${i}`).privateKey,
      );

    it("closes a connection after ten refused keys, before it offers more", async () => {
      const { lookups } = await start("user-1");

      const accepted = await offerKeys(port, [
        ...unheldKeys(15),
        clientKey.privateKey,
      ]);

      expect(accepted).toBe(false);
      expect(lookups).toHaveBeenCalledTimes(10);
    });

    it("stops looking keys up for an address past 60 refusals a minute", async () => {
      // One key per connection, so the per-connection cap never applies.
      const { lookups } = await start("user-1");
      const [unheld] = unheldKeys(1);

      for (let i = 0; i < 80; i++) await offerKeys(port, [unheld]);
      expect(lookups).toHaveBeenCalledTimes(60);

      // Until the window passes, the address is refused before any lookup,
      // even for a key Gitea holds.
      expect(await offerKeys(port, [clientKey.privateKey])).toBe(false);
      expect(lookups).toHaveBeenCalledTimes(60);
    }, 30_000);

    it("serves an address again once the window has passed", async () => {
      await start("user-1");
      const [unheld] = unheldKeys(1);
      for (let i = 0; i < 60; i++) await offerKeys(port, [unheld]);
      expect(await offerKeys(port, [clientKey.privateKey])).toBe(false);

      const later = Date.now() + 61_000;
      jest.spyOn(Date, "now").mockReturnValue(later);
      try {
        expect(await offerKeys(port, [clientKey.privateKey])).toBe(true);
      } finally {
        jest.restoreAllMocks();
      }
    }, 30_000);

    it("accepts a held key from a fresh address while another is over its limit", async () => {
      const { lookups } = await start("user-1");
      const [unheld] = unheldKeys(1);

      const restore = appearFrom("198.51.100.7");
      for (let i = 0; i < 61; i++) await offerKeys(port, [unheld]);
      restore();
      expect(lookups).toHaveBeenCalledTimes(60);

      expect(await offerKeys(port, [clientKey.privateKey])).toBe(true);
    }, 30_000);

    it("lets a user with six keys in their agent run ten git operations a minute", async () => {
      // The worst case: the held key is the last of the six the agent offers.
      await start("user-1");
      const others = unheldKeys(5);

      for (let op = 0; op < 10; op++) {
        expect(await offerKeys(port, [...others, clientKey.privateKey])).toBe(
          true,
        );
      }
    }, 30_000);
  });
});
