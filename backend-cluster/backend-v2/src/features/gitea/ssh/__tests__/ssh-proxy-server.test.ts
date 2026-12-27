import { EventEmitter } from "node:events";
import { BaseAgent, Client, utils } from "ssh2";
import type {
  Connection,
  IdentityCallback,
  ParsedKey,
  Server,
  ServerChannel,
  SignCallback,
} from "ssh2";
import { SshProxyServer } from "../ssh-proxy-server";
import { appearFrom } from "./proxy-harness";
import { generateTestKeyPair } from "./test-keys";
import { sshFingerprint } from "../ssh-authenticator";
import { SshAuthenticator } from "../ssh-authenticator";
import type { SshIdentity } from "../ssh-authenticator";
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

/**
 * An agent that declines to sign with its first `declines` keys, as one does
 * when a hardware key is left untouched or an approval prompt is dismissed:
 * the server has accepted the key, and the client never signs with it. With
 * `stall`, it never answers for the next key either, as one still waiting for
 * a touch does, so the connection stays open holding every key it offered.
 */
class DecliningAgent extends BaseAgent<ParsedKey> {
  /** Resolves once the agent is asked to sign with the key it stalls on. */
  readonly stalled: Promise<void>;
  private onStall!: () => void;

  constructor(
    private readonly keys: ParsedKey[],
    private readonly declines: number,
    private readonly stall = false,
  ) {
    super();
    this.stalled = new Promise((resolve) => (this.onStall = resolve));
  }
  getIdentities(cb: IdentityCallback<ParsedKey>): void {
    cb(undefined, this.keys);
  }
  sign(key: ParsedKey, data: Buffer, ...rest: unknown[]): void {
    const cb = rest[rest.length - 1] as SignCallback;
    const index = this.keys.findIndex((k) =>
      k.getPublicSSH().equals(key.getPublicSSH()),
    );
    if (index < this.declines) cb(new Error("declined to sign"));
    else if (this.stall) this.onStall();
    else cb(undefined, this.keys[index].sign(data));
  }
}

/** A client connecting with an agent that holds `privateKeys`. */
function agentClient(
  port: number,
  privateKeys: string[],
  declines: number,
  stall = false,
): { client: Client; agent: DecliningAgent } {
  const agent = new DecliningAgent(
    privateKeys.map((key) => utils.parseKey(key) as ParsedKey),
    declines,
    stall,
  );
  const client = new Client();
  // A refusal surfaces as an error and then a close; only the close matters.
  client.on("error", () => {});
  client.connect({
    host: "127.0.0.1",
    port,
    readyTimeout: 5000,
    username: "git",
    agent,
  });
  return { client, agent };
}

/**
 * Connects with a `DecliningAgent` holding `privateKeys`. Resolves true if the
 * connection signed in, false once it closes without. `onReady` ends the client.
 */
