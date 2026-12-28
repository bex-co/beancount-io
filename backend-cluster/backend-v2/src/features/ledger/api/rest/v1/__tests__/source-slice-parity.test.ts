import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerJournalMutationResolver } from "../../../resolvers/ledger-journal-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { createHash } from "node:crypto";
import { BadUserInputError } from "@/shared/errors";
import { MAX_BULK_ENTRIES } from "@/features/ledger/utils/bulk-entries-cap";
import { SHA256SUM_HINT } from "@/features/ledger/utils/entry-hash-alias";
import { FavaApiError } from "@/foundation/fava/api-client";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
let resolver: LedgerJournalMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeEach(() => clearRateLimitShadows());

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

const BALANCE_FAILED =
  "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD (main.bean:84)";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const UNREAD_TOKEN = "Invalid token: 'usd'";
const original = '2026-09-01 * "Café" "Breakfast"\n';
const SLASHED_DATE = "2026/09/01";
/** The ledger service's wording, which backend-v2 maps to add its hint. */
const UNDASHED_REFUSAL = `newContent dates its entry ${SLASHED_DATE}; an entry edit takes YYYY-MM-DD: write ${SLASHED_DATE} as 2026-09-01`;
// Entry hashes are 32 lowercase hex digits (plus optional `:<n>` on repeated
// entries), as the ledger service issues them.
const ENTRY1 = "11".repeat(16);
const ENTRY2 = "22".repeat(16);
const ENTRY1_UPDATED = "33".repeat(16);
const ENTRY_OTHER = "44".repeat(16);
const ENTRY1_DUP = `${ENTRY1}:1`;
/** The groceries `open`, and the budget on it at budgets.bean:2 (w31-routine/170). */
const ENTRY_OPEN = "55".repeat(16);
const ENTRY_BUDGET = "66".repeat(16);
const GROCERIES_OPEN = "2026-01-01 open Expenses:Food:Groceries USD\n";
const GROCERIES_BUDGET =
  '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 500.00 USD\n';
const ORPHANED =
  "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee";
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
/** Each surface's own file update, which the entry-date hint names (w31-routine/410). */
const FILE_UPDATE: Record<string, string> = {
  mcp: "MCP `updateLedgerFiles`",
  gql: "GraphQL `updateLedgerFile`",
  rest: "REST `PUT` on the file",
};
const operations = {
  delete: {
    field: "deleteLedgerEntrySourceSlice",
    inputType: "DeleteSourceSliceInput",
    path: "/delete",
    method: "POST",
    fields: "message entryHash",
  },
  delete_many: {
    field: "deleteMultipleLedgerEntrySourceSlices",
    inputType: "DeleteMultiSourceSlicesInput",
    path: "/delete-many",
    method: "POST",
    fields: "message deletedCount",
  },
  update: {
    field: "updateLedgerEntrySourceSlice",
    inputType: "UpdateSourceSliceInput",
    path: "",
    method: "PUT",
    fields: "message entryHash newSha256sum newEntryHash unchanged",
  },
} as const;
type Operation = keyof typeof operations;
/** The ledger service's size refusal, word for word (w7/m10). */
const SIZE_REFUSAL =
  "This change would bring the ledger to 100.1 MB (it is 99.9 MB now), over its 100 MB size limit. Deleting files or entries frees space and always works. A higher plan on the ledger owner's account raises the limit.";
