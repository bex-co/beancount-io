import "reflect-metadata";

import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type {
  ResourceTemplate,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { MAX_STRUCTURED_BQL_ROWS } from "../../tools/bql-query-tool";
import { MAX_TOOL_RESULT_BYTES } from "../../utils/result-ceiling";
import { ENTRY_WRITE_ATTEMPTS } from "@/features/ledger/utils/entry-write-race";
import { MAX_BQL_QUERY_BYTES } from "@/features/ledger/utils/bql-query-size-limit";
import { HOST_DEFAULT_LIMIT } from "@/shared/host-page";
import { MCP_ERROR_PAGE } from "@/features/ledger/utils/error-page";
import { MAX_SUGGEST_TRANSACTIONS } from "@/features/llm/utils/suggest-categories-cap";
import {
  LEDGERS_PER_RESOURCE_PAGE,
  MAX_LISTED_SOURCE_FILES,
} from "../mcp-resources";
import { MAX_PREVIEW_LINES } from "@/shared/unified-diff";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "../mcp-context";

/**
 * w23-routine/m37 — the values docs/mcp.md states are the values the endpoint serves.
 *
 * w23-routine/m33 made every tool and parameter the docs name resolve; it did not
 * check what the docs *say about* them. Eight lines went stale that way
 * (w1/200): "update and delete offer no preview" after the previews shipped,
 * a tool count, a flag the file tools "do not take". Each claim below pairs
 * a sentence the document must still contain with the served fact it states,
 * read through an SDK client from `tools/list` and `initialize`. Change a
 * documented default, limit or capability and one side fails, naming the claim.
 * `STALE` lists phrases that were wrong once and must not return.
 */
const config = { api: { scopeEnforcement: "shadow" } } as AppConfig;
const identity = {
  userId: "usr_1",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_1",
};

/** The document with every run of whitespace folded, so a claim survives re-wrapping. */
const DOC_PATH = path.resolve(__dirname, "../../../../../docs/mcp.md");
const DOC = readFileSync(DOC_PATH, "utf8");
const FLAT = DOC.replace(/\s+/g, " ");

interface Served {
  tools: Map<string, Tool>;
  /** Resource templates by `uriTemplate`. */
  templates: Map<string, ResourceTemplate>;
  capabilities: NonNullable<ReturnType<Client["getServerCapabilities"]>>;
}

async function serve(): Promise<Served> {
  const server = assembleMcpRegistry(
    { identity, services: {}, llmService: {} } as unknown as McpRequestContext,
    config,
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "doc-claims", version: "1.0.0" });
  await Promise.all([client.connect(a), server.connect(b)]);
  try {
    const { tools } = await client.listTools();
    const { resourceTemplates } = await client.listResourceTemplates();
    return {
      tools: new Map(tools.map((tool) => [tool.name, tool])),
      templates: new Map(
        resourceTemplates.map((template) => [template.uriTemplate, template]),
      ),
      capabilities: client.getServerCapabilities() ?? {},
    };
  } finally {
    await client.close();
    await server.close();
  }
}

const properties = (tool: Tool | undefined): string[] =>
  Object.keys((tool?.inputSchema.properties as object | undefined) ?? {});

const publishes = (served: Served, names: string[], ...keys: string[]) =>
  names.filter((name) => {
    const own = properties(served.tools.get(name));
    return !keys.some((key) => own.includes(key));
  });

interface Claim {
  id: string;
  /** A sentence the document must contain, whitespace-folded. */
  doc: string;
  /** The names that fail the claim against the served contract; empty holds. */
  violations: (served: Served) => string[];
}

