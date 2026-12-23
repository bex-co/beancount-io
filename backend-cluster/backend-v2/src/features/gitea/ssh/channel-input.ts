import type { ServerChannel } from "ssh2";

/**
 * What the client sends on one exec channel, read only when its consumer asks.
 *
 * Read this way, the stream holds the input, and ssh2 refills the channel's
 * window only as it is read: once the stream holds its high-water mark, the
 * client waits until the consumer catches up. A `data` listener takes every
 * chunk the moment it arrives instead, so ssh2 kept refilling the window and
 * whatever the client sent piled up in memory.
 */
export class ChannelInput {
  private ended = false;
  private closed = false;
  private wake: (() => void) | null = null;

  constructor(
    private readonly stream: ServerChannel,
    /** Called once if the client sends past the window it was given. */
    onOverrun: () => void,
  ) {
    dropOverruns(stream, onOverrun);
    stream.on("readable", this.wakeUp);
    // ssh2 ends the stream when the client sends EOF, closes the channel, or
    // drops the connection, so this is the one place the input finishes.
    stream.once("end", () => {
      this.ended = true;
      this.wakeUp();
    });
  }

  /** Everything the client has sent since the last call, or null once it has finished. */
  async next(): Promise<Buffer | null> {
    for (;;) {
      if (this.closed) return null;
      const chunk = this.stream.read() as Buffer | null;
      if (chunk !== null) return chunk;
      if (this.ended) return null;
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
  }

  /**
   * Stops reading: lets the stream discard what it holds and whatever follows,
   * so ssh2 can finish the channel. A pending `next()` returns null.
   */
  close(): void {
    this.closed = true;
    this.stream.off("readable", this.wakeUp);
    this.stream.resume();
    this.wakeUp();
  }

  private readonly wakeUp = (): void => this.wake?.();
}

/**
 * Drops what a client sends past its window, and reports the client once.
 *
 * Holding the input back relies on the client honouring the window, so one
 * that does not is not left to the stream to buffer. ssh2 takes each packet
 * off the window and then hands it to `push`, so a window below zero there is
 * the client breaking the protocol.
 */
function dropOverruns(stream: ServerChannel, onOverrun: () => void): void {
  const incoming = stream.incoming as { window: number };
  const push = stream.push.bind(stream);
  let reported = false;
  stream.push = (chunk: Buffer | null, encoding?: BufferEncoding) => {
    if (chunk !== null && incoming.window < 0) {
      if (!reported) {
        reported = true;
        onOverrun();
      }
      return false;
    }
    return push(chunk, encoding);
  };
}