async function fixture(caller = identity) {
  const slices = new Map([
    [ENTRY1, original],
    [ENTRY2, "; second\n"],
    [ENTRY1_DUP, original],
    [ENTRY_OPEN, GROCERIES_OPEN],
    [ENTRY_BUDGET, GROCERIES_BUDGET],
  ]);
  const state = {
    writable: true,
    limited: false,
    /** The ledger service refuses for the owner's size limit (w7/m10). */
    sizeLimited: false,
    breaks: false,
    /** Opened ledger accounts consulted by custom-budget validation (w31-routine/096). */
    accounts: [
      "Assets:Cash",
      "Expenses:Food:Coffee",
      "Expenses:Food:Groceries",
    ],
    /**
     * The currencies each account's `open` names, at `main.bean:` its place
     * in `accounts`; an account not listed takes any (w1/444).
     */
    openCurrencies: {} as Record<string, string[]>,
    /**
     * The ledger's closes, at `main.bean:` their `lineno`: what the journal
     * answers for `Close` (w1/468).
     */
    closes: [] as { account: string; date: string; lineno: number }[],
    /** The sha of the commit the ledger reports for a write (w23-routine/m42). */
    commit: undefined as string | undefined,
  };
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  type Ref = {
    entry_hash: string;
    sha256sum: string;
    allowInvalid?: boolean;
    dryRun?: boolean;
  };
  function validate(ref: Ref) {
    const text = slices.get(ref.entry_hash);
    if (text === undefined || hash(text) !== ref.sha256sum)
      throw new BadUserInputError("Stale source fixture");
  }
  // The ledger service's reported projection (w23-routine/161): the triple rides
  // every write envelope, naming the would-be error when the write adds one.
  const BALANCE_MESSAGE =
    "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD";
  type NewError = {
    message: string;
    source: { filename: string; lineno: number };
  };
  // The ledger service's budget check (w31-routine/170): a write that drops the
  // groceries `open` and keeps its budget orphans the budget at
  // budgets.bean:2; the ledger's own tests and live check pin the rule.
  function orphans(refs: Ref[], newContent?: string): NewError[] {
    const writes = (hash: string) =>
      refs.some((ref) => ref.entry_hash === hash);
    const reopens = newContent?.includes(" open Expenses:Food:Groceries ");
    return writes(ENTRY_OPEN) && !reopens && !writes(ENTRY_BUDGET)
      ? [{ message: ORPHANED, source: { filename: "budgets.bean", lineno: 2 } }]
      : [];
  }
  function projected(
    body: { allowInvalid?: boolean },
    orphaned: NewError[] = [],
  ) {
    const broken =
      state.breaks && body.allowInvalid === true
        ? [
            {
              message: BALANCE_MESSAGE,
              source: { filename: "main.bean", lineno: 84 },
              code: "E2001",
            },
          ]
        : [];
    const added = [...broken, ...orphaned];
    return {
      errors_before: 0,
      errors_after: added.length,
      new_errors: added,
    };
  }
  // The ledger service's pre-commit projection (w21/m1): an edit or delete
  // that adds a bean-check error is refused unless the caller allows it.
  function refuseBreaking(
    body: { allowInvalid?: boolean },
    action: "update" | "delete",
    orphaned: NewError[] = [],
  ) {
    const named = [
      ...(state.breaks ? [BALANCE_FAILED] : []),
      ...orphaned.map(
        ({ message, source }) =>
          `${message} (${source.filename}:${source.lineno})`,
      ),
    ];
    if (named.length === 0 || body.allowInvalid === true) return;
    const subject = action === "update" ? "this edit" : "this deletion";
    const detail = named.join("; ");
    const error = `${subject} would introduce ${named.length} new bean-check error${named.length === 1 ? "" : "s"}: ${detail}`;
    throw new FavaApiError(error, 400, {
      error,
      code: "NEW_LEDGER_ERRORS",
      details: { count: named.length, detail, action },
    });
  }
  const deleteSourceSlice = jest.fn(async (_owner, _name, ref: Ref) => {
    validate(ref);
    const orphaned = orphans([ref]);
    refuseBreaking(ref, "delete", orphaned);
    if (ref.dryRun === true) {
      return envelope({
        message: `Would delete entry ${ref.entry_hash}`,
        entry_hash: ref.entry_hash,
        files: ["main.bean"],
        preview: [
          { path: "main.bean", text: slices.get(ref.entry_hash) ?? "" },
        ],
        ...projected(ref, orphaned),
      });
    }
    slices.delete(ref.entry_hash);
    return envelope({
      message: "Deleted",
      entry_hash: ref.entry_hash,
      files: ["main.bean"],
      ...(state.commit && { commit: state.commit }),
      ...projected(ref, orphaned),
    });
  });
  const deleteMultiSourceSlices = jest.fn(
    async (
      _owner: string,
      _name: string,
      body: { entries: Ref[]; allowInvalid?: boolean; dryRun?: boolean },
    ) => {
      body.entries.forEach(validate);
      const orphaned = orphans(body.entries);
      refuseBreaking(body, "delete", orphaned);
      if (body.dryRun === true) {
        const hashes = body.entries.map((ref) => ref.entry_hash);
        return envelope({
          message: `Would delete ${hashes.length} entries: ${hashes.join(", ")}`,
          deleted_hashes: hashes,
          files: ["main.bean", "2026/imports.bean"],
          preview: body.entries.map((ref) => ({
            path: "main.bean",
            text: slices.get(ref.entry_hash) ?? "",
          })),
          ...projected(body, orphaned),
        });
      }
      body.entries.forEach((ref) => slices.delete(ref.entry_hash));
      return envelope({
        message: "Deleted",
        deleted_hashes: body.entries.map((ref) => ref.entry_hash),
        // Each rewritten file once, as the ledger service reports them.
        files: ["main.bean", "2026/imports.bean"],
        ...(state.commit && { commit: state.commit }),
        ...projected(body, orphaned),
      });
    },
  );
  const updateSourceSlice = jest.fn(
    async (_owner, _name, body: Ref & { new_content: string }) => {
      validate(body);
      // The ledger service compares the file before and after (w23-routine/m43).
      const unchanged = slices.get(body.entry_hash) === body.new_content;
      // Its date rule (w31-routine/110): an edit that keeps a date spelled
      // `2026/09/01` is refused naming the rewrite; the entry's own text is not.
      if (!unchanged && body.new_content.startsWith(`${SLASHED_DATE} `)) {
        throw new FavaApiError(UNDASHED_REFUSAL, 400, {
          error: UNDASHED_REFUSAL,
          code: null,
          details: null,
        });
      }
      const orphaned = orphans([body], body.new_content);
      refuseBreaking(body, "update", orphaned);
      // The ledger service's commit-boundary check (w0/m6): the replacement
      // would take a free ledger past its directive limit.
      if (state.limited) {
        const error =
          "This ledger has reached its free-tier limit of 2 directives (this change would bring it to approximately 5). Deleting entries still works and is how to get back under the limit; upgrading removes it entirely.";
        throw new FavaApiError(error, 403, {
          error,
          code: "directive_limit_exceeded",
          details: { limit: 2, current: 5 },
        });
      }
      if (state.sizeLimited) {
        throw new FavaApiError(SIZE_REFUSAL, 403, {
          error: SIZE_REFUSAL,
          code: "repo_size_limit_exceeded",
          details: { limit: 102400, current: 102500, before: 102300 },
        });
      }
      // Text the engine drops (a currency in lower case, under allowInvalid)
      // leaves no entry and so no hash, in the ledger's words (w31-routine/636).
      const unread = body.new_content.includes(" usd");
      const newHash = unread ? null : ENTRY1_UPDATED;
      const unreadProjection = unread && {
        errors_after: 1,
        new_errors: [
          {
            message: UNREAD_TOKEN,
            source: { filename: "main.bean", lineno: 87 },
          },
        ],
      };
      if (body.dryRun === true) {
        return envelope({
          message: `Would update entry ${body.entry_hash}${unread ? ", but the new text is not read as an entry, so it would have no hash" : ""}`,
          entry_hash: newHash,
          new_sha256sum: hash(body.new_content),
          unchanged,
          new_entry_hash: newHash,
          files: ["2026/imports.bean"],
          preview: [{ path: "2026/imports.bean", text: body.new_content }],
          ...projected(body, orphaned),
          ...unreadProjection,
        });
      }
      slices.set(body.entry_hash, body.new_content);
      // The ledger service's wire contract: `entry_hash` is the entry's NEW
      // hash, repeated as `new_entry_hash`. A fake that echoed the request
      // here hid a summary that printed the new hash as the old one (w23-routine/007).
      return envelope({
        message: unread
          ? `Updated entry ${body.entry_hash}, but the new text is not read as an entry, so it has no hash: fix it by editing its file`
          : "Updated",
        entry_hash: newHash,
        new_sha256sum: hash(body.new_content),
        unchanged,
        new_entry_hash: newHash,
        files: ["2026/imports.bean"],
        ...(state.commit && { commit: state.commit }),
        ...projected(body, orphaned),
        ...unreadProjection,
      });
    },
  );
  const getLedgerAccounts = jest.fn(async () =>
    envelope(Object.fromEntries(state.accounts.map((a) => [a, {}]))),
  );
  const journal = {
    deleteSourceSlice,
    deleteMultiSourceSlices,
    updateSourceSlice,
  };
  const getJournal = jest.fn(
    async (
      _owner: string,
      _name: string,
      query?: { directive_types?: string[] },
    ) =>
      envelope(
        query?.directive_types?.includes("Close")
          ? {
              items: state.closes.map(({ account, date, lineno }) => ({
                directive_type: "Close",
                account,
                date,
                source: { path: "main.bean", lineno },
              })),
              total: state.closes.length,
            }
          : {
              items: state.accounts.map((account, index) => ({
                directive_type: "Open",
                account,
                currencies: state.openCurrencies[account] ?? null,
                source: { path: "main.bean", lineno: index + 1 },
              })),
              total: state.accounts.length,
            },
      ),
  );
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 42, private: true }) },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        collaborators: {
          getLedgerCollaboratorPermission: async () =>
            envelope({ permission: state.writable ? "write" : "read" }),
        },
      },
    }),
    getPublicApiClient: async () => ({
      // The opens a budget's currency is judged against ride the same client;
      // `journal` holds the writes alone, which the tests count.
      journal: { ...journal, getJournal },
      reports: { getLedgerAccounts },
    }),
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: caller.userId, ledger_username: "alice" }),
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
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      services: { ledgerJournal: service },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "source-slice-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    slices,
    state,
    journal,
    getLedgerAccounts,
    client,
    call: async (
      surface: string,
      operation: Operation,
      input: Record<string, unknown>,
      /** GraphQL fields to select besides the shared ones, so those stay pinned. */
      extraFields = "",
    ) => {
      const spec = operations[operation];
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/entry-source${spec.path}`,
          {
            method: spec.method,
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
          },
        );
        return {
          success: response.status === 200,
          status: response.status,
          result: await response.json(),
          errors: undefined,
          full: undefined,
        };
      }
      if (surface === "gql") {
        // A preview call selects the dry-run echo, like typed-add's
        // bulkEntries fixture (w23-routine/m7/t002).
        const fields =
          input.dryRun === true
            ? `${spec.fields} dryRun preview { path text } errorsBefore errorsAfter newErrors { message source code } valid`
            : spec.fields;
        const response = await graphql({
          schema,
          source: `mutation($input:${spec.inputType}!) { ${spec.field}(ledgerId:"alice/main",input:$input) { ${fields} ${extraFields} } }`,
          variableValues: { input },
          contextValue: { identity: caller, getCurrentIdentity: () => caller },
        });
        return {
          success: !response.errors,
          status: undefined,
          result: response.data?.[spec.field],
          errors: response.errors,
          full: undefined,
        };
      }
      // One MCP tool per operation (ADR 019, 2026-10-18).
      const response = await client.callTool({
        name: {
          update: "updateEntrySource",
          delete: "deleteEntrySource",
          delete_many: "deleteEntrySources",
        }[operation],
        arguments: {
          ...input,
          ...(caller.ledgerScope ? {} : { ledger: "alice/main" }),
        },
      });
      return {
        success: !response.isError,
        status: undefined,
        result: (response.structuredContent as { result?: unknown })?.result,
        errors: undefined,
        full: response.structuredContent,
      };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}
const args = (operation: Operation, stale = false) =>
  operation === "delete_many"
    ? {
        entries: [
          { entryHash: ENTRY1, sha256sum: hash(original) },
          {
            entryHash: ENTRY2,
            sha256sum: stale ? "0".repeat(64) : hash("; second\n"),
          },
        ],
      }
    : {
        entryHash: ENTRY1,
        sha256sum: stale ? "0".repeat(64) : hash(original),
        ...(operation === "update"
          ? { newContent: "; replacement café\n" }
          : {}),
      };

/**
 * w23-routine/m43: an edit whose text is the entry's own writes nothing. The ledger
 * service answers with the checksum the caller read, and every surface says so
 * instead of reporting "Updated" and listing the file it did not rewrite.
 */
describe.each(["rest", "gql", "mcp"])(
  "unchanged entry edit via %s",
  (surface) => {
    it.each([false, true])(
      "reports an identical text as unchanged (dry run: %s)",
      async (dry) => {
        const f = await fixture();
        try {
          const result = await f.call(
            surface,
            "update",
            dry
              ? { ...args("update"), newContent: original, dryRun: true }
              : { ...args("update"), newContent: original },
          );
          expect(result.success).toBe(true);
          expect(f.slices.get(ENTRY1)).toBe(original);
          expect(result.result).toMatchObject({
            unchanged: true,
            message: dry
              ? "Would change nothing: the entry already holds this text"
              : "No change: the entry already holds this text; nothing was written",
          });
          expect(result.result).not.toHaveProperty("commit");
          if (surface === "mcp") {
            expect(result.result).toMatchObject({ wrote: [] });
            expect((result.result as { summary: string }).summary).toMatch(
              new RegExp(
                `^(Would change nothing|No change): entry ${ENTRY1} already holds this text`,
              ),
            );
          }
        } finally {
          await f.close();
        }
      },
    );

    it("still reports a real change as changed", async () => {
      const f = await fixture();
      try {
        const result = await f.call(surface, "update", args("update"));
        expect(result.result).toMatchObject({ unchanged: false });
      } finally {
        await f.close();
      }
    });
  },
);

/**
 * w31-routine/636: an edit to dated text the engine does not read as an entry
 * (`49.75 usd`) leaves the line no entry. Every surface answered the request's
 * hash as the new one, and that hash answered NOT_FOUND to the next edit. Now
 * each says null and why, and MCP names the file edit that reaches the line.
 */
describe.each(["rest", "gql", "mcp"])(
  "an edit to text read as no entry via %s",
  (surface) => {
    const unread = "2026-08-29 balance Assets:Cash  49.75 usd\n";

    it.each([false, true])(
      "answers no hash, saying why (dry run: %s)",
      async (dry) => {
        const f = await fixture();
        try {
          const result = await f.call(
            surface,
            "update",
            {
              ...args("update"),
              newContent: unread,
              ...(dry ? { dryRun: true } : { allowInvalid: true }),
            },
            "message",
          );
          expect(result.success).toBe(true);
          expect(result.result).toMatchObject({
            entryHash: null,
            newEntryHash: null,
            unchanged: false,
            message: dry
              ? `Would update entry ${ENTRY1}, but the new text is not read as an entry, so it would have no hash`
              : `Updated entry ${ENTRY1}, but the new text is not read as an entry, so it has no hash: fix it by editing its file`,
          });
          expect(f.slices.get(ENTRY1)).toBe(dry ? original : unread);
          if (surface === "mcp") {
            const mcp = result.result as {
              summary: string;
              entryHashes: string[];
            };
            expect(mcp.entryHashes).toEqual([]);
            expect(mcp.summary).toBe(
              dry
                ? `Would update entry ${ENTRY1}, but the new text is not read as an entry, so it would have no hash. 1 new bean-check error: ${UNREAD_TOKEN} (main.bean:87)`
                : `Updated entry ${ENTRY1}, but the new text is not read as an entry, so it has no hash: fix it with updateLedgerFiles (old_string). 1 new bean-check error: ${UNREAD_TOKEN} (main.bean:87)`,
            );
          }
        } finally {
          await f.close();
        }
      },
    );

    it("still names the new hash of text that is an entry", async () => {
      const f = await fixture();
      try {
        const result = await f.call(surface, "update", args("update"));
        expect(result.result).toMatchObject({
          entryHash: ENTRY1_UPDATED,
          newEntryHash: ENTRY1_UPDATED,
        });
        if (surface === "mcp") {
          expect(result.result).toMatchObject({
            entryHashes: [ENTRY1_UPDATED],
            summary: expect.stringContaining(`(new hash ${ENTRY1_UPDATED})`),
          });
        }
      } finally {
        await f.close();
      }
    });
  },
);

/**
 * w31-routine/110: since w31-routine/106 the ledger serves a `2026/09/01` entry's text as
 * written. Resent as served it writes nothing on every surface; an edit that
 * keeps the spelling is refused naming the rewrite, with a hint that says the
 * dashed date loads the same, not MCP's generic "fix the named argument".
 */
describe.each(["rest", "gql", "mcp"])(
  "a slash-dated entry edit via %s",
  (surface) => {
    const slashed = original.replace("2026-09-01", SLASHED_DATE);

    it("reports the entry's own text as unchanged", async () => {
      const f = await fixture();
      f.slices.set(ENTRY1, slashed);
      try {
        const result = await f.call(surface, "update", {
          entryHash: ENTRY1,
          sha256sum: hash(slashed),
          newContent: slashed,
        });
        expect(result.success).toBe(true);
        expect(result.result).toMatchObject({ unchanged: true });
        expect(f.slices.get(ENTRY1)).toBe(slashed);
      } finally {
        await f.close();
      }
    });

    it("refuses an edit that keeps the spelling, naming the rewrite", async () => {
      const f = await fixture();
      f.slices.set(ENTRY1, slashed);
      try {
        const result = await f.call(surface, "update", {
          entryHash: ENTRY1,
          sha256sum: hash(slashed),
          newContent: slashed.replace("Breakfast", "Brunch"),
        });
        expect(result.success).toBe(false);
        expect(f.slices.get(ENTRY1)).toBe(slashed);
        // w31-routine/410: and the file update that keeps the spelling is this
        // surface's own; it named MCP's `updateLedgerFiles` on all three.
        const hint = expect.stringMatching(
          new RegExp(
            `^Beancount reads ${SLASHED_DATE} as 2026-09-01, so the entry loads the same.*${FILE_UPDATE[surface]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
          ),
        );
        if (surface === "rest") {
          expect(result.result).toMatchObject({
            ok: false,
            error: {
              code: "BAD_USER_INPUT",
              message: UNDASHED_REFUSAL,
              metadata: { field: "newContent", hint },
            },
          });
        } else if (surface === "gql") {
          expect(result.errors?.[0]?.originalError).toMatchObject({
            category: "BAD_USER_INPUT",
            message: UNDASHED_REFUSAL,
            metadata: { field: "newContent", hint },
          });
        } else {
          expect(result.full).toMatchObject({
            ok: false,
            error: { code: "BAD_USER_INPUT", message: UNDASHED_REFUSAL, hint },
          });
        }
      } finally {
        await f.close();
      }
    });
  },
);