const CLAIMS: Claim[] = [
  {
    id: "lifecycle and collaborator tools take dry_run",
    doc: "`updateLedger` and `deleteLedger` take `dry_run`",
    violations: (s) =>
      publishes(
        s,
        [
          "updateLedger",
          "deleteLedger",
          "setLedgerCollaborator",
          "removeLedgerCollaborator",
          "leaveLedger",
        ],
        "dry_run",
        "dryRun",
      ),
  },
  {
    id: "file writes take allow_invalid",
    doc: "`deleteLedgerFiles` take `allow_invalid`",
    violations: (s) =>
      publishes(
        s,
        ["createLedgerFiles", "updateLedgerFiles", "deleteLedgerFiles"],
        "allow_invalid",
        "allowInvalid",
      ),
  },
  {
    id: "listLedgers limit is at most 100",
    doc: "`page`, `limit` (at most 100)",
    violations: (s) => {
      const limit = (
        s.tools.get("listLedgers")?.inputSchema.properties as
          | Record<string, { maximum?: number }>
          | undefined
      )?.limit;
      return limit?.maximum === 100 ? [] : ["listLedgers.limit.maximum"];
    },
  },
  {
    id: "BQL text is cut at 1,000 rows or 100 KB",
    doc: "cut at 1,000 rows or 100 KB",
    violations: () =>
      MAX_STRUCTURED_BQL_ROWS === 1000 && MAX_TOOL_RESULT_BYTES === 100_000
        ? []
        : ["MAX_STRUCTURED_BQL_ROWS / MAX_TOOL_RESULT_BYTES"],
  },
  {
    // w31-routine/626: the typed rows stop at the same byte ceiling.
    id: "structured BQL stops at 1,000 rows or 100 KB",
    doc: "`runBqlQueryStructured` stops at the same 1,000 rows or 100 KB",
    violations: (s) => {
      const tool = s.tools.get("runBqlQueryStructured");
      const truncated = JSON.stringify(tool?.outputSchema ?? {});
      return [
        ...(tool?.description?.includes("At most 1000 rows or 100 KB")
          ? []
          : ["runBqlQueryStructured.description"]),
        ...(truncated.includes("1000-row or 100 KB ceiling")
          ? []
          : ["runBqlQueryStructured.outputSchema truncated"]),
      ];
    },
  },
  {
    // w31-routine/628: a journal page stops at the same byte ceiling, and
    // the argument that sizes a page says so.
    id: "listLedgerEntries stops a page at 100 KB",
    doc: "`listLedgerEntries` stops a page at 100 KB of serialized result",
    violations: (s) => {
      const limit = (
        s.tools.get("listLedgerEntries")?.inputSchema.properties as
          | Record<string, { description?: string }>
          | undefined
      )?.limit;
      return MAX_TOOL_RESULT_BYTES === 100_000 &&
        limit?.description?.includes("a page also stops at 100 KB")
        ? []
        : ["listLedgerEntries.limit"];
    },
  },
  {
    // w31-routine/633: a write's preview and error list stop at the same
    // byte ceiling, and the outputs that carry the bulk say so.
    id: "write results stop at 100 KB",
    doc: "A write result stays within 100 KB on MCP",
    violations: (s) => {
      const bulk = (tool: string, field: string) =>
        (
          (
            s.tools.get(tool)?.outputSchema?.properties?.result as
              | { properties?: Record<string, { description?: string }> }
              | undefined
          )?.properties?.[field]?.description ?? ""
        ).includes("cut at 100 KB");
      return [
        ["addLedgerEntries", "preview"],
        ["updateLedgerFiles", "diff"],
        ["deleteEntrySources", "preview"],
        ["moveEntrySources", "preview"],
        ["renameAccount", "files"],
      ]
        .filter(
          ([tool, field]) =>
            MAX_TOOL_RESULT_BYTES !== 100_000 || !bulk(tool, field),
        )
        .map(([tool, field]) => `${tool}.${field}`);
    },
  },
  {
    // w31-routine/635: an errors page stops at the same byte ceiling, and the
    // description that says how the errors are paged says so.
    id: "checkLedger stops a page at 100 KB",
    doc: "`checkLedger` also stops a page at 100 KB of serialized result",
    violations: (s) =>
      MAX_TOOL_RESULT_BYTES === 100_000 &&
      s.tools
        .get("checkLedger")
        ?.description?.includes("(100 per page, cut at 100 KB; limit, offset)")
        ? []
        : ["checkLedger.description"],
  },
  {
    // w31-routine/637: a directory listing stops at the same byte ceiling,
    // and the description names it and the input that reads on.
    id: "listLedgerFiles stops a listing at 100 KB",
    doc: "`listLedgerFiles` stops a listing at 100 KB of serialized result",
    violations: (s) =>
      MAX_TOOL_RESULT_BYTES === 100_000 &&
      s.tools
        .get("listLedgerFiles")
        ?.description?.includes("(cut at 100 KB; offset)")
        ? []
        : ["listLedgerFiles.description"],
  },
  {
    // w31-routine/638: the vocabulary read stops at the same byte ceiling,
    // and the description names it and where every open account is read.
    id: "getLedgerContext stops at 100 KB",
    doc: "`getLedgerContext` lists each name once and stops at 100 KB of serialized result",
    violations: (s) =>
      MAX_TOOL_RESULT_BYTES === 100_000 &&
      s.tools
        .get("getLedgerContext")
        ?.description?.includes(
          "lists are cut at 100 KB, accounts last, and beancount://{owner}/{name}/accounts?status=open lists them all",
        )
        ? []
        : ["getLedgerContext.description"],
  },
  {
    // w31-routine/639: the entry read cuts only its balance lists at the
    // same ceiling, and the description says the edit's inputs are whole.
    id: "getEntryContext stops at 100 KB",
    doc: "A result stops at 100 KB by cutting `balances_before` and `balances_after`, never `slice` or `sha256sum`",
    violations: (s) =>
      MAX_TOOL_RESULT_BYTES === 100_000 &&
      s.tools
        .get("getEntryContext")
        ?.description?.includes(
          "Balances are cut at 100 KB (balances_counts counts all), never slice or sha256sum; the entry-context resource is whole.",
        )
        ? []
        : ["getEntryContext.description"],
  },
  {
    // The unpaged MCP catalog and staged listings stop at the same byte
    // ceiling, and both descriptions name it and the input that reads on.
    id: "unpaged listLedgers and listStagedBankTransactions stop at 100 KB",
    doc: "`listLedgers` and `listStagedBankTransactions` stop an unpaged listing at 100 KB of serialized result",
    violations: (s) =>
      MAX_TOOL_RESULT_BYTES === 100_000 &&
      s.tools
        .get("listLedgers")
        ?.description?.includes("(cut at 100 KB; offset)") &&
      s.tools
        .get("listStagedBankTransactions")
        ?.description?.includes("(cut at 100 KB; offset)")
        ? []
        : ["listLedgers/listStagedBankTransactions.description"],
  },
  {
    // w31-routine/009: the guide said there was no query-length ceiling after
    // MAX_BQL_QUERY_BYTES shipped; the served BQL tools state the same cap.
    id: "a BQL query is at most 262144 bytes",
    doc: "up to 262144 bytes (256 KiB of UTF-8) of query text",
    violations: (s) => [
      ...(MAX_BQL_QUERY_BYTES === 262_144 ? [] : ["MAX_BQL_QUERY_BYTES"]),
      ...["runBqlQuery", "runBqlQueryStructured"].filter(
        (name) =>
          !s.tools.get(name)?.description?.includes("up to 262144 bytes"),
      ),
    ],
  },
  {
    // w31-routine/470: checkLedger pages its errors.
    id: "checkLedger reads 100 errors by default, at most 1,000",
    doc: "Optional `limit` (default 100, at most 1,000), `offset`; `errorCount`",
    violations: (s) => {
      const tool = s.tools.get("checkLedger");
      const limit = (
        tool?.inputSchema.properties as
          | Record<string, { maximum?: number }>
          | undefined
      )?.limit;
      return [
        ...(MCP_ERROR_PAGE === 100 ? [] : ["MCP_ERROR_PAGE"]),
        ...(limit?.maximum === 1000 ? [] : ["checkLedger.limit.maximum"]),
        ...(tool?.description?.includes("100 per page")
          ? []
          : ["checkLedger.description"]),
      ];
    },
  },
  {
    // w31-routine/012: search sends HOST_DEFAULT_LIMIT when `limit` is omitted.
    id: "ledger search without a limit reads pages of 30",
    doc: "without a `limit` it reads pages of 30",
    violations: () => (HOST_DEFAULT_LIMIT === 30 ? [] : ["HOST_DEFAULT_LIMIT"]),
  },
  {
    // w31-routine/072: listStagedBankTransactions called with `page` but no `limit`
    // reads pages of HOST_DEFAULT_LIMIT alongside listLedgers and owned ledgers.
    id: "staged bank transactions with page but no limit read pages of 30",
    doc: "`listLedgers`, the owned ledgers, and `listStagedBankTransactions` called with a `page` but no `limit` read pages of 30",
    violations: () => (HOST_DEFAULT_LIMIT === 30 ? [] : ["HOST_DEFAULT_LIMIT"]),
  },
  {
    // w31-routine/472: resources/list pages by ledger and caps file URIs.
    id: "resources/list pages 20 ledgers and lists up to 100 files each",
    doc: "plus up to 100 of its source files (the `source-files` read lists them all). It returns up to 20 ledgers per page",
    violations: () => [
      ...(MAX_LISTED_SOURCE_FILES === 100 ? [] : ["MAX_LISTED_SOURCE_FILES"]),
      ...(LEDGERS_PER_RESOURCE_PAGE === 20
        ? []
        : ["LEDGERS_PER_RESOURCE_PAGE"]),
    ],
  },
  {
    id: "category suggestions take at most 500 transactions per read",
    doc: "at most 500 transactions per read",
    violations: () =>
      MAX_SUGGEST_TRANSACTIONS === 500 ? [] : ["MAX_SUGGEST_TRANSACTIONS"],
  },
  {
    // w31-routine/361: the preview cap counts the change's rendered lines, not the
    // file's length.
    id: "a write preview renders up to 10,000 diff lines",
    doc: "only a change that would render more than 10,000 diff lines",
    violations: () =>
      MAX_PREVIEW_LINES === 10_000 ? [] : ["MAX_PREVIEW_LINES"],
  },
  {
    // w31-routine/392: the ledger service refuses a report series of more intervals
    // (`MAX_REPORT_INTERVALS`); each read that takes `interval` says so.
    id: "a report holds at most 3,660 intervals",
    doc: "A report holds at most 3,660 intervals",
    violations: (s) => {
      const reads = [...s.templates.values()].filter((template) =>
        template.description?.includes("`interval`:"),
      );
      return [
        ...(reads.length >= 5 ? [] : ["templates that take interval"]),
        ...reads
          .filter(
            (template) =>
              !template.description?.includes(
                "A report holds at most 3,660 intervals",
              ),
          )
          .map((template) => template.uriTemplate),
      ];
    },
  },
  {
    id: "an entry write retries a lost race up to 3 attempts",
    doc: "commit on top of it, up to 3 attempts",
    violations: () =>
      ENTRY_WRITE_ATTEMPTS === 3 ? [] : ["ENTRY_WRITE_ATTEMPTS"],
  },
  {
    id: "the endpoint pushes no list-change notifications",
    doc: "advertises `listChanged: false` for tools, resources and prompts",
    violations: (s) =>
      (["tools", "resources", "prompts"] as const).filter(
        (key) => s.capabilities[key]?.listChanged !== false,
      ),
  },
  {
    // w31-routine/111: the archive-download-url URL streams any size to the MCP
    // credential itself (w23-routine/026); the guide said MCP OAuth alone could not.
    id: "the archive URL streams any size with the same MCP credential",
    doc: "streams at any size with the same MCP credential, an OAuth token or a personal API key",
    violations: (s) =>
      [
        [
          "beancount://{owner}/{name}/archive/{archive}",
          "streams it at any size with the same MCP credential",
        ],
        [
          "beancount://{owner}/{name}/archive-download-url",
          "the same MCP credential, at any archive size",
        ],
      ]
        .filter(
          ([uri, says]) => !s.templates.get(uri)?.description?.includes(says),
        )
        .map(([uri]) => uri),
  },
  {
    id: "MCP has no API-key tool",
    doc: "MCP has no API-key tool",
    violations: (s) =>
      [...s.tools.keys()].filter((name) => /api.?key/i.test(name)),
  },
  {
    // w31-routine/436: a repeated exact-text edit can apply twice; a repeated
    // delete or rename finds its path gone (repeat-call-idempotency.test.ts).
    id: "updateLedgerFiles is not advertised idempotent; the file delete and rename are",
    doc: "`updateLedgerFiles` publishes `idempotentHint: false` in `tools/list`",
    violations: (s) =>
      (
        [
          ["updateLedgerFiles", false],
          ["deleteLedgerFiles", true],
          ["renameLedgerFile", true],
        ] as const
      )
        .filter(
          ([name, hint]) =>
            s.tools.get(name)?.annotations?.idempotentHint !== hint,
        )
        .map(([name]) => name),
  },
];

