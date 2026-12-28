/** One named check: it is reported by its function name and fails by throwing. */
export type Check = () => Promise<unknown>;

/**
 * Whether `error`, or anything it was caused by, is a WASM trap or a stack
 * overflow on this thread. Either can leave its engine instance unusable. A
 * worker's trap reaches this thread as a plain `Error` and costs only the worker.
 */
function isTrap(error: unknown): boolean {
  for (
    let cause: unknown = error, depth = 0;
    cause instanceof Error && depth < 10;
    cause = cause.cause, depth += 1
  ) {
    if (
      cause.name === "RuntimeError" ||
      (cause instanceof RangeError && /call stack/i.test(cause.message))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Run every check in order, collect the failures and print them at the end.
 * Resolves to whether all of them passed.
 *
 * A trapped engine instance fails every later check that uses it, so the run
 * stops there. A check can catch the trap and fail on its result instead, so
 * `engineHealthy` is also asked after each failure.
 */
export async function runChecks(
  checks: readonly Check[],
  engineHealthy: () => Promise<boolean>,
): Promise<boolean> {
  const failures: { name: string; error: unknown }[] = [];
  let ran = 0;
  let trapped = false;
  for (const check of checks) {
    ran += 1;
    try {
      await check();
    } catch (error) {
      failures.push({ name: check.name, error });
      console.error(`✗ ${check.name}`);
      trapped = isTrap(error) || !(await engineHealthy());
      if (trapped) {
        break;
      }
    }
  }

  if (failures.length === 0) {
    return true;
  }
  console.error(`\n${failures.length} of ${ran} checks failed:`);
  for (const { name, error } of failures) {
    console.error(`\n✗ ${name}:`, error);
  }
  if (trapped) {
    console.error(
      `\nStopped after ${failures[failures.length - 1].name}: it trapped the engine or overflowed the stack. ${checks.length - ran} checks did not run.`,
    );
  }
  return false;
}
