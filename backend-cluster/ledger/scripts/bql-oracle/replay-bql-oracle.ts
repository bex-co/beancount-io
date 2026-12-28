/**
 * `yarn compare:bql-oracle`: replays the stock beanquery oracle
 * (`bql-oracle.json`) through the same service the API uses —
 * `LedgerShellService.queryShell`, so the complexity refusal, the
 * normalization pipeline, and the result mapping all run — and lists every
 * query the engine answers otherwise than stock.
 *
 * A report, not a gate: the service serves the engine's answers and does not
 * rewrite them to match stock, so a difference fails nothing and neither
 * `yarn verify:rustledger` nor CI runs this.
 *
 * The fixtures are served from memory as a one-file repository: nothing here
 * touches the network, and the oracle itself was generated offline.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { singleFileRepoFactory } from "../single-file-repo";
import { assertOracleCurrent } from "./bql-oracle-source-hash";
import { compareQuery, type QueryResult } from "./bql-oracle-compare";

const DIR = __dirname;

type OracleFile = {
  sourceHash?: string;
  results: Record<
    string,
    QueryResult & { ledger: string; query: string; source: string }
  >;
};

/**
 * One service per fixture. The service keeps no per-ledger state and the fake
 * repository reports no commits, so the loader never caches: every query still
 * loads and parses the ledger afresh.
 */
const services = new Map<string, LedgerShellService>();

function serviceFor(ledger: string): LedgerShellService {
  let service = services.get(ledger);
  if (!service) {
    const source = readFileSync(join(DIR, "fixtures", ledger), "utf8");
    service = new LedgerShellService(
      singleFileRepoFactory(source) as never,
      {} as never,
    );
    services.set(ledger, service);
  }
  return service;
}

async function runOnEngine(
  ledger: string,
  query: string,
): Promise<QueryResult> {
  try {
    const result = await serviceFor(ledger).queryShell({
      ledgerId: "oracle/ledger",
      userId: undefined,
      query,
    });
    const table = result.table;
    if (!table) return { error: "engine answered without a table" };
    return {
      columns: table.types.map((type) => ({
        name: type.name,
        dtype: type.dtype,
      })),
      rows: table.rows,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

async function compareBqlOracle(): Promise<void> {
  const oracle = JSON.parse(
    readFileSync(join(DIR, "bql-oracle.json"), "utf8"),
  ) as OracleFile;
  assertOracleCurrent(
    oracle.sourceHash,
    join(DIR, "queries.json"),
    join(DIR, "fixtures"),
  );
  // Queries that only define a report's figure in stock BQL (`report-*`) are
  // replayed by `replay-report-oracle.ts`, against the report, not the engine.
  const skipped = new Set(
    (
      JSON.parse(readFileSync(join(DIR, "queries.json"), "utf8")) as {
        id: string;
        replay?: boolean;
      }[]
    )
      .filter((query) => query.replay === false)
      .map((query) => query.id),
  );
  const ids = Object.keys(oracle.results).filter((id) => !skipped.has(id));

  let differing = 0;
  for (const id of ids) {
    const entry = oracle.results[id];
    const differences = compareQuery(
      entry,
      await runOnEngine(entry.ledger, entry.query),
    );
    if (differences.length === 0) continue;
    differing += 1;
    console.log(`${id} (${entry.source}): ${entry.query}`);
    for (const { kind, detail } of differences) {
      console.log(`  ${kind}: ${detail}`);
    }
  }
  console.log(
    `${ids.length - differing} of ${ids.length} oracle queries answer as stock beanquery; ${differing} differ`,
  );
}

compareBqlOracle().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
