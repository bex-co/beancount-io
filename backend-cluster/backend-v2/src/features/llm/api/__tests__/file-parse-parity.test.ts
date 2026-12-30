import { requestPlatform } from "@/server/api/request-platform";
import "reflect-metadata";
jest.mock("../../utils/extract-transactions-from-file", () => ({
  extractTransactionsFromFile: jest.fn(),
}));
jest.mock("../../utils/call-llm", () => ({ callLLM: jest.fn() }));
import { fakeRedisAdmission } from "@/foundation/redis/__tests__/fake-redis-counter";
jest.mock(
  "@/foundation/redis/redis-admission",
  () =>
    jest.requireActual<
      typeof import("@/foundation/redis/__tests__/fake-redis-counter")
    >("@/foundation/redis/__tests__/fake-redis-counter").fakeRedisAdmission,
);
import { extractTransactionsFromFile } from "../../utils/extract-transactions-from-file";
import { estimateFileParseTokens } from "../../utils/extract-transactions-from-file/estimate-tokens";
import { callLLM } from "../../utils/call-llm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LLMParserResolver } from "../llm-parser-resolver";
import {
  LLMService,
  TEXT_ENCODING_HINT,
  UNREADABLE_STATEMENT_HINT,
} from "../../service/llm-service";
import { S3Client } from "@aws-sdk/client-s3";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  TEMP_ASSET_NOT_FOUND_HINT,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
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
import { answering } from "@/features/llm/service/__tests__/helpers/answering";
import { ModelCallError } from "@/features/llm/utils/ai-error-summary";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const input = { s3ObjectKey: "tmp/usr_alice/statement.csv", fileFormat: "csv" };
const rows = [
  {
    date: "2026-09-01",
    payee: "Café",
    description: "Breakfast",
    amount: -12.34,
  },
  {
    date: "2026-09-02",
    payee: "Employer",
    description: "Salary",
    amount: 4567.89,
  },
];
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
  jest.mocked(callLLM).mockReset();
  jest.mocked(extractTransactionsFromFile).mockReset();
  jest.mocked(extractTransactionsFromFile).mockImplementation(
    answering(100, {
      transactions: rows,
    }),
  );
});

it("grounds actual model descriptions identically through REST, GraphQL, and MCP without changing public rows or charges", async () => {
  jest
    .mocked(extractTransactionsFromFile)
    .mockImplementation(
      jest.requireActual<
        typeof import("../../utils/extract-transactions-from-file")
      >("../../utils/extract-transactions-from-file")
        .extractTransactionsFromFile,
    );
  const source = [
    "Date,Payee,Description,Amount",
    "2026-10-01,QA Synthetic Grocer,,-23.10",
    "2026-10-02,QA Synthetic Payroll,QA Synthetic Gehalt,500.00",
    "2026-10-03,QA Synthetic Bäckerei,Café Frühstück,-5.50",
    "",
  ].join("\n");
  const modelRows = [
    {
      date: "2026-10-01",
      payee: "QA Synthetic Grocer",
      description: "Grocery purchase",
      amount: -23.1,
    },
    {
      date: "2026-10-02",
      payee: "QA Synthetic Payroll",
      description: "Salary payment",
      amount: 500,
    },
    {
      date: "2026-10-03",
      payee: "QA Synthetic Bäckerei",
      description: " Café Frühstück ",
      amount: -5.5,
    },
  ];
  const expectedRows = [
    { ...modelRows[0], description: "" },
    { ...modelRows[1], description: "" },
    { ...modelRows[2], description: "Café Frühstück" },
  ];
  jest.mocked(callLLM).mockImplementation(
    answering(100, {
      transactions: modelRows,
    }),
  );
  const nativeFetch = global.fetch;
  const fetchFile = jest
    .spyOn(global, "fetch")
    .mockImplementation((url, init) => {
      if (String(url) === "https://storage.invalid/fixture") {
        return Promise.resolve(
          new Response(source, { headers: { "content-type": "text/csv" } }),
        );
      }
      return nativeFetch(url, init);
    });
  const f = await fixture();
  try {
    const r = await f.rest();
    const g = await f.gql();
    const m = await f.mcp();
    expect(r.status).toBe(200);
    expect(g.errors).toBeUndefined();
    expect(m.isError).not.toBe(true);
    expect(await r.json()).toEqual({ rows: expectedRows });
    expect(g.data!.parseFile).toEqual({ rows: expectedRows });
    expect(m.structuredContent).toEqual({
      ok: true,
      result: { rows: expectedRows },
    });
    expect(callLLM).toHaveBeenCalledTimes(3);
    expect(
      fetchFile.mock.calls.filter(
        ([url]) => String(url) === "https://storage.invalid/fixture",
      ),
    ).toHaveLength(3);
    expect(f.metadata).toHaveBeenCalledTimes(3);
    expect(f.charge).toHaveBeenCalledTimes(3);
    expect(f.charge).toHaveBeenCalledWith("usr_alice", 100);
  } finally {
    await f.close();
    fetchFile.mockRestore();
  }
});

