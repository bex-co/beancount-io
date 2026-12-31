import "reflect-metadata";
import * as authorizeLedgerModule from "@/features/ledger/utils/authorize-ledger";
import * as patternComplexity from "@/features/ledger/utils/pattern-complexity";
import { LedgerFinanceService } from "../../ledger-finance-service";
import { BadUserInputError } from "@/shared/errors";

/**
 * Run by `account-match-budget.test.ts` in a child process it can kill: reads
 * each report with a pattern that would match for far longer than its budget,
 * and prints how each answered as one line of JSON.
 *
 * The complexity check is replaced by one that accepts everything, so this
 * holds whatever that check comes to refuse.
 */
Object.assign(patternComplexity, { patternRefusal: () => undefined });
Object.assign(authorizeLedgerModule, { authorizeLedger: async () => {} });

const SLOW = "(.|.)*!";
const NAME = "Assets:Broker:Retirement:LongTermHoldings:Growth";

const ok = (data: unknown) => ({ data: { success: true, data } });
const cost = { number: "100", currency: "USD", date: "2025-01-02" };
const move = (date: string, number: string) => ({
  directive_type: "Transaction",
  date,
  entry_hash: date,
  flag: "*",
  postings: [
    {
      account: NAME,
      units: { number, currency: "HOOL" },
      cost,
      price: { number: "150", currency: "USD" },
    },
  ],
});
const transactions = [move("2025-03-01", "-1"), move("2025-01-02", "1")];
const columns = [
  "account",
  "currency",
  "cost_currency",
  "units",
  "book_value",
].map((name) => ({ name, dtype: "str" }));

const client = {
  reports: {
    getLedgerOptions: async () =>
      ok({ operating_currency: ["USD"], name_assets: "Assets" }),
    getLedgerPostingsPerAccount: async () => ok([{ account: NAME }]),
  },
  shell: {
    queryShellPost: async (_o: string, _n: string, body: { query: string }) =>
      ok({
        result: /FROM prices|currency\(price\)/.test(body.query)
          ? { types: [], rows: [] }
          : {
              types: columns,
              rows: [[NAME, "HOOL", "USD", { HOOL: "1" }, { USD: "100" }]],
            },
      }),
  },
  journal: {
    getJournal: async (
      _o: string,
      _n: string,
      query: { directive_types?: string[] },
    ) => {
      const items = query.directive_types?.includes("Transaction")
        ? transactions
        : [];
      return ok({ items, total: items.length, is_empty: items.length === 0 });
    },
  },
};

async function main() {
  const service = new LedgerFinanceService(
    { getPublicApiClient: async () => client } as never,
    {} as never,
  );
  const params = { ledgerId: "alice/main", identity: undefined, account: SLOW };
  const reads = {
    holdings: () => service.getHoldings(params),
    register: () => service.getRegister(params),
    capitalGains: () => service.getCapitalGains(params),
  };
  for (const [read, run] of Object.entries(reads)) {
    const started = process.threadCpuUsage();
    const error = await run().then(
      () => undefined,
      (reason: unknown) => reason,
    );
    // Processor time: on a busy host any read can take a second to answer.
    const { user, system } = process.threadCpuUsage(started);
    const refused = error instanceof BadUserInputError;
    process.stdout.write(
      `${JSON.stringify({
        read,
        refused,
        field: refused ? error.metadata?.field : String(error),
        withinHalfASecondOfCpu: (user + system) / 1000 < 500,
      })}\n`,
    );
  }
  process.exit(0);
}

void main();
