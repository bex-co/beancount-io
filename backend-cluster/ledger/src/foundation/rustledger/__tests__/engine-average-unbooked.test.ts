import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/183: a sale from an AVERAGE position was reported "AVERAGE method is not
 * supported", as Beancount 3.2 reports it, yet every number counted it: the
 * engine books it at the average cost, and neither the snapshot nor BQL left
 * it out, because both matched only the engine's own `BOOK` errors. Beancount
 * books no such sale. The engine is stubbed with the booked stream it returns
 * for the source it is given (WASM-free); the live check is the same fixture
 * through the real engine in `verify:rustledger`.
 */
const queried: string[] = [];
let directivesRead = 0;

const SOURCE = [
  '2026-08-30 open Assets:Broker "AVERAGE"',
  '2026-08-30 open Assets:Fifo "FIFO"',
  "2026-08-30 open Assets:Cash USD",
  "",
  '2026-08-30 * "buy"',
  "  Assets:Broker  2 QAVTI {100 USD}",
  "  Assets:Fifo  2 QAFF {100 USD}",
  "  Assets:Cash  -400 USD",
  "",
  '2026-08-31 * "average sell"',
  "  Assets:Broker  -1 QAVTI {}",
  "  Assets:Cash  120 USD",
  "",
  '2026-08-31 * "fifo sell"',
  "  Assets:Fifo  -1 QAFF {}",
  "  Assets:Cash  120 USD",
].join("\n");

const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2026-08-30",
  account,
  currencies: [],
  ...(booking === undefined ? {} : { booking }),
});
const lot = (account: string, number: string, currency: string) => ({
  account,
  units: { number, currency },
  cost: {
    number: { kind: "per_unit" as const, value: "100" },
    currency: "USD",
    date: "2026-08-30",
  },
});
const cash = (number: string) => ({
  account: "Assets:Cash",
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
  narration,
  tags: [],
  links: [],
  postings,
});

/** Whether `text` sells more of the AVERAGE position than it holds. */
const tooLarge = (text: string) => text.includes("-3 QAVTI");

/** The engine's own refusal of a sale larger than the position (w31-routine/202). */
const NOT_ENOUGH: BeancountError = {
  message:
    'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "average sell")',
  code: "BOOK",
  phase: "validate",
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
};

