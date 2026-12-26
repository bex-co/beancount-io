import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerReceiptMutationResolver } from "../../../resolvers/ledger-receipt-resolver";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import { createLedgerEntryWriter } from "@/features/ledger/service/ledger-entry-service";
import { promotedAssetFilename } from "@/features/s3/temp-asset-key";
import { FavaApiError } from "@/foundation/fava/api-client";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  TEMP_ASSET_NOT_FOUND_HINT,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { NotFoundError, type DomainError } from "@/shared/errors";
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

/**
 * w31-routine/433 — two receipt inserts at once, under either storage, on all
 * three surfaces.
 *
 * The insert checks its transaction, then commits through the ledger's bulk
 * route, which commits against the file it read. A write that landed in
 * between made the ledger refuse the commit, and the loser was told to retry
 * "with its current `sha`", an argument the insert does not take; under S3
 * storage it had already promoted its upload to a permanent copy no entry
 * named. The fake ledger here holds the file, refuses a commit whose read is
 * stale, and lands a rival write between a commit's read and its commit, as a
 * concurrent caller would. The fake storage keeps the uploads and the
 * permanent copies. Every case runs the real workflow and writer behind each
 * adapter.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const MAIN = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
].join("\n");
const LOST_RACE =
  "Ledger file conflict: the ledger changed under a concurrent write; re-read it and retry";
const receiptBytes = Buffer.from("%PDF-1.4 fixture receipt");
const keyOf = (name: string) => `tmp/usr_alice/2026-12-10-${name}.pdf`;
const input = (payee: string) => ({
  date: "2026-08-31",
  payee,
  description: "probe",
  postings: [
    { account: "Assets:Cash", amountNumber: "-1.20", amountCurrency: "USD" },
    { account: "Expenses:Food", amountNumber: "1.20", amountCurrency: "USD" },
  ],
  documentAccount: "Expenses:Food",
});

type Storage = "s3" | "git";
type Surface = "rest" | "gql" | "mcp";
type Outcome = { ok: boolean; code?: string; hint?: string };
type BulkRow = { type: string; item: Record<string, unknown> };

/** An entry as the ledger writes it, near enough for these checks. */
function rendered({ type, item }: BulkRow): string {
  if (type === "document")
    return `${item.date} document ${item.account} "${item.filename}"\n`;
  const meta = (item.meta as Record<string, string> | undefined) ?? {};
  return [
    `${item.date} * "${item.payee}" "${item.narration}"`,
    ...Object.entries(meta).map(([key, value]) => `  ${key}: "${value}"`),
    "",
  ].join("\n");
}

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
beforeEach(() => {
  clearRateLimitShadows();
  fakeRedisIdempotencyState.reset();
});

