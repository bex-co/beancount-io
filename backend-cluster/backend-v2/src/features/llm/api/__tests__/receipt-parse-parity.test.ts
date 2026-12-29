import { requestPlatform } from "@/server/api/request-platform";
import "reflect-metadata";
jest.mock("../../utils/extract-receipt-from-file", () => ({
  extractReceiptFromFile: jest.fn(),
}));
jest.mock("../../utils/recommend-accounts", () => ({
  recommendAccounts: jest.fn(),
}));
import { recommendAccounts } from "../../utils/recommend-accounts";
import { extractReceiptFromFile } from "../../utils/extract-receipt-from-file";
import { estimateReceiptParseTokens } from "../../utils/extract-receipt-from-file/estimate-tokens";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { DirectiveType } from "@/foundation/fava";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LLMParserResolver } from "../llm-parser-resolver";
import { LLMService, UPLOAD_TYPE_HINT } from "../../service/llm-service";
import { S3Client } from "@aws-sdk/client-s3";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import { formatError } from "@/server/graphql/format-error";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  TEMP_ASSET_NOT_FOUND_HINT,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import {
  allowanceDouble,
  freeMonth,
} from "../../service/__tests__/helpers/allowance-double";
import {
  APP_CALLERS,
  NON_APP_CALLERS,
  sendingAppIds,
  viaApp,
} from "@/server/api/__tests__/helpers/plan-exemption-callers";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
/** Each surface's own upload-URL request, which the key hints name (w31-routine/410). */
const UPLOAD_URL: Record<string, string> = {
  mcp: "MCP and GraphQL `generateTempAssetUploadUrl`",
  gql: "MCP and GraphQL `generateTempAssetUploadUrl`",
  rest: "REST `POST /api-gateway/v1/temp-assets/upload-url`",
};
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const input = {
  s3ObjectKey: "tmp/usr_alice/receipt.pdf",
  ledgerId: "alice/main",
};
const receipt = {
  date: "2026-09-01",
  payee: "Café",
  description: "Breakfast",
  amount: -12.34,
};
const recommendation = {
  sourceAccount: "Assets:Cash",
  targetAccount: "Expenses:Food",
};

let resolver: LLMParserResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LLMParserResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LLMParserResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});
beforeEach(() => {
  jest.mocked(recommendAccounts).mockReset();
  jest.mocked(recommendAccounts).mockResolvedValue({
    recommendation: {
      ...recommendation,
      confidence: 0.95,
      reasoning: "Fixture",
    },
    tokenUsage: { inputTokens: 30, outputTokens: 10 },
  });
  jest.mocked(extractReceiptFromFile).mockReset();
  jest.mocked(extractReceiptFromFile).mockResolvedValue({
    transaction: receipt,
    tokenUsage: { inputTokens: 80, outputTokens: 20 },
  });
});

