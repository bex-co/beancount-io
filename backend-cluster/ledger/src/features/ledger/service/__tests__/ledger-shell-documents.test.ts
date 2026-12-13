import type {
  DirectiveJson,
  FileMap,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * w31-routine/492: `LedgerShellService.runQuery` loaded `repoPaths` for
 * `parseLedgerFiles` (`snapshot()`), then called `queryLedgerFilesResult`
 * without `repoPaths`, so `option "documents"` statements and
 * `fava.plugins.link_documents` links appeared in `LedgerDataService.getDocuments`
 * and `LedgerJournalService.getJournal` while vanishing from BQL
 * (`SELECT * FROM #documents`, `SELECT date, narration, links FROM postings`,
 * and `PRINT`).
 */

const STATEMENT = "docs/Assets/Bank/Checking/2026-01-03.statement.txt";

const LEDGER_WITH_LINK_DOCUMENTS = [
  'option "documents" "docs"',
  'plugin "fava.plugins.link_documents"',
  "2026-01-01 open Assets:Bank:Checking USD",
  "2026-01-01 open Income:Salary USD",
  '2026-01-02 * "Pay"',
  '  document: "2026-01-03.statement.txt"',
  "  Assets:Bank:Checking 1.00 USD",
  "  Income:Salary -1.00 USD",
  "",
].join("\n");

const LEDGER_WITHOUT_PLUGINS = [
  'option "documents" "docs"',
  "2026-01-01 open Assets:Bank:Checking USD",
  "2026-01-01 open Income:Salary USD",
  '2026-01-02 * "Pay"',
  '  document: "2026-01-03.statement.txt"',
  "  Assets:Bank:Checking 1.00 USD",
  "  Income:Salary -1.00 USD",
  "",
].join("\n");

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
    return {
      columns: ["date", "account", "filename", "tags", "links"],
      rows: directives.flatMap((directive) =>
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
      ),
      errors: [],
    };
  }
  if (/FROM postings/i.test(query)) {
    return {
      columns: ["date", "narration", "links"],
      rows: directives.flatMap((directive) =>
        directive.type === "transaction"
          ? directive.postings.map(() => [
              directive.date,
              directive.narration ?? "",
              directive.links,
            ])
          : [],
      ),
      errors: [],
    };
  }
  return { columns: [], rows: [], errors: [] };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: FileMap, entryPoint: string) => {
        const source = files[entryPoint] ?? "";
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

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
} from "@/foundation/rustledger";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerShellService } from "../ledger-shell-service";

const params = { ledgerId: "synthetic/docs", userId: undefined };
const factory = {
  getPublicApiClient: jest.fn().mockResolvedValue({}),
} as never;

function mockRepo(source: string, repoPaths: string[]) {
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": source },
    entryPoint: "main.bean",
    sourceFiles: ["main.bean"],
    repoPaths,
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
}

describe("LedgerShellService option documents and link_documents parity", () => {
  beforeEach(() => {
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
    jest.mocked(loadCachedFileMapForRepo).mockReset();
  });

  it("matches LedgerDataService.getDocuments for #documents, postings.links, and PRINT with link_documents", async () => {
    mockRepo(LEDGER_WITH_LINK_DOCUMENTS, ["main.bean", STATEMENT]);
    const shell = new LedgerShellService(factory, {} as never);
    const data = new LedgerDataService(factory, {} as never);

    const [documents, docsTable, postingsTable, printTable, printText] =
      await Promise.all([
        data.getDocuments(params),
        shell.queryShell({ ...params, query: "SELECT * FROM #documents" }),
        shell.queryShell({
          ...params,
          query: "SELECT date, narration, links FROM postings",
        }),
        shell.queryShell({ ...params, query: "PRINT" }),
        shell.queryShellText({ ...params, query: "PRINT" }),
      ]);

    expect(documents).toEqual([
      {
        date: "2026-01-03",
        account: "Assets:Bank:Checking",
        filename: STATEMENT,
        tags: ["linked"],
        links: ["dok-2026-01-02"],
        meta: {},
      },
    ]);
    expect(docsTable.table?.rows).toEqual([
      [
        documents[0].date,
        documents[0].account,
        documents[0].filename,
        (documents[0].tags ?? []).join(", "),
        (documents[0].links ?? []).join(", "),
      ],
    ]);
    expect(postingsTable.table?.rows).toEqual([
      ["2026-01-02", "Pay", "dok-2026-01-02"],
      ["2026-01-02", "Pay", "dok-2026-01-02"],
    ]);
    expect(
      printTable.table?.rows.map(([cell]) => String(cell)).join("\n"),
    ).toContain(
      `2026-01-03 document Assets:Bank:Checking "${STATEMENT}" #linked ^dok-2026-01-02`,
    );
    expect(printText.text).toContain('2026-01-02 * "Pay" ^dok-2026-01-02');
    expect(printText.text).toContain(
      `2026-01-03 document Assets:Bank:Checking "${STATEMENT}" #linked ^dok-2026-01-02`,
    );
    expect(printText.rowCount).toBe(4);
  });

  it("exposes discovered documents in #documents and PRINT even without fava plugins", async () => {
    mockRepo(LEDGER_WITHOUT_PLUGINS, ["main.bean", STATEMENT]);
    const shell = new LedgerShellService(factory, {} as never);

    const docsTable = await shell.queryShell({
      ...params,
      query: "SELECT * FROM #documents",
    });
    expect(docsTable.table?.rows).toEqual([
      ["2026-01-03", "Assets:Bank:Checking", STATEMENT, "", ""],
    ]);

    const printText = await shell.queryShellText({ ...params, query: "PRINT" });
    expect(printText.text).toContain(
      `2026-01-03 document Assets:Bank:Checking "${STATEMENT}"`,
    );
    expect(printText.rowCount).toBe(4);
  });
});
