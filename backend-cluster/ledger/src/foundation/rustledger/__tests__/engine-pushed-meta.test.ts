import type { DirectiveJson, FileMap, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/028): inside `pushmeta qa-c: "pushed"`, an entry that
 * writes `qa-c: "own"` keeps `"own"` on the parse and in BQL, as in Beancount.
 * And a note in the scope carries none of the pushed key (w31-routine/370), since
 * Beancount gives `pushmeta` to transactions alone. The stubbed engine reads
 * the push over the entry's key and onto the note, as rustledger 0.24 does,
 * unless the files it is given carry no `pushmeta`; the live engine runs the
 * same fixtures in `yarn verify:rustledger`.
 */
const queriedEntryPoints: string[] = [];

const entry = (meta?: Record<string, string>): DirectiveJson => ({
  type: "transaction",
  date: "2026-09-26",
  flag: "*",
  payee: "PAYEE-C1",
  narration: "own key",
  tags: [],
  links: [],
  ...(meta === undefined ? {} : { meta }),
  postings: [
    {
      account: "Expenses:Food:Coffee",
      units: { number: "1.00", currency: "USD" },
    },
    {
      account: "Assets:Cash",
      units: { number: "-1.00", currency: "USD" },
    },
  ],
});

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: FileMap, entryPoint: string) => {
        const source = Object.values(files).join("\n");
        const pushes = Object.values(files).some((text) =>
          /^[ \t]*pushmeta[ \t]/mu.test(
            text.startsWith("\uFEFF") ? text.slice(1) : text,
          ),
        );
        const pushed = pushes ? { meta: { "qa-c": "pushed" } } : {};
        const directives = (): DirectiveJson[] => [
          entry(
            pushes
              ? { "qa-c": "pushed" }
              : /^ +qa-c: "own"/mu.test(source)
                ? { "qa-c": "own" }
                : undefined,
          ),
          ...(/ note Assets:Cash /u.test(source)
            ? [
                {
                  type: "note" as const,
                  date: "2026-09-26",
                  account: "Assets:Cash",
                  comment: "counted the float",
                  ...pushed,
                },
              ]
            : []),
        ];
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: directives,
          expandPads: () => ({
            directives: directives(),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives().length,
          query: () => {
            queriedEntryPoints.push(entryPoint);
            return { columns: ["value"], rows: [["1"]], errors: [] };
          },
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

const OPENS =
  "2026-01-01 open Expenses:Food:Coffee\n2026-01-01 open Assets:Cash\n\n";
const ENTRY =
  '2026-09-26 * "PAYEE-C1" "own key"\n  qa-c: "own"\n  Expenses:Food:Coffee   1.00 USD\n  Assets:Cash\n';
const COLLIDING = `${OPENS}pushmeta qa-c: "pushed"\n${ENTRY}popmeta qa-c:\n`;

describe("an entry's own key under pushmeta", () => {
  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  it("keeps the entry's value on the parse", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": COLLIDING },
      "main.bean",
    );
    expect(snapshot.directives.map((directive) => directive.meta)).toEqual([
      { "qa-c": "own" },
    ]);
  });

  it("queries the corrected stream when an entry writes a pushed key", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": COLLIDING },
      "main.bean",
      "SELECT entry_meta('qa-c')",
    );
    expect(queriedEntryPoints).toEqual(["__plugin_transformed__.bean"]);
  });

  it("queries the files as written when no entry writes a pushed key", async () => {
    await queryLedgerFilesResultInProcess(
      {
        "main.bean": `${OPENS}pushmeta qa-c: "pushed"\n${ENTRY.replace('  qa-c: "own"\n', "")}popmeta qa-c:\n`,
      },
      "main.bean",
      "SELECT entry_meta('qa-c')",
    );
    expect(queriedEntryPoints).toEqual(["main.bean"]);
  });
});

