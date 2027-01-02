import "reflect-metadata";
import { posix } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerReceiptMutationResolver } from "../../../resolvers/ledger-receipt-resolver";
import { LedgerMutationResolver } from "@/features/ledger/api/resolvers/ledger-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { createLedgerEntryWriter } from "@/features/ledger/service/ledger-entry-service";
import { FavaApiError } from "@/foundation/fava/api-client";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { formatError } from "@/server/graphql/format-error";
import {
  blobSha,
  createFakeLedger,
  type Snapshot,
} from "@/features/ai-agent/api/__tests__/fake-ledger";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

jest.mock(
  "@/foundation/redis/redis-idempotency",
  () =>
    jest.requireActual("@/foundation/redis/__tests__/fake-redis-idempotency")
      .fakeRedisIdempotency,
);

/**
 * w31-routine/430 — under `receipt_storage "git"` the receipt went in a commit
 * of its own and its entries in a second, and the insert answered only the
 * second. Reverting that commit, the documented undo, took the entries out
 * and left the receipt in the repository with nothing naming it.
 *
 * Here the insert and the revert are the real workflows over a fake
 * repository with a commit history (`fake-ledger.ts`), and its ledger
 * service's bulk route stands in for the real one's contract: the entries go
 * at the end of their file, which the same commit creates and includes when
 * it is new (w31-routine/789), as it creates the attachments, and a
 * `document` naming a file the commit's tree lacks, or an account closed by
 * its date, refuses the write. Each surface inserts and undoes through its
 * own adapters.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const caller: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const receiptObjectKey = "tmp/usr_alice/receipt.pdf";
const receiptBytes = Buffer.from("%PDF-1.4 fixture receipt");
const MAIN = [
  '2026-01-01 custom "beancountio-option" "receipt_storage" "git"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "2026-01-01 open Expenses:Closed USD",
  "2026-06-01 close Expenses:Closed",
  "",
].join("\n");
const START: Snapshot = { "main.bean": MAIN };
const input = (documentAccount = "Expenses:Food") => ({
  date: "2026-09-01",
  payee: "Café Fixture",
  description: "Team breakfast",
  postings: [
    { account: "Expenses:Food", amountNumber: "5.00", amountCurrency: "USD" },
    { account: "Assets:Cash", amountNumber: "-5.00", amountCurrency: "USD" },
  ],
  documentAccount,
});

type Surface = "rest" | "gql" | "mcp";
const surfaces: Surface[] = ["rest", "gql", "mcp"];
type Answer =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; code: string };

const envelope = (data: unknown) => ({ data: { success: true, data } });
const text = (base64: string) => Buffer.from(base64, "base64").toString();

type BulkRow = {
  type: string;
  item: Record<string, unknown> & { date: string };
  filename?: string;
};

/** An entry as the ledger service writes it, near enough for the checks. */
function rendered({ type, item }: BulkRow): string {
  const links = ((item.links as string[]) ?? []).map((l) => ` ^${l}`).join("");
  if (type === "document") {
    return `${item.date} document ${item.account} "${item.filename}"${links}`;
  }
  const postings = item.postings as {
    account: string;
    units: { number: string; currency: string };
  }[];
  return [
    `${item.date} * "${item.payee}" "${item.narration}"${links}`,
    ...postings.map(
      (p) => `  ${p.account}  ${p.units.number} ${p.units.currency}`,
    ),
  ].join("\n");
}

