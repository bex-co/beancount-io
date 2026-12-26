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
import {
  DirectiveAppendWorkflow,
  UNCLOSED_QUOTE_HINT,
} from "@/features/ledger/workflow/directive-append-workflow";
import {
  CONFIGURATION_LINE_HINT,
  MULTI_LINE_STRING_HINT,
  directiveHeaders,
} from "@/features/ledger/utils/directive-text";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import { fakeRedisIdempotencyState } from "@/foundation/redis/__tests__/fake-redis-idempotency";
import { clearRateLimitShadows } from "@/server/api/rate-limit";

jest.mock(
  "@/foundation/redis/redis-idempotency",
  () =>
    jest.requireActual("@/foundation/redis/__tests__/fake-redis-idempotency")
      .fakeRedisIdempotency,
);

/**
 * w2/m28:t005 — `appendLedgerText` on all three surfaces.
 *
 * The audit's agents wrote Beancount and had nowhere to put it: the
 * structured entry schema is 5 KB of contract, so they reached for
 * `editLedgerFiles` and appended to `main.bean` by hand, out of date order.
 * These run the real service against a fake ledger and assert what an agent
 * would observe — where the text lands, what a refusal says, and that a dry
 * run leaves the repository untouched.
 */

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};

const TXN = [
  '2026-02-05 * "Cafe" "Coffee"',
  "  Expenses:Food    4.50 USD",
  "  Assets:Cash     -4.50 USD",
].join("\n");

const EXISTING = [
  'option "title" "T"',
  "",
  '2026-01-05 * "Jan" ""',
  "  Expenses:Food   1.00 USD",
  "  Assets:Cash    -1.00 USD",
  "",
  '2026-03-05 * "Mar" ""',
  "  Expenses:Food   2.00 USD",
  "  Assets:Cash    -2.00 USD",
  "",
].join("\n");

// Every fixture is a fresh client of one process-wide limiter. Without a
// reset, the whole file's MCP commits as alice share a single minute's write
// budget, and whichever test runs past it is refused as RATE_LIMITED.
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
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

type BulkBody = { entries: { filename?: string }[] };

type Commit = {
  files: { operation: string; path: string; content?: string | null }[];
  message: string;
};

/** An error as the ledger service reports it, with or without a location. */
type Reported = {
  message: string;
  source?: { filename: string; lineno: number } | null;
};

