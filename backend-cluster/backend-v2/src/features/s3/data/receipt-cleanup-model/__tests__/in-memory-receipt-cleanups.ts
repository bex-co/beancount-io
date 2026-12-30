import type { DbExecutor } from "@/drizzle/drizzle";
import type { IReceiptCleanupModel, ReceiptCleanup } from "../types";

type Statement = <T>(run: () => T) => Promise<T>;

/**
 * The receipt clean-up table in memory, behind a stand-in for the database
 * that keeps the one rule of Postgres a mock hides: inside a transaction, a
 * failed statement makes it refuse every later one, and nothing the
 * transaction wrote stays. The postgres model has tests of its own.
 */
export function inMemoryReceiptCleanups() {
  let rows: ReceiptCleanup[] = [];
  let ids = 0;
  const table = { missing: false };
  const statement: Statement = async (run) => run();
  const db = {
    statement,
    transaction: async <T>(work: (tx: unknown) => Promise<T>): Promise<T> => {
      const before = rows.map((row) => ({ ...row }));
      let aborted = false;
      const inTransaction: Statement = async (run) => {
        if (aborted) {
          throw new Error(
            "current transaction is aborted, commands ignored until end of transaction block",
          );
        }
        try {
          return run();
        } catch (error) {
          aborted = true;
          throw error;
        }
      };
      try {
        const result = await work({ statement: inTransaction });
        if (aborted) rows = before;
        return result;
      } catch (error) {
        rows = before;
        throw error;
      }
    },
  };
  /** Runs `query` over the table, as one statement of `executor`. */
  const on = <T>(executor: DbExecutor, query: () => T): Promise<T> =>
    (executor as unknown as { statement: Statement }).statement(() => {
      if (table.missing) {
        throw new Error('relation "receipt_cleanups" does not exist');
      }
      return query();
    });
  const asRead = (read: ReceiptCleanup) => (row: ReceiptCleanup) =>
    row.id === read.id && +row.recordedAt === +read.recordedAt;

  const model: IReceiptCleanupModel = {
    record: (executor, ledger) =>
      on(executor, () => {
        const recorded = rows.find(
          (row) =>
            row.ledgerRepoId === ledger.ledgerRepoId &&
            +row.ledgerCreatedAt === +ledger.ledgerCreatedAt,
        );
        if (recorded) {
          recorded.recordedAt = ledger.recordedAt;
          recorded.missingSince = null;
        } else {
          rows.push({ id: `rcln_${++ids}`, ...ledger, missingSince: null });
        }
      }),
    list: (executor) => on(executor, () => rows.map((row) => ({ ...row }))),
    markMissing: (executor, cleanup, missingSince) =>
      on(executor, () => {
        for (const row of rows.filter(asRead(cleanup)))
          row.missingSince = missingSince;
      }),
    clearMissing: (executor) =>
      on(executor, () => {
        for (const row of rows) row.missingSince = null;
      }),
    remove: (executor, cleanup) =>
      on(executor, () => {
        rows = rows.filter((row) => !asRead(cleanup)(row));
      }),
  };
  return {
    db: db as unknown as DbExecutor,
    model,
    table,
    rows: () => rows.map((row) => ({ ...row })),
  };
}