/** What the engine books for `text`: every entry it still holds, sales included. */
function booked(text: string): DirectiveJson[] {
  const brokerBooking =
    text.includes('open Assets:Broker "AVERAGE"') ||
    text.includes('open Assets:Broker "AVER\\AGE"')
      ? "AVERAGE"
      : text.includes('open Assets:Broker "FIFO"')
        ? "FIFO"
        : undefined;
  return [
    open("Assets:Broker", brokerBooking),
    open("Assets:Fifo", "FIFO"),
    {
      type: "open",
      date: "2026-08-30",
      account: "Assets:Cash",
      currencies: ["USD"],
    },
    transaction("2026-08-30", "buy", [
      lot("Assets:Broker", "2", "QAVTI"),
      lot("Assets:Fifo", "2", "QAFF"),
      cash("-400"),
    ]),
    ...(text.includes("average sell")
      ? [
          transaction("2026-08-31", "average sell", [
            lot("Assets:Broker", tooLarge(text) ? "-3" : "-1", "QAVTI"),
            cash(tooLarge(text) ? "360" : "120"),
          ]),
        ]
      : []),
    ...(text.includes("fifo sell")
      ? [
          transaction("2026-08-31", "fifo sell", [
            lot("Assets:Fifo", "-1", "QAFF"),
            cash("120"),
          ]),
        ]
      : []),
  ];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint];
        const directives = () => {
          directivesRead += 1;
          return booked(text);
        };
        return {
          isValid: () => !tooLarge(text),
          getErrors: () => (tooLarge(text) ? [NOT_ENOUGH] : []),
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: directives,
          expandPads: () => ({
            directives: directives(),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => booked(text).length,
          query: () => {
            queried.push(text);
            return { columns: ["value"], rows: [["1"]], errors: [] };
          },
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";
import { isUnbookedDirective } from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  queried.length = 0;
  directivesRead = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

const sale = (directives: readonly DirectiveJson[], narration: string) =>
  directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === narration,
  )!;

describe("a sale from an AVERAGE position", () => {
  it("is reported on its line and left out of every balance in the snapshot", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(
      snapshot.errors.map((error) => [error.code, error.line, error.message]),
    ).toEqual([["BOOK", 10, "AVERAGE method is not supported"]]);
    expect(isUnbookedDirective(sale(snapshot.directives, "average sell"))).toBe(
      true,
    );
    // A sale from a FIFO account in the same ledger is booked.
    expect(isUnbookedDirective(sale(snapshot.directives, "fifo sell"))).toBe(
      false,
    );
    expect(snapshot.unbooked).toEqual(
      snapshot.directives.map(
        (directive) =>
          directive.type === "transaction" &&
          directive.narration === "average sell",
      ),
    );
  });

  it("lists stock's one error when it is also larger than the position", async () => {
    // w31-routine/202: stock stops at AVERAGE; the engine's refusal goes.
    const large = SOURCE.replace(
      "  Assets:Broker  -1 QAVTI {}\n  Assets:Cash  120 USD",
      "  Assets:Broker  -3 QAVTI {}\n  Assets:Cash  360 USD",
    );
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": large },
      "main.bean",
    );
    expect(
      snapshot.errors.map((error) => [error.code, error.line, error.message]),
    ).toEqual([["BOOK", 10, "AVERAGE method is not supported"]]);
    expect(isUnbookedDirective(sale(snapshot.directives, "average sell"))).toBe(
      true,
    );
    expect(isUnbookedDirective(sale(snapshot.directives, "fifo sell"))).toBe(
      false,
    );
  });

  it("leaves only its entry in the source a BQL query runs over, which keeps its lines", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0];
    // Stock keeps a sale it could not book, without its postings (w6/m14).
    expect(ran).toContain('2026-08-31 * "average sell"\n\n\n');
    expect(ran).not.toContain("-1 QAVTI");
    expect(ran).toContain("fifo sell");
    expect(ran.split("\n")).toHaveLength(SOURCE.split("\n").length);
  });

  it("costs a ledger that never names AVERAGE no read of its directives", async () => {
    const fifo = SOURCE.replace('"AVERAGE"', '"FIFO"');
    await queryLedgerFilesResultInProcess(
      { "main.bean": fifo },
      "main.bean",
      "SELECT account",
    );
    // The cash leg gives each `{}` its currency (w31-routine/198).
    expect(queried).toEqual([fifo.replace(/\{\}/gu, "{USD}")]);
    expect(directivesRead).toBe(0);
  });

  // w31-routine/557: escaped `"AVER\AGE"` in an option or open must still
  // activate AVERAGE refusal during BQL queries, while unrelated backslashes
  // keep the zero-read fast path.
  it("excludes an AVERAGE sale in BQL when booking_method is escaped", async () => {
    const escapedOption = [
      'option "booking_\\method" "AVER\\AGE"',
      SOURCE.replace('open Assets:Broker "AVERAGE"', "open Assets:Broker"),
    ].join("\n");
    await queryLedgerFilesResultInProcess(
      { "main.bean": escapedOption },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    // Kept by its header, without its postings, as stock keeps it (w6/m14).
    expect(queried[0]).toContain('2026-08-31 * "average sell"\n\n\n');
    expect(queried[0]).not.toContain("-1 QAVTI");
    expect(queried[0]).toContain("fifo sell");

    queried.length = 0;
    directivesRead = 0;
    clearQueryLedgerCache();
    const fifoWithEscape = SOURCE.replace('"AVERAGE"', '"FIFO"').replace(
      '"buy"',
      '"buy \\"lot\\""',
    );
    await queryLedgerFilesResultInProcess(
      { "main.bean": fifoWithEscape },
      "main.bean",
      "SELECT account",
    );
    expect(directivesRead).toBe(0);
  });
});