let receiptResolver: LedgerReceiptMutationResolver;
let ledgerResolver: LedgerMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [
      LedgerReceiptMutationResolver,
      LedgerMutationResolver,
      HealthResolver,
    ],
    container: {
      get: (target) =>
        target === LedgerReceiptMutationResolver
          ? receiptResolver
          : target === LedgerMutationResolver
            ? ledgerResolver
            : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

beforeEach(() => clearRateLimitShadows());

async function fixture(routing: Record<string, string> = {}) {
  const ledger = createFakeLedger([START]);
  const uploads = new Set([receiptObjectKey]);
  const publicClient = async () => {
    const client = await ledger.fava.getPublicApiClient();
    const commit = (
      files: { operation: string; path: string; content?: string | null }[],
      message: string,
    ) => client.ledgers.changeLedgerFiles("alice", "main", { files, message });
    return {
      ...client,
      reports: {
        ...client.reports,
        getLedgerBcioOptions: async () =>
          envelope({
            default_file: "main.bean",
            receipt_storage: "git",
            ...routing,
          }),
      },
      ledgers: {
        ...client.ledgers,
        // The single-file routes the receipt used to take a commit of its own.
        createLedgerFile: async (
          _o: string,
          _n: string,
          file: { path: string; content: string; message: string },
        ) => {
          await commit(
            [{ operation: "create", path: file.path, content: file.content }],
            file.message,
          );
          return envelope({ sha: blobSha(text(file.content)) });
        },
        deleteLedgerFile: async (
          _o: string,
          _n: string,
          file: { path: string; message: string },
        ) => {
          await commit(
            [{ operation: "delete", path: file.path }],
            file.message,
          );
          return envelope({});
        },
      },
      entries: {
        addBulkEntries: async (
          _o: string,
          _n: string,
          body: {
            entries: BulkRow[];
            allowInvalid?: boolean;
            dryRun?: boolean;
            attachments?: { path: string; content: string }[];
          },
        ) => {
          const head = ledger.snapshot();
          const attachments = body.attachments ?? [];
          const tree = new Set([
            ...Object.keys(head),
            ...attachments.map(({ path }) => path),
          ]);
          const closed = [...MAIN.matchAll(/^(\S+) close (\S+)$/gm)];
          const errors = body.entries.flatMap((row) => {
            if (row.type !== "document") return [];
            const file = row.filename ?? "main.bean";
            const named = posix.join(
              posix.dirname(file),
              row.item.filename as string,
            );
            return [
              ...(tree.has(named)
                ? []
                : [`Document file not found: ${row.item.filename}`]),
              ...closed
                .filter(
                  ([, date, account]) =>
                    account === row.item.account && date <= row.item.date,
                )
                .map(([, , account]) => `Account ${account} is closed`),
            ];
          });
          if (errors.length > 0 && !body.allowInvalid) {
            const error = `adding these entries would introduce ${errors.length} new bean-check error: ${errors.join("; ")}`;
            throw new FavaApiError(error, 400, {
              error,
              code: "NEW_LEDGER_ERRORS",
              details: { count: errors.length, detail: errors.join("; ") },
            } as never);
          }
          const verdict = {
            errors_before: 0,
            errors_after: errors.length,
            new_errors: errors.map((message) => ({ message })),
          };
          if (body.dryRun) {
            return envelope({
              entry_hashes: [],
              included_files: [],
              preview: [],
              ...verdict,
            });
          }
          const byFile = new Map<string, string[]>();
          for (const row of body.entries) {
            const file = row.filename ?? "main.bean";
            byFile.set(file, [...(byFile.get(file) ?? []), rendered(row)]);
          }
          const included = [...byFile.keys()].filter((path) => !head[path]);
          if (included.length > 0) {
            byFile.set("main.bean", [
              ...included.map((path) => `include "${path}"`),
              ...(byFile.get("main.bean") ?? []),
            ]);
          }
          await commit(
            [
              ...[...byFile].map(([path, blocks]) => ({
                operation: path in head ? "update" : "create",
                path,
                content: Buffer.from(
                  `${head[path] ?? ""}\n${blocks.join("\n\n")}\n`,
                ).toString("base64"),
              })),
              ...attachments.map(({ path, content }) => ({
                operation: "create",
                path,
                content,
              })),
            ],
            `Add ${body.entries.length} entries`,
          );
          return envelope({
            entry_hashes: body.entries.map((_, index) => `hash-${index}`),
            included_files: included,
            commit: ledger.shas().at(-1),
            ...verdict,
          });
        },
      },
    };
  };
  const fava = { ...ledger.fava, getPublicApiClient: publicClient };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: caller.userId, ledger_username: "alice" }),
    },
  };
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      {} as never,
      models as never,
      {} as never,
      fava as never,
    ),
  );
  const receiptWorkflow = new LedgerReceiptWorkflow(
    fava as never,
    {
      // The size the store holds, checked against the cap before the download.
      getObjectMetadata: async () => ({
        contentType: "application/pdf",
        contentLength: receiptBytes.length,
      }),
      generateDownloadUrl: async (key: string) => ({
        downloadUrl: uploads.has(key)
          ? `data:application/pdf;base64,${receiptBytes.toString("base64")}`
          : "data:,",
      }),
      deleteTempAsset: async (key: string) => {
        uploads.delete(key);
      },
    } as never,
    createLedgerEntryWriter(fava as never),
    { dashboard: { url: "https://dash.example" } } as never,
    authorization,
  );
  const ledgerData = { getErrors: jest.fn(async () => ledger.errors()) };
  const ledgerWorkflow = new LedgerWorkflow(
    fava as never,
    ledger.giteaClientFactory as never,
    {} as never,
    {} as never,
    ledgerData as never,
    {} as never,
    {} as never,
    config,
    authorization,
  );
  receiptResolver = new LedgerReceiptMutationResolver(receiptWorkflow);
  ledgerResolver = new LedgerMutationResolver(ledgerWorkflow);
  const rest = await startV1TestServer(
    {
      workflows: { ledgerReceipt: receiptWorkflow, ledger: ledgerWorkflow },
      services: { ledgerData },
    } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      ledgerReceiptWorkflow: receiptWorkflow,
      ledgerWorkflow,
      services: { ledgerData },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "receipt-single-commit", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const restCall = async (path: string, body: unknown): Promise<Answer> => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const json = await response.json();
    return response.status === 200
      ? { ok: true, result: json }
      : { ok: false, code: json.error.code };
  };
  const gqlCall = async (
    source: string,
    variableValues: Record<string, unknown>,
    field: string,
  ): Promise<Answer> => {
    const response = await graphql({
      schema,
      source,
      variableValues,
      contextValue: {
        identity: caller,
        getCurrentIdentity: () => caller,
        platform: "web",
      },
    });
    const error = response.errors?.[0];
    if (error) {
      const formatted = formatError(error.toJSON(), error);
      return { ok: false, code: formatted.extensions?.code as string };
    }
    return {
      ok: true,
      result: JSON.parse(JSON.stringify(response.data![field])),
    };
  };
  const mcpCall = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<Answer> => {
    const response = await client.callTool({ name, arguments: args });
    const content = response.structuredContent as {
      result?: Record<string, unknown>;
      error?: { code: string };
    };
    return response.isError
      ? { ok: false, code: content.error!.code }
      : { ok: true, result: content.result! };
  };

  return {
    ledger,
    uploads,
    insert: (surface: Surface, documentAccount?: string): Promise<Answer> => {
      const args = { receiptObjectKey, input: input(documentAccount) };
      if (surface === "rest") return restCall("import/insert-receipt", args);
      if (surface === "gql") {
        return gqlCall(
          'mutation($receiptObjectKey:String!,$input:InsertReceiptTransactionInput!) { insertReceiptTransaction(ledgerId:"alice/main",receiptObjectKey:$receiptObjectKey,input:$input) { success commit entryHashes } }',
          args,
          "insertReceiptTransaction",
        );
      }
      return mcpCall("insertReceiptTransaction", args);
    },
    revert: (surface: Surface, sha: string): Promise<Answer> => {
      if (surface === "rest") return restCall("revert-commit", { sha });
      if (surface === "gql") {
        return gqlCall(
          'mutation($sha:String!) { revertLedgerCommit(ledgerId:"alice/main",sha:$sha) { sha files { path change } commit valid } }',
          { sha },
          "revertLedgerCommit",
        );
      }
      return mcpCall("revertCommit", { sha });
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

/** A write's result, failing the test when the write was refused. */
function succeeded(answer: Answer): Record<string, unknown> {
  if (!answer.ok) throw new Error(`refused with ${answer.code}`);
  return answer.result;
}

describe.each(surfaces)("a git-stored receipt via %s", (surface) => {
  it("lands with its entries in one commit, which the answer names", async () => {
    const f = await fixture();
    try {
      const result = succeeded(await f.insert(surface));
      // One commit beyond the start, and it is the one the answer names.
      expect(f.ledger.shas()).toEqual(["c0", "c1"]);
      expect(result.commit).toBe("c1");

      const head = f.ledger.snapshot();
      const [receipt] = Object.keys(head).filter((p) => p !== "main.bean");
      expect(receipt).toMatch(
        /^documents\/2026-09-01-caf-fixture-[^./]+\.pdf$/,
      );
      expect(head[receipt]).toBe(receiptBytes.toString());
      expect(head["main.bean"]).toContain(
        `2026-09-01 document Expenses:Food "${receipt}"`,
      );
      // MCP names both files the commit wrote; REST and GraphQL carry the
      // commit and the hashes, their existing fields.
      if (surface === "mcp") {
        expect(result.wrote).toEqual([
          { path: "main.bean" },
          { path: receipt },
        ]);
      }
      expect(result.entryHashes).toEqual(["hash-0", "hash-1"]);
      expect(f.uploads.has(receiptObjectKey)).toBe(false);
    } finally {
      await f.close();
    }
  });

  it("is undone whole by reverting that commit, receipt file included", async () => {
    const f = await fixture();
    try {
      const { commit } = succeeded(await f.insert(surface));
      const receipt = Object.keys(f.ledger.snapshot()).find(
        (p) => p !== "main.bean",
      )!;

      const result = succeeded(await f.revert(surface, commit as string));
      expect(result.files).toEqual([
        { path: receipt, change: "deleted" },
        { path: "main.bean", change: "updated" },
      ]);
      // Neither the entries nor the receipt remain, and the ledger checks clean.
      expect(f.ledger.snapshot()).toEqual(START);
      expect(f.ledger.errors()).toEqual([]);
      expect(f.ledger.shas()).toEqual(["c0", "c1", "c2"]);
    } finally {
      await f.close();
    }
  });

  it("is undone whole when its entries start new files", async () => {
    const f = await fixture({
      document_file: "docs/{year}.bean",
      transaction_file: "txns/{year}.bean",
    });
    try {
      const { commit } = succeeded(await f.insert(surface));
      expect(f.ledger.shas()).toEqual(["c0", commit]);
      const written = f.ledger.snapshot();
      expect(written["docs/2026.bean"]).toContain("document Expenses:Food");
      expect(written["txns/2026.bean"]).toContain("Team breakfast");

      succeeded(await f.revert(surface, commit as string));
      expect(f.ledger.snapshot()).toEqual(START);
    } finally {
      await f.close();
    }
  });

  it("commits nothing when the document directive is refused", async () => {
    const f = await fixture();
    try {
      // The transaction passes its check; the document is refused at the
      // commit, its account closed by the date.
      expect(await f.insert(surface, "Expenses:Closed")).toEqual({
        ok: false,
        code: "VALIDATION_FAILED",
      });
      expect(f.ledger.shas()).toEqual(["c0"]);
      expect(f.ledger.snapshot()).toEqual(START);
      // Kept for a retry (w31-routine/432).
      expect(f.uploads.has(receiptObjectKey)).toBe(true);
    } finally {
      await f.close();
    }
  });
});