async function fixture(
  caller = identity,
  appId?: string,
  readMetadata: (
    key: string,
  ) => ReturnType<AssetStorageService["getObjectMetadata"]> = async () => ({
    contentType: "text/csv",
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
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ),
  );
  const authorize = jest.spyOn(authorization, "authorizeOrThrow");
  const service = new LLMService(
    {} as never,
    { getObjectMetadata: metadata, generateDownloadUrl: download } as never,
    allowance as never,
    {
      openai: { apiKey: "fixture", baseUrl: "https://api.openai.com/v1" },
    } as never,
    authorization,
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
  const client = new Client({ name: "file-parse-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    authorize,
    check,
    charge,
    reserve: allowance.reserve,
    settle: allowance.settle,
    metadata,
    download,
    rest: (body: unknown = input) =>
      fetch(`${rest.url}/api-gateway/v1/import/parse-file`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    gql: (
      args: Record<string, unknown> = input,
      source = "mutation($s3ObjectKey:String!,$fileFormat:String!) { parseFile(s3ObjectKey:$s3ObjectKey,fileFormat:$fileFormat) { rows { date payee description amount } } }",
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
      client.callTool({ name: "parseFile", arguments: args }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

it.each([
  ["ofx", "application/x-ofx"],
  ["pdf", "application/pdf"],
  ["png", "image/png"],
])(
  "refuses an empty %s statement identically on every surface",
  async (fileFormat, contentType) => {
    const f = await fixture(identity, undefined, async () => ({
      contentType,
      contentLength: 0,
    }));
    const args = {
      s3ObjectKey: `tmp/usr_alice/statement.${fileFormat}`,
      fileFormat,
    };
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
      expect(extractTransactionsFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it.each([
  identity,
  { ...identity, ledgerScope: undefined, scopes: new Set(["ledger.read"]) },
])("returns full rows and charges the actor with %j", async (caller) => {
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
      g.data!.parseFile,
      (m.structuredContent as { result: unknown }).result,
    ])
      expect(result).toEqual({ rows });
    expect(f.charge).toHaveBeenCalledTimes(3);
    expect(f.charge).toHaveBeenCalledWith("usr_alice", 100);
    // Each surface holds the parse's estimate before the model reads the
    // upload and settles the hold to what the model used.
    const estimate = estimateFileParseTokens({
      format: "csv",
      mediaType: "text/csv",
      contentLength: 1,
    });
    expect(f.reserve).toHaveBeenCalledTimes(3);
    expect(f.reserve).toHaveBeenCalledWith("usr_alice", estimate, undefined);
    expect(f.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(extractTransactionsFromFile).mock.invocationCallOrder[0],
    );
    expect(f.settle).toHaveBeenCalledTimes(3);
    expect(f.settle).toHaveBeenCalledWith(
      "usr_alice",
      expect.objectContaining({ reservedTokens: estimate }),
      100,
    );
    expect(extractTransactionsFromFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fileUrl: "https://storage.invalid/fixture",
        format: "csv",
        mediaType: "text/csv",
      }),
    );
  } finally {
    await f.close();
  }
});

it.each(
  [undefined, "beancount-mobile"].flatMap((appId) =>
    [
      "tmp/usr_other/statement.csv",
      "assets/usr_alice/statement.csv",
      "tmp/usr_alice/",
      "tmp/usr_alice/../usr_other/statement.csv",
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
      expect(extractTransactionsFromFile).not.toHaveBeenCalled();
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
      expect(extractTransactionsFromFile).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

// w21/325: a HEIC statement photo reached the model and failed there as a
// generic parse error; only receipts had the format allowlist.
it("refuses a HEIC statement as bad input naming the formats, before the model, on every surface", async () => {
  const f = await fixture();
  f.metadata.mockResolvedValue({ contentType: "image/heic" });
  try {
    const r = await f.rest();
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({
      error: {
        code: "BAD_USER_INPUT",
        message: expect.stringContaining("JPEG, PNG, GIF, WEBP"),
      },
    });
    const g = await f.gql();
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
      message: expect.stringContaining("JPEG, PNG, GIF, WEBP"),
    });
    const m = await f.mcp();
    expect(m.isError).toBe(true);
    expect(
      (m.structuredContent as { error: { code: string } }).error.code,
    ).toBe("BAD_USER_INPUT");
    expect(f.download).not.toHaveBeenCalled();
    expect(extractTransactionsFromFile).not.toHaveBeenCalled();
    expect(f.charge).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w31-routine/411: both providers refuse a spreadsheet as a file part while building
// the request, so it failed as INTERNAL_SERVER_ERROR whose hint said changing
// the request would not help.
it.each([
  [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "tmp/usr_alice/statement.xlsx",
    "xlsx",
  ],
  ["application/vnd.ms-excel", "tmp/usr_alice/statement.xls", "xls"],
])(
  "refuses a spreadsheet stored as %s as bad input naming CSV, before the download, model or charge, on every surface",
  async (contentType, s3ObjectKey, fileFormat) => {
    const f = await fixture(identity, undefined, async () => ({
      contentType,
    }));
    const args = { s3ObjectKey, fileFormat };
    const message = `objectKey must name a CSV, OFX, QIF or PDF export, or an image (JPEG, PNG, GIF, WEBP); it was uploaded as ${contentType}`;
    try {
      const r = await f.rest(args);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          message,
          metadata: { field: "objectKey", hint: UNREADABLE_STATEMENT_HINT },
        },
      });
      const g = await f.gql(args);
      const gqlError = g.errors![0];
      expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
        message,
        extensions: { code: "BAD_USER_INPUT", hint: UNREADABLE_STATEMENT_HINT },
      });
      const m = await f.mcp(args);
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message,
          hint: UNREADABLE_STATEMENT_HINT,
        },
      });
      expect(UNREADABLE_STATEMENT_HINT).toContain("CSV UTF-8");
      expect(f.metadata).toHaveBeenCalledTimes(3);
      expect(f.download).not.toHaveBeenCalled();
      expect(extractTransactionsFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

// w31-routine/411: Chrome and Edge on Windows sign a `.csv` as application/vnd.ms-excel
// when Excel is installed; it went to the model as a file part and failed.
it.each([
  ["application/vnd.ms-excel", "tmp/usr_alice/statement.csv", "csv"],
  ["application/vnd.ms-excel", "tmp/usr_alice/statement", "csv"],
  ["application/csv", "tmp/usr_alice/statement.csv", "csv"],
])(
  "reads a CSV stored as %s at %s as text on every surface",
  async (contentType, s3ObjectKey, fileFormat) => {
    jest
      .mocked(extractTransactionsFromFile)
      .mockImplementation(
        jest.requireActual<
          typeof import("../../utils/extract-transactions-from-file")
        >("../../utils/extract-transactions-from-file")
          .extractTransactionsFromFile,
      );
    const source =
      "Date,Payee,Description,Amount\r\n2026-09-01,Café,Breakfast,-12.34\r\n2026-09-02,Employer,Salary,4567.89\r\n";
    jest.mocked(callLLM).mockImplementation(
      answering(100, {
        transactions: rows,
      }),
    );
    const nativeFetch = global.fetch;
    const fetchFile = jest
      .spyOn(global, "fetch")
      .mockImplementation((url, init) =>
        String(url) === "https://storage.invalid/fixture"
          ? Promise.resolve(new Response(source))
          : nativeFetch(url, init),
      );
    const f = await fixture(identity, undefined, async () => ({
      contentType,
    }));
    const args = { s3ObjectKey, fileFormat };
    try {
      const r = await f.rest(args);
      const g = await f.gql(args);
      const m = await f.mcp(args);
      expect(r.status).toBe(200);
      expect(g.errors).toBeUndefined();
      expect(m.isError).not.toBe(true);
      for (const result of [
        await r.json(),
        g.data!.parseFile,
        (m.structuredContent as { result: unknown }).result,
      ])
        expect(result).toEqual({ rows });
      expect(callLLM).toHaveBeenCalledTimes(3);
      for (const [{ messages }] of jest.mocked(callLLM).mock.calls) {
        expect(messages).toEqual([
          { role: "user", content: expect.stringContaining(source) },
        ]);
      }
      expect(f.charge).toHaveBeenCalledTimes(3);
      expect(f.charge).toHaveBeenCalledWith("usr_alice", 100);
    } finally {
      await f.close();
      fetchFile.mockRestore();
    }
  },
);

// w31-routine/412: a text upload was read as UTF-8 with replacement, so a Windows-1252
// OFX memo reached the model with U+FFFD and grounding blanked it; bytes that
// are not text in any encoding they name now fail as bad input everywhere.
describe("text upload encodings (w31-routine/412)", () => {
  const ofx = Buffer.from(
    "OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\nENCODING:USASCII\r\nCHARSET:1252\r\nCOMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n" +
      "<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKTRANLIST>\r\n" +
      "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>-12.50<FITID>1<NAME>Café Müller<MEMO>Crème brûlée</STMTTRN>\r\n" +
      "</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\r\n",
    "latin1",
  );
  const ofxArgs = {
    s3ObjectKey: "tmp/usr_alice/statement.ofx",
    fileFormat: "ofx",
  };
  const ofxRows = [
    {
      date: "2026-01-05",
      payee: "Café Müller",
      description: "Crème brûlée",
      amount: -12.5,
    },
  ];

  function serve(bytes: Buffer) {
    jest
      .mocked(extractTransactionsFromFile)
      .mockImplementation(
        jest.requireActual<
          typeof import("../../utils/extract-transactions-from-file")
        >("../../utils/extract-transactions-from-file")
          .extractTransactionsFromFile,
      );
    jest.mocked(callLLM).mockImplementation(
      answering(100, {
        transactions: ofxRows,
      }),
    );
    const nativeFetch = global.fetch;
    return jest
      .spyOn(global, "fetch")
      .mockImplementation((url, init) =>
        String(url) === "https://storage.invalid/fixture"
          ? Promise.resolve(new Response(new Uint8Array(bytes)))
          : nativeFetch(url, init),
      );
  }

  it("reads a Windows-1252 OFX 1.02 memo whole on every surface", async () => {
    const fetchFile = serve(ofx);
    const f = await fixture(identity, undefined, async () => ({
      contentType: "application/x-ofx",
    }));
    try {
      const r = await f.rest(ofxArgs);
      const g = await f.gql(ofxArgs);
      const m = await f.mcp(ofxArgs);
      expect(r.status).toBe(200);
      expect(g.errors).toBeUndefined();
      expect(m.isError).not.toBe(true);
      for (const result of [
        await r.json(),
        g.data!.parseFile,
        (m.structuredContent as { result: unknown }).result,
      ])
        expect(result).toEqual({ rows: ofxRows });
      expect(callLLM).toHaveBeenCalledTimes(3);
      for (const [{ messages }] of jest.mocked(callLLM).mock.calls) {
        const sent = String(messages[0].content);
        expect(sent).toContain("<NAME>Café Müller<MEMO>Crème brûlée");
        expect(sent).not.toContain(String.fromCharCode(0xfffd));
      }
      expect(f.charge).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
      fetchFile.mockRestore();
    }
  });

  it.each([
    [
      "UTF-16 without a byte-order mark",
      Buffer.from("Date,Payee,Amount\r\n2026-01-05,Café,-12.50\r\n", "utf16le"),
      "text/csv",
    ],
    [
      "Windows-1252 bytes typed as UTF-8",
      Buffer.from("Date,Payee,Amount\r\n2026-01-05,Café,-12.50\r\n", "latin1"),
      "text/csv; charset=utf-8",
    ],
  ])(
    "refuses %s as the same bad input on every surface, before the model or a charge",
    async (_name, bytes, contentType) => {
      const fetchFile = serve(bytes);
      const f = await fixture(identity, undefined, async () => ({
        contentType,
      }));
      try {
        const r = await f.rest();
        expect(r.status).toBe(400);
        const rest = (await r.json()) as {
          error: { code: string; message: string; metadata: unknown };
        };
        expect(rest).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringMatching(/^objectKey must name UTF-8 text/),
            metadata: { field: "objectKey", hint: TEXT_ENCODING_HINT },
          },
        });
        const g = await f.gql();
        const gqlError = g.errors![0];
        expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
          message: rest.error.message,
          extensions: { code: "BAD_USER_INPUT", hint: TEXT_ENCODING_HINT },
        });
        const m = await f.mcp();
        expect(m.isError).toBe(true);
        expect(m.structuredContent).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            message: rest.error.message,
            hint: TEXT_ENCODING_HINT,
          },
        });
        expect(TEXT_ENCODING_HINT).toContain("CSV UTF-8");
        expect(f.download).toHaveBeenCalledTimes(3);
        expect(callLLM).not.toHaveBeenCalled();
        expect(f.charge).not.toHaveBeenCalled();
      } finally {
        await f.close();
        fetchFile.mockRestore();
      }
    },
  );
});

