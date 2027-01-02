import "reflect-metadata";

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { assembleMcpRegistry } from "../composition-root";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { AppConfig } from "@/config/config";

/**
 * w23-routine/m33 — every tool and parameter the surface names must exist.
 *
 * w23-routine/217 shipped a hint that told an agent to overwrite a file "with
 * `replace`", a spelling no published tool has, and nothing noticed: the
 * existing guards check that the docs' tool table, resource URIs and prompt
 * playbooks name real things, and that retired names are gone. This closes the
 * rest — the descriptions, server instructions and prompt text an agent reads,
 * the docs sections an agent follows, and the hints a refusal carries.
 *
 * "Exists" means: a tool name, a prompt name, a property or enum value in
 * some published input or output schema, or a resource template's query
 * variable. The check reads identifiers written in
 * code spans in camelCase or snake_case; one-word spellings such as `replace`
 * are too ordinary to tell from prose, so a hint that misnames a plain word is
 * still the author's to catch.
 */
const config = { api: { scopeEnforcement: "shadow" } } as AppConfig;
const SRC = path.resolve(__dirname, "../../..");
const DOC = readFileSync(path.resolve(SRC, "../docs/mcp.md"), "utf8");

/** camelCase or snake_case identifiers in code spans. */
const CODE_SPAN = /`([a-z]+(?:[A-Z][a-z0-9]+)+|[a-z]+(?:_[a-z0-9]+)+)`/g;
/** The same, escaped inside a TypeScript template literal. */
const ESCAPED_SPAN = /\\`([a-z]+(?:[A-Z][a-z0-9]+)+|[a-z]+(?:_[a-z0-9]+)+)\\`/g;

/** Published text that cites a name its vocabulary cannot see, with why. */
const ALLOWED_PUBLISHED: Record<string, string> = {
  generated_from:
    "a key of getEntryContext's result, whose outputSchema is z.unknown() so the vocabulary cannot see it (entry-context-parity.test.ts)",
  document_file:
    "a key of getEntryContext's result, whose outputSchema is z.unknown() so the vocabulary cannot see it (entry-context-parity.test.ts, w5/m15)",
  isPending:
    "a key of listStagedBankTransactions' rows, whose outputSchema is z.unknown() so the vocabulary cannot see it (pending-charge-posts-parity.test.ts, w31-routine/675)",
  pendingTransactionId:
    "a key of listStagedBankTransactions' rows, whose outputSchema is z.unknown() so the vocabulary cannot see it (pending-charge-posts-parity.test.ts, w31-routine/675)",
};

/**
 * Hint sources that name another surface's operation, or a field of the MCP
 * protocol itself, on purpose.
 */
