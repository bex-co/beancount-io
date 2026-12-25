import type { Pool } from "pg";

/**
 * Close every connection of `pool`, and wait until each socket is gone.
 *
 * `pool.end()` alone resolves once the goodbyes are sent. A test that stopped
 * its PostgreSQL container right after it could still have the server end a
 * closing connection ("terminating connection due to administrator command"),
 * which failed the last test of the file.
 */
export async function closePool(pool: Pool | undefined): Promise<void> {
  if (!pool) return;
  let open = pool.totalCount;
  const closed = new Promise<void>((resolve) => {
    if (open === 0) resolve();
    pool.on("remove", () => {
      open -= 1;
      if (open === 0) resolve();
    });
  });
  await pool.end();
  await closed;
}
