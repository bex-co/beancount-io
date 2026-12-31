import "reflect-metadata";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerEntryMutationResolver } from "../../../resolvers/ledger-entry-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import {
  LedgerEntryService,
  createLedgerEntryWriter,
  type LedgerEntryInput,
} from "@/features/ledger/service/ledger-entry-service";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { graphqlNulMiddleware } from "@/server/graphql/nul-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import { FavaApiError } from "@/foundation/fava/api-client";
import { TOKEN_RULE_HINT } from "@/foundation/fava/error-to-domain";
import { MAX_BULK_ENTRIES } from "@/features/ledger/utils/bulk-entries-cap";
import { fakeRedisIdempotencyState } from "@/foundation/redis/__tests__/fake-redis-idempotency";

// Required inside the factory: these suites import the service before the fake.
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
// Each case starts with a fresh write budget: the preview-then-commit cases
// send two MCP writes apiece (w23-routine/219) and would otherwise exhaust it.
beforeEach(() => clearRateLimitShadows());
let resolver: LedgerEntryMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerEntryMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerEntryMutationResolver
          ? resolver
          : new HealthResolver(),
    },
    // The production order (`buildGraphqlSchema`), less the rate limiter.
    globalMiddlewares: [
      graphqlNulMiddleware(),
      graphqlScopeMiddleware("enforce"),
    ],
    validate: true,
  });
});

