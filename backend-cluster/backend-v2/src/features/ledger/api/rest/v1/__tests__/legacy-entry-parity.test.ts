import {
  LegacyEntryWorkflow,
  type LegacyEntryInput,
} from "@/features/ledger/workflow/legacy-entry-workflow";
import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerLegacyMutationResolver } from "../../../resolvers/ledger-legacy-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import {
  LedgerEntryService,
  createLedgerEntryWriter,
} from "@/features/ledger/service/ledger-entry-service";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { FavaApiError } from "@/foundation/fava/api-client";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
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
let resolver: LedgerLegacyMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerLegacyMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerLegacyMutationResolver
          ? resolver
          : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

const entries: LegacyEntryInput[] = [
  {
    type: "Transaction",
    date: "2026-09-01",
    flag: "*",
    meta: {
      filename: "ignored.bean",
      lineno: 999,
      __tolerances__: { USD: 0.01 },
    },
    narration: "Legacy Café",
    payee: "Café",
    postings: [
      { account: "Assets:Cash", amount: "1,000.25 EUR" },
      { account: "Equity:Opening", amount: "-1,000.25 EUR" },
    ],
  },
];
async function fixture(caller = identity, ledgerId?: string | null) {
  const committed: unknown[] = [];
  const state = {
    writable: true,
    failCommit: false,
    /** The ledger's own refusal, as its API answers it (w1/202). */
    refuse: undefined as FavaApiError | undefined,
  };
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const write = jest.fn(async (_owner, _name, body) => {
    if (state.failCommit) throw new Error("Fixture commit refused");
    if (state.refuse) throw state.refuse;
    committed.push(...body.entries);
    return envelope(null);
  });
  const createFile = jest.fn();
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 42, private: true }) },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        ledgers: {
          listLedgers: async () =>
            envelope([
              { full_name: "alice/main" },
              { full_name: "alice/second" },
            ]),
        },
        collaborators: {
          getLedgerCollaboratorPermission: async () =>
            envelope({ permission: state.writable ? "write" : "read" }),
        },
      },
    }),
    getPublicApiClient: async () => ({
      entries: { addBulkEntries: write },
      repo: {
        repoGetAllCommits: async () => ({
          data: { success: true, data: [{ sha: "0".repeat(40) }] },
        }),
      },
      reports: {
        getLedgerBcioOptions: async () =>
          envelope({ default_file: "main.bean" }),
      },
      ledgers: {
        getLedgerFile: async () => envelope({ path: "main.bean" }),
        createLedgerFile: createFile,
      },
    }),
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: caller.userId, ledger_username: "alice" }),
    },
  };
  const service = new LedgerEntryService(
    createLedgerEntryWriter(fava as never),
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        models as never,
        {} as never,
        fava as never,
      ),
    ),
    // These suites exercise structured entries, not text appends; a stub that
    // refuses makes an accidental call a visible failure rather than a silent
    // undefined.
    {
      appendDirectiveText: () => {
        throw new Error("appendDirectiveText not exercised by this suite");
      },
    },
  );
  const workflow = new LegacyEntryWorkflow(
    fava as never,
    service,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        models as never,
        {} as never,
        fava as never,
      ),
    ),
  );
  resolver = new LedgerLegacyMutationResolver(workflow);
  const rest = await startV1TestServer(
    { workflows: { legacyEntry: workflow } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  return {
    committed,
    state,
    write,
    createFile,
    call: async (surface: string, batch = entries, requestId?: string) => {
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/legacy/entries`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ entriesInput: batch, ledgerId, requestId }),
          },
        );
        return {
          success: response.status === 200,
          result: await response.json(),
        };
      }
      if (surface === "gql") {
        const response = await graphql({
          schema,
          source:
            "mutation($entries:[EntryInput!]!,$ledgerId:String,$requestId:String) { addEntries(ledgerId:$ledgerId,entriesInput:$entries,requestId:$requestId) { success data } }",
          variableValues: { entries: batch, ledgerId, requestId },
          contextValue: {
            identity: caller,
            getCurrentIdentity: () => caller,
            platform: "web",
          },
        });
        const error = response.errors?.[0];
        return {
          success: !response.errors,
          result: error
            ? formatError(error.toJSON(), error)
            : response.data?.addEntries,
        };
      }
      throw new Error(`unknown surface: ${surface}`);
    },
    close: async () => {
      await rest.close();
    },
  };
}

it.each([
  { caller: identity, ledgerId: undefined },
  { caller: { ...identity, ledgerScope: undefined }, ledgerId: "alice/main" },
  { caller: { ...identity, ledgerScope: undefined }, ledgerId: null },
])(
  "preserves legacy mapping and ledger selection for %j",
  async ({ caller, ledgerId }) => {
    const batches: unknown[][] = [];
    // REST and GraphQL only: the MCP compat tool left the agent surface in
    // w2/m27 (compat-only exemption, REST twin kept).
    for (const surface of ["rest", "gql"]) {
      const f = await fixture(caller, ledgerId);
      try {
        const { success, result } = await f.call(surface);
        expect({ success, result }).toEqual({
          success: true,
          result: { data: "", success: true },
        });
        expect(f.committed).toHaveLength(1);
        expect(f.committed[0]).toMatchObject({
          type: "transaction",
          filename: "main.bean",
          item: {
            narration: "Legacy Café",
            postings: [
              {
                account: "Assets:Cash",
                units: { number: "1000.25", currency: "EUR" },
              },
              {
                account: "Equity:Opening",
                units: { number: "-1000.25", currency: "EUR" },
              },
            ],
          },
        });
        expect(
          (f.committed[0] as { item: { meta?: unknown } }).item.meta,
        ).toBeUndefined();
        expect(f.write.mock.calls[0]?.slice(0, 2)).toEqual(["alice", "main"]);
        expect(f.createFile).not.toHaveBeenCalled();
        batches.push(f.committed);
      } finally {
        await f.close();
      }
    }
    expect(batches[1]).toEqual(batches[0]);
  },
);

describe.each(["rest", "gql"])("legacy entries via %s", (surface) => {
  it("rejects unsupported legacy directives before a commit", async () => {
    const f = await fixture();
    try {
      expect(
        (await f.call(surface, [{ ...entries[0]!, type: "Note" }])).success,
      ).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("refuses a target outside the credential pin", async () => {
    const f = await fixture(identity, "other/books");
    try {
      expect((await f.call(surface)).success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("refuses revoked write access", async () => {
    const f = await fixture();
    f.state.writable = false;
    try {
      expect((await f.call(surface)).success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

// Every mobile transaction saves through this legacy path (w3-routine/m61).
describe.each(["rest", "gql"])("legacy entries requestId via %s", (surface) => {
  beforeEach(() => fakeRedisIdempotencyState.reset());

  it("commits once when a retry repeats the id, and again for a new id", async () => {
    const f = await fixture();
    try {
      const first = await f.call(surface, entries, "tx-1");
      const retry = await f.call(surface, entries, "tx-1");
      expect(first.success).toBe(true);
      expect(retry).toEqual(first);
      expect(f.write).toHaveBeenCalledTimes(1);

      await f.call(surface, entries, "tx-2");
      expect(f.write).toHaveBeenCalledTimes(2);
    } finally {
      await f.close();
    }
  });

  it("refuses a whitespace-only requestId without touching Redis (w31-routine/044)", async () => {
    const f = await fixture();
    try {
      for (const requestId of ["   ", "\t\n"]) {
        const outcome = await f.call(surface, entries, requestId);
        expect(outcome.success).toBe(false);
        if (surface === "rest") {
          expect(outcome.result).toMatchObject({
            error: {
              code: "VALIDATION_FAILED",
              metadata: { field: "requestId" },
            },
          });
        } else {
          expect(outcome.result).toMatchObject({
            extensions: {
              code: "VALIDATION_FAILED",
              field: "requestId",
            },
          });
        }
      }
      expect(f.write).not.toHaveBeenCalled();
      expect(fakeRedisIdempotencyState.records.size).toBe(0);
    } finally {
      await f.close();
    }
  });
});

/**
 * w1/202. Legacy addEntries has no allowInvalid argument, but the ledger's
 * UNBALANCED and new-error refusals reached it saying "pass allowInvalid:
 * true".
 */
describe.each(["rest", "gql"])("legacy entries refusals via %s", (surface) => {
  it.each([
    [
      "UNBALANCED",
      new FavaApiError("Transaction does not balance", 400, {
        code: "UNBALANCED",
        message: "entry 0: Transaction does not balance: residual 4.50 USD",
        details: { residual: "4.50 USD", entry: 0 },
      } as never),
    ],
    [
      "VALIDATION_FAILED",
      new FavaApiError("new errors", 400, {
        code: "NEW_LEDGER_ERRORS",
        message: "adding these entries would introduce 1 new error",
        details: { detail: "Account Expenses:Nope is not open", count: 1 },
      } as never),
    ],
  ])("refuses %s without offering allowInvalid", async (code, refusal) => {
    const f = await fixture();
    f.state.refuse = refusal;
    try {
      const outcome = await f.call(surface);
      expect(outcome.success).toBe(false);
      const text = JSON.stringify(outcome.result);
      expect(text).toContain(code);
      expect(text).not.toContain("allowInvalid");
    } finally {
      await f.close();
    }
  });

  it("refuses empty entriesInput with BAD_USER_INPUT without touching Redis or writing (w31-routine/048)", async () => {
    fakeRedisIdempotencyState.reset();
    const f = await fixture();
    try {
      const outcome = await f.call(surface, [], "legacy-empty-1");
      expect(outcome.success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
      expect(fakeRedisIdempotencyState.records.size).toBe(0);
      if (surface === "rest") {
        expect(outcome.result).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            message: "entries must contain at least one entry",
            metadata: { field: "entries" },
          },
        });
      } else {
        expect(outcome.result).toMatchObject({
          message: "entries must contain at least one entry",
          extensions: {
            code: "BAD_USER_INPUT",
            field: "entries",
          },
        });
      }
    } finally {
      await f.close();
    }
  });
});