async function fixture(storage: Storage, uploaded: string[]) {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const state = {
    files: new Map([["main.bean", MAIN]]),
    /** Lines concurrent writers append, one landing ahead of each commit. */
    rivals: [] as string[],
    /** Commits that reached the ledger, landed or refused. */
    attempts: 0,
    /** `main.bean` as each commit left it; its index, padded, is the sha. */
    history: [MAIN],
    /** Set to lose the next commit's answer once it has landed. */
    loseAnswer: false,
    /** While set, a commit waits until this many commits are waiting. */
    gate: undefined as
      | {
          size: number;
          waiting: number;
          open: () => void;
          opened: Promise<void>;
        }
      | undefined,
    uploads: new Set(uploaded),
    /** Permanent copies by object key. */
    permanent: new Map<string, string>(),
  };
  const main = () => state.files.get("main.bean")!;
  const shaOf = (index: number) => String(index).padStart(40, "0");
  const land = (content: string) => {
    state.files.set("main.bean", content);
    return shaOf(state.history.push(content) - 1);
  };
  const landRival = () => {
    const line = state.rivals.shift();
    if (line) land(`${main()}${line}\n`);
  };
  const gate = (size: number) => {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    state.gate = { size, waiting: 0, open, opened };
  };

  // The ledger's bulk route: read, check, commit once against what it read,
  // the attachments created in the same commit (w31-routine/430).
  const addBulkEntries = jest.fn(
    async (
      _o: string,
      _n: string,
      body: {
        entries: BulkRow[];
        dryRun?: boolean;
        base?: string;
        attachments?: { path: string; content: string }[];
      },
    ) => {
      const verdict = { errors_before: 0, errors_after: 0, new_errors: [] };
      const read = body.base ? state.history[Number(body.base)]! : main();
      const text = body.entries.map(rendered).join("");
      const landed = state.history.indexOf(
        `${read}${text}`,
        Number(body.base) + 1,
      );
      if (body.dryRun === true && body.base && landed > 0)
        return envelope({
          entry_hashes: body.entries.map((_entry, i) => `hash-${i}`),
          included_files: [],
          commit: shaOf(landed),
          ...verdict,
        });
      // A ledger with the `noduplicates` plugin.
      const payee = `"${body.entries.at(-1)!.item.payee}"`;
      if (body.dryRun === true && !body.base && main().includes(payee))
        throw new FavaApiError("Duplicate entry", 400, {
          error: "Duplicate entry",
          code: "NEW_LEDGER_ERRORS",
        });
      if (body.dryRun === true)
        return envelope({
          entry_hashes: [],
          included_files: [],
          preview: [],
          ...verdict,
        });
      if (state.gate) {
        state.gate.waiting += 1;
        if (state.gate.waiting >= state.gate.size) state.gate.open();
        await state.gate.opened;
      }
      state.attempts += 1;
      landRival();
      if (main() !== read)
        throw new FavaApiError(LOST_RACE, 409, { error: LOST_RACE });
      const commit = land(`${read}${text}`);
      for (const { path, content } of body.attachments ?? [])
        state.files.set(path, Buffer.from(content, "base64").toString());
      if (state.loseAnswer) {
        state.loseAnswer = false;
        throw new FavaApiError("Unknown API error");
      }
      return envelope({
        entry_hashes: body.entries.map((_entry, i) => `hash-${i}`),
        included_files: [],
        commit,
        ...verdict,
      });
    },
  );
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 42, private: true }) },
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
      repo: {
        repoGetAllCommits: async () =>
          envelope([{ sha: shaOf(state.history.length - 1) }]),
      },
      reports: {
        getLedgerBcioOptions: async () =>
          envelope({
            default_file: "main.bean",
            ...(storage === "git" && { receipt_storage: "git" }),
          }),
      },
      ledgers: {
        getLedgerFile: async (_o: string, _n: string, q: { path: string }) =>
          envelope(state.files.has(q.path) ? { path: q.path } : null),
      },
    }),
  };
  const missing = () =>
    new NotFoundError("Temporary asset", undefined, TEMP_ASSET_NOT_FOUND_HINT);
  const copy = jest.fn(
    async ({ objectKey, scope }: { objectKey: string; scope: string }) => {
      if (!state.uploads.has(objectKey)) throw missing();
      const filename = promotedAssetFilename(objectKey);
      state.permanent.set(`assets/${scope}/${filename}`, objectKey);
      return { objectKey: `assets/${scope}/${filename}`, filename };
    },
  );
  const assetStorage = {
    getObjectMetadata: async (objectKey: string) => {
      if (!state.uploads.has(objectKey)) throw missing();
      return { contentType: "application/pdf" };
    },
    copyTempToPermanent: copy,
    deleteTempAsset: async (objectKey: string) => {
      state.uploads.delete(objectKey);
    },
    generateDownloadUrl: async (objectKey: string) => ({
      downloadUrl: state.uploads.has(objectKey)
        ? `data:application/pdf;base64,${receiptBytes.toString("base64")}`
        : "data:,",
    }),
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: identity.userId, ledger_username: "alice" }),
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
  const workflow = new LedgerReceiptWorkflow(
    fava as never,
    assetStorage as never,
    createLedgerEntryWriter(fava as never),
    { dashboard: { url: "https://dash.example" } } as never,
    authorization,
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
      services: { ledgerData: { getErrors: async () => [] } },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "receipt-write-race", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  /** Insert the receipt `name` was uploaded as, the way each surface spells it. */
  const insert = async (
    surface: Surface,
    name: string,
    requestId?: string,
  ): Promise<Outcome> => {
    const args = {
      receiptObjectKey: keyOf(name),
      input: input(`race ${name}`),
      ...(requestId !== undefined && { requestId }),
    };
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/import/insert-receipt`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        },
      );
      const body = await response.json();
      return response.status === 200
        ? { ok: true }
        : {
            ok: false,
            code: body.error.code,
            hint: body.error.metadata?.hint,
          };
    }
    if (surface === "gql") {
      const result = await graphql({
        schema,
        source:
          'mutation($receiptObjectKey:String!,$input:InsertReceiptTransactionInput!,$requestId:String) { insertReceiptTransaction(ledgerId:"alice/main",receiptObjectKey:$receiptObjectKey,input:$input,requestId:$requestId) { success } }',
        variableValues: args,
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const error = result.errors?.[0]?.originalError as
        | DomainError
        | undefined;
      return result.errors
        ? {
            ok: false,
            code: error?.category,
            hint: (error?.metadata as { hint?: string } | undefined)?.hint,
          }
        : { ok: true };
    }
    const result = await client.callTool({
      name: "insertReceiptTransaction",
      arguments: args,
    });
    const structured = result.structuredContent as {
      error?: { code: string; hint?: string };
    };
    return result.isError
      ? {
          ok: false,
          code: structured.error?.code,
          hint: structured.error?.hint,
        }
      : { ok: true };
  };

  return {
    state,
    main,
    gate,
    copy,
    insert,
    /** The receipts stored in the repository, under git storage. */
    receiptFiles: () =>
      [...state.files.keys()].filter((p) => p !== "main.bean"),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const cases = (["s3", "git"] as const).flatMap((storage) =>
  (["rest", "gql", "mcp"] as const).map((surface) => [storage, surface]),
) as [Storage, Surface][];

/** How many of the ledger's transactions carry `payee`. */
const booked = (content: string, payee: string) =>
  content.split(`* "${payee}"`).length - 1;

describe("two receipt inserts at once (w31-routine/433)", () => {
  it.each(cases)(
    "both commit under %s storage via %s",
    async (storage, surface) => {
      const f = await fixture(storage, [keyOf("a"), keyOf("b")]);
      // Both inserts read the file before either commits.
      f.gate(2);
      try {
        expect(
          await Promise.all([f.insert(surface, "a"), f.insert(surface, "b")]),
        ).toEqual([{ ok: true }, { ok: true }]);
        expect(booked(f.main(), "race a")).toBe(1);
        expect(booked(f.main(), "race b")).toBe(1);
        // The loser ran again on top of the winner: one retry, no clobber.
        expect(f.state.attempts).toBe(3);
        expect(f.state.uploads.size).toBe(0);
        if (storage === "s3") {
          // One permanent copy each, and each is the one its entry names.
          expect([...f.state.permanent.keys()].sort()).toEqual([
            "assets/repo_42/2026-12-10-a.pdf",
            "assets/repo_42/2026-12-10-b.pdf",
          ]);
          for (const name of ["a", "b"])
            expect(f.main()).toContain(
              `receipt: "https://dash.example/ledger_assets/42/static/2026-12-10-${name}.pdf"`,
            );
        } else {
          const receipts = f.receiptFiles();
          expect(receipts).toHaveLength(2);
          for (const receipt of receipts)
            expect(f.main()).toContain(`document Expenses:Food "${receipt}"`);
        }
      } finally {
        await f.close();
      }
    },
  );
});

describe("a receipt insert that loses every race (w31-routine/433)", () => {
  it.each(cases)(
    "is CONFLICT with a resend hint that names no sha, stores nothing, and its resend commits once under %s storage via %s",
    async (storage, surface) => {
      const f = await fixture(storage, [keyOf("a")]);
      f.state.rivals = [1, 2, 3].map((n) => `2026-02-0${n} open Assets:R${n}`);
      try {
        const refused = await f.insert(surface, "a", "req-race");
        expect(refused).toMatchObject({ ok: false, code: "CONFLICT" });
        expect(refused.hint).toMatch(/Send the same call again/);
        expect(refused.hint).toMatch(/`requestId`/);
        expect(refused.hint).not.toMatch(/sha/);
        expect(f.state.attempts).toBe(3);
        expect(booked(f.main(), "race a")).toBe(0);
        // No permanent copy for an entry that never landed, and the upload
        // is kept for the resend.
        expect(f.copy).not.toHaveBeenCalled();
        expect(f.state.permanent.size).toBe(0);
        expect(f.receiptFiles()).toEqual([]);
        expect(f.state.uploads.has(keyOf("a"))).toBe(true);

        // The resend the hint asks for commits, and a repeat replays it.
        expect(await f.insert(surface, "a", "req-race")).toEqual({ ok: true });
        expect(await f.insert(surface, "a", "req-race")).toEqual({ ok: true });
        expect(booked(f.main(), "race a")).toBe(1);
        expect(f.state.attempts).toBe(4);
        expect(f.state.uploads.size).toBe(0);
        if (storage === "s3") {
          expect(f.copy).toHaveBeenCalledTimes(1);
          expect([...f.state.permanent.keys()]).toEqual([
            "assets/repo_42/2026-12-10-a.pdf",
          ]);
        } else {
          expect(f.receiptFiles()).toHaveLength(1);
        }
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses an S3 upload that holds nothing before writing, as NOT_FOUND via %s",
    async (surface) => {
      const f = await fixture("s3", []);
      try {
        expect(await f.insert(surface, "a")).toMatchObject({
          ok: false,
          code: "NOT_FOUND",
        });
        expect(f.state.attempts).toBe(0);
        expect(f.main()).toBe(MAIN);
        expect(f.copy).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

describe("a receipt insert whose answer was lost (w23-routine/548)", () => {
  it.each(cases)(
    "is answered on its resend, booked and stored once, under %s storage via %s",
    async (storage, surface) => {
      const f = await fixture(storage, [keyOf("a")]);
      f.state.loseAnswer = true;
      try {
        expect(await f.insert(surface, "a", "req-lost")).toMatchObject({
          ok: false,
          code: "SERVICE_UNAVAILABLE",
        });
        // Not consumed: nobody knows yet that an entry names it.
        expect(f.state.uploads.size).toBe(1);
        expect(await f.insert(surface, "a", "req-lost")).toEqual({ ok: true });
        expect(booked(f.main(), "race a")).toBe(1);
        expect(f.state.attempts).toBe(1);
        expect(f.state.uploads.size).toBe(0);
        expect(
          storage === "s3" ? f.state.permanent.size : f.receiptFiles().length,
        ).toBe(1);
      } finally {
        await f.close();
      }
    },
  );
});
