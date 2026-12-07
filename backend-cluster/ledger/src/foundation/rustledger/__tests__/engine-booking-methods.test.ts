import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/246). The live WASM parse needs `--experimental-vm-modules`
 * (see `loader.ts`), so the loader is stubbed with one that records the text
 * it is handed and opens each account as rustledger 0.24 does: with the
 * method written, and not at all for a method that is no `Booking` name. The
 * live run is in `scripts/booking-methods.ts`.
 *
 * Stock Beancount 3.2.3 reads a booking method only by its exact name: it
 * refuses `option "booking_method" "fifo"` and keeps STRICT, and opens
 * `open Assets:Broker "fifo"` with the options' method, after an error.
 */
const handed: Record<string, string>[] = [];
const OPEN = /^(\S+) open (\S+)(?: "([^"]*)")?/gmu;
const NAMES = /^(?:STRICT|STRICT_WITH_SIZE|NONE|AVERAGE|FIFO|LIFO|HIFO)$/u;

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        handed.push(files);
        const directives = Object.values(files).flatMap((text) =>
          [...text.matchAll(OPEN)].flatMap(
            ([, date, account, booking]): DirectiveJson[] =>
              booking === undefined || NAMES.test(booking)
                ? [{ type: "open", date, account, currencies: [], booking }]
                : [],
          ),
        );
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => directives,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

beforeEach(() => {
  clearLedgerSnapshotCache();
  handed.length = 0;
});

describe("a booking method stock does not read", () => {
  const files = {
    "main.bean": [
      'option "booking_method" "fifo"',
      "",
      "; the accounts",
      '2026-01-01 open Assets:Broker "fifo"',
      '2026-01-01 open Assets:Empty ""',
      '2026-01-01 open Assets:Lifo "LIFO"',
      'include "b.bean"',
      "",
    ].join("\n"),
    "b.bean": [
      '2026-01-01 open Assets:Other "Fifo"',
      'option "booking_method" "HIFO"',
      '2026-01-01 open Assets:Own "fifo"',
      "",
    ].join("\n"),
  };

  it("reaches the engine as the method stock applies", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(handed[0]!["main.bean"]!.split("\n").slice(0, 6)).toEqual([
      'option "booking_method" "STRICT"',
      "",
      "; the accounts",
      '2026-01-01 open Assets:Broker "STRICT"',
      "2026-01-01 open Assets:Empty   ",
      '2026-01-01 open Assets:Lifo "LIFO"',
    ]);
    expect(
      Object.fromEntries(
        snapshot.directives.flatMap((directive) =>
          directive.type === "open"
            ? [[directive.account, directive.booking ?? null]]
            : [],
        ),
      ),
    ).toEqual({
      "Assets:Broker": "STRICT",
      "Assets:Empty": null,
      "Assets:Lifo": "LIFO",
      "Assets:Other": "STRICT",
      "Assets:Own": "HIFO",
    });
  });

  it("is reported where stock reports it, in stock's words", async () => {
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(
      snapshot.errors.map((error) => [error.file, error.line, error.message]),
    ).toEqual([
      ["main.bean", 1, "Error for option 'booking_method': 'fifo'"],
      ["main.bean", 4, "Invalid booking method: fifo"],
      ["b.bean", 1, "Invalid booking method: Fifo"],
      ["b.bean", 3, "Invalid booking method: fifo"],
    ]);
    expect(snapshot.valid).toBe(false);
  });
});
