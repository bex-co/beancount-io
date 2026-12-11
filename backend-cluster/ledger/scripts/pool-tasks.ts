/**
 * What a read asks of the shared worker pool, for the checks that a refusal
 * comes before a worker runs anything: counted, not timed, as a refusal's
 * time has no smaller run of its own to be measured against.
 */
import { getRustledgerWorkerPool } from "@/foundation/rustledger";

const KINDS = [
  "parse",
  "query",
  "filter",
  "countDirectives",
  "findEntrySlices",
] as const;

type Kind = (typeof KINDS)[number];
type Methods = Record<Kind, (...args: unknown[]) => unknown>;

/**
 * `run`, and how many tasks of each kind it handed the shared worker pool:
 * the pool's task methods are counted on the instance while it runs.
 */
export async function poolTasks<T>(
  run: () => Promise<T>,
): Promise<{ value: T; tasks: Record<Kind, number> }> {
  const pool = getRustledgerWorkerPool() as unknown as Methods;
  const tasks = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<
    Kind,
    number
  >;
  for (const kind of KINDS) {
    const task = pool[kind];
    pool[kind] = (...args) => {
      tasks[kind] += 1;
      return task.apply(pool, args);
    };
  }
  try {
    return { value: await run(), tasks };
  } finally {
    for (const kind of KINDS) delete (pool as Partial<Methods>)[kind];
  }
}
