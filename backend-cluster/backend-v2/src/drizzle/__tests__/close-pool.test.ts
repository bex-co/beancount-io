import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { closePool } from "./close-pool";

/** A pool whose `end()` resolves before its connections close, as pg-pool's does. */
class EndsEarly extends EventEmitter {
  constructor(readonly totalCount: number) {
    super();
  }
  end = async () => undefined;
}

const settled = async (promise: Promise<void>): Promise<boolean> => {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  return done;
};

describe("closePool", () => {
  it("waits for every connection to close, not only for end()", async () => {
    const pool = new EndsEarly(2);
    const closing = closePool(pool as unknown as Pool);
    expect(await settled(closing)).toBe(false);
    pool.emit("remove");
    expect(await settled(closing)).toBe(false);
    pool.emit("remove");
    expect(await settled(closing)).toBe(true);
  });

  it("returns at once for a pool that never connected or was never made", async () => {
    await closePool(new EndsEarly(0) as unknown as Pool);
    await closePool(undefined);
  });
});