it("refuses exhausted quota before downloading or parsing", async () => {
  const f = await fixture();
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
    expect((await r.json()).error.metadata.limitOwner).toBe("REQUESTER");
    expect(g.errors).toHaveLength(1);
    // This harness skips the server's `formatError`, which copies `metadata`
    // into `extensions`; limit-owner-surfaces.test.ts covers that step.
    expect(g.errors?.[0].originalError).toMatchObject({
      metadata: { limitOwner: "REQUESTER" },
    });
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      error: { limitOwner: "REQUESTER" },
    });
    expect(f.metadata).not.toHaveBeenCalled();
    expect(f.download).not.toHaveBeenCalled();
    expect(extractTransactionsFromFile).not.toHaveBeenCalled();
    expect(f.charge).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it.each([
  {
    when: "the statement has more rows than one reply lists",
    tokens: 900,
    category: "BAD_USER_INPUT",
    status: 400,
    message:
      "The file has too many rows for one import; split it, for example by month. This attempt used part of this month's AI allowance.",
    reasonCode: "STATEMENT_TOO_LONG",
    hint: "Upload each part as its own file and parse them one by one.",
    fail: () => {
      jest
        .mocked(extractTransactionsFromFile)
        .mockImplementation(async (given) => {
          await answering(900, undefined)(given);
          throw new ModelCallError({
            name: "AI_NoObjectGeneratedError",
            message: "No object generated.",
            finishReason: "length",
          });
        });
    },
  },
  {
    when: "five other PDFs of the account are being read",
    category: "RATE_LIMITED",
    status: 429,
    message:
      "5 other PDFs of this account are still being read. Try again shortly.",
    reasonCode: "PDF_PARSES_IN_PROGRESS",
    hint: "Send this PDF again when one of them is done; an account has at most 5 read at once.",
    fail: () => {
      // Once for each surface.
      jest
        .spyOn(fakeRedisAdmission, "takeSlot")
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);
    },
  },
])(
  "refuses identically on every surface when $when",
  async ({ fail, tokens, category, status, message, reasonCode, hint }) => {
    fail();
    const f = await fixture(identity, undefined, async () => ({
      contentType: "application/pdf",
      contentLength: 1,
    }));
    const args = { s3ObjectKey: "tmp/usr_alice/year.pdf", fileFormat: "pdf" };
    try {
      const r = await f.rest(args);
      const g = await f.gql(args);
      const m = await f.mcp(args);
      expect(r.status).toBe(status);
      expect((await r.json()).error).toMatchObject({
        code: category,
        message,
        metadata: { reasonCode, hint },
      });
      expect(formatError(g.errors![0].toJSON(), g.errors![0])).toMatchObject({
        message,
        extensions: { code: category, reasonCode, hint },
      });
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        error: { code: category, message, hint, reasonCode },
      });
      if (tokens) {
        expect(f.charge).toHaveBeenCalledTimes(3);
        expect(f.charge).toHaveBeenCalledWith("usr_alice", tokens);
      } else {
        expect(f.reserve).not.toHaveBeenCalled();
        expect(extractTransactionsFromFile).not.toHaveBeenCalled();
      }
    } finally {
      await f.close();
    }
  },
);

