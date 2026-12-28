import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerReceiptMutationResolver } from "../../../resolvers/ledger-receipt-resolver";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import { createLedgerEntryWriter } from "@/features/ledger/service/ledger-entry-service";
import { FavaApiError } from "@/foundation/fava/api-client";
import { S3Client } from "@aws-sdk/client-s3";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import { formatError } from "@/server/graphql/format-error";
import {
  NewLedgerErrorsError,
  NotFoundError,
  UnbalancedTransactionError,
} from "@/shared/errors";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  TEMP_ASSET_NOT_FOUND_HINT,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import { fakeRedisIdempotencyState } from "@/foundation/redis/__tests__/fake-redis-idempotency";

jest.mock(
  "@/foundation/redis/redis-idempotency",
  () =>
    jest.requireActual("@/foundation/redis/__tests__/fake-redis-idempotency")
      .fakeRedisIdempotency,
);

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const receiptObjectKey = "tmp/usr_alice/receipt.pdf";
const receiptBytes = Buffer.from("%PDF-1.4 fixture receipt");
// Three postings on purpose: the operation contract carries an arbitrary
// posting list, wider than the two-posting chat-tool shape.
const input = {
  date: "2026-09-01",
  payee: "Café Fixture",
  description: "Team breakfast",
  postings: [
    { account: "Expenses:Food", amountNumber: "18.20", amountCurrency: "USD" },
    { account: "Expenses:Tips", amountNumber: "2.00", amountCurrency: "USD" },
    {
      account: "Liabilities:CreditCard",
      amountNumber: "-20.20",
      amountCurrency: "USD",
    },
  ],
  documentAccount: "Expenses:Food",
};
const writtenPostings = input.postings.map((p) => ({
  account: p.account,
  units: { number: p.amountNumber, currency: p.amountCurrency },
}));

let resolver: LedgerReceiptMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerReceiptMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerReceiptMutationResolver
          ? resolver
          : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

// Each case starts with a fresh write budget, so adding a case never pushes a
// later one over the limit.
beforeEach(() => clearRateLimitShadows());

