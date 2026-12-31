import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { FavaApiError } from "@/foundation/fava/api-client";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { DomainError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/433 — a bank import that loses the race to a concurrent write,
 * on all three surfaces.
 *
 * The import commits through the ledger's bulk route, which reads the file,
 * checks the entries, and commits against the blob it read. A write that
 * landed in between made the ledger refuse the commit, and the import passed
 * that on as `CONFLICT` with the file re-read hint: retry "with its current
 * `sha`", an argument the import does not take. The entry writes have run
 * again on what landed since w31-routine/007; the import now does too, its
 * staged-row and already-imported checks included. The fake ledger here keeps
 * the import-ids it holds, and lands a rival write between a commit's read and
 * its commit, as a concurrent caller would. Every case runs the real service
 * behind each adapter.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};
const OURS = "ptxn_1";
const LOST_RACE =
  "Ledger file conflict: the ledger changed under a concurrent write; re-read it and retry";

const STORED_ITEM = { id: "pitm_main", userId: "usr_alice", ledgerRepoId: 1 };
const STORED_ACCOUNT = {
  id: "pacc_main",
  plaidItemId: "pitm_main",
  ledgerAccount: "Assets:Bank:Checking",
  currency: "USD",
};
const stagedRow = (transactionId: string) => ({
  id: `row_${transactionId}`,
  plaidAccountId: STORED_ACCOUNT.id,
  transactionId,
  syncedToLedger: false,
  date: new Date("2026-11-20T00:00:00Z"),
  amount: "12.50",
  name: "Coffee Shop",
  merchantName: "Coffee Shop",
});

let resolver: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === PlaidMutationResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

type Surface = "rest" | "gql" | "mcp";
const surfaces: Surface[] = ["rest", "gql", "mcp"];
type Outcome = { ok: boolean; code?: string; hint?: string };