/** Phrases that were wrong against the served contract, and must stay out. */
const STALE = [
  "update and delete offer no preview",
  "preview is not supported",
  "instead of forty-three",
  "`AI edit: {description}`",
  "File, bank, rename, and lifecycle writes take no errors flag",
  // w31-routine/005: renameAccount takes allowInvalid.
  "Bank, rename, and lifecycle writes take no errors flag",
  "MCP key creation advertises",
  "`deleteLedger` accepts only `ledger`",
  // w1/232: a later page carries no balances from before it.
  "so each one loads on its own",
  // w31-routine/009: a BQL query is capped at MAX_BQL_QUERY_BYTES.
  "There is no query-length ceiling to write around",
  // w31-routine/012: a page sent without a size reads a page of HOST_DEFAULT_LIMIT.
  "but no `limit` carry no signal",
  // w31-routine/051: suggest-categories refuses an empty batch upfront.
  "with no batch minimum",
  // w23-routine/244: resources/read answers every unmatched URI, whatever its scheme,
  // as a coded NOT_FOUND (mcp-resources.test.ts).
  "still returns the SDK's own refusal",
  // w31-routine/111: the MCP archive route takes an MCP OAuth token at any size.
  "cannot fetch an archive larger than the cap",
  // w31-routine/364: a summary whose aggregates name no currency reads its accounts
  // (w31-routine/362), and an empty one falls back to the operating currency first.
  "use the USD fallback",
  // w31-routine/626: the typed rows stop at 100 KB as well as 1,000 rows.
  "stops at the same 1,000 rows (`truncated: true`, no total)",
  // w31-routine/472: resources/list stops at one page of ledgers; it does not
  // hold all of them.
  "each of the credential's ledgers' static reads",
  // w31-routine/510: an explicit empty or blank optional accountId filter is
  // refused with BAD_USER_INPUT (w31-routine/058); omit it to read every account.
  "an optional account filter left empty still means every account",
];

