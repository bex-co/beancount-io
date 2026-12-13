import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { createHash } from "node:crypto";
import { LedgerJournalMutationResolver } from "../../../resolvers/ledger-journal-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { SHA256SUM_HINT } from "@/features/ledger/utils/entry-hash-alias";
import { FavaApiError } from "@/foundation/fava/api-client";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { generateV1OpenAPIDocument } from "@/server/rest/openapi-registry";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

/**
 * w1/m45/t003 — `moveEntrySources` (MCP), `POST …/entries/move` (REST) and
 * `moveLedgerEntrySources` (GraphQL) through the real adapters, the real
 * journal service and the real authorization, over a ledger service that
 * answers as `moveSourceSlices` does: the same inputs, previews, refusals and
 * results on every surface.
 */

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
let resolver: LedgerJournalMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerJournalMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerJournalMutationResolver
          ? resolver
          : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const TEA = '2026-08-04 * "Tea"\n  Expenses:Food  4.00 USD\n  Assets:Cash';
const CAKE = '2026-08-09 * "Cake"\n  Expenses:Food  4.00 USD\n  Assets:Cash';
const BTC_PRICE = "2026-08-01 price BTC 60000 USD";
const BALANCE_FAILED =
  "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD";
const UNOPENED = "Account Expenses:Qa:Unopened was never opened";
const H_TEA = "aa".repeat(16);
const H_CAKE = "bb".repeat(16);
const H_BTC = "cc".repeat(16);
const H_TEA_DUP = `${H_TEA}:1`;
const ENTRY_HASH_FORMAT_ERROR =
  "entryHash must be an entry_hash from list output: 32 lowercase hex digits, with a :<n> suffix on a repeated entry";
const SHA256_FORMAT_ERROR =
  "sha256sum must be a 64-character lowercase hex SHA-256 digest, as the entry's context returns it";
/** Each surface's own entry-context read, which the sha256sum hint names (w31-routine/410). */
const ENTRY_CONTEXT: Record<string, string> = {
  mcp: "MCP `getEntryContext`",
  gql: "GraphQL `getLedgerEntryContext`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/entry-context`",
};

type MoveBody = {
  entries: { entry_hash: string; sha256sum: string }[];
  to_path: string;
  include_from?: string | null;
  allowInvalid?: boolean;
  dryRun?: boolean;
};

