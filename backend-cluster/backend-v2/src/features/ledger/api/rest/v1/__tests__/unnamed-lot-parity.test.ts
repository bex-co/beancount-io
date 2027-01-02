import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerEntryMutationResolver } from "../../../resolvers/ledger-entry-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import {
  LedgerEntryService,
  createLedgerEntryWriter,
} from "@/features/ledger/service/ledger-entry-service";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { DirectiveAppendWorkflow } from "@/features/ledger/workflow/directive-append-workflow";
import { AuthorizationService } from "@/server/api/authorization";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { FavaApiError } from "@/foundation/fava/api-client";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

/**
 * w31-routine/797: a sale that names no lot its account holds, on all three
 * surfaces. The ledger service judges it, but only for the entries a write
 * tells it about: the bulk route by `checkLots`, the projected check by the
 * lines in `written`. A write that left either out read as valid. The fake
 * ledger answers as the real one does, and nothing when it is not asked.
 *
 * w31-routine/802: and a balance that fails, whose error keeps bean-check's
 * words and says in a `hint` what to send instead.
 */

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};

const BALANCE = "2026-08-20 balance Assets:Cash  5.00 USD";
const MAIN = [
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Assets:Cash",
  "",
  '2026-08-03 * "buy"',
  "  Assets:Broker  10 ACME {100 USD}",
  "  Assets:Cash  -1000 USD",
  "",
  "; The note of a later day, below what is added.",
  '2026-12-31 note Assets:Cash "year end"',
  "",
].join("\n");
const UNNAMED = "Assets:Broker -5 ACME @ 120 USD names no lot";
const IMBALANCE = "Transaction does not balance: residual -100.00 USD";
const FAILED =
  "Balance failed for Assets:Cash: expected 5.00 USD, got 9.00 USD (4.00 too much)";
const HINT = "For a closing balance, use the next day's date";

const envelope = (data: unknown) => ({ data: { success: true, data } });
const decode = (content: string) => Buffer.from(content, "base64").toString();
const at = (text: string, pattern: RegExp) =>
  text.split("\n").findIndex((line) => pattern.test(line)) + 1;

/** What the ledger finds wrong with `text`, asked about its `judged` lines. */
function verdict(text: string, judged: readonly number[]) {
  const balance = at(text, / balance /);
  if (balance > 0) {
    return [
      {
        message: FAILED,
        code: "E2001",
        source: { filename: "main.bean", lineno: balance },
        hint: judged.includes(balance) ? HINT : null,
      },
    ];
  }
  const sale = at(text, /\* "sell"$/);
  if (sale === 0) return [];
  const source = { filename: "main.bean", lineno: sale };
  return [
    ...(judged.includes(sale)
      ? [
          {
            message: UNNAMED,
            code: "UNNAMED_LOT",
            source: { ...source, lineno: sale + 1 },
          },
        ]
      : []),
    ...(/Income:Gains +-100/.test(text)
      ? [{ message: IMBALANCE, code: "E3001", source }]
      : []),
  ];
}

type BulkBody = {
  entries: { item: { postings?: { account: string }[] } }[];
  allowInvalid?: boolean;
  dryRun?: boolean;
  checkLots?: boolean;
};

const addBulkEntries = jest.fn(
  async (_owner: string, _name: string, body: BulkBody) => {
    const { postings } = body.entries[0]!.item;
    const gain = postings && postings.length > 2;
    const errors = verdict(
      postings
        ? `2026-08-20 * "sell"${gain ? "\n  Income:Gains -100 USD" : ""}`
        : BALANCE,
      body.checkLots ? [1] : [],
    );
    if (errors.length > 0 && !body.allowInvalid) {
      const detail = errors.map(({ message }) => message).join("; ");
      throw new FavaApiError(detail, 400, {
        error: detail,
        code: "NEW_LEDGER_ERRORS",
        details: {
          count: errors.length,
          detail,
          action: "add",
          ...(postings ? {} : { hint: HINT }),
        },
      });
    }
    return envelope({
      entry_hashes: body.dryRun ? [] : ["hash-0"],
      included_files: [],
      errors_before: 0,
      errors_after: errors.length,
      new_errors: errors,
    });
  },
);
const checkProjectedErrors = jest.fn(
  async (
    _owner: string,
    _name: string,
    body: {
      files: { path: string; content: string }[];
      written?: { path: string; line: number }[];
    },
  ) =>
    envelope(
      verdict(
        body.files.map(({ content }) => decode(content)).join("\n"),
        (body.written ?? []).map(({ line }) => line),
      ),
    ),
);