describe.each(["rest", "gql", "mcp"])("source edits via %s", (surface) => {
  describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
    it.each([identity, { ...identity, ledgerScope: undefined }])(
      "preserves effects and output for %j",
      async (caller) => {
        const f = await fixture(caller);
        try {
          const result = await f.call(surface, operation, args(operation));
          expect(result.success).toBe(true);
          const emptyValidation = {
            errorsBefore: 0,
            errorsAfter: 0,
            newErrors: [],
            valid: true,
          };
          if (operation === "update") {
            expect(f.slices.get(ENTRY1)).toBe("; replacement café\n");
            const updated = {
              message: "Updated",
              entryHash: ENTRY1_UPDATED,
              newSha256sum: hash("; replacement café\n"),
              newEntryHash: ENTRY1_UPDATED,
              unchanged: false,
            };
            // REST echoes dryRun with its preview; MCP spells the echo
            // dry_run; GraphQL keeps its narrow selections (w23-routine/m7/t003).
            expect(result.result).toEqual(
              surface === "mcp"
                ? {
                    ...updated,
                    dry_run: false,
                    preview: [],
                    summary: `Updated entry ${ENTRY1} (new hash ${ENTRY1_UPDATED}). No new bean-check errors.`,
                    // w23-routine/042: the file the ledger rewrote, not always [].
                    wrote: [{ path: "2026/imports.bean" }],
                    entryHashes: [ENTRY1_UPDATED],
                    validation: emptyValidation,
                  }
                : surface === "rest"
                  ? {
                      ...updated,
                      dryRun: false,
                      preview: [],
                      ...emptyValidation,
                    }
                  : updated,
            );
          } else if (operation === "delete_many") {
            expect(f.slices.has(ENTRY1)).toBe(false);
            const deleted = { message: "Deleted", deletedCount: 2 };
            expect(result.result).toEqual(
              surface === "mcp"
                ? {
                    ...deleted,
                    dry_run: false,
                    preview: [],
                    summary: "Deleted 2 entries. No new bean-check errors.",
                    wrote: [
                      { path: "main.bean" },
                      { path: "2026/imports.bean" },
                    ],
                    entryHashes: [ENTRY1, ENTRY2],
                    validation: emptyValidation,
                  }
                : surface === "rest"
                  ? {
                      ...deleted,
                      dryRun: false,
                      preview: [],
                      ...emptyValidation,
                    }
                  : deleted,
            );
          } else {
            expect(f.slices.has(ENTRY1)).toBe(false);
            const deleted = { message: "Deleted", entryHash: ENTRY1 };
            expect(result.result).toEqual(
              surface === "mcp"
                ? {
                    ...deleted,
                    dry_run: false,
                    preview: [],
                    summary: `Deleted entry ${ENTRY1}. No new bean-check errors.`,
                    wrote: [{ path: "main.bean" }],
                    entryHashes: [ENTRY1],
                    validation: emptyValidation,
                  }
                : surface === "rest"
                  ? {
                      ...deleted,
                      dryRun: false,
                      preview: [],
                      ...emptyValidation,
                    }
                  : deleted,
            );
          }
          expect(f.slices.has(ENTRY2)).toBe(operation !== "delete_many");
        } finally {
          await f.close();
        }
      },
    );
    it("refuses a stale hash without any partial change", async () => {
      const f = await fixture();
      const before = [...f.slices];
      try {
        expect(
          (await f.call(surface, operation, args(operation, true))).success,
        ).toBe(false);
        expect([...f.slices]).toEqual(before);
      } finally {
        await f.close();
      }
    });
    it("refuses revoked access before the ledger write", async () => {
      const f = await fixture();
      f.state.writable = false;
      try {
        expect(
          (await f.call(surface, operation, args(operation))).success,
        ).toBe(false);
        for (const call of Object.values(f.journal))
          expect(call).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
    it("accepts the other surface's preview spelling", async () => {
      const f = await fixture();
      const before = [...f.slices];
      try {
        const result = await f.call(surface, operation, {
          ...args(operation),
          // w23-routine/m9/t002: the twin spelling previews exactly like the
          // native one — MCP's dry_run on REST/GraphQL, their dryRun
          // on MCP.
          ...(surface === "mcp" ? { dryRun: true } : { dry_run: true }),
        });
        expect(result.success).toBe(true);
        expect([...f.slices]).toEqual(before);
        const called = Object.values(f.journal).filter(
          (call) => call.mock.calls.length > 0,
        );
        expect(called).toHaveLength(1);
        expect(called[0].mock.calls[0][2]).toMatchObject({ dryRun: true });
      } finally {
        await f.close();
      }
    });
    it("refuses one true and one false preview flag", async () => {
      const f = await fixture();
      try {
        const result = await f.call(surface, operation, {
          ...args(operation),
          dry_run: true,
          dryRun: false,
        });
        expect(result.success).toBe(false);
        for (const call of Object.values(f.journal))
          expect(call).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
    // w23-routine/m9/t007: agreement is not a conflict — both true previews.
    it("accepts both preview spellings when they agree", async () => {
      const f = await fixture();
      const before = [...f.slices];
      try {
        const result = await f.call(surface, operation, {
          ...args(operation),
          dry_run: true,
          dryRun: true,
        });
        expect(result.success).toBe(true);
        expect([...f.slices]).toEqual(before);
        const called = Object.values(f.journal).filter(
          (call) => call.mock.calls.length > 0,
        );
        expect(called).toHaveLength(1);
        expect(called[0].mock.calls[0][2]).toMatchObject({ dryRun: true });
      } finally {
        await f.close();
      }
    });
  });
});

// A preview (w23-routine/m7/t003) resolves the slice and runs every check, threads
// the flag past the ledger hop, reports what it WOULD change, and writes
// nothing: no slice touched, no files echoed, no hashes minted.
describe.each(["rest", "gql", "mcp"])(
  "source-slice preview via %s",
  (surface) => {
    const previewArgs = (operation: Operation): Record<string, unknown> => ({
      ...(args(operation) as Record<string, unknown>),
      ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
    });
    const journalKey = (operation: Operation) =>
      operation === "update"
        ? "updateSourceSlice"
        : operation === "delete"
          ? "deleteSourceSlice"
          : "deleteMultiSourceSlices";
    const replacement = "; replacement café\n";
    describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
      it("previews without writing, threading dryRun past the hop", async () => {
        const f = await fixture();
        const before = [...f.slices];
        try {
          const result = await f.call(
            surface,
            operation,
            previewArgs(operation),
          );
          expect(result.success).toBe(true);
          expect([...f.slices]).toEqual(before);
          // The hop body is the third call argument on every op; the
          // generated client passes a fourth config argument on some.
          const hop = f.journal[journalKey(operation)];
          expect(hop).toHaveBeenCalledTimes(1);
          expect(hop.mock.calls[0][2]).toMatchObject({ dryRun: true });
          const emptyValidation = {
            errorsBefore: 0,
            errorsAfter: 0,
            newErrors: [],
            valid: true,
          };
          if (operation === "update") {
            const would = {
              message: `Would update entry ${ENTRY1}`,
              entryHash: ENTRY1_UPDATED,
              newSha256sum: hash(replacement),
              newEntryHash: ENTRY1_UPDATED,
              unchanged: false,
              ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
              preview: [{ path: "2026/imports.bean", text: replacement }],
            };
            expect(result.result).toEqual(
              surface === "mcp"
                ? {
                    ...would,
                    summary: `Would update entry ${ENTRY1} (new hash ${ENTRY1_UPDATED}). No new bean-check errors.`,
                    wrote: [],
                    entryHashes: [ENTRY1_UPDATED],
                    validation: emptyValidation,
                  }
                : { ...would, ...emptyValidation },
            );
          } else if (operation === "delete_many") {
            const would = {
              message: `Would delete 2 entries: ${ENTRY1}, ${ENTRY2}`,
              deletedCount: 2,
              ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
              preview: [
                { path: "main.bean", text: original },
                { path: "main.bean", text: "; second\n" },
              ],
            };
            expect(result.result).toEqual(
              surface === "mcp"
                ? {
                    ...would,
                    summary:
                      "Would delete 2 entries. No new bean-check errors.",
                    wrote: [],
                    entryHashes: [ENTRY1, ENTRY2],
                    validation: emptyValidation,
                  }
                : { ...would, ...emptyValidation },
            );
          } else {
            const would = {
              message: `Would delete entry ${ENTRY1}`,
              entryHash: ENTRY1,
              ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
              preview: [{ path: "main.bean", text: original }],
            };
            expect(result.result).toEqual(
              surface === "mcp"
                ? {
                    ...would,
                    summary: `Would delete entry ${ENTRY1}. No new bean-check errors.`,
                    wrote: [],
                    entryHashes: [ENTRY1],
                    validation: emptyValidation,
                  }
                : { ...would, ...emptyValidation },
            );
          }
        } finally {
          await f.close();
        }
      });
    });
    // The same checks as a commit: an empty replacement is refused by the
    // service guard before the hop, even as a preview.
    it("still refuses an empty replacement on a preview", async () => {
      const f = await fixture();
      const before = [...f.slices];
      try {
        const result = await f.call(surface, "update", {
          ...previewArgs("update"),
          newContent: "  \n",
        });
        expect(result.success).toBe(false);
        expect([...f.slices]).toEqual(before);
        for (const call of Object.values(f.journal))
          expect(call).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w23-routine/161: a forced breaking preview reports the would-be errors instead of
// diffing a no-op write — the flag suppresses only the refusal.
describe.each(["rest", "gql", "mcp"])(
  "forced breaking preview via %s",
  (surface) => {
    const previewArgs = (operation: Operation): Record<string, unknown> => ({
      ...(args(operation) as Record<string, unknown>),
      ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
    });
    describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
      it("reports the would-be errors without writing", async () => {
        const f = await fixture();
        f.state.breaks = true;
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, {
            ...previewArgs(operation),
            allowInvalid: true,
          });
          expect(result.success).toBe(true);
          expect([...f.slices]).toEqual(before);
          const body = result.result as Record<string, any>;
          const breaking = {
            errorsBefore: 0,
            errorsAfter: 1,
            // GraphQL carries the engine's code as well (w1/220).
            newErrors: [
              {
                message:
                  "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD",
                source: "main.bean:84",
                code: "E2001",
              },
            ],
            valid: false,
          };
          if (surface === "mcp") {
            expect(body.validation).toEqual(breaking);
            expect(body.summary).toContain(
              "1 new bean-check error: Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD (main.bean:84)",
            );
          } else {
            expect(body).toMatchObject(breaking);
          }
        } finally {
          await f.close();
        }
      });
    });
  },
);

// w23-routine/m3/t001: list output spells the hash `entry_hash`, so every entry tool
// accepts that spelling on every surface; two different hashes refuse rather
// than guess.
// w23-routine/m42: an agent that edits or deletes an entry can name the commit it made.
describe.each(["rest", "gql", "mcp"])(
  "the commit of a slice write via %s",
  (surface) => {
    it.each(Object.keys(operations) as Operation[])(
      "%s reports the sha the ledger made, and none for a preview",
      async (operation) => {
        // A write changes the ledger, so the preview gets its own; one at a
        // time, because GraphQL reaches the fixture built last.
        const f = await fixture();
        try {
          f.state.commit = "abc123def";
          const written = await f.call(
            surface,
            operation,
            args(operation),
            "commit",
          );
          expect(written.success).toBe(true);
          expect(written.result).toMatchObject({ commit: "abc123def" });
        } finally {
          await f.close();
        }
        // A preview makes no commit, so the ledger names none.
        const g = await fixture();
        try {
          const previewed = await g.call(
            surface,
            operation,
            {
              ...args(operation),
              ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
            },
            "commit",
          );
          expect(previewed.success).toBe(true);
          expect(
            (previewed.result as { commit?: string | null }).commit ??
              undefined,
          ).toBeUndefined();
        } finally {
          await g.close();
        }
      },
    );
  },
);

describe.each(["rest", "gql", "mcp"])("entry_hash alias via %s", (surface) => {
  const snake = (operation: Operation): Record<string, unknown> => {
    const input = args(operation) as Record<string, unknown>;
    if (operation === "delete_many") {
      return {
        entries: (input.entries as Array<Record<string, unknown>>).map(
          ({ entryHash, ...rest }) => ({ ...rest, entry_hash: entryHash }),
        ),
      };
    }
    const { entryHash, ...rest } = input;
    return { ...rest, entry_hash: entryHash };
  };
  describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
    it("accepts the snake spelling list output uses", async () => {
      const f = await fixture();
      try {
        const result = await f.call(surface, operation, snake(operation));
        expect(result.success).toBe(true);
      } finally {
        await f.close();
      }
    });

    it("refuses two different hashes without touching the ledger", async () => {
      const f = await fixture();
      const before = [...f.slices];
      try {
        const input = args(operation) as Record<string, unknown>;
        const conflict =
          operation === "delete_many"
            ? {
                entries: [
                  {
                    entryHash: ENTRY1,
                    entry_hash: ENTRY_OTHER,
                    sha256sum: hash(original),
                  },
                ],
              }
            : { ...input, entry_hash: ENTRY_OTHER };
        expect((await f.call(surface, operation, conflict)).success).toBe(
          false,
        );
        expect([...f.slices]).toEqual(before);
        for (const call of Object.values(f.journal))
          expect(call).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  });
});

// w31-routine/504: typed GraphQL clients bind unused nullable alias input fields
// to explicit null; that must match omitting the unused twin across update,
// delete, and delete-many, and both-null must return the required-field error
// rather than the hash-format error.
describe("GraphQL explicit null on entryHash/entry_hash alias (w31-routine/504)", () => {
  const withNullTwin = (
    operation: Operation,
    pair: { entryHash: string | null; entry_hash: string | null },
    dryRun = true,
  ): Record<string, unknown> => {
    if (operation === "delete_many") {
      return {
        entries: [{ ...pair, sha256sum: hash(original) }],
        dryRun,
      };
    }
    return {
      ...pair,
      sha256sum: hash(original),
      ...(operation === "update" ? { newContent: original } : {}),
      dryRun,
    };
  };

  describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
    it.each([
      [
        "entryHash set, entry_hash null",
        { entryHash: ENTRY1, entry_hash: null },
      ],
      [
        "entryHash null, entry_hash set",
        { entryHash: null, entry_hash: ENTRY1 },
      ],
    ])(
      "accepts %s identically to omitting the unused twin",
      async (_label, pair) => {
        const baselineFixture = await fixture();
        let baselineResult: unknown;
        try {
          const omittedInput =
            operation === "delete_many"
              ? {
                  entries: [{ entryHash: ENTRY1, sha256sum: hash(original) }],
                  dryRun: true,
                }
              : {
                  entryHash: ENTRY1,
                  sha256sum: hash(original),
                  ...(operation === "update" ? { newContent: original } : {}),
                  dryRun: true,
                };
          const baseline = await baselineFixture.call(
            "gql",
            operation,
            omittedInput,
          );
          expect(baseline.success).toBe(true);
          baselineResult = baseline.result;
        } finally {
          await baselineFixture.close();
        }

        const f = await fixture();
        try {
          const result = await f.call(
            "gql",
            operation,
            withNullTwin(operation, pair),
          );
          expect(result.success).toBe(true);
          expect(result.result).toEqual(baselineResult);
        } finally {
          await f.close();
        }
      },
    );

    it("refuses both entryHash and entry_hash null with the required-field error", async () => {
      const f = await fixture();
      try {
        const result = await f.call(
          "gql",
          operation,
          withNullTwin(operation, { entryHash: null, entry_hash: null }),
        );
        expect(result.success).toBe(false);
        expect(result.errors?.[0]?.originalError).toMatchObject({
          category: "BAD_USER_INPUT",
          message:
            "entryHash is required (entry_hash, as list output spells it, also works).",
        });
        for (const call of Object.values(f.journal))
          expect(call).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  });
});

// The ledger service refuses a source-slice update past the directive limit at
// its commit boundary (w0/m6); every surface must refuse it the same way, with
// the limit and the projected count, and change nothing.
describe.each(["rest", "gql", "mcp"])(
  "a source edit past the directive limit via %s",
  (surface) => {
    it("is refused with the limit and the projected count", async () => {
      const f = await fixture();
      f.state.limited = true;
      const before = [...f.slices];
      try {
        const result = await f.call(surface, "update", args("update"));
        expect(result.success).toBe(false);
        expect([...f.slices]).toEqual(before);
        const limit = { resource: "directives", limit: 2, current: 5 };
        const message = expect.stringContaining(
          "free-tier limit of 2 directives",
        );
        if (surface === "rest") {
          expect(result.result).toMatchObject({
            ok: false,
            error: { code: "RESOURCE_LIMIT_REACHED", message, metadata: limit },
          });
        } else if (surface === "gql") {
          // Raw `graphql()` bypasses Apollo's formatError; the error itself
          // carries what formatError copies into `extensions`.
          const refusal = result.errors?.[0]?.originalError as
            | { category?: string; metadata?: unknown }
            | undefined;
          expect(refusal).toMatchObject({
            category: "RESOURCE_LIMIT_REACHED",
            metadata: limit,
          });
        } else {
          expect(result.full).toMatchObject({
            ok: false,
            error: { code: "RESOURCE_LIMIT_REACHED", message },
          });
        }
      } finally {
        await f.close();
      }
    });
  },
);

// The ledger service refuses a source edit that would grow the ledger past its
// owner's size limit (w7/m10); every surface reports the owner's limit, the
// sizes in KB and how to free space, and changes nothing.
describe.each(["rest", "gql", "mcp"])(
  "a source edit past the size limit via %s",
  (surface) => {
    it("is refused with the owner's limit and the projected size", async () => {
      const f = await fixture();
      f.state.sizeLimited = true;
      const before = [...f.slices];
      try {
        const result = await f.call(surface, "update", args("update"));
        expect(result.success).toBe(false);
        expect([...f.slices]).toEqual(before);
        const limit = {
          resource: "ledgerSizeKb",
          limit: 102400,
          current: 102500,
          limitOwner: "LEDGER_OWNER",
        };
        if (surface === "rest") {
          expect(result.result).toMatchObject({
            ok: false,
            error: {
              code: "RESOURCE_LIMIT_REACHED",
              message: SIZE_REFUSAL,
              metadata: limit,
            },
          });
        } else if (surface === "gql") {
          const refusal = result.errors?.[0]?.originalError as
            | { category?: string; metadata?: unknown; message?: string }
            | undefined;
          expect(refusal).toMatchObject({
            category: "RESOURCE_LIMIT_REACHED",
            message: SIZE_REFUSAL,
            metadata: limit,
          });
        } else {
          // MCP keeps the sizes and the way to free space, and drops the
          // sentence about a plan (ADR 019).
          expect(result.full).toMatchObject({
            ok: false,
            error: {
              code: "RESOURCE_LIMIT_REACHED",
              limitOwner: "LEDGER_OWNER",
              message:
                "This change would bring the ledger to 100.1 MB (it is 99.9 MB now), over its 100 MB size limit. Deleting files or entries frees space and always works.",
            },
          });
        }
      } finally {
        await f.close();
      }
    });
  },
);

// A race lost at the ledger (409, w23-routine/m1) must read CONFLICT on every
// surface — the code whose retry loop is re-read + resend — never a silent
// success and never FORBIDDEN.
describe.each(["rest", "gql", "mcp"])(
  "a source edit that loses its race via %s",
  (surface) => {
    it.each(["update", "delete", "delete_many"] as Operation[])(
      "reports a ledger 409 on %s as CONFLICT",
      async (operation) => {
        const f = await fixture();
        const key =
          operation === "update"
            ? "updateSourceSlice"
            : operation === "delete"
              ? "deleteSourceSlice"
              : "deleteMultiSourceSlices";
        f.journal[key].mockRejectedValueOnce(
          new FavaApiError(
            "Entry conflict: it has changed since it was loaded; refresh and retry",
            409,
            { error: "Entry conflict" },
          ),
        );
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, args(operation));
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          if (surface === "rest") {
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "CONFLICT" },
            });
          } else if (surface === "gql") {
            const refusal = result.errors?.[0]?.originalError as
              | { category?: string }
              | undefined;
            expect(refusal?.category).toBe("CONFLICT");
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: { code: "CONFLICT" },
            });
          }
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w5/m15: a document an `option "documents"` folder supplies has no line in
// the ledger, and its edit or delete answered NOT_FOUND, telling the caller
// its hash was stale. The ledger now refuses it naming the file; every
// surface must carry that refusal as OPERATION_NOT_ALLOWED with the ledger's
// words, and change nothing.
describe.each(["rest", "gql", "mcp"])(
  "a source edit of a document the documents folder supplies via %s",
  (surface) => {
    const error = `Operation 'edit discovered document' not allowed: docs/Expenses/Food/Coffee/2026-08-05.receipt.txt is a document the ledger's "documents" folder supplies, with no line in any ledger file; rename, move or delete that file instead`;
    it.each([
      ["update", "updateSourceSlice"],
      ["delete", "deleteSourceSlice"],
      ["delete_many", "deleteMultiSourceSlices"],
    ] as const)(
      "refuses %s naming the file, not as NOT_FOUND",
      async (operation, key) => {
        const f = await fixture();
        f.journal[key].mockRejectedValueOnce(
          new FavaApiError(error, 403, { error }),
        );
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, args(operation));
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          const refusal =
            surface === "rest"
              ? (result.result as { error: { code: string; message: string } })
                  .error
              : surface === "gql"
                ? {
                    code: (
                      result.errors?.[0]?.originalError as
                        | { category?: string }
                        | undefined
                    )?.category,
                    message: result.errors?.[0]?.message,
                  }
                : (result.full as { error: { code: string; message: string } })
                    .error;
          expect(refusal).toMatchObject({
            code: "OPERATION_NOT_ALLOWED",
            message: error,
          });
        } finally {
          await f.close();
        }
      },
    );
  },
);

// A commit-step failure at the ledger (Gitea 5xx, w23-routine/m1) must read
// retryable on every surface — SERVICE_UNAVAILABLE, never FORBIDDEN for an
// authorized credential, and never a silent success.
describe.each(["rest", "gql", "mcp"])(
  "a source edit whose commit fails at the ledger via %s",
  (surface) => {
    it.each(["update", "delete", "delete_many"] as Operation[])(
      "reports a ledger 503 on %s as SERVICE_UNAVAILABLE",
      async (operation) => {
        const f = await fixture();
        const key =
          operation === "update"
            ? "updateSourceSlice"
            : operation === "delete"
              ? "deleteSourceSlice"
              : "deleteMultiSourceSlices";
        f.journal[key].mockRejectedValueOnce(
          new FavaApiError("Gitea is temporarily unavailable", 503, {
            error: "Gitea is temporarily unavailable",
          }),
        );
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, args(operation));
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          if (surface === "rest") {
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "SERVICE_UNAVAILABLE" },
            });
          } else if (surface === "gql") {
            const refusal = result.errors?.[0]?.originalError as
              | { category?: string }
              | undefined;
            expect(refusal?.category).toBe("SERVICE_UNAVAILABLE");
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: { code: "SERVICE_UNAVAILABLE" },
            });
          }
        } finally {
          await f.close();
        }
      },
    );
  },
);