async function fixture(
  caller = identity,
  appId?: string,
  readMetadata: (
    key: string,
  ) => ReturnType<AssetStorageService["getObjectMetadata"]> = async () => ({
    contentType: "application/pdf",
    contentLength: 1,
  }),
) {
  const headers: Record<string, string> = appId ? { "x-app-id": appId } : {};
  const platform = requestPlatform(headers, caller, config);
  const metadata = jest.fn(readMetadata);
  const download = jest.fn(async () => ({
    downloadUrl: "https://storage.invalid/fixture",
    expiresIn: 600,
  }));
  const check = jest.fn(async () => ({
    allowed: true,
    currentCount: 10,
    maxAllowed: 1000,
  }));
  const charge = jest.fn(async () => undefined);
  const allowance = allowanceDouble({ check, charge });
  const state = { readable: true };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: caller.userId, ledger_username: "alice" }),
    },
  };
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 42, private: true }) },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        collaborators: {
          getLedgerCollaboratorPermission: async () =>
            envelope({ permission: state.readable ? "read" : "none" }),
        },
      },
    }),
    getPublicApiClient: async () => ({
      journal: {
        getJournal: async (
          _owner: string,
          _name: string,
          query: { directive_types: string[] },
        ) =>
          envelope({
            items:
              query.directive_types[0] === DirectiveType.Open
                ? ["Assets:Cash", "Expenses:Food", "Expenses:Closed"].map(
                    (account) => ({
                      account,
                      date: "2020-01-01",
                      entry_hash: account,
                    }),
                  )
                : [
                    {
                      account: "Expenses:Closed",
                      date: "2025-01-01",
                      entry_hash: "closed",
                    },
                  ],
            total: 3,
          }),
      },
      reports: {
        getLedgerAccountLastEntries: async () => envelope([]),
        getLedgerAccountReferenceCounts: async () => envelope({}),
        getLedgerBalanceSheet: async () =>
          envelope({
            assets_hierarchy_data: {
              account: "Assets",
              balance: {},
              children: [],
            },
            liabilities_hierarchy_data: {
              account: "Liabilities",
              balance: {},
              children: [],
            },
          }),
      },
      shell: { queryShellPost: async () => envelope({ result: { rows: [] } }) },
    }),
  };
  const service = new LLMService(
    fava as never,
    { getObjectMetadata: metadata, generateDownloadUrl: download } as never,
    allowance as never,
    {
      openai: { apiKey: "fixture", baseUrl: "https://api.openai.com/v1" },
    } as never,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        models as never,
        {} as never,
        fava as never,
      ),
    ),
  );
  resolver = new LLMParserResolver(service);
  const rest = await startV1TestServer(
    { services: { llm: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      llmService: service,
      platform,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "receipt-parse-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    client,
    state,
    check,
    charge,
    reserve: allowance.reserve,
    settle: allowance.settle,
    metadata,
    download,
    rest: (body: unknown = input, requestHeaders = headers) =>
      fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/import/parse-receipt`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...requestHeaders },
          body: JSON.stringify(
            Object.fromEntries(
              ["s3ObjectKey", "objectKey", "receiptObjectKey"]
                .filter((k) => k in (body as Record<string, unknown>))
                .map((k) => [k, (body as Record<string, unknown>)[k]]),
            ),
          ),
        },
      ),
    gql: (
      args: Record<string, unknown> = input,
      source = "mutation($s3ObjectKey:String!,$ledgerId:String!) { parseReceipt(s3ObjectKey:$s3ObjectKey,ledgerId:$ledgerId) { date payee description amount currency sourceAccount targetAccount } }",
    ) =>
      graphql({
        schema,
        source,
        variableValues: args,
        contextValue: {
          identity: caller,
          getCurrentIdentity: () => caller,
          platform,
        },
      }),
    mcp: (args: Record<string, unknown> = input) =>
      client.callTool({
        name: "parseReceipt",
        arguments: {
          objectKey: args.s3ObjectKey,
          ...(caller.ledgerScope ? {} : { ledger: args.ledgerId }),
        },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

it("refuses an empty receipt identically on every surface", async () => {
  const f = await fixture(identity, undefined, async () => ({
    contentType: "image/png",
    contentLength: 0,
  }));
  const args = { ...input, s3ObjectKey: "tmp/usr_alice/receipt.png" };
  try {
    const r = await f.rest(args);
    const g = await f.gql(args);
    const m = await f.mcp(args);
    const restBody = await r.json();
    expect(r.status).toBe(400);
    expect(restBody).toMatchObject({
      error: {
        code: "BAD_USER_INPUT",
        message: expect.stringContaining("objectKey"),
        metadata: { field: "objectKey" },
      },
    });
    expect(g.errors).toHaveLength(1);
    expect(formatError(g.errors![0].toJSON(), g.errors![0])).toMatchObject({
      message: restBody.error.message,
      extensions: { code: "BAD_USER_INPUT" },
    });
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      error: { code: "BAD_USER_INPUT", message: restBody.error.message },
    });
    expect(f.metadata).toHaveBeenCalledTimes(3);
    expect(f.download).not.toHaveBeenCalled();
    expect(extractReceiptFromFile).not.toHaveBeenCalled();
    expect(recommendAccounts).not.toHaveBeenCalled();
    expect(f.charge).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it.each([
  identity,
  { ...identity, ledgerScope: undefined, scopes: new Set(["ledger.read"]) },
])(
  "returns the receipt and charges extraction plus recommendations with %j",
  async (caller) => {
    const f = await fixture(caller);
    try {
      const r = await f.rest();
      const g = await f.gql();
      const m = await f.mcp();
      expect(r.status).toBe(200);
      expect(g.errors).toBeUndefined();
      expect(m.isError).not.toBe(true);
      for (const result of [
        await r.json(),
        g.data!.parseReceipt,
        (m.structuredContent as { result: unknown }).result,
      ])
        expect(result).toEqual({
          ...receipt,
          currency: null,
          ...recommendation,
        });
      expect(f.charge).toHaveBeenCalledTimes(3);
      expect(f.charge).toHaveBeenCalledWith("usr_alice", 140);
      // Each surface holds one estimate for both model calls before the
      // extraction and settles it to what the two calls used together.
      const estimate = estimateReceiptParseTokens({
        format: "pdf",
        mediaType: "application/pdf",
      });
      expect(f.reserve).toHaveBeenCalledTimes(3);
      expect(f.reserve).toHaveBeenCalledWith("usr_alice", estimate, undefined);
      expect(f.reserve.mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(extractReceiptFromFile).mock.invocationCallOrder[0],
      );
      expect(f.settle).toHaveBeenCalledTimes(3);
      expect(f.settle).toHaveBeenCalledWith(
        "usr_alice",
        expect.objectContaining({ reservedTokens: estimate }),
        140,
      );
      expect(recommendAccounts).toHaveBeenCalledWith(
        expect.anything(),
        receipt,
        ["Assets:Cash", "Expenses:Food"],
      );
      expect(extractReceiptFromFile).toHaveBeenCalledWith(
        expect.objectContaining({
          fileUrl: "https://storage.invalid/fixture",
          format: "pdf",
          mediaType: "application/pdf",
        }),
      );
    } finally {
      await f.close();
    }
  },
);

it.each(
  [undefined, "beancount-mobile"].flatMap((appId) =>
    [
      "tmp/usr_other/statement.csv",
      "assets/usr_alice/statement.csv",
      "tmp/usr_alice/",
      "tmp/usr_alice/../usr_other/receipt.pdf",
    ].map((s3ObjectKey) => ({ appId, s3ObjectKey })),
  ),
)(
  "rejects unowned key $s3ObjectKey before storage or provider access ($appId)",
  async ({ appId, s3ObjectKey }) => {
    const f = await fixture(viaApp(identity, appId), appId);
    const args = { ...input, s3ObjectKey };
    try {
      expect((await f.rest(args)).status).toBe(404);
      expect((await f.gql(args)).errors).toHaveLength(1);
      expect((await f.mcp(args)).isError).toBe(true);
      expect(f.check).not.toHaveBeenCalled();
      expect(f.metadata).not.toHaveBeenCalled();
      expect(extractReceiptFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

// w5/054: a blank key is a malformed request. It used to reach the ownership
// check and come back as an authorization refusal with a hint about ledger
// permission.
it.each(["", "   "])(
  "refuses the blank key %j as bad input on every surface, before authorization",
  async (s3ObjectKey) => {
    const f = await fixture();
    const args = { ...input, s3ObjectKey };
    try {
      const r = await f.rest(args);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({
        error: { code: "BAD_USER_INPUT" },
      });
      const g = await f.gql(args);
      expect(g.errors?.[0].originalError).toMatchObject({
        category: "BAD_USER_INPUT",
      });
      const m = await f.mcp(args);
      expect(m.isError).toBe(true);
      const { error } = m.structuredContent as {
        error: { code: string; hint: string };
      };
      expect(error.code).toBe("BAD_USER_INPUT");
      expect(error.hint).toContain("tmp/");
      expect(error.hint).not.toMatch(/permission/i);
      expect(f.check).not.toHaveBeenCalled();
      expect(f.metadata).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it.each([undefined, "beancount-mobile"])(
  "refuses missing read capability before quota or storage access (%s)",
  async (appId) => {
    const f = await fixture(
      viaApp({ ...identity, scopes: new Set() }, appId),
      appId,
    );
    try {
      expect((await f.rest()).status).toBe(403);
      expect((await f.gql()).errors).toHaveLength(1);
      expect((await f.mcp()).isError).toBe(true);
      expect(f.check).not.toHaveBeenCalled();
      expect(f.metadata).not.toHaveBeenCalled();
      expect(extractReceiptFromFile).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it("refuses exhausted quota before downloading or parsing", async () => {
  const f = await fixture();
  f.check.mockResolvedValue({
    allowed: false,
    currentCount: 1000,
    maxAllowed: 1000,
  });
  try {
    expect((await f.rest()).status).toBe(403);
    expect((await f.gql()).errors).toHaveLength(1);
    expect((await f.mcp()).isError).toBe(true);
    expect(f.metadata).not.toHaveBeenCalled();
    expect(f.download).not.toHaveBeenCalled();
    expect(extractReceiptFromFile).not.toHaveBeenCalled();
    expect(f.charge).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it.each([undefined, "beancount-mobile"])(
  "propagates provider failure without charging a successful parse (%s)",
  async (appId) => {
    const f = await fixture(viaApp(identity, appId), appId);
    jest
      .mocked(extractReceiptFromFile)
      .mockRejectedValue(new Error("fixture provider unavailable"));
    try {
      expect((await f.rest()).status).toBe(500);
      expect((await f.gql()).errors).toHaveLength(1);
      expect((await f.mcp()).isError).toBe(true);
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it.each([undefined, "beancount-mobile"])(
  "refuses revoked ledger access before quota or storage (%s)",
  async (appId) => {
    const f = await fixture(viaApp(identity, appId), appId);
    f.state.readable = false;
    try {
      expect((await f.rest()).status).toBe(403);
      expect((await f.gql()).errors).toHaveLength(1);
      expect((await f.mcp()).isError).toBe(true);
      expect(f.check).not.toHaveBeenCalled();
      expect(f.metadata).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it.each([undefined, "beancount-mobile"])(
  "rejects unsupported receipt media before signing or extraction (%s)",
  async (appId) => {
    const f = await fixture(viaApp(identity, appId), appId);
    f.metadata.mockResolvedValue({ contentType: "text/csv" });
    try {
      // w31-routine/410: the hint names each surface's upload-URL request; it named
      // `generateTempAssetUploadUrl` alone, which REST has no operation called.
      const r = await f.rest();
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          metadata: { field: "objectKey", hint: UPLOAD_TYPE_HINT },
        },
      });
      const g = await f.gql();
      expect(g.errors).toHaveLength(1);
      expect(
        formatError(g.errors![0].toJSON(), g.errors![0]).extensions,
      ).toMatchObject({ code: "BAD_USER_INPUT", hint: UPLOAD_TYPE_HINT });
      const m = await f.mcp();
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        error: { code: "BAD_USER_INPUT", hint: UPLOAD_TYPE_HINT },
      });
      for (const name of Object.values(UPLOAD_URL)) {
        expect(UPLOAD_TYPE_HINT).toContain(name);
      }
      expect(f.download).not.toHaveBeenCalled();
      expect(extractReceiptFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it.each([
  ["JPY", "JPY"],
  ["Japanese yen", null],
  ["XYZ", null],
  [null, null],
  [undefined, null],
])(
  "returns a receipt currency of %s as %s on each surface",
  async (currency, expected) => {
    const f = await fixture();
    const transaction = {
      ...receipt,
      amount: -3800,
      ...(currency !== undefined ? { currency } : {}),
    };
    jest.mocked(extractReceiptFromFile).mockResolvedValue({
      transaction,
      tokenUsage: { inputTokens: 80, outputTokens: 20 },
    });
    try {
      const response = await f.rest();
      const result = await f.gql(
        input,
        "mutation($s3ObjectKey:String!,$ledgerId:String!) { parseReceipt(s3ObjectKey:$s3ObjectKey,ledgerId:$ledgerId) { amount currency } }",
      );
      const tool = await f.mcp();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        amount: -3800,
        currency: expected,
      });
      expect(result.errors).toBeUndefined();
      expect(result.data?.parseReceipt).toEqual({
        amount: -3800,
        currency: expected,
      });
      expect(tool.isError).not.toBe(true);
      expect(tool.structuredContent).toMatchObject({
        result: { amount: -3800, currency: expected },
      });
    } finally {
      await f.close();
    }
  },
);

it("keeps a return receipt positive and recommends its payment and expense accounts", async () => {
  const f = await fixture();
  const returned = {
    ...receipt,
    description: "Returned headphones",
    amount: 25,
    currency: "USD",
  };
  jest.mocked(extractReceiptFromFile).mockResolvedValue({
    transaction: returned,
    tokenUsage: { inputTokens: 80, outputTokens: 20 },
  });
  try {
    const response = await f.rest();
    const graphql = await f.gql();
    const tool = await f.mcp();
    expect(response.status).toBe(200);
    expect(graphql.errors).toBeUndefined();
    expect(tool.isError).not.toBe(true);
    for (const result of [
      await response.json(),
      graphql.data!.parseReceipt,
      (tool.structuredContent as { result: unknown }).result,
    ]) {
      expect(result).toMatchObject({ ...returned, ...recommendation });
    }
    expect(recommendAccounts).toHaveBeenCalledWith(
      expect.anything(),
      { ...returned, amount: -25 },
      ["Assets:Cash", "Expenses:Food"],
    );
  } finally {
    await f.close();
  }
});

it("preserves an unknown date and absent account recommendations", async () => {
  const f = await fixture();
  jest.mocked(extractReceiptFromFile).mockResolvedValue({
    transaction: { ...receipt, date: "" },
    tokenUsage: { inputTokens: 1, outputTokens: 2 },
  });
  jest.mocked(recommendAccounts).mockResolvedValue({
    recommendation: {
      sourceAccount: null,
      targetAccount: null,
      confidence: 0,
      reasoning: "No matching accounts",
    },
    tokenUsage: { inputTokens: 3, outputTokens: 4 },
  });
  try {
    const r = await f.rest();
    const g = await f.gql();
    const m = await f.mcp();
    expect(r.status).toBe(200);
    expect(g.errors).toBeUndefined();
    expect(m.isError).not.toBe(true);
    for (const result of [
      await r.json(),
      g.data!.parseReceipt,
      (m.structuredContent as { result: unknown }).result,
    ] as Record<string, unknown>[]) {
      expect({
        ...result,
        sourceAccount: result.sourceAccount ?? null,
        targetAccount: result.targetAccount ?? null,
      }).toEqual({
        ...receipt,
        date: null,
        currency: null,
        sourceAccount: null,
        targetAccount: null,
      });
    }
    expect(f.charge).toHaveBeenCalledWith("usr_alice", 10);
  } finally {
    await f.close();
  }
});

it.each([undefined, "beancount-mobile"])(
  "refuses a different credential pin before storage or extraction (%s)",
  async (appId) => {
    const f = await fixture(
      viaApp({ ...identity, ledgerScope: "other/books" }, appId),
      appId,
    );
    try {
      expect((await f.rest()).status).toBe(403);
      expect((await f.gql()).errors).toHaveLength(1);
      expect(
        (
          await f.client.callTool({
            name: "parseReceipt",
            arguments: { objectKey: input.s3ObjectKey, ledger: "alice/main" },
          })
        ).isError,
      ).toBe(true);
      expect(f.metadata).not.toHaveBeenCalled();
      expect(extractReceiptFromFile).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

// ADR 001 D2: the app reaches this through GraphQL and REST, never MCP, which
// refuses sessions and is not the app OAuth client's audience.
it.each(sendingAppIds(APP_CALLERS))(
  "$name sending $appId bypasses exhausted plan quota while recording actual usage",
  async ({ caller, appId }) => {
    const f = await fixture(caller, appId);
    f.check.mockResolvedValue(freeMonth(25_000));
    try {
      const r = await f.rest();
      const g = await f.gql();
      expect(r.status).toBe(200);
      expect(g.errors).toBeUndefined();
      for (const result of [await r.json(), g.data!.parseReceipt]) {
        expect(result).toEqual({
          ...receipt,
          currency: null,
          ...recommendation,
        });
      }
      expect(f.reserve).toHaveBeenCalledTimes(2);
      expect(f.reserve).toHaveBeenCalledWith(
        "usr_alice",
        expect.any(Number),
        2_000_000,
      );
      expect(f.charge).toHaveBeenCalledTimes(2);
      expect(f.charge).toHaveBeenCalledWith("usr_alice", 140);
    } finally {
      await f.close();
    }
  },
);

it.each(sendingAppIds(APP_CALLERS))(
  "refuses $name sending $appId once the account's month reaches the app's own limit",
  async ({ caller, appId }) => {
    const f = await fixture(caller, appId);
    f.check.mockResolvedValue(freeMonth(2_000_000));
    const message =
      "This account's monthly AI quota is used up (2000000 of 2000000 tokens in 2026-12). It resets at 2027-01-01T00:00:00.000Z.";
    try {
      const r = await f.rest();
      const g = await f.gql();
      expect(r.status).toBe(403);
      expect((await r.json()).error).toMatchObject({
        code: "RESOURCE_LIMIT_REACHED",
        message,
        metadata: { limitOwner: "REQUESTER" },
      });
      expect(g.errors?.[0].originalError).toMatchObject({
        category: "RESOURCE_LIMIT_REACHED",
        message,
      });
      expect(f.reserve).not.toHaveBeenCalled();
      expect(f.metadata).not.toHaveBeenCalled();
      expect(extractReceiptFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it.each(sendingAppIds(NON_APP_CALLERS))(
  "holds $name sending $appId to exhausted plan quota on every surface",
  async ({ caller, appId }) => {
    const f = await fixture(caller, appId);
    f.check.mockResolvedValue({
      allowed: false,
      currentCount: 1000,
      maxAllowed: 1000,
    });
    try {
      const r = await f.rest();
      const g = await f.gql();
      const m = await f.mcp();
      expect(r.status).toBe(403);
      expect((await r.json()).error).toMatchObject({
        code: "RESOURCE_LIMIT_REACHED",
        metadata: { limitOwner: "REQUESTER" },
      });
      expect(g.errors?.[0].originalError).toMatchObject({
        category: "RESOURCE_LIMIT_REACHED",
      });
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        error: { code: "RESOURCE_LIMIT_REACHED" },
      });
      expect(f.check).toHaveBeenCalledTimes(3);
      expect(f.metadata).not.toHaveBeenCalled();
      expect(extractReceiptFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it("keeps concurrent and subsequent web requests subject to quota on the same account", async () => {
  // One app sign-in throughout, so only the header separates mobile from web.
  const f = await fixture(viaApp(identity, "beancount-mobile"));
  f.check.mockResolvedValue(freeMonth(25_000));
  let started!: () => void;
  let release!: () => void;
  const parsing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const finish = new Promise<void>((resolve) => {
    release = resolve;
  });
  jest.mocked(extractReceiptFromFile).mockImplementationOnce(async () => {
    started();
    await finish;
    return {
      transaction: receipt,
      tokenUsage: { inputTokens: 80, outputTokens: 20 },
    };
  });
  const mobileRequest = f.rest(input, { "x-app-id": "beancount-mobile" });
  try {
    // Hold the mobile model call open so the web check runs while it is in flight.
    await Promise.race([
      parsing,
      mobileRequest.then(() => {
        throw new Error("Mobile request finished before extraction");
      }),
    ]);
    const webHeaders: Record<string, string>[] = [
      {},
      { "x-app-id": "unknown-app" },
    ];
    for (const headers of webHeaders) {
      const response = await f.rest(input, headers);
      expect(response.status).toBe(403);
      await response.text();
    }
    expect(f.metadata).toHaveBeenCalledTimes(1);
    expect(extractReceiptFromFile).toHaveBeenCalledTimes(1);
    expect(f.charge).not.toHaveBeenCalled();
    release();
    const response = await mobileRequest;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ...receipt,
      currency: null,
      ...recommendation,
    });
    const later = await f.rest();
    expect(later.status).toBe(403);
    await later.text();
    expect(f.check).toHaveBeenCalledTimes(4);
    expect(f.charge).toHaveBeenCalledTimes(1);
    expect(f.charge).toHaveBeenCalledWith("usr_alice", 140);
  } finally {
    release();
    await Promise.allSettled([
      mobileRequest.then((response) =>
        response.bodyUsed ? undefined : response.text(),
      ),
    ]);
    await f.close();
  }
});

// w23-routine/m11/t002: every key spelling works at every input.
it.each(["objectKey", "receiptObjectKey"])(
  "accepts the %s twin on every surface",
  async (twin) => {
    const f = await fixture();
    try {
      const r = await f.rest({ [twin]: input.s3ObjectKey });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({
        ...receipt,
        currency: null,
        ...recommendation,
      });
      const g = await f.gql(
        { key: input.s3ObjectKey, ledgerId: input.ledgerId },
        `mutation($key:String!,$ledgerId:String!) { parseReceipt(${twin}:$key,ledgerId:$ledgerId) { date payee description amount currency sourceAccount targetAccount } }`,
      );
      expect(g.errors).toBeUndefined();
      expect(g.data!.parseReceipt).toEqual({
        ...receipt,
        currency: null,
        ...recommendation,
      });
      const m = await f.client.callTool({
        name: "parseReceipt",
        arguments: { [twin]: input.s3ObjectKey },
      });
      expect(m.isError).not.toBe(true);
      expect((m.structuredContent as { result: unknown }).result).toEqual({
        ...receipt,
        currency: null,
        ...recommendation,
      });
    } finally {
      await f.close();
    }
  },
);

it("accepts two spellings of the same key without refusing", async () => {
  const f = await fixture();
  try {
    const r = await f.rest({
      s3ObjectKey: input.s3ObjectKey,
      receiptObjectKey: input.s3ObjectKey,
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      ...receipt,
      currency: null,
      ...recommendation,
    });
  } finally {
    await f.close();
  }
});

it("refuses two different keys as bad input on every surface", async () => {
  const f = await fixture();
  const other = "tmp/usr_alice/other.pdf";
  try {
    const r = await f.rest({
      s3ObjectKey: input.s3ObjectKey,
      objectKey: other,
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const g = await f.gql(
      { a: input.s3ObjectKey, b: other, ledgerId: input.ledgerId },
      "mutation($a:String!,$b:String!,$ledgerId:String!) { parseReceipt(s3ObjectKey:$a,receiptObjectKey:$b,ledgerId:$ledgerId) { date } }",
    );
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    const m = await f.client.callTool({
      name: "parseReceipt",
      arguments: { s3ObjectKey: input.s3ObjectKey, objectKey: other },
    });
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    expect(f.check).not.toHaveBeenCalled();
    expect(f.metadata).not.toHaveBeenCalled();
    expect(f.charge).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("refuses a missing key as bad input on every surface", async () => {
  const f = await fixture();
  try {
    const r = await f.rest({});
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const g = await f.gql(
      { ledgerId: input.ledgerId },
      "mutation($ledgerId:String!) { parseReceipt(ledgerId:$ledgerId) { date } }",
    );
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    const m = await f.client.callTool({
      name: "parseReceipt",
      arguments: {},
    });
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    expect(f.check).not.toHaveBeenCalled();
    expect(f.metadata).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w1/190: the receipt twin of the never-uploaded parse — a 500 before.
it("answers an issued but never-uploaded receipt as NOT_FOUND on REST, GraphQL and MCP", async () => {
  const send = jest.spyOn(S3Client.prototype, "send").mockRejectedValue(
    Object.assign(new Error("NotFound"), {
      name: "NotFound",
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
  const f = await fixture(identity, undefined, (key) =>
    storage.getObjectMetadata(key),
  );
  try {
    // w31-routine/410: one hint on every surface, naming each surface's upload-URL
    // request. It named `generateTempAssetUploadUrl` alone, which REST has
    // no operation called.
    const r = await f.rest();
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({
      error: {
        code: "NOT_FOUND",
        message: "Temporary asset not found",
        metadata: { hint: TEMP_ASSET_NOT_FOUND_HINT },
      },
    });
    const g = await f.gql();
    const gqlError = g.errors![0];
    expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
      message: "Temporary asset not found",
      extensions: { code: "NOT_FOUND", hint: TEMP_ASSET_NOT_FOUND_HINT },
    });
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
    for (const name of Object.values(UPLOAD_URL)) {
      expect(TEMP_ASSET_NOT_FOUND_HINT).toContain(name);
    }
    expect(f.download).not.toHaveBeenCalled();
    expect(f.charge).not.toHaveBeenCalled();
    expect(extractReceiptFromFile).not.toHaveBeenCalled();
  } finally {
    await f.close();
    send.mockRestore();
  }
});
