import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w21/875: on a ledger with no plugin at all, a padding entry had no source ID
 * (source IDs were only recorded when a plugin or a document needed them), so
 * its detail came back NOT_FOUND and the app read "changed or removed". The
 * engine is stubbed (WASM-free); the live check is the same fixture through the
 * real engine.
 */
const pad: DirectiveJson = {
  type: "pad",
  date: "2020-01-04",
  account: "Assets:Cash",
  source_account: "Equity:Opening",
};
const padding: DirectiveJson = {
  type: "transaction",
  date: "2020-01-04",
  flag: "P",
  narration:
    "(Padding inserted for Balance of 100.00 USD for difference 100.00 USD)",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Cash", units: { number: "100.00", currency: "USD" } },
    {
      account: "Equity:Opening",
      units: { number: "-100.00", currency: "USD" },
    },
  ],
};

// The pads the stubbed engine reads, in its stream order.
let mockPads: DirectiveJson[] = [pad];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => [] as DirectiveJson[],
        expandPads: () => ({
          directives: mockPads.map((written) => ({ ...written })),
          padding_transactions: [{ ...padding }],
          errors: [],
        }),
        directiveCount: () => mockPads.length,
        free: () => undefined,
      }),
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";
import {
  getDirectiveSourceId,
  isGeneratedDirective,
} from "@/foundation/rustledger/plugins/provenance";
import { buildEntryIdMap } from "@/foundation/rustledger/entry-hash";

const SOURCE =
  "2020-01-01 open Assets:Cash USD\n2020-01-04 pad Assets:Cash Equity:Opening\n2020-01-05 balance Assets:Cash 100.00 USD\n";

describe("a padding entry on a ledger with no plugins", () => {
  beforeEach(() => {
    clearLedgerSnapshotCache();
    mockPads = [pad];
  });

  it("carries its pad's source ID, as one does with a plugin", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    const generated = snapshot.directives.find(
      (directive) => directive.type === "transaction",
    )!;
    const written = snapshot.directives.find(
      (directive) => directive.type === "pad",
    )!;
    expect(isGeneratedDirective(generated)).toBe(true);
    expect(getDirectiveSourceId(written)).toBeDefined();
    expect(getDirectiveSourceId(generated)).toBe(getDirectiveSourceId(written));
  });

  it("records source IDs only when there is padding to need them", async () => {
    clearLedgerSnapshotCache();
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(snapshot.sourceIds?.length).toBe(snapshot.directives.length);
  });

  // w31-routine/330: of twin pads (one day, account and source) stock pads from the
  // last it meets, by line number whatever the file, inserts the padding
  // after it and gives it that pad's meta. The padding went after the first
  // twin, with its ID, so Entry Context named a pad reported unused.
  describe("of twin pads", () => {
    const twin = "2020-01-04 pad Assets:Cash Equity:Opening";
    const paddedFrom = (files: Record<string, string>) =>
      parseLedgerFilesInProcess(files, "main.bean").then(({ directives }) => {
        const ids = buildEntryIdMap(directives);
        const at = directives.findIndex(isGeneratedDirective);
        return {
          after: ids.get(directives[at - 1]),
          from: getDirectiveSourceId(directives[at]),
          pads: directives
            .filter((directive) => directive.type === "pad")
            .map((written) => ids.get(written)),
        };
      });

    beforeEach(() => {
      mockPads = [{ ...pad }, { ...pad }];
    });

    it("follows the later one and takes its ID", async () => {
      const { after, from, pads } = await paddedFrom({
        "main.bean": `2020-01-01 open Assets:Cash USD\n${twin}\n\n${twin}\n2020-01-05 balance Assets:Cash 100.00 USD\n`,
      });
      expect(pads).toHaveLength(2);
      expect(pads[1]).toMatch(/:1$/);
      expect(after).toBe(pads[1]);
      expect(from).toBe(pads[1]);
    });

    // The engine lists main.bean's twin first, as it loads that file first,
    // and the ID with no suffix resolves there; stock pads from main.bean's,
    // on the later line, whatever order the files come in.
    it("follows the one on the later line across files", async () => {
      const main = `include "other.bean"\n2020-01-01 open Assets:Cash USD\n\n${twin}\n2020-01-05 balance Assets:Cash 100.00 USD\n`;
      for (const files of [
        { "main.bean": main, "other.bean": `${twin}\n` },
        { "other.bean": `${twin}\n`, "main.bean": main },
      ]) {
        clearLedgerSnapshotCache();
        const { after, from, pads } = await paddedFrom(files);
        expect(after).toBe(pads[0]);
        expect(from).toBe(pads[0]);
      }
    });
  });
});
