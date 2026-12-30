import { drizzle } from "drizzle-orm/node-postgres";
import { ReceiptCleanupPostgresModel } from "../postgres-impl";

// The statements themselves; receipt-cleanup.integration.test.ts runs them.
const recordedAt = new Date("2026-12-02T10:00:00Z");
const missingSince = new Date("2026-12-03T04:25:00Z");
const cleanup = {
  id: "rcln_1",
  ledgerRepoId: 42,
  ledgerCreatedAt: new Date("2026-06-01T09:00:00Z"),
  recordedAt,
  missingSince: null,
};

function fixture() {
  const query = jest.fn(
    async (_query: { text: string }, _params: unknown[]) => ({
      rows: [],
    }),
  );
  return {
    db: drizzle({ query } as never),
    model: new ReceiptCleanupPostgresModel(),
    sent: () => ({
      text: query.mock.calls[0][0].text,
      params: query.mock.calls[0][1],
    }),
  };
}

it("starts a ledger recorded before over: the new deletion's time, not missing", async () => {
  const { db, model, sent } = fixture();
  const { ledgerRepoId, ledgerCreatedAt } = cleanup;
  await model.record(db, { ledgerRepoId, ledgerCreatedAt, recordedAt });

  const { text, params } = sent();
  expect(params[0]).toMatch(/^rcln_[1-9A-HJ-NP-Za-km-z]{20}$/);
  const [, conflict] = text.split(" on conflict ");
  expect(conflict).toMatch(
    /^\("ledger_repo_id","ledger_created_at"\) do update set "recorded_at" = \$\d+, "missing_since" = \$\d+$/,
  );
  expect(params.slice(-2)).toEqual([recordedAt.toISOString(), null]);
});

it.each([
  ["removes", "delete from"],
  ["marks missing", "update"],
])("%s only the row it read, not one recorded since", async (verb, start) => {
  const { db, model, sent } = fixture();
  if (verb === "removes") await model.remove(db, cleanup);
  else await model.markMissing(db, cleanup, missingSince);

  const { text, params } = sent();
  expect(text.startsWith(start)).toBe(true);
  expect(text).toMatch(/"id" = \$\d+ and .*"recorded_at" = \$\d+\)$/);
  expect(params.slice(-2)).toEqual(["rcln_1", recordedAt.toISOString()]);
});