it.each([undefined, "beancount-mobile"])(
  "propagates provider failure without charging a successful parse (%s)",
  async (appId) => {
    const f = await fixture(viaApp(identity, appId), appId);
    jest
      .mocked(extractTransactionsFromFile)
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
      for (const result of [await r.json(), g.data!.parseFile]) {
        expect(result).toEqual({ rows });
      }
      expect(f.reserve).toHaveBeenCalledTimes(2);
      expect(f.reserve).toHaveBeenCalledWith(
        "usr_alice",
        expect.any(Number),
        2_000_000,
      );
      expect(f.charge).toHaveBeenCalledTimes(2);
      expect(f.charge).toHaveBeenCalledWith("usr_alice", 100);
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
      expect(extractTransactionsFromFile).not.toHaveBeenCalled();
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
      expect(extractTransactionsFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

// w23-routine/m11/t002: every key spelling works at every input.
it.each(["objectKey", "receiptObjectKey"])(
  "accepts the %s twin on every surface",
  async (twin) => {
    const f = await fixture();
    try {
      const r = await f.rest({ [twin]: input.s3ObjectKey, fileFormat: "csv" });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ rows });
      const g = await f.gql(
        { key: input.s3ObjectKey, fileFormat: "csv" },
        `mutation($key:String!,$fileFormat:String!) { parseFile(${twin}:$key,fileFormat:$fileFormat) { rows { date payee description amount } } }`,
      );
      expect(g.errors).toBeUndefined();
      expect(g.data!.parseFile).toEqual({ rows });
      const m = await f.mcp({ [twin]: input.s3ObjectKey, fileFormat: "csv" });
      expect(m.isError).not.toBe(true);
      expect((m.structuredContent as { result: unknown }).result).toEqual({
        rows,
      });
    } finally {
      await f.close();
    }
  },
);

it("refuses two different keys as bad input on every surface", async () => {
  const f = await fixture();
  const other = "tmp/usr_alice/other.csv";
  try {
    const r = await f.rest({
      s3ObjectKey: input.s3ObjectKey,
      objectKey: other,
      fileFormat: "csv",
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const g = await f.gql(
      { a: input.s3ObjectKey, b: other, fileFormat: "csv" },
      "mutation($a:String!,$b:String!,$fileFormat:String!) { parseFile(s3ObjectKey:$a,receiptObjectKey:$b,fileFormat:$fileFormat) { rows { date } } }",
    );
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    const m = await f.mcp({
      s3ObjectKey: input.s3ObjectKey,
      objectKey: other,
      fileFormat: "csv",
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
    const r = await f.rest({ fileFormat: "csv" });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const g = await f.gql(
      { fileFormat: "csv" },
      "mutation($fileFormat:String!) { parseFile(fileFormat:$fileFormat) { rows { date } } }",
    );
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    const m = await f.mcp({ fileFormat: "csv" });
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

// w1/190: an issued key whose upload never happened was a 500 with "Retry
// once" on every surface; it is the temp-asset miss, before any model call.
it("answers an issued but never-uploaded key as NOT_FOUND on REST, GraphQL and MCP", async () => {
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
    // w31-routine/410: the same hint on every surface, naming each surface's
    // upload-URL request (receipt-parse-parity.test.ts checks the names).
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
    expect(f.download).not.toHaveBeenCalled();
    expect(f.charge).not.toHaveBeenCalled();
    expect(extractTransactionsFromFile).not.toHaveBeenCalled();
  } finally {
    await f.close();
    send.mockRestore();
  }
});

// w31-routine/049: empty or whitespace-only fileFormat passed through to PDP, quota,
// S3, and the LLM system prompt instead of failing upfront with BAD_USER_INPUT.
it.each(["", "   ", "\t\n"])(
  "refuses blank fileFormat %j as BAD_USER_INPUT before authorization, quota, S3, or LLM on every surface",
  async (fileFormat) => {
    const f = await fixture();
    const args = { ...input, fileFormat };
    try {
      const r = await f.rest(args);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          message: "fileFormat must not be empty",
          metadata: {
            field: "fileFormat",
            hint: expect.any(String),
          },
        },
      });

      const g = await f.gql(args);
      expect(g.errors).toHaveLength(1);
      const gqlError = g.errors![0];
      expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
        message: "fileFormat must not be empty",
        extensions: {
          code: "BAD_USER_INPUT",
          field: "fileFormat",
          hint: expect.any(String),
        },
      });

      const m = await f.mcp(args);
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: "fileFormat must not be empty",
          hint: expect.any(String),
        },
      });

      expect(f.authorize).not.toHaveBeenCalled();
      expect(f.check).not.toHaveBeenCalled();
      expect(f.metadata).not.toHaveBeenCalled();
      expect(f.download).not.toHaveBeenCalled();
      expect(extractTransactionsFromFile).not.toHaveBeenCalled();
      expect(f.charge).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it("trims surrounding whitespace on valid fileFormat identically across REST, GraphQL, and MCP", async () => {
  const f = await fixture();
  const args = { ...input, fileFormat: "  csv  " };
  try {
    const r = await f.rest(args);
    const g = await f.gql(args);
    const m = await f.mcp(args);
    expect(r.status).toBe(200);
    expect(g.errors).toBeUndefined();
    expect(m.isError).not.toBe(true);
    for (const result of [
      await r.json(),
      g.data!.parseFile,
      (m.structuredContent as { result: unknown }).result,
    ]) {
      expect(result).toEqual({ rows });
    }
    expect(extractTransactionsFromFile).toHaveBeenCalledTimes(3);
    for (const [call] of jest.mocked(extractTransactionsFromFile).mock.calls) {
      expect(call.format).toBe("csv");
    }
  } finally {
    await f.close();
  }
});
