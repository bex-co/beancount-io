import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/390): two same-day entries alike but for the file they are
 * written in keep their own file and line. Stock sorts a day by type and line
 * number with no file in the key, so `other/c.bean:1` comes before
 * `books/a.bean:2`; the engine lists them in load order, `books/a.bean` first.
 * The stream is put in stock's order, and an entry's ID numbers twins in the
 * order it meets them, so the source probe has to number them in that order
 * too. Numbered in load order, each twin took the other's file and line, and
 * a `document: "r.pdf"` on a transaction linked `books/r.pdf` where Fava opens
 * `other/r.pdf`.
 *
 * The loader is stubbed with one that reads as rustledger 0.24 does: each
 * file in load order (the entry point, then its includes depth first), a
 * day's notes before its documents, each with the metadata written under it,
 * a bare number as a string. The live engine, through the journal service, is
 * `scripts/cross-file-twin-sources.ts`.
 */
const DATED = /^(\d{4}-\d{2}-\d{2}) (note|document) (\S+) "([^"]*)"$/u;
const META = /^ +([a-z_]+): (\S+)$/u;
const INCLUDE = /^include "([^"]+)"$/u;
const ENGINE_KIND_ORDER = { note: 0, document: 1 } as const;

function engineDirectives(
  files: Record<string, string>,
  entryPoint: string,
): DirectiveJson[] {
  const directives: DirectiveJson[] = [];
  const seen = new Set<string>();
  const visit = (file: string) => {
    const text = files[file];
    if (text === undefined || seen.has(file)) return;
    seen.add(file);
    const lines = text.split("\n");
    const includes: string[] = [];
    lines.forEach((line, index) => {
      const include = INCLUDE.exec(line)?.[1];
      if (include !== undefined) includes.push(include);
      const [, date, kind, account, text] = DATED.exec(line) ?? [];
      if (date === undefined) return;
      const meta: Record<string, string> = {};
      for (const next of lines.slice(index + 1)) {
        const [, key, value] = META.exec(next) ?? [];
        if (key === undefined) break;
        meta[key] = value!;
      }
      directives.push(
        kind === "note"
          ? { type: "note", date, account: account!, comment: text!, meta }
          : { type: "document", date, account: account!, path: text!, meta },
      );
    });
    includes.forEach(visit);
  };
  visit(entryPoint);
  return directives.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      ENGINE_KIND_ORDER[left.type as keyof typeof ENGINE_KIND_ORDER] -
        ENGINE_KIND_ORDER[right.type as keyof typeof ENGINE_KIND_ORDER],
  );
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const directives = () => engineDirectives(files, entryPoint);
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
import { buildEntryIdMap } from "@/foundation/rustledger/entry-hash";
import { getDirectiveSourceLocation } from "@/foundation/rustledger/plugins/provenance";

const DOCUMENT = '2024-01-02 document Expenses:Food "r.pdf"';
const NOTE = '2024-01-02 note Expenses:Food "called the bank"';

/** `books/a.bean:2` and `other/c.bean:1`, loaded in that order. */
const twoIncludes = (twin: string) => ({
  "main.bean": 'include "books/a.bean"\ninclude "other/c.bean"\n',
  "books/a.bean": `; statement\n${twin}\n`,
  "other/c.bean": `${twin}\n`,
});

/** `main.bean:2` and `inc.bean:1`; the entry point loads first. */
const mainAndInclude = (twin: string) => ({
  "main.bean": `include "inc.bean"\n${twin}\n`,
  "inc.bean": `${twin}\n`,
});

/** Each twin's file and line in stream order, and the ones its ID opens. */
async function labels(
  files: Record<string, string>,
  includeSourceDetails: boolean,
) {
  clearLedgerSnapshotCache();
  const snapshot = await parseLedgerFilesInProcess(files, "main.bean", {
    includeSourceDetails,
  });
  const ids = buildEntryIdMap(snapshot.directives);
  return snapshot.directives.map((directive) => {
    const at = getDirectiveSourceLocation(directive);
    const opened = snapshot.sourceDetails?.[ids.get(directive)!];
    return {
      at: at && `${at.filename}:${at.lineno}`,
      ...(includeSourceDetails
        ? { opens: opened && `${opened.filename}:${opened.lineno}` }
        : {}),
    };
  });
}

describe("same-day twins in two files keep their own source (w31-routine/390)", () => {
  // The journal's parse: documents are indexed for their paths.
  it("labels documents in two includes as stock orders them", async () => {
    expect(await labels(twoIncludes(DOCUMENT), false)).toEqual([
      { at: "other/c.bean:1" },
      { at: "books/a.bean:2" },
    ]);
  });

  // Entry Context, edit and delete: every entry is indexed.
  it.each([
    ["documents", DOCUMENT],
    ["notes", NOTE],
  ])("opens %s in two includes in their own files", async (_, twin) => {
    expect(await labels(twoIncludes(twin), true)).toEqual([
      { at: "other/c.bean:1", opens: "other/c.bean:1" },
      { at: "books/a.bean:2", opens: "books/a.bean:2" },
    ]);
  });

  it("labels a twin in the entry point after its included one", async () => {
    expect(await labels(mainAndInclude(DOCUMENT), true)).toEqual([
      { at: "inc.bean:1", opens: "inc.bean:1" },
      { at: "main.bean:2", opens: "main.bean:2" },
    ]);
  });

  it("keeps twins already in load order where they are", async () => {
    expect(
      await labels(
        {
          "main.bean": `${NOTE}\ninclude "inc.bean"\n`,
          "inc.bean": `;\n;\n${NOTE}\n`,
        },
        true,
      ),
    ).toEqual([
      { at: "main.bean:1", opens: "main.bean:1" },
      { at: "inc.bean:3", opens: "inc.bean:3" },
    ]);
  });
});
