import { createHash } from "node:crypto";
import { Client, Server } from "ssh2";
import type { ClientChannel, ServerChannel } from "ssh2";
import { ChannelInput } from "../channel-input";
import { generateTestKeyPair } from "./test-keys";

/**
 * Backpressure is a property of the real ssh2 channel window, not of the
 * class on its own, so these run a real ssh2 client against a bare ssh2
 * server whose exec channel is read through `ChannelInput`.
 */

const TOTAL = 8 * 1024 * 1024;

interface Pair {
  client: Client;
  /** The client's end of the exec channel. */
  channel: ClientChannel;
  /** The server's end, with the input reading it. */
  server: { stream: ServerChannel; input: ChannelInput };
  /** Resolves with how much the stream held when an overrun was reported. */
  overrun: Promise<number>;
}

/** A channel's flow-control window, which ssh2 does not type. */
const windowOf = (channel: ClientChannel | ServerChannel, side: string) =>
  (channel as unknown as Record<string, { window: number }>)[side];

let ssh: Server;
let port: number;
let onExec: (stream: ServerChannel) => void;
const clients: Client[] = [];

beforeAll(async () => {
  ssh = new Server(
    { hostKeys: [generateTestKeyPair("host").privateKey] },
    (conn) => {
      conn.on("authentication", (ctx) => ctx.accept());
      conn.on("ready", () =>
        conn.on("session", (accept) =>
          accept().on("exec", (acceptExec) => onExec(acceptExec())),
        ),
      );
      conn.on("error", () => {});
    },
  );
  await new Promise<void>((resolve) => ssh.listen(0, "127.0.0.1", resolve));
  port = (ssh.address() as { port: number }).port;
});

afterEach(() => {
  for (const client of clients.splice(0)) client.destroy();
});

afterAll(async () => {
  await new Promise<void>((resolve) => ssh.close(() => resolve()));
});

async function open(): Promise<Pair> {
  let reportOverrun: (held: number) => void = () => {};
  const overrun = new Promise<number>((resolve) => (reportOverrun = resolve));
  const server = new Promise<Pair["server"]>((resolve) => {
    onExec = (stream) => {
      const input = new ChannelInput(stream, () =>
        reportOverrun(stream.readableLength),
      );
      resolve({ stream, input });
    };
  });
  const client = new Client();
  clients.push(client);
  client.on("error", () => {});
  await new Promise<void>((resolve) => {
    client.once("ready", () => resolve());
    client.connect({
      host: "127.0.0.1",
      port,
      username: "git",
      password: "x",
      readyTimeout: 5000,
    });
  });
  const channel = await new Promise<ClientChannel>((resolve, reject) =>
    client.exec("anything", (err, stream) =>
      err ? reject(err) : resolve(stream),
    ),
  );
  return { client, channel, server: await server, overrun };
}

/**
 * Writes about `TOTAL` patterned bytes as fast as the channel takes them, in
 * writes of `chunkSize`, resolving their digest once all are written.
 */
function writeContinuously(
  channel: ClientChannel,
  chunkSize = 64 * 1024,
): Promise<string> {
  const hash = createHash("sha256");
  let written = 0;
  return new Promise<string>((resolve) => {
    const pump = () => {
      while (written < TOTAL) {
        const chunk = Buffer.alloc(chunkSize, Math.floor(written / chunkSize));
        hash.update(chunk);
        written += chunk.length;
        if (!channel.write(chunk)) {
          channel.once("drain", pump);
          return;
        }
      }
      channel.end();
      resolve(hash.digest("hex"));
    };
    pump();
  });
}

/** Resolves once `ready()` holds, checking between turns of the event loop. */
async function until(ready: () => boolean): Promise<void> {
  const giveUp = Date.now() + 10_000;
  while (!ready() && Date.now() < giveUp) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (!ready()) throw new Error("condition never held");
}

describe("ChannelInput", () => {
  jest.setTimeout(30_000);

  it("holds the client back while nothing reads, and then loses nothing", async () => {
    const pair = await open();
    const { input, stream } = pair.server;
    const written = writeContinuously(pair.channel);

    // The client has used up its window and every byte it sent has arrived:
    // it is waiting on the proxy, not being buffered by it.
    await until(
      () =>
        windowOf(pair.channel, "outgoing").window === 0 &&
        windowOf(stream, "incoming").window === 0,
    );
    expect(stream.readableLength).toBeGreaterThanOrEqual(
      stream.readableHighWaterMark,
    );
    expect(stream.readableLength).toBeLessThan(
      2 * stream.readableHighWaterMark,
    );

    // A consumer that reads after all still gets every byte, in order, and
    // the stream never holds more than that along the way.
    const hash = createHash("sha256");
    let received = 0;
    let most = 0;
    for (;;) {
      most = Math.max(most, stream.readableLength);
      const chunk = await input.next();
      if (chunk === null) break;
      hash.update(chunk);
      received += chunk.length;
    }
    expect(received).toBe(TOTAL);
    expect(hash.digest("hex")).toBe(await written);
    expect(most).toBeLessThan(2 * stream.readableHighWaterMark);
  });

  it("reports a client that sends past its window, and drops what it sends", async () => {
    const pair = await open();
    const { stream } = pair.server;
    // A client that ignores the window it was given, in writes that do not
    // divide it, so a packet lands across its end.
    windowOf(pair.channel, "outgoing").window = Number.MAX_SAFE_INTEGER;
    let held: number | null = null;
    void pair.overrun.then((n) => (held = n));
    void writeContinuously(pair.channel, 50_000);

    // Either the overrun is caught, or the stream fills past anything an
    // honest client could make it hold.
    const honestMost = 2 * stream.readableHighWaterMark;
    await until(() => held !== null || stream.readableLength >= honestMost);
    pair.client.destroy();
    expect(stream.readableLength).toBeLessThan(honestMost);
    expect(held).toBe(stream.readableLength);
  });

  it("wakes a waiting read with null when closed", async () => {
    const pair = await open();
    const waiting = pair.server.input.next();
    pair.server.input.close();
    expect(await waiting).toBeNull();
  });

  it("returns what was sent, then null once the client finishes", async () => {
    const pair = await open();
    pair.channel.end("hello");
    expect((await pair.server.input.next())?.toString()).toBe("hello");
    expect(await pair.server.input.next()).toBeNull();
  });

  it("lets ssh2 finish the channel once closed, whatever the stream still held", async () => {
    // A stream nobody reads never ends while it holds bytes, and ssh2 emits a
    // server channel's close only after its end; closing the input must let
    // both happen.
    const pair = await open();
    const { input, stream } = pair.server;
    pair.channel.write(Buffer.alloc(128 * 1024));
    await until(() => stream.readableLength === 128 * 1024);

    const channelClosed = new Promise<void>((resolve) =>
      stream.once("close", () => resolve()),
    );
    input.close();
    expect(await input.next()).toBeNull();
    stream.exit(0);
    stream.end();
    await channelClosed;
  });
});