async function fixture(
  caller = identity,
  promote: (params: {
    objectKey: string;
    scope?: string;
  }) => Promise<{ filename: string }> = async () => ({
    filename: "receipt.pdf",
  }),
  // Whether the upload holds an object: asked before the S3 commit, which
  // the promotion follows (w31-routine/433).
  exists: (objectKey: string) => Promise<unknown> = async () => ({}),
) {
  const state = { permission: "write", bcio: {} as Record<string, string> };
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const write = jest.fn(async () => ({ success: true }));
  const copy = jest.fn(promote);
  const head = jest.fn(exists);
  const deleteTemp = jest.fn(async () => undefined);
  const download = jest.fn(async () => ({
    downloadUrl: `data:application/pdf;base64,${receiptBytes.toString("base64")}`,
  }));
  const createFile = jest.fn(async () => envelope({ sha: "sha-receipt" }));
  const deleteFile = jest.fn(async () => envelope({}));
  const getBcioOptions = jest.fn(async () =>
    envelope({ default_file: "main.bean", ...state.bcio }),
  );
  const getErrors = jest.fn(async () => []);
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 42, private: true }) },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        collaborators: {
          getLedgerCollaboratorPermission: async () =>
            envelope({ permission: state.permission }),
        },
      },
    }),
    getPublicApiClient: async () => ({
      // The ledger always answers a default_file (main.bean unless set).
      reports: {
        getLedgerBcioOptions: getBcioOptions,
      },
      ledgers: { createLedgerFile: createFile, deleteLedgerFile: deleteFile },
    }),
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: caller.userId, ledger_username: "alice" }),
    },
  };
  const workflow = new LedgerReceiptWorkflow(
    fava as never,
    {
      generateDownloadUrl: download,
      getObjectMetadata: head,
      copyTempToPermanent: copy,
      deleteTempAsset: deleteTemp,
    } as never,
    { writeBulkEntries: write } as never,
    { dashboard: { url: "https://dash.example" } } as never,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        models as never,
        {} as never,
        fava as never,
      ),
    ),
  );
  resolver = new LedgerReceiptMutationResolver(workflow);
  const rest = await startV1TestServer(
    { workflows: { ledgerReceipt: workflow } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      ledgerReceiptWorkflow: workflow,
      services: { ledgerData: { getErrors } },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "receipt-insert-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    client,
    state,
    write,
    copy,
    head,
    download,
    deleteTemp,
    createFile,
    deleteFile,
    getBcioOptions,
    getErrors,
    rest: (body: unknown = { receiptObjectKey, input }) =>
      fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/import/insert-receipt`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      ),
    gql: (
      vars: Record<string, unknown> = { receiptObjectKey, input },
      selection = "success",
      keyArg = "receiptObjectKey:$receiptObjectKey",
      keyVar = "$receiptObjectKey:String!",
    ) =>
      graphql({
        schema,
        source: `mutation($ledgerId:String!,${keyVar},$input:InsertReceiptTransactionInput!) { insertReceiptTransaction(ledgerId:$ledgerId,${keyArg},input:$input) { ${selection} } }`,
        variableValues: { ledgerId: "alice/main", ...vars },
        contextValue: { identity: caller, getCurrentIdentity: () => caller },
      }),
    mcp: (args: Record<string, unknown> = { receiptObjectKey, input }) =>
      client.callTool({
        name: "insertReceiptTransaction",
        arguments: {
          ...args,
          ...(caller.ledgerScope ? {} : { ledger: "alice/main" }),
        },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

/**
 * Each committing write's entries and the files its commit creates beside
 * them: under git storage, the receipt (w31-routine/430). Dry runs, the
 * checks before a commit, are left out.
 */
function commitsOf(write: jest.Mock) {
  return (write.mock.calls as unknown[][])
    .filter((call) => call[6] !== true)
    .map((call) => ({
      entries: call[3] as {
        type: string;
        entry: { links?: string[]; filename?: string; account?: string };
      }[],
      attachments:
        (call[7] as { attachments?: { path: string; content: string }[] })
          ?.attachments ?? [],
    }));
}

it.each([identity, { ...identity, ledgerScope: undefined }])(
  "promotes the receipt to S3 storage and writes the transaction with %j",
  async (caller) => {
    const f = await fixture(caller);
    try {
      const r = await f.rest();
      const g = await f.gql();
      const m = await f.mcp();
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ success: true, entryHashes: [] });
      expect(g.errors).toBeUndefined();
      expect(g.data!.insertReceiptTransaction).toEqual({ success: true });
      expect(m.isError).not.toBe(true);
      expect((m.structuredContent as { result: unknown }).result).toEqual({
        summary:
          "Inserted receipt transaction for Café Fixture on 2026-09-01. No new bean-check errors.",
        success: true,
        wrote: [],
        entryHashes: [],
        validation: {
          errorsBefore: 0,
          errorsAfter: 0,
          newErrors: [],
          valid: true,
        },
      });
      expect(f.copy).toHaveBeenCalledTimes(3);
      expect(f.copy).toHaveBeenCalledWith(
        expect.objectContaining({
          objectKey: receiptObjectKey,
          scope: "repo_42",
        }),
      );
      // Each surface checks the entry (a dry run), finds the upload, writes
      // the entry, and only then promotes the receipt it names
      // (w23-routine/058, w31-routine/433).
      expect(f.write).toHaveBeenCalledTimes(6);
      const checks = f.write.mock.calls.filter(
        (call) => (call as unknown[])[6] === true,
      );
      expect(checks).toHaveLength(3);
      expect(f.head).toHaveBeenCalledTimes(3);
      expect(f.head).toHaveBeenCalledWith(receiptObjectKey);
      const commits = f.write.mock.invocationCallOrder.filter(
        (_order, i) => (f.write.mock.calls[i] as unknown[])[6] !== true,
      );
      f.copy.mock.invocationCallOrder.forEach((copied, i) => {
        expect(f.head.mock.invocationCallOrder[i]).toBeLessThan(commits[i]!);
        expect(commits[i]).toBeLessThan(copied);
      });
      expect(f.write).toHaveBeenCalledWith(
        "usr_alice",
        "alice",
        "main",
        [
          {
            type: "transaction",
            entry: {
              date: input.date,
              flag: "*",
              payee: input.payee,
              narration: input.description,
              postings: writtenPostings,
              // The name the upload key gives its permanent copy.
              meta: {
                receipt:
                  "https://dash.example/ledger_assets/42/static/receipt.pdf",
              },
            },
          },
        ],
        "web",
        false,
        false,
        {},
      );
      expect(f.deleteTemp).toHaveBeenCalledTimes(3);
      expect(f.deleteTemp).toHaveBeenCalledWith(receiptObjectKey);
      expect(f.createFile).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it("stores the receipt in git with a linked document when configured", async () => {
  const f = await fixture();
  f.state.bcio = { receipt_storage: "git", receipt_base_folder: "receipts" };
  try {
    expect((await f.rest()).status).toBe(200);
    expect((await f.gql()).errors).toBeUndefined();
    expect((await f.mcp()).isError).not.toBe(true);
    // The receipt rides in the entries' commit, never a commit of its own
    // (w31-routine/430).
    expect(f.createFile).not.toHaveBeenCalled();
    // A dry run of the transaction precedes each stored receipt (w23-routine/058).
    expect(f.write).toHaveBeenCalledTimes(6);
    const writes = f.write.mock.calls.filter(
      (call) => (call as unknown[])[6] !== true,
    );
    const commits = commitsOf(f.write);
    for (let call = 0; call < 3; call += 1) {
      const { entries, attachments } = commits[call];
      expect(attachments).toHaveLength(1);
      const [file] = attachments;
      expect(file.path).toMatch(
        /^receipts\/2026-09-01-caf-fixture-[^./]+\.pdf$/,
      );
      expect(file.content).toBe(receiptBytes.toString("base64"));
      const [userId, wOwner, wName, , platform, allowInvalid, dryRun] = writes[
        call
      ] as unknown[];
      expect([userId, wOwner, wName, platform, allowInvalid, dryRun]).toEqual([
        "usr_alice",
        "alice",
        "main",
        "web",
        false,
        false,
      ]);
      expect(entries).toHaveLength(2);
      const [document, transaction] = entries;
      expect(document.type).toBe("document");
      expect(document.entry).toEqual({
        date: input.date,
        account: input.documentAccount,
        filename: file.path,
        links: transaction.entry.links,
      });
      expect(transaction.type).toBe("transaction");
      expect(transaction.entry.links).toHaveLength(1);
      expect(transaction.entry.links![0]).toMatch(/^rcpt_/);
      expect(file.path).toContain(
        transaction.entry.links![0].replace("rcpt_", ""),
      );
    }
    expect(f.copy).not.toHaveBeenCalled();
    // The committed insert consumes its upload, as S3 storage's does
    // (w31-routine/432).
    expect(f.deleteTemp).toHaveBeenCalledTimes(3);
    expect(f.deleteTemp).toHaveBeenCalledWith(receiptObjectKey);
  } finally {
    await f.close();
  }
});

// w31-routine/019: the document directive is routed to document_file (else
// default_file), and Beancount resolves its path from that file's directory.
// A repo-root path written into a subdirectory file named a missing file, so
// every insert was refused. The stored path stays repo-root-relative.
it.each<[Record<string, string>, string]>([
  [{ document_file: "books/docs.bean" }, "../documents/"],
  [{ document_file: "books/{year}/docs.bean" }, "../../documents/"],
  [{ default_file: "ledger/main.bean" }, "../documents/"],
  [{ document_file: "docs.bean" }, "documents/"],
  [
    { document_file: "receipts/docs.bean", receipt_base_folder: "receipts" },
    "",
  ],
])(
  "writes the document path from the file it is routed to (%j)",
  async (routing, prefix) => {
    const f = await fixture();
    f.state.bcio = { receipt_storage: "git", ...routing };
    try {
      expect((await f.rest()).status).toBe(200);
      expect((await f.gql()).errors).toBeUndefined();
      expect((await f.mcp()).isError).not.toBe(true);
      const commits = commitsOf(f.write);
      expect(commits).toHaveLength(3);
      for (const {
        entries: [document],
        attachments: [stored],
      } of commits) {
        const folder = routing.receipt_base_folder ?? "documents";
        expect(stored.path).toMatch(
          new RegExp(`^${folder}/2026-09-01-caf-fixture-[^./]+\\.pdf$`),
        );
        expect(document.type).toBe("document");
        expect(document.entry.filename).toBe(
          prefix + stored.path.slice(folder.length + 1),
        );
      }
    } finally {
      await f.close();
    }
  },
);

// w31-routine/153: `receipt_base_folder` is a folder from the ledger root, read the
// way a routing option is (w31-routine/152). Used as written, `./receipts` and
// `receipts/` built `./receipts/…` and `receipts//…`, which the ledger
// refuses to store, so every insert failed as an outage after its check.
describe("receipt_base_folder written with ./ or a trailing /", () => {
  it.each<[Record<string, string>, string, string]>([
    [{ receipt_base_folder: "./receipts" }, "receipts/", "receipts/"],
    [{ receipt_base_folder: "receipts/" }, "receipts/", "receipts/"],
    [
      { receipt_base_folder: ".//receipts/2026/" },
      "receipts/2026/",
      "receipts/2026/",
    ],
    [
      { receipt_base_folder: "./receipts", document_file: "books/docs.bean" },
      "receipts/",
      "../receipts/",
    ],
    [{ receipt_base_folder: "./" }, "", ""],
  ])(
    "stores the receipt in the folder Beancount reads (%j)",
    async (routing, folder, documentPrefix) => {
      const f = await fixture();
      f.state.bcio = { receipt_storage: "git", ...routing };
      try {
        expect((await f.rest()).status).toBe(200);
        expect((await f.gql()).errors).toBeUndefined();
        expect((await f.mcp()).isError).not.toBe(true);
        const commits = commitsOf(f.write);
        expect(commits).toHaveLength(3);
        for (const {
          entries: [document],
          attachments: [stored],
        } of commits) {
          expect(stored.path).toMatch(
            new RegExp(`^${folder}2026-09-01-caf-fixture-[^./]+\\.pdf$`),
          );
          expect(document.type).toBe("document");
          expect(document.entry.filename).toBe(
            documentPrefix + stored.path.slice(folder.length),
          );
        }
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    ["../x", '"../x", which is outside the ledger'],
    ["./receipts/../../x", '("./receipts/../../x") stores receipts in "../x"'],
    ["/receipts", '"/receipts", which is outside the ledger'],
    ["receipts/.git", "is inside .git"],
    ["receipts:2026", "which Windows cannot store"],
  ])(
    "refuses %j on REST, GraphQL and MCP, naming the option, before any effect",
    async (folder, quoted) => {
      const f = await fixture();
      f.state.bcio = { receipt_storage: "git", receipt_base_folder: folder };
      try {
        const r = await f.rest();
        expect(r.status).toBe(400);
        const rest = (await r.json()) as {
          error: {
            code: string;
            message: string;
            metadata?: { field?: string; hint?: string };
          };
        };
        const g = await f.gql();
        expect(g.errors).toHaveLength(1);
        const gql = formatError(g.errors![0].toJSON(), g.errors![0]) as {
          message: string;
          extensions: { code: string; field?: string; hint?: string };
        };
        const m = await f.mcp();
        expect(m.isError).toBe(true);
        const mcp = (
          m.structuredContent as {
            error: {
              code: string;
              message: string;
              field?: string;
              hint?: string;
            };
          }
        ).error;
        for (const refused of [
          {
            code: rest.error.code,
            message: rest.error.message,
            field: rest.error.metadata?.field,
            hint: rest.error.metadata?.hint,
          },
          {
            code: gql.extensions.code,
            message: gql.message,
            field: gql.extensions.field,
            hint: gql.extensions.hint,
          },
          mcp,
        ]) {
          expect(refused.code).toBe("BAD_USER_INPUT");
          expect(refused.message).toContain(
            "The ledger's `receipt_base_folder` option",
          );
          expect(refused.message).toContain(quoted);
          expect(refused.field).toBeUndefined();
          expect(refused.hint).toContain(
            'custom "beancountio-option" "receipt_base_folder"',
          );
          expect(refused.hint).not.toContain("named argument");
        }
        expect(f.write).not.toHaveBeenCalled();
        expect(f.download).not.toHaveBeenCalled();
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.copy).not.toHaveBeenCalled();
        expect(f.deleteTemp).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

// w31-routine/431: git storage kept a receipt's extension only for six image
// and PDF types, so an iPhone's `.heic` or a saved `.eml` was committed with
// no type, where S3 storage keeps the upload's filename. The upload is read
// through its presigned GET, which answers the type it was stored with.
describe("the extension a stored receipt keeps", () => {
  const store = "https://temp-store.test/";
  const realFetch = globalThis.fetch;
  /** Serve each upload's bytes with the type it was stored as. */
  function serveUploadsAs(contentType: string) {
    jest.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
      String(url).startsWith(store)
        ? new Response(receiptBytes, {
            headers: { "content-type": contentType },
          })
        : realFetch(url, init),
    );
  }
  afterEach(() => jest.restoreAllMocks());

  it.each<[string, string, string]>([
    // The key's own extension, as the upload URL allowed it.
    ["tmp/usr_alice/2026-12-10-r3.heic", "image/heic", ".heic"],
    ["tmp/usr_alice/2026-12-10-r3.txt", "text/plain", ".txt"],
    ["tmp/usr_alice/2026-12-10-r3.eml", "message/rfc822", ".eml"],
    ["tmp/usr_alice/2026-12-10-r3.tif", "binary/octet-stream", ".tif"],
    ["tmp/usr_alice/2026-12-10-r3.PDF", "application/pdf", ".pdf"],
    ["tmp/usr_alice/2026-12-10-r3.HEIC", "image/heic", ".heic"],
    // No extension: the one its stored type names, read by its essence.
    ["tmp/usr_alice/2026-12-10-r3", "application/pdf", ".pdf"],
    ["tmp/usr_alice/2026-12-10-r3", "Image/HEIC; name=r3", ".heic"],
    ["tmp/usr_alice/2026-12-10-r3", "message/rfc822", ".eml"],
    // Neither names one.
    ["tmp/usr_alice/2026-12-10-r3", "binary/octet-stream", ""],
  ])(
    "stores %s uploaded as %s under git with the extension %j on every surface",
    async (key, contentType, extension) => {
      serveUploadsAs(contentType);
      const f = await fixture();
      f.state.bcio = { receipt_storage: "git" };
      f.download.mockImplementation(async () => ({
        downloadUrl: `${store}${key}`,
      }));
      try {
        const args = { receiptObjectKey: key, input };
        expect((await f.rest(args)).status).toBe(200);
        expect((await f.gql(args)).errors).toBeUndefined();
        expect((await f.mcp(args)).isError).not.toBe(true);
        const commits = commitsOf(f.write);
        expect(commits).toHaveLength(3);
        const name = new RegExp(
          `^documents/2026-09-01-caf-fixture-[^./]+${extension.replace(".", "\\.")}$`,
        );
        for (const {
          entries: [document],
          attachments: [stored],
        } of commits) {
          expect(stored.path).toMatch(name);
          expect(stored.content).toBe(receiptBytes.toString("base64"));
          // The directive names the file by the name it was stored under.
          expect(document.entry.filename).toBe(stored.path);
        }
      } finally {
        await f.close();
      }
    },
  );

  it.each(["heic", "txt", "eml", "html"])(
    "promotes a .%s upload under S3 storage with its extension on every surface",
    async (extension) => {
      const send = jest
        .spyOn(S3Client.prototype, "send")
        .mockResolvedValue({} as never);
      const storage = new AssetStorageService(
        {
          region: "us-east-1",
          bucket: "fixture",
          accessKeyId: "fixture",
          secretAccessKey: "fixture",
          endpoint: "",
          uploadUrlExpiration: 300,
          downloadUrlExpiration: 600,
        },
        {} as never,
        { tempAssetMaxBytes: 20 * 1024 * 1024 },
      );
      const f = await fixture(
        identity,
        (params) => storage.copyTempToPermanent(params),
        (key) => storage.getObjectMetadata(key),
      );
      try {
        const key = `tmp/usr_alice/2026-12-10-r3.${extension}`;
        const args = { receiptObjectKey: key, input };
        expect((await f.rest(args)).status).toBe(200);
        expect((await f.gql(args)).errors).toBeUndefined();
        expect((await f.mcp(args)).isError).not.toBe(true);
        const receipts = (f.write.mock.calls as unknown[][])
          .filter((call) => call[6] !== true)
          .map(
            (call) =>
              (call[3] as { entry: { meta: { receipt: string } } }[])[0].entry
                .meta.receipt,
          );
        expect(receipts).toEqual(
          Array(3).fill(
            `https://dash.example/ledger_assets/42/static/2026-12-10-r3.${extension}`,
          ),
        );
      } finally {
        await f.close();
        send.mockRestore();
      }
    },
  );
});

// w23-routine/083: the result named neither the file nor the hash, so an agent had
// to list-and-guess its own entry. The bulk write already resolves both;
// the surfaces below must carry them.
describe("written file and entry hashes", () => {
  // Dry runs resolve nothing; commits resolve the bulk result's files and
  // hashes — so the assertions below pin the commit's values, not the
  // check's.
  const resolvingWrite = (files: string[], entryHashes: string[]) =>
    jest.fn(async (...call: unknown[]) =>
      call[6] === true
        ? { success: true }
        : { success: true, files, entryHashes },
    );

  it("reports the S3 commit's file and hash on every surface", async () => {
    const f = await fixture();
    f.write.mockImplementation(
      resolvingWrite(["2026.bean"], ["tx-hash"]) as never,
    );
    try {
      const r = await f.rest();
      expect(await r.json()).toEqual({
        success: true,
        entryHashes: ["tx-hash"],
      });
      const g = await f.gql(undefined, "success entryHashes");
      expect(g.errors).toBeUndefined();
      expect(g.data!.insertReceiptTransaction).toEqual({
        success: true,
        entryHashes: ["tx-hash"],
      });
      const m = await f.mcp();
      expect(m.isError).not.toBe(true);
      expect((m.structuredContent as { result: unknown }).result).toEqual({
        summary:
          "Inserted receipt transaction for Café Fixture on 2026-09-01. No new bean-check errors.",
        success: true,
        wrote: [{ path: "2026.bean" }],
        entryHashes: ["tx-hash"],
        validation: {
          errorsBefore: 0,
          errorsAfter: 0,
          newErrors: [],
          valid: true,
        },
      });
    } finally {
      await f.close();
    }
  });

  // w23-routine/m42: the sha the entries' commit made, to undo the insert.
  it("reports the commit the entries landed in on every surface", async () => {
    const f = await fixture();
    f.write.mockImplementation(
      jest.fn(async () => ({
        success: true,
        files: ["2026.bean"],
        entryHashes: ["tx-hash"],
        commit: "abc123def",
      })) as never,
    );
    try {
      expect(await (await f.rest()).json()).toMatchObject({
        commit: "abc123def",
      });
      const g = await f.gql(undefined, "success commit");
      expect(g.errors).toBeUndefined();
      expect(g.data!.insertReceiptTransaction).toEqual({
        success: true,
        commit: "abc123def",
      });
      const m = await f.mcp();
      expect(m.isError).not.toBe(true);
      expect((m.structuredContent as { result: unknown }).result).toMatchObject(
        { commit: "abc123def" },
      );
    } finally {
      await f.close();
    }
  });

  it("reports the git commit's document and transaction hashes in request order", async () => {
    const f = await fixture();
    f.state.bcio = { receipt_storage: "git" };
    f.write.mockImplementation(
      resolvingWrite(["main.bean"], ["doc-hash", "tx-hash"]) as never,
    );
    try {
      const r = await f.rest();
      expect(await r.json()).toEqual({
        success: true,
        entryHashes: ["doc-hash", "tx-hash"],
      });
      const m = await f.mcp();
      expect((m.structuredContent as { result: unknown }).result).toEqual(
        expect.objectContaining({
          wrote: [{ path: "main.bean" }],
          entryHashes: ["doc-hash", "tx-hash"],
        }),
      );
    } finally {
      await f.close();
    }
  });

  it("answers empty files and hashes when the commit resolves neither", async () => {
    const f = await fixture();
    try {
      const r = await f.rest();
      expect(await r.json()).toEqual({ success: true, entryHashes: [] });
      const g = await f.gql(undefined, "success entryHashes");
      expect(g.data!.insertReceiptTransaction).toEqual({
        success: true,
        entryHashes: [],
      });
      const m = await f.mcp();
      expect((m.structuredContent as { result: unknown }).result).toEqual(
        expect.objectContaining({ wrote: [], entryHashes: [] }),
      );
    } finally {
      await f.close();
    }
  });
});

it.each([
  "tmp/usr_other/receipt.pdf",
  "assets/usr_alice/receipt.pdf",
  "tmp/usr_alice/../usr_other/receipt.pdf",
  "tmp/usr_alice/nested/receipt.pdf",
])("conceals unowned key %s as not found before any effect", async (key) => {
  const f = await fixture();
  const args = { receiptObjectKey: key, input };
  try {
    expect((await f.rest(args)).status).toBe(404);
    expect((await f.gql(args)).errors).toHaveLength(1);
    expect((await f.mcp(args)).isError).toBe(true);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.createFile).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w5/054: an empty key is a malformed request, not an ownership question.
it("refuses a blank receipt key as bad input on every surface, before any effect", async () => {
  const f = await fixture();
  const blank = { receiptObjectKey: "", input };
  try {
    const r = await f.rest(blank);
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: { code: "BAD_USER_INPUT" } });
    const g = await f.gql(blank);
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    const m = await f.mcp(blank);
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("refuses missing write capability before any effect", async () => {
  const f = await fixture({ ...identity, scopes: new Set(["ledger.read"]) });
  try {
    expect((await f.rest()).status).toBe(403);
    expect((await f.gql()).errors).toHaveLength(1);
    expect((await f.mcp()).isError).toBe(true);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("refuses a caller whose write relationship was revoked", async () => {
  const f = await fixture();
  f.state.permission = "read";
  try {
    expect((await f.rest()).status).toBe(403);
    expect((await f.gql()).errors).toHaveLength(1);
    expect((await f.mcp()).isError).toBe(true);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("refuses a different credential pin before any effect", async () => {
  const f = await fixture({ ...identity, ledgerScope: "other/books" });
  try {
    expect((await f.rest()).status).toBe(403);
    expect((await f.gql()).errors).toHaveLength(1);
    expect(
      (
        await f.client.callTool({
          name: "insertReceiptTransaction",
          arguments: { receiptObjectKey, input, ledger: "alice/main" },
        })
      ).isError,
    ).toBe(true);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w23-routine/058: a refused entry used to be found only after the receipt had been
// promoted or committed, leaving it behind on every retry.
it("refuses an entry before promoting the receipt, keeping the temporary asset", async () => {
  const f = await fixture();
  f.write.mockRejectedValue(new Error("fixture ledger write failed"));
  try {
    expect((await f.rest()).status).toBe(500);
    expect((await f.gql()).errors).toHaveLength(1);
    expect((await f.mcp()).isError).toBe(true);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("stores nothing in git when the entry is refused", async () => {
  const f = await fixture();
  f.state.bcio = { receipt_storage: "git" };
  f.write.mockRejectedValue(new Error("fixture ledger write failed"));
  try {
    expect((await f.rest()).status).toBe(500);
    expect(f.createFile).not.toHaveBeenCalled();
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("stores no receipt when the final write is refused", async () => {
  const f = await fixture();
  f.state.bcio = { receipt_storage: "git" };
  f.write.mockImplementation(async (...args: unknown[]) => {
    if (args[6] === true) return { success: true };
    throw new Error("fixture ledger write failed");
  });
  try {
    expect((await f.rest()).status).toBe(500);
    // The receipt was only ever part of the refused commit, so there is no
    // stored copy to take back out (w31-routine/430).
    expect(commitsOf(f.write)[0].attachments).toHaveLength(1);
    expect(f.createFile).not.toHaveBeenCalled();
    expect(f.deleteFile).not.toHaveBeenCalled();
    // Kept for a retry (w31-routine/432).
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w31-routine/433: the upload was promoted before the commit, so a refused
// commit left a permanent copy that no entry named.
it("promotes no S3 receipt when the final write is refused, on every surface", async () => {
  const f = await fixture();
  f.write.mockImplementation(async (...args: unknown[]) => {
    if (args[6] === true) return { success: true };
    throw new Error("fixture ledger write failed");
  });
  try {
    expect((await f.rest()).status).toBe(500);
    expect((await f.gql()).errors).toHaveLength(1);
    expect((await f.mcp()).isError).toBe(true);
    expect(commitsOf(f.write)).toHaveLength(3);
    expect(f.copy).not.toHaveBeenCalled();
    // Kept for a retry.
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("answers a committed S3 insert whose promotion fails, keeping the upload", async () => {
  const f = await fixture(identity, async () => {
    throw new Error("fixture storage outage");
  });
  try {
    // The entry committed, so the insert says so rather than inviting a
    // resend that would post it twice.
    expect((await f.rest()).status).toBe(200);
    expect((await f.gql()).errors).toBeUndefined();
    expect((await f.mcp()).isError).not.toBe(true);
    expect(commitsOf(f.write)).toHaveLength(3);
    // The upload is all that holds the receipt now.
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("rejects malformed input before any effect", async () => {
  const f = await fixture();
  try {
    expect(
      (await f.rest({ receiptObjectKey, input, extra: true })).status,
    ).toBe(400);
    expect(
      (
        await f.rest({
          receiptObjectKey,
          input: { ...input, postings: [{ account: "Expenses:Food" }] },
        })
      ).status,
    ).toBe(400);
    const missingDocument: Record<string, unknown> = { ...input };
    delete missingDocument.documentAccount;
    expect(
      (await f.rest({ receiptObjectKey, input: missingDocument })).status,
    ).toBe(400);
    const invalid = await f.mcp({
      receiptObjectKey,
      input: { ...input, postings: "not-a-list" },
    });
    expect(invalid.isError).toBe(true);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w23-routine/m11/t003: every key spelling works at every insert input.
it.each(["objectKey", "s3ObjectKey"])(
  "accepts the %s insert twin on every surface",
  async (twin) => {
    const f = await fixture();
    const args = { [twin]: receiptObjectKey, input };
    try {
      const r = await f.rest(args);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ success: true, entryHashes: [] });
      const g = await f.gql(
        { key: receiptObjectKey, input },
        "success",
        `${twin}:$key`,
        "$key:String!",
      );
      expect(g.errors).toBeUndefined();
      expect(g.data!.insertReceiptTransaction).toEqual({ success: true });
      const m = await f.mcp(args);
      expect(m.isError).not.toBe(true);
      expect(f.copy).toHaveBeenCalledTimes(3);
      expect(f.copy).toHaveBeenCalledWith(
        expect.objectContaining({
          objectKey: receiptObjectKey,
          scope: "repo_42",
        }),
      );
      expect(f.write).toHaveBeenCalledTimes(6);
      expect(f.deleteTemp).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
    }
  },
);

it("refuses two different insert keys as bad input on every surface", async () => {
  const f = await fixture();
  const other = "tmp/usr_alice/other.pdf";
  try {
    const r = await f.rest({
      receiptObjectKey,
      objectKey: other,
      input,
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const g = await f.gql(
      { receiptObjectKey, other, input },
      "success",
      "receiptObjectKey:$receiptObjectKey,s3ObjectKey:$other",
      "$receiptObjectKey:String!,$other:String!",
    );
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    const m = await f.mcp({
      receiptObjectKey,
      objectKey: other,
      input,
    });
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("refuses a missing insert key as bad input on every surface", async () => {
  const f = await fixture();
  try {
    const r = await f.rest({ input });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const g = await f.gql(
      { input },
      "success",
      "receiptObjectKey:$missing",
      "$missing:String",
    );
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    const m = await f.mcp({ input });
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

describe("requestId on receipt insertion", () => {
  beforeEach(() => fakeRedisIdempotencyState.reset());

  it.each(["rest", "gql", "mcp"] as const)(
    "promotes and posts once when a retry repeats the id via %s",
    async (surface) => {
      // The temporary receipt belongs to this caller, so it is the one writing.
      const f = await fixture();
      const send = () =>
        surface === "rest"
          ? f
              .rest({ receiptObjectKey, input, requestId: "rcpt-1" })
              .then(async (response) => ({
                ok: response.status === 200,
                body: await response.json(),
              }))
          : surface === "gql"
            ? f
                .gql(
                  { receiptObjectKey, input, requestId: "rcpt-1" },
                  "success",
                  "receiptObjectKey:$receiptObjectKey,requestId:$requestId",
                  "$receiptObjectKey:String!,$requestId:String",
                )
                .then((result) => ({
                  ok: !result.errors,
                  body: result.data?.insertReceiptTransaction,
                }))
            : f
                .mcp({ receiptObjectKey, input, requestId: "rcpt-1" })
                .then((result) => ({
                  ok: !result.isError,
                  body: (result.structuredContent as { result?: unknown })
                    ?.result,
                }));
      try {
        const first = await send();
        const retry = await send();

        expect(first.ok).toBe(true);
        expect(retry.ok).toBe(true);
        expect(retry.body).toEqual(first.body);
        expect(f.copy).toHaveBeenCalledTimes(1);
        expect(
          (f.write.mock.calls as unknown[][]).filter(
            (call) => call[6] !== true,
          ),
        ).toHaveLength(1);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/500: MCP insertReceiptTransaction relays the bulk write's
  // validation stored in the requestId record instead of re-reading getErrors,
  // so concurrent writes or later error-count drift cannot alter a replay.
  it.each(["s3", "git"] as const)(
    "replays the first commit's validation on MCP under %s storage without reading getErrors (w31-routine/500)",
    async (storage) => {
      const f = await fixture();
      f.state.bcio = storage === "git" ? { receipt_storage: "git" } : {};
      const projection = {
        errorsBefore: 2,
        errorsAfter: 2,
        newErrors: [],
        valid: true,
      };
      f.write.mockImplementation(
        jest.fn(async () => ({
          success: true,
          files: ["main.bean"],
          entryHashes: storage === "git" ? ["doc-1", "tx-1"] : ["tx-1"],
          commit: "rcpt-sha-1",
          validation: projection,
        })) as never,
      );
      f.getErrors
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            message: "Concurrent error from another write",
            source: { filename: "other.bean", lineno: 4 },
          },
        ] as never);
      try {
        const first = await f.mcp({
          receiptObjectKey,
          input,
          requestId: `rcpt-val-${storage}`,
        });
        const retry = await f.mcp({
          receiptObjectKey,
          input,
          requestId: `rcpt-val-${storage}`,
        });

        expect(first.isError).not.toBe(true);
        expect(retry.isError).not.toBe(true);
        const firstResult = (first.structuredContent as { result?: unknown })
          ?.result;
        const retryResult = (retry.structuredContent as { result?: unknown })
          ?.result;
        expect(retryResult).toEqual(firstResult);
        expect(retryResult).toMatchObject({
          commit: "rcpt-sha-1",
          summary:
            "Inserted receipt transaction for Café Fixture on 2026-09-01. No new bean-check errors.",
          validation: projection,
        });
        expect(f.getErrors).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses the repeat sent while the first insert runs with requestInProgress and its reasonCode via %s, then replays it (w31-routine/391)",
    async (surface) => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      // The first insert is still promoting the receipt when the repeat lands.
      const f = await fixture(identity, async () => {
        await held;
        return { filename: "receipt.pdf" };
      });
      const args = { receiptObjectKey, input, requestId: "rcpt-twin" };
      /** The code and CONFLICT fields, where each surface's client reads them. */
      const fields = (code: unknown, source?: Record<string, unknown>) => ({
        ok: false,
        code,
        ...(source?.requestInProgress !== undefined && {
          requestInProgress: source.requestInProgress,
        }),
        ...(source?.reasonCode !== undefined && {
          reasonCode: source.reasonCode,
        }),
      });
      const send = async () => {
        if (surface === "rest") {
          const response = await f.rest(args);
          if (response.status === 200) return { ok: true };
          const { error } = await response.json();
          return fields(error.code, error.metadata);
        }
        if (surface === "gql") {
          const result = await f.gql(
            args,
            "success",
            "receiptObjectKey:$receiptObjectKey,requestId:$requestId",
            "$receiptObjectKey:String!,$requestId:String",
          );
          if (!result.errors) return { ok: true };
          const extensions = formatError(
            result.errors[0].toJSON(),
            result.errors[0],
          ).extensions;
          return fields(extensions?.code, extensions);
        }
        const result = await f.mcp(args);
        const { error } = result.structuredContent as {
          error?: Record<string, unknown>;
        };
        return result.isError ? fields(error?.code, error) : { ok: true };
      };
      try {
        const pair = [send(), send()];
        expect(await Promise.race(pair)).toEqual({
          ok: false,
          code: "CONFLICT",
          requestInProgress: true,
          reasonCode: "REQUEST_IN_PROGRESS",
        });
        release();
        const settled = await Promise.all(pair);
        expect(settled.filter((outcome) => outcome.ok)).toHaveLength(1);
        expect(await send()).toEqual({ ok: true });
        expect(f.copy).toHaveBeenCalledTimes(1);
        // Posted once; the write's own dry-run check is not a post.
        expect(
          (f.write.mock.calls as unknown[][]).filter(
            (call) => call[6] !== true,
          ),
        ).toHaveLength(1);
      } finally {
        release();
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses a whitespace-only requestId via %s without touching Redis or promoting the receipt (w31-routine/044)",
    async (surface) => {
      const f = await fixture();
      try {
        for (const requestId of ["   ", "\t\n"]) {
          if (surface === "rest") {
            const response = await f.rest({
              receiptObjectKey,
              input,
              requestId,
            });
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({
              error: {
                code: "VALIDATION_FAILED",
                metadata: { field: "requestId" },
              },
            });
          } else if (surface === "gql") {
            const result = await f.gql(
              { receiptObjectKey, input, requestId },
              "success",
              "receiptObjectKey:$receiptObjectKey,requestId:$requestId",
              "$receiptObjectKey:String!,$requestId:String",
            );
            const gqlError = result.errors![0];
            expect(
              formatError(gqlError.toJSON(), gqlError).extensions,
            ).toMatchObject({
              code: "VALIDATION_FAILED",
              field: "requestId",
            });
          } else {
            const result = await f.mcp({ receiptObjectKey, input, requestId });
            expect(result.isError).toBe(true);
            expect(result.structuredContent).toMatchObject({
              ok: false,
              error: {
                code: "VALIDATION_FAILED",
                message: expect.stringContaining("requestId"),
              },
            });
          }
        }
        expect(fakeRedisIdempotencyState.records.size).toBe(0);
        expect(f.copy).not.toHaveBeenCalled();
        expect(f.write).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w1/190. After a receipt is inserted the S3 store promotes and deletes the
 * temp object, so a second insert with the same key and no requestId copied
 * from nothing: S3's NoSuchKey reached the caller as a 500 with "Retry once".
 */
it("answers a consumed receipt key as NOT_FOUND on REST, GraphQL and MCP without writing", async () => {
  const send = jest.spyOn(S3Client.prototype, "send").mockRejectedValue(
    Object.assign(new Error("NoSuchKey"), {
      name: "NoSuchKey",
      $metadata: { httpStatusCode: 404 },
    }) as never,
  );
  const storage = new AssetStorageService(
    {
      region: "us-east-1",
      bucket: "fixture",
      accessKeyId: "fixture",
      secretAccessKey: "fixture",
      endpoint: "",
      uploadUrlExpiration: 300,
      downloadUrlExpiration: 600,
    },
    {} as never,
    { tempAssetMaxBytes: 20 * 1024 * 1024 },
  );
  const f = await fixture(
    identity,
    (params) => storage.copyTempToPermanent(params),
    (key) => storage.getObjectMetadata(key),
  );
  try {
    // w31-routine/410: the same hint on every surface, naming each surface's
    // upload-URL request; it named `generateTempAssetUploadUrl` alone, which
    // REST has no operation called.
    const r = await f.rest();
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({
      error: {
        code: "NOT_FOUND",
        message: "Temporary asset not found",
        metadata: { hint: TEMP_ASSET_NOT_FOUND_HINT },
      },
    });
    expect(TEMP_ASSET_NOT_FOUND_HINT).toContain(
      "REST `POST /api-gateway/v1/temp-assets/upload-url`",
    );
    const g = await f.gql();
    const gqlError = g.errors![0];
    expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
      message: "Temporary asset not found",
      extensions: { code: "NOT_FOUND", hint: TEMP_ASSET_NOT_FOUND_HINT },
    });
    expect(TEMP_ASSET_NOT_FOUND_HINT).toContain(
      "MCP and GraphQL `generateTempAssetUploadUrl`",
    );
    const m = await f.mcp();
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "Temporary asset not found",
        hint: TEMP_ASSET_NOT_FOUND_HINT,
      },
    });
    // Each surface ran the entry pre-check only; nothing was committed.
    expect(f.write).toHaveBeenCalledTimes(3);
    for (const call of f.write.mock.calls as unknown[][])
      expect(call[6]).toBe(true);
    expect(f.deleteTemp).not.toHaveBeenCalled();
  } finally {
    await f.close();
    send.mockRestore();
  }
});

/**
 * w31-routine/432. Git storage committed the receipt but never deleted its
 * upload, so the same key inserted again: a second receipt file and a second
 * transaction, where S3 storage answers NOT_FOUND.
 */
describe("git storage consumes the temporary upload", () => {
  type Surface = "rest" | "gql" | "mcp";
  type Outcome =
    | { ok: true; body: unknown }
    | { ok: false; error: { code: string; message: string; hint?: string } };
  const surfaces: Surface[] = ["rest", "gql", "mcp"];
  const gone = "https://temp-store.test/";
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    fakeRedisIdempotencyState.reset();
    // A deleted upload's presigned GET answers 404, as the object store's does.
    jest
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) =>
        String(url).startsWith(gone)
          ? new Response("NoSuchKey", { status: 404 })
          : realFetch(url, init),
      );
  });
  afterEach(() => jest.restoreAllMocks());

  /** A git-storage fixture whose upload is readable until it is deleted. */
  async function gitFixture() {
    const f = await fixture();
    f.state.bcio = { receipt_storage: "git" };
    const uploads = new Set([receiptObjectKey]);
    f.deleteTemp.mockImplementation(async (...args: unknown[]) => {
      uploads.delete(args[0] as string);
      return undefined;
    });
    f.download.mockImplementation(async (...args: unknown[]) => {
      const key = args[0] as string;
      return {
        downloadUrl: uploads.has(key)
          ? `data:application/pdf;base64,${receiptBytes.toString("base64")}`
          : `${gone}${key}`,
      };
    });
    const committedWrites = () =>
      (f.write.mock.calls as unknown[][]).filter((call) => call[6] !== true);
    return { ...f, uploads, committedWrites };
  }

  async function insertVia(
    f: Awaited<ReturnType<typeof fixture>>,
    surface: Surface,
    requestId?: string,
  ): Promise<Outcome> {
    const args = { receiptObjectKey, input, ...(requestId && { requestId }) };
    if (surface === "rest") {
      const response = await f.rest(args);
      const json = await response.json();
      if (response.status === 200) return { ok: true, body: json };
      const { code, message, metadata } = json.error;
      return { ok: false, error: { code, message, hint: metadata?.hint } };
    }
    if (surface === "gql") {
      const result = await f.gql(
        args,
        "success commit entryHashes",
        "receiptObjectKey:$receiptObjectKey,requestId:$requestId",
        "$receiptObjectKey:String!,$requestId:String",
      );
      if (!result.errors)
        return { ok: true, body: result.data!.insertReceiptTransaction };
      const { message, extensions } = formatError(
        result.errors[0].toJSON(),
        result.errors[0],
      ) as { message: string; extensions: { code: string; hint?: string } };
      return {
        ok: false,
        error: { code: extensions.code, message, hint: extensions.hint },
      };
    }
    const result = await f.mcp(args);
    const content = result.structuredContent as {
      result?: unknown;
      error?: { code: string; message: string; hint?: string };
    };
    if (!result.isError) return { ok: true, body: content.result };
    const { code, message, hint } = content.error!;
    return { ok: false, error: { code, message, hint } };
  }

  it.each(surfaces)(
    "deletes the upload once inserted via %s, so a repeat on every surface answers NOT_FOUND and commits nothing",
    async (first) => {
      const f = await gitFixture();
      try {
        expect(await insertVia(f, first)).toMatchObject({ ok: true });
        expect(f.deleteTemp).toHaveBeenCalledTimes(1);
        expect(f.deleteTemp).toHaveBeenCalledWith(receiptObjectKey);
        expect(f.uploads.has(receiptObjectKey)).toBe(false);

        for (const surface of surfaces) {
          expect(await insertVia(f, surface)).toEqual({
            ok: false,
            error: {
              code: "NOT_FOUND",
              message: "Temporary asset not found",
              hint: TEMP_ASSET_NOT_FOUND_HINT,
            },
          });
        }
        // One commit of the receipt and its entries, from the first insert.
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.committedWrites()).toHaveLength(1);
        expect(f.deleteTemp).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );

  it("answers the committed insert on every surface when the delete fails", async () => {
    const f = await gitFixture();
    f.deleteTemp.mockRejectedValue(new Error("fixture delete failed"));
    try {
      for (const surface of surfaces)
        expect(await insertVia(f, surface)).toMatchObject({ ok: true });
      expect(f.committedWrites()).toHaveLength(3);
      expect(f.deleteTemp).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
    }
  });

  it.each(surfaces)(
    "keeps the upload when the entries are refused via %s, so a retry with the key succeeds",
    async (surface) => {
      const f = await gitFixture();
      // The transaction passes its check; the document directive is refused
      // at the commit, its account closed on the date.
      let refuse = true;
      f.write.mockImplementation(async (...args: unknown[]) => {
        if (args[6] === true || !refuse) return { success: true };
        refuse = false;
        throw new NewLedgerErrorsError(
          "entries",
          1,
          "Account Expenses:Food is closed on 2026-09-01 (main.bean:3)",
        );
      });
      try {
        expect(await insertVia(f, surface)).toMatchObject({
          ok: false,
          error: { code: "VALIDATION_FAILED" },
        });
        // The refused commit held the receipt, so nothing needs removing.
        expect(f.deleteFile).not.toHaveBeenCalled();
        expect(f.deleteTemp).not.toHaveBeenCalled();
        expect(f.uploads.has(receiptObjectKey)).toBe(true);

        expect(await insertVia(f, surface)).toMatchObject({ ok: true });
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.committedWrites()).toHaveLength(2);
        expect(f.deleteTemp).toHaveBeenCalledTimes(1);
        expect(f.uploads.has(receiptObjectKey)).toBe(false);
      } finally {
        await f.close();
      }
    },
  );

  it.each(surfaces)(
    "replays a requestId retry via %s after the upload is gone, without a second commit",
    async (surface) => {
      const f = await gitFixture();
      f.write.mockImplementation(async (...args: unknown[]) =>
        args[6] === true
          ? { success: true }
          : {
              success: true,
              files: ["main.bean"],
              entryHashes: ["doc-hash", "tx-hash"],
              commit: "abc123def",
            },
      );
      try {
        const inserted = await insertVia(f, surface, "rcpt-git");
        expect(inserted).toMatchObject({ ok: true });
        expect(f.uploads.has(receiptObjectKey)).toBe(false);

        expect(await insertVia(f, surface, "rcpt-git")).toEqual(inserted);
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.committedWrites()).toHaveLength(1);
        expect(f.deleteTemp).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w1/202. The receipt insert takes no allowInvalid, but its UNBALANCED refusal
 * said "add a posting or pass allowInvalid: true", and following it was
 * refused as an unknown key.
 */
it("refuses an unbalanced receipt without offering allowInvalid on every surface", async () => {
  const f = await fixture();
  f.write.mockRejectedValue(
    new UnbalancedTransactionError(
      "entry 0: Transaction does not balance: residual 4.50 USD",
      "4.50 USD",
      0,
    ) as never,
  );
  try {
    const r = await f.rest();
    expect(r.status).toBe(400);
    const restBody = await r.json();
    expect(restBody).toMatchObject({ error: { code: "UNBALANCED" } });
    expect(JSON.stringify(restBody)).not.toContain("allowInvalid");
    const g = await f.gql();
    const gqlError = formatError(g.errors![0].toJSON(), g.errors![0]);
    expect(gqlError.extensions?.code).toBe("UNBALANCED");
    expect(JSON.stringify(gqlError)).not.toContain("allowInvalid");
    const m = await f.mcp();
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      ok: false,
      error: {
        code: "UNBALANCED",
        hint: "residual 4.50 USD; add the missing posting or elide one amount",
      },
    });
    expect(f.copy).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

/**
 * w31-routine/053. Blank or malformed documentAccount and empty postings: [] used to
 * pass validation across MCP, REST, and GraphQL, reaching ledger options reads,
 * S3 promotion, or Git receipt commits before failing or silently succeeding.
 */
describe("upfront documentAccount and postings validation (w31-routine/053)", () => {
  beforeEach(() => fakeRedisIdempotencyState.reset());

  it.each([
    "",
    "   ",
    "not-an-account",
    "expenses:food",
    "Expenses:Food:Bad Account",
    "Expenses:Food\n",
    "Assets:épargne",
    "Assets:€",
    "Assets:😀",
    "Assets:Bank:Foo\u200bBar",
    // No option can name this root, so no ledger opens it (w31-routine/252).
    "资产:现金",
  ])(
    "refuses invalid documentAccount %j as BAD_USER_INPUT on REST, GraphQL, and MCP before any effect",
    async (documentAccount) => {
      const f = await fixture();
      f.state.bcio = { receipt_storage: "git" };
      const badInput = { ...input, documentAccount };
      const payload = {
        receiptObjectKey,
        input: badInput,
        requestId: "rcpt-invalid-doc-account",
      };
      try {
        const r = await f.rest(payload);
        expect(r.status).toBe(400);
        expect(await r.json()).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("documentAccount"),
            metadata: {
              field: "documentAccount",
              hint: expect.any(String),
            },
          },
        });

        const g = await f.gql(
          payload,
          "success",
          "receiptObjectKey:$receiptObjectKey,requestId:$requestId",
          "$receiptObjectKey:String!,$requestId:String",
        );
        expect(g.errors).toHaveLength(1);
        const gqlError = formatError(g.errors![0].toJSON(), g.errors![0]);
        expect(gqlError).toMatchObject({
          message: expect.stringContaining("documentAccount"),
          extensions: {
            code: "BAD_USER_INPUT",
            field: "documentAccount",
            hint: expect.any(String),
          },
        });

        const m = await f.mcp(payload);
        expect(m.isError).toBe(true);
        expect(m.structuredContent).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("documentAccount"),
            hint: expect.any(String),
          },
        });

        expect(f.getBcioOptions).not.toHaveBeenCalled();
        expect(f.getErrors).not.toHaveBeenCalled();
        expect(f.write).not.toHaveBeenCalled();
        expect(f.copy).not.toHaveBeenCalled();
        expect(f.download).not.toHaveBeenCalled();
        expect(f.deleteTemp).not.toHaveBeenCalled();
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.deleteFile).not.toHaveBeenCalled();
        expect(fakeRedisIdempotencyState.records.size).toBe(0);
      } finally {
        await f.close();
      }
    },
  );

  it("refuses empty postings: [] as BAD_USER_INPUT on REST, GraphQL, and MCP before any effect", async () => {
    const f = await fixture();
    const emptyPostingsInput = { ...input, postings: [] };
    const payload = {
      receiptObjectKey,
      input: emptyPostingsInput,
      requestId: "rcpt-empty-postings",
    };
    try {
      const r = await f.rest(payload);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("postings"),
          metadata: {
            field: "postings",
            hint: expect.any(String),
          },
        },
      });

      const g = await f.gql(
        payload,
        "success",
        "receiptObjectKey:$receiptObjectKey,requestId:$requestId",
        "$receiptObjectKey:String!,$requestId:String",
      );
      expect(g.errors).toHaveLength(1);
      const gqlError = formatError(g.errors![0].toJSON(), g.errors![0]);
      expect(gqlError).toMatchObject({
        message: expect.stringContaining("postings"),
        extensions: {
          code: "BAD_USER_INPUT",
          field: "postings",
          hint: expect.any(String),
        },
      });

      const m = await f.mcp(payload);
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("postings"),
          hint: expect.any(String),
        },
      });

      expect(f.getBcioOptions).not.toHaveBeenCalled();
      expect(f.getErrors).not.toHaveBeenCalled();
      expect(f.write).not.toHaveBeenCalled();
      expect(f.copy).not.toHaveBeenCalled();
      expect(f.download).not.toHaveBeenCalled();
      expect(f.deleteTemp).not.toHaveBeenCalled();
      expect(f.createFile).not.toHaveBeenCalled();
      expect(f.deleteFile).not.toHaveBeenCalled();
      expect(fakeRedisIdempotencyState.records.size).toBe(0);
    } finally {
      await f.close();
    }
  });

  it.each([
    ["s3", "Expenses:Food:日本"],
    ["git", "Expenses:Food:日本"],
    // A ledger can have these open, though no form opens one: the ledger
    // service refuses the entry when it does not (w23-routine/581).
    ["git", "Expenses:食物"],
    ["git", "Expenses:Receipts:۱۲۳۴"],
    ["git", "Expenses:Food:épicerie"],
    ["git", "Expenses:Food:🍕"],
  ] as const)(
    "under %s storage, accepts the documentAccount %s on REST, GraphQL, and MCP",
    async (storage, documentAccount) => {
      const f = await fixture();
      f.state.bcio = { receipt_storage: storage };
      const nonLatinInput = { ...input, documentAccount };
      const payload = { receiptObjectKey, input: nonLatinInput };
      try {
        const r = await f.rest(payload);
        expect(r.status).toBe(200);
        const g = await f.gql(payload);
        expect(g.errors).toBeUndefined();
        expect(g.data!.insertReceiptTransaction).toEqual({ success: true });
        const m = await f.mcp(payload);
        expect(m.isError).not.toBe(true);

        if (storage === "git") {
          const writes = f.write.mock.calls.filter(
            (call) => (call as unknown[])[6] !== true,
          );
          expect(writes).toHaveLength(3);
          for (const call of writes) {
            const [document] = (call as unknown[])[3] as {
              type: string;
              entry: { account: string };
            }[];
            expect(document.type).toBe("document");
            expect(document.entry.account).toBe(documentAccount);
          }
        } else {
          expect(f.copy).toHaveBeenCalledTimes(3);
        }
      } finally {
        await f.close();
      }
    },
  );

  it("still refuses a read-only token with FORBIDDEN for valid inputs on all surfaces", async () => {
    const f = await fixture({ ...identity, scopes: new Set(["ledger.read"]) });
    try {
      const r = await f.rest();
      expect(r.status).toBe(403);
      expect(await r.json()).toMatchObject({ error: { code: "FORBIDDEN" } });

      const g = await f.gql();
      expect(g.errors).toHaveLength(1);
      expect(
        formatError(g.errors![0].toJSON(), g.errors![0]).extensions,
      ).toMatchObject({ code: "FORBIDDEN" });

      const m = await f.mcp();
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });

      expect(f.getBcioOptions).not.toHaveBeenCalled();
      expect(f.write).not.toHaveBeenCalled();
      expect(f.copy).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/058 + w31-routine/092. Wiring the real `FavaLedgerEntryWriter` verifies the
 * outgoing `addBulkEntries` payload carries `dryRun: true, allowInvalid: false`
 * (not `allowInvalid: true` from w23-routine/219), so refused receipt entries fail up
 * front with UNBALANCED / VALIDATION_FAILED before touching S3 or Git.
 */
describe("pre-write guard through FavaLedgerEntryWriter (w23-routine/058, w31-routine/092)", () => {
  async function wiredFixture(opts: {
    storage: "s3" | "git";
    failure?: "unbalanced" | "wouldBreak";
    promoteError?: Error;
    /** Routing options the ledger holds beside its storage (w31-routine/451). */
    bcio?: Record<string, string>;
    /** Files the ledger does not have yet. */
    missing?: string[];
  }) {
    const envelope = (data: unknown) => ({ data: { success: true, data } });
    const addBulkEntries = jest.fn(
      async (
        _owner: string,
        _name: string,
        body: { allowInvalid?: boolean; dryRun?: boolean; entries: unknown[] },
      ) => {
        if (opts.failure === "unbalanced" && body.allowInvalid !== true) {
          throw new FavaApiError(
            "entry 0: Transaction does not balance: residual 5.00 USD",
            400,
            {
              error: "entry 0: Transaction does not balance: residual 5.00 USD",
              code: "UNBALANCED",
              details: { residual: "5.00 USD", entry: 0 },
            },
          );
        }
        if (opts.failure === "wouldBreak" && body.allowInvalid !== true) {
          const detail =
            "Account Expenses:NotOpened was never opened (main.bean:2)";
          throw new FavaApiError(
            `adding these entries would introduce 1 new bean-check error: ${detail}`,
            400,
            {
              error: `adding these entries would introduce 1 new bean-check error: ${detail}`,
              code: "NEW_LEDGER_ERRORS",
              details: { count: 1, detail },
            },
          );
        }
        return envelope({
          entry_hashes: [],
          included_files: [],
          preview: [],
          errors_before: 0,
          errors_after: 1,
          new_errors: [{ message: "simulated non-refusing preview error" }],
        });
      },
    );
    const copy = jest.fn(async () => {
      if (opts.promoteError) throw opts.promoteError;
      return { filename: "receipt.pdf" };
    });
    // The upload's existence check before the S3 commit (w31-routine/433).
    const head = jest.fn(async () => {
      if (opts.promoteError) throw opts.promoteError;
      return {};
    });
    const deleteTemp = jest.fn(async () => undefined);
    const download = jest.fn(async () => ({
      downloadUrl: `data:application/pdf;base64,${receiptBytes.toString("base64")}`,
    }));
    const createFile = jest.fn(async () => envelope({ sha: "sha-receipt" }));
    const deleteFile = jest.fn(async () => envelope({}));
    const fava = {
      getAdminClient: () => ({
        ledgers: {
          getLedger: async () => envelope({ id: 42, private: true }),
        },
      }),
      getApiContext: async () => ({
        favaApiClient: {
          collaborators: {
            getLedgerCollaboratorPermission: async () =>
              envelope({ permission: "write" }),
          },
        },
      }),
      getPublicApiClient: async () => ({
        entries: { addBulkEntries },
        reports: {
          getLedgerBcioOptions: async () =>
            envelope({
              default_file: "main.bean",
              ...(opts.storage === "git" ? { receipt_storage: "git" } : {}),
              ...opts.bcio,
            }),
        },
        ledgers: {
          getLedgerFile: async (
            _owner: string,
            _name: string,
            query: { path: string },
          ) =>
            opts.missing?.includes(query.path)
              ? { data: { success: false } }
              : envelope({ path: query.path }),
          createLedgerFile: createFile,
          deleteLedgerFile: deleteFile,
        },
      }),
    };
    const models = {
      user: {
        getUserByUsername: async () => ({ id: "usr_owner" }),
        getById: async () => ({
          id: identity.userId,
          ledger_username: "alice",
        }),
      },
    };
    const workflow = new LedgerReceiptWorkflow(
      fava as never,
      {
        generateDownloadUrl: download,
        getObjectMetadata: head,
        copyTempToPermanent: copy,
        deleteTempAsset: deleteTemp,
      } as never,
      createLedgerEntryWriter(fava as never),
      { dashboard: { url: "https://dash.example" } } as never,
      new AuthorizationService(
        new SourceBackedRelationshipEvaluator(
          {} as never,
          models as never,
          {} as never,
          fava as never,
        ),
      ),
    );
    resolver = new LedgerReceiptMutationResolver(workflow);
    const rest = await startV1TestServer(
      { workflows: { ledgerReceipt: workflow } } as unknown as AppLayers,
      config,
    );
    rest.setIdentity(identity);
    const server = assembleMcpRegistry(
      {
        identity,
        ledgerReceiptWorkflow: workflow,
        services: { ledgerData: { getErrors: jest.fn(async () => []) } },
      } as unknown as McpRequestContext,
      config,
    );
    const client = new Client({
      name: "receipt-precheck-wired",
      version: "1",
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    return {
      addBulkEntries,
      copy,
      head,
      deleteTemp,
      download,
      createFile,
      deleteFile,
      rest: () =>
        fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/import/insert-receipt`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ receiptObjectKey, input }),
          },
        ),
      gql: () =>
        graphql({
          schema,
          source:
            "mutation($ledgerId:String!,$receiptObjectKey:String!,$input:InsertReceiptTransactionInput!) { insertReceiptTransaction(ledgerId:$ledgerId,receiptObjectKey:$receiptObjectKey,input:$input) { success } }",
          variableValues: { ledgerId: "alice/main", receiptObjectKey, input },
          contextValue: { identity, getCurrentIdentity: () => identity },
        }),
      mcp: () =>
        client.callTool({
          name: "insertReceiptTransaction",
          arguments: { receiptObjectKey, input },
        }),
      close: async () => {
        await client.close();
        await server.close();
        await rest.close();
      },
    };
  }

  it.each<["s3" | "git", "unbalanced" | "wouldBreak", string]>([
    ["s3", "unbalanced", "UNBALANCED"],
    ["s3", "wouldBreak", "VALIDATION_FAILED"],
    ["git", "unbalanced", "UNBALANCED"],
    ["git", "wouldBreak", "VALIDATION_FAILED"],
  ])(
    "refuses %s receipt %s up front with %s on REST, GraphQL, and MCP before touching storage",
    async (storage, failure, expectedCode) => {
      // Under S3, even a missing temp asset (NotFoundError from its existence
      // check or copyTempToPermanent) must be refused with UNBALANCED /
      // VALIDATION_FAILED before touching S3.
      const f = await wiredFixture({
        storage,
        failure,
        promoteError: new NotFoundError(
          "Temporary asset",
          undefined,
          TEMP_ASSET_NOT_FOUND_HINT,
        ),
      });
      try {
        const r = await f.rest();
        expect(r.status).toBe(400);
        expect(await r.json()).toMatchObject({
          ok: false,
          error: { code: expectedCode },
        });

        const g = await f.gql();
        expect(g.errors).toHaveLength(1);
        expect(
          formatError(g.errors![0].toJSON(), g.errors![0]).extensions,
        ).toMatchObject({ code: expectedCode });

        const m = await f.mcp();
        expect(m.isError).toBe(true);
        expect(m.structuredContent).toMatchObject({
          ok: false,
          error: { code: expectedCode },
        });

        expect(f.addBulkEntries).toHaveBeenCalledTimes(3);
        for (const call of f.addBulkEntries.mock.calls) {
          expect(call[2]).toMatchObject({
            dryRun: true,
            allowInvalid: false,
          });
        }
        expect(f.copy).not.toHaveBeenCalled();
        expect(f.head).not.toHaveBeenCalled();
        expect(f.deleteTemp).not.toHaveBeenCalled();
        expect(f.download).not.toHaveBeenCalled();
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.deleteFile).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/451: the document directive is routed like any other entry,
  // so a `document_file` naming a new file with an unportable path is refused
  // naming the option, and neither that file nor the receipt is stored.
  it("refuses a git receipt whose document_file names a new file with an unportable path, on REST, GraphQL, and MCP", async () => {
    const f = await wiredFixture({
      storage: "git",
      bcio: { document_file: "docs-<year>.bean" },
      missing: ["docs-<year>.bean"],
    });
    const message =
      'The ledger\'s `document_file` option routes this entry to "docs-<year>.bean", a new file whose path contains one of <>:"|?*, which Windows cannot store';
    try {
      const r = await f.rest();
      expect(r.status).toBe(400);
      const { error } = (await r.json()) as {
        error: { code: string; message: string; metadata?: object };
      };
      expect(error).toMatchObject({ code: "BAD_USER_INPUT", message });
      expect(error.metadata).not.toHaveProperty("field");

      const g = await f.gql();
      expect(g.errors).toHaveLength(1);
      const formatted = formatError(g.errors![0].toJSON(), g.errors![0]);
      expect(formatted).toMatchObject({
        message,
        extensions: { code: "BAD_USER_INPUT" },
      });
      expect(formatted.extensions).not.toHaveProperty("field");

      const m = await f.mcp();
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        ok: false,
        error: { code: "BAD_USER_INPUT", message },
      });

      // Only the transaction's checks ran: nothing was committed or created.
      for (const call of f.addBulkEntries.mock.calls) {
        expect(call[2]).toMatchObject({ dryRun: true });
      }
      expect(f.createFile).not.toHaveBeenCalled();
      expect(f.deleteTemp).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});