async function fixture(caller = identity) {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const state = {
    files: new Map<string, string>([["main.bean", EXISTING]]),
    /** Errors the projected check reports for the overlaid ledger. */
    projectedErrors: [] as Reported[],
    /** Errors the ledger already has: the check with no overlay. */
    baselineErrors: [] as Reported[],
    /**
     * When set, both checks derive the errors from the files instead, with
     * the overlays applied: where an error is reported is under test (w31-routine/116).
     */
    errorsOf: undefined as
      | undefined
      | ((files: ReadonlyMap<string, string>) => {
          message: string;
          source: { filename: string; lineno: number };
        }[]),
    routeTransactionsTo: null as string | null,
    /** The ledger's `account_file` option (w31-routine/600). */
    routeAccountsTo: null as string | null,
    /** The ledger's `budget_file` option (w31-routine/151). */
    routeBudgetsTo: null as string | null,
    /** The ledger's `note_file` option (w31-routine/451). */
    routeNotesTo: null as string | null,
    /** The ledger's include closure; every fixture file unless narrowed. */
    sourceFiles: undefined as string[] | undefined,
    /** Opened accounts in the ledger, for custom "budget" checks (w31-routine/094). */
    accounts: [
      "Assets:Cash",
      "Expenses:Food:Coffee",
      "Expenses:Food:Groceries",
    ] as string[],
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
  };
  const commits: Commit[] = [];
  const getLedgerAccounts = jest.fn(async () =>
    envelope(Object.fromEntries(state.accounts.map((a) => [a, {}]))),
  );

  const changeLedgerFiles = jest.fn(async (_o, _n, body: Commit) => {
    commits.push(body);
    for (const file of body.files) {
      state.files.set(
        file.path,
        Buffer.from(file.content ?? "", "base64").toString("utf8"),
      );
    }
    return envelope(null);
  });
  const checkProjectedErrors = jest.fn(
    async (_o, _n, body: { files: { path: string; content: string }[] }) => {
      if (state.errorsOf) {
        const projected = new Map(state.files);
        for (const file of body.files) {
          projected.set(
            file.path,
            Buffer.from(file.content, "base64").toString("utf8"),
          );
        }
        return envelope(state.errorsOf(projected));
      }
      // No overlay is the baseline read; an overlay is the projection.
      return envelope(
        body.files.length === 0 ? state.baselineErrors : state.projectedErrors,
      );
    },
  );

  // The projected include closure: the narrowed closure when a test sets one
  // (a new file stays out of it), otherwise every file and overlay (w23-routine/062).
  const getProjectedSourceFiles = jest.fn(
    async (_o, _n, body: { files: { path: string }[] }) =>
      envelope(
        state.sourceFiles ?? [
          ...state.files.keys(),
          ...body.files.map((file) => file.path),
        ],
      ),
  );

  // The ledger's entry IDs, resolving each location only when that line
  // actually begins a directive in the projected file — matching
  // `POST /reports/entry-ids` (`resolveEntryIdsAtSources`), which returns
  // `null` for a `;` comment or blank line (w31-routine/498).
  const getProjectedEntryIds = jest.fn(
    async (
      _o,
      _n,
      body: {
        files: { path: string; content: string }[];
        locations: { path: string; line: number }[];
      },
    ) => {
      const byPath = new Map(
        body.files.map(({ path, content }) => [
          path,
          new Set(
            directiveHeaders(
              Buffer.from(content, "base64").toString("utf8"),
            ).map(({ line }) => line),
          ),
        ]),
      );
      return envelope({
        entry_hashes: body.locations.map(({ path, line }) =>
          byPath.get(path)?.has(line) ? `hash-${path}:${line}` : null,
        ),
      });
    },
  );

  // The typed path's write, previewed as the ledger service would answer one
  // that adds no errors; what it was asked to write is under test (w31-routine/151).
  const addBulkEntries = jest.fn(async (_o, _n, _body: BulkBody) =>
    envelope({
      entry_hashes: [],
      included_files: [],
      preview: [],
      errors_before: 0,
      errors_after: 0,
      new_errors: [],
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
            envelope({ permission: "write" }),
        },
      },
    }),
    getPublicApiClient: async () => ({
      entries: { addBulkEntries },
      repo: {
        repoGetAllCommits: async () => ({
          data: { success: true, data: [{ sha: "0".repeat(40) }] },
        }),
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
      reports: {
        getLedgerAccounts,
        getLedgerBcioOptions: async () =>
          envelope({
            default_file: "main.bean",
            transaction_file: state.routeTransactionsTo,
            account_file: state.routeAccountsTo,
            budget_file: state.routeBudgetsTo,
            note_file: state.routeNotesTo,
          }),
        checkProjectedErrors,
        getProjectedEntryIds,
        getProjectedSourceFiles,
        getLedgerSourceFiles: async () =>
          envelope(state.sourceFiles ?? [...state.files.keys()]),
      },
      ledgers: {
        getLedgerFile: async (_o: string, _n: string, q: { path: string }) =>
          envelope(
            state.files.has(q.path)
              ? {
                  path: q.path,
                  sha: `sha-${q.path}`,
                  content: state.files.get(q.path),
                }
              : null,
          ),
        getLedgerFilesContent: async (
          _o: string,
          _n: string,
          body: { files: string[] },
        ) =>
          // Missing files are absent from the result, not an error — that is
          // how the append tells a create from an update.
          envelope(
            body.files
              .filter((path) => state.files.has(path))
              .map((path) => ({
                path,
                sha: `sha-${path}`,
                content: state.files.get(path),
              })),
          ),
        changeLedgerFiles,
      },
    }),
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: caller.userId, ledger_username: "alice" }),
    },
  };
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      {} as never,
      models as never,
      {} as never,
      fava as never,
    ),
  );
  const service = new LedgerEntryService(
    createLedgerEntryWriter(fava as never),
    authorization,
    new DirectiveAppendWorkflow(
      new LedgerRepoService(fava as never, authorization),
      fava as never,
      { getUserApiClient: jest.fn() },
    ),
  );
  resolver = new LedgerEntryMutationResolver(service);
  const rest = await startV1TestServer(
    { services: { ledgerEntry: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      ledgerEntryService: service,
      services: {},
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "directive-text-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  type Args = {
    text: string;
    path?: string;
    dryRun?: boolean;
    // w23-routine/m9/t002: the twin spelling, sent only by the spelling tests.
    dry_run?: boolean;
    allowInvalid?: boolean;
    // w23-routine/m9/t003: the errors twin, likewise raw-only.
    allow_invalid?: boolean;
    requestId?: string;
  };
  return {
    state,
    commits,
    service,
    addBulkEntries,
    changeLedgerFiles,
    checkProjectedErrors,
    getProjectedEntryIds,
    getLedgerAccounts,
    call: async (
      surface: "rest" | "gql" | "mcp",
      args: Args,
      // The spelling tests send the flag untouched.
      raw = false,
    ) => {
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/directives/text`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(args),
          },
        );
        const body = await response.json();
        return response.status === 200
          ? { ok: true as const, data: body }
          : { ok: false as const, error: body.error };
      }
      if (surface === "gql") {
        const result = await graphql({
          schema,
          source: `mutation { appendLedgerText(ledgerId: "alice/main", text: ${JSON.stringify(args.text)}${args.path !== undefined ? `, path: ${JSON.stringify(args.path)}` : ""}${args.dryRun !== undefined ? `, dryRun: ${args.dryRun}` : ""}${args.dry_run !== undefined ? `, dry_run: ${args.dry_run}` : ""}${args.allowInvalid !== undefined ? `, allowInvalid: ${args.allowInvalid}` : ""}${args.allow_invalid !== undefined ? `, allow_invalid: ${args.allow_invalid}` : ""}${args.requestId !== undefined ? `, requestId: ${JSON.stringify(args.requestId)}` : ""}) { success message dryRun count wrote { path line } entryHashes diff { path diff } errorsBefore errorsAfter newErrors { message source } valid appendedUnsorted } }`,
          contextValue: {
            identity: caller,
            getCurrentIdentity: () => caller,
            platform: "web",
          },
        });
        if (result.errors)
          return { ok: false as const, error: result.errors[0] };
        const data = (result.data as Record<string, unknown>)
          .appendLedgerText as { newErrors: { source?: string | null }[] };
        return {
          ok: true as const,
          data: {
            ...data,
            // A null `source` is the other surfaces' absent one.
            newErrors: data.newErrors.map(({ source, ...error }) => ({
              ...error,
              ...(source != null && { source }),
            })),
          },
        };
      }
      const result = await client.callTool({
        name: "appendLedgerText",
        arguments: {
          text: args.text,
          ...(args.path !== undefined && { path: args.path }),
          ...(args.requestId && { requestId: args.requestId }),
          ...(raw
            ? {
                ...(args.dryRun !== undefined ? { dryRun: args.dryRun } : {}),
                ...(args.dry_run !== undefined
                  ? { dry_run: args.dry_run }
                  : {}),
              }
            : { ...(args.dryRun && { dry_run: true }) }),
          ...(raw
            ? {
                ...(args.allowInvalid !== undefined
                  ? { allowInvalid: args.allowInvalid }
                  : {}),
                ...(args.allow_invalid !== undefined
                  ? { allow_invalid: args.allow_invalid }
                  : {}),
              }
            : { ...(args.allowInvalid && { allowInvalid: true }) }),
        },
      });
      const structured = result.structuredContent as Record<string, never>;
      return result.isError
        ? { ok: false as const, error: structured.error }
        : { ok: true as const, data: structured.result };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

/** The refusal as each surface reports it: code, message, field, hint. */
function refusal(surface: "rest" | "gql" | "mcp", result: unknown) {
  const { ok, error } = result as { ok: boolean; error: never };
  expect(ok).toBe(false);
  if (surface === "gql") {
    const gqlError = error as {
      toJSON: () => { message: string };
    };
    const formatted = formatError(gqlError.toJSON(), gqlError as never);
    const extensions = (formatted.extensions ?? {}) as Record<string, unknown>;
    return {
      code: extensions.code,
      message: formatted.message,
      field: extensions.field,
      hint: extensions.hint,
    };
  }
  const { code, message, hint, metadata } = error as Record<string, never> & {
    metadata?: Record<string, unknown>;
  };
  return {
    code,
    message,
    field: metadata?.field,
    hint: hint ?? metadata?.hint,
  };
}

/** Each surface's own file update, which the append's refusals name (w31-routine/410). */
const FILE_UPDATE: Record<string, string> = {
  mcp: "MCP `updateLedgerFiles`",
  gql: "GraphQL `updateLedgerFile`",
  rest: "REST `PUT` on the file",
};
/** Each surface's own structured entry write (w31-routine/410). */
const STRUCTURED_ENTRIES: Record<string, string> = {
  mcp: "MCP `addLedgerEntries`",
  gql: "GraphQL `bulkEntries`",
  rest: "REST `POST /api-gateway/v1/ledgers/{owner}/{name}/entries`",
};
/** Each surface's own text append, which takes `path` (w31-routine/410). */
const TEXT_APPEND: Record<string, string> = {
  mcp: "MCP and GraphQL `appendLedgerText`",
  gql: "MCP and GraphQL `appendLedgerText`",
  rest: "REST `POST /api-gateway/v1/ledgers/{owner}/{name}/directives/text`",
};

describe("appending Beancount text through the real adapters", () => {
  it.each(["rest", "gql", "mcp"] as const)(
    "threads a directive into date order and reports where it landed via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const result = await f.call(surface, { text: TXN });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(data.count).toBe(1);
        expect(data.wrote).toEqual([{ path: "main.bean", line: 7 }]);
        // The reported line is where the directive actually is.
        expect(f.state.files.get("main.bean")!.split("\n")[6]).toBe(
          '2026-02-05 * "Cafe" "Coffee"',
        );
        // Its hash, located in the committed text (w23-routine/060).
        expect(data.entryHashes).toEqual(["hash-main.bean:7"]);
        const [, , located] = f.getProjectedEntryIds.mock.calls[0]!;
        expect(
          Buffer.from(located.files[0]!.content, "base64").toString("utf8"),
        ).toBe(f.state.files.get("main.bean"));
        expect(data.appendedUnsorted).toEqual([]);

        const dates = [
          ...f.state.files
            .get("main.bean")!
            .matchAll(/^(\d{4}-\d{2}-\d{2}) \*/gm),
        ].map((match) => match[1]);
        expect(dates).toEqual(["2026-01-05", "2026-02-05", "2026-03-05"]);
        expect(f.commits).toHaveLength(1);
        expect(f.commits[0].message).toBe("Add 1 directive to main.bean");
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/015: threaded by date into main.bean's own `pushtag`/`pushmeta`
  // scopes, the entries took a tag and metadata their text never had.
  it.each(["rest", "gql", "mcp"] as const)(
    "keeps appended entries out of the file's pushtag and pushmeta scopes via %s",
    async (surface) => {
      const txn = (date: string, payee: string, tag = "") =>
        [
          `${date} * "${payee}" "n"${tag}`,
          "  Expenses:Food   1.00 USD",
          "  Assets:Cash",
        ].join("\n");
      const scoped = [
        "pushtag #trip",
        txn("2026-09-02", "A"),
        "poptag #trip",
        "",
        txn("2026-09-03", "B", " #inline"),
        "",
        'pushmeta trip: "pm"',
        txn("2026-09-04", "C"),
        "popmeta trip:",
      ];
      const f = await fixture();
      f.state.files.set("main.bean", `${scoped.join("\n")}\n`);
      const text = `${txn("2026-09-01", "New 1")}\n\n${txn("2026-09-03", "New 3")}\n`;
      try {
        const dry = await f.call(surface, { text, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, never>) : {};
        const [{ diff }] = preview.diff as { path: string; diff: string }[];
        // The new entries come before the push lines, which stay where they were.
        expect(diff).not.toMatch(/^[+-](push|pop)/m);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const result = await f.call(surface, { text });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(data.appendedUnsorted).toEqual([]);
        const written = f.state.files.get("main.bean")!;
        expect(written).toBe(
          [
            txn("2026-09-01", "New 1"),
            "",
            ...scoped.slice(0, 6),
            txn("2026-09-03", "New 3"),
            "",
            ...scoped.slice(6),
            "",
          ].join("\n"),
        );
        const lines = written.split("\n");
        expect(
          (data.wrote as { line: number }[]).map(({ line }) => lines[line - 1]),
        ).toEqual(['2026-09-01 * "New 1" "n"', '2026-09-03 * "New 3" "n"']);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/572: indented top-level and syntax-recovered `pushtag`/`pushmeta`
  // scopes in the target file execute in Beancount and rustledger, so appends
  // must pop and re-push them at column 0 without false-triggering on metadata keys.
  it.each(["rest", "gql", "mcp"] as const)(
    "isolates appended entries from indented and syntax-recovered target scopes via %s (w31-routine/572)",
    async (surface) => {
      const txn = (date: string, payee: string, meta: string[] = []) =>
        [
          `${date} * "${payee}" "n"`,
          ...meta,
          "  Expenses:Food   1.00 USD",
          "  Assets:Cash    -1.00 USD",
        ].join("\n");
      const indentedTarget = [
        "  pushtag #qa-20261214-ind",
        '  pushmeta qa_ind: "beta"',
        "",
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
        "",
        "  popmeta qa_ind:",
        "  poptag #qa-20261214-ind",
        "",
      ].join("\n");
      const recoveredTarget = [
        "#TODO pushtag #recov-tag",
        '// pushmeta recov_meta: "beta"',
        "",
        txn("2026-01-05", "First", [
          '  pushtag: "decoy"',
          '  pushmeta: "decoy"',
        ]),
        "",
        txn("2026-01-25", "Last"),
        "",
        "// popmeta recov_meta:",
        "#TODO poptag #recov-tag",
        "",
      ].join("\n");
      const decoyOnlyTarget = [
        txn("2026-01-05", "First", ['  pushtag: "val"', '  pushmeta: "val"']),
        "",
        txn("2026-01-25", "Last"),
        "",
      ].join("\n");
      const mid = `${txn("2026-01-15", "Mid")}\n`;

      const f = await fixture();
      f.state.files.set("sub/indpush.bean", indentedTarget);
      f.state.files.set("sub/recovpush.bean", recoveredTarget);
      f.state.files.set("sub/decoys.bean", decoyOnlyTarget);
      try {
        // 1. Indented top-level scopes (dryRun preview + commit)
        const indDry = await f.call(surface, {
          text: mid,
          path: "sub/indpush.bean",
          dryRun: true,
        });
        expect(indDry.ok).toBe(true);
        const indPreview = indDry.ok
          ? (indDry.data as Record<string, never>)
          : {};
        const [{ diff: indDiff }] = indPreview.diff as {
          path: string;
          diff: string;
        }[];
        expect(indDiff).toContain(
          "+popmeta qa_ind:\n+poptag #qa-20261214-ind\n",
        );
        expect(indDiff).toContain(
          '+pushtag #qa-20261214-ind\n+pushmeta qa_ind: "beta"\n',
        );
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const indCommit = await f.call(surface, {
          text: mid,
          path: "sub/indpush.bean",
        });
        expect(indCommit.ok).toBe(true);
        const indData = indCommit.ok
          ? (indCommit.data as Record<string, never>)
          : {};
        const indWritten = f.state.files.get("sub/indpush.bean")!;
        expect(indWritten).toBe(
          [
            "  pushtag #qa-20261214-ind",
            '  pushmeta qa_ind: "beta"',
            "",
            txn("2026-01-05", "First"),
            "",
            "popmeta qa_ind:",
            "poptag #qa-20261214-ind",
            txn("2026-01-15", "Mid"),
            "pushtag #qa-20261214-ind",
            'pushmeta qa_ind: "beta"',
            "",
            txn("2026-01-25", "Last"),
            "",
            "  popmeta qa_ind:",
            "  poptag #qa-20261214-ind",
            "",
          ].join("\n"),
        );
        const [{ line: indLine }] = indData.wrote as { line: number }[];
        expect(indWritten.split("\n")[indLine - 1]).toBe(
          '2026-01-15 * "Mid" "n"',
        );
        expect(indData.entryHashes).toEqual([
          `hash-sub/indpush.bean:${indLine}`,
        ]);

        // 2. Syntax-recovered scopes (#TODO pushtag / // pushmeta)
        const recCommit = await f.call(surface, {
          text: mid,
          path: "sub/recovpush.bean",
        });
        expect(recCommit.ok).toBe(true);
        const recData = recCommit.ok
          ? (recCommit.data as Record<string, never>)
          : {};
        const recWritten = f.state.files.get("sub/recovpush.bean")!;
        expect(recWritten).toContain(
          [
            "popmeta recov_meta:",
            "poptag #recov-tag",
            txn("2026-01-15", "Mid"),
            "pushtag #recov-tag",
            'pushmeta recov_meta: "beta"',
          ].join("\n"),
        );
        const [{ line: recLine }] = recData.wrote as { line: number }[];
        expect(recWritten.split("\n")[recLine - 1]).toBe(
          '2026-01-15 * "Mid" "n"',
        );
        expect(recData.entryHashes).toEqual([
          `hash-sub/recovpush.bean:${recLine}`,
        ]);

        // 3. Decoy metadata keys only: no spurious pop/push emitted
        const decoyCommit = await f.call(surface, {
          text: mid,
          path: "sub/decoys.bean",
        });
        expect(decoyCommit.ok).toBe(true);
        const decoyWritten = f.state.files.get("sub/decoys.bean")!;
        expect(decoyWritten).not.toMatch(/^(push|pop)(tag|meta)/m);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/018: a note or document inside the text's own `pushtag` was stored
  // without the tag, though Beancount and the engine both give it one.
  it.each(["rest", "gql", "mcp"] as const)(
    "writes the text's pushed tag onto a note and a document via %s",
    async (surface) => {
      const text = [
        "pushtag #trip",
        '2026-02-10 note Assets:Cash "left a tip"',
        '2026-02-11 document Assets:Cash "receipt.pdf"',
        "poptag #trip",
      ].join("\n");
      const tagged = [
        '2026-02-10 note Assets:Cash "left a tip" #trip',
        '2026-02-11 document Assets:Cash "receipt.pdf" #trip',
      ];
      const f = await fixture();
      try {
        const dry = await f.call(surface, { text, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, never>) : {};
        const [{ diff }] = preview.diff as { path: string; diff: string }[];
        for (const line of tagged) expect(diff).toContain(`+${line}\n`);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const result = await f.call(surface, { text });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        const written = f.state.files.get("main.bean")!;
        expect(written).not.toMatch(/^(push|pop)tag/m);
        const lines = written.split("\n");
        expect(
          (data.wrote as { line: number }[]).map(({ line }) => lines[line - 1]),
        ).toEqual(tagged);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/029: a key pushed twice keeps a stack of values, as in Beancount.
  // The text was refused at its second `popmeta` on every surface.
  it.each(["rest", "gql", "mcp"] as const)(
    "writes a nested pushmeta's values onto the entries of each scope via %s",
    async (surface) => {
      const entry = (date: string, payee: string) => [
        `${date} * "${payee}" ""`,
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash    -1.00 USD",
      ];
      const text = [
        'pushmeta trip: "outer"',
        'pushmeta trip: "inner"',
        ...entry("2026-02-10", "T1A"),
        "popmeta trip:",
        ...entry("2026-02-11", "T1B"),
        "popmeta trip:",
      ].join("\n");
      const stored = [
        ['2026-02-10 * "T1A" ""', '  trip: "inner"'],
        ['2026-02-11 * "T1B" ""', '  trip: "outer"'],
      ];
      const f = await fixture();
      try {
        const dry = await f.call(surface, { text, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, never>) : {};
        const [{ diff }] = preview.diff as { path: string; diff: string }[];
        for (const [header, meta] of stored)
          expect(diff).toContain(`+${header}\n+${meta}\n`);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const result = await f.call(surface, { text });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        const written = f.state.files.get("main.bean")!;
        expect(written).not.toMatch(/^(push|pop)meta/m);
        const lines = written.split("\n");
        expect(
          (data.wrote as { line: number }[]).map(({ line }) =>
            lines.slice(line - 1, line + 1),
          ),
        ).toEqual(stored);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/370: Beancount gives a `pushmeta` to transactions alone, so a note or
  // an event inside the scope is stored without the key, as stock reads the
  // text as sent.
  it.each(["rest", "gql", "mcp"] as const)(
    "writes a pushmeta's key under the transaction alone via %s",
    async (surface) => {
      const text = [
        'pushmeta stmt: "2026-08"',
        '2026-02-10 * "LANDLORD" "rent"',
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash    -1.00 USD",
        '2026-02-10 note Assets:Cash "called the bank"',
        '2026-02-10 event "location" "Lisbon"',
        "popmeta stmt:",
      ].join("\n");
      const f = await fixture();
      try {
        const result = await f.call(surface, { text });
        expect(result.ok).toBe(true);
        const written = f.state.files.get("main.bean")!;
        expect(written).toContain(
          '2026-02-10 * "LANDLORD" "rent"\n  stmt: "2026-08"\n',
        );
        expect(written).toContain(
          '\n\n2026-02-10 note Assets:Cash "called the bank"\n\n2026-02-10 event "location" "Lisbon"\n\n',
        );
        expect(written.match(/stmt:/g)).toHaveLength(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses an unbalanced transaction with UNBALANCED via %s",
    async (surface) => {
      const f = await fixture();
      f.state.projectedErrors = [
        { message: "Transaction does not balance: residual 5 USD" },
      ];
      try {
        const result = await f.call(surface, { text: TXN });
        expect(result.ok).toBe(false);
        // Nothing reaches the repository when the projection is rejected.
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        expect(f.state.files.get("main.bean")).toBe(EXISTING);
      } finally {
        await f.close();
      }
    },
  );

  describe.each([
    ["with date routing", "txns/{date}.bean"],
    ["without routing", undefined],
  ])("a date that is not on the calendar, %s", (_label, route) => {
    it.each(["rest", "gql", "mcp"] as const)(
      "is refused as bad input and writes nothing via %s",
      async (surface) => {
        const f = await fixture();
        if (route) f.state.routeTransactionsTo = route;
        try {
          const result = await f.call(surface, {
            text: TXN.replace(/^\d{4}-\d{2}-\d{2}/, "2026-13-45"),
            dryRun: true,
          });
          expect(result.ok).toBe(false);
          const error = (result.ok === false ? result.error : {}) as {
            code?: string;
            message?: string;
            originalError?: { category?: string };
          };
          expect(error.code ?? error.originalError?.category).toBe(
            "BAD_USER_INPUT",
          );
          expect(error.message).toContain("2026-13-45");
          expect(error.message).not.toContain("Invalid time value");
          expect(f.checkProjectedErrors).not.toHaveBeenCalled();
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  });

  /** w4/m38: years 0001–0099 are real dates, not 1900s, on every surface. */
  describe("early-year dates", () => {
    const early = (date: string) => TXN.replace("2026-02-05", date);

    it.each(["rest", "gql", "mcp"] as const)(
      "routes and writes a 0099 directive once, after a non-writing dry run, via %s",
      async (surface) => {
        const f = await fixture();
        f.state.routeTransactionsTo = "txns/{year}/{date}.bean";
        try {
          const dry = await f.call(surface, {
            text: early("0099-08-11"),
            dryRun: true,
          });
          expect(dry.ok).toBe(true);
          const preview = dry.ok ? (dry.data as Record<string, never>) : {};
          expect((preview.diff as { path: string; diff: string }[])[0]).toEqual(
            {
              path: "txns/0099/0099-08-11.bean",
              diff: expect.stringContaining('+0099-08-11 * "Cafe" "Coffee"'),
            },
          );
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();

          const result = await f.call(surface, { text: early("0099-08-11") });
          expect(result.ok).toBe(true);
          const data = result.ok ? (result.data as Record<string, never>) : {};
          expect(data.wrote).toEqual([
            { path: "txns/0099/0099-08-11.bean", line: 1 },
          ]);
          expect(f.commits).toHaveLength(1);
          expect(
            f.state.files.get("txns/0099/0099-08-11.bean")!.split("\n")[0],
          ).toBe('0099-08-11 * "Cafe" "Coffee"');
        } finally {
          await f.close();
        }
      },
    );

    it.each(["rest", "gql", "mcp"] as const)(
      "still refuses year 0000 as bad input, writing nothing, via %s",
      async (surface) => {
        const f = await fixture();
        try {
          const result = await f.call(surface, { text: early("0000-08-11") });
          expect(result.ok).toBe(false);
          const error = (result.ok === false ? result.error : {}) as {
            code?: string;
            message?: string;
            originalError?: { category?: string };
          };
          expect(error.code ?? error.originalError?.category).toBe(
            "BAD_USER_INPUT",
          );
          expect(error.message).toContain("0000-08-11");
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  });

  it("names the UNBALANCED code and a hint on the MCP surface", async () => {
    const f = await fixture();
    f.state.projectedErrors = [
      { message: "Transaction does not balance: residual 5 USD" },
    ];
    try {
      const result = await f.call("mcp", { text: TXN });
      expect(result.ok).toBe(false);
      expect(result.ok === false && result.error).toMatchObject({
        code: "UNBALANCED",
        hint: expect.stringContaining("allowInvalid"),
      });
    } finally {
      await f.close();
    }
  });

  // w23-routine/077: MCP named the new errors only inside its message, while REST's
  // error.metadata and GraphQL's extensions carry them as newLedgerErrors.
  it("names the new errors in newLedgerErrors on MCP, as on REST", async () => {
    const f = await fixture();
    f.state.projectedErrors = [
      { message: "Balance failed for Assets:Cash: expected 5 USD, got 0 USD" },
    ];
    try {
      const rest = await f.call("rest", { text: TXN });
      const mcp = await f.call("mcp", { text: TXN });
      const named = "Balance failed for Assets:Cash: expected 5 USD, got 0 USD";
      expect(rest.ok === false && rest.error).toMatchObject({
        code: "VALIDATION_FAILED",
        metadata: { newLedgerErrors: named },
      });
      expect(mcp.ok === false && mcp.error).toMatchObject({
        code: "VALIDATION_FAILED",
        newLedgerErrors: named,
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it.each(["rest", "gql", "mcp"] as const)(
    "commits an invalid directive when allowInvalid says so via %s",
    async (surface) => {
      const f = await fixture();
      f.state.projectedErrors = [
        { message: "Transaction does not balance: residual 5 USD" },
      ];
      try {
        const result = await f.call(surface, { text: TXN, allowInvalid: true });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        // MCP carries bean-check's verdict under the m26 write outcome;
        // REST and GraphQL return the service's own field.
        expect(
          (data.validation as { newErrors: unknown[] })?.newErrors ??
            data.newErrors,
        ).toHaveLength(1);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/m9/t003: the allow_invalid twin records like allowInvalid.
  it.each(["rest", "gql", "mcp"] as const)(
    "commits an invalid directive under the allow_invalid twin via %s",
    async (surface) => {
      const f = await fixture();
      f.state.projectedErrors = [
        { message: "Transaction does not balance: residual 5 USD" },
      ];
      try {
        const result = await f.call(
          surface,
          { text: TXN, allow_invalid: true },
          true,
        );
        expect(result.ok).toBe(true);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses one true and one false errors flag via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const result = await f.call(
          surface,
          { text: TXN, allowInvalid: false, allow_invalid: true },
          true,
        );
        expect(result.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "previews without committing under dryRun via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const result = await f.call(surface, { text: TXN, dryRun: true });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(data.dryRun ?? data.dry_run).toBe(true);
        expect((data.diff as { path: string; diff: string }[])[0].path).toBe(
          "main.bean",
        );
        expect(
          (data.diff as { path: string; diff: string }[])[0].diff,
        ).toContain('+2026-02-05 * "Cafe" "Coffee"');
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        expect(f.state.files.get("main.bean")).toBe(EXISTING);
        expect(data.entryHashes).toEqual([]);
        expect(f.getProjectedEntryIds).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/361: a ledger file past 10,000 lines previewed only
  // `@@ too large to preview @@`, hiding where the entry would land.
  it.each(["rest", "gql", "mcp"] as const)(
    "previews where an entry lands in a file past 10,000 lines via %s",
    async (surface) => {
      const f = await fixture();
      const filler = Array.from(
        { length: 10_000 },
        (_, i) => `; filler ${i + 1}\n`,
      ).join("");
      f.state.files.set("main.bean", EXISTING + filler);
      try {
        const result = await f.call(surface, { text: TXN, dryRun: true });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(data.diff).toEqual([
          {
            path: "main.bean",
            diff:
              "--- a/main.bean\n+++ b/main.bean\n" +
              "@@ -4,6 +4,10 @@\n" +
              "   Expenses:Food   1.00 USD\n" +
              "   Assets:Cash    -1.00 USD\n" +
              " \n" +
              '+2026-02-05 * "Cafe" "Coffee"\n' +
              "+  Expenses:Food    4.50 USD\n" +
              "+  Assets:Cash     -4.50 USD\n" +
              "+\n" +
              ' 2026-03-05 * "Mar" ""\n' +
              "   Expenses:Food   2.00 USD\n" +
              "   Assets:Cash    -2.00 USD\n",
          },
        ]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/m9/t002: each surface accepts the other's spelling as a twin
  // that previews without writing.
  it.each(["rest", "gql", "mcp"] as const)(
    "accepts the other surface's preview spelling via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const twin = surface === "mcp" ? { dryRun: true } : { dry_run: true };
        const result = await f.call(surface, { text: TXN, ...twin }, true);
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(data.dryRun ?? data.dry_run).toBe(true);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        expect(f.state.files.get("main.bean")).toBe(EXISTING);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses one true and one false preview flag via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const result = await f.call(
          surface,
          { text: TXN, dry_run: true, dryRun: false },
          true,
        );
        expect(result.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "previews a write that would break the ledger, with its new errors, via %s",
    async (surface) => {
      const f = await fixture();
      f.state.projectedErrors = [
        { message: "Account Expenses:Food was never opened" },
      ];
      try {
        const result = await f.call(surface, { text: TXN, dryRun: true });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(data.dryRun ?? data.dry_run).toBe(true);
        expect(
          (data.diff as { path: string; diff: string }[])[0].diff,
        ).toContain('+2026-02-05 * "Cafe" "Coffee"');
        const newErrors =
          (data.validation as { newErrors: { message: string }[] })
            ?.newErrors ?? (data.newErrors as { message: string }[]);
        expect(newErrors).toEqual([
          expect.objectContaining({
            message: expect.stringContaining("never opened"),
          }),
        ]);
        // The explicit verdict (w23-routine/219), on every surface.
        const valid =
          (data.validation as { valid?: boolean } | undefined)?.valid ??
          (data as { valid?: boolean }).valid;
        expect(valid).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        expect(f.state.files.get("main.bean")).toBe(EXISTING);

        // The same call without the preview is still refused.
        const commit = await f.call(surface, { text: TXN });
        expect(commit.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses text that is not Beancount directives via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const result = await f.call(surface, {
          text: "Sure! Here are the transactions you asked for:",
        });
        expect(result.ok).toBe(false);
        expect(f.checkProjectedErrors).not.toHaveBeenCalled();
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/018: ledger configuration is not an entry to append.
  // w31-routine/559: indented configuration and stack directives after a valid
  // directive must be refused identically across all surfaces, while valid
  // metadata keys with the same names pass.
  // w31-routine/566: trailing syntax-recovered configuration and stack
  // statements on dated header or indented posting/metadata lines must also be
  // refused identically across all surfaces.
  describe.each(["rest", "gql", "mcp"] as const)(
    "refuses ledger configuration via %s",
    (surface) => {
      it.each([
        'option "operating_currency" "EUR"',
        'plugin "beancount.plugins.auto_accounts"',
        'include "other.bean"',
        '2026-08-30 open Assets:QaProbe\n  option "documents" "qa-docs"',
        '2026-08-30 open Assets:QaProbe\n  option"documents""qa-docs"',
        '2026-08-30 open Assets:QaProbe\n  plugin "beancount.plugins.auto_accounts"',
        '2026-08-30 open Assets:QaProbe\n\n  include "qa-nonexistent.bean"',
        '2026-08-30 * "Cafe" option "operating_currency" "EUR"\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD',
        '2026-08-30 * "Cafe"\n  Expenses:Food  5.00 USD option "operating_currency" "EUR"\n  Assets:Cash  -5.00 USD',
        '2026-08-30 * "Cafe"\n  Expenses:Food  5.00 USD plugin "beancount.plugins.auto_accounts"\n  Assets:Cash  -5.00 USD',
        '2026-08-30 * "Cafe"\n  ref: "x" include "other.bean"\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD',
      ])("%s, previewed or not, before any check or write", async (text) => {
        const f = await fixture();
        try {
          for (const dryRun of [true, false]) {
            const result = await f.call(surface, { text, dryRun });
            expect(result.ok).toBe(false);
            expect(JSON.stringify(result.error)).toContain(
              "configures the ledger",
            );
          }
          expect(f.checkProjectedErrors).not.toHaveBeenCalled();
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      });

      it.each([
        "2026-08-30 open Assets:QaProbe\n  pushtag #leaked",
        '2026-08-30 open Assets:QaProbe\n  pushmeta trip: "Lisbon"',
        '2026-08-30 * "Cafe" pushtag #leaked\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD',
        '2026-08-30 * "Cafe"\n  ref: "x" pushmeta trip: "Lisbon"\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD',
      ])(
        "refuses indented or trailing stack statement %p before any check or write",
        async (text) => {
          const f = await fixture();
          try {
            for (const dryRun of [true, false]) {
              const result = await f.call(surface, { text, dryRun });
              expect(result.ok).toBe(false);
              expect(JSON.stringify(result.error)).toContain(
                "must start at column zero",
              );
            }
            expect(f.checkProjectedErrors).not.toHaveBeenCalled();
            expect(f.changeLedgerFiles).not.toHaveBeenCalled();
          } finally {
            await f.close();
          }
        },
      );

      it("still accepts metadata keys, strings, comments, tags, and accounts naming configuration or stack keywords", async () => {
        const f = await fixture();
        try {
          const text = [
            '2026-08-30 * "option \\"x\\"" "include \\"y\\"" #option ^include ; option "operating_currency" "EUR"',
            '  option: "val"',
            '  plugin: "val"',
            '  include: "val"',
            '  pushtag: "val"',
            '  pushmeta_x: "val"',
            '  Expenses:Option:Fee    1.00 USD ; plugin "beancount.plugins.auto_accounts"',
            "  Expenses:Stock-option  1.00 USD",
            "  Assets:Cash           -2.00 USD",
          ].join("\n");
          const result = await f.call(surface, { text, dryRun: true });
          expect(result.ok).toBe(true);
        } finally {
          await f.close();
        }
      });

      // w31-routine/577: trailing, indented, and post-multiline-string dated
      // directives recover under their own date and kind in stock Beancount
      // and the hosted engine, bypassing date routing and budget checks unless
      // refused upfront identically on REST, GraphQL, and MCP.
      it.each([
        '2026-08-25 note Assets:Cash "ok" 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
        '2026-08-25 note Assets:Cash "ok" 2026-08-26custom "budget" Expenses:Never "monthly" 100.00 USD',
        '2026-08-25 note Assets:Cash "ok" 2026-08-26* "Hidden"',
        '2026-08-25 note Assets:Cash "ok"\n  2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
        '2026-08-25 note Assets:Cash "ok"\n  2026-08-26 * "Hidden"\n    Assets:Cash 1 USD\n    Income:Salary -1 USD',
        '2026-08-25 note Assets:Cash "first\n  second" 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      ])(
        "refuses embedded syntax-recovered dated directive %p on dryRun, commit, and allowInvalid before any check or write (w31-routine/577)",
        async (text) => {
          const f = await fixture();
          try {
            for (const opts of [
              { dryRun: true },
              { dryRun: false },
              { dryRun: false, allowInvalid: true },
            ]) {
              const refused = refusal(
                surface,
                await f.call(surface, { text, ...opts }),
              );
              expect(refused.code).toBe("BAD_USER_INPUT");
              expect(refused.message).toContain(
                "must start on its own line at column zero",
              );
              if (surface !== "mcp") {
                expect(refused.field).toBe("text");
              }
            }
            expect(f.checkProjectedErrors).not.toHaveBeenCalled();
            expect(f.getLedgerAccounts).not.toHaveBeenCalled();
            expect(f.changeLedgerFiles).not.toHaveBeenCalled();
          } finally {
            await f.close();
          }
        },
      );

      it("still accepts metadata dates, pushmeta dates, cost spec dates, custom date values, and dates in strings or comments (w31-routine/577)", async () => {
        const f = await fixture();
        try {
          const text = [
            "pushmeta settled: 2026-08-26",
            '2026-08-25 * "Buy" "see 2026-08-26 * item" ; 2026-08-26 * todo',
            "  settled: 2026-08-26",
            "  Assets:Stock  1 HOOL {100 USD, 2026-08-26}",
            "  Assets:Cash  -100 USD",
            "popmeta settled:",
            "",
            '2026-08-25 custom "x" 2026-08-26 "ok"',
          ].join("\n");
          const result = await f.call(surface, { text, dryRun: true });
          expect(result.ok).toBe(true);
        } finally {
          await f.close();
        }
      });
    },
  );

  it("refuses more than fifty directives in one call", async () => {
    const f = await fixture();
    try {
      const many = Array.from({ length: 51 }, (_, i) =>
        TXN.replace(
          "2026-02-05",
          `2026-02-${String((i % 28) + 1).padStart(2, "0")}`,
        ),
      ).join("\n\n");
      const result = await f.call("mcp", { text: many });
      expect(result.ok).toBe(false);
      expect(result.ok === false && result.error).toMatchObject({
        code: "BAD_USER_INPUT",
        message: expect.stringContaining("at most 50"),
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("routes a transaction to the file the ledger's own options assign it", async () => {
    const f = await fixture();
    f.state.routeTransactionsTo = "txns/{year}.bean";
    try {
      const result = await f.call("mcp", { text: TXN });
      expect(result.ok).toBe(true);
      expect(f.commits[0].files[0]).toMatchObject({
        operation: "create",
        path: "txns/2026.bean",
      });
      expect(f.commits[0].message).toBe("Add 1 directive to txns/2026.bean");
    } finally {
      await f.close();
    }
  });

  // w23-routine/035: an explicit path outside the include closure committed an entry
  // no read would ever show.
  it.each(["rest", "gql", "mcp"] as const)(
    "refuses an explicit path the ledger does not load on %s",
    async (surface) => {
      const f = await fixture();
      f.state.files.set("2026/03.bean", "");
      f.state.files.set("notes.txt", "");
      f.state.sourceFiles = ["main.bean", "2026/02.bean"];
      try {
        for (const path of ["2026/03.bean", "qa-new.bean", "notes.txt"]) {
          for (const dryRun of [true, false]) {
            const result = await f.call(surface, { text: TXN, path, dryRun });
            expect(result.ok).toBe(false);
            expect(JSON.stringify(result.ok ? null : result.error)).toContain(
              `${path} is not included by the ledger`,
            );
          }
        }
        expect(f.commits).toEqual([]);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/284: this refusal leads with the path unquoted, so a path of short
  // words came back whole in a 2,005-character message.
  it.each(["rest", "gql", "mcp"] as const)(
    "refuses a path of short words the ledger does not load, quoting it bounded, on %s",
    async (surface) => {
      const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
      const f = await fixture();
      f.state.sourceFiles = ["main.bean"];
      try {
        const result = await f.call(surface, {
          text: TXN,
          path: `${words}.bean`,
          dryRun: true,
        });
        expect(result.ok).toBe(false);
        const error = JSON.stringify(result.ok ? null : result.error);
        expect(error).toContain(
          `${words.slice(0, 120)}… is not included by the ledger`,
        );
        expect(error).not.toContain("w399");
        expect(f.commits).toEqual([]);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "still writes to an included file in a subdirectory on %s",
    async (surface) => {
      const f = await fixture();
      f.state.files.set("2026/02.bean", "");
      f.state.sourceFiles = ["main.bean", "2026/02.bean"];
      try {
        const result = await f.call(surface, {
          text: TXN,
          path: "2026/02.bean",
        });
        expect(result.ok).toBe(true);
        expect(f.commits[0].files[0]).toMatchObject({ path: "2026/02.bean" });
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/062: a routed write to a year file nothing included committed an
  // entry no report loaded, and said it added no bean-check errors.
  it.each(["rest", "gql", "mcp"] as const)(
    "includes a routed file the ledger does not load, in the same commit, on %s",
    async (surface) => {
      const f = await fixture();
      f.state.routeTransactionsTo = "txns/{year}.bean";
      f.state.sourceFiles = ["main.bean"];
      try {
        const result = await f.call(surface, { text: TXN });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(JSON.stringify(data)).toContain(
          "Added 1 directive to txns/2026.bean; main.bean now includes txns/2026.bean",
        );
        expect(f.commits).toHaveLength(1);
        expect(f.commits[0].files.map(({ path }) => path)).toEqual([
          "txns/2026.bean",
          "main.bean",
        ]);
        expect(f.state.files.get("main.bean")).toBe(
          `${EXISTING.trimEnd()}\ninclude "txns/2026.bean"\n`,
        );
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/151: a budget is a `custom "budget"` directive, and `budget_file`
  // routes one. The text path read every `custom` as "Custom" and wrote the
  // budget to `default_file`, while addLedgerEntries sent the same budget to
  // the budget file.
  describe("budget_file", () => {
    const BUDGET =
      '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 400.00 USD';

    it.each(["rest", "gql", "mcp"] as const)(
      'routes a custom "budget" to the budget file, including it, on preview and commit via %s',
      async (surface) => {
        const f = await fixture();
        f.state.routeBudgetsTo = "budgets.bean";
        f.state.sourceFiles = ["main.bean"];
        try {
          const dry = await f.call(surface, { text: BUDGET, dryRun: true });
          expect(dry.ok).toBe(true);
          const preview = dry.ok ? (dry.data as Record<string, never>) : {};
          expect(JSON.stringify(preview)).toContain(
            "Would add 1 directive to budgets.bean; main.bean would include budgets.bean",
          );
          const diffs = preview.diff as { path: string; diff: string }[];
          expect(diffs.map(({ path }) => path)).toEqual([
            "budgets.bean",
            "main.bean",
          ]);
          expect(diffs[0].diff).toContain(`+${BUDGET}`);
          expect(diffs[1].diff).not.toContain("custom");
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();

          const result = await f.call(surface, { text: BUDGET });
          expect(result.ok).toBe(true);
          const data = result.ok ? (result.data as Record<string, never>) : {};
          expect(JSON.stringify(data)).toContain(
            "Added 1 directive to budgets.bean; main.bean now includes budgets.bean",
          );
          expect(data.wrote).toEqual([{ path: "budgets.bean", line: 1 }]);
          expect(f.commits).toHaveLength(1);
          expect(f.commits[0].files.map(({ path }) => path)).toEqual([
            "budgets.bean",
            "main.bean",
          ]);
          expect(f.state.files.get("budgets.bean")).toBe(`${BUDGET}\n`);
          expect(f.state.files.get("main.bean")).toBe(
            `${EXISTING.trimEnd()}\ninclude "budgets.bean"\n`,
          );
        } finally {
          await f.close();
        }
      },
    );

    it("picks the file addLedgerEntries picks for the same budget", async () => {
      const f = await fixture();
      f.state.routeBudgetsTo = "budgets/{year}.bean";
      try {
        await f.service.addBulkEntries(
          identity,
          "alice",
          "main",
          [
            {
              type: "budget",
              entry: {
                date: "2026-09-01",
                account: "Expenses:Food:Groceries",
                interval: "monthly",
                amount: { number: "400.00", currency: "USD" },
              },
            },
          ] as never,
          "web",
          false,
          true,
        );
        const [, , typed] = f.addBulkEntries.mock.calls[0]!;
        expect(typed.entries[0].filename).toBe("budgets/2026.bean");

        const result = await f.call("mcp", { text: BUDGET, dryRun: true });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(
          (data.diff as { path: string }[]).map(({ path }) => path),
        ).toEqual(["budgets/2026.bean"]);
      } finally {
        await f.close();
      }
    });

    it.each(["rest", "gql", "mcp"] as const)(
      "keeps every other custom directive in default_file via %s",
      async (surface) => {
        const f = await fixture();
        f.state.routeBudgetsTo = "budgets.bean";
        try {
          const result = await f.call(surface, {
            text: '2026-09-01 custom "other" "budget" Expenses:Food:Groceries',
          });
          expect(result.ok).toBe(true);
          expect(f.commits).toHaveLength(1);
          expect(f.commits[0].files.map(({ path }) => path)).toEqual([
            "main.bean",
          ]);
          expect(f.state.files.has("budgets.bean")).toBe(false);
        } finally {
          await f.close();
        }
      },
    );
  });

  // w31-routine/152: Beancount reads a routing option's `./txns/{year}.bean` as
  // `txns/{year}.bean`. Used as written, the `./` failed the repository path
  // check, which named the call's `paths[0]` though no caller sent a path.
  describe("a routing option written with a leading ./", () => {
    it.each(["rest", "gql", "mcp"] as const)(
      "routes to the file Beancount reads, including it, on preview and commit via %s",
      async (surface) => {
        const f = await fixture();
        f.state.routeTransactionsTo = "./txns/{year}.bean";
        f.state.sourceFiles = ["main.bean"];
        try {
          const dry = await f.call(surface, { text: TXN, dryRun: true });
          expect(dry.ok).toBe(true);
          const preview = dry.ok ? (dry.data as Record<string, never>) : {};
          expect(JSON.stringify(preview)).toContain(
            "Would add 1 directive to txns/2026.bean; main.bean would include txns/2026.bean",
          );
          expect(
            (preview.diff as { path: string }[]).map(({ path }) => path),
          ).toEqual(["txns/2026.bean", "main.bean"]);
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();

          const result = await f.call(surface, { text: TXN });
          expect(result.ok).toBe(true);
          const data = result.ok ? (result.data as Record<string, never>) : {};
          expect(data.wrote).toEqual([{ path: "txns/2026.bean", line: 1 }]);
          expect(f.commits).toHaveLength(1);
          expect(f.commits[0].files).toEqual([
            expect.objectContaining({
              operation: "create",
              path: "txns/2026.bean",
            }),
            expect.objectContaining({ operation: "update", path: "main.bean" }),
          ]);
          expect(f.state.files.get("main.bean")).toBe(
            `${EXISTING.trimEnd()}\ninclude "txns/2026.bean"\n`,
          );
          expect([...f.state.files.keys()]).not.toContain("./txns/2026.bean");
        } finally {
          await f.close();
        }
      },
    );

    it.each(["rest", "gql", "mcp"] as const)(
      "updates an existing txns/2026.bean in place, adding no second include, via %s",
      async (surface) => {
        const f = await fixture();
        const included = `${EXISTING.trimEnd()}\ninclude "./txns/2026.bean"\n`;
        f.state.files.set("main.bean", included);
        f.state.files.set("txns/2026.bean", "");
        f.state.routeTransactionsTo = "./txns/{year}.bean";
        f.state.sourceFiles = ["main.bean", "txns/2026.bean"];
        try {
          const dry = await f.call(surface, { text: TXN, dryRun: true });
          expect(dry.ok).toBe(true);
          const preview = dry.ok ? (dry.data as Record<string, never>) : {};
          expect(
            (preview.diff as { path: string }[]).map(({ path }) => path),
          ).toEqual(["txns/2026.bean"]);

          const result = await f.call(surface, { text: TXN });
          expect(result.ok).toBe(true);
          expect(f.commits).toHaveLength(1);
          expect(f.commits[0].files).toEqual([
            expect.objectContaining({
              operation: "update",
              path: "txns/2026.bean",
            }),
          ]);
          expect(f.state.files.get("main.bean")).toBe(included);
          expect(f.state.files.get("txns/2026.bean")!.split("\n")[0]).toBe(
            '2026-02-05 * "Cafe" "Coffee"',
          );
        } finally {
          await f.close();
        }
      },
    );

    it.each(["rest", "gql", "mcp"] as const)(
      "refuses an option that leads outside the ledger, naming the option and no argument, via %s",
      async (surface) => {
        const f = await fixture();
        f.state.routeTransactionsTo = "../x.bean";
        try {
          for (const dryRun of [true, false]) {
            const refused = refusal(
              surface,
              await f.call(surface, { text: TXN, dryRun }),
            );
            expect(refused.code).toBe("BAD_USER_INPUT");
            expect(refused.message).toBe(
              'The ledger\'s `transaction_file` option routes this entry to "../x.bean", which is outside the ledger',
            );
            expect(refused.field).toBeUndefined();
            expect(refused.hint).toContain(
              'custom "beancountio-option" "transaction_file"',
            );
            expect(refused.hint).not.toContain("named argument");
            // w31-routine/410: the append it offers is this surface's own. It named
            // `appendLedgerText` alone, which REST has no operation called.
            expect(refused.hint).toContain(TEXT_APPEND[surface]);
          }
          expect(f.checkProjectedErrors).not.toHaveBeenCalled();
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("still writes where an explicit path says, whatever the option holds", async () => {
      const f = await fixture();
      f.state.routeTransactionsTo = "../x.bean";
      try {
        const result = await f.call("rest", { text: TXN, path: "main.bean" });
        expect(result.ok).toBe(true);
        expect(f.commits[0].files[0]).toMatchObject({ path: "main.bean" });
      } finally {
        await f.close();
      }
    });
  });

  // w31-routine/451: a routed file the write creates must take a name every
  // checkout can store. Only the commit's create checked that, so a preview of
  // `<year>` written for `{year}` was valid, its commit was refused, and the
  // refusal named `operations[0].path`, which no caller sent.
  describe("a routing option naming a new file with an unportable path", () => {
    const NOTE = '2026-08-30 note Assets:Cash "routed note"\n';
    const cases = [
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
    ] as const;

    describe.each(cases)("%j", (option, routed, message) => {
      it.each(["rest", "gql", "mcp"] as const)(
        "is refused on preview and commit, naming the option and no argument, via %s",
        async (surface) => {
          const f = await fixture();
          f.state.routeNotesTo = option;
          try {
            for (const dryRun of [true, false]) {
              const refused = refusal(
                surface,
                await f.call(surface, { text: NOTE, dryRun }),
              );
              expect(refused.code).toBe("BAD_USER_INPUT");
              expect(refused.message).toBe(message);
              expect(refused.field).toBeUndefined();
              expect(refused.hint).toContain(
                'custom "beancountio-option" "note_file"',
              );
              expect(refused.hint).toContain("{year}");
              expect(refused.hint).not.toContain("named argument");
              expect(refused.hint).toContain(TEXT_APPEND[surface]);
            }
            expect(f.checkProjectedErrors).not.toHaveBeenCalled();
            expect(f.changeLedgerFiles).not.toHaveBeenCalled();
            expect([...f.state.files.keys()]).toEqual(["main.bean"]);
          } finally {
            await f.close();
          }
        },
      );

      // An existing file keeps any name (w23-routine/054).
      it.each(["rest", "gql", "mcp"] as const)(
        "still writes to an existing file of that name via %s",
        async (surface) => {
          const f = await fixture();
          f.state.routeNotesTo = option;
          f.state.files.set(routed, "");
          try {
            const dry = await f.call(surface, { text: NOTE, dryRun: true });
            expect(dry.ok).toBe(true);
            const result = await f.call(surface, { text: NOTE });
            expect(result.ok).toBe(true);
            expect(f.commits).toHaveLength(1);
            expect(f.commits[0].files).toEqual([
              expect.objectContaining({ operation: "update", path: routed }),
            ]);
            expect(f.state.files.get(routed)).toBe(NOTE);
          } finally {
            await f.close();
          }
        },
      );
    });
  });

  // w1/197: an append rewrote a Windows-authored file to LF, so every append
  // to one was a whole-file diff.
  it.each(["rest", "gql", "mcp"] as const)(
    "keeps a CRLF file's lines byte-identical and appends in CRLF via %s",
    async (surface) => {
      const f = await fixture();
      const crlf = EXISTING.replace(/\n/g, "\r\n");
      f.state.files.set("main.bean", crlf);
      try {
        const result = await f.call(surface, { text: TXN });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        const written = f.state.files.get("main.bean")!;
        expect(written.replace(/\r\n/g, "")).not.toContain("\n");
        const lines = written.split("\r\n");
        // The untouched head and tail are the original CRLF bytes.
        expect(
          written.startsWith(crlf.split("\r\n").slice(0, 6).join("\r\n")),
        ).toBe(true);
        expect(written.endsWith(crlf.split("\r\n").slice(6).join("\r\n"))).toBe(
          true,
        );
        expect(data.wrote).toEqual([{ path: "main.bean", line: 7 }]);
        expect(lines[6]).toBe('2026-02-05 * "Cafe" "Coffee"');
        expect(data.entryHashes).toEqual(["hash-main.bean:7"]);
      } finally {
        await f.close();
      }
    },
  );

  it("honours an explicit path over the routing rules", async () => {
    const f = await fixture();
    f.state.routeTransactionsTo = "txns/{year}.bean";
    f.state.files.set("2026.bean", "");
    try {
      const result = await f.call("mcp", { text: TXN, path: "2026.bean" });
      expect(result.ok).toBe(true);
      expect(f.commits[0].files[0]).toMatchObject({
        operation: "update",
        path: "2026.bean",
      });
    } finally {
      await f.close();
    }
  });

  // w31-routine/109: the lexer reads `2026/08/25` and `2026-8-26` as dates. Read as
  // `YYYY-MM-DD` only, they were no entries to the append, so a 2026-08-27
  // entry landed above both, and the refusal of one in new text said nothing
  // of the dashed form that would work.
  it.each(["rest", "gql", "mcp"] as const)(
    "threads an entry past slash-dated and unpadded neighbours, previewed and committed, via %s",
    async (surface) => {
      const entry = (date: string, payee: string) =>
        [
          `${date} * "${payee}" "n"`,
          "  Assets:Cash     -1.00 USD",
          "  Expenses:Food    1.00 USD",
        ].join("\n");
      const mixed = [
        entry("2026-08-22", "Bus"),
        "",
        entry("2026/08/25", "Slash"),
        "",
        entry("2026-8-26", "Unpadded"),
        "",
        entry("2026-08-28", "Market"),
        "",
      ].join("\n");
      const f = await fixture();
      f.state.files.set("main.bean", mixed);
      try {
        const text = entry("2026-08-27", "New");
        const preview = await f.call(surface, { text, dryRun: true });
        expect(preview.ok).toBe(true);
        const data = preview.ok ? (preview.data as Record<string, never>) : {};
        expect(data.appendedUnsorted).toEqual([]);
        const [{ diff }] = data.diff as { path: string; diff: string }[];
        // Three lines of leading context, as `git diff` shows: the hunk opens
        // on line 10, the Unpadded entry's first posting (its header is line
        // 9), so the new entry lands on line 13, after it and before Market.
        expect(diff).toContain(
          "@@ -10,6 +10,10 @@\n" +
            "   Assets:Cash     -1.00 USD\n" +
            "   Expenses:Food    1.00 USD\n" +
            " \n" +
            '+2026-08-27 * "New" "n"\n',
        );
        const at = ['+2026-08-27 * "New"', ' 2026-08-28 * "Market"'].map(
          (line) => diff.indexOf(line),
        );
        expect(at.every((index) => index !== -1)).toBe(true);
        expect([...at].sort((a, b) => a - b)).toEqual(at);
        expect(f.state.files.get("main.bean")).toBe(mixed);

        const commit = await f.call(surface, { text });
        expect(commit.ok).toBe(true);
        expect(
          [
            ...f.state.files.get("main.bean")!.matchAll(/^\S+ \* "([^"]+)"/gm),
          ].map((match) => match[1]),
        ).toEqual(["Bus", "Slash", "Unpadded", "New", "Market"]);

        const refused = await f.call(surface, {
          text: entry("2026-9-1", "Unpadded"),
          dryRun: true,
        });
        expect(refused.ok).toBe(false);
        // The hint rides as MCP's `hint`, REST's `metadata.hint`, and the
        // GraphQL error's original `metadata.hint`.
        const error = (refused.ok ? {} : refused.error) as {
          hint?: string;
          metadata?: { hint?: string };
          originalError?: { metadata?: { hint?: string } };
        };
        expect(
          error.hint ??
            error.metadata?.hint ??
            error.originalError?.metadata?.hint,
        ).toContain("write 2026-9-1 as 2026-09-01");
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/576: files with extended zero-padded dates (`02026-12-05`,
  // `2026-012-020`) keep chronological insertion order, while newly appended
  // extended dates are still refused with the canonical rewrite hint.
  it.each(["rest", "gql", "mcp"] as const)(
    "inserts chronologically among extended zero-padded dates and hints on new ones via %s (w31-routine/576)",
    async (surface) => {
      const entry = (date: string, payee: string) =>
        `${date} * "${payee}" "n"\n  Assets:Cash     -1.00 USD\n  Expenses:Food    1.00 USD`;
      const existing = [
        entry("02026-12-05", "Early"),
        "",
        entry("2026-012-020", "Late"),
        "",
      ].join("\n");
      const f = await fixture();
      f.state.files.set("main.bean", existing);
      try {
        const commit = await f.call(surface, {
          text: entry("2026-12-10", "Mid"),
        });
        expect(commit.ok).toBe(true);
        const data = commit.ok ? (commit.data as Record<string, never>) : {};
        expect(data.appendedUnsorted).toEqual([]);
        expect(
          [
            ...f.state.files.get("main.bean")!.matchAll(/^\S+ \* "([^"]+)"/gm),
          ].map((match) => match[1]),
        ).toEqual(["Early", "Mid", "Late"]);

        for (const written of ["02026-12-12", "2026-012-012"]) {
          const refused = await f.call(surface, {
            text: `${written} note Assets:Cash "hello"`,
            dryRun: true,
          });
          expect(refused.ok).toBe(false);
          const error = (refused.ok ? {} : refused.error) as {
            hint?: string;
            metadata?: { hint?: string };
            originalError?: { metadata?: { hint?: string } };
          };
          expect(
            error.hint ??
              error.metadata?.hint ??
              error.originalError?.metadata?.hint,
          ).toContain(`write ${written} as 2026-12-12`);
        }
      } finally {
        await f.close();
      }
    },
  );

  it("appends at the end of a file whose directives are out of order, and says so", async () => {
    const f = await fixture();
    f.state.files.set(
      "main.bean",
      [
        '2026-05-01 * "Late" ""',
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash    -1.00 USD",
        "",
        '2026-01-01 * "Early" ""',
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash    -1.00 USD",
      ].join("\n"),
    );
    try {
      const result = await f.call("mcp", { text: TXN });
      expect(result.ok).toBe(true);
      const data = result.ok ? (result.data as Record<string, never>) : {};
      expect(data.appendedUnsorted).toEqual(["main.bean"]);
      expect(String(data.summary)).toContain("not in date order");
      expect(
        f.state.files.get("main.bean")!.trimEnd().endsWith("-4.50 USD"),
      ).toBe(true);
    } finally {
      await f.close();
    }
  });
});

// w31-routine/113: while an assertion is off, any entry above it changes the figure
// the account reached, so the projection quotes a new "got". That is the
// error the ledger already had, and the structured add already says so.
describe.each(["rest", "gql", "mcp"] as const)(
  "appendLedgerText over a balance assertion that already fails via %s",
  (surface) => {
    const failed = (got: string) => ({
      message: `Balance failed for Assets:Cash: expected 40.00 USD, got ${got}`,
    });
    const verdict = (res: { ok: boolean; data?: unknown }) => {
      const data = res.ok ? (res.data as Record<string, unknown>) : {};
      return (data.validation ?? data) as {
        valid: boolean;
        errorsBefore: number;
        errorsAfter: number;
        newErrors: { message: string }[];
      };
    };

    it("previews valid: true with no new errors", async () => {
      const f = await fixture();
      f.state.baselineErrors = [failed("49.75 USD")];
      f.state.projectedErrors = [failed("44.75 USD")];
      try {
        const res = await f.call(surface, { text: TXN, dryRun: true });
        expect(res.ok).toBe(true);
        expect(verdict(res)).toMatchObject({
          valid: true,
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("commits without allowInvalid", async () => {
      const f = await fixture();
      f.state.baselineErrors = [failed("49.75 USD")];
      f.state.projectedErrors = [failed("44.75 USD")];
      try {
        const res = await f.call(surface, { text: TXN });
        expect(res.ok).toBe(true);
        expect(verdict(res)).toMatchObject({ valid: true, newErrors: [] });
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("still names a second failing assertion as new", async () => {
      const f = await fixture();
      f.state.baselineErrors = [failed("49.75 USD")];
      f.state.projectedErrors = [failed("44.75 USD"), failed("44.75 USD")];
      try {
        const preview = await f.call(surface, { text: TXN, dryRun: true });
        expect(verdict(preview)).toMatchObject({
          valid: false,
          newErrors: [failed("44.75 USD")],
        });
        const commit = await f.call(surface, { text: TXN });
        expect(commit.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/115: a sale whose buys are missing fails to book, and the error quotes
// the lots the account holds. Importing one of the missing buys changes that
// figure, so the projection quotes "available 7" and "3 lots match" where the
// ledger had "available 5" and "2 lots match". Those are the errors the
// ledger already had (the engine's wording, from the note's fixture).
describe.each(["rest", "gql", "mcp"] as const)(
  "appendLedgerText over a lot error the ledger already has via %s",
  (surface) => {
    const short = (available: string, requested = "10") => ({
      message: `Not enough units in Assets:Broker: requested ${requested}, available ${available}; not enough to reduce (2026-03-01, "sell-a")`,
    });
    const ambiguous = (lots: number) => ({
      message: `Ambiguous lot match for HOOL: ${lots} lots match in Assets:Strict (2026-03-01, "sell-s")`,
    });
    const BUY = [
      '2026-02-15 * "buy-b"',
      "  Assets:Broker  2 HOOL {10.00 USD}",
      "  Assets:Cash  -20.00 USD",
    ].join("\n");
    const verdict = (res: { ok: boolean; data?: unknown }) => {
      const data = res.ok ? (res.data as Record<string, unknown>) : {};
      return (data.validation ?? data) as {
        valid: boolean;
        errorsBefore: number;
        errorsAfter: number;
        newErrors: { message: string }[];
      };
    };

    it("previews valid: true and commits without allowInvalid", async () => {
      const f = await fixture();
      f.state.baselineErrors = [short("5"), ambiguous(2)];
      f.state.projectedErrors = [short("7"), ambiguous(3)];
      try {
        const preview = await f.call(surface, { text: BUY, dryRun: true });
        expect(preview.ok).toBe(true);
        expect(verdict(preview)).toMatchObject({
          valid: true,
          errorsBefore: 2,
          errorsAfter: 2,
          newErrors: [],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        const commit = await f.call(surface, { text: BUY });
        expect(commit.ok).toBe(true);
        expect(verdict(commit)).toMatchObject({ valid: true, newErrors: [] });
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("still refuses a reduction whose requested amount changed", async () => {
      const f = await fixture();
      f.state.baselineErrors = [short("5")];
      f.state.projectedErrors = [short("7", "12")];
      try {
        const preview = await f.call(surface, { text: BUY, dryRun: true });
        expect(verdict(preview)).toMatchObject({
          valid: false,
          newErrors: [short("7", "12")],
        });
        const commit = await f.call(surface, { text: BUY });
        expect(commit.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/127: with check_commodity declared, the ledger reports each undeclared
// currency once, naming the first account that uses it. Opening an account
// that sorts before it names the new account instead, so the projection
// quotes 'Assets:US:Ally:Savings' where the ledger had
// 'Assets:US:BofA:Checking'. That is the error the ledger already had (the
// engine's wording, from the note's fixture).
describe.each(["rest", "gql", "mcp"] as const)(
  "appendLedgerText over a missing-commodity error the ledger already has via %s",
  (surface) => {
    const missing = (currency: string, account: string) => ({
      message: `Missing Commodity directive for '${currency}' in '${account}'`,
    });
    const OPEN = "2025-10-13 open Assets:US:Ally:Savings USD";
    // Its own caller, so these calls spend no other test's write budget.
    const ledger = () =>
      fixture({ ...identity, userId: `usr_text_commodity_${surface}` });
    const verdict = (res: { ok: boolean; data?: unknown }) => {
      const data = res.ok ? (res.data as Record<string, unknown>) : {};
      return (data.validation ?? data) as {
        valid: boolean;
        errorsBefore: number;
        errorsAfter: number;
        newErrors: { message: string }[];
      };
    };

    it("previews valid: true and commits without allowInvalid", async () => {
      const f = await ledger();
      f.state.baselineErrors = [missing("USD", "Assets:US:BofA:Checking")];
      f.state.projectedErrors = [missing("USD", "Assets:US:Ally:Savings")];
      try {
        const preview = await f.call(surface, { text: OPEN, dryRun: true });
        expect(preview.ok).toBe(true);
        expect(verdict(preview)).toMatchObject({
          valid: true,
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        const commit = await f.call(surface, { text: OPEN });
        expect(commit.ok).toBe(true);
        expect(verdict(commit)).toMatchObject({ valid: true, newErrors: [] });
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("still refuses a new undeclared currency", async () => {
      const f = await ledger();
      f.state.baselineErrors = [missing("USD", "Assets:US:BofA:Checking")];
      f.state.projectedErrors = [
        missing("GBP", "Assets:UK:Cash"),
        missing("USD", "Assets:US:BofA:Checking"),
      ];
      const text = "2025-10-13 open Assets:UK:Cash GBP";
      try {
        const preview = await f.call(surface, { text, dryRun: true });
        expect(verdict(preview)).toMatchObject({
          valid: false,
          newErrors: [missing("GBP", "Assets:UK:Cash")],
        });
        const commit = await f.call(surface, { text });
        expect(commit.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/128: `coherent_cost` puts its error on the first transaction by date
// that holds the currency without a cost, and `unique_prices` on the day's
// first price by line, whatever its file. An uncosted holding dated earlier
// in the other file, or an entry threaded in above that file's price, moves
// the error the ledger already had into another file (the note's setup).
describe.each(["rest", "gql", "mcp"] as const)(
  "appendLedgerText over a plugin error the append moves to another file via %s",
  (surface) => {
    const MAIN = [
      'plugin "beancount.plugins.coherent_cost"',
      'plugin "beancount.plugins.unique_prices"',
      'include "qa-other.bean"',
      "",
      "2026-06-01 price VTI 100.00 USD",
      "2026-06-02 price VTI 100.00 USD",
      "",
      '2026-03-01 * "buy VTI"',
      "  Assets:Broker:VTI  10 VTI {100.00 USD}",
      "  Assets:Bank:Savings  -1000.00 USD",
      "",
      '2026-04-01 * "VTI gift"',
      "  Assets:Gift  2 VTI @ 100.00 USD",
      "  Income:Salary  -200.00 USD",
      "",
    ].join("\n");
    const OTHER = "; qa other\n\n2026-06-01 price VTI 101.00 USD\n";
    const mixedCost = (currency: string) =>
      `Currency '${currency}' is used both with and without cost`;
    const PRICES = "Disagreeing price entries";

    /** The stand-in engine, placing both errors by the plugins' own rules. */
    const errorsOf = (files: ReadonlyMap<string, string>) => {
      type At = { filename: string; lineno: number };
      const costed = new Set<string>();
      const uncosted = new Map<string, At & { date: string }>();
      const days = new Map<string, (At & { number: string })[]>();
      for (const [filename, text] of files) {
        let date = "";
        text.split("\n").forEach((line, index) => {
          const at = { filename, lineno: index + 1 };
          date = /^(\d{4}-\d{2}-\d{2}) /.exec(line)?.[1] ?? date;
          const price = /^(\S+) price VTI (\S+) USD$/.exec(line);
          if (price) {
            days.set(price[1]!, [
              ...(days.get(price[1]!) ?? []),
              { ...at, number: price[2]! },
            ]);
          }
          const posting = /^\s+\S+\s+-?[\d.]+ ([A-Z]+)(.*)$/.exec(line);
          if (!posting || posting[1] === "USD") return;
          const currency = posting[1]!;
          if (posting[2]!.includes("{")) costed.add(currency);
          else if ((uncosted.get(currency)?.date ?? "9999") > date) {
            uncosted.set(currency, { ...at, date });
          }
        });
      }
      return [
        ...[...uncosted]
          .filter(([currency]) => costed.has(currency))
          .map(([currency, { filename, lineno }]) => ({
            message: mixedCost(currency),
            source: { filename, lineno },
          })),
        ...[...days.values()]
          .filter((prices) => new Set(prices.map((p) => p.number)).size > 1)
          .map((prices) => {
            const [{ filename, lineno }] = [...prices].sort(
              (a, b) => a.lineno - b.lineno,
            );
            return { message: PRICES, source: { filename, lineno } };
          }),
      ];
    };

    async function ledger() {
      // Its own caller, so these calls spend no other test's write budget.
      const f = await fixture({
        ...identity,
        userId: `usr_text_placed_${surface}`,
      });
      f.state.files = new Map([
        ["main.bean", MAIN],
        ["qa-other.bean", OTHER],
      ]);
      f.state.errorsOf = errorsOf;
      return f;
    }
    const verdict = (res: { ok: boolean; data?: unknown }) => {
      const data = res.ok ? (res.data as Record<string, unknown>) : {};
      return (data.validation ?? data) as {
        valid: boolean;
        errorsBefore: number;
        errorsAfter: number;
        newErrors: { message: string; source?: unknown }[];
      };
    };

    it("starts from the note's errors", () => {
      expect(
        errorsOf(
          new Map([
            ["main.bean", MAIN],
            ["qa-other.bean", OTHER],
          ]),
        ),
      ).toEqual([
        {
          message: mixedCost("VTI"),
          source: { filename: "main.bean", lineno: 13 },
        },
        { message: PRICES, source: { filename: "qa-other.bean", lineno: 3 } },
      ]);
    });

    it.each([
      [
        "an uncosted holding dated before the first one",
        '2026-02-01 * "qa early gift"\n  Assets:Gift  1 VTI @ 100.00 USD\n  Income:Salary  -100.00 USD',
        "qa-other.bean",
      ],
      [
        "an unrelated entry threaded in above the other file's price",
        '2026-02-01 * "qa coffee"\n  Expenses:Food:Coffee  3.00 USD\n  Assets:Bank:Savings  -3.00 USD',
        "main.bean",
      ],
    ])(
      "previews %s valid: true and commits it without allowInvalid",
      async (_what, text, vtiIn) => {
        const f = await ledger();
        const args = { text, path: "qa-other.bean" };
        try {
          const preview = await f.call(surface, { ...args, dryRun: true });
          expect(preview.ok).toBe(true);
          expect(verdict(preview)).toMatchObject({
            valid: true,
            errorsBefore: 2,
            errorsAfter: 2,
            newErrors: [],
          });
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
          const commit = await f.call(surface, args);
          expect(commit.ok).toBe(true);
          expect(verdict(commit)).toMatchObject({ valid: true, newErrors: [] });
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
          // Both texts land above the other file's price, which moves the
          // disagreement the ledger had into main.bean; the early gift moves
          // coherent_cost's into the other file.
          const after = errorsOf(f.state.files);
          expect(after).toContainEqual({
            message: PRICES,
            source: { filename: "main.bean", lineno: 5 },
          });
          expect(
            after.find(({ message }) => message === mixedCost("VTI"))?.source
              .filename,
          ).toBe(vtiIn);
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      [
        "a second currency held both ways",
        '2026-02-01 * "qa BND"\n  Assets:Broker:BND  5 BND {70.00 USD}\n  Assets:Gift  1 BND @ 70.00 USD\n  Assets:Bank:Savings  -420.00 USD',
        mixedCost("BND"),
      ],
      ["a second disagreeing day", "2026-06-02 price VTI 102.00 USD", PRICES],
    ])("still refuses %s", async (_what, text, message) => {
      const f = await ledger();
      const args = { text, path: "qa-other.bean" };
      try {
        const preview = await f.call(surface, { ...args, dryRun: true });
        expect(verdict(preview)).toMatchObject({
          valid: false,
          newErrors: [{ message }],
        });
        const commit = await f.call(surface, args);
        expect(commit.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/208: the ledger engine's errors for the note's four ledgers, before and
// after a valid append above the entry each sits on. A pad into a lot held at
// cost quotes the account's inventory (w31-routine/194), a reduction at cost beside an
// uncosted position quotes the balance or the lots (w31-routine/203), and lines above
// main.bean's balance move a day's later balance figure there from the file it
// includes (w31-routine/193). The ledger service's own preview already passed these;
// appendLedgerText refused them as new.
describe.each(["rest", "gql", "mcp"] as const)(
  "appendLedgerText over a pad, a reduction at cost or a duplicate balance already refused via %s",
  (surface) => {
    const placed = (message: string, filename: string, lineno: number) => ({
      message,
      source: { filename, lineno },
    });
    const padded = (inventory: string) =>
      placed(
        `Attempt to pad an entry with cost for balance: (${inventory})`,
        "main.bean",
        12,
      );
    const unmatched = (balance: string) =>
      placed(
        `No position matches "1 QAV {10 USD}" against balance (${balance})`,
        "main.bean",
        14,
      );
    const short = (lots: string) =>
      placed(
        `Not enough lots to reduce "1 QAV {30 USD}": ${lots}`,
        "fifo.bean",
        14,
      );
    const TWO_FIGURES = "Duplicate balance assertion with different amounts";
    const BEFORE = [
      padded("5 QAPADC {10 USD, 2026-11-02}"),
      unmatched("-2 QAV, 6 QAV {30 USD, 2026-11-02}"),
      short("6 QAV {30 USD, 2026-11-02}"),
      placed(TWO_FIGURES, "other.bean", 6),
    ];
    const AFTER = [
      padded("4 QAPADC {10 USD, 2026-11-02}"),
      unmatched(
        "-2 QAV, 6 QAV {30 USD, 2026-11-02}, 2 QAV {31 USD, 2026-11-01}",
      ),
      short("2 QAV {30 USD, 2026-11-01}, 6 QAV {30 USD, 2026-11-02}"),
      placed(TWO_FIGURES, "main.bean", 8),
    ];
    // Its own caller, so these calls spend no other test's write budget.
    const ledger = () =>
      fixture({ ...identity, userId: `usr_text_refused_${surface}` });
    const verdict = (res: { ok: boolean; data?: unknown }) => {
      const data = res.ok ? (res.data as Record<string, unknown>) : {};
      return (data.validation ?? data) as {
        valid: boolean;
        errorsBefore: number;
        errorsAfter: number;
        newErrors: { message: string }[];
      };
    };

    it("previews valid: true and commits without allowInvalid", async () => {
      const f = await ledger();
      f.state.baselineErrors = BEFORE;
      f.state.projectedErrors = AFTER;
      try {
        const preview = await f.call(surface, { text: TXN, dryRun: true });
        expect(preview.ok).toBe(true);
        expect(verdict(preview)).toMatchObject({
          valid: true,
          errorsBefore: 4,
          errorsAfter: 4,
          newErrors: [],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        const commit = await f.call(surface, { text: TXN });
        expect(commit.ok).toBe(true);
        expect(verdict(commit)).toMatchObject({ valid: true, newErrors: [] });
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("still refuses a second pad at cost", async () => {
      const f = await ledger();
      const second = padded("5 QAPADC {10 USD, 2026-11-02}");
      f.state.baselineErrors = BEFORE;
      f.state.projectedErrors = [...AFTER, second];
      try {
        const preview = await f.call(surface, { text: TXN, dryRun: true });
        expect(verdict(preview)).toMatchObject({
          valid: false,
          newErrors: [{ message: second.message }],
        });
        const commit = await f.call(surface, { text: TXN });
        expect(commit.ok).toBe(false);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/116: an append threads its text in by date, so everything below the
// insertion sits that many lines lower in the text bean-check reads. A preview
// and a refusal commit nothing, so both name a new error at its line in the
// file as it stands, the one addLedgerEntries names; the note's refusal
// cited main.bean:91 in an 87-line file. An error in the new text keeps the
// line the preview's diff shows, and a forced commit reports the line the
// error has once written.
describe.each(["rest", "gql", "mcp"] as const)(
  "where appendLedgerText names a new error, via %s",
  (surface) => {
    const BALANCE = "2026-08-29 balance Assets:Cash 49.75 USD";
    const FAILED =
      "Balance failed for Assets:Cash: expected 49.75 USD, got 48.75 USD";
    const NEVER = "Account Expenses:Nope was never opened";
    const MAIN = [
      'include "prices.bean"',
      "",
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food:Coffee USD",
      "",
      '2026-08-10 * "Earlier"',
      "  Assets:Cash  -1.00 USD",
      "  Expenses:Food:Coffee  1.00 USD",
      "",
      '2026-08-28 * "FARMERS MARKET"',
      "  Assets:Cash  -23.50 USD",
      "  Expenses:Food:Coffee  23.50 USD",
      "",
      BALANCE,
      "",
    ].join("\n");
    const AT = `main.bean:${MAIN.split("\n").indexOf(BALANCE) + 1}`;
    const COFFEE = [
      '2026-08-20 * "qa-20261127-coffee"',
      "  Assets:Cash  -1.00 USD",
      "  Expenses:Food:Coffee  1.00 USD",
    ].join("\n");
    const UNOPENED = COFFEE.replace("Food:Coffee", "Nope").replace(
      "qa-20261127-coffee",
      "qa-unopened",
    );

    /** The stand-in engine: the coffee breaks the assertion; Expenses:Nope is unopened. */
    const errorsOf = (files: ReadonlyMap<string, string>) => {
      const coffee = [...files.values()].some((text) =>
        text.includes("qa-20261127-coffee"),
      );
      return [...files].flatMap(([filename, text]) =>
        text.split("\n").flatMap((line, index) => {
          const source = { filename, lineno: index + 1 };
          if (line === BALANCE && coffee) return [{ message: FAILED, source }];
          if (line.includes("Expenses:Nope"))
            return [{ message: NEVER, source }];
          return [];
        }),
      );
    };

    async function ledger(route?: string) {
      // Its own caller, so these calls spend no other test's write budget.
      const f = await fixture({
        ...identity,
        userId: `usr_text_error_lines_${surface}`,
      });
      f.state.files = new Map([
        ["main.bean", MAIN],
        ["prices.bean", ""],
      ]);
      f.state.errorsOf = errorsOf;
      if (route) {
        // The routed file is new, so the entry point gains its include.
        f.state.routeTransactionsTo = route;
        f.state.sourceFiles = ["main.bean", "prices.bean"];
      }
      return f;
    }
    const newErrorsOf = (res: { ok: boolean; data?: unknown }) => {
      expect(res.ok).toBe(true);
      const data = res.ok ? (res.data as Record<string, unknown>) : {};
      return ((data.validation ?? data) as { newErrors: unknown[] }).newErrors;
    };
    const refusedAt = (res: { ok: boolean; error?: unknown }) => {
      expect(res.ok).toBe(false);
      const { message } = (res as { error: { message: string } }).error;
      return message.match(/main\.bean:\d+/g);
    };

    it("previews and refuses an error below the inserted text at its current line", async () => {
      const f = await ledger();
      try {
        expect(
          newErrorsOf(await f.call(surface, { text: COFFEE, dryRun: true })),
        ).toEqual([{ message: FAILED, source: AT }]);
        expect(refusedAt(await f.call(surface, { text: COFFEE }))).toEqual([
          AT,
        ]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("maps past the include line a routed write adds above the error", async () => {
      const f = await ledger("txns/2026.bean");
      try {
        const preview = await f.call(surface, { text: COFFEE, dryRun: true });
        expect(newErrorsOf(preview)).toEqual([{ message: FAILED, source: AT }]);
        expect(refusedAt(await f.call(surface, { text: COFFEE }))).toEqual([
          AT,
        ]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("keeps the written line of an error inside the new text", async () => {
      const f = await ledger();
      try {
        const preview = newErrorsOf(
          await f.call(surface, { text: UNOPENED, dryRun: true }),
        );
        const forced = newErrorsOf(
          await f.call(surface, { text: UNOPENED, allowInvalid: true }),
        );
        const written = f.state.files.get("main.bean")!.split("\n");
        const line = written.indexOf("  Expenses:Nope  1.00 USD") + 1;
        expect(line).toBeGreaterThan(0);
        expect(preview).toEqual([
          { message: NEVER, source: `main.bean:${line}` },
        ]);
        expect(forced).toEqual(preview);
      } finally {
        await f.close();
      }
    });

    // w23-routine/432: a refusal writes nothing, so an error in the refused
    // text has no line in the file. Its written line sent the reader to an
    // unrelated entry, or past the file's last line, so the refusal names
    // the entry instead, in addLedgerEntries' words (w23-routine/431).
    const LATE = UNOPENED.replace("2026-08-20", "2026-09-01");
    const NOTE = '2026-09-02 note Assets:Cash "qa-432"';
    it.each([
      ["threaded in above existing lines", undefined, UNOPENED, "main.bean"],
      ["appended past the file's last line", undefined, LATE, "main.bean"],
      [
        "routed to a file that does not exist",
        "txns/2026.bean",
        UNOPENED,
        "txns/2026.bean",
      ],
    ])(
      "refuses an error in the new text by its entry when %s (w23-routine/432)",
      async (_label, route, text, file) => {
        const f = await ledger(route);
        try {
          const res = await f.call(surface, { text });
          expect(refusedAt(res)).toBeNull();
          expect(
            (res as { error: { message: string } }).error.message,
          ).toContain(`${NEVER} (in the entry being added to ${file})`);
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("names a refused entry by its index, beside an error on a line the file has (w23-routine/432)", async () => {
      const f = await ledger();
      try {
        const res = await f.call(surface, {
          text: [COFFEE, LATE, NOTE].join("\n\n"),
        });
        expect(refusedAt(res)).toEqual([AT]);
        const { message } = (res as { error: { message: string } }).error;
        expect(message).toContain(`${FAILED} (${AT})`);
        expect(message).toContain(
          `${NEVER} (in entry 1 being added to main.bean)`,
        );
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("reports the line after the write on a commit allowInvalid lets through", async () => {
      const f = await ledger();
      try {
        const forced = newErrorsOf(
          await f.call(surface, { text: COFFEE, allowInvalid: true }),
        );
        const written = f.state.files.get("main.bean")!.split("\n");
        const line = written.indexOf(BALANCE) + 1;
        expect(`main.bean:${line}`).not.toBe(AT);
        expect(forced).toEqual([
          { message: FAILED, source: `main.bean:${line}` },
        ]);
      } finally {
        await f.close();
      }
    });
  },
);

describe("requestId on appended text", () => {
  beforeEach(() => fakeRedisIdempotencyState.reset());

  it.each(["rest", "gql", "mcp"] as const)(
    "returns the first result to a retry and commits once via %s",
    async (surface) => {
      const f = await fixture({
        ...identity,
        userId: `usr_text_request_id_${surface}`,
      });
      try {
        const first = await f.call(surface, { text: TXN, requestId: "t-1" });
        const retry = await f.call(surface, { text: TXN, requestId: "t-1" });

        expect(first.ok).toBe(true);
        expect(retry.ok).toBe(true);
        expect(f.commits).toHaveLength(1);
        const {
          summary: _a,
          validation: _b,
          ...firstWrite
        } = (first.ok ? first.data : {}) as Record<string, unknown>;
        const {
          summary: _c,
          validation: _d,
          ...retryWrite
        } = (retry.ok ? retry.data : {}) as Record<string, unknown>;
        expect(retryWrite).toEqual(firstWrite);
      } finally {
        await f.close();
      }
    },
  );

  /** A refusal's code as each surface reports it. */
  function codeOf(surface: "rest" | "gql" | "mcp", error: unknown) {
    if (surface !== "gql") return (error as { code?: string }).code;
    const gqlError = error as { toJSON: () => { message: string } };
    return formatError(gqlError.toJSON(), gqlError as never).extensions?.code;
  }

  // w31-routine/136: a preview answers as the commit it previews would.
  it.each(["rest", "gql", "mcp"] as const)(
    "refuses a preview of different text under a committed id via %s, as its commit is refused (w31-routine/136)",
    async (surface) => {
      const f = await fixture({
        ...identity,
        userId: `usr_text_reused_request_id_${surface}`,
      });
      try {
        await f.call(surface, { text: TXN, requestId: "t-2" });
        const projections = f.checkProjectedErrors.mock.calls.length;
        const other = TXN.replace('"Coffee"', '"Tea"');

        for (const dryRun of [true, false]) {
          const res = await f.call(surface, {
            text: other,
            dryRun,
            requestId: "t-2",
          });
          expect(res.ok).toBe(false);
          if (!res.ok) {
            expect(codeOf(surface, res.error)).toBe("VALIDATION_FAILED");
          }
        }
        expect(f.commits).toHaveLength(1);
        expect(f.checkProjectedErrors).toHaveBeenCalledTimes(projections);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "says a preview of the committed text via %s would replay it, not add it again (w31-routine/136)",
    async (surface) => {
      const f = await fixture({
        ...identity,
        userId: `usr_text_replayed_preview_${surface}`,
      });
      try {
        await f.call(surface, { text: TXN, requestId: "t-3" });
        const projections = f.checkProjectedErrors.mock.calls.length;

        const res = await f.call(surface, {
          text: TXN,
          dryRun: true,
          requestId: "t-3",
        });

        expect(res.ok).toBe(true);
        const data = (res.ok ? res.data : {}) as Record<string, unknown>;
        expect(surface === "mcp" ? data.summary : data.message).toMatch(
          /^Would add nothing: this requestId already made this write, so the commit returns that result/,
        );
        expect(data).toMatchObject({
          ...(surface === "mcp" ? { dry_run: true } : { dryRun: true }),
          count: 1,
          wrote: [],
          entryHashes: [],
          diff: [],
        });
        expect(f.checkProjectedErrors).toHaveBeenCalledTimes(projections);

        const retried = await f.call(surface, { text: TXN, requestId: "t-3" });
        expect(retried.ok).toBe(true);
        expect(f.commits).toHaveLength(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["rest", "gql", "mcp"] as const)(
    "refuses a whitespace-only requestId on preview and commit via %s without touching Redis (w31-routine/044)",
    async (surface) => {
      const f = await fixture({
        ...identity,
        userId: `usr_text_blank_request_id_${surface}`,
      });
      try {
        for (const requestId of ["   ", "\t\n"]) {
          for (const dryRun of [true, false]) {
            const res = await f.call(surface, {
              text: TXN,
              dryRun,
              requestId,
            });
            expect(res.ok).toBe(false);
            if (!res.ok) {
              if (surface === "gql") {
                const gqlError = res.error as {
                  toJSON: () => { message: string };
                };
                const formatted = formatError(gqlError.toJSON(), gqlError);
                expect(formatted.extensions).toMatchObject({
                  code: "VALIDATION_FAILED",
                  field: "requestId",
                });
              } else if (surface === "rest") {
                expect(res.error).toMatchObject({
                  code: "VALIDATION_FAILED",
                  metadata: { field: "requestId" },
                });
              } else {
                expect(res.error).toMatchObject({
                  code: "VALIDATION_FAILED",
                  message: expect.stringContaining("requestId"),
                });
              }
            }
          }
        }
        expect(f.commits).toHaveLength(0);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        expect(fakeRedisIdempotencyState.records.size).toBe(0);
      } finally {
        await f.close();
      }
    },
  );
});

// w31-routine/067: models spell shell-style `./main.bean` on MCP; normalize only at the
// MCP adapter so REST and GraphQL stay strict behind assertSafeRepoPath.
describe("dot-prefix path normalization on appendLedgerText (w31-routine/067)", () => {
  it.each([
    ["./main.bean", "main.bean"],
    ["././imports/2026.bean", "imports/2026.bean"],
  ])(
    "normalizes %j to %j on MCP for preview and commit, returning canonical paths",
    async (inputPath, canonicalPath) => {
      const f = await fixture();
      if (canonicalPath !== "main.bean") {
        f.state.files.set(canonicalPath, "");
      }
      try {
        const preview = await f.call("mcp", {
          text: TXN,
          path: inputPath,
          dryRun: true,
        });
        expect(preview.ok).toBe(true);
        const previewData = preview.ok
          ? (preview.data as Record<string, unknown>)
          : {};
        expect(previewData.diff).toEqual([
          expect.objectContaining({ path: canonicalPath }),
        ]);
        expect(String(previewData.summary)).toContain(canonicalPath);
        expect(String(previewData.summary)).not.toContain("./");
        expect(f.commits).toHaveLength(0);

        const commit = await f.call("mcp", { text: TXN, path: inputPath });
        expect(commit.ok).toBe(true);
        const commitData = commit.ok
          ? (commit.data as Record<string, unknown>)
          : {};
        expect(commitData.wrote).toEqual([
          expect.objectContaining({ path: canonicalPath }),
        ]);
        expect(String(commitData.summary)).toContain(canonicalPath);
        expect(String(commitData.summary)).not.toContain("./");
        expect(f.commits[0].files[0]).toMatchObject({ path: canonicalPath });
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    "",
    ".",
    "./",
    "../x.bean",
    "./../x.bean",
    "a/../b.bean",
    "/main.bean",
    ".\\main.bean",
  ])("still refuses unsafe path %j on MCP with BAD_USER_INPUT", async (bad) => {
    const f = await fixture();
    try {
      const res = await f.call("mcp", { text: TXN, path: bad, dryRun: true });
      expect(res.ok).toBe(false);
      expect(res.ok === false && res.error).toMatchObject({
        code: "BAD_USER_INPUT",
      });
      expect(f.commits).toHaveLength(0);
    } finally {
      await f.close();
    }
  });

  it.each(["rest", "gql"] as const)(
    "still refuses ./main.bean on %s with BAD_USER_INPUT",
    async (surface) => {
      const f = await fixture();
      try {
        const res = await f.call(surface, {
          text: TXN,
          path: "./main.bean",
          dryRun: true,
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          if (surface === "rest") {
            expect(res.error).toMatchObject({ code: "BAD_USER_INPUT" });
          } else {
            const gqlError = res.error as {
              toJSON: () => { message: string };
            };
            expect(
              formatError(gqlError.toJSON(), gqlError).extensions,
            ).toMatchObject({ code: "BAD_USER_INPUT" });
          }
        }
        expect(f.commits).toHaveLength(0);
      } finally {
        await f.close();
      }
    },
  );
});

// w31-routine/094: `custom "budget"` for an unopened account must match addLedgerEntries
// across MCP, REST, and GraphQL: invalid on preview, refused on commit unless
// allowInvalid, and accepted for opened accounts, parents, or same-call opens.
describe.each(["rest", "gql", "mcp"] as const)(
  'custom "budget" account check via %s (w31-routine/094)',
  (surface) => {
    const budget = (account: string) =>
      `2026-08-30 custom "budget" ${account} "monthly" 100.00 USD`;

    it("previews an unopened budget account as valid: false naming nearest accounts", async () => {
      const f = await fixture();
      try {
        const res = await f.call(surface, {
          text: budget("Expenses:NoSuchAccount"),
          dryRun: true,
        });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, unknown>) : {};
        const validation = (data.validation ?? data) as {
          valid: boolean;
          errorsBefore: number;
          errorsAfter: number;
          newErrors: { message: string }[];
        };
        expect(validation.valid).toBe(false);
        expect(validation.errorsBefore).toBe(0);
        expect(validation.errorsAfter).toBe(1);
        expect(validation.newErrors).toEqual([
          {
            message: expect.stringContaining(
              "budget account Expenses:NoSuchAccount is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
            ),
          },
        ]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("refuses committing an unopened budget account with VALIDATION_FAILED", async () => {
      const f = await fixture();
      try {
        const res = await f.call(surface, {
          text: budget("Expenses:NoSuchAccount"),
        });
        expect(res.ok).toBe(false);
        const expectedMessage = expect.stringContaining(
          "budget account Expenses:NoSuchAccount is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
        );
        if (!res.ok) {
          if (surface === "gql") {
            const gqlError = res.error as {
              originalError?: {
                category?: string;
                message?: string;
                metadata?: { hint?: string };
              };
            };
            expect(gqlError.originalError).toMatchObject({
              category: "VALIDATION_FAILED",
              message: expectedMessage,
              metadata: expect.objectContaining({
                hint: expect.stringContaining("allowInvalid: true"),
              }),
            });
          } else if (surface === "mcp") {
            expect(res.error).toMatchObject({
              code: "VALIDATION_FAILED",
              message: expectedMessage,
              hint: expect.stringContaining("allowInvalid: true"),
            });
          } else {
            expect(res.error).toMatchObject({
              code: "VALIDATION_FAILED",
              message: expectedMessage,
              metadata: expect.objectContaining({
                hint: expect.stringContaining("allowInvalid: true"),
              }),
            });
          }
        }
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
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
        try {
          const res = await f.call(surface, {
            text: budget("Expenses:NoSuchAccount"),
            allowInvalid: true,
            ...(dryRun && { dryRun: true }),
          });
          expect(res.ok).toBe(true);
          expect(f.getLedgerAccounts).toHaveBeenCalledTimes(1);
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(dryRun ? 0 : 1);
          const data = res.ok ? (res.data as Record<string, unknown>) : {};
          expect(data.validation ?? data).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(
                  "directive 0: budget account Expenses:NoSuchAccount is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
                ),
              },
            ],
          });
          if (surface === "mcp") {
            expect(data.summary).toContain("1 new bean-check error");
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
        try {
          const res = await f.call(surface, {
            text: budget("Expenses:Food:Coffee"),
            allowInvalid: true,
            ...(dryRun && { dryRun: true }),
          });
          expect(res.ok).toBe(true);
          const data = res.ok ? (res.data as Record<string, unknown>) : {};
          expect(data.validation ?? data).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 0,
            valid: true,
            newErrors: [],
          });
          if (surface === "mcp") {
            expect(data.summary).toContain("No new bean-check errors.");
          }
        } finally {
          await f.close();
        }
      },
    );

    it("caches and replays truthful valid: false for an unopened budget commit under requestId (w31-routine/587)", async () => {
      fakeRedisIdempotencyState.reset();
      const f = await fixture();
      const requestId = `budget-allow-invalid-${surface}`;
      try {
        const first = await f.call(surface, {
          text: budget("Expenses:NoSuchAccount"),
          allowInvalid: true,
          requestId,
        });
        const replay = await f.call(surface, {
          text: budget("Expenses:NoSuchAccount"),
          allowInvalid: true,
          requestId,
        });
        const previewReplay = await f.call(surface, {
          text: budget("Expenses:NoSuchAccount"),
          allowInvalid: true,
          dryRun: true,
          requestId,
        });
        expect(first.ok).toBe(true);
        expect(replay.ok).toBe(true);
        expect(previewReplay.ok).toBe(true);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
        for (const res of [first, replay, previewReplay]) {
          const data = res.ok ? (res.data as Record<string, unknown>) : {};
          expect(data.validation ?? data).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(
                  "directive 0: budget account Expenses:NoSuchAccount is not opened in this ledger, nor is any account under it",
                ),
              },
            ],
          });
          if (surface === "mcp") {
            expect(data.summary).toContain("1 new bean-check error");
          }
        }
      } finally {
        await f.close();
      }
    });

    it.each([
      ["an opened leaf account", budget("Expenses:Food:Coffee")],
      ["an opened parent account", budget("Expenses:Food")],
      [
        "same-call open + custom budget",
        `2026-01-01 open Expenses:Travel USD\n${budget("Expenses:Travel")}`,
      ],
    ])("accepts %s", async (_label, text) => {
      const f = await fixture();
      try {
        const res = await f.call(surface, { text });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, unknown>) : {};
        const validation = (data.validation ?? data) as {
          valid: boolean;
          newErrors: unknown[];
        };
        expect(validation.valid).toBe(true);
        expect(validation.newErrors).toEqual([]);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("leaves non-budget custom directives untouched without reading accounts", async () => {
      const f = await fixture();
      try {
        const res = await f.call(surface, {
          text: '2026-08-30 custom "fava-option" "default-file" "main.bean"',
        });
        expect(res.ok).toBe(true);
        expect(f.getLedgerAccounts).not.toHaveBeenCalled();
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });
  },
);

// w1/444: a `custom "budget"` in a currency no open under its account allows
// matches no spending, as `bea add custom` refuses it (w1/443): invalid on
// preview, refused on commit unless allowInvalid, on every surface.
describe.each(["rest", "gql", "mcp"] as const)(
  'custom "budget" currency check via %s (w1/444)',
  (surface) => {
    const budget = (account: string, currency: string) =>
      `2026-08-30 custom "budget" ${account} "monthly" 100.00 ${currency}`;
    const COFFEE_USD =
      "Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:Coffee at main.bean:2 for USD; Expenses:Food:Groceries at main.bean:3 for USD, CAD), so a EUR budget on Expenses:Food would match no spending: budget reports never convert currencies.";
    const HINT =
      "Budget in USD or CAD, or widen one of those opens; or pass `allowInvalid: true` to record the budget anyway.";
    const limited = async () => {
      const f = await fixture();
      f.state.openCurrencies = {
        "Expenses:Food:Coffee": ["USD"],
        "Expenses:Food:Groceries": ["USD", "CAD"],
      };
      return f;
    };

    it("previews it as valid: false naming each limiting open", async () => {
      const f = await limited();
      try {
        const res = await f.call(surface, {
          text: budget("Expenses:Food", "EUR"),
          dryRun: true,
        });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, unknown>) : {};
        const validation = (data.validation ?? data) as {
          valid: boolean;
          newErrors: { message: string }[];
        };
        expect(validation.valid).toBe(false);
        expect(validation.newErrors).toEqual([
          { message: expect.stringContaining(`directive 0: ${COFFEE_USD}`) },
        ]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("refuses committing it with VALIDATION_FAILED and the remedy", async () => {
      const f = await limited();
      try {
        const res = await f.call(surface, {
          text: budget("Expenses:Food", "EUR"),
        });
        expect(res.ok).toBe(false);
        const error = (res.ok ? {} : res.error) as {
          code?: string;
          message?: string;
          hint?: string;
          metadata?: { hint?: string };
          originalError?: {
            category?: string;
            message?: string;
            metadata?: { hint?: string };
          };
        };
        expect(error.code ?? error.originalError?.category).toBe(
          "VALIDATION_FAILED",
        );
        expect(error.message ?? error.originalError?.message).toContain(
          COFFEE_USD,
        );
        expect(
          error.hint ??
            error.metadata?.hint ??
            error.originalError?.metadata?.hint,
        ).toBe(HINT);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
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
        try {
          const res = await f.call(surface, {
            text: budget("Expenses:Food", "EUR"),
            allowInvalid: true,
            ...(dryRun && { dryRun: true }),
          });
          expect(res.ok).toBe(true);
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(dryRun ? 0 : 1);
          const data = res.ok ? (res.data as Record<string, unknown>) : {};
          expect(data.validation ?? data).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(`directive 0: ${COFFEE_USD}`),
              },
            ],
          });
          if (surface === "mcp") {
            expect(data.summary).toContain("1 new bean-check error");
          }
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      ["a currency one open under it allows", budget("Expenses:Food", "CAD")],
      [
        "a currency a same-call open allows",
        `2026-01-01 open Expenses:Food:Travel EUR\n${budget("Expenses:Food", "EUR")}`,
      ],
      [
        "any currency once a same-call open names none",
        `2026-01-01 open Expenses:Food:Misc\n${budget("Expenses:Food", "GBP")}`,
      ],
    ])("accepts %s", async (_label, text) => {
      const f = await limited();
      try {
        const res = await f.call(surface, { text });
        expect(res.ok).toBe(true);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("names a same-call open that limits it by its place in the text", async () => {
      const f = await limited();
      try {
        const res = await f.call(surface, {
          text: `2026-01-01 open Expenses:Travel EUR\n${budget("Expenses:Travel", "USD")}`,
        });
        expect(res.ok).toBe(false);
        const error = (res.ok ? {} : res.error) as {
          message?: string;
          originalError?: { message?: string };
        };
        expect(error.message ?? error.originalError?.message).toContain(
          "directive 1: Expenses:Travel is opened at directive 0 of this call for EUR only, so a USD budget on Expenses:Travel would match no spending",
        );
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/450: Fava 1.31 reads a quoted first value as the budget's
// account (`tuple[str, str, Amount]`), so a budget written
// `custom "budget" "Expenses:Fod" …` is checked as its unquoted twin is.
describe.each(["rest", "gql", "mcp"] as const)(
  'custom "budget" with a quoted account via %s (w31-routine/450)',
  (surface) => {
    const quoted = (account: string, currency = "USD") =>
      `2026-08-30 custom "budget" "${account}" "monthly" 100.00 ${currency}`;
    const UNOPENED =
      "directive 0: budget account Expenses:NoSuchAccount is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries";
    const FOREIGN =
      "directive 0: Expenses:Food:Coffee is opened at main.bean:2 for USD only, so a EUR budget on Expenses:Food:Coffee would match no spending";
    const usdCoffee = async () => {
      const f = await fixture();
      f.state.openCurrencies = { "Expenses:Food:Coffee": ["USD"] };
      return f;
    };
    type Validation = { valid: boolean; newErrors: { message: string }[] };
    const validationOf = (data: Record<string, unknown>) =>
      (data.validation ?? data) as Validation;

    it.each([
      ["an unopened account", quoted("Expenses:NoSuchAccount"), UNOPENED],
      [
        "a currency its open forbids",
        quoted("Expenses:Food:Coffee", "EUR"),
        FOREIGN,
      ],
    ])(
      "previews a budget on %s as valid: false, as unquoted",
      async (_case, text, message) => {
        const f = await usdCoffee();
        try {
          const res = await f.call(surface, { text, dryRun: true });
          expect(res.ok).toBe(true);
          expect(
            validationOf(res.ok ? (res.data as Record<string, unknown>) : {}),
          ).toMatchObject({
            valid: false,
            newErrors: [{ message: expect.stringContaining(message) }],
          });
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      ["an unopened account", quoted("Expenses:NoSuchAccount"), UNOPENED],
      [
        "a currency its open forbids",
        quoted("Expenses:Food:Coffee", "EUR"),
        FOREIGN,
      ],
    ])(
      "refuses committing a budget on %s with VALIDATION_FAILED",
      async (_case, text, message) => {
        const f = await usdCoffee();
        try {
          const res = await f.call(surface, { text });
          expect(res.ok).toBe(false);
          const error = (res.ok ? {} : res.error) as {
            code?: string;
            message?: string;
            originalError?: { category?: string; message?: string };
          };
          expect(error.code ?? error.originalError?.category).toBe(
            "VALIDATION_FAILED",
          );
          expect(error.message ?? error.originalError?.message).toContain(
            message,
          );
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      ["an opened leaf account", quoted("Expenses:Food:Coffee")],
      ["an opened parent account", quoted("Expenses:Food")],
    ])("accepts and commits one on %s", async (_case, text) => {
      const f = await usdCoffee();
      try {
        const res = await f.call(surface, { text });
        expect(res.ok).toBe(true);
        expect(
          validationOf(res.ok ? (res.data as Record<string, unknown>) : {}),
        ).toMatchObject({ valid: true, newErrors: [] });
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });
  },
);

// w1/468: a `custom "budget"` dated on or after the close of its account and
// of every account under it matches no spending, as `bea add custom` refuses
// it (w1/467). The appended text is judged as the ledger would hold it: a
// `close` in the same text counts.
describe.each(["rest", "gql", "mcp"] as const)(
  'custom "budget" on an account closed by its date via %s (w1/468)',
  (surface) => {
    const budget = (account: string, day: string) =>
      `${day} custom "budget" ${account} "monthly" 100 USD\n`;
    const CLOSED = (day: string) =>
      `budget account Expenses:Food:Coffee is closed on 2026-03-31 at main.bean:9, on or before the budget's date ${day}, so a budget report would match no spending to it: Beancount refuses every posting to a closed account.`;
    const HINT = (day: string) =>
      `Budget an account still open on ${day} (nearest open: Expenses:Food:Groceries), or open a new one first; or pass \`allowInvalid: true\` to record the budget anyway.`;
    const closedCoffee = async () => {
      const f = await fixture();
      f.state.closes = [
        { account: "Expenses:Food:Coffee", date: "2026-03-31", lineno: 9 },
      ];
      return f;
    };
    type Refusal = {
      code?: string;
      message?: string;
      hint?: string;
      metadata?: { hint?: string };
      originalError?: {
        category?: string;
        message?: string;
        metadata?: { hint?: string };
      };
    };

    it.each(["2026-04-01", "2026-03-31"])(
      "refuses committing one dated %s with VALIDATION_FAILED, the close and the remedy",
      async (day) => {
        const f = await closedCoffee();
        try {
          const res = await f.call(surface, {
            text: budget("Expenses:Food:Coffee", day),
          });
          expect(res.ok).toBe(false);
          const error = (res.ok ? {} : res.error) as Refusal;
          expect(error.code ?? error.originalError?.category).toBe(
            "VALIDATION_FAILED",
          );
          expect(error.message ?? error.originalError?.message).toContain(
            `directive 0: ${CLOSED(day)}`,
          );
          expect(
            error.hint ??
              error.metadata?.hint ??
              error.originalError?.metadata?.hint,
          ).toBe(HINT(day));
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("previews it as invalid, naming it among the new errors", async () => {
      const f = await closedCoffee();
      try {
        const res = await f.call(surface, {
          text: budget("Expenses:Food:Coffee", "2026-04-01"),
          dryRun: true,
        });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, unknown>) : {};
        expect(data.validation ?? data).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(
                `directive 0: ${CLOSED("2026-04-01")}`,
              ),
            },
          ],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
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
        try {
          const res = await f.call(surface, {
            text: budget("Expenses:Food:Coffee", "2026-04-01"),
            allowInvalid: true,
            ...(dryRun && { dryRun: true }),
          });
          expect(res.ok).toBe(true);
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(dryRun ? 0 : 1);
          const data = res.ok ? (res.data as Record<string, unknown>) : {};
          expect(data.validation ?? data).toMatchObject({
            errorsBefore: 0,
            errorsAfter: 1,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(
                  `directive 0: ${CLOSED("2026-04-01")}`,
                ),
              },
            ],
          });
          if (surface === "mcp") {
            expect(data.summary).toContain("1 new bean-check error");
          }
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      [
        "one dated before the close",
        budget("Expenses:Food:Coffee", "2026-03-30"),
      ],
      [
        "a parent with an account under it still open",
        budget("Expenses:Food", "2026-04-01"),
      ],
    ])("accepts %s", async (_label, text) => {
      const f = await closedCoffee();
      try {
        const res = await f.call(surface, { text });
        expect(res.ok).toBe(true);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("names a close in the same text by its place in the text", async () => {
      const f = await fixture();
      try {
        const res = await f.call(surface, {
          text: `2026-03-31 close Expenses:Food:Groceries\n${budget("Expenses:Food:Groceries", "2026-04-01")}`,
        });
        expect(res.ok).toBe(false);
        const error = (res.ok ? {} : res.error) as Refusal;
        expect(error.message ?? error.originalError?.message).toContain(
          "directive 1: budget account Expenses:Food:Groceries is closed on 2026-03-31 at directive 0 of this call, on or before the budget's date 2026-04-01",
        );
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    // w31-routine/603: control proving appendLedgerText refuses a post-close
    // wrong-currency parent budget when the only USD child closed before the
    // budget's date, leaving only a EUR child open.
    it("refuses a parent USD budget dated after the USD child closes, leaving only a EUR child open (w31-routine/603)", async () => {
      const f = await closedCoffee();
      f.state.openCurrencies = {
        "Expenses:Food:Coffee": ["USD"],
        "Expenses:Food:Groceries": ["EUR"],
      };
      try {
        const res = await f.call(surface, {
          text: budget("Expenses:Food", "2026-06-01"),
        });
        expect(res.ok).toBe(false);
        const error = (res.ok ? {} : res.error) as Refusal;
        expect(error.code ?? error.originalError?.category).toBe(
          "VALIDATION_FAILED",
        );
        expect(error.message ?? error.originalError?.message).toContain(
          "directive 0: Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:Groceries at main.bean:3 for EUR), so a USD budget on Expenses:Food would match no spending: budget reports never convert currencies.",
        );
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/276: a budget's amount is a number expression to Beancount, so `40 + 10
// USD` is a USD budget and `50.00EUR` a EUR one. The check read the `+` as the
// currency and refused the first, and never saw the second's.
describe.each(["rest", "gql", "mcp"] as const)(
  'custom "budget" written as arithmetic via %s (w31-routine/276)',
  (surface) => {
    const budget = (amount: string) =>
      `2026-01-01 custom "budget" Expenses:Food:Coffee "monthly" ${amount}`;
    const usdOnly = async () => {
      const f = await fixture();
      f.state.openCurrencies = { "Expenses:Food:Coffee": ["USD"] };
      return f;
    };

    it.each(["40 + 10 USD", "600 / 12 USD", "(40 + 10) USD"])(
      "previews %s on a USD-only account as valid and commits it",
      async (amount) => {
        const f = await usdOnly();
        try {
          const preview = await f.call(surface, {
            text: budget(amount),
            dryRun: true,
          });
          expect(preview.ok).toBe(true);
          const data = preview.ok
            ? (preview.data as Record<string, unknown>)
            : {};
          expect(data.validation ?? data).toMatchObject({
            valid: true,
            newErrors: [],
          });
          const commit = await f.call(surface, { text: budget(amount) });
          expect(commit.ok).toBe(true);
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
        } finally {
          await f.close();
        }
      },
    );

    it.each(["50.00EUR", "(40 + 10) EUR"])(
      "refuses %s on a USD-only account as a EUR budget",
      async (amount) => {
        const f = await usdOnly();
        try {
          const res = await f.call(surface, { text: budget(amount) });
          expect(res.ok).toBe(false);
          const error = (res.ok ? {} : res.error) as {
            code?: string;
            message?: string;
            originalError?: { category?: string; message?: string };
          };
          expect(error.code ?? error.originalError?.category).toBe(
            "VALIDATION_FAILED",
          );
          expect(error.message ?? error.originalError?.message).toContain(
            "directive 0: Expenses:Food:Coffee is opened at main.bean:2 for USD only, so a EUR budget on Expenses:Food:Coffee would match no spending",
          );
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/095: 28-digit engine decimal checks must catch expressions, balance
// tolerances, and compound lot costs while accepting escaped-quote strings
// across MCP, REST, and GraphQL.
describe.each(["rest", "gql", "mcp"] as const)(
  "engine decimal scanner parity via %s (w31-routine/095)",
  (surface) => {
    it.each([
      [
        "arithmetic expression",
        [
          '2026-08-01 * "Cafe" "expr"',
          "  Expenses:Food:Groceries   (1.0000000000000000000000000001 + 0) USD",
          "  Assets:Cash",
        ].join("\n"),
        "1.0000000000000000000000000001",
      ],
      [
        "balance assertion with tolerance",
        "2026-01-02 balance Assets:Cash 200.00000000000000000000000001 ~ 0.01 USD",
        "200.00000000000000000000000001",
      ],
      [
        "compound lot cost",
        [
          '2026-08-01 * "Buy" "lot"',
          "  Assets:Cash 10.00 USD {1.0000000000000000000000000001 # 0 USD}",
          "  Expenses:Food:Groceries",
        ].join("\n"),
        "1.0000000000000000000000000001",
      ],
    ])(
      "refuses %s past 28 digits with BAD_USER_INPUT on dryRun and commit",
      async (_label, text, literal) => {
        const f = await fixture();
        try {
          for (const dryRun of [true, false]) {
            const res = await f.call(surface, { text, dryRun });
            expect(res.ok).toBe(false);
            if (!res.ok) {
              const error = res.error as {
                code?: string;
                message?: string;
                originalError?: { category?: string; message?: string };
              };
              expect(error.code ?? error.originalError?.category).toBe(
                "BAD_USER_INPUT",
              );
              expect(error.message ?? error.originalError?.message).toContain(
                `amount ${literal} has more than 28 significant digits`,
              );
            }
          }
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("accepts a narration with an escaped quote before 30 digits and USD", async () => {
      const f = await fixture();
      try {
        const res = await f.call(surface, {
          text: [
            '2026-08-01 * "Cafe" "ref \\" 123456789012345678901234567890 USD"',
            "  Expenses:Food:Groceries 10.00 USD",
            "  Assets:Cash",
          ].join("\n"),
          dryRun: true,
        });
        expect(res.ok).toBe(true);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/098: inserting into an existing file containing multiline quoted strings
// must never split the string, misread inner date/keyword lines as directives,
// or inject spurious pushtag/pushmeta wrappers on any surface.
describe.each(["rest", "gql", "mcp"] as const)(
  "multiline strings in existing files via %s (w31-routine/098)",
  (surface) => {
    const plainMultilineExisting = [
      'option "title" "T"',
      "",
      '2026-08-29 * "Earlier" "note"',
      "  Expenses:Food:Groceries  2.00 USD",
      "  Assets:Cash",
      "",
      '2026-08-30 * "Landlord" "Monthly rent',
      "line two at column 0",
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n");

    const keywordMultilineExisting = [
      'option "title" "T"',
      "",
      '2026-08-29 * "Earlier" "note"',
      "  Expenses:Food:Groceries  2.00 USD",
      "  Assets:Cash",
      "",
      '2026-08-30 * "Landlord" "Monthly rent',
      "line two at column 0",
      "2020-01-01 open Assets:Fake USD",
      "pushtag #fake",
      // Escaped: an unescaped quote would close the narration, and Beancount
      // would read the lines after it as directives (w31-routine/266).
      'pushmeta fake: \\"x\\"',
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n");

    const coffeeTxn = [
      '2026-08-31 * "Coffee" "Latte"',
      "  Expenses:Food:Groceries  5.00 USD",
      "  Assets:Cash",
    ].join("\n");

    it.each([
      ["plain multiline narration", plainMultilineExisting],
      [
        "multiline narration with date and push lines",
        keywordMultilineExisting,
      ],
    ])(
      "inserts cleanly after a %s on dryRun and commit",
      async (_label, existingFile) => {
        const f = await fixture();
        f.state.files.set("main.bean", existingFile);
        try {
          const dry = await f.call(surface, { text: coffeeTxn, dryRun: true });
          expect(dry.ok).toBe(true);
          const preview = dry.ok ? (dry.data as Record<string, never>) : {};
          const [{ diff }] = preview.diff as { path: string; diff: string }[];
          expect(diff).toContain('+2026-08-31 * "Coffee" "Latte"\n');
          expect(diff).not.toMatch(/^[+-](push|pop)(tag|meta)/m);
          // The appended block must land after the existing entry's postings,
          // never before the closing quote.
          expect(diff.indexOf('end of memo"')).toBeLessThan(
            diff.indexOf('+2026-08-31 * "Coffee" "Latte"'),
          );
          expect(preview.appendedUnsorted).toEqual([]);
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();

          const res = await f.call(surface, { text: coffeeTxn });
          expect(res.ok).toBe(true);
          const data = res.ok ? (res.data as Record<string, never>) : {};
          expect(data.appendedUnsorted).toEqual([]);
          const written = f.state.files.get("main.bean")!;
          expect(written).toBe(`${existingFile}\n${coffeeTxn}\n`);
          const lines = written.split("\n");
          expect(
            (data.wrote as { line: number }[]).map(
              ({ line }) => lines[line - 1],
            ),
          ).toEqual(['2026-08-31 * "Coffee" "Latte"']);
        } finally {
          await f.close();
        }
      },
    );

    it.each(["#", ":", "!", "&", "?", "%"])(
      "keeps date order past a skipped %s line with an unmatched quote (w31-routine/099)",
      async (start) => {
        const existingFile = [
          'option "title" "T"',
          "",
          '2026-08-29 * "Earlier" "note"',
          "  Expenses:Food:Groceries  2.00 USD",
          "  Assets:Cash",
          `${start} a 5" ruler`,
          '2026-08-30 * "Later" "note"',
          "  Expenses:Food:Groceries  1.00 USD",
          "  Assets:Cash",
          "",
        ].join("\n");
        const f = await fixture();
        f.state.files.set("main.bean", existingFile);
        try {
          const dry = await f.call(surface, { text: coffeeTxn, dryRun: true });
          expect(dry.ok).toBe(true);
          const preview = dry.ok ? (dry.data as Record<string, never>) : {};
          const [{ diff }] = preview.diff as { path: string; diff: string }[];
          expect(diff.indexOf('2026-08-30 * "Later" "note"')).toBeLessThan(
            diff.indexOf('+2026-08-31 * "Coffee" "Latte"'),
          );
          expect(preview.appendedUnsorted).toEqual([]);
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();

          const res = await f.call(surface, { text: coffeeTxn });
          expect(res.ok).toBe(true);
          expect(f.state.files.get("main.bean")).toBe(
            `${existingFile}\n${coffeeTxn}\n`,
          );
        } finally {
          await f.close();
        }
      },
    );

    it("inserts cleanly before a multiline-narration entry without corrupting date order", async () => {
      const f = await fixture();
      f.state.files.set("main.bean", keywordMultilineExisting);
      const earlierTxn = [
        '2026-08-29 * "Bakery" "Bread"',
        "  Expenses:Food:Groceries  3.00 USD",
        "  Assets:Cash",
      ].join("\n");
      try {
        const res = await f.call(surface, { text: earlierTxn });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, never>) : {};
        expect(data.appendedUnsorted).toEqual([]);
        const written = f.state.files.get("main.bean")!;
        expect(written.indexOf('2026-08-29 * "Bakery" "Bread"')).toBeLessThan(
          written.indexOf('2026-08-30 * "Landlord" "Monthly rent'),
        );
        expect(written).not.toContain("poptag #fake");
        expect(written).not.toContain("popmeta fake:");
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/100: the engine reads a file past a leading byte-order mark. In front of
// line 1 it hid that line's `pushtag` and date, so an append was stored with
// a tag nobody wrote, or out of date order. The committed file keeps the mark.
describe.each(["rest", "gql", "mcp"] as const)(
  "appending to a file that starts with a byte-order mark via %s (w31-routine/100)",
  (surface) => {
    const BOM = String.fromCharCode(0xfeff);
    const txn = (date: string, narration: string) =>
      [
        `${date} * "qa payee" "${narration}"`,
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
      ].join("\n");

    it("keeps the entry out of a first-line pushtag scope on preview and commit", async () => {
      const scoped = [
        "pushtag #qa-trip",
        txn("2026-09-02", "scoped A"),
        "",
        txn("2026-09-05", "scoped B"),
        "poptag #qa-trip",
        "",
      ].join("\n");
      const text = `${txn("2026-09-03", "appended")}\n`;
      const f = await fixture();
      f.state.files.set("main.bean", `${BOM}${scoped}`);
      try {
        const dry = await f.call(surface, { text, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, never>) : {};
        const [{ diff }] = preview.diff as { path: string; diff: string }[];
        expect(diff).toMatch(/^\+poptag #qa-trip$/m);
        expect(diff).toMatch(/^\+pushtag #qa-trip$/m);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const result = await f.call(surface, { text });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        const written = f.state.files.get("main.bean")!;
        expect(written).toBe(
          [
            `${BOM}pushtag #qa-trip`,
            txn("2026-09-02", "scoped A"),
            "",
            "poptag #qa-trip",
            txn("2026-09-03", "appended"),
            "pushtag #qa-trip",
            "",
            txn("2026-09-05", "scoped B"),
            "poptag #qa-trip",
            "",
          ].join("\n"),
        );
        const lines = written.split("\n");
        expect(
          (data.wrote as { line: number }[]).map(({ line }) => lines[line - 1]),
        ).toEqual(['2026-09-03 * "qa payee" "appended"']);
      } finally {
        await f.close();
      }
    });

    it("puts an entry dated before line 1's entry above it on preview and commit", async () => {
      const file = [
        txn("2026-09-10", "ten"),
        "",
        txn("2026-09-20", "twenty"),
        "",
      ].join("\n");
      const text = `${txn("2026-09-08", "eight")}\n`;
      const f = await fixture();
      f.state.files.set("main.bean", `${BOM}${file}`);
      try {
        const dry = await f.call(surface, { text, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, never>) : {};
        expect(preview.appendedUnsorted).toEqual([]);
        const [{ diff }] = preview.diff as { path: string; diff: string }[];
        // The mark stays the file's first character, so line 1 shows as
        // changed: the new entry takes the mark, and the old line 1 moves down.
        expect(
          diff.indexOf(`+${BOM}2026-09-08 * "qa payee" "eight"`),
        ).toBeGreaterThan(-1);
        expect(
          diff.indexOf(`+${BOM}2026-09-08 * "qa payee" "eight"`),
        ).toBeLessThan(diff.indexOf('+2026-09-10 * "qa payee" "ten"'));
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const result = await f.call(surface, { text });
        expect(result.ok).toBe(true);
        const data = result.ok ? (result.data as Record<string, never>) : {};
        expect(data.appendedUnsorted).toEqual([]);
        expect(data.wrote).toEqual([{ path: "main.bean", line: 1 }]);
        const written = f.state.files.get("main.bean")!;
        expect(
          written.startsWith(`${BOM}2026-09-08 * "qa payee" "eight"`),
        ).toBe(true);
        expect(written.slice(BOM.length).indexOf(BOM)).toBe(-1);
        expect(written.indexOf('2026-09-08 * "qa payee" "eight"')).toBeLessThan(
          written.indexOf('2026-09-10 * "qa payee" "ten"'),
        );
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/108: posting units with no currency, a number flush against its
// currency, and a `custom` value under an unpadded date are all amounts the
// engine reads back rounded. Each is refused on every surface, preview and
// commit alike, and each still commits with 28 digits.
describe.each(["rest", "gql", "mcp"] as const)(
  "amounts written without a spaced currency via %s (w31-routine/108)",
  (surface) => {
    const BIG = "1.0000000000000000000000000000001";
    const FITS = "1.000000000000000000000000001";
    const forms = (amount: string): [string, string, string][] => [
      [
        "posting units with no currency",
        [
          '2026-09-02 * "qa" "no currency"',
          `  Assets:Cash  -${amount}`,
          "  Expenses:Food:Coffee  1.00 USD",
        ].join("\n"),
        `-${amount}`,
      ],
      [
        "a price flush against its currency",
        `2026-09-02 price EUR ${amount}USD`,
        amount,
      ],
      [
        "a custom value under an unpadded date",
        `2026-9-1 custom "qa" ${amount}`,
        amount,
      ],
    ];

    it.each(forms(BIG))(
      "refuses %s with BAD_USER_INPUT on dryRun and commit",
      async (_label, text, literal) => {
        const f = await fixture();
        try {
          for (const dryRun of [true, false]) {
            const res = await f.call(surface, { text, dryRun });
            expect(res.ok).toBe(false);
            const error = (res.ok ? {} : res.error) as {
              code?: string;
              message?: string;
              originalError?: { category?: string; message?: string };
            };
            expect(error.code ?? error.originalError?.category).toBe(
              "BAD_USER_INPUT",
            );
            expect(error.message ?? error.originalError?.message).toContain(
              `amount ${literal} has more than 28 significant digits`,
            );
          }
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    // appendLedgerText reads only `YYYY-MM-DD` heads (w23-routine/240), so it refuses
    // the unpadded `custom` as not a directive whatever its value; the other
    // file writes commit it (file-write-size-parity, source-slice-parity).
    it.each(forms(FITS).filter(([label]) => !label.includes("unpadded")))(
      "still commits %s with 28 digits",
      async (_label, text) => {
        const f = await fixture();
        try {
          const res = await f.call(surface, { text });
          expect(res.ok).toBe(true);
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
          expect(f.state.files.get("main.bean")).toContain(FITS);
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/575: date-glued, quote-glued, extended-date, and trailing
// syntax-recovered `custom` values past 28 digits are refused with
// BAD_USER_INPUT on dryRun and commit across REST, GraphQL, and MCP.
describe.each(["rest", "gql", "mcp"] as const)(
  "date-glued, extended-date, and recovered custom values via %s (w31-routine/575)",
  (surface) => {
    const BIG_FRAC = "0.12345678901234567890123456789";
    const BIG_INT = "123456789012345678901234567890";
    const FITS_FRAC = "0.1234567890123456789012345678";

    it.each([
      ["date-glued custom", `2026-12-12custom "qa" ${BIG_FRAC}`, BIG_FRAC],
      ["date+quote-glued custom", `2026-12-12custom"qa" ${BIG_INT}`, BIG_INT],
      ["5-digit year custom", `02026-12-12 custom "qa" ${BIG_FRAC}`, BIG_FRAC],
      [
        "3-digit month/day custom",
        `2026-012-012 custom "qa" ${BIG_FRAC}`,
        BIG_FRAC,
      ],
      [
        "trailing syntax-recovered custom",
        `2026-12-12 note Assets:Cash "ok" 2026-12-12 custom "qa" ${BIG_FRAC}`,
        BIG_FRAC,
      ],
    ])(
      "refuses %s with BAD_USER_INPUT on dryRun and commit",
      async (_label, text, literal) => {
        const f = await fixture();
        try {
          for (const dryRun of [true, false]) {
            const res = await f.call(surface, { text, dryRun });
            expect(res.ok).toBe(false);
            const error = (res.ok ? {} : res.error) as {
              code?: string;
              message?: string;
              originalError?: { category?: string; message?: string };
            };
            expect(error.code ?? error.originalError?.category).toBe(
              "BAD_USER_INPUT",
            );
            expect(error.message ?? error.originalError?.message).toContain(
              `amount ${literal} has more than 28 significant digits`,
            );
          }
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("still commits a 28-digit date-glued custom directive", async () => {
      const f = await fixture();
      try {
        const res = await f.call(surface, {
          text: `2026-12-12custom "qa" ${FITS_FRAC}`,
        });
        expect(res.ok).toBe(true);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
        expect(f.state.files.get("main.bean")).toContain(FITS_FRAC);
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/584: colon-glued metadata values past 28 digits (`num:123…`,
// `num:-123…`, `num:+123…`, `num:(123…)`, `num:123… USD`, `pushmeta num:123…`)
// are refused with BAD_USER_INPUT on dryRun and commit across REST, GraphQL,
// and MCP, while 28-digit, date, and quoted-string controls still commit.
describe.each(["rest", "gql", "mcp"] as const)(
  "colon-glued metadata values via %s (w31-routine/584)",
  (surface) => {
    const BIG = "12345678901234567890123456789";
    const FITS = "1234567890123456789012345678";

    it.each([
      [
        "colon-glued bare integer",
        `2026-01-01 open Assets:Cash USD\n  num:${BIG}`,
        BIG,
      ],
      [
        "colon-glued negative integer",
        `2026-01-01 open Assets:Cash USD\n  num:-${BIG}`,
        `-${BIG}`,
      ],
      [
        "colon-glued positive integer",
        `2026-01-01 open Assets:Cash USD\n  num:+${BIG}`,
        `+${BIG}`,
      ],
      [
        "colon-glued parenthesized integer",
        `2026-01-01 open Assets:Cash USD\n  num:(${BIG})`,
        BIG,
      ],
      [
        "colon-glued amount with currency",
        `2026-01-01 open Assets:Cash USD\n  num:${BIG} USD`,
        BIG,
      ],
      [
        "pushmeta colon-glued integer",
        [
          `pushmeta num:${BIG}`,
          '2026-09-02 * "qa" "meta"',
          "  Assets:Cash  1.00 USD",
          "  Expenses:Food:Coffee",
          "popmeta num:",
        ].join("\n"),
        BIG,
      ],
    ])(
      "refuses %s with BAD_USER_INPUT on dryRun and commit",
      async (_label, text, literal) => {
        const f = await fixture();
        try {
          for (const dryRun of [true, false]) {
            const res = await f.call(surface, { text, dryRun });
            expect(res.ok).toBe(false);
            const error = (res.ok ? {} : res.error) as {
              code?: string;
              message?: string;
              originalError?: { category?: string; message?: string };
            };
            expect(error.code ?? error.originalError?.category).toBe(
              "BAD_USER_INPUT",
            );
            expect(error.message ?? error.originalError?.message).toContain(
              `amount ${literal} has more than 28 significant digits`,
            );
          }
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      [
        "28-digit colon-glued integer",
        `2026-01-01 open Assets:Cash USD\n  num:${FITS}`,
        FITS,
      ],
      [
        "colon-glued date metadata",
        "2026-01-01 open Assets:Cash USD\n  due:2026-12-12",
        "due:2026-12-12",
      ],
      [
        "colon-glued string metadata holding 29 digits",
        `2026-01-01 open Assets:Cash USD\n  ref:"${BIG}"`,
        `ref:"${BIG}"`,
      ],
    ])("still commits %s", async (_label, text, expected) => {
      const f = await fixture();
      try {
        const res = await f.call(surface, { text });
        expect(res.ok).toBe(true);
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
        expect(f.state.files.get("main.bean")).toContain(expected);
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/271: stock's parser drops the dated directive straight above a column-0
// line whose first token its lexer refuses, and since w31-routine/270 the ledger
// service does too. An entry placed by date straight above such a line was
// previewed and committed as added, and in no balance. It goes below the
// line, on every surface, and the preview checks the file the commit writes.
describe.each(["rest", "gql", "mcp"] as const)(
  "appending above a line Beancount's lexer refuses the start of via %s (w31-routine/271)",
  (surface) => {
    const coffee = [
      '2026-08-30 * "Cafe" "Coffee"',
      "  Expenses:Food:Coffee   4.50 USD",
      "  Assets:Cash           -4.50 USD",
    ].join("\n");
    const tea = [
      '2026-08-31 * "Cafe" "Tea"',
      "  Expenses:Food:Coffee   1.00 USD",
      "  Assets:Cash           -1.00 USD",
    ].join("\n");
    const balance = "2026-09-01 balance Assets:Cash  45.25 USD";
    const file = [
      'option "title" "T"',
      "",
      coffee,
      "remember to ask for a receipt",
      "",
      balance,
      "",
    ].join("\n");
    const written = [
      'option "title" "T"',
      "",
      coffee,
      "remember to ask for a receipt",
      "",
      tea,
      "",
      balance,
      "",
    ].join("\n");

    it("previews and commits the entry below the line", async () => {
      const f = await fixture();
      f.state.files.set("main.bean", file);
      try {
        const dry = await f.call(surface, { text: tea, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, never>) : {};
        expect(preview.appendedUnsorted).toEqual([]);
        const [{ diff }] = preview.diff as { path: string; diff: string }[];
        expect(diff.indexOf(" remember to ask for a receipt")).toBeGreaterThan(
          -1,
        );
        expect(diff.indexOf(" remember to ask for a receipt")).toBeLessThan(
          diff.indexOf('+2026-08-31 * "Cafe" "Tea"'),
        );
        // What the ledger service checked is what the commit writes.
        const checked = f.checkProjectedErrors.mock.calls.flatMap(
          ([, , body]) =>
            body.files
              .filter(({ path }) => path === "main.bean")
              .map(({ content }) =>
                Buffer.from(content, "base64").toString("utf8"),
              ),
        );
        expect(checked).toEqual([written]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const res = await f.call(surface, { text: tea });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, never>) : {};
        expect(f.state.files.get("main.bean")).toBe(written);
        const lines = written.split("\n");
        expect(
          (data.wrote as { line: number }[]).map(({ line }) => lines[line - 1]),
        ).toEqual(['2026-08-31 * "Cafe" "Tea"']);
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/282: a `"` no later one closes, as a half-typed note leaves it, is an
// invalid token to Beancount. Threaded in below it by date, an entry's first
// quote closed it, so the entry was the string's text and in no balance. The
// commit was refused for the invalid tokens the entry's own words became, a
// preview reported them at the entry's line, and allowInvalid committed it
// unread. Every surface refuses it in every mode, naming the note's line.
describe.each(["rest", "gql", "mcp"] as const)(
  "appending below a quote no later one closes via %s (w31-routine/282)",
  (surface) => {
    const note =
      '2026-08-30 note Assets:Cash "qa-20261203-r4 called the bank about the fee';
    const file = [
      'option "title" "T"',
      "",
      "2026-08-29 balance Assets:Cash  49.75 USD",
      note,
      "",
    ].join("\n");
    const tea = [
      '2026-08-31 * "qa-20261203-r4 Tea House" "Tea"',
      "  Expenses:Food:Coffee   3.00 USD",
      "  Assets:Cash",
    ].join("\n");
    const named = (line: number) =>
      `main.bean:${line} opens a string no later quote closes (\`"qa-20261203-r4 called the bank about th…\`): Beancount would read what is added below it as part of that string, so the ledger would never see it. Close or escape that quote first.`;
    const invalid = (lineno: number, token: string) => ({
      message: `Invalid token: '${token}'`,
      source: { filename: "main.bean", lineno },
    });
    // Stock bean-check 3.2.3 on main.bean as written: the note's own tokens
    // until a quote below closes its string, then the tokens after that quote.
    const stock = (files: ReadonlyMap<string, string>) => {
      const lines = (files.get("main.bean") ?? "").split("\n");
      const at = lines.indexOf(note);
      const closer = lines.findIndex(
        (line, index) => index > at && line.includes('"'),
      );
      if (at === -1) return [];
      return closer === -1
        ? [
            '"qa-20261203-r4',
            "called",
            "the",
            "bank",
            "about",
            "the",
            "fee",
          ].map((token) => invalid(at + 1, token))
        : ["qa-20261203-r4", "Tea", 'House"'].map((token) =>
            invalid(closer + 1, token),
          );
    };

    it.each([
      ["a commit", {}],
      ["a commit with allowInvalid", { allowInvalid: true }],
      ["a preview", { dryRun: true }],
      ["a preview with allowInvalid", { dryRun: true, allowInvalid: true }],
    ])(
      "refuses %s, naming the note's line, and writes nothing",
      async (_case, flags) => {
        const f = await fixture();
        f.state.files.set("main.bean", file);
        f.state.errorsOf = stock;
        try {
          const refused = refusal(
            surface,
            await f.call(surface, { text: tea, ...flags }),
          );
          expect(refused.code).toBe("BAD_USER_INPUT");
          expect(refused.message).toBe(named(4));
          expect(refused.hint).toContain("allowInvalid does not help");
          // w31-routine/410: the file update it names is this surface's own; it
          // named MCP's tool without saying whose it was.
          expect(refused.hint).toBe(UNCLOSED_QUOTE_HINT);
          expect(refused.hint).toContain(FILE_UPDATE[surface]);
          expect(f.checkProjectedErrors).not.toHaveBeenCalled();
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
          expect(f.state.files.get("main.bean")).toBe(file);
        } finally {
          await f.close();
        }
      },
    );

    it("names the note's line as the file stands when an include goes in above it", async () => {
      const f = await fixture();
      const included = file.replace(
        'option "title" "T"\n',
        'option "title" "T"\ninclude "txns/2025.bean"\n',
      );
      f.state.files.set("main.bean", included);
      f.state.routeTransactionsTo = "txns/{year}.bean";
      f.state.sourceFiles = ["main.bean", "txns/2025.bean"];
      try {
        // The transaction goes to txns/2026.bean, whose include goes in after
        // line 2; the note with a quote goes to main.bean, below line 5.
        const refused = refusal(
          surface,
          await f.call(surface, {
            text: `${tea}\n\n2026-08-31 note Assets:Cash "paid"`,
            allowInvalid: true,
          }),
        );
        expect(refused.message).toBe(named(5));
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("refuses the include a routed file needs, which would go below the note", async () => {
      const f = await fixture();
      f.state.files.set("main.bean", file);
      f.state.routeTransactionsTo = "txns/{year}.bean";
      f.state.sourceFiles = ["main.bean"];
      try {
        for (const dryRun of [true, false]) {
          const refused = refusal(
            surface,
            await f.call(surface, { text: tea, dryRun, allowInvalid: true }),
          );
          expect(refused.message).toBe(named(4));
        }
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("still commits an entry that holds no quote below the note", async () => {
      const f = await fixture();
      f.state.files.set("main.bean", file);
      f.state.errorsOf = stock;
      const balance = "2026-08-31 balance Assets:Cash  49.75 USD";
      try {
        const res = await f.call(surface, { text: balance });
        expect(res.ok).toBe(true);
        expect(f.state.files.get("main.bean")).toBe(`${file}\n${balance}\n`);
      } finally {
        await f.close();
      }
    });

    it("still commits below a quote Beancount reads inside an invalid token", async () => {
      const f = await fixture();
      const monitor = [
        'option "title" "T"',
        "",
        '2026-08-29 * "BESTBUY" "Dell 27" Monitor"',
        "  Expenses:Food:Coffee   1.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n");
      f.state.files.set("main.bean", monitor);
      try {
        const res = await f.call(surface, { text: tea });
        expect(res.ok).toBe(true);
        expect(f.state.files.get("main.bean")).toBe(`${monitor}\n${tea}\n`);
      } finally {
        await f.close();
      }
    });
  },
);

/**
 * w31-routine/410. The append's own refusals named MCP's file and entry tools on REST
 * and GraphQL too, which have neither. Each now names every surface's file
 * update (and, for a multi-line string, its structured entry write), so the
 * way out a REST or GraphQL client is given exists on its surface.
 */
describe.each(["rest", "gql", "mcp"] as const)(
  "the append's refusals name this surface's own writes via %s (w31-routine/410)",
  (surface) => {
    it.each([
      [
        "a date not spelled YYYY-MM-DD",
        '2026/02/05 * "Cafe" "Coffee"\n  Expenses:Food  4.50 USD\n  Assets:Cash',
        "Beancount reads 2026/02/05 as a date, but appended text takes only YYYY-MM-DD: write 2026/02/05 as 2026-02-05",
        [FILE_UPDATE],
      ],
      [
        "a quoted string that spans lines",
        '2026-02-05 * "Cafe" "line one\nline two"\n  Expenses:Food  4.50 USD\n  Assets:Cash',
        MULTI_LINE_STRING_HINT,
        [FILE_UPDATE, STRUCTURED_ENTRIES],
      ],
      [
        "ledger configuration",
        'option "operating_currency" "EUR"',
        CONFIGURATION_LINE_HINT,
        [FILE_UPDATE],
      ],
    ])("for %s", async (_case, text, hint, names) => {
      const f = await fixture();
      try {
        const refused = refusal(surface, await f.call(surface, { text }));
        expect(refused.code).toBe("BAD_USER_INPUT");
        expect(refused.hint).toEqual(expect.stringContaining(hint));
        for (const name of names) expect(refused.hint).toContain(name[surface]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/498: a leading `;` comment on any directive made `wrote[].line`
// point at the comment line instead of the directive header, causing
// `/reports/entry-ids` to return `null` and wiping `entryHashes` to `[]` for
// the whole batch across REST, GraphQL, and MCP.
describe.each(["rest", "gql", "mcp"] as const)(
  "directives with leading ; comments report header lines and entryHashes via %s (w31-routine/498)",
  (surface) => {
    it.each([
      [
        "a single directive with one leading comment",
        [
          "; qa-20261213-comment",
          '2026-08-25 note Assets:Cash "qa-20261213-commented"',
        ].join("\n"),
        ['2026-08-25 note Assets:Cash "qa-20261213-commented"'],
        ["; qa-20261213-comment"],
      ],
      [
        "a directive with multiple comments and a blank line before the header",
        [
          "; section heading",
          "; extra context",
          "",
          '2026-08-25 note Assets:Cash "qa-20261213-spaced"',
        ].join("\n"),
        ['2026-08-25 note Assets:Cash "qa-20261213-spaced"'],
        [
          '; section heading\n; extra context\n\n2026-08-25 note Assets:Cash "qa-20261213-spaced"',
        ],
      ],
      [
        "a multi-directive batch where only the first has a leading comment",
        [
          "; qa-20261213-comment",
          '2026-08-25 note Assets:Cash "qa-20261213-commented"',
          "",
          '2026-08-26 note Assets:Cash "qa-20261213-plain"',
        ].join("\n"),
        [
          '2026-08-25 note Assets:Cash "qa-20261213-commented"',
          '2026-08-26 note Assets:Cash "qa-20261213-plain"',
        ],
        ["; qa-20261213-comment"],
      ],
    ])(
      "preserves comments, reports header lines, and resolves every hash for %s",
      async (_case, text, expectedHeaders, preservedSnippets) => {
        const f = await fixture();
        try {
          const res = await f.call(surface, { text });
          expect(res.ok).toBe(true);
          const data = res.ok ? (res.data as Record<string, never>) : {};
          const written = f.state.files.get("main.bean")!;
          const lines = written.split("\n");
          for (const snippet of preservedSnippets) {
            expect(written).toContain(snippet);
          }
          const wrote = data.wrote as { path: string; line: number }[];
          expect(wrote.map(({ line }) => lines[line - 1])).toEqual(
            expectedHeaders,
          );
          expect(data.entryHashes).toEqual(
            wrote.map(({ path, line }) => `hash-${path}:${line}`),
          );
        } finally {
          await f.close();
        }
      },
    );

    it("still refuses a leading comment whose quote would close an unclosed string above", async () => {
      const f = await fixture();
      const file = [
        'option "title" "T"',
        "",
        "2026-08-29 balance Assets:Cash  49.75 USD",
        '2026-08-30 note Assets:Cash "unclosed quote',
        "",
      ].join("\n");
      f.state.files.set("main.bean", file);
      try {
        const refused = refusal(
          surface,
          await f.call(surface, {
            text: [
              '; comment with " quote',
              '2026-08-31 note Assets:Cash "paid"',
            ].join("\n"),
            allowInvalid: true,
          }),
        );
        expect(refused.code).toBe("BAD_USER_INPUT");
        expect(refused.message).toContain("main.bean:4");
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/551: stock Beancount, rustledger and Fava require no whitespace
// adjacent to quoted strings and unescape string literals (`cunescape`), so
// `custom"budget"`, `custom "bud\get"`, `Account"monthly"`, `"Account""monthly"`
// and `"monthly"100 EUR` must route to `budget_file` and run unopened-account,
// closed-account and unmatched-currency checks on every surface.
describe.each(["rest", "gql", "mcp"] as const)(
  'custom "budget" tight spacing and string escapes via %s (w31-routine/551)',
  (surface) => {
    const UNOPENED =
      "directive 0: budget account Expenses:NeverOpened is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries";
    const CLOSED =
      "directive 0: budget account Expenses:Food:Coffee is closed on 2026-03-31 at main.bean:9, on or before the budget's date 2026-04-01";
    const FOREIGN =
      "directive 0: Expenses:Food:Coffee is opened at main.bean:2 for USD only, so a EUR budget on Expenses:Food:Coffee would match no spending";

    const budgetFixture = async () => {
      const f = await fixture();
      f.state.openCurrencies = { "Expenses:Food:Coffee": ["USD"] };
      f.state.closes = [
        { account: "Expenses:Food:Coffee", date: "2026-03-31", lineno: 9 },
      ];
      return f;
    };

    type Validation = { valid: boolean; newErrors: { message: string }[] };
    const validationOf = (data: Record<string, unknown>) =>
      (data.validation ?? data) as Validation;

    it.each([
      [
        'custom"budget"',
        '2026-09-01 custom"budget" Expenses:Food:Groceries "monthly" 400.00 USD',
      ],
      [
        'custom "bud\\get"',
        String.raw`2026-09-01 custom "bud\get" Expenses:Food:Groceries "monthly" 400.00 USD`,
      ],
    ])(
      'routes %s to budget_file while keeping custom"other" in default_file',
      async (_label, line) => {
        const f = await fixture();
        f.state.routeBudgetsTo = "budgets.bean";
        f.state.sourceFiles = ["main.bean"];
        try {
          const dry = await f.call(surface, { text: line, dryRun: true });
          expect(dry.ok).toBe(true);
          const preview = dry.ok ? (dry.data as Record<string, never>) : {};
          expect(
            (preview.diff as { path: string }[]).map(({ path }) => path),
          ).toEqual(["budgets.bean", "main.bean"]);

          const commit = await f.call(surface, { text: line });
          expect(commit.ok).toBe(true);
          expect(f.state.files.get("budgets.bean")).toBe(`${line}\n`);

          const other = await f.call(surface, {
            text: '2026-09-01 custom"other" "x"',
            dryRun: true,
          });
          expect(other.ok).toBe(true);
          const otherPreview = other.ok
            ? (other.data as Record<string, never>)
            : {};
          expect(
            (otherPreview.diff as { path: string }[]).map(({ path }) => path),
          ).toEqual(["main.bean"]);
        } finally {
          await f.close();
        }
      },
    );

    const invalidCases = [
      [
        'unopened custom"budget"',
        '2026-02-10 custom"budget" Expenses:NeverOpened "monthly" 100.00 USD',
        UNOPENED,
      ],
      [
        'unopened custom "bud\\get"',
        String.raw`2026-02-10 custom "bud\get" Expenses:NeverOpened "monthly" 100.00 USD`,
        UNOPENED,
      ],
      [
        'closed custom"budget"',
        '2026-04-01 custom"budget" Expenses:Food:Coffee "monthly" 100.00 USD',
        CLOSED,
      ],
      [
        'closed custom "bud\\get"',
        String.raw`2026-04-01 custom "bud\get" Expenses:Food:Coffee "monthly" 100.00 USD`,
        CLOSED,
      ],
      [
        'currency-mismatched custom"budget"',
        '2026-02-10 custom"budget" Expenses:Food:Coffee "monthly" 100.00 EUR',
        FOREIGN,
      ],
      [
        'currency-mismatched Account"monthly"',
        '2026-02-10 custom "budget" Expenses:Food:Coffee"monthly" 100.00 EUR',
        FOREIGN,
      ],
      [
        'currency-mismatched "Account""monthly"',
        '2026-02-10 custom "budget" "Expenses:Food:Coffee""monthly" 100.00 EUR',
        FOREIGN,
      ],
      [
        'currency-mismatched "monthly"100.00 EUR',
        '2026-02-10 custom "budget" Expenses:Food:Coffee "monthly"100.00 EUR',
        FOREIGN,
      ],
      [
        "currency-mismatched all tight + escaped type",
        String.raw`2026-02-10 custom"bud\get"Expenses:Food:Coffee"monthly"100.00EUR`,
        FOREIGN,
      ],
      [
        "unopened date-glued custom (w31-routine/568)",
        '2026-02-10custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
        UNOPENED,
      ],
      [
        "closed date-glued custom (w31-routine/568)",
        '2026-04-01custom "budget" Expenses:Food:Coffee "monthly" 100.00 USD',
        CLOSED,
      ],
      [
        "currency-mismatched date-glued custom (w31-routine/568)",
        '2026-02-10custom"budget"Expenses:Food:Coffee"monthly"100.00EUR',
        FOREIGN,
      ],
    ] as const;

    it.each(invalidCases)(
      "previews %s as valid: false and refuses committing with VALIDATION_FAILED",
      async (_label, text, message) => {
        const f = await budgetFixture();
        try {
          const dry = await f.call(surface, { text, dryRun: true });
          expect(dry.ok).toBe(true);
          expect(
            validationOf(dry.ok ? (dry.data as Record<string, unknown>) : {}),
          ).toMatchObject({
            valid: false,
            newErrors: [{ message: expect.stringContaining(message) }],
          });

          const commit = await f.call(surface, { text });
          expect(commit.ok).toBe(false);
          const refused = refusal(surface, commit);
          expect(refused.code).toBe("VALIDATION_FAILED");
          expect(refused.message).toContain(message);
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/600: auto-routing interleaved directives across multiple files
// returned `wrote` and `entryHashes` grouped by target file instead of input
// text order, silently swapping `entryHashes[i]` across surfaces.
describe.each(["rest", "gql", "mcp"] as const)(
  "interleaved multi-file auto-routing preserves input text order via %s (w31-routine/600)",
  (surface) => {
    it("reports wrote and entryHashes in input text order when routing by directive type", async () => {
      const f = await fixture();
      f.state.routeAccountsTo = "qa-acc.bean";
      f.state.routeTransactionsTo = "qa-txn.bean";
      f.state.files.set("qa-acc.bean", "2025-01-01 open Assets:Existing USD\n");
      f.state.files.set(
        "qa-txn.bean",
        '2025-01-01 * "Existing" ""\n  Assets:Existing  1 USD\n  Equity:Opening-Balances\n',
      );
      const text = [
        "2026-01-01 open Assets:QA:RouteA USD",
        '2026-01-02 * "qa-route-txn"',
        "  Assets:QA:RouteA  10 USD",
        "  Equity:Opening-Balances",
        "2026-01-03 open Assets:QA:RouteB USD",
      ].join("\n");
      try {
        const dry = await f.call(surface, { text, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, unknown>) : {};
        expect(preview.count).toBe(3);
        expect(preview.wrote).toEqual([]);
        expect(preview.entryHashes).toEqual([]);
        expect(
          (preview.diff as { path: string }[]).map(({ path }) => path),
        ).toEqual(["qa-acc.bean", "qa-txn.bean"]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        expect(f.getProjectedEntryIds).not.toHaveBeenCalled();

        const res = await f.call(surface, { text });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, unknown>) : {};
        const wrote = data.wrote as { path: string; line: number }[];
        expect(wrote).toEqual([
          { path: "qa-acc.bean", line: 3 },
          { path: "qa-txn.bean", line: 5 },
          { path: "qa-acc.bean", line: 5 },
        ]);
        expect(
          wrote.map(
            ({ path, line }) => f.state.files.get(path)!.split("\n")[line - 1],
          ),
        ).toEqual([
          "2026-01-01 open Assets:QA:RouteA USD",
          '2026-01-02 * "qa-route-txn"',
          "2026-01-03 open Assets:QA:RouteB USD",
        ]);
        expect(data.entryHashes).toEqual([
          "hash-qa-acc.bean:3",
          "hash-qa-txn.bean:5",
          "hash-qa-acc.bean:5",
        ]);
      } finally {
        await f.close();
      }
    });

    it("reports wrote and entryHashes in input text order across {year} templates", async () => {
      const f = await fixture();
      f.state.routeTransactionsTo = "txns/{year}.bean";
      f.state.files.set("txns/2025.bean", "");
      f.state.files.set("txns/2026.bean", "");
      const txn = (date: string, payee: string) =>
        [
          `${date} * "${payee}" "Coffee"`,
          "  Expenses:Food    4.50 USD",
          "  Assets:Cash     -4.50 USD",
        ].join("\n");
      const text = [
        txn("2025-09-01", "Late2025"),
        txn("2026-02-05", "Mid2026"),
        txn("2025-02-01", "Early2025"),
      ].join("\n\n");
      try {
        const dry = await f.call(surface, { text, dryRun: true });
        expect(dry.ok).toBe(true);
        const preview = dry.ok ? (dry.data as Record<string, unknown>) : {};
        expect(preview.wrote).toEqual([]);
        expect(preview.entryHashes).toEqual([]);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();

        const res = await f.call(surface, { text });
        expect(res.ok).toBe(true);
        const data = res.ok ? (res.data as Record<string, unknown>) : {};
        const wrote = data.wrote as { path: string; line: number }[];
        expect(wrote.map(({ path }) => path)).toEqual([
          "txns/2025.bean",
          "txns/2026.bean",
          "txns/2025.bean",
        ]);
        expect(
          wrote.map(
            ({ path, line }) => f.state.files.get(path)!.split("\n")[line - 1],
          ),
        ).toEqual([
          '2025-09-01 * "Late2025" "Coffee"',
          '2026-02-05 * "Mid2026" "Coffee"',
          '2025-02-01 * "Early2025" "Coffee"',
        ]);
        expect(data.entryHashes).toEqual(
          wrote.map(({ path, line }) => `hash-${path}:${line}`),
        );
      } finally {
        await f.close();
      }
    });
  },
);
