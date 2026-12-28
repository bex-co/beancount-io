import type {
  DirectiveJson,
  FileMap,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * w31-routine/492: `queryLedgerFilesResult` dropped `repoPaths`, so documents
 * discovered under `option "documents"` and `fava.plugins.link_documents`
 * links vanished from `#documents`, `postings.links`, and `PRINT`.
 *
 * The WASM loader is stubbed (WASM-free unit suite; live engine coverage is in
 * `scripts/bql-discovered-documents.ts` via `yarn verify:rustledger`). The stub
 * records every `Ledger.fromFiles` call and answers `#documents` / `postings`
 * from the actual text handed to it, so materialized vs fast-path routing,
 * discovered documents, plugin links/tags, and cache isolation are all tested
 * directly against `engine.ts`.
 */

const STATEMENT = "docs/Assets/Bank/Checking/2026-01-03.statement.txt";

const BASE_BODY = [
  "2026-01-01 open Assets:Bank:Checking USD",
  "2026-01-01 open Income:Salary USD",
  '2026-01-02 * "Pay"',
  '  document: "2026-01-03.statement.txt"',
  "  Assets:Bank:Checking 1.00 USD",
  "  Income:Salary -1.00 USD",
  "",
].join("\n");
const WITH_TAG_DISCOVERED = `option "documents" "docs"\nplugin "fava.plugins.tag_discovered_documents"\n${BASE_BODY}`;

interface FromFilesCall {
  entryPoint: string;
  source: string;
}

const fromFilesCalls: FromFilesCall[] = [];

function parseStubDirectives(source: string): DirectiveJson[] {
  const directives: DirectiveJson[] = [];
  for (const line of source.split("\n")) {
    const openMatch = /^(\d{4}-\d{2}-\d{2}) open (\S+)(?: (\S+))?$/.exec(
      line.trim(),
    );
    if (openMatch) {
      directives.push({
        type: "open",
        date: openMatch[1],
        account: openMatch[2],
        currencies: openMatch[3] ? [openMatch[3]] : [],
      });
      continue;
    }
    const txnMatch = /^(\d{4}-\d{2}-\d{2}) \* "([^"]*)"(.*)$/.exec(line.trim());
    if (txnMatch) {
      const rest = txnMatch[3];
      const tags = [...rest.matchAll(/#([^\s]+)/g)].map((m) => m[1]);
      const links = [...rest.matchAll(/\^([^\s]+)/g)].map((m) => m[1]);
      directives.push({
        type: "transaction",
        date: txnMatch[1],
        flag: "*",
        narration: txnMatch[2],
        tags,
        links,
        meta: { document: "2026-01-03.statement.txt" },
        postings: [
          {
            account: "Assets:Bank:Checking",
            units: { number: "1.00", currency: "USD" },
          },
          {
            account: "Income:Salary",
            units: { number: "-1.00", currency: "USD" },
          },
        ],
      });
      continue;
    }
    const docMatch = /^(\d{4}-\d{2}-\d{2}) document (\S+) "([^"]+)"(.*)$/.exec(
      line.trim(),
    );
    if (docMatch) {
      const rest = docMatch[4];
      const tags = [...rest.matchAll(/#([^\s]+)/g)].map((m) => m[1]);
      const links = [...rest.matchAll(/\^([^\s]+)/g)].map((m) => m[1]);
      directives.push({
        type: "document",
        date: docMatch[1],
        account: docMatch[2],
        path: docMatch[3],
        tags,
        links,
      });
    }
  }
  return directives;
}

function runStubQuery(source: string, query: string): QueryResult {
  const directives = parseStubDirectives(source);
  if (/FROM #documents/i.test(query)) {
    const rows = directives.flatMap((directive) =>
      directive.type === "document"
        ? [
            [
              directive.date,
              directive.account,
              directive.path,
              directive.tags ?? [],
              directive.links ?? [],
            ],
          ]
        : [],
    );
    return {
      columns: ["date", "account", "filename", "tags", "links"],
      rows,
      errors: [],
    };
  }
  if (/FROM postings/i.test(query)) {
    const rows = directives.flatMap((directive) =>
      directive.type === "transaction"
        ? directive.postings.map(() => [
            directive.date,
            directive.narration ?? "",
            directive.links,
          ])
        : [],
    );
    return {
      columns: ["date", "narration", "links"],
      rows,
      errors: [],
    };
  }
  return { columns: ["value"], rows: [[1]], errors: [] };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: FileMap, entryPoint: string) => {
        const source = files[entryPoint] ?? "";
        fromFilesCalls.push({ entryPoint, source });
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => parseStubDirectives(source),
          expandPads: () => ({
            directives: parseStubDirectives(source),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => parseStubDirectives(source).length,
          query: (bql: string) => runStubQuery(source, bql),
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
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

describe("queryLedgerFilesResultInProcess with option documents and repoPaths", () => {
  beforeEach(() => {
    fromFilesCalls.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  // w31-routine/552: glued and escaped option "documents" trigger materialization too.
  it.each(['option"documents""docs"', 'option "docu\\ments" "docs"'])(
    "materializes discovered documents for %s",
    async (optionLine) => {
      const docs = await queryLedgerFilesResultInProcess(
        { "main.bean": `${optionLine}\n${BASE_BODY}` },
        "main.bean",
        "SELECT * FROM #documents",
        { repoPaths: ["main.bean", STATEMENT] },
      );
      expect(docs.rows).toEqual([
        ["2026-01-03", "Assets:Bank:Checking", STATEMENT, [], []],
      ]);
    },
  );

  it("preserves #discovered tags from fava.plugins.tag_discovered_documents", async () => {
    const docs = await queryLedgerFilesResultInProcess(
      { "main.bean": WITH_TAG_DISCOVERED },
      "main.bean",
      "SELECT * FROM #documents",
      { repoPaths: ["main.bean", STATEMENT] },
    );
    expect(docs.rows).toEqual([
      ["2026-01-03", "Assets:Bank:Checking", STATEMENT, ["discovered"], []],
    ]);
  });
});