// The ledger service refuses an edit or delete that would add a bean-check
// error (w21/m1). Every surface must refuse it as structured adds are refused
// (w0/m2) — VALIDATION_FAILED naming the new error in newLedgerErrors — change
// nothing, and commit the same request when it carries allowInvalid.
describe.each(["rest", "gql", "mcp"])(
  "a source edit that would break the ledger via %s",
  (surface) => {
    describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
      const subject = operation === "update" ? "this edit" : "this deletion";

      it("is refused with the new error named, changing nothing", async () => {
        const f = await fixture();
        f.state.breaks = true;
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, args(operation));
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          const message = expect.stringContaining(
            `${subject} would introduce 1 new bean-check error: ${BALANCE_FAILED}`,
          );
          const metadata = {
            field: "entry",
            newLedgerErrors: BALANCE_FAILED,
          };
          if (surface === "rest") {
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "VALIDATION_FAILED", message, metadata },
            });
          } else if (surface === "gql") {
            // Raw `graphql()` bypasses Apollo's formatError, which copies
            // the category and metadata into `extensions`.
            expect(result.errors?.[0]?.originalError).toMatchObject({
              category: "VALIDATION_FAILED",
              message,
              metadata,
            });
          } else {
            // MCP carries the same field (w23-routine/077), past its output schema.
            expect(result.full).toMatchObject({
              ok: false,
              error: {
                code: "VALIDATION_FAILED",
                message,
                hint: expect.stringContaining("allowInvalid: true"),
                newLedgerErrors: BALANCE_FAILED,
              },
            });
          }
        } finally {
          await f.close();
        }
      });

      // w23-routine/221: a preview of a breaking edit reports the would-be error with
      // `valid:false` instead of refusing, and changes nothing; the same
      // request without `dry_run` is still refused (the next test's mirror).
      it("previews a breaking edit as invalid without allowInvalid, changing nothing", async () => {
        const f = await fixture();
        f.state.breaks = true;
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, {
            ...(args(operation) as Record<string, unknown>),
            ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
          });
          expect(result.success).toBe(true);
          expect([...f.slices]).toEqual(before);
          const body = result.result as Record<string, any>;
          const validation = surface === "mcp" ? body.validation : body;
          expect(validation).toMatchObject({
            valid: false,
            newErrors: [{ message: expect.stringContaining("Balance failed") }],
          });
        } finally {
          await f.close();
        }
      });

      it("still refuses the commit of a breaking edit, changing nothing", async () => {
        const f = await fixture();
        f.state.breaks = true;
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, args(operation));
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          const message = expect.stringContaining(
            `${subject} would introduce 1 new bean-check error: ${BALANCE_FAILED}`,
          );
          const metadata = {
            field: "entry",
            newLedgerErrors: BALANCE_FAILED,
          };
          if (surface === "rest") {
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "VALIDATION_FAILED", message, metadata },
            });
          } else if (surface === "gql") {
            expect(result.errors?.[0]?.originalError).toMatchObject({
              category: "VALIDATION_FAILED",
              message,
              metadata,
            });
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: {
                code: "VALIDATION_FAILED",
                message,
                hint: expect.stringContaining("allowInvalid: true"),
                newLedgerErrors: BALANCE_FAILED,
              },
            });
          }
        } finally {
          await f.close();
        }
      });

      it("commits the same request with allowInvalid", async () => {
        const f = await fixture();
        f.state.breaks = true;
        try {
          const result = await f.call(surface, operation, {
            ...args(operation),
            allowInvalid: true,
          });
          expect(result.success).toBe(true);
          if (operation === "update") {
            expect(f.slices.get(ENTRY1)).toBe("; replacement café\n");
          } else {
            expect(f.slices.has(ENTRY1)).toBe(false);
          }
        } finally {
          await f.close();
        }
      });

      // w23-routine/m9/t003: the allow_invalid twin commits like allowInvalid.
      it("commits the same request with the allow_invalid twin", async () => {
        const f = await fixture();
        f.state.breaks = true;
        try {
          const result = await f.call(surface, operation, {
            ...args(operation),
            allow_invalid: true,
          });
          expect(result.success).toBe(true);
          if (operation === "update") {
            expect(f.slices.get(ENTRY1)).toBe("; replacement café\n");
          } else {
            expect(f.slices.has(ENTRY1)).toBe(false);
          }
        } finally {
          await f.close();
        }
      });

      it("refuses one true and one false errors flag", async () => {
        const f = await fixture();
        f.state.breaks = true;
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, {
            ...args(operation),
            allowInvalid: false,
            allow_invalid: true,
          });
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
        } finally {
          await f.close();
        }
      });

      // w23-routine/m9/t007: agreement is not a conflict — both true commits.
      it("commits when both errors spellings agree", async () => {
        const f = await fixture();
        f.state.breaks = true;
        try {
          const result = await f.call(surface, operation, {
            ...args(operation),
            allowInvalid: true,
            allow_invalid: true,
          });
          expect(result.success).toBe(true);
          if (operation === "update") {
            expect(f.slices.get(ENTRY1)).toBe("; replacement café\n");
          } else {
            expect(f.slices.has(ENTRY1)).toBe(false);
          }
        } finally {
          await f.close();
        }
      });
    });
  },
);