function offerFromAgent(
  port: number,
  privateKeys: string[],
  declines: number,
  onReady: (client: Client) => void = (client) => client.end(),
): Promise<boolean> {
  const { client } = agentClient(port, privateKeys, declines);
  return new Promise((resolve) => {
    client.once("ready", () => {
      resolve(true);
      onReady(client);
    });
    client.once("close", () => resolve(false));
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

  /**
   * `alsoHeld`: further public keys Gitea attributes to the same user.
   * `heldBy`: public keys Gitea attributes to other users, by key.
   */
  async function start(
    indexUser: string | null,
    alsoHeld: string[] = [],
    heldBy: Record<string, string> = {},
  ) {
    clientKey = generateTestKeyPair("client");
    const fingerprintOf = (publicKey: string) =>
      sshFingerprint(Buffer.from(publicKey.split(" ")[1], "base64"));
    const indexed: Record<string, string> = indexUser
      ? Object.fromEntries(
          [clientKey.publicKey, ...alsoHeld].map((k) => [
            fingerprintOf(k),
            indexUser,
          ]),
        )
      : {};
    for (const [key, user] of Object.entries(heldBy))
      indexed[fingerprintOf(key)] = user;
    const made = makeServer(indexed);
    server = made.server;
    // eslint-disable-next-line no-restricted-syntax -- SshProxyServer.listen() binds 0.0.0.0 itself; unlike a hostless listen, that IPv4 wildcard is not handed a port held on 127.0.0.1.
    port = await server.listen();
    return made;
  }

  it("accepts a key Gitea holds", async () => {
    await start("user-1");
    const result = await connect(port, clientKey.privateKey);
    expect("client" in result).toBe(true);
    if ("client" in result) result.client.end();
  });

  it.each(["rsa", "ecdsa"] as const)(
    "accepts a held %s key from a real client",
    async (type) => {
      const pair = generateTestKeyPair("client", type);
      await start("user-1", [pair.publicKey]);
      const result = await connect(port, pair.privateKey);
      expect("client" in result).toBe(true);
      if ("client" in result) result.client.end();
    },
  );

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

  describe("the account a connection acts as", () => {
    const GIT_COMMAND = "git-upload-pack '/alice/ledger.git'";
    type Serve = (
      stream: ServerChannel,
      request: unknown,
      identity: SshIdentity,
    ) => Promise<void>;

    /** Records which account each command is served as, and ends it. */
    function recordServed(): string[] {
      const served: string[] = [];
      jest
        .spyOn(server as unknown as { serve: Serve }, "serve")
        .mockImplementation(async (stream, _request, identity) => {
          served.push(identity.userId);
          stream.exit(0);
          stream.end();
        });
      return served;
    }

    it("is the one whose key signed, not one whose key was only offered", async () => {
      const other = generateTestKeyPair("other");
      const { lookups } = await start("user-a", [], {
        [other.publicKey]: "user-b",
      });
      const served = recordServed();

      await new Promise<void>((resolve) => {
        void offerFromAgent(
          port,
          [other.privateKey, clientKey.privateKey],
          1,
          (client) => {
            client.once("close", () => resolve());
            client.exec(GIT_COMMAND, (err, stream) => {
              if (err) {
                client.end();
                return;
              }
              stream.resume();
              stream.once("close", () => client.end());
            });
          },
        ).then((signedIn) => {
          if (!signedIn) resolve();
        });
      });

      expect(lookups).toHaveBeenCalledTimes(2);
      expect(served).toEqual(["user-a"]);
    });

    it("is settled by the time the session opens, and not before", async () => {
      const other = generateTestKeyPair("other");
      await start("user-a", [], { [other.publicKey]: "user-b" });
      const served = recordServed();
      const connection = new EventEmitter();
      (
        server as unknown as {
          onClient(client: unknown, remote: string): void;
        }
      ).onClient(connection, "192.0.2.1");

      /**
       * Opens a session and runs one git command, all synchronously. Returns
       * the refusal, called whether the session or the command was refused.
       */
      const runCommand = () => {
        const session = new EventEmitter();
        const refuse = jest.fn();
        connection.emit("session", () => session, refuse);
        const stream = { exit: jest.fn(), end: jest.fn() };
        session.emit("exec", () => stream, refuse, { command: GIT_COMMAND });
        return refuse;
      };
      /** One publickey request, resolved once the server accepts it. */
      const request = (pair: { privateKey: string }, signed: boolean) =>
        new Promise<void>((resolve, reject) => {
          const key = utils.parseKey(pair.privateKey) as ParsedKey;
          const blob = Buffer.from("session data");
          connection.emit("authentication", {
            method: "publickey",
            key: { algo: key.type, data: key.getPublicSSH() },
            ...(signed && { blob, signature: key.sign(blob) }),
            accept: () => {
              // ssh2 announces the session from inside a signed accept.
              if (signed) {
                connection.emit("ready");
                runCommand();
              }
              resolve();
            },
            reject: () => reject(new Error("the key was refused")),
          });
        });

      await request(other, false);
      // Lets everything the unsigned request started finish. Announcing the
      // session here is what ssh2 never does; nothing may be served even so.
      await new Promise((resolve) => setImmediate(resolve));
      connection.emit("ready");
      expect(runCommand()).toHaveBeenCalledTimes(1);
      expect(served).toEqual([]);
      connection.removeAllListeners("session");

      await request(clientKey, true);
      expect(served).toEqual(["user-a"]);
    });

    describe("on a signed request", () => {
      const SIGNED = Buffer.from("session data");
      const rsa = generateTestKeyPair("held-rsa", "rsa");
      const ecdsa = generateTestKeyPair("held-ecdsa", "ecdsa");
      const parsed = (pair: { privateKey: string }) =>
        utils.parseKey(pair.privateKey) as ParsedKey;

      /**
       * Hands a new connection one signed publickey request, shaped as ssh2
       * passes it on once parsed, then runs a git command on that connection
       * whatever the answer was. Resolves with whether the request was
       * accepted.
       */
      async function signIn(request: {
        algo: string;
        data: Buffer;
        signature: Buffer;
        hashAlgo?: string;
      }): Promise<boolean> {
        const connection = new EventEmitter();
        (
          server as unknown as {
            onClient(client: unknown, remote: string): void;
          }
        ).onClient(connection, "192.0.2.1");
        const accepted = await new Promise<boolean>((resolve) =>
          connection.emit("authentication", {
            method: "publickey",
            key: { algo: request.algo, data: request.data },
            blob: SIGNED,
            signature: request.signature,
            hashAlgo: request.hashAlgo,
            accept: () => resolve(true),
            reject: () => resolve(false),
          }),
        );
        // ssh2 announces no session after a refusal; nothing may be served
        // even if it did.
        connection.emit("ready");
        const session = new EventEmitter();
        connection.emit("session", () => session, jest.fn());
        session.emit(
          "exec",
          () => ({ exit: jest.fn(), end: jest.fn() }),
          jest.fn(),
          { command: GIT_COMMAND },
        );
        connection.emit("close");
        return accepted;
      }

      it("is none when a held key is named but another key signed", async () => {
        await start("user-a");
        const served = recordServed();
        const held = parsed(clientKey);
        const other = parsed(generateTestKeyPair("other"));

        for (const algo of [
          held.type,
          `${held.type} ${other.getPublicSSH().toString("base64")}`,
        ]) {
          expect(
            await signIn({
              algo,
              data: held.getPublicSSH(),
              signature: other.sign(SIGNED),
            }),
          ).toBe(false);
        }
        expect(served).toEqual([]);
      });

      it("is none when verifying fails with an error instead of an answer", async () => {
        await start("user-a");
        const served = recordServed();
        const held = parsed(clientKey);
        // Every key ssh2 parses shares one `verify`.
        const verify = jest
          .spyOn(Object.getPrototypeOf(held) as ParsedKey, "verify")
          .mockReturnValue(new Error("verification threw") as never);
        try {
          expect(
            await signIn({
              algo: held.type,
              data: held.getPublicSSH(),
              signature: held.sign(SIGNED),
            }),
          ).toBe(false);
          expect(verify).toHaveBeenCalled();
        } finally {
          verify.mockRestore();
        }
        expect(served).toEqual([]);
      });

      it("is none when the named algorithm is not the held key's", async () => {
        await start("user-a");
        const served = recordServed();
        const held = parsed(clientKey);

        expect(
          await signIn({
            algo: "ssh-rsa",
            data: held.getPublicSSH(),
            signature: Buffer.alloc(64, 1),
            hashAlgo: "sha256",
          }),
        ).toBe(false);
        expect(served).toEqual([]);
      });

      // How ssh2 hands over each: rsa-sha2-256/512 arrive as ssh-rsa with
      // `hashAlgo` set; plain ssh-rsa signs with SHA-1.
      it.each([
        ["rsa-sha2-512", rsa, "sha512"],
        ["rsa-sha2-256", rsa, "sha256"],
        ["ssh-rsa", rsa, undefined],
        ["ecdsa-sha2-nistp256", ecdsa, undefined],
        ["ssh-ed25519", null, undefined],
      ] as const)(
        "is the key's owner for a valid %s signature",
        async (_name, pair, hashAlgo) => {
          await start("user-a", [rsa.publicKey, ecdsa.publicKey]);
          const served = recordServed();
          const key = parsed(pair ?? clientKey);

          expect(
            await signIn({
              algo: key.type,
              data: key.getPublicSSH(),
              signature: key.sign(SIGNED, hashAlgo),
              hashAlgo,
            }),
          ).toBe(true);
          expect(served).toEqual(["user-a"]);
        },
      );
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
    const unheldKeys = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => generateTestKeyPair(`unheld-${i}`).privateKey,
      );

    /**
     * Resolves once the server has finished with the next connection it
     * accepts, which is when that connection's unsigned keys are charged.
     */
    function nextConnectionClosed(): Promise<void> {
      const ssh = (server as unknown as { server: Server }).server;
      return new Promise((resolve) =>
        ssh.once("connection", (client: Connection) =>
          client.once("close", () => resolve()),
        ),
      );
    }

    /** Runs `connectOnce` and waits for the server to finish with it too. */
    async function untilServerCloses(
      connectOnce: () => Promise<boolean>,
    ): Promise<boolean> {
      const closed = nextConnectionClosed();
      const signedIn = await connectOnce();
      await closed;
      return signedIn;
    }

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

      const restore = appearFrom(server, "198.51.100.7");
      for (let i = 0; i < 61; i++) await offerKeys(port, [unheld]);
      restore();
      expect(lookups).toHaveBeenCalledTimes(60);

      expect(await offerKeys(port, [clientKey.privateKey])).toBe(true);
    }, 30_000);

    it("counts every address in one IPv6 /64 as one source", async () => {
      const { lookups } = await start("user-1");
      const [unheld] = unheldKeys(1);
      const offerFrom = async (ip: string, keys: string[]) => {
        const restore = appearFrom(server, ip);
        try {
          return await offerKeys(port, keys);
        } finally {
          restore();
        }
      };

      for (let i = 0; i < 61; i++)
        await offerFrom(`2001:db8:5:6::${(i + 1).toString(16)}`, [unheld]);
      expect(lookups).toHaveBeenCalledTimes(60);

      expect(
        await offerFrom("2001:db8:5:6:ffff::1", [clientKey.privateKey]),
      ).toBe(false);
      expect(await offerFrom("2001:db8:5:7::1", [clientKey.privateKey])).toBe(
        true,
      );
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

    describe("keys accepted but never signed with", () => {
      const acceptedButUnsigned = () =>
        untilServerCloses(() =>
          offerFromAgent(port, [clientKey.privateKey], 1),
        );

      it("stops looking keys up for an address past 60 connections that closed without signing", async () => {
        const { lookups } = await start("user-1");

        const restore = appearFrom(server, "198.51.100.7");
        for (let i = 0; i < 70; i++)
          expect(await acceptedButUnsigned()).toBe(false);
        expect(lookups).toHaveBeenCalledTimes(60);

        // Until the window passes, that address is refused before any lookup,
        // even for a client that would sign.
        expect(await offerKeys(port, [clientKey.privateKey])).toBe(false);
        restore();
        expect(lookups).toHaveBeenCalledTimes(60);

        // Another address is unaffected.
        expect(await offerKeys(port, [clientKey.privateKey])).toBe(true);
      }, 30_000);

      it("charges a connection that closes while its key is still being looked up", async () => {
        const { lookups } = await start("user-1");
        for (let i = 0; i < 59; i++) await acceptedButUnsigned();

        // The 60th connection closes before Gitea answers, so its key is
        // accepted only after the close.
        const answer = lookups.getMockImplementation() as (
          query: unknown,
        ) => Promise<unknown>;
        const client = new Client();
        const closed = nextConnectionClosed();
        lookups.mockImplementationOnce(async (query: unknown) => {
          client.end();
          await closed;
          return answer(query);
        });
        client.on("error", () => {});
        client.connect({
          host: "127.0.0.1",
          port,
          readyTimeout: 5000,
          username: "git",
          privateKey: clientKey.privateKey,
        });
        await closed;
        expect(lookups).toHaveBeenCalledTimes(60);

        expect(await offerKeys(port, [clientKey.privateKey])).toBe(false);
        expect(lookups).toHaveBeenCalledTimes(60);
      }, 30_000);

      it("never charges a client that signs in, however many git operations it runs", async () => {
        const { lookups } = await start("user-1");

        for (let op = 0; op < 70; op++) {
          expect(
            await untilServerCloses(() =>
              offerKeys(port, [clientKey.privateKey]),
            ),
          ).toBe(true);
        }
        expect(lookups).toHaveBeenCalledTimes(70);
      }, 30_000);

      it("never charges a client that signs in with a later key after declining an earlier one", async () => {
        // An agent holding two keys Gitea knows, the first of which it
        // declines to sign with: the connection still signs in.
        const second = generateTestKeyPair("second");
        await start("user-1", [second.publicKey]);

        for (let op = 0; op < 70; op++) {
          expect(
            await untilServerCloses(() =>
              offerFromAgent(
                port,
                [clientKey.privateKey, second.privateKey],
                1,
              ),
            ),
          ).toBe(true);
        }
      }, 30_000);

      describe("on one connection", () => {
        /** `n` key pairs besides the client's, all held by the same user. */
        async function startHolding(n: number) {
          const others = Array.from({ length: n }, (_, i) =>
            generateTestKeyPair(`held-${i}`),
          );
          const made = await start(
            "user-1",
            others.map((k) => k.publicKey),
          );
          return {
            ...made,
            // The client's key last, as the worst case for an agent.
            agentKeys: [
              ...others.map((k) => k.privateKey),
              clientKey.privateKey,
            ],
          };
        }

        it("closes the connection at its eleventh accepted key before looking it up, even one its agent would sign with", async () => {
          const { lookups, agentKeys } = await startHolding(10);

          // Declines the first ten keys and would sign with the eleventh.
          expect(await offerFromAgent(port, agentKeys, 10)).toBe(false);
          expect(lookups).toHaveBeenCalledTimes(10);
        }, 30_000);

        it("signs in an agent whose tenth accepted key is the one it signs with", async () => {
          const { lookups, agentKeys } = await startHolding(9);

          expect(await offerFromAgent(port, agentKeys, 9)).toBe(true);
          expect(lookups).toHaveBeenCalledTimes(10);
        }, 30_000);

        /**
         * Opens a connection whose agent declines the first `declines` of
         * `agentKeys` and never answers for the next, and resolves once the
         * server has accepted that one too. The connection stays open.
         */
        async function holdUnsigned(agentKeys: string[], declines: number) {
          serverClosed.push(nextConnectionClosed());
          const { client, agent } = agentClient(
            port,
            agentKeys,
            declines,
            true,
          );
          open.push(client);
          client.once("close", () => (closedEarly += 1));
          await agent.stalled;
        }
        let open: Client[] = [];
        let serverClosed: Promise<void>[] = [];
        let closedEarly = 0;
        // Until the server has seen them close: their keys are charged then,
        // and must not land in the next test's buckets.
        afterEach(async () => {
          for (const client of open) client.destroy();
          await Promise.all(serverClosed);
          open = [];
          serverClosed = [];
          closedEarly = 0;
        });

        it("counts keys held accepted without a signature on open connections against the address, before any closes", async () => {
          const { lookups, agentKeys } = await startHolding(9);

          // Ten accepted keys on each of six open connections: the limit.
          for (let i = 0; i < 6; i++) await holdUnsigned(agentKeys, 9);
          expect(lookups).toHaveBeenCalledTimes(60);

          expect(await offerKeys(port, [clientKey.privateKey])).toBe(false);
          expect(lookups).toHaveBeenCalledTimes(60);
          expect(closedEarly).toBe(0);
        }, 30_000);

        it("stops counting a connection's declined keys once it signs in, though it stays open", async () => {
          const { lookups, agentKeys } = await startHolding(9);

          // Seven open connections, each signed in after declining nine keys:
          // 63 such keys, past the limit if they still counted.
          for (let i = 0; i < 7; i++) {
            serverClosed.push(nextConnectionClosed());
            expect(
              await offerFromAgent(port, agentKeys, 9, (client) =>
                open.push(client),
              ),
            ).toBe(true);
          }
          expect(lookups).toHaveBeenCalledTimes(70);

          expect(await offerKeys(port, [clientKey.privateKey])).toBe(true);
          expect(lookups).toHaveBeenCalledTimes(71);
        }, 30_000);

        it("lets a user whose agent signs with the last of six held keys run ten git operations a minute", async () => {
          const { lookups, agentKeys } = await startHolding(5);

          for (let op = 0; op < 10; op++) {
            expect(
              await untilServerCloses(() => offerFromAgent(port, agentKeys, 5)),
            ).toBe(true);
          }
          expect(lookups).toHaveBeenCalledTimes(60);
        }, 30_000);
      });
    });
  });
});