let served: Served;
beforeAll(async () => {
  served = await serve();
});

describe("docs/mcp.md claims about the served contract", () => {
  it.each(CLAIMS)("states and matches: $id", ({ doc, violations }) => {
    expect(FLAT).toContain(doc);
    expect(violations(served)).toEqual([]);
  });

  it.each(STALE)("no longer says %s", (phrase) => {
    expect(FLAT).not.toContain(phrase);
  });

  it("names every served tool somewhere in the document", () => {
    const missing = [...served.tools.keys()].filter(
      (name) => !DOC.includes(`\`${name}\``),
    );
    expect(missing).toEqual([]);
  });

  it("keeps every row of the Tools table to three cells", () => {
    const lines = DOC.slice(DOC.indexOf("\n## Tools\n")).split("\n");
    const first = lines.findIndex((line) => line.startsWith("| Tool"));
    const table = lines.slice(first).slice(
      0,
      lines.slice(first).findIndex((line) => !line.startsWith("|")),
    );
    // An unescaped `|` inside a cell splits it into an extra column.
    const cells = table.map(
      (line) => line.replace(/\\\|/g, "").split("|").length - 2,
    );
    expect(cells.length).toBeGreaterThan(30);
    expect(new Set(cells)).toEqual(new Set([3]));
  });

  it("fails a claim when the served fact changes", () => {
    const lie = { ...served, tools: new Map(served.tools) };
    lie.tools.delete("updateLedger");
    expect(CLAIMS[0].violations(lie)).toContain("updateLedger");
  });
});