describe.each(["rest", "gql", "mcp"])(
  "over-cap batch deletes via %s",
  (surface) => {
    // w23-routine/103: one batch delete carries at most MAX_BULK_ENTRIES entries;
    // the refusal names the cap and tells the caller to chunk.
    it("refuses 1001 entries and deletes nothing", async () => {
      const f = await fixture();
      try {
        const entries = Array.from(
          { length: MAX_BULK_ENTRIES + 1 },
          (_, i) => ({
            entryHash: i.toString(16).padStart(32, "0"),
            sha256sum: hash(original),
          }),
        );
        const result = await f.call(surface, "delete_many", { entries });
        expect(result.success).toBe(false);
        expect(f.journal.deleteMultiSourceSlices).not.toHaveBeenCalled();
        if (surface === "rest") {
          expect(result.result).toMatchObject({
            ok: false,
            error: {
              code: "VALIDATION_FAILED",
              message: expect.stringContaining("at most 1000 entries"),
            },
          });
        } else if (surface === "gql") {
          expect(
            (result.errors ?? []).some(
              (error) =>
                String(error.message).includes("entries holds 1001 entries") &&
                String(error.message).includes("may be deleted per call"),
            ),
          ).toBe(true);
        } else {
          expect(result.full).toMatchObject({
            ok: false,
            error: {
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("at most 1000 entries"),
            },
          });
        }
      } finally {
        await f.close();
      }
    });
  },
);

describe.each(["rest", "gql", "mcp"])(
  "empty batch deletes via %s",
  (surface) => {
    // w31-routine/042: an empty batch must be refused with BAD_USER_INPUT before
    // calling the ledger service, on both preview and commit paths.
    it.each([false, true])(
      "refuses empty entries with BAD_USER_INPUT and calls nothing (dryRun: %s)",
      async (dryRun) => {
        const f = await fixture();
        const before = [...f.slices];
        try {
          const result = await f.call(surface, "delete_many", {
            entries: [],
            [surface === "mcp" ? "dry_run" : "dryRun"]: dryRun,
          });
          expect(result.success).toBe(false);
          expect(f.journal.deleteMultiSourceSlices).not.toHaveBeenCalled();
          expect([...f.slices]).toEqual(before);
          if (surface === "rest") {
            expect(result.result).toMatchObject({
              ok: false,
              error: {
                code: "BAD_USER_INPUT",
                message: "entries must name at least one entry",
                metadata: { field: "entries" },
              },
            });
          } else if (surface === "gql") {
            const refusal = result.errors?.[0]?.originalError as
              | {
                  category?: string;
                  message?: string;
                  metadata?: Record<string, unknown>;
                }
              | undefined;
            expect(refusal).toMatchObject({
              category: "BAD_USER_INPUT",
              message: "entries must name at least one entry",
              metadata: { field: "entries" },
            });
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: {
                code: "BAD_USER_INPUT",
                message: "entries must name at least one entry",
              },
            });
          }
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/046: entry-source write operations must refuse empty, blank, and
// malformed entry hashes with BAD_USER_INPUT before loading the ledger,
// while continuing to accept valid 32-hex hashes with :<n> duplicate suffixes.
describe.each(["rest", "gql", "mcp"])(
  "entryHash format validation via %s (w31-routine/046)",
  (surface) => {
    const withHash = (
      operation: Operation,
      entryHash: string,
      key: "entryHash" | "entry_hash" = "entryHash",
    ): Record<string, unknown> => {
      const dryFlag = surface === "mcp" ? { dry_run: true } : { dryRun: true };
      if (operation === "delete_many") {
        return {
          entries: [{ [key]: entryHash, sha256sum: hash(original) }],
          ...dryFlag,
        };
      }
      return {
        [key]: entryHash,
        sha256sum: hash(original),
        ...(operation === "update"
          ? { newContent: "; replacement café\n" }
          : {}),
        ...dryFlag,
      };
    };

    describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
      it.each([
        ["", "entryHash"],
        ["   ", "entryHash"],
        ["not-a-hash", "entryHash"],
        ["not-a-hash", "entry_hash"],
      ] as const)(
        "refuses %j (%s) as BAD_USER_INPUT without calling the ledger",
        async (badHash, key) => {
          const f = await fixture();
          const before = [...f.slices];
          try {
            const result = await f.call(
              surface,
              operation,
              withHash(operation, badHash, key),
            );
            expect(result.success).toBe(false);
            expect([...f.slices]).toEqual(before);
            for (const call of Object.values(f.journal))
              expect(call).not.toHaveBeenCalled();
            if (surface === "rest") {
              expect(result.result).toMatchObject({
                ok: false,
                error: {
                  code: "BAD_USER_INPUT",
                  message: ENTRY_HASH_FORMAT_ERROR,
                  metadata: { field: "entryHash" },
                },
              });
            } else if (surface === "gql") {
              const refusal = result.errors?.[0]?.originalError as
                | {
                    category?: string;
                    message?: string;
                    metadata?: Record<string, unknown>;
                  }
                | undefined;
              expect(refusal).toMatchObject({
                category: "BAD_USER_INPUT",
                message: ENTRY_HASH_FORMAT_ERROR,
                metadata: { field: "entryHash" },
              });
            } else {
              expect(result.full).toMatchObject({
                ok: false,
                error: {
                  code: "BAD_USER_INPUT",
                  message: ENTRY_HASH_FORMAT_ERROR,
                },
              });
            }
          } finally {
            await f.close();
          }
        },
      );

      it("still accepts a valid :<n> duplicate entry hash", async () => {
        const f = await fixture();
        try {
          const result = await f.call(
            surface,
            operation,
            withHash(operation, ENTRY1_DUP),
          );
          expect(result.success).toBe(true);
        } finally {
          await f.close();
        }
      });
    });
  },
);

// w31-routine/054: entry-source write operations must refuse empty, blank, and
// malformed sha256sum values with BAD_USER_INPUT before loading the ledger,
// while mismatched valid 64-hex digests still reach the ledger as CONFLICT.
describe.each(["rest", "gql", "mcp"])(
  "sha256sum format validation via %s (w31-routine/054)",
  (surface) => {
    const withSha = (
      operation: Operation,
      sha256sum: string,
    ): Record<string, unknown> => {
      const dryFlag = surface === "mcp" ? { dry_run: true } : { dryRun: true };
      if (operation === "delete_many") {
        return {
          entries: [{ entryHash: ENTRY1, sha256sum }],
          ...dryFlag,
        };
      }
      return {
        entryHash: ENTRY1,
        sha256sum,
        ...(operation === "update"
          ? { newContent: "; replacement café\n" }
          : {}),
        ...dryFlag,
      };
    };

    describe.each(Object.keys(operations) as Operation[])("%s", (operation) => {
      it.each([
        "",
        "   ",
        "not-a-sha",
        ENTRY1,
        hash(original).toUpperCase(),
      ] as const)(
        "refuses %j as BAD_USER_INPUT without calling the ledger",
        async (badSha) => {
          const f = await fixture();
          const before = [...f.slices];
          try {
            const result = await f.call(
              surface,
              operation,
              withSha(operation, badSha),
            );
            expect(result.success).toBe(false);
            expect([...f.slices]).toEqual(before);
            for (const call of Object.values(f.journal))
              expect(call).not.toHaveBeenCalled();
            // w31-routine/410: the hint names this surface's entry-context read; the
            // message named MCP's `getEntryContext` and `listLedgerEntries`.
            if (surface === "rest") {
              expect(result.status).toBe(400);
              expect(result.result).toMatchObject({
                ok: false,
                error: {
                  code: "BAD_USER_INPUT",
                  message: SHA256_FORMAT_ERROR,
                  metadata: { field: "sha256sum", hint: SHA256SUM_HINT },
                },
              });
            } else if (surface === "gql") {
              const refusal = result.errors?.[0]?.originalError as
                | {
                    category?: string;
                    message?: string;
                    metadata?: Record<string, unknown>;
                  }
                | undefined;
              expect(refusal).toMatchObject({
                category: "BAD_USER_INPUT",
                message: SHA256_FORMAT_ERROR,
                metadata: { field: "sha256sum", hint: SHA256SUM_HINT },
              });
            } else {
              expect(result.full).toMatchObject({
                ok: false,
                error: {
                  code: "BAD_USER_INPUT",
                  message: SHA256_FORMAT_ERROR,
                  hint: SHA256SUM_HINT,
                },
              });
            }
            expect(SHA256SUM_HINT).toContain(ENTRY_CONTEXT[surface]);
          } finally {
            await f.close();
          }
        },
      );

      it("still forwards a mismatched valid 64-hex sha256sum to the ledger as CONFLICT", async () => {
        const f = await fixture();
        const key =
          operation === "update"
            ? "updateSourceSlice"
            : operation === "delete"
              ? "deleteSourceSlice"
              : "deleteMultiSourceSlices";
        f.journal[key].mockRejectedValueOnce(
          new FavaApiError(
            "Entry conflict: it has changed since it was loaded; refresh and retry",
            409,
            { error: "Entry conflict" },
          ),
        );
        try {
          const result = await f.call(
            surface,
            operation,
            withSha(operation, "0".repeat(64)),
          );
          expect(result.success).toBe(false);
          expect(f.journal[key]).toHaveBeenCalledTimes(1);
          if (surface === "rest") {
            expect(result.status).toBe(409);
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "CONFLICT" },
            });
          } else if (surface === "gql") {
            const refusal = result.errors?.[0]?.originalError as
              | { category?: string }
              | undefined;
            expect(refusal?.category).toBe("CONFLICT");
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: { code: "CONFLICT" },
            });
          }
        } finally {
          await f.close();
        }
      });
    });
  },
);