const favaClients = {
  getPublicApiClient: async () => ({
    entries: { addBulkEntries },
    repo: { repoGetAllCommits: async () => envelope([{ sha: "c0" }]) },
    reports: {
      getLedgerBcioOptions: async () => envelope({ default_file: "main.bean" }),
      checkProjectedErrors,
      getProjectedSourceFiles: async () => envelope(["main.bean"]),
      getProjectedEntryIds: async () => envelope({ entry_hashes: ["hash-0"] }),
    },
    ledgers: {
      getLedgerFile: async () => envelope({ path: "main.bean", sha: "s0" }),
      getLedgerFilesContent: async () =>
        envelope([{ path: "main.bean", sha: "s0", content: MAIN }]),
      changeLedgerFiles: async () => envelope({ commit: "c1" }),
    },
  }),
};

let resolver: LedgerEntryMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
let rest: Awaited<ReturnType<typeof startV1TestServer>>;
let client: Client;
let server: ReturnType<typeof assembleMcpRegistry>;

beforeAll(async () => {
  const authorization = new AuthorizationService(
    { check: async () => true } as never,
    (() => {}) as never,
  );
  const service = new LedgerEntryService(
    createLedgerEntryWriter(favaClients as never),
    authorization,
    new DirectiveAppendWorkflow(
      new LedgerRepoService(favaClients as never, authorization),
      favaClients as never,
      { getUserApiClient: async () => ({}) as never },
    ),
  );
  resolver = new LedgerEntryMutationResolver(service);
  schema = await buildSchema({
    resolvers: [LedgerEntryMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerEntryMutationResolver
          ? resolver
          : new HealthResolver(),
    },
    validate: true,
  });
  rest = await startV1TestServer(
    { services: { ledgerEntry: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  server = assembleMcpRegistry(
    {
      identity,
      ledgerEntryService: service,
      services: { ledgerData: { getErrors: async () => [] } },
    } as unknown as McpRequestContext,
    config,
  );
  client = new Client({ name: "unnamed-lot-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
});
afterAll(async () => {
  await client.close();
  await server.close();
  await rest.close();
});
beforeEach(clearRateLimitShadows);

const units = (number: string, currency: string) => ({ number, currency });
const saleEntry = (gain: boolean) => ({
  date: "2026-08-20",
  flag: "*",
  narration: "sell",
  postings: [
    {
      account: "Assets:Broker",
      units: units("-5", "ACME"),
      price: units("120", "USD"),
    },
    { account: "Assets:Cash", units: units("600", "USD") },
    ...(gain ? [{ account: "Income:Gains", units: units("-100", "USD") }] : []),
  ],
});
const saleText = (gain: boolean) =>
  `2026-08-20 * "sell"\n  Assets:Broker  -5 ACME @ 120 USD\n  Assets:Cash  600 USD\n${gain ? "  Income:Gains  -100 USD\n" : ""}`;

type Write = "entries" | "text";
type Options = {
  gain?: boolean;
  balance?: boolean;
  dryRun?: boolean;
  allowInvalid?: boolean;
};
const balanceEntry = {
  date: "2026-08-20",
  account: "Assets:Cash",
  amount: units("5.00", "USD"),
};
/** What a write sends: a balance, or the sale with its gain or without. */
const textOf = ({ gain = false, balance }: Options) =>
  balance ? `${BALANCE}\n` : saleText(gain);
const entriesOf = ({ gain = false, balance }: Options) => [
  balance
    ? { type: "balance", entry: balanceEntry }
    : { type: "transaction", entry: saleEntry(gain) },
];
const flagsOf = ({ dryRun, allowInvalid }: Options) => ({
  dryRun,
  allowInvalid,
});
type Answer = {
  code?: string;
  message?: string;
  hint?: string;
  valid?: boolean;
  newErrors?: { message: string; source?: string; hint?: string }[];
};

const overRest = async (write: Write, options: Options) => {
  const response = await fetch(
    `${rest.url}/api-gateway/v1/ledgers/alice/main/${write === "text" ? "directives/text" : "entries"}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...(write === "text"
          ? { text: textOf(options) }
          : { entries: entriesOf(options) }),
        ...flagsOf(options),
      }),
    },
  );
  const body = await response.json();
  return (
    response.ok ? body : { ...body.error, ...body.error.metadata }
  ) as Answer;
};
const overGraphql = async (write: Write, options: Options) => {
  const [field, type, value] =
    write === "text"
      ? ["appendLedgerText", "String!", textOf(options)]
      : [
          "bulkEntries",
          "[AddEntryInput!]!",
          entriesOf(options).map(({ type, entry }) => ({
            type: type.toUpperCase(),
            [type]: entry,
          })),
        ];
  const result = await graphql({
    schema,
    source: `mutation($value:${type},$dryRun:Boolean,$allowInvalid:Boolean){
      ${field}(ledgerId:"alice/main",${write === "text" ? "text" : "entries"}:$value,dryRun:$dryRun,allowInvalid:$allowInvalid) {
        valid newErrors { message source hint }
      }
    }`,
    variableValues: { value, ...flagsOf(options) },
    contextValue: {
      identity,
      getCurrentIdentity: () => identity,
      platform: "web",
    },
  });
  const [error] = result.errors ?? [];
  if (error) {
    const { message, extensions } = formatError(error.toJSON(), error);
    return {
      message,
      code: extensions?.code,
      hint: extensions?.hint,
    } as Answer;
  }
  return result.data![field as string] as Answer;
};
const overMcp = async (write: Write, options: Options) => {
  const result = await client.callTool({
    name: write === "text" ? "appendLedgerText" : "addLedgerEntries",
    arguments: {
      ...(write === "text"
        ? { text: textOf(options) }
        : { entries: entriesOf(options) }),
      ...flagsOf(options),
    },
  });
  const content = result.structuredContent as {
    error?: Answer;
    result?: { validation: Answer };
  };
  return content.error ?? content.result!.validation;
};

const SURFACES = { rest: overRest, graphql: overGraphql, mcp: overMcp };

describe.each(Object.entries(SURFACES))("%s", (_surface, send) => {
  describe.each(["entries", "text"] as const)("a sale sent as %s", (write) => {
    it("is refused on commit, and a preview of it is not valid", async () => {
      expect(await send(write, { dryRun: true })).toMatchObject({
        valid: false,
        newErrors: [{ message: UNNAMED }],
      });
      expect(await send(write, {})).toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining(UNNAMED),
      });
    });

    it("is told its lot before the imbalance its gain causes", async () => {
      const refusal = await send(write, { gain: true });
      expect(refusal.code).toBe("VALIDATION_FAILED");
      expect(refusal.message).toMatch(
        new RegExp(`${UNNAMED}.*${IMBALANCE.replace(".", "\\.")}`),
      );
    });

    it("is recorded with allowInvalid, which still reports it", async () => {
      expect(await send(write, { allowInvalid: true })).toMatchObject({
        valid: false,
        newErrors: [{ message: UNNAMED }],
      });
    });
  });

  it.each(["entries", "text"] as const)(
    "a balance that fails, sent as %s, is told what to send in a hint",
    async (write) => {
      const error = { message: FAILED, hint: HINT };
      expect(await send(write, { balance: true, dryRun: true })).toMatchObject({
        valid: false,
        newErrors: [error],
      });
      expect(
        await send(write, { balance: true, allowInvalid: true }),
      ).toMatchObject({ newErrors: [error] });
      expect(await send(write, { balance: true })).toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining(FAILED),
        hint: expect.stringMatching(
          new RegExp(`^${HINT}\\. The .* pass \`allowInvalid: true\``),
        ),
      });
    },
  );
});
