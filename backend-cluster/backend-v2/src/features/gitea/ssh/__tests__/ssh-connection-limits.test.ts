import { connect, type Socket } from "node:net";
import { Client } from "ssh2";
import { TTL } from "@/shared/cache";
import type { SshConnectionLimits } from "../ssh-proxy-server";
import { connectClient, startProxy, type Harness } from "./proxy-harness";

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
 * What a connection may hold before it signs in. These hold real sockets
 * against the proxy as `listen()` builds it, because the point is what reaches
 * ssh2 at all: a socket refused here must never be sent a byte, and one
 * admitted is answered with ssh2's version line straight away. The waits are
 * shortened through `limits`, never faked: ssh2's handshake runs on the same
 * timers. The idle close of a signed-in connection is in `ssh-relay.test.ts`,
 * which has a Gitea to hold a session open against.
 */

/** A raw TCP connection to the proxy. */
interface Raw {
  socket: Socket;
  /**
   * `data` once the server sends its version line, or `closed` if it closed
   * the socket first: refused before ssh2 sent a byte.
   */
  answer: Promise<"data" | "closed">;
  closed: Promise<void>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("SSH proxy connections that have not signed in", () => {
  jest.setTimeout(30_000);

  let proxy: Harness | undefined;
  let sockets: Socket[] = [];
  let clients: Client[] = [];

  afterEach(async () => {
    jest.restoreAllMocks();
    for (const socket of sockets) socket.destroy();
    for (const client of clients) client.destroy();
    sockets = [];
    clients = [];
    await proxy?.close();
    proxy = undefined;
  });

  /** A proxy with these limits; no test here reaches Gitea. */
  async function start(limits: Partial<SshConnectionLimits> = {}) {
    proxy = await startProxy(1, { limits });
  }

  /** Opens a socket that sends `hello`, if anything, and then nothing. */
  function raw(hello?: string): Raw {
    const socket = connect({ host: "127.0.0.1", port: proxy!.port });
    sockets.push(socket);
    socket.on("error", () => {});
    if (hello) socket.write(hello);
    return {
      socket,
      answer: new Promise((resolve) => {
        socket.once("data", () => resolve("data"));
        socket.once("close", () => resolve("closed"));
      }),
      closed: new Promise((resolve) => socket.once("close", () => resolve())),
    };
  }

  /** `raw()` as seen from `ip`, once the proxy has answered or closed it. */
  async function rawFrom(ip: string): Promise<Raw> {
    const restore = proxy!.appearFrom(ip);
    try {
      const socket = raw();
      await socket.answer;
      return socket;
    } finally {
      restore();
    }
  }

  async function signIn(): Promise<Client> {
    const client = await connectClient(proxy!);
    clients.push(client);
    return client;
  }

  it("closes a 21st connection from one address at once, before ssh2 sends it a byte", async () => {
    await start();
    const held = Array.from({ length: 20 }, () => raw());
    expect(await Promise.all(held.map((s) => s.answer))).toEqual(
      held.map(() => "data"),
    );

    expect(await raw().answer).toBe("closed");
  });

  it("holds the cap on everyone across addresses", async () => {
    await start({ unauthenticated: 3 });
    const admitted = [
      await rawFrom("198.51.100.1"),
      await rawFrom("198.51.100.1"),
      await rawFrom("198.51.100.2"),
    ];
    expect(await Promise.all(admitted.map((s) => s.answer))).toEqual([
      "data",
      "data",
      "data",
    ]);

    expect(await (await rawFrom("198.51.100.3")).answer).toBe("closed");
  });

  it("stops counting a connection once it signs in", async () => {
    await start({ unauthenticatedPerAddress: 1 });
    await signIn();

    expect(await raw().answer).toBe("data");
    expect(await raw().answer).toBe("closed");
  });

  it("closes new connections from one address past 120 a minute, before ssh2 sends them a byte", async () => {
    // Uncapped at once, so only the rate can refuse one.
    await start({ unauthenticatedPerAddress: Infinity });
    const admitted = Array.from({ length: 120 }, () => raw());
    expect(await Promise.all(admitted.map((s) => s.answer))).toEqual(
      admitted.map(() => "data"),
    );
    for (const socket of admitted) socket.socket.destroy();

    expect(await raw().answer).toBe("closed");
    // Another address is unaffected, and this one is served again once the
    // window has passed.
    expect(await (await rawFrom("198.51.100.7")).answer).toBe("data");
    const later = Date.now() + TTL.MIN_1 + 1000;
    jest.spyOn(Date, "now").mockReturnValue(later);
    expect(await raw().answer).toBe("data");
  });

  it("closes one that sends nothing, one that sends only its version line, and one that stops signing in, once the login grace passes", async () => {
    await start({ loginGraceMs: 200 });
    const silent = raw();
    const versionOnly = raw("SSH-2.0-OpenSSH_9.6\r\n");
    // Completes the key exchange, then never offers a way to sign in.
    const stalled = new Client();
    clients.push(stalled);
    stalled.on("error", () => {});
    const stalledClosed = new Promise<void>((resolve) =>
      stalled.once("close", () => resolve()),
    );
    stalled.connect({
      host: "127.0.0.1",
      port: proxy!.port,
      username: "git",
      authHandler: () => {},
    });

    // Admitted, so it is the grace that closes them, not a cap.
    expect(await silent.answer).toBe("data");
    expect(await versionOnly.answer).toBe("data");
    await Promise.all([silent.closed, versionOnly.closed, stalledClosed]);
  });

  it("lets a connection that signed in outlive the login grace", async () => {
    await start({ loginGraceMs: 100 });
    const client = await signIn();
    let closed = false;
    client.once("close", () => (closed = true));

    await sleep(400);
    expect(closed).toBe(false);
  });
});
