/**
 * Wiring test (w31-routine/182): the parse adds each included file's operating
 * currencies to the entry file's, as stock Beancount's loader does. The live
 * WASM parse needs `--experimental-vm-modules` (see `loader.ts`), so the
 * loader is stubbed with what rustledger returns once the included `option`
 * lines are blanked: the entry file's currencies alone. The live run is in
 * `scripts/verify-rustledger.ts`.
 */
let engineCurrencies: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () => ({
          title: null,
          operating_currencies: [...engineCurrencies],
        }),
        getDirectives: () => [],
        expandPads: () => ({
          directives: [],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => 0,
        free: () => undefined,
      }),
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

describe("parseLedgerFilesInProcess with an operating currency in an include", () => {
  beforeEach(() => clearLedgerSnapshotCache());

  it("lists the entry file's currencies, then the included file's", async () => {
    engineCurrencies = ["USD"];
    const snapshot = await parseLedgerFilesInProcess(
      {
        "main.bean":
          'option "operating_currency" "USD"\ninclude "settings.bean"\n',
        "settings.bean": 'option "operating_currency" "EUR"\n',
      },
      "main.bean",
    );
    expect(snapshot.options.operating_currencies).toEqual(["USD", "EUR"]);
  });

  it("reads a currency declared only in the include", async () => {
    engineCurrencies = [];
    const snapshot = await parseLedgerFilesInProcess(
      {
        "main.bean":
          'option "title" "EUR household"\ninclude "settings.bean"\n',
        "settings.bean": 'option "operating_currency" "EUR"\n',
      },
      "main.bean",
    );
    expect(snapshot.options.operating_currencies).toEqual(["EUR"]);
  });

  // w31-routine/558: string escapes in the included option name still apply.
  it("reads an escaped operating_currency declared in an include", async () => {
    engineCurrencies = ["USD"];
    const snapshot = await parseLedgerFilesInProcess(
      {
        "main.bean":
          'option "operating_currency" "USD"\ninclude "settings.bean"\n',
        "settings.bean": 'option "operating_\\currency" "EUR"\n',
      },
      "main.bean",
    );
    expect(snapshot.options.operating_currencies).toEqual(["USD", "EUR"]);
  });
});