async function fixture() {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const state = {
    /** The transaction ids the ledger holds, by their import-id, in order. */
    ledger: [] as string[],
    /** Imports other writers commit, one landing ahead of each commit. */
    rivals: [] as string[],
    /** Commits that reached the ledger, landed or refused. */
    attempts: 0,
  };
  const landRival = () => {
    const rival = state.rivals.shift();
    if (rival) state.ledger.push(rival);
  };

  // The ledger's bulk route: read, check, commit once against what it read.
  const addBulkEntries = jest.fn(
    async (
      _o: string,
      _n: string,
      body: { entries: { item: { meta: Record<string, string> } }[] },
    ) => {
      const read = state.ledger.join("\n");
      state.attempts += 1;
      landRival();
      if (state.ledger.join("\n") !== read)
        throw new FavaApiError(LOST_RACE, 409, { error: LOST_RACE });
      for (const { item } of body.entries)
        state.ledger.push(item.meta["import-id"]!.replace(/^plaid:/, ""));
      return envelope({ entry_hashes: ["hash_1"], included_files: [] });
    },
  );
  // Which of the batch's import-ids the ledger holds.
  const queryShellPost = jest.fn(async () =>
    envelope({
      types: [],
      rows: [],
      result: { rows: state.ledger.map((id) => [`plaid:${id}`]) },
    }),
  );
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 1 }) },
      admin: {
        getLedgerByRepoId: async () => envelope({ full_name: "alice/main" }),
      },
    }),
    getPublicApiClient: async () => ({
      // No routing option set, so rows go to main.bean, which exists.
      reports: { getLedgerBcioOptions: async () => envelope({}) },
      ledgers: { getLedgerFile: async () => envelope({ path: "main.bean" }) },
      shell: { queryShellPost },
      entries: { addBulkEntries },
    }),
  };
  const gitea = {
    getUserApiClient: async () => ({
      repos: {
        repoGet: async () => ({
          data: { id: 1, permissions: { admin: true, push: true, pull: true } },
        }),
      },
    }),
  };
  const markAsSyncedForAccounts = jest.fn(
    async (_db: unknown, ids: string[]) => ids.length,
  );
  const models = {
    plaidItem: {
      getById: async (_db: unknown, id: string) =>
        id === STORED_ITEM.id ? STORED_ITEM : null,
    },
    plaidAccount: {
      getById: async (_db: unknown, id: string) =>
        id === STORED_ACCOUNT.id ? STORED_ACCOUNT : null,
    },
    plaidTransaction: {
      getByTransactionIds: async (_db: unknown, ids: string[]) =>
        ids.map(stagedRow),
      markAsSyncedForAccounts,
    },
    plaidSyncLog: {},
    user: {},
  };
  const db = {
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(db),
  };
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      db as never,
      models as never,
      gitea as never,
      fava as never,
    ),
    jest.fn(),
  );
  const plaidSync = new PlaidSyncService(
    {} as never,
    fava as never,
    models as never,
    db as never,
    authorization,
  );
  const services = {
    plaidSync,
    ledgerData: { getErrors: async () => [] },
  };
  resolver = new PlaidMutationResolver({} as never, plaidSync);
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bank-import-write-race", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const transactions = [
    { transactionId: OURS, targetAccount: "Expenses:Coffee" },
  ];
  /** Import our staged transaction, the way each surface spells it. */
  const submit = async (surface: Surface): Promise<Outcome> => {
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/bank-transactions/submit`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ transactions }),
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
          'mutation($transactions:[PlaidTransactionSubmitInput!]!) { submitPlaidTransactionsToLedger(ledgerId:"alice/main",transactions:$transactions) { success } }',
        variableValues: { transactions },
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
      name: "importStagedBankTransactions",
      arguments: { ledger: "alice/main", transactions },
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
    submit,
    addBulkEntries,
    markAsSyncedForAccounts,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("a bank import that loses the race to a concurrent write (w31-routine/433)", () => {
  it.each(surfaces)(
    "re-reads the ledger and commits on top of the winner via %s",
    async (surface) => {
      const f = await fixture();
      f.state.rivals = ["ptxn_rival"];
      try {
        expect(await f.submit(surface)).toEqual({ ok: true });
        // Both imports landed, the winner's first: nothing was clobbered.
        expect(f.state.ledger).toEqual(["ptxn_rival", OURS]);
        expect(f.state.attempts).toBe(2);
        expect(f.markAsSyncedForAccounts).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each(surfaces)(
    "re-checks what landed and refuses a transaction the winner imported via %s",
    async (surface) => {
      const f = await fixture();
      // The winner imported the same staged transaction.
      f.state.rivals = [OURS];
      try {
        expect(await f.submit(surface)).toMatchObject({
          ok: false,
          code: "BAD_USER_INPUT",
        });
        expect(f.state.ledger).toEqual([OURS]);
        // Refused by the already-imported check: no second commit.
        expect(f.state.attempts).toBe(1);
        expect(f.markAsSyncedForAccounts).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(surfaces)(
    "is CONFLICT after 3 lost races, with a hint to resend the call that names no sha, via %s",
    async (surface) => {
      const f = await fixture();
      f.state.rivals = ["ptxn_r1", "ptxn_r2", "ptxn_r3"];
      try {
        const outcome = await f.submit(surface);
        expect(outcome).toMatchObject({ ok: false, code: "CONFLICT" });
        expect(outcome.hint).toMatch(/Send the same call again/);
        expect(outcome.hint).not.toMatch(/sha/);
        expect(f.state.attempts).toBe(3);
        expect(f.state.ledger).not.toContain(OURS);
        expect(f.markAsSyncedForAccounts).not.toHaveBeenCalled();
        // The resend the hint asks for commits.
        expect(await f.submit(surface)).toEqual({ ok: true });
        expect(f.state.ledger.filter((id) => id === OURS)).toHaveLength(1);
      } finally {
        await f.close();
      }
    },
  );
});