async function fixture(
  options: {
    readOnly?: boolean;
    breaks?: boolean;
    carries?: boolean;
    /** The new hash the ledger reports for a rewritten entry (w31-routine/133). */
    rehashed?: Record<string, string>;
  } = {},
) {
  const slices = new Map([
    [H_TEA, TEA],
    [H_CAKE, CAKE],
    [H_BTC, BTC_PRICE],
    [H_TEA_DUP, TEA],
  ]);
  const loaded = ["main.bean", "2026.bean", "prices/btc.bean"];
  const getLedgerDirContent = jest.fn(
    async (_owner: string, _name: string, query?: { dir_path?: string }) => {
      if (!query?.dir_path) {
        return envelope([
          { path: "main.bean", type: "file" },
          { path: "2026.bean", type: "file" },
          { path: "caf\u00e9.bean", type: "file" },
          { path: "prices", type: "dir" },
          { path: "books", type: "dir" },
          { path: "books.bean", type: "dir" },
        ]);
      }
      if (query.dir_path === "prices") {
        return envelope([{ path: "prices/btc.bean", type: "file" }]);
      }
      if (query.dir_path === "books") {
        return envelope([{ path: "books/jan.bean", type: "file" }]);
      }
      throw new FavaApiError("not found", 404, { error: "not found" });
    },
  );
  const commits: MoveBody[] = [];
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  // The ledger service's move (w1/m45/t002), reduced to its contract.
  const moveSourceSlices = jest.fn(
    async (_owner: string, _name: string, body: MoveBody) => {
      const reached = loaded.includes(body.to_path);
      if (body.include_from && !loaded.includes(body.include_from)) {
        const error = `includeFrom ${body.include_from} is not a file the ledger loads; name one, such as main.bean`;
        throw new FavaApiError(error, 400, { error });
      }
      for (const ref of body.entries) {
        const text = slices.get(ref.entry_hash);
        if (ref.entry_hash === H_BTC) {
          const error =
            "Operation 'edit managed price source' not allowed: prices/btc.bean is a managed price feed resolved from a URL include and is read-only; declare a price directive in your own ledger file to override it";
          throw new FavaApiError(error, 403, { error });
        }
        if (text === undefined || hash(text) !== ref.sha256sum) {
          const error = `Entry ${ref.entry_hash} changed since it was read; read its source again`;
          throw new FavaApiError(error, 409, { error });
        }
      }
      if (body.to_path === "main.bean") {
        const error =
          "an entry already lives in main.bean; move only entries from other files";
        throw new FavaApiError(error, 400, { error });
      }
      if (!reached && !body.include_from) {
        const error = `${body.to_path} is not included by the ledger (main.bean does not reach it), so moved entries would count nowhere; pass includeFrom (for example main.bean) to add its include in the same commit`;
        throw new FavaApiError(error, 400, { error });
      }
      const projection =
        options.breaks === true
          ? {
              errors_before: 0,
              errors_after: 1,
              new_errors: [
                {
                  message: BALANCE_FAILED,
                  source: { filename: "main.bean", lineno: 3 },
                },
              ],
            }
          : options.carries === true
            ? // The moved entry's own error went with it (w31-routine/126).
              { errors_before: 1, errors_after: 1, new_errors: [] }
            : { errors_before: 0, errors_after: 0, new_errors: [] };
      if (options.breaks === true && body.allowInvalid !== true) {
        const error = `moving these entries would introduce 1 new bean-check error: ${BALANCE_FAILED}`;
        throw new FavaApiError(error, 400, {
          error,
          code: "NEW_LEDGER_ERRORS",
          details: { count: 1, detail: BALANCE_FAILED, action: "move" },
        });
      }
      const includeAdded = !reached && Boolean(body.include_from);
      const hashes = [...new Set(body.entries.map((ref) => ref.entry_hash))];
      if (body.dryRun !== true) commits.push(body);
      return envelope({
        message: `${body.dryRun ? "Would move" : "Moved"} ${hashes.length} entries to ${body.to_path}`,
        moved_hashes: hashes.map((h) => options.rehashed?.[h] ?? h),
        include_added: includeAdded,
        files: [
          "main.bean",
          body.to_path,
          ...(includeAdded ? [body.include_from] : []),
        ],
        preview: hashes.map((h) => ({
          path: "main.bean",
          text: slices.get(h),
        })),
        ...projection,
        ...(body.dryRun !== true && { commit: "c0ffee1" }),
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
            envelope({ permission: options.readOnly ? "read" : "write" }),
        },
      },
    }),
    getPublicApiClient: async () => ({
      journal: { moveSourceSlices },
      ledgers: { getLedgerDirContent },
    }),
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: identity.userId, ledger_username: "alice" }),
    },
  };
  const service = new LedgerJournalService(
    fava as never,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        models as never,
        {} as never,
        fava as never,
      ),
    ),
  );
  resolver = new LedgerJournalMutationResolver(service);
  const rest = await startV1TestServer(
    { services: { ledgerJournal: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  // The ledger's errors as its errors resource reads them: the moved entry's
  // error sits in main.bean until a move commits, then in the target.
  const ledgerData = {
    getErrors: jest.fn(async () =>
      options.carries === true
        ? [
            {
              message: UNOPENED,
              source:
                commits.length === 0
                  ? { filename: "main.bean", lineno: 90 }
                  : { filename: "2026/08.bean", lineno: 5 },
            },
          ]
        : [],
    ),
  };
  const server = assembleMcpRegistry(
    {
      identity,
      services: { ledgerJournal: service, ledgerData },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "move-entry-sources", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  /** Calls one surface with camelCase flags; MCP gets its snake_case twins. */
  const call = async (surface: string, args: Record<string, unknown>) => {
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/entries/move`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        },
      );
      const body = (await response.json()) as Record<string, unknown> & {
        error?: {
          code?: string;
          message?: string;
          metadata?: Record<string, unknown>;
        };
      };
      return {
        success: response.status === 200,
        status: response.status,
        result: body,
        code: body.error?.code,
        message: body.error?.message,
        metadata: body.error?.metadata,
        hint: body.error?.metadata?.hint,
      };
    }
    if (surface === "gql") {
      const result = await graphql({
        schema,
        source:
          'mutation($input:MoveEntrySourcesInput!) { moveLedgerEntrySources(ledgerId:"alice/main",input:$input) { message dryRun movedHashes toPath includeAdded preview { path text } errorsBefore errorsAfter newErrors { message } valid commit } }',
        variableValues: { input: args },
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const error = result.errors?.[0];
      return {
        success: !result.errors,
        status: undefined,
        result: result.data?.moveLedgerEntrySources as
          | Record<string, unknown>
          | undefined,
        code: error
          ? formatError(error.toJSON(), error).extensions?.code
          : undefined,
        message: error?.message,
        metadata: (
          error?.originalError as
            | { metadata?: Record<string, unknown> }
            | undefined
        )?.metadata,
        hint: error
          ? formatError(error.toJSON(), error).extensions?.hint
          : undefined,
      };
    }
    // MCP's own spellings, unless the call already sends them (a twin test).
    const { dryRun, allowInvalid, ...others } = args;
    const respell = (camel: unknown, snake: string) =>
      camel === undefined
        ? {}
        : snake in others
          ? {
              [snake.replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())]:
                camel,
            }
          : { [snake]: camel };
    const result = await client.callTool({
      name: "moveEntrySources",
      arguments: {
        ...others,
        ...respell(dryRun, "dry_run"),
        ...respell(allowInvalid, "allow_invalid"),
      },
    });
    const structured = result.structuredContent as {
      result?: Record<string, unknown>;
      error?: { code?: string; message?: string; hint?: string };
    };
    return {
      success: !result.isError,
      status: undefined,
      result: structured?.result,
      code: structured?.error?.code,
      message: structured?.error?.message,
      metadata: undefined,
      hint: structured?.error?.hint,
    };
  };
  return {
    moveSourceSlices,
    getLedgerDirContent,
    commits,
    call,
    listTools: () => client.listTools(),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const SURFACES = ["rest", "gql", "mcp"] as const;
const ENTRIES = [
  { entryHash: H_CAKE, sha256sum: hash(CAKE) },
  // The list spelling, as listLedgerEntries returns it.
  { entry_hash: H_TEA, sha256sum: hash(TEA) },
];
const MOVE = {
  entries: ENTRIES,
  toPath: "2026/08.bean",
  includeFrom: "main.bean",
};
/** MCP nests the verdict under validation; REST and GraphQL flatten it. */
const verdict = (result: Record<string, unknown> | undefined) =>
  (result?.valid as boolean | undefined) ??
  (result?.validation as { valid: boolean } | undefined)?.valid;

describe.each(SURFACES)("moveEntrySources on %s (w1/m45)", (surface) => {
  it("moves the entries and adds the include in one commit, returning its sha", async () => {
    const env = await fixture();
    try {
      const { success, result } = await env.call(surface, MOVE);
      expect(success).toBe(true);
      // One ledger call, every spelling resolved to the wire's.
      expect(env.moveSourceSlices).toHaveBeenCalledTimes(1);
      expect(env.commits).toEqual([
        {
          entries: [
            { entry_hash: H_CAKE, sha256sum: hash(CAKE) },
            { entry_hash: H_TEA, sha256sum: hash(TEA) },
          ],
          to_path: "2026/08.bean",
          include_from: "main.bean",
        },
      ]);
      expect(result).toMatchObject({
        message: "Moved 2 entries to 2026/08.bean",
        movedHashes: [H_CAKE, H_TEA],
        toPath: "2026/08.bean",
        includeAdded: true,
        commit: "c0ffee1",
        preview: [
          { path: "main.bean", text: CAKE },
          { path: "main.bean", text: TEA },
        ],
      });
      expect(verdict(result)).toBe(true);
      if (surface === "mcp") {
        expect(result).toMatchObject({
          dry_run: false,
          wrote: [
            { path: "main.bean" },
            { path: "2026/08.bean" },
            // main.bean gained the include; it is listed once.
          ],
          entryHashes: [H_CAKE, H_TEA],
        });
      } else {
        expect(result).toMatchObject({ dryRun: false });
      }
    } finally {
      await env.close();
    }
  });

  it("previews a move with the verdict and writes nothing", async () => {
    const env = await fixture();
    try {
      const { success, result } = await env.call(surface, {
        ...MOVE,
        dryRun: true,
      });
      expect(success).toBe(true);
      expect(env.commits).toHaveLength(0);
      // A preview asks the ledger for the verdict instead of a refusal.
      expect(env.moveSourceSlices.mock.calls[0][2]).toMatchObject({
        dryRun: true,
        allowInvalid: true,
      });
      expect(result).toMatchObject({
        message: "Would move 2 entries to 2026/08.bean",
        includeAdded: true,
        preview: [
          { path: "main.bean", text: CAKE },
          { path: "main.bean", text: TEA },
        ],
      });
      // GraphQL selects the nullable field as null; the others omit it.
      expect(result?.commit ?? undefined).toBeUndefined();
      expect(verdict(result)).toBe(true);
      if (surface === "mcp") expect(result).toMatchObject({ wrote: [] });
    } finally {
      await env.close();
    }
  });

  it.each([false, true])(
    "reports the new hash the ledger gives a rewritten entry (dryRun=%s, w31-routine/133)",
    async (dryRun) => {
      const H_CAKE_MOVED = "dd".repeat(16);
      const env = await fixture({ rehashed: { [H_CAKE]: H_CAKE_MOVED } });
      try {
        const { success, result } = await env.call(surface, {
          ...MOVE,
          ...(dryRun ? { dryRun: true } : {}),
        });
        expect(success).toBe(true);
        expect(result).toMatchObject({ movedHashes: [H_CAKE_MOVED, H_TEA] });
        if (surface === "mcp")
          expect(result).toMatchObject({ entryHashes: [H_CAKE_MOVED, H_TEA] });
      } finally {
        await env.close();
      }
    },
  );

  it.each([false, true])(
    "reports a duplicate twin's post-move suffixed hash on every surface (dryRun=%s, w31-routine/493)",
    async (dryRun) => {
      const env = await fixture({ rehashed: { [H_TEA]: H_TEA_DUP } });
      try {
        const { success, result } = await env.call(surface, {
          entries: [{ entryHash: H_TEA, sha256sum: hash(TEA) }],
          toPath: "2026.bean",
          ...(dryRun ? { dryRun: true } : {}),
        });
        expect(success).toBe(true);
        expect(result).toMatchObject({ movedHashes: [H_TEA_DUP] });
        if (surface === "mcp")
          expect(result).toMatchObject({ entryHashes: [H_TEA_DUP] });
      } finally {
        await env.close();
      }
    },
  );

  it("previews a breaking move as invalid, and refuses its commit unless allowInvalid", async () => {
    const env = await fixture({ breaks: true });
    try {
      const preview = await env.call(surface, { ...MOVE, dryRun: true });
      expect(preview.success).toBe(true);
      expect(verdict(preview.result)).toBe(false);
      const refused = await env.call(surface, MOVE);
      expect(refused).toMatchObject({
        success: false,
        code: "VALIDATION_FAILED",
      });
      // The refusal names the move, not the structured add it used to read as.
      expect(refused.message).toMatch(
        /^Validation failed for entries: moving these entries would introduce 1 new bean-check error: Balance failed/,
      );
      expect(env.commits).toHaveLength(0);
      const forced = await env.call(surface, { ...MOVE, allowInvalid: true });
      expect(forced.success).toBe(true);
      expect(env.commits).toHaveLength(1);
      // Every surface reports the ledger's projection for the commit too.
      expect(verdict(forced.result)).toBe(false);
    } finally {
      await env.close();
    }
  });

  it("moves an entry that already has an error without allowInvalid, reporting none as new (w31-routine/126)", async () => {
    const env = await fixture({ carries: true });
    try {
      const preview = await env.call(surface, { ...MOVE, dryRun: true });
      expect(verdict(preview.result)).toBe(true);
      const committed = await env.call(surface, MOVE);
      expect(committed.success).toBe(true);
      expect(env.commits).toHaveLength(1);
      expect(env.commits[0]).not.toHaveProperty("allowInvalid");
      // The error moved from main.bean to the target: the same one, not new.
      expect(verdict(committed.result)).toBe(true);
      const counts = (result: Record<string, unknown> | undefined) =>
        (result?.validation as Record<string, unknown> | undefined) ?? result;
      expect(counts(committed.result)).toMatchObject({
        errorsBefore: 1,
        errorsAfter: 1,
        newErrors: [],
      });
      if (surface === "mcp") {
        expect(committed.result?.summary).toBe(
          "Moved 2 entries to 2026/08.bean. No new bean-check errors.",
        );
      }
    } finally {
      await env.close();
    }
  });

  // w31-routine/284: the ledger leads this refusal with the path unquoted, so a
  // path of short words came back whole in a 2,072-character message.
  it("refuses an unloaded target named by short words quoting it bounded", async () => {
    const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
    const env = await fixture();
    try {
      const refused = await env.call(surface, {
        entries: ENTRIES,
        toPath: `${words}.bean`,
      });
      expect(refused).toMatchObject({ success: false, code: "BAD_USER_INPUT" });
      expect(refused.message).toMatch(
        new RegExp(`^${words.slice(0, 120)}… is not included by the ledger`),
      );
      expect(refused.message).not.toContain("w399");
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  it("refuses an unloaded target without includeFrom, and a stale checksum, by the same codes", async () => {
    const env = await fixture();
    try {
      await expect(
        env.call(surface, { entries: ENTRIES, toPath: "2026/08.bean" }),
      ).resolves.toMatchObject({ success: false, code: "BAD_USER_INPUT" });
      await expect(
        env.call(surface, {
          ...MOVE,
          entries: [{ entryHash: H_TEA, sha256sum: "0".repeat(64) }],
        }),
      ).resolves.toMatchObject({ success: false, code: "CONFLICT" });
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  it.each([
    [
      "an includeFrom the ledger does not load",
      { ...MOVE, includeFrom: "nowhere.bean" },
      "BAD_USER_INPUT",
    ],
    [
      "a target an entry already lives in",
      { entries: ENTRIES, toPath: "main.bean" },
      "BAD_USER_INPUT",
    ],
    [
      "an entry in a managed price include",
      { ...MOVE, entries: [{ entryHash: H_BTC, sha256sum: hash(BTC_PRICE) }] },
      "OPERATION_NOT_ALLOWED",
    ],
  ])(
    "refuses %s by the same code, writing nothing",
    async (_case, args, code) => {
      const env = await fixture();
      try {
        await expect(env.call(surface, args)).resolves.toMatchObject({
          success: false,
          code,
        });
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    },
  );

  it("refuses more than 1000 entries before reaching the ledger", async () => {
    const env = await fixture();
    try {
      const entries = Array.from({ length: 1001 }, () => ENTRIES[0]);
      const refused = await env.call(surface, { ...MOVE, entries });
      // REST refuses a body its schema rejects as VALIDATION_FAILED, as the
      // batch delete's cap does (w23-routine/103); the others read the service's cap.
      expect(refused).toMatchObject({
        success: false,
        code: surface === "rest" ? "VALIDATION_FAILED" : "BAD_USER_INPUT",
      });
      expect(refused.message).toMatch(/1000/);
      expect(env.moveSourceSlices).not.toHaveBeenCalled();
    } finally {
      await env.close();
    }
  });

  it("refuses the two spellings of a flag disagreeing, before reaching the ledger", async () => {
    const env = await fixture();
    try {
      await expect(
        env.call(surface, { ...MOVE, dryRun: true, dry_run: false }),
      ).resolves.toMatchObject({ success: false, code: "BAD_USER_INPUT" });
      expect(env.moveSourceSlices).not.toHaveBeenCalled();
    } finally {
      await env.close();
    }
  });

  it("refuses conflicting entryHash and entry_hash before reaching the ledger", async () => {
    const env = await fixture();
    try {
      const refused = await env.call(surface, {
        ...MOVE,
        entries: [
          { entryHash: H_CAKE, entry_hash: H_TEA, sha256sum: hash(CAKE) },
        ],
        dryRun: true,
      });
      expect(refused).toMatchObject({
        success: false,
        code: "BAD_USER_INPUT",
        message:
          "Pass entryHash or entry_hash (as list output spells it), not two different hashes.",
      });
      expect(env.moveSourceSlices).not.toHaveBeenCalled();
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  it("refuses a read-only collaborator before reaching the ledger", async () => {
    const env = await fixture({ readOnly: true });
    try {
      await expect(
        env.call(surface, { ...MOVE, toPath: "Main.bean" }),
      ).resolves.toMatchObject({
        success: false,
        code: "FORBIDDEN",
      });
      expect(env.getLedgerDirContent).not.toHaveBeenCalled();
      expect(env.moveSourceSlices).not.toHaveBeenCalled();
    } finally {
      await env.close();
    }
  });

  // w31-routine/046: malformed entry hashes are refused as BAD_USER_INPUT before
  // reaching the ledger, while valid :<n> duplicate hashes continue to work.
  it.each([
    ["", "entryHash"],
    ["   ", "entryHash"],
    ["not-a-hash", "entryHash"],
    ["not-a-hash", "entry_hash"],
  ] as const)(
    "refuses malformed entryHash %j (%s) as BAD_USER_INPUT before reaching the ledger",
    async (badHash, key) => {
      const env = await fixture();
      try {
        const refused = await env.call(surface, {
          ...MOVE,
          entries: [{ [key]: badHash, sha256sum: hash(TEA) }],
          dryRun: true,
        });
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: ENTRY_HASH_FORMAT_ERROR,
        });
        expect(env.moveSourceSlices).not.toHaveBeenCalled();
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    },
  );

  it("still accepts a valid :<n> duplicate entry hash", async () => {
    const env = await fixture();
    try {
      const res = await env.call(surface, {
        ...MOVE,
        entries: [{ entryHash: H_TEA_DUP, sha256sum: hash(TEA) }],
        dryRun: true,
      });
      expect(res.success).toBe(true);
      expect(env.moveSourceSlices).toHaveBeenCalledTimes(1);
    } finally {
      await env.close();
    }
  });

  // w31-routine/054: malformed sha256sum values are refused as BAD_USER_INPUT before
  // reaching the ledger, while mismatched valid 64-hex values return CONFLICT.
  it.each(["", "   ", "not-a-sha", H_TEA, hash(TEA).toUpperCase()] as const)(
    "refuses malformed sha256sum %j as BAD_USER_INPUT before reaching the ledger",
    async (badSha) => {
      const env = await fixture();
      try {
        const refused = await env.call(surface, {
          ...MOVE,
          entries: [{ entryHash: H_TEA, sha256sum: badSha }],
          dryRun: true,
        });
        // w31-routine/410: the hint names this surface's entry-context read; the
        // message named MCP's tools only.
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: SHA256_FORMAT_ERROR,
          hint: SHA256SUM_HINT,
        });
        expect(refused.hint).toContain(ENTRY_CONTEXT[surface]);
        if (surface === "rest") {
          expect(refused.status).toBe(400);
          expect(refused.metadata).toEqual({
            field: "sha256sum",
            hint: SHA256SUM_HINT,
          });
        } else if (surface === "gql") {
          expect(refused.metadata).toEqual({
            field: "sha256sum",
            hint: SHA256SUM_HINT,
          });
        }
        expect(env.moveSourceSlices).not.toHaveBeenCalled();
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    },
  );

  // w31-routine/086: portable twin and file-vs-folder collision checks refuse colliding
  // toPath values with CONFLICT on dry-run and commit alike across all surfaces.
  it.each([
    ["case twin", "Main.bean", /already exists as main\.bean/],
    [
      "Unicode NFD twin",
      "cafe\u0301.bean",
      /already exists as caf\u00e9\.bean/,
    ],
    [
      "invisible-character twin",
      "main\u200b.bean",
      /already exists as main\.bean/,
    ],
    [
      "case-colliding parent folder",
      "Books/2026.bean",
      /already exists as books/,
    ],
    [
      "nested file twin",
      "books/Jan.bean",
      /already exists as books\/jan\.bean/,
    ],
    [
      "path beneath existing file",
      "main.bean/sub.bean",
      /main\.bean is a file, not a folder/,
    ],
    ["existing folder at toPath", "books.bean", /it is an existing folder/],
  ] as const)(
    "refuses %s (%s) with CONFLICT before reaching the ledger",
    async (_label, toPath, pattern) => {
      const env = await fixture();
      try {
        for (const dryRun of [true, false]) {
          const refused = await env.call(surface, {
            entries: ENTRIES,
            toPath,
            includeFrom: "main.bean",
            dryRun,
          });
          expect(refused).toMatchObject({
            success: false,
            code: "CONFLICT",
          });
          expect(refused.message).toMatch(pattern);
          if (surface === "rest") {
            expect(refused.status).toBe(409);
          }
        }
        expect(env.moveSourceSlices).not.toHaveBeenCalled();
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    },
  );

  it("still allows moving into an exact-match existing file or brand-new folder", async () => {
    const env = await fixture();
    try {
      const intoExisting = await env.call(surface, {
        entries: ENTRIES,
        toPath: "2026.bean",
        dryRun: true,
      });
      expect(intoExisting.success).toBe(true);

      const intoNewDir = await env.call(surface, {
        entries: ENTRIES,
        toPath: "newdir/2026.bean",
        includeFrom: "main.bean",
        dryRun: true,
      });
      expect(intoNewDir.success).toBe(true);
      expect(env.moveSourceSlices).toHaveBeenCalledTimes(2);
    } finally {
      await env.close();
    }
  });

  // w31-routine/093: Beancount interprets `[` in `include` targets as a glob character
  // class, so adding an include line for a bracketed toPath breaks the ledger.
  it.each([true, false])(
    "refuses a bracketed toPath with includeFrom as BAD_USER_INPUT (dryRun=%s)",
    async (dryRun) => {
      const env = await fixture();
      try {
        for (const toPath of ["qa-20261124-[1].bean", "dir[1]/target.bean"]) {
          const refused = await env.call(surface, {
            entries: ENTRIES,
            toPath,
            includeFrom: "main.bean",
            dryRun,
          });
          expect(refused).toMatchObject({
            success: false,
            code: "BAD_USER_INPUT",
          });
          expect(refused.message).toMatch(/toPath/);
          expect(refused.message).toMatch(/glob metacharacter/);
          if (surface === "rest") {
            expect(refused.status).toBe(400);
            expect(refused.metadata).toMatchObject({ field: "toPath" });
          } else if (surface === "gql") {
            expect(refused.metadata).toMatchObject({ field: "toPath" });
          }
        }
        expect(env.moveSourceSlices).not.toHaveBeenCalled();
        expect(env.commits).toHaveLength(0);

        // Non-bracket control still succeeds.
        const control = await env.call(surface, {
          entries: ENTRIES,
          toPath: "qa-20261124-1.bean",
          includeFrom: "main.bean",
          dryRun,
        });
        expect(control.success).toBe(true);
        expect(env.moveSourceSlices).toHaveBeenCalledTimes(1);
      } finally {
        await env.close();
      }
    },
  );
});

describe("moveEntrySources description (w31-routine/017)", () => {
  it("says on every surface what a moved entry's text and hash become", async () => {
    const env = await fixture();
    try {
      const { tools } = await env.listTools();
      const descriptions = {
        mcp: tools.find((tool) => tool.name === "moveEntrySources")
          ?.description,
        rest: generateV1OpenAPIDocument().paths[
          "/api-gateway/v1/ledgers/{owner}/{name}/entries/move"
        ]?.post?.description,
        gql: schema.getMutationType()?.getFields().moveLedgerEntrySources
          ?.description,
      };
      for (const description of Object.values(descriptions)) {
        // Since w31-routine/016 the move writes a pushtag/pushmeta scope onto the
        // entry, so the text that arrives is not the text that left.
        expect(description).toContain(
          "An entry inside its file's pushtag or pushmeta scope keeps that scope's tags and metadata, written onto the entry",
        );
        expect(description).not.toMatch(/byte for byte/);
        // Since w31-routine/133 a document entry's relative filename is rewritten for
        // toPath's folder, which changes its hash.
        expect(description).toContain(
          "A document's relative filename is rewritten for toPath's folder, so movedHashes gives its new hash.",
        );
      }
    } finally {
      await env.close();
    }
  });
});

// w31-routine/067: models spell shell-style `./` paths on MCP; normalize toPath and
// includeFrom only at the MCP adapter so REST and GraphQL stay strict behind
// assertSafeRepoPath.
describe("dot-prefix path normalization on moveEntrySources (w31-routine/067)", () => {
  it("normalizes ./toPath and ./includeFrom on MCP and emits canonical paths", async () => {
    const env = await fixture();
    try {
      const preview = await env.call("mcp", {
        entries: ENTRIES,
        toPath: "./2026/08.bean",
        includeFrom: "./main.bean",
        dryRun: true,
      });
      expect(preview.success).toBe(true);
      expect(preview.result).toMatchObject({
        toPath: "2026/08.bean",
        message: "Would move 2 entries to 2026/08.bean",
      });
      expect(String(preview.result?.summary)).not.toContain("./");

      const commit = await env.call("mcp", {
        entries: ENTRIES,
        toPath: "././2026/08.bean",
        includeFrom: "././main.bean",
      });
      expect(commit.success).toBe(true);
      expect(env.commits).toEqual([
        {
          entries: [
            { entry_hash: H_CAKE, sha256sum: hash(CAKE) },
            { entry_hash: H_TEA, sha256sum: hash(TEA) },
          ],
          to_path: "2026/08.bean",
          include_from: "main.bean",
        },
      ]);
      expect(commit.result).toMatchObject({
        toPath: "2026/08.bean",
        message: "Moved 2 entries to 2026/08.bean",
        wrote: [{ path: "main.bean" }, { path: "2026/08.bean" }],
      });
    } finally {
      await env.close();
    }
  });

  it.each([
    "",
    ".",
    "./",
    "../x.bean",
    "./../x.bean",
    "a/../b.bean",
    "/abs.bean",
    ".\\x.bean",
  ])(
    "still refuses unsafe path %j on MCP for toPath and includeFrom with BAD_USER_INPUT",
    async (bad) => {
      const env = await fixture();
      try {
        const badTo = await env.call("mcp", {
          entries: ENTRIES,
          toPath: bad,
          includeFrom: "main.bean",
          dryRun: true,
        });
        expect(badTo).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });

        const badInclude = await env.call("mcp", {
          entries: ENTRIES,
          toPath: "2026/08.bean",
          includeFrom: bad,
          dryRun: true,
        });
        expect(badInclude).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });
        expect(env.moveSourceSlices).not.toHaveBeenCalled();
      } finally {
        await env.close();
      }
    },
  );

  it.each(["rest", "gql"] as const)(
    "still refuses ./ toPath and ./ includeFrom on %s with BAD_USER_INPUT",
    async (surface) => {
      const env = await fixture();
      try {
        const badTo = await env.call(surface, {
          entries: ENTRIES,
          toPath: "./2026/08.bean",
          includeFrom: "main.bean",
          dryRun: true,
        });
        expect(badTo).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });

        const badInclude = await env.call(surface, {
          entries: ENTRIES,
          toPath: "2026/08.bean",
          includeFrom: "./main.bean",
          dryRun: true,
        });
        expect(badInclude).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });
        expect(env.moveSourceSlices).not.toHaveBeenCalled();
      } finally {
        await env.close();
      }
    },
  );
});

// w31-routine/504: typed GraphQL clients bind unused nullable alias fields to
// explicit null; moveLedgerEntrySources must treat null as absent and return
// the required-field error when both spellings are null.
describe("GraphQL explicit null on entryHash/entry_hash alias (w31-routine/504)", () => {
  it.each([
    [
      "entryHash set, entry_hash null",
      [{ entryHash: H_CAKE, entry_hash: null, sha256sum: hash(CAKE) }],
      H_CAKE,
    ],
    [
      "entryHash null, entry_hash set",
      [{ entryHash: null, entry_hash: H_TEA, sha256sum: hash(TEA) }],
      H_TEA,
    ],
  ])(
    "accepts %s identically to omitting the unused twin",
    async (_label, entries, expectedHash) => {
      const baselineEnv = await fixture();
      let baselineResult: Record<string, unknown> | undefined;
      try {
        const baseline = await baselineEnv.call("gql", {
          ...MOVE,
          entries: [
            {
              entryHash: expectedHash,
              sha256sum: expectedHash === H_CAKE ? hash(CAKE) : hash(TEA),
            },
          ],
          dryRun: true,
        });
        expect(baseline.success).toBe(true);
        baselineResult = baseline.result;
      } finally {
        await baselineEnv.close();
      }

      const env = await fixture();
      try {
        const res = await env.call("gql", {
          ...MOVE,
          entries,
          dryRun: true,
        });
        expect(res.success).toBe(true);
        expect(res.result).toEqual(baselineResult);
        expect(env.moveSourceSlices).toHaveBeenCalledTimes(1);
        expect(env.moveSourceSlices.mock.calls[0][2].entries).toEqual([
          {
            entry_hash: expectedHash,
            sha256sum: expectedHash === H_CAKE ? hash(CAKE) : hash(TEA),
          },
        ]);
      } finally {
        await env.close();
      }
    },
  );

  it("refuses both entryHash and entry_hash null with the required-field error", async () => {
    const env = await fixture();
    try {
      const refused = await env.call("gql", {
        ...MOVE,
        entries: [{ entryHash: null, entry_hash: null, sha256sum: hash(CAKE) }],
        dryRun: true,
      });
      expect(refused).toMatchObject({
        success: false,
        code: "BAD_USER_INPUT",
        message:
          "entryHash is required (entry_hash, as list output spells it, also works).",
      });
      expect(env.moveSourceSlices).not.toHaveBeenCalled();
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });
});