describe("a note inside a pushmeta scope (w31-routine/370)", () => {
  const SCOPED = `${OPENS}pushmeta qa-c: "pushed"\n${ENTRY.replace('  qa-c: "own"\n', "")}2026-09-26 note Assets:Cash "counted the float"\npopmeta qa-c:\n`;

  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  it("carries none of the pushed key on the parse, while the transaction keeps it", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SCOPED },
      "main.bean",
    );
    expect(
      snapshot.directives.map((directive) => [directive.type, directive.meta]),
    ).toEqual([
      ["transaction", { "qa-c": "pushed" }],
      ["note", undefined],
    ]);
    expect(snapshot.unpushedMeta).toBe(true);
  });

  it("queries the corrected stream", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SCOPED },
      "main.bean",
      "SELECT meta('qa-c') FROM #notes",
    );
    expect(queriedEntryPoints).toEqual(["__plugin_transformed__.bean"]);
  });
});

describe("recovered, indented, and BOM-prefixed pushmeta (w31-routine/562)", () => {
  const VARIANTS: ReadonlyArray<readonly [string, string]> = [
    ["recovered // pushmeta", '// pushmeta qa-c: "pushed"'],
    ["recovered #tag pushmeta", '#review pushmeta qa-c: "pushed"'],
    ["recovered option trailer", 'option "title" "T" pushmeta qa-c: "pushed"'],
    ["indented pushmeta", '  pushmeta qa-c: "pushed"'],
    ["BOM-prefixed pushmeta", '\uFEFFpushmeta qa-c: "pushed"'],
  ];

  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  it.each(VARIANTS)(
    "preserves own transaction metadata and materializes BQL for %s",
    async (_, pushLine) => {
      const source = pushLine.startsWith("\uFEFF")
        ? `${pushLine}\n${OPENS}${ENTRY}popmeta qa-c:\n`
        : `${OPENS}${pushLine}\n${ENTRY}popmeta qa-c:\n`;
      const snapshot = await parseLedgerFilesInProcess(
        { "main.bean": source },
        "main.bean",
      );
      expect(snapshot.directives.map((directive) => directive.meta)).toEqual([
        { "qa-c": "own" },
      ]);

      await queryLedgerFilesResultInProcess(
        { "main.bean": source },
        "main.bean",
        "SELECT entry_meta('qa-c')",
      );
      expect(queriedEntryPoints).toEqual(["__plugin_transformed__.bean"]);
    },
  );

  it.each(VARIANTS)(
    "drops pushed metadata from notes and materializes BQL for %s",
    async (_, pushLine) => {
      const bareEntry = ENTRY.replace('  qa-c: "own"\n', "");
      const body = `${bareEntry}2026-09-26 note Assets:Cash "counted the float"\npopmeta qa-c:\n`;
      const source = pushLine.startsWith("\uFEFF")
        ? `${pushLine}\n${OPENS}${body}`
        : `${OPENS}${pushLine}\n${body}`;
      const snapshot = await parseLedgerFilesInProcess(
        { "main.bean": source },
        "main.bean",
      );
      expect(
        snapshot.directives.map((directive) => [
          directive.type,
          directive.meta,
        ]),
      ).toEqual([
        ["transaction", { "qa-c": "pushed" }],
        ["note", undefined],
      ]);
      expect(snapshot.unpushedMeta).toBe(true);

      await queryLedgerFilesResultInProcess(
        { "main.bean": source },
        "main.bean",
        "SELECT meta('qa-c') FROM #notes",
      );
      expect(queriedEntryPoints).toEqual(["__plugin_transformed__.bean"]);
    },
  );

  it("handles BOM-prefixed pushmeta inside an included file", async () => {
    const files = {
      "main.bean": `${OPENS}include "sub.bean"\n`,
      "sub.bean": `\uFEFFpushmeta qa-c: "pushed"\n${ENTRY}2026-09-26 note Assets:Cash "counted the float"\npopmeta qa-c:\n`,
    };
    const snapshot = await parseLedgerFilesInProcess(files, "main.bean");
    expect(
      snapshot.directives.map((directive) => [directive.type, directive.meta]),
    ).toEqual([
      ["transaction", { "qa-c": "own" }],
      ["note", undefined],
    ]);
    expect(snapshot.unpushedMeta).toBe(true);

    await queryLedgerFilesResultInProcess(
      files,
      "main.bean",
      "SELECT meta('qa-c') FROM #notes",
    );
    expect(queriedEntryPoints).toEqual(["__plugin_transformed__.bean"]);
  });
});
