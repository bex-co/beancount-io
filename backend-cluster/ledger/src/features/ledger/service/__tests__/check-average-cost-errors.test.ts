import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";
import type { RustledgerModule } from "@/foundation/rustledger/loader";

/**
 * w31-routine/020: rustledger 0.24's check_average_cost warned, in no file,
 * and the server drops warnings, so a ledger bean-check refuses read as clean
 * through the errors read, dry runs and commits alike. 0.25 refuses as stock
 * does: an error in stock's words on the transaction's line. The engine is
 * stubbed with 0.25's answer (WASM-free) behind the loader's 0.24 shim, as the
 * service loads it; the same fixtures run through the real engine in
 * `verify:rustledger`. The expected errors are bean-check 3.2.3's.
 */
const PLUGIN = 'plugin "beancount.plugins.check_average_cost"';
const OPENS = [
  "2026-01-01 open Assets:Bank:Checking USD",
  '2026-01-01 open Assets:QA:Avg "NONE"',
];
const SALES = [
  '2026-08-30 * "qa" "lot a"',
  "  Assets:QA:Avg      5 QAST {1.00 USD}",
  "  Assets:Bank:Checking     -5.00 USD",
  "",
  '2026-08-30 * "qa" "lot b"',
  "  Assets:QA:Avg      5 QAST {3.00 USD}",
  "  Assets:Bank:Checking    -15.00 USD",
  "",
  '2026-08-31 * "qa" "sell below average"',
  "  Assets:QA:Avg     -5 QAST {1.00 USD}",
  "  Assets:Bank:Checking      5.00 USD",
];
const TOO_FAR =
  "Cost basis on reducing posting is too far from the average cost (1.00 vs. 2.00)";
const NOT_A_FLOAT =
  "Invalid configuration for check_average_cost: must be a float";

const pluginError = (
  message: string,
  file: string | null = null,
  line: number | null = null,
): BeancountError => ({
  message,
  code: "PLUGIN",
  phase: "plugin",
  hint: null,
  file,
  line,
  column: line === null ? null : 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const lot = (number: string, cost: string, date: string) => ({
  account: "Assets:QA:Avg",
  units: { number, currency: "QAST" },
  cost: {
    number: { kind: "per_unit" as const, value: cost },
    currency: "USD",
    date,
  },
});
const cash = (number: string) => ({
  account: "Assets:Bank:Checking",
  units: { number, currency: "USD" },
});
const transaction = (
  date: string,
  narration: string,
  postings: Extract<DirectiveJson, { type: "transaction" }>["postings"],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  payee: "qa",
  narration,
  tags: [],
  links: [],
  postings,
});
/** What 0.25 books for every source here, new objects each read. */
const booked = (): DirectiveJson[] => [
  {
    type: "open",
    date: "2026-01-01",
    account: "Assets:Bank:Checking",
    currencies: ["USD"],
  },
  {
    type: "open",
    date: "2026-01-01",
    account: "Assets:QA:Avg",
    currencies: [],
    booking: "NONE",
  },
  transaction("2026-08-30", "lot a", [
    lot("5", "1.00", "2026-08-30"),
    cash("-5.00"),
  ]),
  transaction("2026-08-30", "lot b", [
    lot("5", "3.00", "2026-08-30"),
    cash("-15.00"),
  ]),
  transaction("2026-08-31", "sell below average", [
    lot("-5", "1.00", "2026-08-31"),
    cash("5.00"),
  ]),
];

/** 0.25's errors for the ledger the test loads. */
let mockEngineErrors: BeancountError[] = [];

jest.mock("@/foundation/rustledger/loader", () => {
  const { compatModule } = jest.requireActual<
    typeof import("@/foundation/rustledger/engine-compat")
  >("@/foundation/rustledger/engine-compat");
  const ledger = () => ({
    isValid: () => !mockEngineErrors.some((e) => e.severity === "error"),
    getErrors: () => mockEngineErrors.map((error) => ({ ...error })),
    getOptions: () =>
      ({ title: null, operating_currencies: [] }) as LedgerOptions,
    getDirectives: booked,
    expandPads: () => ({
      directives: booked(),
      padding_transactions: [],
      errors: [],
    }),
    directiveCount: () => booked().length,
    query: () => ({ columns: [], rows: [], errors: [] }),
    free: () => undefined,
  });
  return {
    loadRustledger: async () =>
      compatModule({
        Ledger: { fromFiles: ledger },
      } as unknown as RustledgerModule),
  };
});

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { clearLedgerSnapshotCache } from "@/foundation/rustledger";
import { LedgerDataService } from "../ledger-data-service";

const params = { ledgerId: "synthetic/qa", userId: "synthetic-user" };

async function errorsOf(
  files: Record<string, string>,
  engineErrors: BeancountError[],
) {
  mockEngineErrors = engineErrors;
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files,
    entryPoint: "main.beancount",
    sourceFiles: Object.keys(files),
    repoPaths: Object.keys(files),
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  return new LedgerDataService(
    { getPublicApiClient: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
  ).getErrors(params);
}

beforeEach(() => {
  clearLedgerSnapshotCache();
});

describe("check_average_cost's refusals, as the errors read serves them", () => {
  it("serves a sale too far from the average as an error on its line", async () => {
    expect(
      await errorsOf(
        { "main.beancount": [PLUGIN, "", ...OPENS, "", ...SALES].join("\n") },
        [pluginError(TOO_FAR, "main.beancount", 14)],
      ),
    ).toEqual([
      {
        message: TOO_FAR,
        source: { filename: "main.beancount", lineno: 14 },
        code: "PLUGIN",
        hint: null,
        severity: "error",
      },
    ]);
  });

  it("serves a sale in an included file on that file's line", async () => {
    expect(
      await errorsOf(
        {
          "main.beancount": [
            PLUGIN,
            'include "trades.beancount"',
            ...OPENS,
          ].join("\n"),
          "trades.beancount": SALES.join("\n"),
        },
        [pluginError(TOO_FAR, "trades.beancount", 9)],
      ),
    ).toEqual([
      expect.objectContaining({
        message: TOO_FAR,
        source: { filename: "trades.beancount", lineno: 9 },
        severity: "error",
      }),
    ]);
  });

  // Stock's plugin raises, and bean-check reports `Error applying plugin
  // "beancount.plugins.check_average_cost": …` ending in these words.
  it("serves a config that is no float as an error in no file", async () => {
    expect(
      await errorsOf(
        {
          "main.beancount": [`${PLUGIN} "1"`, "", ...OPENS, "", ...SALES].join(
            "\n",
          ),
        },
        [pluginError(NOT_A_FLOAT)],
      ),
    ).toEqual([
      {
        message: NOT_A_FLOAT,
        source: null,
        code: "PLUGIN",
        hint: null,
        severity: "error",
      },
    ]);
  });
});