const ALLOWED_HINT_SOURCES: Record<string, string> = {
  progressToken:
    "the MCP protocol's own request field under `params._meta`, which no tool schema publishes, named in the malformed-`_meta` hint (w31-routine/474, mcp-request-envelope.test.ts)",
  updateLedgerFile:
    "the GraphQL mutation, named beside the MCP and REST spellings in the create-conflict hint and the revert-conflict hint (w31-routine/407), and in the entry-point, appended-text and entry-date hints (w31-routine/410, entry-point-delete-parity, directive-text-parity, source-slice-parity)",
  createLedgerFile:
    "the GraphQL mutation, named beside the MCP and REST file writes in the revert-conflict hint (w31-routine/407) and the file-folder swap revert hint (w31-routine/463, revert-commit-parity.test.ts)",
  deleteLedgerFile:
    "the GraphQL mutation, named beside the MCP and REST file writes in the revert-conflict hint (w31-routine/407) and the file-folder swap revert hint (w31-routine/463, revert-commit-parity.test.ts)",
  getLedgerDirContent:
    "the GraphQL query, named beside the MCP and REST listings in the directory-rename hint (w31-routine/408, rename-parity.test.ts) and the directory-not-a-file hint (w31-routine/410, file-read-directory-parity.test.ts)",
  getLedgerFile:
    "the GraphQL query, named beside the MCP and REST reads in the file-sha conflict hint (w31-routine/405, write-conflict-parity.test.ts), the revert-conflict hint (w31-routine/407), and the blob-sha and file-not-a-directory hints (w31-routine/410, file-blob-sha-parity, directory-listing-parity)",
  bulkEntries:
    "the GraphQL mutation, named beside MCP `addLedgerEntries` and REST `POST .../entries` in the multi-line-string append hint (w31-routine/410, directive-text-parity.test.ts)",
  getLedgerEntryContext:
    "the GraphQL query, named beside MCP `getEntryContext` and REST `GET .../entry-context` in the sha256sum hint (w31-routine/410, source-slice-parity.test.ts)",
  listCommits:
    "the GraphQL query, named beside the MCP resource and REST route in the root-or-merge revert hint (w31-routine/407, revert-commit-parity.test.ts) and the unknown-commit hint (w31-routine/408, commit-parity.test.ts)",
  getCommitDetails:
    "the GraphQL query, named beside the MCP resource and REST route in the file-folder swap revert hint, for what the commit removed (w31-routine/463, revert-commit-parity.test.ts)",
  listLedgerCollaborators:
    "the GraphQL query, named beside the MCP resource and REST route in the collaborator-permission NOT_FOUND hint (w31-routine/010, collaborator-parity.test.ts)",
  getPlaidItems:
    "the GraphQL query, named beside MCP `listBankConnections` and the REST listings in the bank NOT_FOUND hint (w31-routine/409, bank-item-read-parity.test.ts)",
  getPlaidAccountsForLedger:
    "the GraphQL query, named beside MCP `listBankConnections` and the REST listings in the bank NOT_FOUND hint (w31-routine/409, bank-item-read-parity.test.ts)",
  getLedgerJournal:
    "the GraphQL query, named beside MCP `listLedgerEntries` and REST `GET .../journal` in the already-imported hint (w31-routine/409, bank-submit-validation-parity.test.ts)",
  updateLedgerEntrySourceSlice:
    "the GraphQL mutation, named beside MCP `updateEntrySource` and REST `PUT .../entry-source` in the hint for a pending charge already imported (w31-routine/675, pending-charge-posts-parity.test.ts)",
  deletePlaidTransactions:
    "the GraphQL mutation, named beside MCP `discardStagedBankTransactions` and REST `DELETE .../bank-transactions` in the hint for a pending charge already imported (w31-routine/675, pending-charge-posts-parity.test.ts)",
  pendingTransactionId:
    "a key of the staged rows on every surface, which no tool schema publishes, named in the hint of an import whose duplicate check got no answer (w31-routine/675, pending-charge-posts-parity.test.ts)",
  submitPlaidTransactionsToLedger:
    "the GraphQL mutation, named beside MCP `importStagedBankTransactions` and REST `POST .../bank-transactions/submit` in the hint for a staged row that looks like an entry (w31-routine/779, bank-connected-anew-parity.integration.test.ts)",
  possibleDuplicates:
    "a key of the refusal that carries that hint, on every surface, which no tool schema publishes (w31-routine/779, bank-connected-anew-parity.integration.test.ts)",
  editLedgerFiles:
    "the in-product agent's file tool, which MCP does not publish, named in the agent's own wording of shared hints that only its tools send (w31-routine/484, agent-tool-names.test.ts)",
  receipt_base_folder:
    "a ledger option, not an operation, named in the refusal of a receipt folder outside the ledger (w31-routine/153); read once entry-file-resolver.ts held a hint constant (w31-routine/484)",
  asOf: "a key of the overview and balance-sheet summaries, resource bodies that no schema publishes, named in their descriptions, which report-summaries.ts holds (w31-routine/813, overview-as-of-parity.test.ts)",
  netWorth:
    "a key of the overview summary, a resource body that no schema publishes, named in its description beside `asOf` (w31-routine/813, overview-as-of-parity.test.ts)",
};

/** Docs that name GraphQL operations next to their MCP counterparts. */
const ALLOWED_DOC_NAMES: Record<string, string> = {
  createLedgerFile:
    "the GraphQL mutation, cited as a twin whose result carries `commit` (w23-routine/m42)",
  updateLedgerFile:
    "the GraphQL mutation, cited as a twin whose result carries `commit` (w23-routine/m42)",
  deleteLedgerFile: "the GraphQL mutation, cited beside REST DELETE",
  getLedgerFile: "the GraphQL query, cited for its exact-bytes behavior",
  queryShell: "the GraphQL query that shares the BQL producer",
  renameLedgerAccount:
    "the GraphQL mutation, cited beside REST as renameAccount's twin (w1/m43)",
};

/** Verbs every MCP tool name starts with. */
const TOOL_VERB =
  /^(list|get|read|run|add|append|create|update|delete|set|remove|rename|sync|import|discard|reconcile|unlink|parse|generate|insert|check|leave|star|unstar|search|link|edit|manage|query|fetch|find)[A-Z]/;

type Corpus = {
  vocabulary: Set<string>;
  published: Record<string, string>;
};

