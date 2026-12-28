/**
 * Waits for `promise` for at most `ms`. A rejection inside the window
 * propagates; a promise still pending when it closes answers "timeout" and is
 * left running for the caller to keep watching. Import-free so the unit runner
 * can load it.
 */
export async function settleWithin<T>(
  promise: Promise<T>,
  ms: number,
): Promise<{ status: "done"; value: T } | { status: "timeout" }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then((value) => ({ status: "done" as const, value })),
      new Promise<{ status: "timeout" }>((resolve) => {
        timer = setTimeout(() => resolve({ status: "timeout" }), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How long a screen waits for the reads after its own write. A ledger of 37,000
 * transactions is read back in about 4 seconds, so the wait nearly always ends
 * with the list up to date (w21/193). A read itself goes on for minutes over a
 * connection that went dead (`READ_LIMIT_MS`), and held the form as long
 * (w23-routine/556).
 */
const READ_BACK_WAIT_MS = 10_000;

/**
 * Waits for the reads that follow an answered write, but not past the limit:
 * the write is saved whatever becomes of them. They go on by themselves, and
 * the screens show them as they land. Answers whether they ended in time, a
 * failure included, and never rejects.
 *
 * iOS stops the timer of a suspended app, so after some time away the wait can
 * end the moment the app is back. That is no loss: nothing is given up.
 */
export async function waitForReadBack(
  reads: Promise<unknown>,
): Promise<boolean> {
  try {
    return (await settleWithin(reads, READ_BACK_WAIT_MS)).status === "done";
  } catch {
    return true;
  }
}