// w31-routine/095: source-slice updates must refuse expressions, balance tolerances,
// and compound lot costs past 28 digits while accepting escaped quotes,
// multiline strings, and org headings across REST, GraphQL, and MCP.
describe.each(["rest", "gql", "mcp"])(
  "engine decimal scanner parity on update via %s (w31-routine/095)",
  (surface) => {
    it.each([
      [
        "arithmetic expression",
        '2026-08-01 * "Cafe" "expr"\n  Expenses:Food (1.0000000000000000000000000001 + 0) USD\n  Assets:Cash\n',
        "1.0000000000000000000000000001",
      ],
      [
        "balance assertion with tolerance",
        "2026-01-02 balance Assets:Cash 200.00000000000000000000000001 ~ 0.01 USD\n",
        "200.00000000000000000000000001",
      ],
      [
        "compound lot cost",
        '2026-08-01 * "Buy" "lot"\n  Assets:Bank:Savings 10.00 USD {1.0000000000000000000000000001 # 0 USD}\n  Assets:Bank:Checking\n',
        "1.0000000000000000000000000001",
      ],
    ])(
      "refuses %s past 28 digits with BAD_USER_INPUT without calling the ledger",
      async (_label, newContent, literal) => {
        const f = await fixture();
        try {
          const result = await f.call(surface, "update", {
            ...args("update"),
            newContent,
            ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
          });
          expect(result.success).toBe(false);
          expect(f.journal.updateSourceSlice).not.toHaveBeenCalled();
          const expected = expect.stringContaining(
            `amount ${literal} has more than 28 significant digits`,
          );
          if (surface === "rest") {
            expect(result.status).toBe(400);
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "BAD_USER_INPUT", message: expected },
            });
          } else if (surface === "gql") {
            const refusal = result.errors?.[0]?.originalError as
              | { category?: string; message?: string }
              | undefined;
            expect(refusal).toMatchObject({
              category: "BAD_USER_INPUT",
              message: expected,
            });
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: { code: "BAD_USER_INPUT", message: expected },
            });
          }
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      [
        "escaped quote narration",
        '2026-08-01 * "Cafe" "ref \\" 123456789012345678901234567890 USD"\n  Expenses:Food 10.00 USD\n  Assets:Cash\n',
      ],
      [
        "multiline string",
        '2026-08-01 * "Cafe" "line1\n123456789012345678901234567890 USD"\n  Expenses:Food 10.00 USD\n  Assets:Cash\n',
      ],
      [
        "org heading",
        '* Ref 123456789012345678901234567890 USD\n2026-08-01 * "Cafe"\n  Expenses:Food 10.00 USD\n  Assets:Cash\n',
      ],
    ])("accepts %s", async (_label, newContent) => {
      const f = await fixture();
      try {
        const result = await f.call(surface, "update", {
          ...args("update"),
          newContent,
          ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
        });
        expect(result.success).toBe(true);
        expect(f.journal.updateSourceSlice).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/108: posting units with no currency, a number flush against its
// currency, and a `custom` value under an unpadded date are amounts the engine
// reads back rounded. An entry-source update holding one is refused on every
// surface, preview and commit alike; the same text with 28 digits still lands.
describe.each(["rest", "gql", "mcp"])(
  "amounts written without a spaced currency on update via %s (w31-routine/108)",
  (surface) => {
    const BIG = "1.0000000000000000000000000000001";
    const FITS = "1.000000000000000000000000001";
    const forms = (amount: string): [string, string, string][] => [
      [
        "posting units with no currency",
        `2026-09-02 * "qa" "no currency"\n  Assets:Cash  -${amount}\n  Expenses:Food:Coffee  1.00 USD\n`,
        `-${amount}`,
      ],
      [
        "a price flush against its currency",
        `2026-09-02 price EUR ${amount}USD\n`,
        amount,
      ],
      [
        "a custom value under an unpadded date",
        `2026-9-1 custom "qa" ${amount}\n`,
        amount,
      ],
      [
        "a date-glued custom value (w31-routine/575)",
        `2026-12-12custom "qa" ${amount}\n`,
        amount,
      ],
      [
        "a 5-digit year custom value (w31-routine/575)",
        `02026-12-12 custom "qa" ${amount}\n`,
        amount,
      ],
      [
        "colon-glued bare metadata value (w31-routine/584)",
        `2026-01-01 open Assets:Cash USD\n  num:${amount}\n`,
        amount,
      ],
      [
        "colon-glued negative metadata value (w31-routine/584)",
        `2026-01-01 open Assets:Cash USD\n  num:-${amount}\n`,
        `-${amount}`,
      ],
      [
        "colon-glued positive metadata value (w31-routine/584)",
        `2026-01-01 open Assets:Cash USD\n  num:+${amount}\n`,
        `+${amount}`,
      ],
      [
        "colon-glued parenthesized metadata value (w31-routine/584)",
        `2026-01-01 open Assets:Cash USD\n  num:(${amount})\n`,
        amount,
      ],
      [
        "colon-glued metadata amount with currency (w31-routine/584)",
        `2026-01-01 open Assets:Cash USD\n  num:${amount} USD\n`,
        amount,
      ],
    ];
    const dryRunFlag = (dryRun: boolean) =>
      surface === "mcp" ? { dry_run: dryRun } : { dryRun };

    it.each(forms(BIG))(
      "refuses %s with BAD_USER_INPUT on preview and commit without calling the ledger",
      async (_label, newContent, literal) => {
        const f = await fixture();
        try {
          for (const dryRun of [true, false]) {
            const result = await f.call(surface, "update", {
              ...args("update"),
              newContent,
              ...dryRunFlag(dryRun),
            });
            expect(result.success).toBe(false);
            const expected = expect.stringContaining(
              `amount ${literal} has more than 28 significant digits`,
            );
            if (surface === "rest") {
              expect(result.status).toBe(400);
              expect(result.result).toMatchObject({
                ok: false,
                error: { code: "BAD_USER_INPUT", message: expected },
              });
            } else if (surface === "gql") {
              expect(result.errors?.[0]?.originalError).toMatchObject({
                category: "BAD_USER_INPUT",
                message: expected,
              });
            } else {
              expect(result.full).toMatchObject({
                ok: false,
                error: { code: "BAD_USER_INPUT", message: expected },
              });
            }
          }
          expect(f.journal.updateSourceSlice).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it.each(forms(FITS))(
      "still previews and commits %s with 28 digits",
      async (_label, newContent) => {
        const f = await fixture();
        try {
          for (const dryRun of [true, false]) {
            const result = await f.call(surface, "update", {
              ...args("update"),
              newContent,
              ...dryRunFlag(dryRun),
            });
            expect(result.success).toBe(true);
          }
          expect(f.journal.updateSourceSlice).toHaveBeenCalledTimes(2);
          const commit = f.journal.updateSourceSlice.mock.calls[1]?.[2];
          expect(commit).toMatchObject({ new_content: newContent });
          expect(commit?.dryRun).toBeUndefined();
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/096: updateEntrySource / PUT .../entry-source / updateLedgerEntrySourceSlice
// must enforce the same unopened `custom "budget"` account check as
// addLedgerEntries and appendLedgerText while preserving CONFLICT/unchanged
// precedence and zero extra reads for non-budget edits.
describe.each(["rest", "gql", "mcp"])(
  "custom budget account validation on update via %s (w31-routine/096)",
  (surface) => {
    const budget = (account: string) =>
      `2026-02-10 custom "budget" ${account} "monthly" 100 USD\n`;
    const dryFlag = () =>
      surface === "mcp" ? { dry_run: true } : { dryRun: true };

    it("reports an unopened budget account as valid: false on preview without mutating", async () => {
      const f = await fixture();
      const before = [...f.slices];
      try {
        const result = await f.call(surface, "update", {
          ...args("update"),
          newContent: budget("Expenses:DoesNotExist"),
          ...dryFlag(),
        });
        expect(result.success).toBe(true);
        expect([...f.slices]).toEqual(before);
        const body = result.result as Record<string, any>;
        const validation = surface === "mcp" ? body.validation : body;
        expect(validation).toMatchObject({
          errorsBefore: 0,
          errorsAfter: 1,
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(
                "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
              ),
            },
          ],
        });
        if (surface === "mcp") {
          expect(body.summary).toContain("1 new bean-check error");
        }
      } finally {
        await f.close();
      }
    });

    it("refuses committing an unopened budget account with VALIDATION_FAILED without mutating", async () => {
      const f = await fixture();
      const before = [...f.slices];
      const expectedMessage = expect.stringContaining(
        "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
      );
      try {
        const result = await f.call(surface, "update", {
          ...args("update"),
          newContent: budget("Expenses:DoesNotExist"),
        });
        expect(result.success).toBe(false);
        expect([...f.slices]).toEqual(before);
        expect(f.journal.updateSourceSlice).toHaveBeenCalledTimes(1);
        expect(f.journal.updateSourceSlice.mock.calls[0][2]).toMatchObject({
          dryRun: true,
        });
        if (surface === "rest") {
          expect(result.status).toBe(400);
          expect(result.result).toMatchObject({
            ok: false,
            error: {
              code: "VALIDATION_FAILED",
              message: expectedMessage,
              metadata: expect.objectContaining({
                field: "newContent",
                hint: expect.stringContaining("allowInvalid: true"),
              }),
            },
          });
        } else if (surface === "gql") {
          const refusal = result.errors?.[0]?.originalError as
            | {
                category?: string;
                message?: string;
                metadata?: Record<string, unknown>;
              }
            | undefined;
          expect(refusal).toMatchObject({
            category: "VALIDATION_FAILED",
            message: expectedMessage,
            metadata: expect.objectContaining({
              field: "newContent",
              hint: expect.stringContaining("allowInvalid: true"),
            }),
          });
        } else {
          expect(result.full).toMatchObject({
            ok: false,
            error: {
              code: "VALIDATION_FAILED",
              message: expectedMessage,
              hint: expect.stringContaining("allowInvalid: true"),
            },
          });
        }
      } finally {
        await f.close();
      }
    });

    it.each([
      ["commit", false],
      ["preview", true],
    ])(
      "reports an unopened budget account as valid: false when allowInvalid is true on %s (w31-routine/587)",
      async (_mode, dryRun) => {
        const f = await fixture();
        const before = [...f.slices];
        const text = budget("Expenses:DoesNotExist");
        try {
          const result = await f.call(
            surface,
            "update",
            {
              ...args("update"),
              newContent: text,
              allowInvalid: true,
              ...(dryRun && dryFlag()),
            },
            dryRun
              ? ""
              : "errorsBefore errorsAfter newErrors { message source } valid",
          );
          expect(result.success).toBe(true);
          if (dryRun) {
            expect([...f.slices]).toEqual(before);
          } else {
            expect(f.slices.get(ENTRY1)).toBe(text);
          }
          expect(f.getLedgerAccounts).toHaveBeenCalledTimes(1);
          const body = result.result as Record<string, any>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(
                  "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
                ),
              },
            ],
          });
          if (surface === "mcp") {
            expect(body.summary).toContain("1 new bean-check error");
          }
        } finally {
          await f.close();
        }
      },
    );

    it.each([false, true])(
      "keeps a valid budget valid: true when allowInvalid is true (dryRun: %s)",
      async (dryRun) => {
        const f = await fixture();
        const text = budget("Expenses:Food:Coffee");
        try {
          const result = await f.call(
            surface,
            "update",
            {
              ...args("update"),
              newContent: text,
              allowInvalid: true,
              ...(dryRun && dryFlag()),
            },
            dryRun
              ? ""
              : "errorsBefore errorsAfter newErrors { message source } valid",
          );
          expect(result.success).toBe(true);
          const body = result.result as Record<string, any>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 0,
            valid: true,
            newErrors: [],
          });
          if (surface === "mcp") {
            expect(body.summary).toContain("No new bean-check errors.");
          }
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      ["opened leaf account", "Expenses:Food:Coffee"],
      ["opened parent account", "Expenses:Food"],
    ])("allows and commits a budget for an %s", async (_label, account) => {
      const f = await fixture();
      const text = budget(account);
      try {
        const result = await f.call(surface, "update", {
          ...args("update"),
          newContent: text,
        });
        expect(result.success).toBe(true);
        expect(f.slices.get(ENTRY1)).toBe(text);
        expect(f.getLedgerAccounts).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    // w31-routine/450: Fava 1.31 reads a quoted first value as the budget's
    // account, so an edit into one is checked as its unquoted twin is.
    describe("written with its account quoted (w31-routine/450)", () => {
      const quoted = (account: string, currency = "USD") =>
        `2026-02-10 custom "budget" "${account}" "monthly" 100 ${currency}\n`;
      const usdCoffee = async () => {
        const f = await fixture();
        f.state.openCurrencies = { "Expenses:Food:Coffee": ["USD"] };
        return f;
      };
      const cases = [
        [
          "an unopened account",
          quoted("Expenses:DoesNotExist"),
          "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
        ],
        [
          "a currency its open forbids",
          quoted("Expenses:Food:Coffee", "EUR"),
          "entry 0: Expenses:Food:Coffee is opened at main.bean:2 for USD only, so a EUR budget on Expenses:Food:Coffee would match no spending",
        ],
      ] as const;

      it.each(cases)(
        "previews one on %s as valid: false without mutating",
        async (_case, newContent, message) => {
          const f = await usdCoffee();
          const before = [...f.slices];
          try {
            const result = await f.call(surface, "update", {
              ...args("update"),
              newContent,
              ...dryFlag(),
            });
            expect(result.success).toBe(true);
            expect([...f.slices]).toEqual(before);
            const body = result.result as Record<string, any>;
            expect(surface === "mcp" ? body.validation : body).toMatchObject({
              valid: false,
              newErrors: [{ message: expect.stringContaining(message) }],
            });
          } finally {
            await f.close();
          }
        },
      );

      it.each(cases)(
        "refuses committing one on %s with VALIDATION_FAILED without mutating",
        async (_case, newContent, message) => {
          const f = await usdCoffee();
          const before = [...f.slices];
          try {
            const result = await f.call(surface, "update", {
              ...args("update"),
              newContent,
            });
            expect(result.success).toBe(false);
            expect([...f.slices]).toEqual(before);
            const refusal =
              surface === "rest"
                ? (result.result as { error?: unknown }).error
                : surface === "gql"
                  ? result.errors?.[0]?.originalError
                  : (result.full as { error?: unknown }).error;
            expect(refusal).toMatchObject({
              [surface === "gql" ? "category" : "code"]: "VALIDATION_FAILED",
              message: expect.stringContaining(message),
            });
          } finally {
            await f.close();
          }
        },
      );

      it("allows and commits one on an opened account in its open's currency", async () => {
        const f = await usdCoffee();
        const text = quoted("Expenses:Food:Coffee");
        try {
          const result = await f.call(surface, "update", {
            ...args("update"),
            newContent: text,
          });
          expect(result.success).toBe(true);
          expect(f.slices.get(ENTRY1)).toBe(text);
        } finally {
          await f.close();
        }
      });
    });

    // w31-routine/551: tight spacing around quoted strings and string escapes
    // in `custom "budget"` must run unopened, closed, and currency checks on
    // updateEntrySource across REST, GraphQL, and MCP.
    describe("written with tight spacing or escaped custom type (w31-routine/551)", () => {
      const UNOPENED =
        "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries";
      const CLOSED =
        "entry 0: budget account Expenses:Food:Coffee is closed on 2026-03-31 at main.bean:9, on or before the budget's date 2026-04-01";
      const FOREIGN =
        "entry 0: Expenses:Food:Coffee is opened at main.bean:2 for USD only, so a EUR budget on Expenses:Food:Coffee would match no spending";

      const budgetFixture = async () => {
        const f = await fixture();
        f.state.openCurrencies = { "Expenses:Food:Coffee": ["USD"] };
        f.state.closes = [
          { account: "Expenses:Food:Coffee", date: "2026-03-31", lineno: 9 },
        ];
        return f;
      };

      const cases = [
        [
          'unopened custom"budget"',
          '2026-02-10 custom"budget" Expenses:DoesNotExist "monthly" 100 USD\n',
          UNOPENED,
        ],
        [
          'unopened custom "bud\\get"',
          String.raw`2026-02-10 custom "bud\get" Expenses:DoesNotExist "monthly" 100 USD` +
            "\n",
          UNOPENED,
        ],
        [
          'closed custom"budget"',
          '2026-04-01 custom"budget" Expenses:Food:Coffee "monthly" 100 USD\n',
          CLOSED,
        ],
        [
          'currency-mismatched Account"monthly"',
          '2026-02-10 custom "budget" Expenses:Food:Coffee"monthly" 100.00 EUR\n',
          FOREIGN,
        ],
        [
          'currency-mismatched "Account""monthly"',
          '2026-02-10 custom "budget" "Expenses:Food:Coffee""monthly" 100.00 EUR\n',
          FOREIGN,
        ],
        [
          'currency-mismatched "monthly"100.00 EUR',
          '2026-02-10 custom "budget" Expenses:Food:Coffee "monthly"100.00 EUR\n',
          FOREIGN,
        ],
        [
          "unopened date-glued custom (w31-routine/568)",
          '2026-02-10custom "budget" Expenses:DoesNotExist "monthly" 100 USD\n',
          UNOPENED,
        ],
        [
          "closed date-glued custom (w31-routine/568)",
          '2026-04-01custom "budget" Expenses:Food:Coffee "monthly" 100 USD\n',
          CLOSED,
        ],
        [
          "currency-mismatched date-glued custom (w31-routine/568)",
          '2026-02-10custom"budget"Expenses:Food:Coffee"monthly"100.00EUR\n',
          FOREIGN,
        ],
        [
          "unopened 5-digit year custom (w31-routine/576)",
          '02026-12-12 custom "budget" Expenses:DoesNotExist "monthly" 100 USD\n',
          UNOPENED,
        ],
        [
          "unopened 3-digit month/day custom (w31-routine/576)",
          '2026-012-012 custom "budget" Expenses:DoesNotExist "monthly" 100 USD\n',
          UNOPENED,
        ],
        [
          "closed 5-digit year custom (w31-routine/576)",
          '02026-04-01 custom "budget" Expenses:Food:Coffee "monthly" 100 USD\n',
          CLOSED,
        ],
        [
          "closed 3-digit month/day custom (w31-routine/576)",
          '2026-004-001 custom "budget" Expenses:Food:Coffee "monthly" 100 USD\n',
          CLOSED,
        ],
        [
          "currency-mismatched 5-digit year custom (w31-routine/576)",
          '02026-02-10 custom "budget" Expenses:Food:Coffee "monthly" 100.00 EUR\n',
          FOREIGN,
        ],
      ] as const;

      it.each(cases)(
        "previews %s as valid: false and refuses committing with VALIDATION_FAILED",
        async (_label, newContent, message) => {
          const f = await budgetFixture();
          const before = [...f.slices];
          try {
            const preview = await f.call(surface, "update", {
              ...args("update"),
              newContent,
              ...dryFlag(),
            });
            expect(preview.success).toBe(true);
            expect([...f.slices]).toEqual(before);
            const body = preview.result as Record<string, any>;
            expect(surface === "mcp" ? body.validation : body).toMatchObject({
              valid: false,
              newErrors: [{ message: expect.stringContaining(message) }],
            });

            const commit = await f.call(surface, "update", {
              ...args("update"),
              newContent,
            });
            expect(commit.success).toBe(false);
            expect([...f.slices]).toEqual(before);
            const refusal =
              surface === "rest"
                ? (commit.result as { error?: unknown }).error
                : surface === "gql"
                  ? commit.errors?.[0]?.originalError
                  : (commit.full as { error?: unknown }).error;
            expect(refusal).toMatchObject({
              [surface === "gql" ? "category" : "code"]: "VALIDATION_FAILED",
              message: expect.stringContaining(message),
            });
          } finally {
            await f.close();
          }
        },
      );
    });

    it("preserves CONFLICT for a stale sha256sum even when the budget account is unopened", async () => {
      const f = await fixture();
      const before = [...f.slices];
      try {
        for (const extra of [{}, dryFlag()]) {
          f.journal.updateSourceSlice.mockRejectedValueOnce(
            new FavaApiError(
              "Entry conflict: it has changed since it was loaded; refresh and retry",
              409,
              { error: "Entry conflict" },
            ),
          );
          const result = await f.call(surface, "update", {
            ...args("update", true),
            newContent: budget("Expenses:DoesNotExist"),
            ...extra,
          });
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          if (surface === "rest") {
            expect(result.status).toBe(409);
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "CONFLICT" },
            });
          } else if (surface === "gql") {
            const refusal = result.errors?.[0]?.originalError as
              | { category?: string }
              | undefined;
            expect(refusal?.category).toBe("CONFLICT");
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: { code: "CONFLICT" },
            });
          }
        }
      } finally {
        await f.close();
      }
    });

    it.each([false, true])(
      "treats an unchanged edit of an existing unopened budget as a no-op (dryRun: %s)",
      async (dry) => {
        const f = await fixture();
        const existingBudget = budget("Expenses:DoesNotExist");
        f.slices.set(ENTRY1, existingBudget);
        try {
          const result = await f.call(surface, "update", {
            entryHash: ENTRY1,
            sha256sum: hash(existingBudget),
            newContent: existingBudget,
            ...(dry ? dryFlag() : {}),
          });
          expect(result.success).toBe(true);
          expect(result.result).toMatchObject({ unchanged: true });
          if (dry) {
            const body = result.result as Record<string, any>;
            const validation = surface === "mcp" ? body.validation : body;
            expect(validation).toMatchObject({ valid: true, newErrors: [] });
          } else if (surface !== "gql") {
            expect(result.result).toMatchObject({ preview: [] });
          }
        } finally {
          await f.close();
        }
      },
    );

    it("leaves non-budget custom directives untouched without reading accounts", async () => {
      const f = await fixture();
      const text =
        '2026-02-10 custom "fava-option" "default-file" "main.bean"\n';
      try {
        const result = await f.call(surface, "update", {
          ...args("update"),
          newContent: text,
        });
        expect(result.success).toBe(true);
        expect(f.slices.get(ENTRY1)).toBe(text);
        expect(f.getLedgerAccounts).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    // w1/444: an edit into a budget in a currency its account's open forbids
    // matches no spending, as `bea add custom` refuses it (w1/443).
    describe("in a currency no open under its account allows (w1/444)", () => {
      const priced = (account: string, currency: string) =>
        `2026-02-10 custom "budget" ${account} "monthly" 100 ${currency}\n`;
      const COFFEE =
        "entry 0: Expenses:Food:Coffee is opened at main.bean:2 for USD only, so a USDD budget on Expenses:Food:Coffee would match no spending: budget reports never convert currencies.";
      const HINT =
        "Budget in USD, or widen that open; or pass `allowInvalid: true` to record the budget anyway.";
      const limited = async () => {
        const f = await fixture();
        f.state.openCurrencies = { "Expenses:Food:Coffee": ["USD"] };
        return f;
      };

      it("previews it as valid: false without mutating", async () => {
        const f = await limited();
        const before = [...f.slices];
        try {
          const result = await f.call(surface, "update", {
            ...args("update"),
            newContent: priced("Expenses:Food:Coffee", "USDD"),
            ...dryFlag(),
          });
          expect(result.success).toBe(true);
          expect([...f.slices]).toEqual(before);
          const body = result.result as Record<string, any>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            valid: false,
            newErrors: [{ message: expect.stringContaining(COFFEE) }],
          });
        } finally {
          await f.close();
        }
      });

      it("refuses committing it with VALIDATION_FAILED and the remedy, without mutating", async () => {
        const f = await limited();
        const before = [...f.slices];
        try {
          const result = await f.call(surface, "update", {
            ...args("update"),
            newContent: priced("Expenses:Food:Coffee", "USDD"),
          });
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          const refusal =
            surface === "rest"
              ? (result.result as { error?: unknown }).error
              : surface === "gql"
                ? result.errors?.[0]?.originalError
                : (result.full as { error?: unknown }).error;
          expect(refusal).toMatchObject({
            [surface === "gql" ? "category" : "code"]: "VALIDATION_FAILED",
            message: expect.stringContaining(COFFEE),
            // REST and GraphQL carry the hint in the error's metadata.
            ...(surface === "mcp"
              ? { hint: HINT }
              : {
                  metadata: expect.objectContaining({
                    field: "newContent",
                    hint: HINT,
                  }),
                }),
          });
        } finally {
          await f.close();
        }
      });

      it.each([
        ["its open's currency", priced("Expenses:Food:Coffee", "USD")],
        [
          "a currency a child under the parent may hold",
          priced("Expenses:Food", "EUR"),
        ],
      ])("allows and commits one in %s", async (_label, text) => {
        const f = await limited();
        try {
          const result = await f.call(surface, "update", {
            ...args("update"),
            newContent: text,
          });
          expect(result.success).toBe(true);
          expect(f.slices.get(ENTRY1)).toBe(text);
        } finally {
          await f.close();
        }
      });

      it.each([
        ["commit", false],
        ["preview", true],
      ])(
        "reports currency mismatch as valid: false when allowInvalid is true on %s (w31-routine/587)",
        async (_mode, dryRun) => {
          const f = await limited();
          const before = [...f.slices];
          const text = priced("Expenses:Food:Coffee", "USDD");
          try {
            const result = await f.call(
              surface,
              "update",
              {
                ...args("update"),
                newContent: text,
                allowInvalid: true,
                ...(dryRun && dryFlag()),
              },
              dryRun
                ? ""
                : "errorsBefore errorsAfter newErrors { message source } valid",
            );
            expect(result.success).toBe(true);
            if (dryRun) {
              expect([...f.slices]).toEqual(before);
            } else {
              expect(f.slices.get(ENTRY1)).toBe(text);
            }
            const body = result.result as Record<string, any>;
            expect(surface === "mcp" ? body.validation : body).toMatchObject({
              errorsBefore: 0,
              errorsAfter: 1,
              valid: false,
              newErrors: [
                {
                  message: expect.stringContaining(COFFEE),
                },
              ],
            });
            if (surface === "mcp") {
              expect(body.summary).toContain("1 new bean-check error");
            }
          } finally {
            await f.close();
          }
        },
      );

      // w31-routine/276: Beancount reads the amount `40 + 10 USD` as 50 USD and
      // `50.00EUR` as 50.00 EUR; the check read the `+` as the currency.
      const arithmetic = (amount: string) =>
        `2026-02-10 custom "budget" Expenses:Food:Coffee "monthly" ${amount}\n`;

      it.each(["40 + 10 USD", "600 / 12 USD"])(
        "previews an edit into %s as valid and commits it (w31-routine/276)",
        async (amount) => {
          const f = await limited();
          try {
            const preview = await f.call(surface, "update", {
              ...args("update"),
              newContent: arithmetic(amount),
              ...dryFlag(),
            });
            expect(preview.success).toBe(true);
            const body = preview.result as Record<string, any>;
            expect(surface === "mcp" ? body.validation : body).toMatchObject({
              valid: true,
              newErrors: [],
            });
            const result = await f.call(surface, "update", {
              ...args("update"),
              newContent: arithmetic(amount),
            });
            expect(result.success).toBe(true);
            expect(f.slices.get(ENTRY1)).toBe(arithmetic(amount));
          } finally {
            await f.close();
          }
        },
      );

      it.each(["50.00EUR", "(40 + 10) EUR"])(
        "refuses an edit into %s as a EUR budget (w31-routine/276)",
        async (amount) => {
          const f = await limited();
          const before = [...f.slices];
          try {
            const result = await f.call(surface, "update", {
              ...args("update"),
              newContent: arithmetic(amount),
            });
            expect(result.success).toBe(false);
            expect([...f.slices]).toEqual(before);
            const refusal =
              surface === "rest"
                ? (result.result as { error?: unknown }).error
                : surface === "gql"
                  ? result.errors?.[0]?.originalError
                  : (result.full as { error?: unknown }).error;
            expect(refusal).toMatchObject({
              [surface === "gql" ? "category" : "code"]: "VALIDATION_FAILED",
              message: expect.stringContaining(
                "entry 0: Expenses:Food:Coffee is opened at main.bean:2 for USD only, so a EUR budget on Expenses:Food:Coffee would match no spending",
              ),
            });
          } finally {
            await f.close();
          }
        },
      );
    });
  },
);

// w1/468: an edit into a budget dated on or after the close of its account
// and of every account under it matches no spending, as `bea add custom`
// refuses it (w1/467); every surface refuses it as addLedgerEntries does.
describe.each(["rest", "gql", "mcp"])(
  "an edit into a budget on an account closed by its date via %s (w1/468)",
  (surface) => {
    const budget = (account: string, day: string) =>
      `${day} custom "budget" ${account} "monthly" 100 USD\n`;
    const CLOSED = (day: string) =>
      `entry 0: budget account Expenses:Food:Coffee is closed on 2026-03-31 at main.bean:9, on or before the budget's date ${day}, so a budget report would match no spending to it: Beancount refuses every posting to a closed account.`;
    const HINT = (day: string) =>
      `Budget an account still open on ${day} (nearest open: Expenses:Food:Groceries), or open a new one first; or pass \`allowInvalid: true\` to record the budget anyway.`;
    const dryFlag = () =>
      surface === "mcp" ? { dry_run: true } : { dryRun: true };
    const closedCoffee = async () => {
      const f = await fixture();
      f.state.closes = [
        { account: "Expenses:Food:Coffee", date: "2026-03-31", lineno: 9 },
      ];
      return f;
    };

    it.each(["2026-04-01", "2026-03-31"])(
      "refuses committing one dated %s with VALIDATION_FAILED and the remedy, without mutating",
      async (day) => {
        const f = await closedCoffee();
        const before = [...f.slices];
        try {
          const result = await f.call(surface, "update", {
            ...args("update"),
            newContent: budget("Expenses:Food:Coffee", day),
          });
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          const refusal =
            surface === "rest"
              ? (result.result as { error?: unknown }).error
              : surface === "gql"
                ? result.errors?.[0]?.originalError
                : (result.full as { error?: unknown }).error;
          expect(refusal).toMatchObject({
            [surface === "gql" ? "category" : "code"]: "VALIDATION_FAILED",
            message: expect.stringContaining(CLOSED(day)),
            // REST and GraphQL carry the hint in the error's metadata.
            ...(surface === "mcp"
              ? { hint: HINT(day) }
              : {
                  metadata: expect.objectContaining({
                    field: "newContent",
                    hint: HINT(day),
                  }),
                }),
          });
        } finally {
          await f.close();
        }
      },
    );

    it("previews it as valid: false without mutating", async () => {
      const f = await closedCoffee();
      const before = [...f.slices];
      try {
        const result = await f.call(surface, "update", {
          ...args("update"),
          newContent: budget("Expenses:Food:Coffee", "2026-04-01"),
          ...dryFlag(),
        });
        expect(result.success).toBe(true);
        expect([...f.slices]).toEqual(before);
        const body = result.result as Record<string, any>;
        expect(surface === "mcp" ? body.validation : body).toMatchObject({
          valid: false,
          newErrors: [
            { message: expect.stringContaining(CLOSED("2026-04-01")) },
          ],
        });
      } finally {
        await f.close();
      }
    });

    it.each([
      [
        "one dated before the close",
        budget("Expenses:Food:Coffee", "2026-03-30"),
      ],
      [
        "a parent with an account under it still open",
        budget("Expenses:Food", "2026-04-01"),
      ],
    ])("allows and commits %s", async (_label, text) => {
      const f = await closedCoffee();
      try {
        const result = await f.call(surface, "update", {
          ...args("update"),
          newContent: text,
        });
        expect(result.success).toBe(true);
        expect(f.slices.get(ENTRY1)).toBe(text);
      } finally {
        await f.close();
      }
    });

    it.each([
      ["commit", false],
      ["preview", true],
    ])(
      "reports a closed-account budget as valid: false when allowInvalid is true on %s (w31-routine/587)",
      async (_mode, dryRun) => {
        const f = await closedCoffee();
        const before = [...f.slices];
        const text = budget("Expenses:Food:Coffee", "2026-04-01");
        try {
          const result = await f.call(
            surface,
            "update",
            {
              ...args("update"),
              newContent: text,
              allowInvalid: true,
              ...(dryRun && dryFlag()),
            },
            dryRun
              ? ""
              : "errorsBefore errorsAfter newErrors { message source } valid",
          );
          expect(result.success).toBe(true);
          if (dryRun) {
            expect([...f.slices]).toEqual(before);
          } else {
            expect(f.slices.get(ENTRY1)).toBe(text);
          }
          const body = result.result as Record<string, any>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(CLOSED("2026-04-01")),
              },
            ],
          });
          if (surface === "mcp") {
            expect(body.summary).toContain("1 new bean-check error");
          }
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/170: the ledger service refuses an entry edit or delete that drops the
// only `open` a budget relies on, naming the budget at its line, as the file
// writes do (w31-routine/169). Every surface relays the refusal and the preview
// alike, and an edit that keeps the `open` commits.
describe.each(["rest", "gql", "mcp"])(
  "an entry write that orphans a budget via %s (w31-routine/170)",
  (surface) => {
    const AT_BUDGET = `${ORPHANED} (budgets.bean:2)`;
    const openRef = { entryHash: ENTRY_OPEN, sha256sum: hash(GROCERIES_OPEN) };
    const drops: Record<Operation, Record<string, unknown>> = {
      delete: openRef,
      delete_many: { entries: [openRef] },
      update: {
        ...openRef,
        newContent: GROCERIES_OPEN.replace("Groceries", "Grocery"),
      },
    };
    const dryFlag = surface === "mcp" ? { dry_run: true } : { dryRun: true };

    it.each(Object.keys(operations) as Operation[])(
      "%s previews the budget as a new error at its line, changing nothing",
      async (operation) => {
        const f = await fixture();
        const before = [...f.slices];
        try {
          const result = await f.call(surface, operation, {
            ...drops[operation],
            ...dryFlag,
          });
          expect(result.success).toBe(true);
          expect([...f.slices]).toEqual(before);
          const body = result.result as Record<string, any>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [{ message: ORPHANED, source: "budgets.bean:2" }],
          });
          if (surface === "mcp") {
            expect(body.summary).toContain(
              `1 new bean-check error: ${AT_BUDGET}`,
            );
          }
        } finally {
          await f.close();
        }
      },
    );

    it.each(Object.keys(operations) as Operation[])(
      "%s is refused VALIDATION_FAILED naming the budget, changing nothing",
      async (operation) => {
        const f = await fixture();
        const before = [...f.slices];
        const subject = operation === "update" ? "this edit" : "this deletion";
        const message = expect.stringContaining(
          `${subject} would introduce 1 new bean-check error: ${AT_BUDGET}`,
        );
        try {
          const result = await f.call(surface, operation, drops[operation]);
          expect(result.success).toBe(false);
          expect([...f.slices]).toEqual(before);
          if (surface === "rest") {
            expect(result.status).toBe(400);
            expect(result.result).toMatchObject({
              ok: false,
              error: {
                code: "VALIDATION_FAILED",
                message,
                metadata: { field: "entry", newLedgerErrors: AT_BUDGET },
              },
            });
          } else if (surface === "gql") {
            expect(result.errors?.[0]?.originalError).toMatchObject({
              category: "VALIDATION_FAILED",
              message,
              metadata: { field: "entry", newLedgerErrors: AT_BUDGET },
            });
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: {
                code: "VALIDATION_FAILED",
                message,
                hint: expect.stringContaining("allowInvalid: true"),
                newLedgerErrors: AT_BUDGET,
              },
            });
          }
        } finally {
          await f.close();
        }
      },
    );

    it("commits an edit that keeps the open, then the open deleted with its budget", async () => {
      const f = await fixture();
      const redated = GROCERIES_OPEN.replace("2026-01-01", "2025-12-01");
      try {
        const kept = await f.call(surface, "update", {
          ...openRef,
          newContent: redated,
        });
        expect(kept.success).toBe(true);
        expect(f.slices.get(ENTRY_OPEN)).toBe(redated);
        const both = await f.call(surface, "delete_many", {
          entries: [
            { entryHash: ENTRY_OPEN, sha256sum: hash(redated) },
            { entryHash: ENTRY_BUDGET, sha256sum: hash(GROCERIES_BUDGET) },
          ],
        });
        expect(both.success).toBe(true);
        expect(f.slices.has(ENTRY_OPEN)).toBe(false);
        expect(f.slices.has(ENTRY_BUDGET)).toBe(false);
      } finally {
        await f.close();
      }
    });

    it("commits the delete with allowInvalid and reports the budget", async () => {
      const f = await fixture();
      try {
        const result = await f.call(
          surface,
          "delete",
          { ...openRef, allowInvalid: true },
          "errorsBefore errorsAfter newErrors { message source } valid",
        );
        expect(result.success).toBe(true);
        expect(f.slices.has(ENTRY_OPEN)).toBe(false);
        const body = result.result as Record<string, any>;
        expect(surface === "mcp" ? body.validation : body).toMatchObject({
          errorsBefore: 0,
          errorsAfter: 1,
          valid: false,
          newErrors: [{ message: ORPHANED, source: "budgets.bean:2" }],
        });
      } finally {
        await f.close();
      }
    });
  },
);
