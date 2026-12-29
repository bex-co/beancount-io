import {
  LegacyEntryWorkflow,
  type LegacyEntryInput,
} from "@/features/ledger/workflow/legacy-entry-workflow";
import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerLegacyMutationResolver } from "../ledger-legacy-resolver.mutation";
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
import type { Identity } from "@/server/api/identity";
import { fakeRedisIdempotencyState } from "@/foundation/redis/__tests__/fake-redis-idempotency";

jest.mock(
  "@/foundation/redis/redis-idempotency",
  () =>
    jest.requireActual("@/foundation/redis/__tests__/fake-redis-idempotency")
      .fakeRedisIdempotency,
);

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
  return {
    committed,
    state,
    write,
    createFile,
    call: async (batch = entries, requestId?: string) => {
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
    const f = await fixture(caller, ledgerId);
    const { success, result } = await f.call();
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
  },
);

describe("legacy entries via GraphQL", () => {
  it("rejects unsupported legacy directives before a commit", async () => {
    const f = await fixture();
    expect((await f.call([{ ...entries[0]!, type: "Note" }])).success).toBe(
      false,
    );
    expect(f.write).not.toHaveBeenCalled();
  });
  it("refuses a target outside the credential pin", async () => {
    const f = await fixture(identity, "other/books");
    expect((await f.call()).success).toBe(false);
    expect(f.write).not.toHaveBeenCalled();
  });
  it("refuses revoked write access", async () => {
    const f = await fixture();
    f.state.writable = false;
    expect((await f.call()).success).toBe(false);
    expect(f.write).not.toHaveBeenCalled();
  });
});

// Every mobile transaction saves through this legacy path (w3-routine/m61).
describe("legacy entries requestId via GraphQL", () => {
  beforeEach(() => fakeRedisIdempotencyState.reset());

  it("commits once when a retry repeats the id, and again for a new id", async () => {
    const f = await fixture();
    const first = await f.call(entries, "tx-1");
    const retry = await f.call(entries, "tx-1");
    expect(first.success).toBe(true);
    expect(retry).toEqual(first);
    expect(f.write).toHaveBeenCalledTimes(1);

    await f.call(entries, "tx-2");
    expect(f.write).toHaveBeenCalledTimes(2);
  });

  it("refuses a whitespace-only requestId without touching Redis (w31-routine/044)", async () => {
    const f = await fixture();
    for (const requestId of ["   ", "\t\n"]) {
      const outcome = await f.call(entries, requestId);
      expect(outcome.success).toBe(false);
      expect(outcome.result).toMatchObject({
        extensions: {
          code: "VALIDATION_FAILED",
          field: "requestId",
        },
      });
    }
    expect(f.write).not.toHaveBeenCalled();
    expect(fakeRedisIdempotencyState.records.size).toBe(0);
  });
});

/**
 * w1/202. Legacy addEntries has no allowInvalid argument, but the ledger's
 * UNBALANCED and new-error refusals reached it saying "pass allowInvalid:
 * true".
 */
describe("legacy entries refusals via GraphQL", () => {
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
    const outcome = await f.call();
    expect(outcome.success).toBe(false);
    const text = JSON.stringify(outcome.result);
    expect(text).toContain(code);
    expect(text).not.toContain("allowInvalid");
  });

  it("refuses empty entriesInput with BAD_USER_INPUT without touching Redis or writing (w31-routine/048)", async () => {
    fakeRedisIdempotencyState.reset();
    const f = await fixture();
    const outcome = await f.call([], "legacy-empty-1");
    expect(outcome.success).toBe(false);
    expect(f.write).not.toHaveBeenCalled();
    expect(fakeRedisIdempotencyState.records.size).toBe(0);
    expect(outcome.result).toMatchObject({
      message: "entries must contain at least one entry",
      extensions: {
        code: "BAD_USER_INPUT",
        field: "entries",
      },
    });
  });
});