async function load(): Promise<Corpus> {
  const ctx = {
    identity: {
      userId: "usr_1",
      method: "oauth",
      scopes: new Set(["ledger.read"]),
      tokenId: "tok_1",
    },
  } as unknown as McpRequestContext;
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = assembleMcpRegistry(ctx, config);
  await server.connect(serverTransport);
  const client = new Client({ name: "refs", version: "1.0.0" });
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    const { prompts } = await client.listPrompts();
    const vocabulary = new Set<string>();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      for (const [key, value] of Object.entries(node)) {
        if (key === "properties" && value && typeof value === "object") {
          Object.keys(value).forEach((name) => vocabulary.add(name));
        }
        if (key === "enum" && Array.isArray(value)) {
          value.forEach(
            (entry) => typeof entry === "string" && vocabulary.add(entry),
          );
        }
        walk(value);
      }
    };
    for (const tool of tools) {
      vocabulary.add(tool.name);
      walk(tool.inputSchema);
      walk(tool.outputSchema);
    }
    for (const prompt of prompts) {
      vocabulary.add(prompt.name);
      prompt.arguments?.forEach((arg) => vocabulary.add(arg.name));
    }
    // A template's query variables are its published parameters: the
    // account journal's hint names `with_children` (w31-routine/426).
    const { resourceTemplates } = await client.listResourceTemplates();
    for (const template of resourceTemplates)
      for (const [, names] of template.uriTemplate.matchAll(/\{\?([^}]+)\}/g))
        names.split(",").forEach((name) => vocabulary.add(name));
    const playbooks = await Promise.all(
      prompts.map(async (prompt) => {
        const got = await client.getPrompt({ name: prompt.name });
        return got.messages
          .map((m) => (m.content.type === "text" ? m.content.text : ""))
          .join("\n");
      }),
    );
    return {
      vocabulary,
      published: {
        "tool descriptions": tools.map((t) => t.description ?? "").join("\n"),
        "server instructions": client.getInstructions() ?? "",
        "prompt descriptions": prompts
          .map((p) => p.description ?? "")
          .join("\n"),
        "prompt playbooks": playbooks.join("\n"),
      },
    };
  } finally {
    await client.close();
    await server.close();
  }
}

const tokens = (text: string, pattern: RegExp): string[] => [
  ...new Set([...text.matchAll(pattern)].map((m) => m[1])),
];

/** The docs an agent follows: connection through tool reference, minus history. */
function agentDocs(): string {
  const start = DOC.indexOf("## Connect a client");
  const end = DOC.indexOf("\n## Resources");
  let section = DOC.slice(start, end);
  // The renames section names the retired spellings on purpose.
  const renamed = section.indexOf("### Tools renamed");
  if (renamed >= 0) {
    const next = section.indexOf("\n### ", renamed + 5);
    section =
      section.slice(0, renamed) + (next >= 0 ? section.slice(next) : "");
  }
  return section;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory())
      return name === "__tests__" ? [] : sourceFiles(full);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [full] : [];
  });
}

describe("names the MCP surface cites resolve to something it publishes (w23-routine/m33)", () => {
  let corpus: Corpus;
  beforeAll(async () => {
    corpus = await load();
  });

  it("every name in a tool description, the server instructions and prompt text exists", () => {
    const unknown = Object.entries(corpus.published).flatMap(([where, text]) =>
      tokens(text, CODE_SPAN)
        .filter(
          (name) =>
            !corpus.vocabulary.has(name) && !(name in ALLOWED_PUBLISHED),
        )
        .map((name) => `${name} (in ${where})`),
    );
    expect(unknown).toEqual([]);
  });

  it("every tool-shaped name in the docs an agent follows is a published tool", () => {
    const unknown = tokens(agentDocs(), CODE_SPAN)
      .filter((name) => TOOL_VERB.test(name))
      .filter((name) => !corpus.vocabulary.has(name))
      .filter((name) => !(name in ALLOWED_DOC_NAMES));
    expect(unknown).toEqual([]);
  });

  it("every name in a source hint exists, or is another surface's operation on purpose", () => {
    const unknown = new Map<string, string[]>();
    for (const file of [
      ...sourceFiles(path.join(SRC, "features")),
      ...sourceFiles(path.join(SRC, "shared")),
      // The ledger-service error mapping writes hints too (w31-routine/008).
      ...sourceFiles(path.join(SRC, "foundation")),
    ]) {
      let text = readFileSync(file, "utf8");
      if (!/hint/i.test(text)) continue;
      // Comments name implementation details, not what an agent is told.
      text = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      // Spans inside a double-quoted string, plus those escaped in a template.
      const literals = [...text.matchAll(/"[^"\n]*"/g)].map((m) => m[0]);
      for (const name of [
        ...tokens(text, ESCAPED_SPAN),
        ...literals.flatMap((literal) => tokens(literal, CODE_SPAN)),
      ]) {
        if (corpus.vocabulary.has(name) || name in ALLOWED_HINT_SOURCES)
          continue;
        unknown.set(name, [
          ...(unknown.get(name) ?? []),
          path.relative(SRC, file),
        ]);
      }
    }
    expect(Object.fromEntries(unknown)).toEqual({});
  });

  it("every allow-list entry is still needed, so the lists cannot rot", () => {
    const publishedText = Object.values(corpus.published).join("\n");
    const stalePublished = Object.keys(ALLOWED_PUBLISHED).filter(
      (name) => !publishedText.includes(`\`${name}\``),
    );
    const staleDocs = Object.keys(ALLOWED_DOC_NAMES).filter(
      (name) => !agentDocs().includes(`\`${name}\``),
    );
    expect({ stalePublished, staleDocs }).toEqual({
      stalePublished: [],
      staleDocs: [],
    });
  });
});
