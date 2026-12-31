import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { ALREADY_IMPORTED_HINT } from "@/shared/errors/lookup-hints";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/052. `submitTransactionsToLedger` accepted blank/malformed targetAccount,
 * sourceAccount, and blank/traversal filename across MCP, REST, and GraphQL,
 * proceeding through authorization, Fava lookup, and Postgres queries before
 * failing or emitting invalid Beancount postings. All three surfaces now refuse
 * invalid submission inputs upfront with BAD_USER_INPUT naming the field, while
 * valid inputs preserve FORBIDDEN-before-DB-lookup for read-only credentials
 * (w23-routine/024) and normal submission behavior.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;

const writeIdentity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};

const readOnlyIdentity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
  tokenId: "tok_ro",
};

const STORED_ITEM = {
  id: "pitm_main",
  userId: "usr_alice",
  ledgerRepoId: 1,
};

const STORED_ACCOUNT = {
  id: "pacc_main",
  plaidItemId: "pitm_main",
  ledgerAccount: "Assets:Bank:Checking",
  currency: "USD",
};

const STORED_TX = {
  id: "ptxn_row_1",
  plaidAccountId: "pacc_main",
  transactionId: "ptxn_1",
  syncedToLedger: false,
  date: new Date("2026-11-20T00:00:00Z"),
  amount: "12.50",
  name: "Coffee Shop",
  merchantName: "Coffee Shop",
};
/** A row the first, timed-out import already marked synced (w31-routine/409). */
const SYNCED_TX = {
  ...STORED_TX,
  id: "ptxn_row_2",
  transactionId: "ptxn_done",
  syncedToLedger: true,
};

/**
 * Where each surface reads the ledger's journal, which an already-imported
 * refusal names (w31-routine/409). It named MCP's `listLedgerEntries` and
 * `checkLedger` on all three.
 */
const JOURNAL = {
  mcp: "MCP `listLedgerEntries`",
  gql: "GraphQL `getLedgerJournal`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/journal`",
};

let currentMutation: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;

beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidMutationResolver, HealthResolver],
    container: {
      get: (ctor) =>
        ctor === PlaidMutationResolver ? currentMutation : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

interface SubmitTxArg {
  transactionId: string;
  targetAccount: string;
  sourceAccount?: string | null;
}

async function fixture(
  identity: Identity,
  { ledgerImportIds = [] as string[] } = {},
) {
  const getLedger = jest.fn(async () => ({
    data: { success: true, data: { id: 1 } },
  }));
  const getLedgerFile = jest.fn(async () => ({
    data: { success: true, data: { path: "bank/2026.bean", content: "" } },
  }));
  // The ledger's answer to which import-ids it already holds.
  const queryShellPost = jest.fn(async () => ({
    data: {
      success: true,
      data: {
        types: [],
        rows: [],
        result: { rows: ledgerImportIds.map((id) => [id]) },
      },
    },
  }));
  const addBulkEntries = jest.fn(async () => ({
    data: {
      success: true,
      data: { entry_hashes: ["hash_1"], included_files: [] },
    },
  }));
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger },
      admin: {
        getLedgerByRepoId: async () => ({
          data: { success: true, data: { full_name: "alice/main" } },
        }),
      },
    }),
    getPublicApiClient: jest.fn(async () => ({
      reports: {
        getLedgerBcioOptions: async () => ({
          data: { success: true, data: {} },
        }),
      },
      ledgers: { getLedgerFile },
      shell: { queryShellPost },
      entries: { addBulkEntries },
    })),
  };
  const gitea = {
    getUserApiClient: async () => ({
      repos: {
        repoGet: async () => ({
          data: {
            id: 1,
            permissions: { admin: true, push: true, pull: true },
          },
        }),
      },
    }),
  };
  const getByTransactionIds = jest.fn(async (_db: unknown, ids: string[]) =>
    [STORED_TX, SYNCED_TX].filter((tx) => ids.includes(tx.transactionId)),
  );
  const getAccountById = jest.fn(async (_db: unknown, id: string) =>
    id === STORED_ACCOUNT.id ? STORED_ACCOUNT : null,
  );
  const getItemById = jest.fn(async (_db: unknown, id: string) =>
    id === STORED_ITEM.id ? STORED_ITEM : null,
  );
  const markAsSyncedForAccounts = jest.fn(async () => 1);
  const models = {
    plaidItem: { getById: getItemById },
    plaidAccount: { getById: getAccountById },
    plaidTransaction: {
      getByTransactionIds,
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
  const authorizeOrThrow = jest.spyOn(authorization, "authorizeOrThrow");
  const getErrors = jest.fn(async () => []);
  const plaidSync = new PlaidSyncService(
    {} as never,
    fava as never,
    models as never,
    db as never,
    authorization,
  );
  const services = {
    plaidSync,
    ledgerData: { getErrors },
  };
  currentMutation = new PlaidMutationResolver({} as never, plaidSync);
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({
    name: "bank-submit-validation-parity",
    version: "1",
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  return {
    authorizeOrThrow,
    getLedger,
    getLedgerFile,
    addBulkEntries,
    getByTransactionIds,
    getErrors,
    submit: async ({
      transactions,
      filename,
      dryRun = true,
      mcpSnakeCase = false,
    }: {
      transactions: SubmitTxArg[];
      filename?: string | null;
      dryRun?: boolean;
      mcpSnakeCase?: boolean;
    }) => {
      const restTransactions = transactions.map((tx) => ({
        transactionId: tx.transactionId,
        targetAccount: tx.targetAccount,
        ...(tx.sourceAccount !== undefined && tx.sourceAccount !== null
          ? { sourceAccount: tx.sourceAccount }
          : {}),
      }));
      const restResponse = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/bank-transactions/submit?dry_run=${dryRun}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            transactions: restTransactions,
            ...(filename !== undefined && filename !== null
              ? { filename }
              : {}),
          }),
        },
      );
      const restBody =
        restResponse.status === 200
          ? undefined
          : ((await restResponse.json()) as {
              error: {
                code: string;
                message?: string;
                metadata?: { field?: string; hint?: string };
              };
            });
      const restCode =
        restResponse.status === 200 ? "ok" : restBody!.error.code;

      const mcpTransactions = transactions.map((tx) =>
        mcpSnakeCase
          ? {
              transaction_id: tx.transactionId,
              target_account: tx.targetAccount,
              ...(tx.sourceAccount !== undefined && tx.sourceAccount !== null
                ? { source_account: tx.sourceAccount }
                : {}),
            }
          : {
              transactionId: tx.transactionId,
              targetAccount: tx.targetAccount,
              ...(tx.sourceAccount !== undefined && tx.sourceAccount !== null
                ? { sourceAccount: tx.sourceAccount }
                : {}),
            },
      );
      const tool = await client.callTool({
        name: "importStagedBankTransactions",
        arguments: {
          ledger: "alice/main",
          transactions: mcpTransactions,
          ...(filename !== undefined && filename !== null ? { filename } : {}),
          dry_run: dryRun,
        },
      });
      const mcpError = tool.isError
        ? (
            tool.structuredContent as {
              error: { code: string; message?: string; hint?: string };
            }
          ).error
        : undefined;
      const mcpResult = tool.isError
        ? undefined
        : (tool.structuredContent as { result?: Record<string, unknown> })
            ?.result;
      const mcpCode = mcpError ? mcpError.code : "ok";

      const gql = await graphql({
        schema,
        source: `mutation($transactions: [PlaidTransactionSubmitInput!]!, $filename: String, $dryRun: Boolean) {
          submitPlaidTransactionsToLedger(
            ledgerId: "alice/main"
            transactions: $transactions
            filename: $filename
            dryRun: $dryRun
          ) {
            success
            dryRun
            wouldAddCount
          }
        }`,
        variableValues: {
          transactions,
          ...(filename !== undefined ? { filename } : {}),
          dryRun,
        },
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const gqlError = gql.errors?.[0];
      const gqlFormatted = gqlError
        ? formatError(gqlError.toJSON(), gqlError)
        : undefined;
      const gqlCode = gqlFormatted ? gqlFormatted.extensions?.code : "ok";

      return {
        rest: restCode,
        mcp: mcpCode,
        gql: gqlCode,
        restStatus: restResponse.status,
        restError: restBody?.error,
        mcpError,
        mcpResult,
        gqlExtensions: gqlFormatted?.extensions,
        gqlMessage: gqlFormatted?.message,
      };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("bank transaction submit validation across REST, MCP, and GraphQL (w31-routine/052)", () => {
  it.each([
    "",
    "   ",
    "not-an-account",
    "Expenses:Bad Account",
    "expenses:food",
    "Expenses",
    "Assets:épargne",
    "Assets:€",
    "Assets:😀",
    "Assets:Bank:Foo\u200bBar",
    // No option can name this root, so no ledger opens it (w31-routine/252).
    "支出:食物",
  ])(
    "refuses invalid targetAccount %j as BAD_USER_INPUT before auth, Fava, or Postgres",
    async (targetAccount) => {
      const f = await fixture(writeIdentity);
      try {
        for (const dryRun of [true, false]) {
          const res = await f.submit({
            transactions: [
              { transactionId: "ptxn_nonexistent", targetAccount },
            ],
            dryRun,
            mcpSnakeCase: !dryRun,
          });
          expect(res).toMatchObject({
            rest: "BAD_USER_INPUT",
            mcp: "BAD_USER_INPUT",
            gql: "BAD_USER_INPUT",
            restStatus: 400,
            restError: expect.objectContaining({
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("targetAccount"),
              metadata: expect.objectContaining({ field: "targetAccount" }),
            }),
            mcpError: expect.objectContaining({
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("targetAccount"),
            }),
            gqlExtensions: expect.objectContaining({
              code: "BAD_USER_INPUT",
              field: "targetAccount",
            }),
          });
        }
        expect(f.authorizeOrThrow).not.toHaveBeenCalled();
        expect(f.getLedger).not.toHaveBeenCalled();
        expect(f.getByTransactionIds).not.toHaveBeenCalled();
        expect(f.getLedgerFile).not.toHaveBeenCalled();
        expect(f.addBulkEntries).not.toHaveBeenCalled();
        expect(f.getErrors).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    "",
    "   ",
    "bad account",
    "assets:checking",
    "Assets",
    "Assets:épargne",
    "Assets:€",
    "Assets:😀",
    "Assets:Bank:Foo\u200bBar",
    "资产:银行",
  ])(
    "refuses invalid sourceAccount %j as BAD_USER_INPUT before auth, Fava, or Postgres",
    async (sourceAccount) => {
      const f = await fixture(writeIdentity);
      try {
        for (const dryRun of [true, false]) {
          const res = await f.submit({
            transactions: [
              {
                transactionId: "ptxn_nonexistent",
                targetAccount: "Expenses:Food:Groceries",
                sourceAccount,
              },
            ],
            dryRun,
            mcpSnakeCase: !dryRun,
          });
          expect(res).toMatchObject({
            rest: "BAD_USER_INPUT",
            mcp: "BAD_USER_INPUT",
            gql: "BAD_USER_INPUT",
            restStatus: 400,
            restError: expect.objectContaining({
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("sourceAccount"),
              metadata: expect.objectContaining({ field: "sourceAccount" }),
            }),
            mcpError: expect.objectContaining({
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("sourceAccount"),
            }),
            gqlExtensions: expect.objectContaining({
              code: "BAD_USER_INPUT",
              field: "sourceAccount",
            }),
          });
        }
        expect(f.authorizeOrThrow).not.toHaveBeenCalled();
        expect(f.getLedger).not.toHaveBeenCalled();
        expect(f.getByTransactionIds).not.toHaveBeenCalled();
        expect(f.getLedgerFile).not.toHaveBeenCalled();
        expect(f.addBulkEntries).not.toHaveBeenCalled();
        expect(f.getErrors).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["", "   ", "../etc/passwd", ".git/config", "/etc/passwd"])(
    "refuses invalid filename %j as BAD_USER_INPUT before auth, Fava, or Postgres",
    async (filename) => {
      const f = await fixture(writeIdentity);
      try {
        for (const dryRun of [true, false]) {
          const res = await f.submit({
            transactions: [
              {
                transactionId: "ptxn_nonexistent",
                targetAccount: "Expenses:Food:Groceries",
              },
            ],
            filename,
            dryRun,
          });
          expect(res).toMatchObject({
            rest: "BAD_USER_INPUT",
            mcp: "BAD_USER_INPUT",
            gql: "BAD_USER_INPUT",
            restStatus: 400,
            restError: expect.objectContaining({
              code: "BAD_USER_INPUT",
              metadata: expect.objectContaining({ field: "filename" }),
            }),
            mcpError: expect.objectContaining({
              code: "BAD_USER_INPUT",
              hint: expect.stringContaining("filename"),
            }),
            gqlExtensions: expect.objectContaining({
              code: "BAD_USER_INPUT",
              field: "filename",
            }),
          });
        }
        expect(f.authorizeOrThrow).not.toHaveBeenCalled();
        expect(f.getLedger).not.toHaveBeenCalled();
        expect(f.getByTransactionIds).not.toHaveBeenCalled();
        expect(f.getLedgerFile).not.toHaveBeenCalled();
        expect(f.addBulkEntries).not.toHaveBeenCalled();
        expect(f.getErrors).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    ["Expenses:Food:日本", "Assets:Bank:Checking"],
    // A ledger can have these open, though no form opens one (w23-routine/581).
    ["Expenses:食物", "Assets:银行"],
    ["Expenses:Food:१२", "Assets:Bank:１２"],
    ["Expenses:Food:🍕", "Assets:Bank:épargne"],
  ])(
    "accepts %s from %s and a valid filename on every surface",
    async (targetAccount, sourceAccount) => {
      const f = await fixture(writeIdentity);
      try {
        expect(
          await f.submit({
            transactions: [
              { transactionId: "ptxn_1", targetAccount, sourceAccount },
            ],
            filename: "bank/2026.bean",
            dryRun: true,
          }),
        ).toMatchObject({ rest: "ok", mcp: "ok", gql: "ok" });
        expect(f.getByTransactionIds).toHaveBeenCalledTimes(3);
        expect(f.getLedgerFile).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );

  it("treats omitted sourceAccount/filename and GraphQL null as defaults on every surface", async () => {
    const f = await fixture(writeIdentity);
    try {
      expect(
        await f.submit({
          transactions: [
            {
              transactionId: "ptxn_1",
              targetAccount: "Expenses:Food:Groceries",
              sourceAccount: null,
            },
          ],
          filename: null,
          dryRun: true,
        }),
      ).toMatchObject({ rest: "ok", mcp: "ok", gql: "ok" });
      expect(f.getByTransactionIds).toHaveBeenCalledTimes(3);
      expect(f.getLedgerFile).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("still refuses valid inputs with a read-only token as FORBIDDEN before DB lookup (w23-routine/024)", async () => {
    const f = await fixture(readOnlyIdentity);
    try {
      const res = await f.submit({
        transactions: [
          {
            transactionId: "ptxn_nonexistent",
            targetAccount: "Expenses:Food:Groceries",
          },
        ],
        dryRun: true,
      });
      expect(res).toMatchObject({
        rest: "FORBIDDEN",
        mcp: "FORBIDDEN",
        gql: "FORBIDDEN",
        restStatus: 403,
      });
      expect(f.authorizeOrThrow).toHaveBeenCalledTimes(3);
      expect(f.getByTransactionIds).not.toHaveBeenCalled();
      expect(f.getLedgerFile).not.toHaveBeenCalled();
      expect(f.getErrors).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w31-routine/409: a retry after an import that timed out is refused, and each
  // surface is pointed at its own journal to find what landed.
  it.each([
    ["a row already marked synced", "ptxn_done", []],
    ["a transaction the ledger already holds", "ptxn_1", ["plaid:ptxn_1"]],
  ])(
    "refuses %s with a hint naming each surface's own journal",
    async (_case, transactionId, ledgerImportIds) => {
      const f = await fixture(writeIdentity, { ledgerImportIds });
      try {
        const res = await f.submit({
          transactions: [
            { transactionId, targetAccount: "Expenses:Food:Groceries" },
          ],
        });
        expect(res).toMatchObject({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
        });
        const hints = {
          rest: res.restError?.metadata?.hint,
          mcp: res.mcpError?.hint,
          gql: res.gqlExtensions?.hint,
        };
        for (const surface of ["rest", "mcp", "gql"] as const) {
          expect(hints[surface]).toBe(ALREADY_IMPORTED_HINT);
          expect(hints[surface]).toContain(JOURNAL[surface]);
        }
        expect(ALREADY_IMPORTED_HINT).not.toContain("checkLedger");
        expect(f.addBulkEntries).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/067: MCP normalizes shell-style `./` filename while REST and GraphQL
  // remain strict behind assertSafeRepoPath.
  describe("dot-prefix filename normalization (w31-routine/067)", () => {
    it("accepts ./bank/2026.bean on MCP (returning canonical wrote and summary) while REST and GraphQL refuse it", async () => {
      const f = await fixture(writeIdentity);
      try {
        const preview = await f.submit({
          transactions: [
            {
              transactionId: "ptxn_1",
              targetAccount: "Expenses:Food:Groceries",
            },
          ],
          filename: "./bank/2026.bean",
          dryRun: true,
        });
        expect(preview).toMatchObject({
          rest: "BAD_USER_INPUT",
          mcp: "ok",
          gql: "BAD_USER_INPUT",
          restStatus: 400,
        });
        expect(f.getLedgerFile).toHaveBeenCalledTimes(1);
        expect(f.getLedgerFile).toHaveBeenCalledWith("alice", "main", {
          path: "bank/2026.bean",
        });

        const commit = await f.submit({
          transactions: [
            {
              transactionId: "ptxn_1",
              targetAccount: "Expenses:Food:Groceries",
            },
          ],
          filename: "././bank/2026.bean",
          dryRun: false,
        });
        expect(commit).toMatchObject({
          rest: "BAD_USER_INPUT",
          mcp: "ok",
          gql: "BAD_USER_INPUT",
          restStatus: 400,
        });
        expect(commit.mcpResult).toMatchObject({
          wrote: [{ path: "bank/2026.bean" }],
          summary: expect.stringContaining("to bank/2026.bean"),
        });
        expect(String(commit.mcpResult?.summary)).not.toContain("./");
        expect(f.addBulkEntries).toHaveBeenCalledTimes(1);
        expect(f.addBulkEntries).toHaveBeenCalledWith("alice", "main", {
          entries: [expect.objectContaining({ filename: "bank/2026.bean" })],
        });
      } finally {
        await f.close();
      }
    });

    it.each([
      "",
      ".",
      "./",
      "../x.bean",
      "./../x.bean",
      "a/../b.bean",
      "/main.bean",
      ".\\main.bean",
    ])(
      "refuses unsafe filename %j on MCP, REST, and GraphQL with BAD_USER_INPUT",
      async (filename) => {
        const f = await fixture(writeIdentity);
        try {
          const res = await f.submit({
            transactions: [
              {
                transactionId: "ptxn_nonexistent",
                targetAccount: "Expenses:Food:Groceries",
              },
            ],
            filename,
            dryRun: true,
          });
          expect(res).toMatchObject({
            rest: "BAD_USER_INPUT",
            mcp: "BAD_USER_INPUT",
            gql: "BAD_USER_INPUT",
            restStatus: 400,
          });
          expect(f.authorizeOrThrow).not.toHaveBeenCalled();
          expect(f.getLedgerFile).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  });
});