const date = "2026-09-01";
const amount = { number: "123.45", currency: "USD" };
const entries: LedgerEntryInput[] = [
  {
    type: "transaction",
    entry: {
      date,
      flag: "*",
      payee: "Café",
      narration: "Food",
      postings: [
        {
          account: "Assets:Cash",
          units: amount,
          price: { number: "1.01", currency: "EUR" },
          flag: "!",
        },
        {
          account: "Expenses:Food",
          units: { number: "-124.6845", currency: "EUR" },
        },
      ],
      tags: ["trip"],
      links: ["receipt"],
      meta: { source: "fixture", note: "Café" },
    },
  },
  { type: "commodity", entry: { date, currency: "USD" } },
  { type: "price", entry: { date, currency: "EUR", amount } },
  {
    type: "note",
    entry: { date, account: "Assets:Cash", content: "Café note" },
  },
  { type: "balance", entry: { date, account: "Assets:Cash", amount } },
  {
    type: "open",
    entry: { date, account: "Assets:Cash", currencies: ["USD", "EUR"] },
  },
  { type: "close", entry: { date, account: "Assets:Old" } },
  {
    type: "budget",
    entry: { date, account: "Expenses:Food", interval: "monthly", amount },
  },
  {
    type: "document",
    entry: {
      date,
      account: "Expenses:Food",
      filename: "receipt.pdf",
      tags: ["trip"],
      links: ["receipt"],
    },
  },
  { type: "event", entry: { date, type: "location", description: "Paris" } },
];
async function fixture(
  caller = identity,
  errorBatches: {
    message: string;
    source?: { filename: string; lineno: number };
  }[][] = [[], []],
) {
  const committed: unknown[] = [];
  const state = {
    writable: true,
    failCommit: false,
    unbalanced: false,
    wouldBreak: false,
    /** The error the ledger names while `wouldBreak` is set. */
    newError: "Duplicate open directive for Assets:Cash",
    /** bcio `account_file` routing template, when the ledger routes opens. */
    accountFile: null as string | null,
    /** bcio `transaction_file` routing template, when the ledger routes transactions. */
    transactionFile: null as string | null,
    /** bcio `note_file` routing template (w31-routine/451). */
    noteFile: null as string | null,
    /** Paths treated as missing by getLedgerFile until created (w21/683, w31-routine/092). */
    missingFiles: new Set<string>(),
    /** The sha of the commit the ledger reports for a write (w23-routine/m42). */
    commit: undefined as string | undefined,
    /** Files the ledger included from the entry point for this write. */
    includedFiles: [] as string[],
    /** The accounts the ledger opens, which a budget's must be among. */
    accounts: ["Assets:Cash", "Assets:Old", "Expenses:Food"],
    fiscalYearEnd: { month: 12, day: 31 },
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
    /** While set, a commit waits on it: the first attempt is still writing. */
    hold: null as Promise<void> | null,
    /**
     * The ledger's token refusal (`assertEntryTokens`), which it sends before
     * reading anything, a dry run included (w23-routine/033).
     */
    tokenRefusal: null as string | null,
    /**
     * Pre-existing ledger error count (e.g. unpopped P0021/P0023 push scopes
     * at EOF, w31-routine/570), preserved unchanged across a clean write.
     */
    existingErrors: 0,
    /**
     * Override per-file preview text returned by the ledger service (e.g.
     * pop/entry/push isolation block, w31-routine/570).
     */
    previewOverride: null as { path: string; text: string }[] | null,
  };
  const errorCalls = { count: 0 };
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const write = jest.fn(async (_owner, _name, body) => {
    if (state.tokenRefusal !== null)
      throw new FavaApiError(state.tokenRefusal, 400, {
        error: state.tokenRefusal,
      });
    if (state.hold) await state.hold;
    if (state.failCommit) throw new Error("Fixture commit refused");
    // The ledger refuses an imbalance unless allowInvalid records it; a
    // preview rides allowInvalid and reports the residual instead (w23-routine/219).
    if (state.unbalanced && body.allowInvalid !== true)
      throw new FavaApiError(
        "entry 0: Transaction does not balance: residual 5 USD",
        400,
        {
          error: "entry 0: Transaction does not balance: residual 5 USD",
          code: "UNBALANCED",
          details: { residual: "5 USD", entry: 0 },
        },
      );
    // The ledger service's reported projection (w23-routine/161): the triple rides
    // every write envelope, naming the would-be error when the write adds
    // one — even when allowInvalid suppresses the refusal below.
    const projected =
      state.unbalanced && body.allowInvalid === true
        ? {
            errors_before: 0,
            errors_after: 1,
            new_errors: [
              {
                message: "Transaction does not balance: residual 5 USD",
                source: { filename: "main.bean", lineno: 73 },
                code: "E3001",
              },
            ],
          }
        : state.wouldBreak && body.allowInvalid === true
          ? {
              errors_before: 0,
              errors_after: 1,
              new_errors: [
                {
                  message: state.newError,
                  source: { filename: "main.bean", lineno: 74 },
                },
              ],
            }
          : {
              errors_before: state.existingErrors,
              errors_after: state.existingErrors,
              new_errors: [],
            };
    // The ledger service's pre-commit check (w0/m2): entries that would add
    // bean-check errors are refused unless the caller records them anyway.
    if (state.wouldBreak && body.allowInvalid !== true) {
      const detail = `${state.newError} (main.bean:74)`;
      throw new FavaApiError(
        `adding these entries would introduce 1 new bean-check error: ${detail}`,
        400,
        {
          error: `adding these entries would introduce 1 new bean-check error: ${detail}`,
          code: "NEW_LEDGER_ERRORS",
          details: { count: 1, detail },
        },
      );
    }
    // A dry run runs the same refusals above, then answers a preview and
    // commits nothing (w23-routine/m7/t002). The mock cannot render beancount text —
    // content fidelity is proven at the ledger level — so it previews one
    // marker line per row, which is enough to prove the plumbing end to end.
    if (body.dryRun === true) {
      const rows = (body.entries ?? []) as {
        type?: unknown;
        filename?: unknown;
      }[];
      const byFile = new Map<string, string[]>();
      rows.forEach((row, index) => {
        const file =
          typeof row.filename === "string" ? row.filename : "main.bean";
        const lines = byFile.get(file) ?? [];
        lines.push(`# preview row ${index}: ${String(row.type)}`);
        byFile.set(file, lines);
      });
      return envelope({
        entry_hashes: [],
        // A preview names the include it would add, as a commit does.
        included_files: state.includedFiles,
        preview:
          state.previewOverride ??
          [...byFile].map(([path, lines]) => ({
            path,
            text: lines.join("\n"),
          })),
        ...projected,
      });
    }
    committed.push(...body.entries);
    // The ledger answers each committed entry's hash (w23-routine/060).
    return envelope({
      entry_hashes: body.entries.map(
        (_entry: unknown, index: number) => `hash-${index}`,
      ),
      included_files: state.includedFiles,
      ...(state.commit && { commit: state.commit }),
      ...projected,
    });
  });
  const createFile = jest.fn(async (_owner, _name, body: { path: string }) => {
    state.missingFiles.delete(body.path);
    return envelope({ path: body.path });
  });
  const getBcioOptions = jest.fn(async () =>
    envelope({
      default_file: "main.bean",
      account_file: state.accountFile,
      transaction_file: state.transactionFile,
      note_file: state.noteFile,
    }),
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
      entries: { addBulkEntries: write },
      repo: {
        repoGetAllCommits: async () => ({
          data: { success: true, data: [{ sha: "0".repeat(40) }] },
        }),
      },
      reports: {
        getLedgerBcioOptions: getBcioOptions,
        getLedgerFavaOptions: async () =>
          envelope({ fiscal_year_end: state.fiscalYearEnd }),
        getLedgerOptions: async () =>
          envelope({ name_income: "Income", name_expenses: "Expenses" }),
        getLedgerAccounts: async () =>
          envelope(
            Object.fromEntries(state.accounts.map((account) => [account, {}])),
          ),
      },
      journal: {
        getJournal: async (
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
      },
      ledgers: {
        getLedgerFile: async (
          _owner: string,
          _name: string,
          query?: { path?: string },
        ) =>
          query?.path && state.missingFiles.has(query.path)
            ? { data: { success: false } }
            : envelope({ path: query?.path ?? "main.bean" }),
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
  resolver = new LedgerEntryMutationResolver(service);
  const rest = await startV1TestServer(
    { services: { ledgerEntry: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  const ledgerData = {
    getErrors: jest.fn(async () => {
      const batch =
        errorBatches[Math.min(errorCalls.count, errorBatches.length - 1)] ?? [];
      errorCalls.count += 1;
      return batch;
    }),
  };
  const server = assembleMcpRegistry(
    {
      identity: caller,
      ledgerEntryService: service,
      services: { ledgerData },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "structured-entry-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    committed,
    state,
    write,
    createFile,
    getBcioOptions,
    ledgerData,
    call: async (
      surface: string,
      batch = entries,
      callOpts: {
        allowInvalid?: boolean;
        allow_invalid?: boolean;
        dryRun?: boolean;
        dry_run?: boolean;
        requestId?: string;
        /** How the ledger is spelled on this call (w23-routine/m38); default `alice/main`. */
        ledger?: string;
      } = {},
      // The spelling test sends the other surface's flag untouched.
      raw = false,
    ) => {
      const { ledger: spelling = "alice/main", ...opts } = callOpts;
      if (surface === "rest") {
        const { dry_run: _s1, allow_invalid: _s2, ...restOpts } = opts;
        const sent = raw ? opts : restOpts;
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/${spelling}/entries`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ entries: batch, ...sent }),
          },
        );
        return {
          success: response.status === 200,
          result: await response.json(),
        };
      }
      if (surface === "gql") {
        const input = batch.map((input) => ({
          type: input.type.toUpperCase(),
          [input.type]:
            input.type === "budget"
              ? { ...input.entry, interval: input.entry.interval.toUpperCase() }
              : input.entry,
        }));
        // Preview selections ride a wider mutation so the shared selections
        // every existing test pins stay untouched (w23-routine/m7/t002). The wide
        // mutation declares both flag spellings (w23-routine/m9/t002); a missing
        // variable arrives undefined, which resolves as flag off.
        const previewing = opts.dryRun === true || opts.dry_run === true;
        const response = await graphql({
          schema,
          source: previewing
            ? opts.requestId !== undefined
              ? "mutation($ledgerId:String!,$entries:[AddEntryInput!]!,$allowInvalid:Boolean,$allow_invalid:Boolean,$dryRun:Boolean,$dry_run:Boolean,$requestId:String) { bulkEntries(ledgerId:$ledgerId,entries:$entries,allowInvalid:$allowInvalid,allow_invalid:$allow_invalid,dryRun:$dryRun,dry_run:$dry_run,requestId:$requestId) { success message dryRun entryHashes preview { path text } errorsBefore errorsAfter newErrors { message source code } valid } }"
              : "mutation($ledgerId:String!,$entries:[AddEntryInput!]!,$allowInvalid:Boolean,$allow_invalid:Boolean,$dryRun:Boolean,$dry_run:Boolean) { bulkEntries(ledgerId:$ledgerId,entries:$entries,allowInvalid:$allowInvalid,allow_invalid:$allow_invalid,dryRun:$dryRun,dry_run:$dry_run) { success message dryRun entryHashes preview { path text } errorsBefore errorsAfter newErrors { message source code } valid } }"
            : opts.requestId !== undefined ||
                opts.allowInvalid === true ||
                opts.allow_invalid === true
              ? "mutation($ledgerId:String!,$entries:[AddEntryInput!]!,$allowInvalid:Boolean,$allow_invalid:Boolean,$requestId:String) { bulkEntries(ledgerId:$ledgerId,entries:$entries,allowInvalid:$allowInvalid,allow_invalid:$allow_invalid,requestId:$requestId) { success message entryHashes commit errorsBefore errorsAfter newErrors { message source code } valid } }"
              : "mutation($ledgerId:String!,$entries:[AddEntryInput!]!,$allowInvalid:Boolean,$allow_invalid:Boolean) { bulkEntries(ledgerId:$ledgerId,entries:$entries,allowInvalid:$allowInvalid,allow_invalid:$allow_invalid) { success message entryHashes } }",
          variableValues: { ledgerId: spelling, entries: input, ...opts },
          contextValue: {
            identity: caller,
            getCurrentIdentity: () => caller,
            platform: "web",
          },
        });
        return {
          success: !response.errors,
          result: response.data?.bulkEntries,
          errors: response.errors,
        };
      }
      // MCP spells the preview flag dry_run; the camel twin rides
      // along only when the spelling test sends it raw (w23-routine/m9/t002).
      const { dryRun: _s1, allow_invalid: _s2, ...mcpOpts } = opts;
      const sent = raw ? opts : mcpOpts;
      const response = await client.callTool({
        name: "addLedgerEntries",
        arguments: {
          entries: batch,
          ...sent,
          ...(caller.ledgerScope ? {} : { ledger: spelling }),
        },
      });
      return {
        success: !response.isError,
        result: (response.structuredContent as { result?: unknown })?.result,
        full: response.structuredContent,
        text: (response.content as { type: "text"; text: string }[])[0]?.text,
      };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

it.each([identity, { ...identity, ledgerScope: undefined }])(
  "builds identical directives across surfaces for %j",
  async (caller) => {
    const batches: unknown[][] = [];
    for (const surface of ["rest", "gql", "mcp"]) {
      const f = await fixture(caller);
      try {
        // REST and GraphQL keep the `{success, message}` contract plus the
        // committed entries' hashes (w23-routine/060); REST also echoes the dryRun
        // flag with its preview (w23-routine/m7/t002). MCP carries the write outcome
        // (summary first, then wrote, entryHashes, validation) around the
        // same committed batch.
        const entryHashes = Array.from(
          { length: 10 },
          (_hash, index) => `hash-${index}`,
        );
        const { success, result } = await f.call(surface);
        expect({ success, result }).toEqual({
          success: true,
          result:
            surface === "mcp"
              ? {
                  summary:
                    "Added 10 entries to main.bean. No new bean-check errors.",
                  success: true,
                  message: "Added 10 entries successfully",
                  dry_run: false,
                  files: ["main.bean"],
                  preview: [],
                  wrote: [{ path: "main.bean" }],
                  entryHashes,
                  validation: {
                    errorsBefore: 0,
                    errorsAfter: 0,
                    newErrors: [],
                    valid: true,
                  },
                }
              : surface === "rest"
                ? {
                    success: true,
                    message: "Added 10 entries successfully",
                    dryRun: false,
                    entryHashes,
                    preview: [],
                    errorsBefore: 0,
                    errorsAfter: 0,
                    newErrors: [],
                    valid: true,
                  }
                : {
                    success: true,
                    message: "Added 10 entries successfully",
                    entryHashes,
                  },
        });
        expect(f.write).toHaveBeenCalledTimes(1);
        expect(f.committed).toHaveLength(10);
        expect(f.committed[7]).toMatchObject({
          type: "custom",
          filename: "main.bean",
          item: {
            type: "budget",
            values: [
              { kind: "account", value: "Expenses:Food" },
              { kind: "text", value: "monthly" },
              { kind: "amount", ...amount },
            ],
          },
        });
        expect(f.committed[8]).toMatchObject({
          type: "document",
          filename: "main.bean",
          item: { filename: "receipt.pdf", tags: ["trip"], links: ["receipt"] },
        });
        expect(f.createFile).not.toHaveBeenCalled();
        batches.push(f.committed);
      } finally {
        await f.close();
      }
    }
    expect(batches[1]).toEqual(batches[0]);
    expect(batches[2]).toEqual(batches[0]);
  },
);

it("reports an unbalanced write in the MCP validation envelope", async () => {
  const f = await fixture(identity);
  f.state.unbalanced = true;
  try {
    const { success, result } = await f.call("mcp", [entries[0]!], {
      allowInvalid: true,
    });
    expect({ success, result }).toEqual({
      success: true,
      result: {
        summary:
          "Added 1 entry to main.bean. 1 new bean-check error: Transaction does not balance: residual 5 USD (main.bean:73)",
        success: true,
        message: "Added 1 entry successfully",
        dry_run: false,
        files: ["main.bean"],
        preview: [],
        wrote: [{ path: "main.bean" }],
        entryHashes: ["hash-0"],
        validation: {
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            {
              message: "Transaction does not balance: residual 5 USD",
              source: "main.bean:73",
              code: "E3001",
            },
          ],
          valid: false,
        },
      },
    });
    expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

const unbalancedBatch = [
  {
    type: "transaction",
    entry: {
      date,
      flag: "*",
      postings: [
        { account: "Expenses:Food", units: { number: "10", currency: "USD" } },
        { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
      ],
    },
  },
] as unknown as LedgerEntryInput[];

describe.each(["rest", "gql", "mcp"])(
  "unbalanced entries via %s",
  (surface) => {
    it("refuses the residual with UNBALANCED and writes nothing", async () => {
      const f = await fixture();
      f.state.unbalanced = true;
      try {
        const result = await f.call(surface, unbalancedBatch);
        expect(result.success).toBe(false);
        expect(f.committed).toEqual([]);
        if (surface === "rest") {
          expect(result.result).toMatchObject({
            ok: false,
            error: {
              code: "UNBALANCED",
              message: expect.stringContaining("residual 5 USD"),
            },
          });
        } else if (surface === "gql") {
          // Raw `graphql()` bypasses Apollo's formatError, so no
          // extensions.code here — the message carries the residual, and the
          // UNBALANCED code mapping is proven in format-error.test.ts.
          expect(result.success).toBe(false);
          expect(
            (result.errors ?? []).some((error) =>
              String(error.message).includes("residual 5 USD"),
            ),
          ).toBe(true);
        } else {
          expect(result.full).toMatchObject({
            ok: false,
            error: {
              code: "UNBALANCED",
              message: expect.stringContaining("residual 5 USD"),
              hint: expect.stringContaining("allowInvalid: true"),
            },
          });
        }
      } finally {
        await f.close();
      }
    });

    it("writes the imbalance with allowInvalid and reports it", async () => {
      const f = await fixture(identity);
      f.state.unbalanced = true;
      try {
        const result = await f.call(surface, unbalancedBatch, {
          allowInvalid: true,
        });
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
        expect(f.write).toHaveBeenCalledTimes(1);
        expect(f.write.mock.calls[0]?.[0]).toBe("alice");
        expect(f.write.mock.calls[0]?.[1]).toBe("main");
        expect(f.write.mock.calls[0]?.[2]).toMatchObject({
          allowInvalid: true,
        });
        expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
        if (surface === "mcp") {
          expect(result.result).toMatchObject({
            summary: expect.stringContaining("Added 1 entry to main.bean"),
            validation: {
              errorsBefore: 0,
              errorsAfter: 1,
              newErrors: [
                {
                  message: "Transaction does not balance: residual 5 USD",
                  source: "main.bean:73",
                  code: "E3001",
                },
              ],
              valid: false,
            },
          });
        }
      } finally {
        await f.close();
      }
    });

    // w23-routine/m9/t003: the allow_invalid twin records like allowInvalid.
    it("writes the imbalance with the allow_invalid twin", async () => {
      const f = await fixture(identity);
      f.state.unbalanced = true;
      try {
        const result = await f.call(
          surface,
          unbalancedBatch,
          {
            allow_invalid: true,
          },
          true,
        );
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
        expect(f.write.mock.calls[0]?.[2]).toMatchObject({
          allowInvalid: true,
        });
        expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("refuses one true and one false errors flag", async () => {
      const f = await fixture();
      try {
        const result = await f.call(
          surface,
          unbalancedBatch,
          {
            allowInvalid: false,
            allow_invalid: true,
          },
          true,
        );
        expect(result.success).toBe(false);
        expect(f.committed).toEqual([]);
        expect(f.write).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w23-routine/140: pad's source and posting's total price dual-accept snake_case,
// folded to camelCase by the service — one rule, every surface.
const snakePadBatch = [
  {
    type: "pad",
    entry: {
      date,
      account: "Assets:Cash",
      source_account: "Equity:Opening-Balances",
    },
  },
] as unknown as LedgerEntryInput[];

const snakeTotalBatch = [
  {
    type: "transaction",
    entry: {
      date,
      flag: "*",
      postings: [
        { account: "Assets:Cash", units: amount, total_price: amount },
        {
          account: "Expenses:Food",
          units: { number: "-123.45", currency: "USD" },
        },
      ],
    },
  },
] as unknown as LedgerEntryInput[];

const splitPadBatch = [
  {
    type: "pad",
    entry: {
      date,
      account: "Assets:Cash",
      sourceAccount: "Equity:A",
      source_account: "Equity:B",
    },
  },
] as unknown as LedgerEntryInput[];

describe.each(["rest", "gql", "mcp"])("nested key twins via %s", (surface) => {
  it("commits a snake_case pad as its camel canonical", async () => {
    const f = await fixture();
    try {
      const result = await f.call(surface, snakePadBatch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      expect(f.committed[0]).toMatchObject({
        type: "pad",
        item: { sourceAccount: "Equity:Opening-Balances" },
      });
      expect(
        "source_account" in (f.committed[0] as { item: object }).item,
      ).toBe(false);
    } finally {
      await f.close();
    }
  });

  it("commits a snake_case total price as its camel canonical", async () => {
    const f = await fixture();
    try {
      const result = await f.call(surface, snakeTotalBatch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      const postings = (
        f.committed[0] as { item: { postings: Record<string, unknown>[] } }
      ).item.postings;
      expect(postings[0]).toMatchObject({ totalPrice: amount });
      expect("total_price" in (postings[0] as object)).toBe(false);
    } finally {
      await f.close();
    }
  });

  it("refuses a split pad pair without writing", async () => {
    const f = await fixture();
    try {
      const result = await f.call(surface, splitPadBatch);
      expect(result.success).toBe(false);
      expect(f.committed).toEqual([]);
      expect(f.write).not.toHaveBeenCalled();
      const message =
        "pass one source account, not sourceAccount and source_account with different values.";
      if (surface === "rest") {
        expect(result.result).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(message),
          },
        });
      } else if (surface === "gql") {
        expect(
          (result.errors ?? []).some((error) =>
            String(error.message).includes(message),
          ),
        ).toBe(true);
      } else {
        expect(result.full).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(message),
          },
        });
      }
    } finally {
      await f.close();
    }
  });
});

// A second `open` for an account the ledger already opens: the ledger service
// refuses it before committing, and every surface must say so the same way
// (w0/m2). The refusal's source is the ledger client, so this proves the
// adapters, not the engine's diagnosis (ledger `entries-new-errors.test.ts`).
const duplicateOpenBatch = [
  {
    type: "open",
    entry: { date, account: "Assets:Cash", currencies: ["USD"] },
  },
] as unknown as LedgerEntryInput[];

describe.each(["rest", "gql", "mcp"])(
  "entries that would break the ledger via %s",
  (surface) => {
    it("refuses them with VALIDATION_FAILED and writes nothing", async () => {
      const f = await fixture();
      f.state.wouldBreak = true;
      try {
        const result = await f.call(surface, duplicateOpenBatch);
        expect(result.success).toBe(false);
        expect(f.committed).toEqual([]);
        const named = "Duplicate open directive for Assets:Cash (main.bean:74)";
        if (surface === "rest") {
          // Apps read the named errors from `newLedgerErrors`, not the prose.
          expect(result.result).toMatchObject({
            ok: false,
            error: {
              code: "VALIDATION_FAILED",
              message: expect.stringContaining(named),
              metadata: { field: "entries", newLedgerErrors: named },
            },
          });
        } else if (surface === "gql") {
          // Raw `graphql()` bypasses Apollo's formatError, which merges this
          // metadata into `extensions`; the category mapping is proven by the
          // REST and MCP envelopes above and below.
          const refusal = (result.errors ?? []).find((error) =>
            String(error.message).includes(named),
          );
          expect(
            (refusal?.originalError as { metadata?: unknown } | undefined)
              ?.metadata,
          ).toMatchObject({ field: "entries", newLedgerErrors: named });
        } else {
          // MCP carries the same field (w23-routine/077), past its output schema.
          expect(result.full).toMatchObject({
            ok: false,
            error: {
              code: "VALIDATION_FAILED",
              message: expect.stringContaining(named),
              hint: expect.stringContaining("allowInvalid: true"),
              newLedgerErrors: named,
            },
          });
        }
      } finally {
        await f.close();
      }
    });

    it("records them with allowInvalid and reports the new error", async () => {
      const f = await fixture(identity);
      f.state.wouldBreak = true;
      try {
        const result = await f.call(surface, duplicateOpenBatch, {
          allowInvalid: true,
        });
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
        expect(f.write.mock.calls[0]?.[2]).toMatchObject({
          allowInvalid: true,
        });
        expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
        if (surface === "mcp") {
          expect(result.result).toMatchObject({
            validation: {
              errorsBefore: 0,
              errorsAfter: 1,
              newErrors: [
                {
                  message: "Duplicate open directive for Assets:Cash",
                  source: "main.bean:74",
                },
              ],
              valid: false,
            },
          });
        }
      } finally {
        await f.close();
      }
    });
  },
);

// Stock Beancount refuses an account whose first part after the root starts
// with a caseless or titlecase letter, so the ledger service refuses to open
// one before it reads anything (w31-routine/252). Every surface must refuse it
// the same way, as bad input, on a preview too: not as a preview whose
// validation comes back invalid. The refusal's wording is the ledger's
// (`entry-tokens.test.ts` there pins the rule itself). The engine loads the
// name, so an entry on one that a file opens is written like any other
// (w23-routine/581).
describe.each(["rest", "gql", "mcp"])(
  "an account name stock refuses via %s",
  (surface) => {
    const account = "Expenses:食物";
    const lunch = (name: string): LedgerEntryInput[] => [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "Lunch",
          postings: [
            { account: "Assets:Cash", units: amount },
            { account: name },
          ],
        },
      },
    ];
    const budgetOn = (name: string): LedgerEntryInput => ({
      type: "budget",
      entry: { date, account: name, interval: "monthly", amount },
    });
    const refusal = `entry 0: account ${JSON.stringify(account)} is not a valid account: stock Beancount reports it as an invalid account name, since the part after the root must start with an uppercase letter or a digit 0–9; a later part may also start with a caseless letter, as in Expenses:Food:食物`;

    // Stock loads the last two; no write opens them either (w23-routine/583).
    it.each([account, "Expenses:Food:épicerie", "Assets:Cash:🍕"])(
      "writes a transaction, balance, note and budget on %s where the ledger opens it",
      async (opened) => {
        const f = await fixture();
        f.state.accounts.push(opened);
        try {
          const outcome = await f.call(surface, [
            ...lunch(opened),
            { type: "balance", entry: { date, account: opened, amount } },
            { type: "note", entry: { date, account: opened, content: "x" } },
            budgetOn(opened),
          ]);
          expect(outcome.success).toBe(true);
          expect(f.committed).toMatchObject([
            {
              item: {
                postings: [{ account: "Assets:Cash" }, { account: opened }],
              },
            },
            { type: "balance", item: { account: opened } },
            { type: "note", item: { account: opened } },
            {
              type: "custom",
              item: { values: [{ kind: "account", value: opened }, {}, {}] },
            },
          ]);
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      ["transaction", lunch(account)],
      ["balance", [{ type: "balance", entry: { date, account, amount } }]],
      ["note", [{ type: "note", entry: { date, account, content: "x" } }]],
      ["budget", [budgetOn(account)]],
    ] as [string, LedgerEntryInput[]][])(
      "refuses a %s on one the ledger does not open, as on any other account",
      async (type, batch) => {
        const f = await fixture();
        // The ledger's check sees the first three; the budget is refused here.
        f.state.wouldBreak = true;
        f.state.newError = `Account ${account} was never opened`;
        const named =
          type === "budget"
            ? `budget account ${account} is not opened in this ledger`
            : f.state.newError;
        try {
          const outcome = await f.call(surface, batch);
          expect(outcome.success).toBe(false);
          expect(f.committed).toEqual([]);
          if (surface === "gql") {
            expect(outcome.errors?.[0]?.originalError).toMatchObject({
              category: "VALIDATION_FAILED",
              message: expect.stringContaining(named),
            });
          } else {
            expect(
              surface === "rest" ? outcome.result : outcome.full,
            ).toMatchObject({
              ok: false,
              error: {
                code: "VALIDATION_FAILED",
                message: expect.stringContaining(named),
              },
            });
          }
        } finally {
          await f.close();
        }
      },
    );

    it.each([{}, { dryRun: true, dry_run: true }])(
      "refuses to open it as bad input, writing nothing (%j)",
      async (opts) => {
        const f = await fixture();
        f.state.tokenRefusal = refusal;
        try {
          const outcome = await f.call(
            surface,
            [{ type: "open", entry: { date, account } }],
            opts,
          );
          expect(outcome.success).toBe(false);
          expect(f.committed).toEqual([]);
          if (surface === "gql") {
            expect(outcome.errors?.[0]?.originalError).toMatchObject({
              category: "BAD_USER_INPUT",
              message: refusal,
            });
          } else {
            expect(
              surface === "rest" ? outcome.result : outcome.full,
            ).toMatchObject({
              ok: false,
              error: { code: "BAD_USER_INPUT", message: refusal },
            });
          }
        } finally {
          await f.close();
        }
      },
    );

    it("writes the name one part down", async () => {
      const f = await fixture();
      try {
        const outcome = await f.call(surface, lunch("Expenses:Food:食物"));
        expect(outcome.success).toBe(true);
        expect(f.committed).toMatchObject([
          {
            item: {
              postings: [
                { account: "Assets:Cash" },
                { account: "Expenses:Food:食物" },
              ],
            },
          },
        ]);
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/452: the ledger states the rule a refused tag, link or flag
// breaks after a colon, since no schema carries one (w23-routine/033). Every
// surface relays it with a hint that points at that rule: MCP's fallback sent
// the caller to `tools/list`, whose schema holds none, and REST and GraphQL
// carried no hint at all.
describe.each(["rest", "gql", "mcp"])(
  "a tag the ledger refuses with its rule via %s",
  (surface) => {
    const refusal =
      'entry 0: tags[0] "#trip" is not a valid tag: drop the leading `#`, which the entry writes itself; a tag is one or more of A–Z, a–z, 0–9, `-`, `_`, `/` and `.`';
    const tagged: LedgerEntryInput[] = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "Lunch",
          tags: ["#trip"],
          postings: [
            { account: "Assets:Cash", units: amount },
            { account: "Expenses:Food" },
          ],
        },
      },
    ];

    it.each([{}, { dryRun: true, dry_run: true }])(
      "refuses it as bad input with the rule and a hint to it (%j)",
      async (opts) => {
        const f = await fixture();
        f.state.tokenRefusal = refusal;
        try {
          const outcome = await f.call(surface, tagged, opts);
          expect(outcome.success).toBe(false);
          expect(f.committed).toEqual([]);
          if (surface === "gql") {
            const gqlError = outcome.errors![0];
            expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
              message: refusal,
              extensions: { code: "BAD_USER_INPUT", hint: TOKEN_RULE_HINT },
            });
          } else {
            const { error } = (
              surface === "rest" ? outcome.result : outcome.full
            ) as {
              error: {
                code: string;
                message: string;
                hint?: string;
                metadata?: { hint?: string };
              };
            };
            expect(error).toMatchObject({
              code: "BAD_USER_INPUT",
              message: refusal,
            });
            // REST carries the hint in the error's metadata.
            expect(error.hint ?? error.metadata?.hint).toBe(TOKEN_RULE_HINT);
          }
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/453: a currency and a date refusal stated no rule, and MCP's
// hint sent the caller to `tools/list`, whose schemas hold none. The ledger
// now states the currency rule; the service, which refuses a date before the
// ledger sees one, states the date's form. Each surface relays the rule with
// the hint that points at it. So it does for an account and a metadata key,
// which an agent makes up from a person's words (w31-routine/672).
describe.each(["rest", "gql", "mcp"])(
  "a currency, date, account or metadata key refused with its rule via %s",
  (surface) => {
    const currencyRefusal =
      'entry 0: postings[0].units.currency "usd" is not a valid currency: write it in capitals, "USD"; a currency starts with a capital letter A–Z, ends with a capital letter or a digit 0–9, and holds only those, `\'`, `.`, `_` and `-`, as in USD or BRK.B; a futures contract puts `/` before one, as in /ESZ24';
    const DATE_RULE =
      "a date is YYYY-MM-DD, a calendar day with a four-digit year and a two-digit month and day, as in 2026-02-03";
    const lunch = (entry: {
      date?: string;
      currency?: string;
      costDate?: string;
      account?: string;
      meta?: Record<string, string>;
    }): LedgerEntryInput[] => [
      {
        type: "transaction",
        entry: {
          date: entry.date ?? date,
          flag: "*",
          narration: "Lunch",
          postings: [
            {
              account: "Assets:Cash",
              units: { number: "1", currency: entry.currency ?? "USD" },
              ...(entry.costDate && {
                cost: { number: "1", currency: "USD", date: entry.costDate },
              }),
            },
            { account: entry.account ?? "Expenses:Food" },
          ],
          ...(entry.meta && { meta: entry.meta }),
        },
      },
    ];

    const refusedWith = async (
      batch: LedgerEntryInput[],
      message: string,
      ledgerRefusal: string | null,
    ) => {
      const f = await fixture();
      f.state.tokenRefusal = ledgerRefusal;
      try {
        const outcome = await f.call(surface, batch);
        expect(outcome.success).toBe(false);
        expect(f.committed).toEqual([]);
        // The service refuses a date before the ledger is asked.
        if (ledgerRefusal === null) expect(f.write).not.toHaveBeenCalled();
        if (surface === "gql") {
          const gqlError = outcome.errors![0];
          expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
            message,
            extensions: { code: "BAD_USER_INPUT", hint: TOKEN_RULE_HINT },
          });
          return;
        }
        const { error } = (
          surface === "rest" ? outcome.result : outcome.full
        ) as {
          error: {
            code: string;
            message: string;
            hint?: string;
            metadata?: { hint?: string };
          };
        };
        expect(error).toMatchObject({ code: "BAD_USER_INPUT", message });
        // REST carries the hint in the error's metadata.
        expect(error.hint ?? error.metadata?.hint).toBe(TOKEN_RULE_HINT);
      } finally {
        await f.close();
      }
    };

    it("relays the ledger's currency rule with a hint to it", async () => {
      await refusedWith(
        lunch({ currency: "usd" }),
        currencyRefusal,
        currencyRefusal,
      );
    });

    it("relays the ledger's account and metadata key rules with a hint to them", async () => {
      const KEY_RULE =
        "a metadata key starts with a lowercase letter a–z, then holds one or more of A–Z, a–z, 0–9, `-` and `_`, as in receipt-id";
      const cases: [LedgerEntryInput[], string][] = [
        [
          lunch({ account: "Expenses:Food:Coffee Shop" }),
          'entry 0: postings[1].account "Expenses:Food:Coffee Shop" is not a valid account: write it as "Expenses:Food:Coffee-Shop"; an account is a root and at least one more part, joined by colons, as in Expenses:Food:Coffee-Shop; it holds no space or control character, and of ASCII only letters, digits and `-`, so no `_`, `&`, `.`, `/`, apostrophe or parenthesis; the root is a capital letter followed by letters, digits or `-`; the part after the root starts with a capital letter, a letter without case or a digit, and a later part with a capital letter A–Z, a digit 0–9 or any non-ASCII character',
        ],
        [
          lunch({ meta: { Receipt: "x" } }),
          `entry 0: meta.Receipt "Receipt" is not a valid metadata key: write it as "receipt"; ${KEY_RULE}`,
        ],
        [
          lunch({ meta: { "receipt id": "x" } }),
          `entry 0: meta.receipt id "receipt id" is not a valid metadata key: write it as "receipt-id"; ${KEY_RULE}`,
        ],
      ];
      for (const [batch, refusal] of cases)
        await refusedWith(batch, refusal, refusal);
    });

    it.each([
      ["2026/02/03", "write it as 2026-02-03; "],
      ["2026-2-30", ""],
    ])("states the form a date %j breaks, with that hint", async (bad, fix) => {
      await refusedWith(
        lunch({ date: bad }),
        `entry 0: date "${bad}" is not a calendar date: ${fix}${DATE_RULE}`,
        null,
      );
      await refusedWith(
        lunch({ costDate: bad }),
        `entry 0: postings[0].cost.date "${bad}" is not a calendar date: ${fix}${DATE_RULE}`,
        null,
      );
    });
  },
);

// w31-routine/457: an amount refusal stated no rule either, and MCP's hint sent
// the caller to `tools/list`, whose schemas give a number only a string type.
// The service, which refuses an amount before the ledger sees it, now states
// the rule, with the rewrite first for a bank spelling, and each surface
// relays it with the hint that points at it.
describe.each(["rest", "gql", "mcp"])(
  "an amount refused with its rule via %s",
  (surface) => {
    const RULE =
      "a number in a structured entry is digits with an optional leading `-` or `+` and an optional `.` fraction, as in 1234.56 or -12.50, with no currency, space or `_`; unlike a Beancount file, it takes no thousands separator, parentheses or arithmetic";
    const posting = (number: string): LedgerEntryInput => ({
      type: "transaction",
      entry: {
        date,
        flag: "*",
        payee: "qa",
        narration: "x",
        postings: [
          { account: "Expenses:Food", units: { number, currency: "USD" } },
          { account: "Assets:Cash" },
        ],
      },
    });
    const cases: Array<[string, LedgerEntryInput, string]> = [
      [
        "1,000.00",
        posting("1,000.00"),
        `entry 0: postings[0].units.number "1,000.00" is not a decimal number: write it as 1000.00; ${RULE}`,
      ],
      [
        "(12.50)",
        posting("(12.50)"),
        `entry 0: postings[0].units.number "(12.50)" is not a decimal number: write it as -12.50 if the parentheses mark a negative amount, as on a bank statement, or as 12.50 if they only group it, as Beancount's syntax reads them; ${RULE}`,
      ],
      [
        "\u22125.00",
        posting("\u22125.00"),
        `entry 0: postings[0].units.number "\u22125.00" is not a decimal number: write it as -5.00; ${RULE}`,
      ],
      [
        "(1+2)*3",
        posting("(1+2)*3"),
        `entry 0: postings[0].units.number "(1+2)*3" is not a decimal number: ${RULE}`,
      ],
      [
        "a price's $4.50",
        {
          type: "price",
          entry: {
            date,
            currency: "XYZ",
            amount: { number: "$4.50", currency: "USD" },
          },
        },
        `entry 0: amount.number "$4.50" is not a decimal number: write it as 4.50; ${RULE}`,
      ],
      [
        "a balance tolerance 0,01",
        {
          type: "balance",
          entry: {
            date,
            account: "Assets:Cash",
            amount: { number: "100", currency: "USD" },
            tolerance: "0,01",
          },
        },
        `entry 0: tolerance "0,01" is not a decimal number: ${RULE}`,
      ],
      [
        "a budget's 1.000,00",
        {
          type: "budget",
          entry: {
            date,
            account: "Expenses:Food",
            interval: "monthly",
            amount: { number: "1.000,00", currency: "EUR" },
          },
        } as unknown as LedgerEntryInput,
        `entry 0: amount.number "1.000,00" is not a decimal number: ${RULE}`,
      ],
    ];

    it.each(cases)(
      "states the rule %s breaks, with the hint to it",
      async (_name, entry, message) => {
        const f = await fixture();
        try {
          const outcome = await f.call(surface, [entry], {
            dryRun: true,
            dry_run: true,
          });
          expect(outcome.success).toBe(false);
          expect(f.write).not.toHaveBeenCalled();
          expect(f.committed).toEqual([]);
          if (surface === "gql") {
            const gqlError = outcome.errors![0];
            expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
              message,
              extensions: { code: "BAD_USER_INPUT", hint: TOKEN_RULE_HINT },
            });
            return;
          }
          const { error } = (
            surface === "rest" ? outcome.result : outcome.full
          ) as {
            error: {
              code: string;
              message: string;
              hint?: string;
              metadata?: { hint?: string };
            };
          };
          expect(error).toMatchObject({ code: "BAD_USER_INPUT", message });
          // REST carries the hint in the error's metadata.
          expect(error.hint ?? error.metadata?.hint).toBe(TOKEN_RULE_HINT);
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w23-routine/071: a budget for an account the ledger lacks was added with "no new
// bean-check errors" and never applied.
describe.each(["rest", "gql", "mcp"])(
  "a budget's account via %s",
  (surface) => {
    const budget = (account: string): LedgerEntryInput => ({
      type: "budget",
      entry: { date, account, interval: "monthly", amount },
    });
    it("refuses one the ledger does not open, naming it", async () => {
      const f = await fixture();
      try {
        const outcome = await f.call(surface, [budget("Expenses:NopeQa")]);
        expect(outcome.success).toBe(false);
        const refusal = {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(
            "budget account Expenses:NopeQa is not opened in this ledger, nor is any account under it; nearest: Expenses:Food",
          ),
        };
        if (surface === "rest")
          expect(outcome.result).toMatchObject({ error: refusal });
        if (surface === "mcp")
          expect(outcome.full).toMatchObject({ error: refusal });
        if (surface === "gql") {
          expect(outcome.errors?.[0].originalError).toMatchObject({
            category: "VALIDATION_FAILED",
            message: refusal.message,
          });
        }
        expect(f.write).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
    // A whole root is no account token, so it is sent as text (w23-routine/535).
    it.each([
      ["Expenses:Food", "account"],
      ["Expenses", "text"],
    ])("accepts %s, sent as %s", async (account, kind) => {
      const f = await fixture();
      try {
        expect((await f.call(surface, [budget(account)])).success).toBe(true);
        expect(f.write).toHaveBeenCalledTimes(1);
        expect(f.write.mock.calls[0][2].entries[0].item.values[0]).toEqual({
          kind,
          value: account,
        });
      } finally {
        await f.close();
      }
    });
    it.each([
      ["commit", false],
      ["preview", true],
    ])(
      "reports an unopened budget as valid: false with allowInvalid on %s (w31-routine/587)",
      async (_mode, dryRun) => {
        const f = await fixture();
        const dryOpts = dryRun
          ? surface === "mcp"
            ? { dry_run: true }
            : { dryRun: true }
          : {};
        try {
          const outcome = await f.call(surface, [budget("Expenses:NopeQa")], {
            allowInvalid: true,
            ...dryOpts,
          });
          expect(outcome.success).toBe(true);
          expect(f.committed).toHaveLength(dryRun ? 0 : 1);
          const body = outcome.result as Record<string, unknown>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(
                  "entry 0: budget account Expenses:NopeQa is not opened in this ledger, nor is any account under it; nearest: Expenses:Food",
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
      "keeps a valid budget valid: true with allowInvalid (dryRun: %s)",
      async (dryRun) => {
        const f = await fixture();
        const dryOpts = dryRun
          ? surface === "mcp"
            ? { dry_run: true }
            : { dryRun: true }
          : {};
        try {
          const outcome = await f.call(surface, [budget("Expenses:Food")], {
            allowInvalid: true,
            ...dryOpts,
          });
          expect(outcome.success).toBe(true);
          const body = outcome.result as Record<string, unknown>;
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
  },
);

type Fixture = Awaited<ReturnType<typeof fixture>>;

describe.each(["rest", "gql", "mcp"])(
  "fiscal budget writes via %s",
  (surface) => {
    const budget = (interval: string): LedgerEntryInput => ({
      type: "budget",
      entry: { date, account: "Expenses:Food", interval, amount },
    });

    it("commits both fiscal cadences on a ledger that supports them", async () => {
      const f = await fixture();
      try {
        f.state.fiscalYearEnd = { month: 6, day: 30 };
        const result = await f.call(surface, [
          budget("fiscal_year"),
          budget("fiscal_quarter"),
        ]);
        expect(result.success).toBe(true);
        expect(f.committed).toMatchObject(
          ["fiscal_year", "fiscal_quarter"].map((value) => ({
            type: "custom",
            item: {
              type: "budget",
              values: [
                { kind: "account", value: "Expenses:Food" },
                { kind: "text", value },
                { kind: "amount", ...amount },
              ],
            },
          })),
        );
      } finally {
        await f.close();
      }
    });

    it.each([
      ["fiscal_year", 12, 31],
      ["fiscal_quarter", 12, 31],
      ["fiscal_quarter", 4, 5],
    ])(
      "refuses %s with fiscal year end %i-%i before writing any entry",
      async (interval, month, day) => {
        const f = await fixture();
        try {
          f.state.fiscalYearEnd = { month, day };
          const result = await f.call(surface, [
            budget("monthly"),
            budget(interval),
          ]);
          expect(result.success).toBe(false);
          const refusal = {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("fiscal-year-end"),
          };
          if (surface === "rest")
            expect(result.result).toMatchObject({ error: refusal });
          if (surface === "mcp")
            expect(result.full).toMatchObject({ error: refusal });
          if (surface === "gql") {
            expect(result.errors?.[0].originalError).toMatchObject({
              category: refusal.code,
              message: refusal.message,
            });
          }
          expect(f.write).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w1/444: `bea add custom` refuses a budget in a currency its account's open
// forbids (w1/443); the hosted writes refuse it the same way, on every surface.
describe.each(["rest", "gql", "mcp"])(
  "a budget's currency via %s",
  (surface) => {
    const budget = (account: string, currency: string): LedgerEntryInput => ({
      type: "budget",
      entry: {
        date,
        account,
        interval: "monthly",
        amount: { number: "300.00", currency },
      },
    });
    const CURRENCY_HINT =
      "Budget in USD, or widen that open; or pass `allowInvalid: true` to record the budget anyway.";
    const USD_FOOD =
      "Expenses:Food is opened at main.bean:3 for USD only, so a USDD budget on Expenses:Food would match no spending: budget reports never convert currencies.";
    const refusalOf = (outcome: Awaited<ReturnType<Fixture["call"]>>) =>
      surface === "rest"
        ? (outcome.result as { error: unknown }).error
        : surface === "mcp"
          ? (outcome.full as { error: unknown }).error
          : outcome.errors?.[0].originalError;
    it("refuses one no open under its account allows, naming the open and its currencies", async () => {
      const f = await fixture();
      f.state.openCurrencies = { "Expenses:Food": ["USD"] };
      try {
        const outcome = await f.call(surface, [
          budget("Expenses:Food", "USDD"),
        ]);
        expect(outcome.success).toBe(false);
        expect(refusalOf(outcome)).toMatchObject({
          [surface === "gql" ? "category" : "code"]: "VALIDATION_FAILED",
          message: expect.stringContaining(`entry 0: ${USD_FOOD}`),
          // REST and GraphQL carry the hint in the error's metadata.
          ...(surface === "mcp"
            ? { hint: CURRENCY_HINT }
            : { metadata: expect.objectContaining({ hint: CURRENCY_HINT }) }),
        });
        expect(f.write).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
    it("previews it as invalid, naming it among the new errors", async () => {
      const f = await fixture();
      f.state.openCurrencies = { "Expenses:Food": ["USD"] };
      try {
        const outcome = await f.call(
          surface,
          [budget("Expenses:Food", "USDD")],
          surface === "mcp" ? { dry_run: true } : { dryRun: true },
        );
        expect(outcome.success).toBe(true);
        const validation =
          surface === "mcp"
            ? (outcome.result as { validation: unknown }).validation
            : outcome.result;
        expect(validation).toMatchObject({
          valid: false,
          newErrors: [
            { message: expect.stringContaining(`entry 0: ${USD_FOOD}`) },
          ],
        });
        expect(f.committed).toHaveLength(0);
      } finally {
        await f.close();
      }
    });
    it.each([
      ["the open's own currency", "Expenses:Food", "USD", {}],
      [
        "a currency an opened child allows",
        "Expenses",
        "EUR",
        { "Expenses:Food": ["USD"], "Expenses:Food:Abroad": ["EUR"] },
      ],
      ["any currency on an open that names none", "Expenses:Food", "GBP", {}],
    ])("accepts %s", async (_case, account, currency, extra) => {
      const f = await fixture();
      f.state.accounts = [...f.state.accounts, "Expenses:Food:Abroad"];
      f.state.openCurrencies = {
        ...(currency === "GBP" ? {} : { "Expenses:Food": ["USD"] }),
        ...extra,
      };
      try {
        const outcome = await f.call(surface, [budget(account, currency)]);
        expect(outcome.success).toBe(true);
        expect(f.committed).toHaveLength(1);
      } finally {
        await f.close();
      }
    });
    it("accepts a currency an open in the same call allows", async () => {
      const f = await fixture();
      f.state.openCurrencies = { "Expenses:Food": ["USD"] };
      try {
        const outcome = await f.call(surface, [
          {
            type: "open",
            entry: {
              date,
              account: "Expenses:Food:Abroad",
              currencies: ["EUR"],
            },
          },
          budget("Expenses:Food", "EUR"),
        ]);
        expect(outcome.success).toBe(true);
        expect(f.committed).toHaveLength(2);
      } finally {
        await f.close();
      }
    });
    it.each([
      ["commit", false],
      ["preview", true],
    ])(
      "reports currency mismatch as valid: false with allowInvalid on %s (w31-routine/587)",
      async (_mode, dryRun) => {
        const f = await fixture();
        f.state.openCurrencies = { "Expenses:Food": ["USD"] };
        const dryOpts = dryRun
          ? surface === "mcp"
            ? { dry_run: true }
            : { dryRun: true }
          : {};
        try {
          const outcome = await f.call(
            surface,
            [budget("Expenses:Food", "USDD")],
            { allowInvalid: true, ...dryOpts },
          );
          expect(outcome.success).toBe(true);
          expect(f.committed).toHaveLength(dryRun ? 0 : 1);
          const body = outcome.result as Record<string, unknown>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              { message: expect.stringContaining(`entry 0: ${USD_FOOD}`) },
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

// w1/468: `bea add custom` refuses a budget dated on or after the close of its
// account and of every account under it (w1/467): Beancount refuses every
// posting after a close, so it read 0 actual forever. The hosted writes refuse
// it the same way, on every surface.
describe.each(["rest", "gql", "mcp"])(
  "a budget on an account closed by its date via %s",
  (surface) => {
    const budget = (account: string, day: string): LedgerEntryInput => ({
      type: "budget",
      entry: { date: day, account, interval: "monthly", amount },
    });
    const CLOSED = (day: string) =>
      `budget account Expenses:Food is closed on 2026-03-31 at main.bean:9, on or before the budget's date ${day}, so a budget report would match no spending to it: Beancount refuses every posting to a closed account.`;
    const HINT = (day: string) =>
      `Budget an account still open on ${day} (nearest open: Expenses:Home), or open a new one first; or pass \`allowInvalid: true\` to record the budget anyway.`;
    const closedFood = async () => {
      const f = await fixture();
      f.state.accounts = [...f.state.accounts, "Expenses:Home"];
      f.state.closes = [
        { account: "Expenses:Food", date: "2026-03-31", lineno: 9 },
      ];
      return f;
    };
    const refusalOf = (outcome: Awaited<ReturnType<Fixture["call"]>>) =>
      surface === "rest"
        ? (outcome.result as { error: unknown }).error
        : surface === "mcp"
          ? (outcome.full as { error: unknown }).error
          : outcome.errors?.[0].originalError;
    const validationOf = (outcome: Awaited<ReturnType<Fixture["call"]>>) =>
      surface === "mcp"
        ? (outcome.result as { validation: unknown }).validation
        : outcome.result;

    it.each(["2026-04-01", "2026-03-31"])(
      "refuses one dated %s, naming the close, where it is, and the accounts still open",
      async (day) => {
        const f = await closedFood();
        try {
          const outcome = await f.call(surface, [budget("Expenses:Food", day)]);
          expect(outcome.success).toBe(false);
          expect(refusalOf(outcome)).toMatchObject({
            [surface === "gql" ? "category" : "code"]: "VALIDATION_FAILED",
            message: expect.stringContaining(`entry 0: ${CLOSED(day)}`),
            // REST and GraphQL carry the hint in the error's metadata.
            ...(surface === "mcp"
              ? { hint: HINT(day) }
              : { metadata: expect.objectContaining({ hint: HINT(day) }) }),
          });
          expect(f.write).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("previews it as invalid, naming it among the new errors", async () => {
      const f = await closedFood();
      try {
        const outcome = await f.call(
          surface,
          [budget("Expenses:Food", "2026-04-01")],
          surface === "mcp" ? { dry_run: true } : { dryRun: true },
        );
        expect(outcome.success).toBe(true);
        expect(validationOf(outcome)).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(
                `entry 0: ${CLOSED("2026-04-01")}`,
              ),
            },
          ],
        });
        expect(f.committed).toHaveLength(0);
      } finally {
        await f.close();
      }
    });

    it.each([
      ["one dated before the close", "Expenses:Food", "2026-03-30"],
      [
        "a parent with an account under it still open",
        "Expenses",
        "2026-04-01",
      ],
    ])("accepts %s", async (_case, account, day) => {
      const f = await closedFood();
      try {
        const outcome = await f.call(surface, [budget(account, day)]);
        expect(outcome.success).toBe(true);
        expect(f.committed).toHaveLength(1);
      } finally {
        await f.close();
      }
    });

    it("refuses one whose account the same call closes", async () => {
      const f = await fixture();
      try {
        const outcome = await f.call(surface, [
          {
            type: "close",
            entry: { date: "2026-03-31", account: "Expenses:Food" },
          },
          budget("Expenses:Food", "2026-04-01"),
        ]);
        expect(outcome.success).toBe(false);
        expect(refusalOf(outcome)).toMatchObject({
          message: expect.stringContaining(
            "entry 1: budget account Expenses:Food is closed on 2026-03-31 at entry 0 of this call, on or before the budget's date 2026-04-01",
          ),
        });
        expect(f.write).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it.each([
      ["commit", false],
      ["preview", true],
    ])(
      "reports a closed-account budget as valid: false with allowInvalid on %s (w31-routine/587)",
      async (_mode, dryRun) => {
        const f = await closedFood();
        const dryOpts = dryRun
          ? surface === "mcp"
            ? { dry_run: true }
            : { dryRun: true }
          : {};
        try {
          const outcome = await f.call(
            surface,
            [budget("Expenses:Food", "2026-04-01")],
            { allowInvalid: true, ...dryOpts },
          );
          expect(outcome.success).toBe(true);
          expect(f.committed).toHaveLength(dryRun ? 0 : 1);
          const body = outcome.result as Record<string, unknown>;
          expect(validationOf(outcome)).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(
                  `entry 0: ${CLOSED("2026-04-01")}`,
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
  },
);

describe.each(["rest", "gql", "mcp"])("elided postings via %s", (surface) => {
  const elidedBatch = [
    {
      type: "transaction",
      entry: {
        date,
        flag: "*",
        narration: "Food",
        postings: [
          {
            account: "Expenses:Food",
            units: { number: "10.00", currency: "USD" },
          },
          { account: "Assets:Cash" },
        ],
      },
    },
  ] as unknown as LedgerEntryInput[];

  it("accepts one elided posting and writes it elided", async () => {
    const f = await fixture();
    try {
      const result = await f.call(surface, elidedBatch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      const committed = f.committed[0] as {
        item: { postings: Record<string, unknown>[] };
      };
      expect(committed.item.postings[0]).toMatchObject({
        account: "Expenses:Food",
      });
      expect(committed.item.postings[1]).not.toHaveProperty("units");
    } finally {
      await f.close();
    }
  });

  it("refuses two elided postings before committing", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [{ account: "Expenses:Food" }, { account: "Assets:Cash" }],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
      expect(f.committed).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it("refuses a price without units before committing (w23-routine/079)", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "px",
          postings: [
            {
              account: "Assets:Cash",
              price: { number: "1", currency: "USD" },
            },
            {
              account: "Equity:Initial",
              units: { number: "-10", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
      expect(f.committed).toEqual([]);
      const text = JSON.stringify("errors" in result ? result.errors : result);
      expect(text).toContain("entry 0: postings[0].price needs units");
      expect(text).toContain("can't carry a price");
    } finally {
      await f.close();
    }
  });

  // w23-routine/m6/t002: the note's repro — a dateless cost commits, with no date
  // defaulted onto the wire (a defaulted date would change booking meaning).
  it("writes a posting with a dateless cost", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "lot",
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "10", currency: "HOOLI" },
              cost: { number: "100", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1000", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      const committed = f.committed[0] as {
        item: { postings: Record<string, unknown>[] };
      };
      expect(committed.item.postings[0]).toMatchObject({
        cost: { number: "100", currency: "USD" },
      });
      expect(committed.item.postings[0]?.cost).not.toHaveProperty("date");
    } finally {
      await f.close();
    }
  });

  it("writes a cost with date and label", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "lot",
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "10", currency: "HOOLI" },
              cost: {
                number: "100",
                currency: "USD",
                date: "2024-01-15",
                label: "lot-a",
              },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1000", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      const committed = f.committed[0] as {
        item: { postings: Record<string, unknown>[] };
      };
      expect(committed.item.postings[0]).toMatchObject({
        cost: {
          number: "100",
          currency: "USD",
          date: "2024-01-15",
          label: "lot-a",
        },
      });
    } finally {
      await f.close();
    }
  });

  it("refuses a cost without units before committing", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "lot",
          postings: [
            {
              account: "Assets:Broker",
              cost: { number: "100", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1000", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
      expect(f.committed).toEqual([]);
      const text = JSON.stringify("errors" in result ? result.errors : result);
      expect(text).toContain("entry 0: postings[0].cost needs units");
      expect(text).toContain("can't carry a cost");
    } finally {
      await f.close();
    }
  });
});

describe.each(["rest", "gql", "mcp"])("posting meta via %s", (surface) => {
  // w23-routine/m6/t003: posting metadata commits on the wire row. Tags and
  // links committed here too until w23-routine/171 proved the render
  // stock-invalid — now they refuse before committing (next tests).
  it("writes a posting with meta", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "annotated",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "10", currency: "USD" },
              meta: { receipt: "r-1" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-10", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      const committed = f.committed[0] as {
        item: { postings: Record<string, unknown>[] };
      };
      expect(committed.item.postings[0]).toMatchObject({
        meta: { receipt: "r-1" },
      });
      expect(committed.item.postings[0]?.tags).toBeUndefined();
      expect(committed.item.postings[0]?.links).toBeUndefined();
    } finally {
      await f.close();
    }
  });

  it.each([
    ["tags", { tags: ["receipt"] }, "no tag slot"],
    ["links", { links: ["order-1"] }, "no link slot"],
  ])("refuses posting %s before committing", async (_name, extra, slot) => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "tagged",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "10", currency: "USD" },
              ...extra,
            },
            {
              account: "Assets:Cash",
              units: { number: "-10", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
      expect(f.committed).toEqual([]);
      const text = JSON.stringify("errors" in result ? result.errors : result);
      expect(text).toContain("postings[0]");
      expect(text).toContain("refused");
      expect(text).toContain(slot as string);
    } finally {
      await f.close();
    }
  });

  // w1/220: GraphQL's JSON object took any value; `7` rendered as
  // `qn: undefined undefined`, and `true` committed typed metadata.
  it.each([
    ["a number", 7],
    ["an object", { a: 1 }],
    ["an array", [1, 2]],
    ["a boolean", true],
    ["null", null],
    ["an amount", { number: "5", currency: "USD" }],
  ])("refuses %s as a posting meta value", async (_kind, value) => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "typed",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "10", currency: "USD" },
              meta: { qn: value },
            },
            {
              account: "Assets:Cash",
              units: { number: "-10", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      for (const opts of [{}, { dryRun: true, dry_run: true }]) {
        const result = await f.call(surface, batch, opts);
        expect(result.success).toBe(false);
        const text = JSON.stringify(
          "errors" in result ? result.errors : result,
        );
        expect(text).toContain("qn");
      }
      expect(f.write).not.toHaveBeenCalled();
      expect(f.committed).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it("leaves plain postings without meta, tags, or links keys", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "plain",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "10", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-10", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      const committed = f.committed[0] as {
        item: { postings: Record<string, unknown>[] };
      };
      expect(committed.item.postings[0]?.tags).toBeUndefined();
      expect(committed.item.postings[0]?.links).toBeUndefined();
      expect(committed.item.postings[0]?.meta).toBeUndefined();
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/m43: every typed directive carries its own metadata. The wire row the
 * ledger service receives holds `meta` on each type, and a value that is not a
 * string is refused before anything is written, as it is on a posting.
 */
const DIRECTIVES: [string, Record<string, unknown>][] = [
  ["open", { account: "Assets:Cash" }],
  ["close", { account: "Assets:Old" }],
  ["commodity", { currency: "AAPL" }],
  ["price", { currency: "AAPL", amount: { number: "190.5", currency: "USD" } }],
  [
    "balance",
    { account: "Assets:Cash", amount: { number: "10", currency: "USD" } },
  ],
  ["note", { account: "Assets:Cash", content: "hello" }],
  ["event", { type: "location", description: "Paris" }],
  ["document", { account: "Assets:Cash", filename: "docs/receipt.pdf" }],
  ["pad", { account: "Assets:Cash", sourceAccount: "Equity:Opening-Balances" }],
];

describe.each(["rest", "gql", "mcp"])("directive meta via %s", (surface) => {
  it.each(DIRECTIVES)("writes a %s directive with meta", async (type, body) => {
    const batch = [
      {
        type,
        entry: { date, ...body, meta: { source: "bank", ref: "00123" } },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch);
      expect(result.success).toBe(true);
      expect(f.committed).toHaveLength(1);
      expect(f.committed[0]).toMatchObject({
        type,
        item: { meta: { source: "bank", ref: "00123" } },
      });
    } finally {
      await f.close();
    }
  });

  it.each(DIRECTIVES)(
    "leaves a %s directive without a meta key when none is sent",
    async (type, body) => {
      const batch = [
        { type, entry: { date, ...body } },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        expect((await f.call(surface, batch)).success).toBe(true);
        expect(
          (f.committed[0] as { item: Record<string, unknown> }).item.meta,
        ).toBeUndefined();
      } finally {
        await f.close();
      }
    },
  );

  it.each(DIRECTIVES)(
    "refuses a non-string meta value on a %s directive, writing nothing",
    async (type, body) => {
      const batch = [
        { type, entry: { date, ...body, meta: { qn: 7 } } },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        for (const opts of [{}, { dryRun: true, dry_run: true }]) {
          const result = await f.call(surface, batch, opts);
          expect(result.success).toBe(false);
          expect(
            JSON.stringify("errors" in result ? result.errors : result),
          ).toContain("qn");
        }
        expect(f.write).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);
      } finally {
        await f.close();
      }
    },
  );
});

describe.each(["rest", "gql", "mcp"])(
  "booking and tolerance via %s",
  (surface) => {
    // w23-routine/m6/t009: booking commits on the open wire row.
    it("writes an open with a booking method", async () => {
      const batch = [
        {
          type: "open",
          entry: {
            date,
            account: "Assets:Broker",
            currencies: ["HOOLI"],
            booking: "FIFO",
          },
        },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        const result = await f.call(surface, batch);
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
        expect(f.committed[0]).toMatchObject({
          item: { booking: "FIFO" },
        });
      } finally {
        await f.close();
      }
    });

    // w23-routine/m6/t009: tolerance commits on the balance wire row.
    it("writes a balance with a tolerance", async () => {
      const batch = [
        {
          type: "balance",
          entry: {
            date,
            account: "Assets:Cash",
            amount: { number: "100", currency: "USD" },
            tolerance: "0.01",
          },
        },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        const result = await f.call(surface, batch);
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
        expect(f.committed[0]).toMatchObject({
          item: { tolerance: "0.01" },
        });
      } finally {
        await f.close();
      }
    });

    // w31-routine/146: every method beancount books with is accepted, not only the
    // four the first enum listed; a preview reaches the ledger, which renders
    // and checks the quoted method, and the commit carries it.
    it.each(["HIFO", "STRICT_WITH_SIZE"])(
      "previews and writes an open booked %s",
      async (booking) => {
        const batch = [
          {
            type: "open",
            entry: {
              date,
              account: "Assets:Broker",
              currencies: ["VTI"],
              booking,
            },
          },
        ] as unknown as LedgerEntryInput[];
        const f = await fixture();
        try {
          const preview = await f.call(
            surface,
            batch,
            surface === "mcp" ? { dry_run: true } : { dryRun: true },
          );
          expect(preview.success).toBe(true);
          expect(f.committed).toEqual([]);
          expect(f.write.mock.calls[0]?.[2]).toMatchObject({
            dryRun: true,
            entries: [{ type: "open", item: { booking } }],
          });
          const body = preview.result as Record<string, any>;
          expect(surface === "mcp" ? body.validation : body).toMatchObject({
            valid: true,
          });
          const result = await f.call(surface, batch);
          expect(result.success).toBe(true);
          expect(f.committed).toHaveLength(1);
          expect(f.committed[0]).toMatchObject({ item: { booking } });
        } finally {
          await f.close();
        }
      },
    );

    // w23-routine/m6/t009, w31-routine/146: the booking enum refuses any other method on every
    // surface, AVERAGE included (stock cannot reduce a position booked that
    // way), and the refusal names the six it takes.
    it.each(["AVERAGE", "BOGUS"])(
      "refuses booking %s before committing",
      async (booking) => {
        const batch = [
          {
            type: "open",
            entry: {
              date,
              account: "Assets:Broker",
              currencies: ["HOOLI"],
              booking,
            },
          },
        ] as unknown as LedgerEntryInput[];
        const f = await fixture();
        try {
          const result = await f.call(surface, batch);
          expect(result.success).toBe(false);
          expect(f.write).not.toHaveBeenCalled();
          expect(f.committed).toEqual([]);
          const accepted = [
            "STRICT",
            "STRICT_WITH_SIZE",
            "NONE",
            "FIFO",
            "LIFO",
            "HIFO",
          ];
          if (surface === "gql") {
            // GraphQL names the six through its enum, which a client reads
            // by introspection; Apollo marks a variable it cannot coerce
            // BAD_USER_INPUT, which raw `graphql()` leaves out.
            expect(String(result.errors?.[0]?.message)).toContain(
              `invalid value "${booking}" at "entries[0].open.booking"; Value "${booking}" does not exist in "BookingMethod" enum`,
            );
            const enumType = schema.getType("BookingMethod");
            expect(
              enumType && "getValues" in enumType
                ? enumType.getValues().map(({ value }) => value)
                : [],
            ).toEqual(accepted);
            return;
          }
          const refusal = (
            surface === "rest" ? result.result : result.full
          ) as {
            error: { code: string; message: string };
          };
          expect(refusal.error.code).toBe(
            surface === "rest" ? "VALIDATION_FAILED" : "BAD_USER_INPUT",
          );
          expect(refusal.error.message).toContain("entries.0.entry.booking");
          for (const method of accepted)
            expect(refusal.error.message).toContain(`"${method}"`);
        } finally {
          await f.close();
        }
      },
    );
  },
);

describe.each(["rest", "gql", "mcp"])(
  "total price and pad via %s",
  (surface) => {
    // w23-routine/m6/t010: a total price commits on the posting wire row.
    it("writes a posting with a total price", async () => {
      const batch = [
        {
          type: "transaction",
          entry: {
            date,
            flag: "*",
            narration: "buy",
            postings: [
              {
                account: "Assets:Broker",
                units: { number: "10", currency: "HOOLI" },
                totalPrice: { number: "1000", currency: "USD" },
              },
              {
                account: "Assets:Cash",
                units: { number: "-1000", currency: "USD" },
              },
            ],
          },
        },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        const result = await f.call(surface, batch);
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
        const committed = f.committed[0] as {
          item: { postings: Record<string, unknown>[] };
        };
        expect(committed.item.postings[0]).toMatchObject({
          totalPrice: { number: "1000", currency: "USD" },
        });
      } finally {
        await f.close();
      }
    });

    // w23-routine/m6/t010: pad commits as its own wire row.
    it("writes a pad entry", async () => {
      const batch = [
        {
          type: "pad",
          entry: {
            date,
            account: "Assets:Cash",
            sourceAccount: "Equity:Opening-Balances",
          },
        },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        const result = await f.call(surface, batch);
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
        expect(f.committed[0]).toMatchObject({
          type: "pad",
          item: {
            account: "Assets:Cash",
            sourceAccount: "Equity:Opening-Balances",
          },
        });
      } finally {
        await f.close();
      }
    });

    // w23-routine/m6/t010: price and totalPrice exclude each other on every surface.
    it("refuses a posting with both price and total price", async () => {
      const batch = [
        {
          type: "transaction",
          entry: {
            date,
            flag: "*",
            narration: "buy",
            postings: [
              {
                account: "Assets:Broker",
                units: { number: "10", currency: "HOOLI" },
                price: { number: "100", currency: "USD" },
                totalPrice: { number: "1000", currency: "USD" },
              },
              {
                account: "Assets:Cash",
                units: { number: "-1000", currency: "USD" },
              },
            ],
          },
        },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        const result = await f.call(surface, batch);
        expect(result.success).toBe(false);
        expect(f.write).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);
        const text = JSON.stringify(
          "errors" in result ? result.errors : result,
        );
        expect(text).toContain(
          "entry 0: postings[0].totalPrice excludes price",
        );
        expect(text).toContain("can't carry both");
      } finally {
        await f.close();
      }
    });

    // w23-routine/m6/t007: a total price needs units, like every other price.
    it("refuses a total price without units before committing", async () => {
      const batch = [
        {
          type: "transaction",
          entry: {
            date,
            flag: "*",
            narration: "buy",
            postings: [
              {
                account: "Assets:Broker",
                totalPrice: { number: "1000", currency: "USD" },
              },
              {
                account: "Assets:Cash",
                units: { number: "-1000", currency: "USD" },
              },
            ],
          },
        },
      ] as unknown as LedgerEntryInput[];
      const f = await fixture();
      try {
        const result = await f.call(surface, batch);
        expect(result.success).toBe(false);
        expect(f.write).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);
        const text = JSON.stringify(
          "errors" in result ? result.errors : result,
        );
        expect(text).toContain("entry 0: postings[0].totalPrice needs units");
        expect(text).toContain("can't carry a total price");
      } finally {
        await f.close();
      }
    });
  },
);

describe.each(["rest", "gql", "mcp"])("typed add preview via %s", (surface) => {
  // MCP spells the preview flag dry_run; REST and GraphQL dryRun (w23-routine/m7/t002).
  const previewOpts = () =>
    surface === "mcp" ? { dry_run: true } : { dryRun: true };

  // w23-routine/m7/t002: a dry run previews without committing on every surface.
  it("previews a batch without committing it", async () => {
    const batch = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          narration: "previewed",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "10", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-10", currency: "USD" },
            },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch, previewOpts());
      expect(result.success).toBe(true);
      expect(f.committed).toEqual([]);
      // The checks still ran ledger-side: the hop went out flagged dryRun.
      expect(f.write).toHaveBeenCalled();
      expect(f.write.mock.calls[0]?.[2]).toMatchObject({ dryRun: true });
      const body = result.result as Record<string, unknown>;
      if (surface === "mcp") {
        expect(body).toMatchObject({
          dry_run: true,
          entryHashes: [],
          wrote: [],
          preview: [
            {
              path: "main.bean",
              text: expect.stringContaining("# preview row 0: transaction"),
            },
          ],
        });
      } else {
        expect(body).toMatchObject({
          dryRun: true,
          entryHashes: [],
          preview: [
            {
              path: "main.bean",
              text: expect.stringContaining("# preview row 0: transaction"),
            },
          ],
        });
      }
    } finally {
      await f.close();
    }
  });

  // w23-routine/219: a preview reports an imbalance (valid:false, newErrors) instead
  // of refusing; the same request without dry run is still refused.
  it("previews an unbalanced batch as invalid and still refuses the commit", async () => {
    const f = await fixture();
    f.state.unbalanced = true;
    try {
      const result = await f.call(surface, unbalancedBatch, previewOpts());
      expect(result.success).toBe(true);
      expect(f.committed).toEqual([]);
      const body = result.result as Record<string, any>;
      // Every surface carries the engine's code, GraphQL too (w1/220).
      const newErrors = [
        {
          message: "Transaction does not balance: residual 5 USD",
          source: "main.bean:73",
          code: "E3001",
        },
      ];
      if (surface === "mcp") {
        expect(body.validation).toMatchObject({ valid: false, newErrors });
      } else {
        expect(body).toMatchObject({ valid: false });
        expect(body.newErrors).toEqual(newErrors);
      }
      const commit = await f.call(surface, unbalancedBatch);
      expect(commit.success).toBe(false);
      expect(f.committed).toEqual([]);
      if (surface === "rest") {
        expect(commit.result).toMatchObject({
          ok: false,
          error: { code: "UNBALANCED" },
        });
      } else if (surface === "mcp") {
        expect(commit.full).toMatchObject({
          ok: false,
          error: { code: "UNBALANCED" },
        });
      }
    } finally {
      await f.close();
    }
  });

  // w23-routine/219: entries that would add a bean-check error preview as invalid
  // and only the commit is refused.
  it("previews breaking entries as invalid and still refuses the commit", async () => {
    const f = await fixture();
    f.state.wouldBreak = true;
    try {
      const result = await f.call(surface, duplicateOpenBatch, previewOpts());
      expect(result.success).toBe(true);
      expect(f.committed).toEqual([]);
      const body = result.result as Record<string, any>;
      expect(surface === "mcp" ? body.validation : body).toMatchObject({
        valid: false,
      });
      const named = "Duplicate open directive for Assets:Cash (main.bean:74)";
      const commit = await f.call(surface, duplicateOpenBatch);
      expect(commit.success).toBe(false);
      expect(f.committed).toEqual([]);
      if (surface === "rest") {
        expect(commit.result).toMatchObject({
          ok: false,
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(named),
            metadata: { field: "entries", newLedgerErrors: named },
          },
        });
      } else if (surface === "gql") {
        const refusal = (commit.errors ?? []).find((error) =>
          String(error.message).includes(named),
        );
        expect(
          (refusal?.originalError as { metadata?: unknown } | undefined)
            ?.metadata,
        ).toMatchObject({ field: "entries", newLedgerErrors: named });
      } else {
        expect(commit.full).toMatchObject({
          ok: false,
          error: { code: "VALIDATION_FAILED", newLedgerErrors: named },
        });
      }
    } finally {
      await f.close();
    }
  });

  // w23-routine/161: a forced breaking preview reports the would-be errors instead
  // of diffing a no-op write — the flag suppresses only the refusal.
  it("reports the would-be errors on a forced breaking dry run", async () => {
    const f = await fixture();
    f.state.wouldBreak = true;
    try {
      const result = await f.call(surface, duplicateOpenBatch, {
        ...previewOpts(),
        allowInvalid: true,
      });
      expect(result.success).toBe(true);
      expect(f.committed).toEqual([]);
      const body = result.result as Record<string, any>;
      const breaking = {
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [
          {
            message: "Duplicate open directive for Assets:Cash",
            source: "main.bean:74",
          },
        ],
        valid: false,
      };
      if (surface === "mcp") {
        expect(body.validation).toEqual(breaking);
        expect(body.summary).toContain(
          "1 new bean-check error: Duplicate open directive for Assets:Cash (main.bean:74)",
        );
      } else {
        expect(body).toMatchObject(breaking);
      }
    } finally {
      await f.close();
    }
  });

  // w23-routine/m7/t002: the preview message says what would happen, not what did.
  it("says Would add on a dry run", async () => {
    const batch = [
      {
        type: "open",
        entry: { date, account: "Assets:New", currencies: ["USD"] },
      },
    ] as unknown as LedgerEntryInput[];
    const f = await fixture();
    try {
      const result = await f.call(surface, batch, previewOpts());
      expect(result.success).toBe(true);
      const body = result.result as Record<string, unknown>;
      const text = String(surface === "mcp" ? body.summary : body.message);
      expect(text).toContain("Would add 1 entry");
      expect(text).not.toContain("Added 1 entry");
    } finally {
      await f.close();
    }
  });

  // w23-routine/m9/t002: MCP spells the flag dry_run, REST and GraphQL dryRun;
  // each surface accepts the other's spelling as a twin that previews
  // without writing.
  it("accepts the other surface's preview spelling", async () => {
    const f = await fixture();
    try {
      const batch = [
        {
          type: "open",
          entry: { date, account: "Assets:New", currencies: ["USD"] },
        },
      ] as unknown as LedgerEntryInput[];
      const result = await f.call(
        surface,
        batch,
        surface === "mcp" ? { dryRun: true } : { dry_run: true },
        true,
      );
      expect(result.success).toBe(true);
      const body = result.result as Record<string, unknown>;
      expect(body.dryRun ?? body.dry_run).toBe(true);
      // The preview threads past the hop with the flag on, committing nothing.
      expect(f.write).toHaveBeenCalledTimes(1);
      expect(f.write).toHaveBeenCalledWith(
        "alice",
        "main",
        expect.objectContaining({ dryRun: true }),
        expect.anything(),
      );
      expect(f.committed).toEqual([]);
    } finally {
      await f.close();
    }
  });

  // w23-routine/m9/t002: one true and one false is refused before the writer runs.
  it("refuses one true and one false preview flag", async () => {
    const f = await fixture();
    try {
      const batch = [
        {
          type: "open",
          entry: { date, account: "Assets:New", currencies: ["USD"] },
        },
      ] as unknown as LedgerEntryInput[];
      const result = await f.call(
        surface,
        batch,
        { dry_run: true, dryRun: false },
        true,
      );
      expect(result.success).toBe(false);
      expect(f.committed).toEqual([]);
      expect(f.write).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

describe.each(["rest", "gql", "mcp"])(
  "structured entries via %s",
  (surface) => {
    it("retains the whole batch when the ledger refuses the commit", async () => {
      const f = await fixture();
      f.state.failCommit = true;
      try {
        expect((await f.call(surface)).success).toBe(false);
        expect(f.committed).toEqual([]);
      } finally {
        await f.close();
      }
    });
    it("refuses revoked write access before the writer", async () => {
      const f = await fixture();
      f.state.writable = false;
      try {
        expect((await f.call(surface)).success).toBe(false);
        expect(f.write).not.toHaveBeenCalled();
        expect(f.createFile).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// Size 0 is refused on every surface (w31-routine/048, tested below); batches above
// 100 still pass up to MAX_BULK_ENTRIES.
it("preserves GraphQL batch size 101 on every surface", async () => {
  const size = 101;
  for (const surface of ["rest", "gql", "mcp"]) {
    const f = await fixture();
    try {
      const batch = Array.from({ length: size }, () => entries[1]!);
      expect((await f.call(surface, batch)).success).toBe(true);
      expect(f.committed).toHaveLength(size);
      expect(f.write).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  }
});

it("normalizes optional null values identically", async () => {
  const withNulls = [
    {
      type: "transaction",
      entry: {
        date,
        flag: "*",
        payee: null,
        narration: null,
        tags: null,
        links: null,
        meta: null,
        postings: [
          {
            account: "Assets:Cash",
            units: amount,
            flag: null,
            price: null,
            totalPrice: null,
            total_price: null,
            cost: { number: "10", currency: "USD", date: null, label: null },
            tags: null,
            links: null,
            meta: null,
          },
          {
            account: "Expenses:Food",
            units: null,
            cost: null,
          },
        ],
      },
    },
    {
      type: "balance",
      entry: {
        date,
        account: "Assets:Cash",
        amount,
        tolerance: null,
        meta: null,
      },
    },
    {
      type: "open",
      entry: {
        date,
        account: "Assets:New",
        currencies: null,
        booking: null,
        meta: null,
      },
    },
    {
      type: "pad",
      entry: {
        date,
        account: "Assets:Cash",
        sourceAccount: "Equity:Opening-Balances",
        source_account: null,
        meta: null,
      },
    },
    {
      type: "document",
      entry: {
        date,
        account: "Assets:Cash",
        filename: "receipt.pdf",
        tags: null,
        links: null,
        meta: null,
      },
    },
    {
      type: "commodity",
      entry: { date, currency: "USD", meta: null },
    },
    {
      type: "price",
      entry: { date, currency: "EUR", amount, meta: null },
    },
    {
      type: "note",
      entry: { date, account: "Assets:Cash", content: "hi", meta: null },
    },
    {
      type: "close",
      entry: { date, account: "Assets:Old", meta: null },
    },
    {
      type: "event",
      entry: { date, type: "location", description: "Paris", meta: null },
    },
  ] as unknown as LedgerEntryInput[];
  const omitted = [
    {
      type: "transaction",
      entry: {
        date,
        flag: "*",
        postings: [
          {
            account: "Assets:Cash",
            units: amount,
            cost: { number: "10", currency: "USD" },
          },
          {
            account: "Expenses:Food",
          },
        ],
      },
    },
    {
      type: "balance",
      entry: { date, account: "Assets:Cash", amount },
    },
    {
      type: "open",
      entry: { date, account: "Assets:New" },
    },
    {
      type: "pad",
      entry: {
        date,
        account: "Assets:Cash",
        sourceAccount: "Equity:Opening-Balances",
      },
    },
    {
      type: "document",
      entry: { date, account: "Assets:Cash", filename: "receipt.pdf" },
    },
    {
      type: "commodity",
      entry: { date, currency: "USD" },
    },
    {
      type: "price",
      entry: { date, currency: "EUR", amount },
    },
    {
      type: "note",
      entry: { date, account: "Assets:Cash", content: "hi" },
    },
    {
      type: "close",
      entry: { date, account: "Assets:Old" },
    },
    {
      type: "event",
      entry: { date, type: "location", description: "Paris" },
    },
  ] as LedgerEntryInput[];
  const baseline = await fixture();
  let expected: unknown[];
  try {
    expect((await baseline.call("rest", omitted)).success).toBe(true);
    expected = baseline.committed;
  } finally {
    await baseline.close();
  }
  for (const surface of ["rest", "gql", "mcp"]) {
    const f = await fixture();
    try {
      expect((await f.call(surface, withNulls)).success).toBe(true);
      expect(f.committed).toEqual(expected);
    } finally {
      await f.close();
    }
  }
});

// w31-routine/501: GraphQL passes explicit null for nullable input fields;
// each of these four guards checked `!== undefined` instead of `isPresent`,
// turning null into a TypeError (INTERNAL_SERVER_ERROR) or BAD_USER_INPUT.
describe("explicit null on optional entry fields (w31-routine/501)", () => {
  const cases: Array<[string, LedgerEntryInput, LedgerEntryInput]> = [
    [
      "posting.tags: null",
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [{ account: "Assets:Cash", units: amount, tags: null }],
        },
      } as unknown as LedgerEntryInput,
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [{ account: "Assets:Cash", units: amount }],
        },
      },
    ],
    [
      "posting.links: null",
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [{ account: "Assets:Cash", units: amount, links: null }],
        },
      } as unknown as LedgerEntryInput,
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [{ account: "Assets:Cash", units: amount }],
        },
      },
    ],
    [
      "posting.cost.date: null",
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [
            {
              account: "Assets:Cash",
              units: amount,
              cost: { number: "10", currency: "USD", date: null },
            },
          ],
        },
      } as unknown as LedgerEntryInput,
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [
            {
              account: "Assets:Cash",
              units: amount,
              cost: { number: "10", currency: "USD" },
            },
          ],
        },
      },
    ],
    [
      "balance.tolerance: null",
      {
        type: "balance",
        entry: { date, account: "Assets:Cash", amount, tolerance: null },
      } as unknown as LedgerEntryInput,
      {
        type: "balance",
        entry: { date, account: "Assets:Cash", amount },
      },
    ],
  ];

  it.each(cases)(
    "treats %s as absent across REST, GraphQL, and MCP",
    async (_label, withNull, withoutField) => {
      const results: unknown[][] = [];
      for (const surface of ["rest", "gql", "mcp"]) {
        const f = await fixture();
        try {
          const preview = await f.call(
            surface,
            [withNull],
            surface === "mcp" ? { dry_run: true } : { dryRun: true },
          );
          expect(preview.success).toBe(true);
          expect(
            surface === "mcp"
              ? (preview.result as { validation?: { valid?: boolean } })
                  ?.validation?.valid
              : (preview.result as { valid?: boolean })?.valid,
          ).toBe(true);
          const committed = await f.call(surface, [withNull]);
          expect(committed.success).toBe(true);
          results.push(f.committed);
        } finally {
          await f.close();
        }
      }
      const baseline = await fixture();
      try {
        expect((await baseline.call("gql", [withoutField])).success).toBe(true);
        expect(results[0]).toEqual(baseline.committed);
        expect(results[1]).toEqual(baseline.committed);
        expect(results[2]).toEqual(baseline.committed);
      } finally {
        await baseline.close();
      }
    },
  );
});

it("refuses non-string transaction metadata before writing", async () => {
  const batch = [
    {
      type: "transaction",
      entry: { date, flag: "*", postings: [], meta: { invalid: 123 } },
    },
  ] as unknown as LedgerEntryInput[];
  for (const surface of ["rest", "gql", "mcp"]) {
    const f = await fixture();
    try {
      expect((await f.call(surface, batch)).success).toBe(false);
      expect(f.write).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  }
});

describe.each(["rest", "gql", "mcp"])(
  "malformed amounts via %s (w3-routine/641)",
  (surface) => {
    const posting = (number: string) => ({
      account: "Expenses:Food",
      units: { number, currency: "USD" },
    });
    const cases: Array<[string, LedgerEntryInput, string]> = [
      [
        "a parenthesized posting",
        {
          type: "transaction",
          entry: {
            date,
            flag: "*",
            narration: "Food",
            postings: [posting("(12.50)"), { account: "Assets:Cash" }],
          },
        } as LedgerEntryInput,
        'entry 0: postings[0].units.number "(12.50)" is not a decimal number',
      ],
      [
        "a grouped posting",
        {
          type: "transaction",
          entry: {
            date,
            flag: "*",
            narration: "Food",
            postings: [posting("-1,234.56"), posting("1,234.56")],
          },
        } as LedgerEntryInput,
        'entry 0: postings[0].units.number "-1,234.56" is not a decimal number',
      ],
      [
        "a balance",
        {
          type: "balance",
          entry: {
            date,
            account: "Assets:Cash",
            amount: { number: "abc", currency: "USD" },
          },
        } as LedgerEntryInput,
        'entry 0: amount.number "abc" is not a decimal number',
      ],
      [
        "a price",
        {
          type: "price",
          entry: {
            date,
            currency: "XYZ",
            amount: { number: "$4.50", currency: "USD" },
          },
        } as LedgerEntryInput,
        'entry 0: amount.number "$4.50" is not a decimal number',
      ],
      [
        "a budget",
        {
          type: "budget",
          entry: {
            date,
            account: "Expenses:Food",
            interval: "monthly",
            amount: { number: "1.000,00", currency: "EUR" },
          },
        } as unknown as LedgerEntryInput,
        'entry 0: amount.number "1.000,00" is not a decimal number',
      ],
      // w23-routine/m6/t007: cost numbers ride the same decimal refusal.
      [
        "a cost",
        {
          type: "transaction",
          entry: {
            date,
            flag: "*",
            narration: "Buy",
            postings: [
              {
                account: "Assets:Broker",
                units: { number: "10", currency: "HOOLI" },
                cost: { number: "abc", currency: "USD" },
              },
              {
                account: "Assets:Cash",
                units: { number: "-1000", currency: "USD" },
              },
            ],
          },
        } as LedgerEntryInput,
        'entry 0: postings[0].cost.number "abc" is not a decimal number',
      ],
      // w23-routine/m6/t010: total-price numbers ride the same decimal refusal.
      [
        "a total price",
        {
          type: "transaction",
          entry: {
            date,
            flag: "*",
            narration: "Buy",
            postings: [
              {
                account: "Assets:Broker",
                units: { number: "10", currency: "HOOLI" },
                totalPrice: { number: "abc", currency: "USD" },
              },
              {
                account: "Assets:Cash",
                units: { number: "-1000", currency: "USD" },
              },
            ],
          },
        } as unknown as LedgerEntryInput,
        'entry 0: postings[0].totalPrice.number "abc" is not a decimal number',
      ],
      // w23-routine/m6/t009: tolerance rides the same decimal refusal.
      [
        "a balance tolerance",
        {
          type: "balance",
          entry: {
            date,
            account: "Assets:Cash",
            amount: { number: "100", currency: "USD" },
            tolerance: "abc",
          },
        } as LedgerEntryInput,
        'entry 0: tolerance "abc" is not a decimal number',
      ],
    ];

    it.each(cases)(
      "refuses %s as bad input naming the field, writing nothing",
      async (_name, entry, message) => {
        const f = await fixture();
        try {
          const result = await f.call(surface, [entry]);
          expect(result.success).toBe(false);
          expect(f.write).not.toHaveBeenCalled();
          expect(f.committed).toEqual([]);
          const text = JSON.stringify(
            "errors" in result ? result.errors : result,
          );
          expect(text).toContain(JSON.stringify(message).slice(1, -1));
          expect(text).not.toMatch(
            /SERVICE_UNAVAILABLE|temporarily unavailable/,
          );
        } finally {
          await f.close();
        }
      },
    );

    it.each(["-3.21", "1e-7"])("still writes %s", async (number) => {
      const f = await fixture();
      try {
        const result = await f.call(surface, [
          {
            type: "transaction",
            entry: {
              date,
              flag: "*",
              narration: "Food",
              postings: [posting(number), { account: "Assets:Cash" }],
            },
          } as LedgerEntryInput,
        ]);
        expect(result.success).toBe(true);
        expect(f.committed).toHaveLength(1);
      } finally {
        await f.close();
      }
    });
  },
);

/** w4/m38: years 0001–0099 are real dates, not 1900s, on every surface. */
describe.each(["rest", "gql", "mcp"])(
  "early-year entries via %s",
  (surface) => {
    const open = (date: string) => [
      {
        type: "open" as const,
        entry: {
          date,
          account: "Assets:Qa-20261020:Date",
          currencies: ["USD"],
        },
      },
    ];

    it.each([
      ["0001-01-01", "accounts/0001.bean"],
      ["0099-01-01", "accounts/0099.bean"],
      ["0100-01-01", "accounts/0100.bean"],
    ])("writes %s exactly once, routed to %s", async (date, filename) => {
      const f = await fixture();
      f.state.accountFile = "accounts/{year}.bean";
      try {
        expect((await f.call(surface, open(date))).success).toBe(true);
        expect(f.write).toHaveBeenCalledTimes(1);
        expect(f.committed).toEqual([
          expect.objectContaining({
            type: "open",
            filename,
            item: expect.objectContaining({ date }),
          }),
        ]);
      } finally {
        await f.close();
      }
    });

    it("refuses year 0000 atomically, with the rest of its batch", async () => {
      const f = await fixture();
      try {
        const result = await f.call(surface, [
          ...open("0099-01-01"),
          ...open("0000-01-01"),
        ]);
        expect(result.success).toBe(false);
        expect(JSON.stringify(result)).toContain("0000-01-01");
        expect(f.write).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);
      } finally {
        await f.close();
      }
    });
  },
);

// w23-routine/062: the ledger includes a routed file nothing loaded; every surface
// says so, and MCP lists the entry point among the files written.
describe.each(["rest", "gql", "mcp"])(
  "a routed file the ledger includes via %s",
  (surface) => {
    it("names the include in the result", async () => {
      const f = await fixture();
      f.state.accountFile = "accounts/{year}.bean";
      f.state.includedFiles = ["accounts/2028.bean"];
      try {
        const result = await f.call(surface, [
          {
            type: "open" as const,
            entry: {
              date: "2028-01-04",
              account: "Assets:Qa-20261022:Routed",
              currencies: ["USD"],
            },
          },
        ]);
        expect(result.success).toBe(true);
        const note = "main.bean now includes accounts/2028.bean";
        const data = result.result as {
          message?: string;
          summary?: string;
          wrote?: { path: string }[];
        };
        expect(data.message).toBe(`Added 1 entry successfully; ${note}`);
        if (surface === "mcp") {
          expect(data.summary).toContain(
            `Added 1 entry to accounts/2028.bean; ${note}`,
          );
          expect(data.wrote).toEqual([
            { path: "accounts/2028.bean" },
            { path: "main.bean" },
          ]);
        }
      } finally {
        await f.close();
      }
    });

    // w31-routine/104: a preview names the include it would add, but writes nothing,
    // so MCP's `wrote` stays empty — the entry point included.
    it("names the include a preview would add, and writes nothing", async () => {
      const f = await fixture();
      f.state.accountFile = "accounts/{year}.bean";
      f.state.includedFiles = ["accounts/2028.bean"];
      try {
        const result = await f.call(
          surface,
          [
            {
              type: "open" as const,
              entry: {
                date: "2028-01-04",
                account: "Assets:Qa-20261022:Routed",
                currencies: ["USD"],
              },
            },
          ],
          surface === "mcp" ? { dry_run: true } : { dryRun: true },
        );
        expect(result.success).toBe(true);
        expect(f.committed).toEqual([]);
        const note = "main.bean would include accounts/2028.bean";
        const data = result.result as {
          message?: string;
          summary?: string;
          wrote?: { path: string }[];
        };
        expect(data.message).toBe(`Would add 1 entry successfully; ${note}`);
        if (surface === "mcp") {
          expect(data.summary).toContain(`Would add 1 entry; ${note}`);
          expect(data.wrote).toEqual([]);
        }
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/152: Beancount reads a routing option's `./txns/{year}.bean` as
// `txns/{year}.bean`. Sent as written, each entry's `filename` failed the
// ledger service's path check, so every routed transaction was refused.
describe.each(["rest", "gql", "mcp"])(
  "a routing option written with a leading ./ via %s",
  (surface) => {
    const previewOpts = () =>
      surface === "mcp" ? { dry_run: true } : { dryRun: true };
    const coffee = [
      {
        type: "transaction",
        entry: {
          date: "2026-09-02",
          flag: "*",
          payee: "CAFE",
          narration: "coffee",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "4.50", currency: "USD" },
            },
            { account: "Assets:Cash" },
          ],
        },
      },
    ] as unknown as LedgerEntryInput[];

    it("previews and commits to the file Beancount reads", async () => {
      const f = await fixture();
      f.state.transactionFile = "./txns/{year}.bean";
      f.state.missingFiles.add("txns/2026.bean");
      try {
        const dry = await f.call(surface, coffee, previewOpts());
        expect(dry.success).toBe(true);
        expect(
          (dry.result as { preview: { path: string }[] }).preview.map(
            ({ path }) => path,
          ),
        ).toEqual(["txns/2026.bean"]);
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);

        expect((await f.call(surface, coffee)).success).toBe(true);
        expect(f.committed).toEqual([
          expect.objectContaining({ filename: "txns/2026.bean" }),
        ]);
        expect(f.createFile).toHaveBeenCalledTimes(1);
        expect(f.createFile.mock.calls[0]?.[2]).toMatchObject({
          path: "txns/2026.bean",
        });
      } finally {
        await f.close();
      }
    });

    it("updates an existing txns/2026.bean without creating it again", async () => {
      const f = await fixture();
      f.state.transactionFile = "./txns/{year}.bean";
      try {
        expect((await f.call(surface, coffee)).success).toBe(true);
        expect(f.committed).toEqual([
          expect.objectContaining({ filename: "txns/2026.bean" }),
        ]);
        expect(f.createFile).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("refuses an option that leads outside the ledger, naming the option", async () => {
      const f = await fixture();
      f.state.transactionFile = "../x.bean";
      try {
        for (const opts of [previewOpts(), {}]) {
          const result = await f.call(surface, coffee, opts);
          expect(result.success).toBe(false);
          const message =
            'The ledger\'s `transaction_file` option routes this entry to "../x.bean", which is outside the ledger';
          if (surface === "gql") {
            const gqlError = result.errors![0];
            const formatted = formatError(gqlError.toJSON(), gqlError);
            expect(formatted).toMatchObject({
              message,
              extensions: { code: "BAD_USER_INPUT" },
            });
            expect(formatted.extensions).not.toHaveProperty("field");
          } else {
            const { error } = (
              surface === "rest" ? result.result : result.full
            ) as {
              error: {
                code: string;
                message: string;
                hint?: string;
                metadata?: { field?: string; hint?: string };
              };
            };
            expect(error).toMatchObject({ code: "BAD_USER_INPUT", message });
            expect(error.metadata?.field).toBeUndefined();
            expect(error.hint ?? error.metadata?.hint).toContain(
              'custom "beancountio-option" "transaction_file"',
            );
          }
        }
        expect(f.write).not.toHaveBeenCalled();
        expect(f.createFile).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/451: a routed file the write creates must take a name every
// checkout can store. Only the ledger's create checked that, so a preview of
// `<year>` written for `{year}` was valid and its commit was refused, blaming
// a path the caller never sent.
describe.each(["rest", "gql", "mcp"])(
  "a routing option naming a new file with an unportable path via %s",
  (surface) => {
    const previewOpts = () =>
      surface === "mcp" ? { dry_run: true } : { dryRun: true };
    const note = [
      {
        type: "note",
        entry: {
          date: "2026-08-30",
          account: "Assets:Cash",
          content: "routed note",
        },
      },
    ] as LedgerEntryInput[];

    describe.each([
      [
        "notes-<year>.bean",
        "notes-<year>.bean",
        'The ledger\'s `note_file` option routes this entry to "notes-<year>.bean", a new file whose path contains one of <>:"|?*, which Windows cannot store',
      ],
      [
        "notes/{year}.bean ",
        "notes/2026.bean ",
        'The ledger\'s `note_file` option ("notes/{year}.bean ") routes this entry to "notes/2026.bean ", a new file whose path has a part ending in a dot or a space',
      ],
    ])("%j", (option, routed, message) => {
      it("is refused on preview and commit, naming the option and no argument", async () => {
        const f = await fixture();
        f.state.noteFile = option;
        f.state.missingFiles.add(routed);
        try {
          for (const opts of [previewOpts(), {}]) {
            const result = await f.call(surface, note, opts);
            expect(result.success).toBe(false);
            if (surface === "gql") {
              const gqlError = result.errors![0];
              const formatted = formatError(gqlError.toJSON(), gqlError);
              expect(formatted).toMatchObject({
                message,
                extensions: { code: "BAD_USER_INPUT" },
              });
              expect(formatted.extensions).not.toHaveProperty("field");
              expect(formatted.extensions?.hint).toContain(
                'custom "beancountio-option" "note_file"',
              );
            } else {
              const { error } = (
                surface === "rest" ? result.result : result.full
              ) as {
                error: {
                  code: string;
                  message: string;
                  hint?: string;
                  metadata?: { field?: string; hint?: string };
                };
              };
              expect(error).toMatchObject({ code: "BAD_USER_INPUT", message });
              expect(error.metadata?.field).toBeUndefined();
              const hint = error.hint ?? error.metadata?.hint;
              expect(hint).toContain('custom "beancountio-option" "note_file"');
              expect(hint).not.toContain("named argument");
            }
          }
          expect(f.write).not.toHaveBeenCalled();
          expect(f.createFile).not.toHaveBeenCalled();
          expect(f.committed).toEqual([]);
        } finally {
          await f.close();
        }
      });

      // An existing file keeps any name (w23-routine/054).
      it("still previews and writes to an existing file of that name", async () => {
        const f = await fixture();
        f.state.noteFile = option;
        try {
          expect((await f.call(surface, note, previewOpts())).success).toBe(
            true,
          );
          expect((await f.call(surface, note)).success).toBe(true);
          expect(f.committed).toEqual([
            expect.objectContaining({ type: "note", filename: routed }),
          ]);
          expect(f.createFile).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      });
    });
  },
);

const overCapBatch = Array.from({ length: MAX_BULK_ENTRIES + 1 }, () => ({
  type: "note",
  entry: { date, account: "Assets:Cash", content: "bulk" },
})) as unknown as LedgerEntryInput[];

describe.each(["rest", "gql", "mcp"])(
  "over-cap entry batches via %s",
  (surface) => {
    // w23-routine/103: one call carries at most MAX_BULK_ENTRIES entries; the
    // refusal names the cap and tells the caller to chunk.
    it("refuses 1001 entries and writes nothing", async () => {
      const f = await fixture();
      try {
        const result = await f.call(surface, overCapBatch);
        expect(result.success).toBe(false);
        expect(f.committed).toEqual([]);
        expect(f.write).not.toHaveBeenCalled();
        if (surface === "rest") {
          // Schema refusals leave as VALIDATION_FAILED on REST — the REST
          // dialect of the same refusal (validation-middleware).
          expect(result.result).toMatchObject({
            ok: false,
            error: {
              code: "VALIDATION_FAILED",
              message: expect.stringContaining(
                "at most 1000 entries per call; split into several calls",
              ),
            },
          });
        } else if (surface === "gql") {
          expect(
            (result.errors ?? []).some(
              (error) =>
                String(error.message).includes("entries holds 1001 entries") &&
                String(error.message).includes("Split into several calls"),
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

// w31-routine/420: the boundary guard's refusal inside a batch names the
// member by index, as the schema and entry checks of the same call do, with
// the same code on every surface. GraphQL spells the entry as its type.
describe.each(["rest", "gql", "mcp"])(
  "a hostile value in entry 2 of a batch via %s",
  (surface) => {
    const noteWith = (content: string) => ({
      type: "note",
      entry: { date, account: "Assets:Cash", content },
    });
    const field =
      surface === "gql" ? "entries.2.note.content" : "entries.2.entry.content";
    const previewOpts = () =>
      surface === "mcp" ? { dry_run: true } : { dryRun: true };

    it.each([
      ["a NUL", `a${String.fromCharCode(0)}b`, "must not contain a NUL"],
      [
        "a lone surrogate",
        `a${String.fromCharCode(0xd800)}b`,
        "must be well-formed Unicode text",
      ],
    ])(
      "refuses %s naming the member, and writes nothing",
      async (_name, hostile, rule) => {
        const f = await fixture();
        try {
          const batch = [
            noteWith("ok"),
            noteWith("ok"),
            noteWith(hostile),
            noteWith("ok"),
          ] as unknown as LedgerEntryInput[];
          const result = await f.call(surface, batch, previewOpts());
          expect(result.success).toBe(false);
          const message = expect.stringMatching(
            new RegExp(`^${field.replace(/\./g, "\\.")} ${rule}`),
          );
          if (surface === "gql") {
            const gqlError = result.errors![0];
            expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
              message,
              extensions: { code: "BAD_USER_INPUT", field },
            });
          } else if (surface === "rest") {
            expect(result.result).toMatchObject({
              ok: false,
              error: { code: "BAD_USER_INPUT", message, metadata: { field } },
            });
          } else {
            expect(result.full).toMatchObject({
              ok: false,
              error: { code: "BAD_USER_INPUT", message },
            });
          }
          expect(f.write).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  },
);

// The cap boundary itself still commits: MAX_BULK_ENTRIES notes through
// the schema max and the service assert on one surface.
it("commits exactly 1000 entries on REST", async () => {
  const f = await fixture();
  try {
    const batch = Array.from({ length: MAX_BULK_ENTRIES }, () => ({
      type: "note",
      entry: { date, account: "Assets:Cash", content: "bulk" },
    })) as unknown as LedgerEntryInput[];
    const result = await f.call("rest", batch);
    expect(result.success).toBe(true);
    expect(f.write).toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w23-routine/105: the four types with no typed form refuse naming the exclusion
// and the raw-text way out, instead of just listing the accepted set.
it.each(["custom", "query", "option", "plugin"])(
  "refuses %s naming the deliberate exclusion on REST and MCP",
  async (type) => {
    const f = await fixture();
    try {
      const batch = [{ type, entry: {} }] as never;
      const rest = await f.call("rest", batch);
      expect(rest.success).toBe(false);
      expect(rest.result).toMatchObject({
        ok: false,
        error: {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining("deliberately excluded"),
        },
      });
      expect(
        String((rest.result as { error: { message: string } }).error.message),
      ).toContain("raw text via file writes");
      const mcp = await f.call("mcp", batch);
      expect(mcp.success).toBe(false);
      expect(mcp.full).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("deliberately excluded"),
        },
      });
      expect(f.write).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

// w23-routine/106: stock beancount accepts a currency-less open; the typed path
// used to invent the requirement. Absent renders bare (currencies []).
it.each(["rest", "gql", "mcp"])(
  "accepts a currency-less open on %s",
  async (surface) => {
    const f = await fixture();
    try {
      const batch = [
        { type: "open", entry: { date, account: "Assets:New" } },
      ] as unknown as LedgerEntryInput[];
      const result = await f.call(surface, batch);
      expect(result.success).toBe(true);
      expect(f.write).toHaveBeenCalled();
      expect(f.committed).toHaveLength(1);
      expect(f.committed[0]).toMatchObject({
        type: "open",
        item: { account: "Assets:New", currencies: [] },
      });
    } finally {
      await f.close();
    }
  },
);

// w1/220: each surface built the request in its own key order (GraphQL's
// posting input puts `units` before `account`), so a replay of the same
// transaction from another surface was refused as a different request.
describe.each([
  ["gql", "mcp"],
  ["mcp", "gql"],
  ["gql", "rest"],
  ["rest", "gql"],
])("a requestId first sent on %s and replayed on %s", (first, replay) => {
  beforeEach(() => fakeRedisIdempotencyState.reset());

  it("returns the first result and commits once", async () => {
    const f = await fixture({
      ...identity,
      userId: `usr_cross_replay_${first}_${replay}`,
    });
    try {
      const sent = await f.call(first, entries, { requestId: "cross-1" });
      const again = await f.call(replay, entries, { requestId: "cross-1" });
      expect(sent.success).toBe(true);
      expect(again.success).toBe(true);
      expect(f.write).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });
});

// w31-routine/500: MCP Attempt 1, MCP Attempt 2, REST replay, and GraphQL
// replay on the same allow_invalid: true requestId agree on commit and validation.
describe("cross-surface allow_invalid: true requestId replay parity (w31-routine/500)", () => {
  beforeEach(() => fakeRedisIdempotencyState.reset());

  it("returns identical validation on MCP Attempt 1, MCP Attempt 2, REST, and GraphQL replays", async () => {
    const unbalancedError = {
      message: "Transaction does not balance: residual 5 USD",
      source: { filename: "main.bean", lineno: 73 },
    };
    const f = await fixture(
      { ...identity, userId: "usr_cross_allow_invalid_replay" },
      [[], [unbalancedError], [unbalancedError], [unbalancedError]],
    );
    f.state.unbalanced = true;
    f.state.commit = "65bf681b";
    try {
      const opts = { allow_invalid: true, requestId: "cross-unbal-1" };
      const mcpFirst = await f.call("mcp", unbalancedBatch, opts, true);
      const mcpRetry = await f.call("mcp", unbalancedBatch, opts, true);
      const restRetry = await f.call("rest", unbalancedBatch, opts, true);
      const gqlRetry = await f.call("gql", unbalancedBatch, opts, true);

      expect(f.write).toHaveBeenCalledTimes(1);
      expect(mcpFirst.success).toBe(true);
      expect(mcpRetry.success).toBe(true);
      expect(restRetry.success).toBe(true);
      expect(gqlRetry.success).toBe(true);
      expect(mcpRetry.result).toEqual(mcpFirst.result);

      const expectedValidation = {
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [
          {
            message: "Transaction does not balance: residual 5 USD",
            source: "main.bean:73",
            code: "E3001",
          },
        ],
        valid: false,
      };
      expect(mcpFirst.result).toMatchObject({
        commit: "65bf681b",
        validation: expectedValidation,
      });
      expect(restRetry.result).toMatchObject({
        commit: "65bf681b",
        ...expectedValidation,
      });
      expect(gqlRetry.result).toMatchObject({
        commit: "65bf681b",
        ...expectedValidation,
      });
      expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w31-routine/587: caching an allow_invalid: true unopened-budget commit under
  // requestId must store and replay valid: false and the budget error across surfaces.
  it("caches and replays truthful valid: false for an unopened budget commit under requestId (w31-routine/587)", async () => {
    const unopenedBudget: LedgerEntryInput[] = [
      {
        type: "budget",
        entry: {
          date,
          account: "Expenses:NopeQa",
          interval: "monthly",
          amount,
        },
      },
    ];
    const f = await fixture({
      ...identity,
      userId: "usr_cross_allow_invalid_budget_replay",
    });
    f.state.commit = "72ab910c";
    try {
      const opts = { allow_invalid: true, requestId: "cross-budget-1" };
      const mcpFirst = await f.call("mcp", unopenedBudget, opts, true);
      const mcpRetry = await f.call("mcp", unopenedBudget, opts, true);
      const restRetry = await f.call("rest", unopenedBudget, opts, true);
      const gqlRetry = await f.call("gql", unopenedBudget, opts, true);
      const mcpPreviewReplay = await f.call(
        "mcp",
        unopenedBudget,
        { ...opts, dry_run: true },
        true,
      );

      expect(f.write).toHaveBeenCalledTimes(1);
      expect(mcpFirst.success).toBe(true);
      expect(mcpRetry.result).toEqual(mcpFirst.result);
      expect(mcpPreviewReplay.success).toBe(true);

      const expectedValidation = {
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [
          {
            message: expect.stringContaining(
              "entry 0: budget account Expenses:NopeQa is not opened in this ledger, nor is any account under it; nearest: Expenses:Food",
            ),
          },
        ],
        valid: false,
      };
      expect(mcpFirst.result).toMatchObject({
        commit: "72ab910c",
        summary: expect.stringContaining("1 new bean-check error"),
        validation: expectedValidation,
      });
      expect(mcpPreviewReplay.result).toMatchObject({
        dry_run: true,
        summary: expect.stringContaining("1 new bean-check error"),
        validation: expectedValidation,
      });
      expect(restRetry.result).toMatchObject({
        commit: "72ab910c",
        ...expectedValidation,
      });
      expect(gqlRetry.result).toMatchObject({
        commit: "72ab910c",
        ...expectedValidation,
      });
    } finally {
      await f.close();
    }
  });
});

// w31-routine/489: switching between nested snake_case and camelCase twins
// (`source_account`/`sourceAccount` or `total_price`/`totalPrice`) on a retry
// or preview must hash identically across MCP, REST, and GraphQL.
describe.each([
  ["mcp", "mcp"],
  ["mcp", "rest"],
  ["rest", "gql"],
  ["gql", "mcp"],
])(
  "a requestId replayed across nested twin spellings from %s to %s (w31-routine/489)",
  (first, replay) => {
    beforeEach(() => fakeRedisIdempotencyState.reset());

    const camelPadBatch: LedgerEntryInput[] = [
      {
        type: "pad",
        entry: {
          date,
          account: "Assets:Cash",
          sourceAccount: "Equity:Opening-Balances",
        },
      },
    ];
    const changedPadBatch: LedgerEntryInput[] = [
      {
        type: "pad",
        entry: {
          date,
          account: "Assets:Cash",
          sourceAccount: "Equity:Other",
        },
      },
    ];
    const camelTotalBatch: LedgerEntryInput[] = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [
            { account: "Assets:Cash", units: amount, totalPrice: amount },
            {
              account: "Expenses:Food",
              units: { number: "-123.45", currency: "USD" },
            },
          ],
        },
      },
    ];
    const changedTotalBatch: LedgerEntryInput[] = [
      {
        type: "transaction",
        entry: {
          date,
          flag: "*",
          postings: [
            {
              account: "Assets:Cash",
              units: amount,
              totalPrice: { number: "123.450", currency: "USD" },
            },
            {
              account: "Expenses:Food",
              units: { number: "-123.45", currency: "USD" },
            },
          ],
        },
      },
    ];

    const previewOpts = replay === "mcp" ? { dry_run: true } : { dryRun: true };
    const assertRefusal = (
      outcome: {
        success: boolean;
        result?: unknown;
        errors?: readonly { message: string }[];
        full?: unknown;
      },
      expectedCode: "VALIDATION_FAILED" | "BAD_USER_INPUT",
      expectedMessage: string,
    ) => {
      expect(outcome.success).toBe(false);
      if (replay === "rest") {
        expect(outcome.result).toMatchObject({
          ok: false,
          error: {
            code: expectedCode,
            message: expect.stringContaining(expectedMessage),
          },
        });
      } else if (replay === "mcp") {
        expect(outcome.full).toMatchObject({
          ok: false,
          error: {
            code: expectedCode,
            message: expect.stringContaining(expectedMessage),
          },
        });
      } else {
        expect(
          (outcome.errors ?? []).some((error) =>
            String(error.message).includes(expectedMessage),
          ),
        ).toBe(true);
      }
    };

    it("replays total_price commits and previews under totalPrice and refuses a different value", async () => {
      const f = await fixture({
        ...identity,
        userId: `usr_twin_tp_${first}_${replay}`,
      });
      f.state.commit = "tp00489";
      try {
        const sent = await f.call(first, snakeTotalBatch, {
          requestId: "twin-tp-1",
        });
        const replayed = await f.call(replay, camelTotalBatch, {
          requestId: "twin-tp-1",
        });
        const previewed = await f.call(replay, camelTotalBatch, {
          ...previewOpts,
          requestId: "twin-tp-1",
        });
        const different = await f.call(replay, changedTotalBatch, {
          requestId: "twin-tp-1",
        });

        expect(sent.success).toBe(true);
        expect(replayed.success).toBe(true);
        expect(previewed.success).toBe(true);
        const previewResult = previewed.result as Record<string, unknown>;
        expect(
          replay === "mcp" ? previewResult.summary : previewResult.message,
        ).toMatch(/^Would add nothing: .*tp00489/);
        assertRefusal(
          different,
          "VALIDATION_FAILED",
          "requestId was already used with a different write request",
        );
        expect(f.write).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("replays source_account commits and previews under sourceAccount and refuses changed or conflicting twins", async () => {
      const f = await fixture({
        ...identity,
        userId: `usr_twin_pad_${first}_${replay}`,
      });
      f.state.commit = "pad0489";
      try {
        const sent = await f.call(first, snakePadBatch, {
          requestId: "twin-pad-1",
        });
        const replayed = await f.call(replay, camelPadBatch, {
          requestId: "twin-pad-1",
        });
        const previewed = await f.call(replay, camelPadBatch, {
          ...previewOpts,
          requestId: "twin-pad-1",
        });
        const different = await f.call(replay, changedPadBatch, {
          requestId: "twin-pad-1",
        });
        const conflicting = await f.call(replay, splitPadBatch, {
          requestId: "twin-pad-1",
        });

        expect(sent.success).toBe(true);
        expect(replayed.success).toBe(true);
        expect(previewed.success).toBe(true);
        const previewResult = previewed.result as Record<string, unknown>;
        expect(
          replay === "mcp" ? previewResult.summary : previewResult.message,
        ).toMatch(/^Would add nothing: .*pad0489/);
        assertRefusal(
          different,
          "VALIDATION_FAILED",
          "requestId was already used with a different write request",
        );
        assertRefusal(
          conflicting,
          "BAD_USER_INPUT",
          "pass one source account, not sourceAccount and source_account with different values.",
        );
        expect(f.write).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });
  },
);

// w23-routine/m38, w1/234: host usernames are case-insensitive, so the same write
// retried with the owner spelled in another case is a retry, not a second
// write. The unpinned credential matters: a pinned one is resolved to the
// pin's spelling before it gets here.
describe.each([
  ["rest", "rest"],
  ["gql", "gql"],
  ["mcp", "mcp"],
  ["mcp", "gql"],
  ["rest", "mcp"],
])(
  "a requestId first sent on %s and retried on %s with the owner in another case",
  (first, replay) => {
    beforeEach(() => fakeRedisIdempotencyState.reset());

    it.each(["ALICE/main", "Alice/main"])(
      "commits once for %s",
      async (spelling) => {
        const f = await fixture({
          ...identity,
          ledgerScope: undefined,
          userId: `usr_case_replay_${first}_${replay}_${spelling.replace("/", "_")}`,
        });
        try {
          const sent = await f.call(first, entries, { requestId: "case-1" });
          const again = await f.call(replay, entries, {
            requestId: "case-1",
            ledger: spelling,
          });
          expect(sent.success).toBe(true);
          expect(again.success).toBe(true);
          expect(f.write).toHaveBeenCalledTimes(1);
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w23-routine/m42: an agent that adds entries can name the commit it made, to undo it.
// GraphQL's shared selections stay untouched, so it is asked for `commit` here.
describe.each(["rest", "gql", "mcp"])(
  "the commit of an entry write via %s",
  (surface) => {
    let n = 0;
    const commitOf = async (
      f: Awaited<ReturnType<typeof fixture>>,
      opts: { dryRun?: boolean; dry_run?: boolean },
    ): Promise<string | null | undefined> => {
      if (surface !== "gql") {
        const answer = await f.call(surface, entries, opts);
        return (answer.result as { commit?: string }).commit;
      }
      const response = await graphql({
        schema,
        source:
          'mutation($entries:[AddEntryInput!]!,$dryRun:Boolean) { bulkEntries(ledgerId:"alice/main",entries:$entries,dryRun:$dryRun) { success commit } }',
        variableValues: {
          entries: entries.map(({ type, entry }) => ({
            type: type.toUpperCase(),
            [type]:
              type === "budget" ? { ...entry, interval: "MONTHLY" } : entry,
          })),
          dryRun: opts.dryRun,
        },
        contextValue: {
          identity,
          getCurrentIdentity: () => identity,
          platform: "web",
        },
      });
      return (
        response.data?.bulkEntries as { commit?: string | null } | undefined
      )?.commit;
    };

    it("is the sha the ledger reports for a commit, and absent for a preview", async () => {
      const f = await fixture({
        ...identity,
        userId: `usr_commit_${surface}_${n++}`,
      });
      try {
        f.state.commit = "abc123def";
        expect(await commitOf(f, {})).toBe("abc123def");
        // A preview makes no commit, so the ledger names none.
        f.state.commit = undefined;
        expect(
          (await commitOf(
            f,
            surface === "mcp" ? { dry_run: true } : { dryRun: true },
          )) ?? undefined,
        ).toBeUndefined();
      } finally {
        await f.close();
      }
    });
  },
);

describe.each(["rest", "gql", "mcp"])("requestId via %s", (surface) => {
  beforeEach(() => fakeRedisIdempotencyState.reset());
  // Each case writes as its own user: the per-user MCP write budget is shared
  // with every earlier case in this file.
  let n = 0;
  const writer = () => ({
    ...identity,
    userId: `usr_request_id_${surface}_${n++}`,
  });

  /** The refusal's code as each surface reports it. */
  function refusalCode(result: {
    result?: unknown;
    errors?: readonly { message: string }[];
    full?: unknown;
  }) {
    if (surface === "rest")
      return (result.result as { error?: { code?: string } }).error?.code;
    if (surface === "mcp")
      return (result.full as { error?: { code?: string } }).error?.code;
    return result.errors?.[0]?.message;
  }

  it("returns the first result to a retry and commits once, keeping validation and summary intact (w31-routine/500)", async () => {
    // If a replay re-read getErrors, the error landing on batch 4 would
    // corrupt Attempt 2's validation and summary.
    const f = await fixture(writer(), [
      [],
      [],
      [],
      [
        {
          message: "Concurrent write error in another file",
          source: { filename: "other.bean", lineno: 9 },
        },
      ],
    ]);
    try {
      const first = await f.call(surface, entries, { requestId: "rent-1" });
      const retry = await f.call(surface, entries, { requestId: "rent-1" });

      expect(first.success).toBe(true);
      expect(f.write).toHaveBeenCalledTimes(1);
      expect(f.committed).toHaveLength(entries.length);
      expect(retry.result).toEqual(first.result);
      expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w31-routine/500: replaying an allow_invalid: true commit must preserve
  // Attempt 1's invalid verdict (valid: false, newErrors, summary) instead of
  // re-diffing getErrors around a no-op and flipping the replay to valid: true.
  it("preserves validation and summary when replaying an allow_invalid: true unbalanced commit (w31-routine/500)", async () => {
    const unbalancedError = {
      message: "Transaction does not balance: residual 5 USD",
      source: { filename: "main.bean", lineno: 73 },
    };
    // Simulate live getErrors around Attempt 1 (0 -> 1) and Attempt 2 (1 -> 1):
    // re-running withPostWriteValidation on Attempt 2 would fabricate valid: true.
    const f = await fixture(writer(), [
      [],
      [unbalancedError],
      [unbalancedError],
      [unbalancedError],
    ]);
    f.state.unbalanced = true;
    f.state.commit = "65bf681b";
    try {
      const opts = { allow_invalid: true, requestId: "unbal-replay-1" };
      const first = await f.call(surface, unbalancedBatch, opts, true);
      const retry = await f.call(surface, unbalancedBatch, opts, true);

      expect(first.success).toBe(true);
      expect(retry.success).toBe(true);
      expect(f.write).toHaveBeenCalledTimes(1);
      expect(f.committed).toHaveLength(1);
      expect(retry.result).toEqual(first.result);

      const expectedValidation = {
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [
          {
            message: "Transaction does not balance: residual 5 USD",
            source: "main.bean:73",
            code: "E3001",
          },
        ],
        valid: false,
      };
      if (surface === "mcp") {
        expect(retry.result).toMatchObject({
          commit: "65bf681b",
          summary:
            "Added 1 entry to main.bean. 1 new bean-check error: Transaction does not balance: residual 5 USD (main.bean:73)",
          validation: expectedValidation,
        });
      } else {
        expect(retry.result).toMatchObject({
          commit: "65bf681b",
          ...expectedValidation,
        });
      }
      expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("refuses the same id with different entries and writes nothing more", async () => {
    const f = await fixture(writer());
    try {
      await f.call(surface, entries, { requestId: "rent-2" });
      const changed = await f.call(surface, entries.slice(1), {
        requestId: "rent-2",
      });

      expect(changed.success).toBe(false);
      expect(f.write).toHaveBeenCalledTimes(1);
      if (surface === "gql") {
        expect(refusalCode(changed)).toContain(
          "requestId was already used with a different write request",
        );
      } else {
        expect(refusalCode(changed)).toBe("VALIDATION_FAILED");
      }
    } finally {
      await f.close();
    }
  });

  // w31-routine/136: a preview answers as the commit it previews would.
  const preview = surface === "mcp" ? { dry_run: true } : { dryRun: true };

  it("refuses a preview of different entries under a committed id, as their commit is refused (w31-routine/136)", async () => {
    const f = await fixture(writer());
    try {
      await f.call(surface, entries, { requestId: "rent-4" });
      const previewed = await f.call(surface, entries.slice(1), {
        ...preview,
        requestId: "rent-4",
      });
      const committed = await f.call(surface, entries.slice(1), {
        requestId: "rent-4",
      });

      for (const outcome of [previewed, committed]) {
        expect(outcome.success).toBe(false);
        if (surface === "gql") {
          expect(refusalCode(outcome)).toContain(
            "requestId was already used with a different write request",
          );
        } else {
          expect(refusalCode(outcome)).toBe("VALIDATION_FAILED");
        }
      }
      expect(f.write).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });

  it("says a preview of the committed entries would replay them, not add them again (w31-routine/136)", async () => {
    const f = await fixture(writer());
    f.state.commit = "c0ffee1";
    try {
      await f.call(surface, entries, { requestId: "rent-5" });
      const previewed = await f.call(surface, entries, {
        ...preview,
        requestId: "rent-5",
      });

      expect(previewed.success).toBe(true);
      const result = previewed.result as Record<string, unknown>;
      expect(surface === "mcp" ? result.summary : result.message).toMatch(
        /^Would add nothing: this requestId already made this write in commit c0ffee1, so the commit returns that result/,
      );
      expect(result).toMatchObject({
        ...(surface === "mcp"
          ? { dry_run: true, wrote: [] }
          : { dryRun: true, valid: true }),
        preview: [],
        entryHashes: [],
      });
      expect(result).not.toHaveProperty("replayed");
      expect(result).not.toHaveProperty("commit");
      // No projection ran: the ledger saw only the first commit.
      expect(f.write).toHaveBeenCalledTimes(1);

      const retried = await f.call(surface, entries, { requestId: "rent-5" });
      expect(retried.success).toBe(true);
      expect(f.write).toHaveBeenCalledTimes(1);
      expect(f.committed).toHaveLength(entries.length);
    } finally {
      await f.close();
    }
  });

  it("answers a repeat during the first attempt with a retryable CONFLICT", async () => {
    const f = await fixture(writer());
    let release!: () => void;
    f.state.hold = new Promise<void>((resolve) => (release = resolve));
    try {
      const first = f.call(surface, entries, { requestId: "rent-3" });
      await new Promise((resolve) => setTimeout(resolve, 50));
      const repeat = await f.call(surface, entries, { requestId: "rent-3" });
      release();
      await first;

      expect(repeat.success).toBe(false);
      expect(f.write).toHaveBeenCalledTimes(1);
      if (surface === "gql") {
        expect(refusalCode(repeat)).toContain("still in progress");
      } else {
        expect(refusalCode(repeat)).toBe("CONFLICT");
      }
    } finally {
      release?.();
      await f.close();
    }
  });

  it("still commits, unprotected, when Redis is down", async () => {
    const f = await fixture(writer());
    fakeRedisIdempotencyState.down = true;
    try {
      expect((await f.call(surface, entries, { requestId: "x" })).success).toBe(
        true,
      );
      expect((await f.call(surface, entries, { requestId: "x" })).success).toBe(
        true,
      );
      expect(f.write).toHaveBeenCalledTimes(2);
    } finally {
      await f.close();
    }
  });

  it("refuses a whitespace-only requestId on preview and commit without touching Redis (w31-routine/044)", async () => {
    const f = await fixture(writer());
    try {
      for (const requestId of ["   ", "\t\n"]) {
        for (const dryRun of [true, false]) {
          const outcome = await f.call(surface, entries, {
            ...(dryRun
              ? surface === "mcp"
                ? { dry_run: true }
                : { dryRun: true }
              : {}),
            requestId,
          });
          expect(outcome.success).toBe(false);
          if (surface === "gql") {
            const gqlError = outcome.errors![0];
            expect(
              formatError(gqlError.toJSON(), gqlError).extensions,
            ).toMatchObject({
              code: "VALIDATION_FAILED",
              field: "requestId",
            });
          } else if (surface === "rest") {
            expect(outcome.result).toMatchObject({
              error: {
                code: "VALIDATION_FAILED",
                metadata: { field: "requestId" },
              },
            });
          } else {
            expect(outcome.full).toMatchObject({
              ok: false,
              error: {
                code: "VALIDATION_FAILED",
                message: expect.stringContaining("requestId"),
              },
            });
          }
        }
      }
      expect(f.write).not.toHaveBeenCalled();
      expect(f.committed).toHaveLength(0);
      expect(fakeRedisIdempotencyState.records.size).toBe(0);
    } finally {
      await f.close();
    }
  });
});

describe.each(["rest", "gql", "mcp"])(
  "empty entries via %s (w31-routine/048)",
  (surface) => {
    beforeEach(() => fakeRedisIdempotencyState.reset());
    let n = 0;

    it.each([false, true])(
      "refuses empty entries with BAD_USER_INPUT without touching Redis or upstream ledger (dryRun: %s)",
      async (dryRun) => {
        const f = await fixture({
          ...identity,
          userId: `usr_empty_entries_${surface}_${n++}`,
        });
        try {
          const outcome = await f.call(surface, [], {
            ...(dryRun
              ? surface === "mcp"
                ? { dry_run: true }
                : { dryRun: true }
              : {}),
            requestId: `empty-${surface}-${dryRun}`,
          });
          expect(outcome.success).toBe(false);
          expect(f.write).not.toHaveBeenCalled();
          expect(f.getBcioOptions).not.toHaveBeenCalled();
          expect(f.ledgerData.getErrors).not.toHaveBeenCalled();
          expect(f.committed).toEqual([]);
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
          } else if (surface === "gql") {
            const gqlError = outcome.errors![0];
            expect(formatError(gqlError.toJSON(), gqlError)).toMatchObject({
              message: "entries must contain at least one entry",
              extensions: {
                code: "BAD_USER_INPUT",
                field: "entries",
              },
            });
          } else {
            expect(outcome.full).toMatchObject({
              ok: false,
              error: {
                code: "BAD_USER_INPUT",
                message: "entries must contain at least one entry",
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

// w21/683 + w31-routine/092: w23-routine/219 set allowInvalid: true on every dryRun hop,
// disabling the missing-routed-file pre-write guard so refused writes created
// empty routed files and "chore: create file" commits before failing.
describe.each(["rest", "gql", "mcp"])(
  "missing routed file pre-write guard via %s (w21/683, w31-routine/092)",
  (surface) => {
    const routedTx: LedgerEntryInput[] = [
      {
        type: "transaction",
        entry: {
          date: "2099-01-15",
          flag: "*",
          narration: "Unbalanced routed write",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "10.00", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-5.00", currency: "USD" },
            },
          ],
        },
      },
    ];

    it("refuses unbalanced entries before creating a missing routed file", async () => {
      const f = await fixture();
      f.state.transactionFile = "qa-route/{year}.bean";
      f.state.missingFiles.add("qa-route/2099.bean");
      f.state.unbalanced = true;
      try {
        const outcome = await f.call(surface, routedTx);
        expect(outcome.success).toBe(false);
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);
        expect(f.write).toHaveBeenCalledTimes(1);
        expect(f.write.mock.calls[0]?.[2]).toMatchObject({
          dryRun: true,
          allowInvalid: false,
        });
        if (surface === "rest") {
          expect(outcome.result).toMatchObject({
            ok: false,
            error: { code: "UNBALANCED" },
          });
        } else if (surface === "gql") {
          const gqlError = outcome.errors![0];
          expect(
            formatError(gqlError.toJSON(), gqlError).extensions,
          ).toMatchObject({ code: "UNBALANCED" });
        } else {
          expect(outcome.full).toMatchObject({
            ok: false,
            error: { code: "UNBALANCED" },
          });
        }
      } finally {
        await f.close();
      }
    });

    it("refuses breaking entries before creating a missing routed file", async () => {
      const f = await fixture();
      f.state.transactionFile = "qa-route/{year}.bean";
      f.state.missingFiles.add("qa-route/2099.bean");
      f.state.wouldBreak = true;
      try {
        const outcome = await f.call(surface, routedTx);
        expect(outcome.success).toBe(false);
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);
        expect(f.write).toHaveBeenCalledTimes(1);
        expect(f.write.mock.calls[0]?.[2]).toMatchObject({
          dryRun: true,
          allowInvalid: false,
        });
        if (surface === "rest") {
          expect(outcome.result).toMatchObject({
            ok: false,
            error: { code: "VALIDATION_FAILED" },
          });
        } else if (surface === "gql") {
          const gqlError = outcome.errors![0];
          expect(
            formatError(gqlError.toJSON(), gqlError).extensions,
          ).toMatchObject({ code: "VALIDATION_FAILED" });
        } else {
          expect(outcome.full).toMatchObject({
            ok: false,
            error: { code: "VALIDATION_FAILED" },
          });
        }
      } finally {
        await f.close();
      }
    });

    it("keeps caller dry-run previews non-refusing on a missing routed file (w23-routine/219)", async () => {
      const f = await fixture();
      f.state.transactionFile = "qa-route/{year}.bean";
      f.state.missingFiles.add("qa-route/2099.bean");
      f.state.unbalanced = true;
      try {
        const outcome = await f.call(
          surface,
          routedTx,
          surface === "mcp" ? { dry_run: true } : { dryRun: true },
        );
        expect(outcome.success).toBe(true);
        expect(f.createFile).not.toHaveBeenCalled();
        expect(f.committed).toEqual([]);
        expect(f.write).toHaveBeenCalledTimes(1);
        expect(f.write.mock.calls[0]?.[2]).toMatchObject({
          dryRun: true,
          allowInvalid: true,
        });
        const body = outcome.result as Record<string, unknown>;
        expect(surface === "mcp" ? body.validation : body).toMatchObject({
          valid: false,
        });
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/570: when the target file ends inside unpopped pushtag/pushmeta
// scopes (2 pre-existing P0021/P0023 errors), the ledger isolates appended
// entries and returns the isolated preview text alongside the unchanged
// baseline error count and resolved post-isolation entryHashes on REST,
// GraphQL, and MCP alike.
describe.each(["rest", "gql", "mcp"])(
  "open push-scope isolation preview and commit via %s (w31-routine/570)",
  (surface) => {
    const isolatedPreviewText = [
      "popmeta qa_project:",
      "poptag #qa-20261214-work",
      '2026-12-13 * "qa-20261214-bulk" "untagged bulk add"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
      "pushtag #qa-20261214-work",
      'pushmeta qa_project: "alpha"',
      "",
    ].join("\n");
    const plainTx: LedgerEntryInput[] = [
      {
        type: "transaction",
        entry: {
          date: "2026-12-13",
          flag: "*",
          payee: "qa-20261214-bulk",
          narration: "untagged bulk add",
          postings: [
            {
              account: "Expenses:Food",
              units: { number: "5.00", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-5.00", currency: "USD" },
            },
          ],
        },
      },
    ];

    it("surfaces isolated pop/push preview and preserves pre-existing error counts across dry-run and commit", async () => {
      const f = await fixture();
      f.state.existingErrors = 2;
      f.state.previewOverride = [
        { path: "main.bean", text: isolatedPreviewText },
      ];
      try {
        const preview = await f.call(
          surface,
          plainTx,
          surface === "mcp" ? { dry_run: true } : { dryRun: true },
        );
        expect(preview.success).toBe(true);
        const previewBody = preview.result as Record<string, unknown>;
        expect(previewBody.preview).toEqual([
          { path: "main.bean", text: isolatedPreviewText },
        ]);
        expect(
          surface === "mcp" ? previewBody.validation : previewBody,
        ).toMatchObject({
          errorsBefore: 2,
          errorsAfter: 2,
          newErrors: [],
          valid: true,
        });
        expect(f.committed).toEqual([]);

        const commit = await f.call(surface, plainTx, {
          requestId: `push-scope-${surface}`,
        });
        expect(commit.success).toBe(true);
        const commitBody = commit.result as Record<string, unknown>;
        expect(commitBody.entryHashes).toEqual(["hash-0"]);
        expect(
          surface === "mcp" ? commitBody.validation : commitBody,
        ).toMatchObject({
          errorsBefore: 2,
          errorsAfter: 2,
          newErrors: [],
          valid: true,
        });
        expect(f.committed).toHaveLength(1);
      } finally {
        await f.close();
      }
    });
  },
);

/**
 * w31-routine/633: a write's preview and error list grow with its input. A
 * 1,000-entry preview was a 172 KB MCP result and a commit refused for 400
 * new errors 107 KB, past the limit at which a host cuts or refuses a tool
 * result before the agent reads its verdict. The MCP tool cuts the bulk to
 * 100 KB, verdict whole; REST and GraphQL return all of it.
 */
describe("a bulk addLedgerEntries result stays within 100 KB on MCP only", () => {
  const purchases = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      type: "transaction" as const,
      entry: {
        date: "2026-11-01",
        flag: "*",
        payee: `qa payee ${i}`,
        narration: `card purchase ${i}`,
        postings: [
          {
            account: "Expenses:Food",
            units: { number: "1.25", currency: "USD" },
          },
          {
            account: "Assets:Cash",
            units: { number: "-1.25", currency: "USD" },
          },
        ],
      },
    }));
  /** The ledger's preview of `count` card purchases, about 170 bytes each. */
  const previewOf = (count: number) =>
    Array.from(
      { length: count },
      (_, i) =>
        `2026-11-01 * "qa-20261222-payee ${i}" "qa-20261222 card purchase at the corner shop ${i}"\n` +
        `  Expenses:Food:Groceries  1.25 USD\n  Liabilities:CreditCard:Visa  -1.25 USD\n`,
    ).join("\n");
  const unknown = (account: string) =>
    `Invalid reference to unknown account '${account}'`;
  const unknownAccount = unknown("Expenses:Uncategorized");
  const lineOf = (i: number) => 3 + i * 4;
  const ledgerErrors = (count: number, message = unknownAccount) =>
    Array.from({ length: count }, (_, i) => ({
      message,
      source: { filename: "main.bean", lineno: lineOf(i) },
      code: "E1004",
    }));
  const named = (errors: ReturnType<typeof ledgerErrors>) =>
    errors
      .map(({ message, source }) => `${message} (main.bean:${source.lineno})`)
      .join("; ");
  const marker = /@@ cut at 100 KB: (\d+) of (\d+) lines shown @@$/;
  const linesOf = (text: string) => text.match(/\n/g)?.length ?? 0;

  /** The ledger previews `text` with `errors`, and refuses the commit for them. */
  function ledgerAnswers(
    f: Awaited<ReturnType<typeof fixture>>,
    text: string,
    errors: ReturnType<typeof ledgerErrors>,
  ) {
    f.write.mockImplementation(
      async (_owner: string, _name: string, body: { dryRun?: boolean }) => {
        if (body.dryRun !== true) {
          const refusal = `adding these entries would introduce ${errors.length} new bean-check errors: ${named(errors)}`;
          throw new FavaApiError(refusal, 400, {
            error: refusal,
            code: "NEW_LEDGER_ERRORS",
            details: { count: errors.length, detail: named(errors) },
          });
        }
        return {
          data: {
            success: true,
            data: {
              entry_hashes: [],
              included_files: [],
              preview: [{ path: "main.bean", text }],
              errors_before: 0,
              errors_after: errors.length,
              new_errors: errors,
            },
          },
        };
      },
    );
  }

  /** The MCP text block: within the ceiling, its last line the structured result. */
  function textBlock(mcp: { text?: string; full?: unknown }) {
    const text = mcp.text ?? "";
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(100_000);
    const lines = text.split("\n");
    expect(JSON.parse(lines[lines.length - 1])).toEqual(mcp.full);
    return lines;
  }

  it("cuts a 1,000-entry preview to 100 KB and keeps the verdict whole", async () => {
    const f = await fixture();
    const text = previewOf(1000);
    expect(Buffer.byteLength(text) / 1000).toBeGreaterThan(165);
    ledgerAnswers(f, text, []);
    const verdict = {
      errorsBefore: 0,
      errorsAfter: 0,
      newErrors: [],
      valid: true,
    };
    try {
      const batch = purchases(1000);
      for (const surface of ["rest", "gql"]) {
        const { success, result } = await f.call(surface, batch, {
          dryRun: true,
        });
        expect(success).toBe(true);
        expect(result).toMatchObject({
          preview: [{ path: "main.bean", text }],
          ...verdict,
        });
      }

      const mcp = await f.call("mcp", batch, { dry_run: true });
      expect(mcp.success).toBe(true);
      const [lead] = textBlock(mcp);
      const body = mcp.result as {
        summary: string;
        preview: { path: string; text: string }[];
        validation: unknown;
      };
      expect(body.validation).toEqual(verdict);
      const [file] = body.preview;
      expect(file.path).toBe("main.bean");
      const [cutMarker = "", shown, total] = marker.exec(file.text) ?? [];
      expect(Number(total)).toBe(linesOf(text));
      expect(Number(shown)).toBeGreaterThan(1000);
      expect(Number(shown)).toBeLessThan(Number(total));
      const kept = file.text.slice(0, -cutMarker.length);
      expect(text.startsWith(kept)).toBe(true);
      expect(kept.endsWith("\n")).toBe(true);
      expect(body.summary).toBe(
        `Would add 1000 entries. No new bean-check errors. Result cut at 100 KB: preview shows ${shown} of ${total} lines.`,
      );
      expect(lead).toBe(body.summary);
    } finally {
      await f.close();
    }
  });

  it("keeps the leading new errors of a 1,000-error preview before any entry text", async () => {
    const f = await fixture();
    const text = previewOf(1000);
    ledgerAnswers(f, text, ledgerErrors(1000));
    const whole = Array.from({ length: 1000 }, (_, i) => ({
      message: unknownAccount,
      source: `main.bean:${lineOf(i)}`,
      code: "E1004",
    }));
    try {
      const batch = purchases(1000);
      for (const surface of ["rest", "gql"]) {
        const { result } = await f.call(surface, batch, { dryRun: true });
        expect(result).toMatchObject({
          preview: [{ path: "main.bean", text }],
          errorsBefore: 0,
          errorsAfter: 1000,
          newErrors: whole,
          valid: false,
        });
      }

      const mcp = await f.call("mcp", batch, { dry_run: true });
      const [lead] = textBlock(mcp);
      const body = mcp.result as {
        summary: string;
        preview: { text: string }[];
        validation: { newErrors: unknown[] };
      };
      const kept = body.validation.newErrors.length;
      expect(kept).toBeGreaterThan(100);
      expect(kept).toBeLessThan(1000);
      expect(body.validation).toEqual({
        errorsBefore: 0,
        errorsAfter: 1000,
        newErrors: whole.slice(0, kept),
        valid: false,
      });
      // The errors fill the room first, so no entry text is left.
      const lines = linesOf(text);
      expect(body.preview).toEqual([
        {
          path: "main.bean",
          text: `@@ cut at 100 KB: 0 of ${lines} lines shown @@`,
        },
      ]);
      expect(body.summary).toBe(
        `Would add 1000 entries. 1000 new bean-check errors: ${unknownAccount} (main.bean:3). Result cut at 100 KB: newErrors lists ${kept} of 1000; preview shows 0 of ${lines} lines.`,
      );
      expect(lead).toBe(body.summary);
    } finally {
      await f.close();
    }
  });

  // 500 errors fit once the message stops repeating them; 1,000 longer ones
  // do not, and the hint says how many the result names.
  it.each([
    { count: 500, account: "Expenses:Uncategorized", all: true },
    {
      count: 1000,
      account: "Expenses:Uncategorized:Imported:CreditCard:Visa:Purchases",
      all: false,
    },
  ])(
    "bounds a commit refused for $count new errors (all named: $all)",
    async ({ count, account, all }) => {
      const f = await fixture();
      const errors = ledgerErrors(count, unknown(account));
      ledgerAnswers(f, "", errors);
      const whole = named(errors);
      try {
        const batch = purchases(count);
        const rest = await f.call("rest", batch);
        expect(rest.result).toMatchObject({
          ok: false,
          error: {
            code: "VALIDATION_FAILED",
            metadata: { field: "entries", newLedgerErrors: whole },
          },
        });
        const gql = await f.call("gql", batch);
        expect(
          (gql.errors?.[0]?.originalError as { metadata?: unknown } | undefined)
            ?.metadata,
        ).toMatchObject({ field: "entries", newLedgerErrors: whole });

        const mcp = await f.call("mcp", batch);
        expect(mcp.success).toBe(false);
        const [lead, hint] = textBlock(mcp);
        const { error } = mcp.full as {
          error: {
            code: string;
            message: string;
            hint: string;
            newLedgerErrors: string;
          };
        };
        expect(error.code).toBe("VALIDATION_FAILED");
        // The count and the first errors, then an ellipsis.
        const sentence = `Validation failed for entries: adding these entries would introduce ${count} new bean-check errors: `;
        expect(
          error.message.startsWith(
            `${sentence}${unknown(account)} (main.bean:3); `,
          ),
        ).toBe(true);
        expect(error.message.endsWith("; …")).toBe(true);
        expect(Buffer.byteLength(error.message)).toBeLessThanOrEqual(1000);
        expect(
          `${sentence}${whole}`.startsWith(error.message.slice(0, -"…".length)),
        ).toBe(true);
        const kept = error.newLedgerErrors.split("; ").length;
        if (all) {
          expect(error.newLedgerErrors).toBe(whole);
          expect(error.hint).toMatch(
            new RegExp(`newLedgerErrors names all ${count} new errors\\.$`),
          );
        } else {
          expect(kept).toBeGreaterThan(count / 2);
          expect(kept).toBeLessThan(count);
          expect(whole.startsWith(`${error.newLedgerErrors}; `)).toBe(true);
          expect(error.hint).toMatch(
            new RegExp(
              `newLedgerErrors names the first ${kept} of ${count} new errors\\.$`,
            ),
          );
        }
        expect(lead).toBe(`VALIDATION_FAILED: ${error.message}`);
        expect(hint).toBe(`Hint: ${error.hint}`);
        expect(f.committed).toEqual([]);
      } finally {
        await f.close();
      }
    },
  );

  it("returns a 200-entry preview whole", async () => {
    const f = await fixture();
    const text = previewOf(200);
    ledgerAnswers(f, text, []);
    try {
      const mcp = await f.call("mcp", purchases(200), { dry_run: true });
      const [lead] = textBlock(mcp);
      expect(mcp.result).toMatchObject({
        summary: "Would add 200 entries. No new bean-check errors.",
        preview: [{ path: "main.bean", text }],
      });
      expect(lead).toBe("Would add 200 entries. No new bean-check errors.");
    } finally {
      await f.close();
    }
  });
});
