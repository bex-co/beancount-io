import "reflect-metadata";
import { createHash } from "node:crypto";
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
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { FavaApiError } from "@/foundation/fava/api-client";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { DomainError } from "@/shared/errors";
import { fakeRedisIdempotencyState } from "@/foundation/redis/__tests__/fake-redis-idempotency";

jest.mock(
  "@/foundation/redis/redis-idempotency",
  () =>
    jest.requireActual("@/foundation/redis/__tests__/fake-redis-idempotency")
      .fakeRedisIdempotency,
);

/**
 * w31-routine/007 — two entry writes at once, on all three surfaces.
 *
 * `appendLedgerText` and `addLedgerEntries` read the file, check the
 * projection, then commit against the sha they read. A write that landed in
 * between made the ledger refuse the commit, and the loser was told to retry
 * "with that `sha`", an argument neither write takes. The fake ledger here
 * holds real file content, versions it by content, and lands a rival write
 * between a commit's read and its commit, as a concurrent caller would. Every
 * case runs the real service, workflow and writer behind each adapter.
 *
 * w23-routine/548 — a commit whose answer is lost. The fake keeps every
 * commit, so a repeat can look for the one it made before.
 */

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};

const MAIN = ['option "title" "T"', "", "2026-01-01 open Assets:Cash", ""].join(
  "\n",
);
const OURS = "Assets:Ours";
const RIVAL = "Assets:Rival";
const openLine = (account: string) => `2026-02-01 open ${account}`;
const LOST_RACE =
  "Ledger file conflict: the ledger changed under a concurrent write; re-read it and retry";

/** The blob id git gives a file, as Gitea names its version. */
const versionOf = (content: string) =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(content)}\0${content}`)
    .digest("hex");
const decode = (base64: string) => Buffer.from(base64, "base64").toString();
const opened = (content: string) =>
  [...content.matchAll(/^\d{4}-\d{2}-\d{2} open (\S+)/gm)].map(
    (match) => match[1]!,
  );
/** bean-check's verdict over the fake: an account opened twice. */
const duplicateOpens = (contents: Iterable<string>) => {
  const accounts = [...contents].flatMap(opened);
  return [
    ...new Set(
      accounts.filter((account, i) => accounts.indexOf(account) !== i),
    ),
  ].map((account) => ({
    message: `Duplicate open directive for ${account}`,
    source: null,
  }));
};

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
beforeEach(() => {
  clearRateLimitShadows();
  fakeRedisIdempotencyState.reset();
});

type Surface = "rest" | "gql" | "mcp";
type Tool = "appendLedgerText" | "addLedgerEntries";
type Outcome = {
  ok: boolean;
  code?: string;
  hint?: string;
  requestInProgress?: unknown;
  reasonCode?: unknown;
};

/**
 * The machine fields a CONFLICT may carry past its code (w31-routine/391), read from
 * where each surface's client reads them, and kept only when present so a
 * refusal without them says so.
 */
const conflictFields = (source: Record<string, unknown> | undefined) => ({
  ...(source?.requestInProgress !== undefined && {
    requestInProgress: source.requestInProgress,
  }),
  ...(source?.reasonCode !== undefined && { reasonCode: source.reasonCode }),
});

/** How one commit request goes; `commit` runs it in the repository. */
type Fate = (commit: () => unknown) => unknown;

async function fixture() {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const state = {
    files: new Map([["main.bean", MAIN]]),
    /** The files each commit left, by its sha, oldest first. */
    history: [] as { sha: string; files: Map<string, string> }[],
    /** What becomes of the next commit requests; past them, each is answered. */
    fates: [] as Fate[],
    /** Accounts concurrent writers open, one landing ahead of each commit. */
    rivals: [] as string[],
    /** Commits that reached the repository, landed or refused. */
    attempts: 0,
    /** While set, every commit waits on it: a write still in flight. */
    hold: undefined as Promise<void> | undefined,
  };
  const main = () => state.files.get("main.bean")!;
  const record = () => {
    const sha = createHash("sha1")
      .update(`commit ${state.history.length}`)
      .digest("hex");
    state.history.push({ sha, files: new Map(state.files) });
    return sha;
  };
  record();
  const write = (account: string) => {
    state.files.set("main.bean", `${main()}${openLine(account)}\n`);
    record();
  };
  const meet = (commit: () => unknown) => {
    const fate = state.fates.shift();
    return fate ? fate(commit) : commit();
  };
  // Another caller's append lands between this commit's read and the commit.
  const landRival = () => {
    const account = state.rivals.shift();
    if (account) write(account);
  };

  // The ledger service's file commit: Gitea's compare-and-swap on each sha.
  const changeLedgerFiles = jest.fn(
    async (
      _o: string,
      _n: string,
      body: {
        files: {
          operation: string;
          path: string;
          content?: string;
          sha?: string;
        }[];
      },
    ) => {
      await state.hold;
      return meet(() => {
        state.attempts += 1;
        landRival();
        for (const file of body.files) {
          const current = state.files.get(file.path);
          if (
            file.operation === "update" &&
            (current === undefined || versionOf(current) !== file.sha)
          )
            throw new FavaApiError(LOST_RACE, 409, { error: LOST_RACE });
        }
        for (const file of body.files)
          state.files.set(file.path, decode(file.content ?? ""));
        return envelope({ commit: record() });
      });
    },
  );

  // The ledger service's bulk route: read, check the projection, commit
  // once against the sha it read (backend-cluster/ledger `addBulkEntries`).
  // With a `base` it reads that commit's files, and a dry run answers the
  // commit since that made the same write.
  const addBulkEntries = jest.fn(
    async (
      _o: string,
      _n: string,
      body: {
        entries: { type: string; item: { date: string; account: string } }[];
        allowInvalid?: boolean;
        dryRun?: boolean;
        base?: string;
      },
    ) => {
      const at = state.history.findIndex(({ sha }) => sha === body.base);
      const read = state.history[at]?.files.get("main.bean") ?? main();
      const text = body.entries
        .map(({ item }) => `${item.date} open ${item.account}\n`)
        .join("");
      const before = duplicateOpens([read]);
      const after = duplicateOpens([`${read}${text}`]);
      const added = after.length - before.length;
      if (added > 0 && body.allowInvalid !== true) {
        const detail = after.map((error) => error.message).join("; ");
        throw new FavaApiError(detail, 400, {
          error: `adding these entries would introduce ${added} new bean-check error: ${detail}`,
          code: "NEW_LEDGER_ERRORS",
          details: { count: added, detail },
        });
      }
      const projection = {
        errors_before: before.length,
        errors_after: after.length,
        new_errors: after.slice(before.length),
      };
      const hashes = body.entries.map((_entry, i) => `hash-${i}`);
      const landed = state.history
        .slice(at + 1)
        .find(({ files }) => files.get("main.bean") === `${read}${text}`);
      if (body.dryRun === true && body.base && landed)
        return envelope({
          entry_hashes: hashes,
          included_files: [],
          commit: landed.sha,
          ...projection,
        });
      if (body.dryRun === true)
        return envelope({
          entry_hashes: [],
          included_files: [],
          preview: [{ path: "main.bean", text }],
          ...projection,
        });
      await state.hold;
      return meet(() => {
        state.attempts += 1;
        landRival();
        if (versionOf(main()) !== versionOf(read))
          throw new FavaApiError(LOST_RACE, 409, { error: LOST_RACE });
        state.files.set("main.bean", `${read}${text}`);
        return envelope({
          entry_hashes: hashes,
          included_files: [],
          commit: record(),
          ...projection,
        });
      });
    },
  );

  const project = (files: { path: string; content: string | null }[]) => {
    const projected = new Map(state.files);
    for (const file of files)
      if (file.content !== null) projected.set(file.path, decode(file.content));
    return projected;
  };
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
        repoGetAllCommits: async () =>
          envelope([{ sha: state.history.at(-1)!.sha }]),
      },
      reports: {
        getLedgerBcioOptions: async () =>
          envelope({ default_file: "main.bean" }),
        checkProjectedErrors: async (
          _o: string,
          _n: string,
          body: { files: { path: string; content: string | null }[] },
        ) => envelope(duplicateOpens(project(body.files).values())),
        getProjectedSourceFiles: async (
          _o: string,
          _n: string,
          body: { files: { path: string; content: string | null }[] },
        ) => envelope([...project(body.files).keys()]),
        getProjectedEntryIds: async (
          _o: string,
          _n: string,
          body: { locations: { path: string; line: number }[] },
        ) =>
          envelope({
            entry_hashes: body.locations.map(
              ({ path, line }) => `hash-${path}:${line}`,
            ),
          }),
      },
      ledgers: {
        getLedgerFile: async (_o: string, _n: string, q: { path: string }) =>
          envelope(
            state.files.has(q.path)
              ? { path: q.path, sha: versionOf(state.files.get(q.path)!) }
              : null,
          ),
        getLedgerFilesContent: async (
          _o: string,
          _n: string,
          body: { files: string[] },
        ) =>
          envelope(
            body.files
              .filter((path) => state.files.has(path))
              .map((path) => ({
                path,
                sha: versionOf(state.files.get(path)!),
                content: state.files.get(path),
              })),
          ),
        changeLedgerFiles,
      },
    }),
  };
  // The Git host itself, for a commit nobody answered.
  const gitea = {
    repos: {
      repoGetAllCommits: async (
        _o: string,
        _n: string,
        q: { path: string; not?: string },
      ) => {
        const since = state.history.findIndex(({ sha }) => sha === q.not);
        const changed = state.history.filter(
          ({ files }, index) =>
            index > since &&
            files.get(q.path) !== state.history[index - 1]?.files.get(q.path),
        );
        if (changed.length === 0) throw { status: 404 };
        return { data: changed.reverse().map(({ sha }) => ({ sha })) };
      },
      repoGetContents: async (
        _o: string,
        _n: string,
        path: string,
        { ref }: { ref: string },
      ) => {
        const text = state.history
          .find(({ sha }) => sha === ref)
          ?.files.get(path);
        if (text === undefined) throw { status: 404 };
        return {
          data: {
            sha: versionOf(text),
            content: Buffer.from(text).toString("base64"),
          },
        };
      },
    },
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: identity.userId, ledger_username: "alice" }),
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
      { getUserApiClient: async () => gitea as never },
    ),
  );
  resolver = new LedgerEntryMutationResolver(service);
  const rest = await startV1TestServer(
    { services: { ledgerEntry: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    {
      identity,
      ledgerEntryService: service,
      services: { ledgerData: { getErrors: async () => [] } },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "entry-write-race-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  /** One write that opens `account`, sent the way each surface spells it. */
  const call = async (
    tool: Tool,
    surface: Surface,
    account: string,
    requestId?: string,
  ): Promise<Outcome> => {
    const text = `${openLine(account)}\n`;
    const entry = { date: "2026-02-01", account };
    const id = requestId === undefined ? {} : { requestId };
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/${tool === "appendLedgerText" ? "directives/text" : "entries"}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            tool === "appendLedgerText"
              ? { text, ...id }
              : { entries: [{ type: "open", entry }], ...id },
          ),
        },
      );
      const body = await response.json();
      return response.status === 200
        ? { ok: true }
        : {
            ok: false,
            code: body.error.code,
            hint: body.error.metadata?.hint,
            ...conflictFields(body.error.metadata),
          };
    }
    if (surface === "gql") {
      const result = await graphql({
        schema,
        source:
          tool === "appendLedgerText"
            ? 'mutation($text:String!,$requestId:String) { appendLedgerText(ledgerId:"alice/main",text:$text,requestId:$requestId) { success } }'
            : 'mutation($entries:[AddEntryInput!]!,$requestId:String) { bulkEntries(ledgerId:"alice/main",entries:$entries,requestId:$requestId) { success } }',
        variableValues: {
          text,
          entries: [{ type: "OPEN", open: entry }],
          ...id,
        },
        contextValue: {
          identity,
          getCurrentIdentity: () => identity,
          platform: "web",
        },
      });
      const error = result.errors?.[0]?.originalError as
        | DomainError
        | undefined;
      // What a GraphQL client reads: the extensions on the wire.
      const wire =
        result.errors &&
        formatError(result.errors[0]!.toJSON(), result.errors[0]!).extensions;
      return result.errors
        ? {
            ok: false,
            code: error?.category,
            hint: (error?.metadata as { hint?: string } | undefined)?.hint,
            ...conflictFields(wire),
          }
        : { ok: true };
    }
    const result = await client.callTool({
      name: tool,
      arguments:
        tool === "appendLedgerText"
          ? { text, ...id }
          : { entries: [{ type: "open", entry }], ...id },
    });
    const structured = result.structuredContent as {
      error?: { code: string; hint?: string } & Record<string, unknown>;
    };
    return result.isError
      ? {
          ok: false,
          code: structured.error?.code,
          hint: structured.error?.hint,
          ...conflictFields(structured.error),
        }
      : { ok: true };
  };

  return {
    state,
    main,
    write,
    call,
    service,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const cases = (["appendLedgerText", "addLedgerEntries"] as const).flatMap(
  (tool) => (["rest", "gql", "mcp"] as const).map((surface) => [tool, surface]),
) as [Tool, Surface][];

describe("an entry write that loses the race to a concurrent write", () => {
  it.each(cases)(
    "%s re-reads the file and commits on top of the winner via %s",
    async (tool, surface) => {
      const f = await fixture();
      f.state.rivals = [RIVAL];
      try {
        expect(await f.call(tool, surface, OURS)).toEqual({ ok: true });
        // Both appends landed, the winner's first: nothing was clobbered.
        expect(opened(f.main())).toEqual(["Assets:Cash", RIVAL, OURS]);
        expect(f.state.attempts).toBe(2);
      } finally {
        await f.close();
      }
    },
  );

  it.each(cases)(
    "%s re-checks the fresh content and refuses what it would break via %s",
    async (tool, surface) => {
      const f = await fixture();
      // The winner opened the same account, so this open is now a duplicate.
      f.state.rivals = [OURS];
      try {
        const outcome = await f.call(tool, surface, OURS);
        expect(outcome).toMatchObject({ ok: false, code: "VALIDATION_FAILED" });
        expect(opened(f.main())).toEqual(["Assets:Cash", OURS]);
        // Refused by the check: the second attempt never reached a commit.
        expect(f.state.attempts).toBe(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each(cases)(
    "%s is CONFLICT after 3 lost races, with a hint to resend the call that names no sha, via %s",
    async (tool, surface) => {
      const f = await fixture();
      f.state.rivals = ["Assets:R1", "Assets:R2", "Assets:R3", "Assets:R4"];
      try {
        const outcome = await f.call(tool, surface, OURS);
        expect(outcome).toMatchObject({ ok: false, code: "CONFLICT" });
        // Not the in-flight conflict: an agent must not wait for a replay
        // that will never come (w31-routine/391).
        expect(outcome).not.toHaveProperty("requestInProgress");
        expect(outcome).not.toHaveProperty("reasonCode");
        expect(outcome.hint).toMatch(/Send the same call again/);
        expect(outcome.hint).toMatch(/`requestId`/);
        expect(outcome.hint).not.toMatch(/sha/);
        expect(f.state.attempts).toBe(3);
        expect(opened(f.main())).not.toContain(OURS);
      } finally {
        await f.close();
      }
    },
  );

  it.each(cases)(
    "%s resent with the same requestId after the attempts ran out writes once via %s",
    async (tool, surface) => {
      const f = await fixture();
      f.state.rivals = ["Assets:R1", "Assets:R2", "Assets:R3"];
      try {
        const refused = await f.call(tool, surface, OURS, "req-race");
        expect(refused).toMatchObject({ ok: false, code: "CONFLICT" });
        // The refusal released the id, so the resend the hint asks for runs.
        expect(await f.call(tool, surface, OURS, "req-race")).toEqual({
          ok: true,
        });
        // And a repeat after that replays it instead of writing again.
        expect(await f.call(tool, surface, OURS, "req-race")).toEqual({
          ok: true,
        });
        expect(opened(f.main()).filter((a) => a === OURS)).toHaveLength(1);
        expect(f.state.attempts).toBe(4);
      } finally {
        await f.close();
      }
    },
  );
});

describe("two writes at once with the same requestId (w31-routine/391)", () => {
  it.each(cases)(
    "%s refuses the one sent while the other writes, with requestInProgress and its reasonCode, via %s",
    async (tool, surface) => {
      const f = await fixture();
      let release!: () => void;
      f.state.hold = new Promise<void>((resolve) => (release = resolve));
      try {
        const pair = [
          f.call(tool, surface, OURS, "req-twin"),
          f.call(tool, surface, OURS, "req-twin"),
        ];
        // The winner is held at its commit, so the first to settle is the
        // repeat the idempotency claim refused.
        const refused = await Promise.race(pair);
        expect(refused).toEqual({
          ok: false,
          code: "CONFLICT",
          hint: expect.stringContaining("same requestId"),
          requestInProgress: true,
          reasonCode: "REQUEST_IN_PROGRESS",
        });
        release();
        const settled = await Promise.all(pair);
        expect(settled.filter((outcome) => outcome.ok)).toHaveLength(1);
        // The retry the refusal asks for replays the committed write.
        expect(await f.call(tool, surface, OURS, "req-twin")).toEqual({
          ok: true,
        });
        expect(opened(f.main()).filter((a) => a === OURS)).toHaveLength(1);
        expect(f.state.attempts).toBe(1);
      } finally {
        release();
        await f.close();
      }
    },
  );
});

describe("a repeat of a write whose answer was lost (w23-routine/548)", () => {
  const lost = {
    "a dropped connection": () => new FavaApiError("Unknown API error"),
    "a 502": () => new FavaApiError("Unknown API error", 502),
    "a 504": () => new FavaApiError("Unknown API error", 504),
    "no answer in 90 seconds": () =>
      new FavaApiError("Fava API request timed out", 504, undefined, true),
  };
  /** The commit lands and its answer is lost. */
  const landsThen =
    (failure: () => Error): Fate =>
    (commit) => {
      commit();
      throw failure();
    };
  const never =
    (failure: () => Error): Fate =>
    () => {
      throw failure();
    };
  const ours = (content: string) =>
    opened(content).filter((account) => account === OURS).length;

  const everyLoss = cases.flatMap(([tool, surface]) =>
    Object.entries(lost).map(
      ([name, failure]) => [tool, surface, name, failure] as const,
    ),
  );

  it.each(everyLoss)(
    "%s via %s answers the commit that landed before %s",
    async (tool, surface, _name, failure) => {
      const f = await fixture();
      f.state.fates = [landsThen(failure)];
      try {
        expect(await f.call(tool, surface, OURS, "lost")).toMatchObject({
          ok: false,
          code: "SERVICE_UNAVAILABLE",
        });
        expect(ours(f.main())).toBe(1);
        // Another client's write goes on top before the repeat.
        f.write(RIVAL);
        for (let repeat = 0; repeat < 2; repeat += 1) {
          expect(await f.call(tool, surface, OURS, "lost")).toEqual({
            ok: true,
          });
        }
        expect(opened(f.main())).toEqual(["Assets:Cash", OURS, RIVAL]);
        expect(f.state.attempts).toBe(1);
      } finally {
        await f.close();
      }
    },
  );

  it("answers what the lost answer said: where, which hashes, which commit", async () => {
    const f = await fixture();
    const text = `${openLine(OURS)}\n`;
    const entry = { date: "2026-02-01", account: RIVAL };
    const append = () =>
      f.service.appendDirectiveText(identity, "alice", "main", { text }, "t");
    const add = () =>
      f.service.addBulkEntries(
        identity,
        "alice",
        "main",
        [{ type: "open", entry }],
        "web",
        false,
        false,
        "e",
      );
    try {
      for (const [write, file, hash] of [
        [append, { path: "main.bean", line: 5 }, "hash-main.bean:5"],
        [add, "main.bean", "hash-0"],
      ] as const) {
        f.state.fates = [landsThen(lost["a 502"])];
        await expect(write()).rejects.toThrow();
        const commit = f.state.history.at(-1)!.sha;
        f.write(`Assets:Later:${commit.slice(0, 4).toUpperCase()}`);
        const answer = await write();
        expect(answer).toMatchObject({
          success: true,
          dryRun: false,
          entryHashes: [hash],
          commit,
        });
        expect("wrote" in answer ? answer.wrote : answer.files).toEqual([file]);
        // And the next repeat replays that, as it would any first result.
        expect(await write()).toEqual(answer);
      }
    } finally {
      await f.close();
    }
  });

  it.each(everyLoss)(
    "%s via %s writes once when nothing landed before %s",
    async (tool, surface, _name, failure) => {
      const f = await fixture();
      f.state.fates = [never(failure), never(failure)];
      try {
        for (const ok of [false, false, true, true]) {
          expect(await f.call(tool, surface, OURS, "lost")).toMatchObject({
            ok,
          });
        }
        expect(opened(f.main())).toEqual(["Assets:Cash", OURS]);
      } finally {
        await f.close();
      }
    },
  );

  // The gateway gave up on the first attempt; the ledger is still at it.
  it.each(cases)(
    "%s writes once when the first attempt lands late, via %s",
    async (tool, surface) => {
      const f = await fixture();
      let late!: () => unknown;
      f.state.fates = [
        (commit) => {
          late = commit;
          throw lost["no answer in 90 seconds"]();
        },
        // It lands just ahead of the repeat's own commit.
        (commit) => {
          late();
          return commit();
        },
      ];
      try {
        expect((await f.call(tool, surface, OURS, "late")).ok).toBe(false);
        expect(ours(f.main())).toBe(0);
        expect(await f.call(tool, surface, OURS, "late")).toEqual({ ok: true });
        expect(ours(f.main())).toBe(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each(cases)(
    "%s refuses the first attempt when it lands after the repeat, via %s",
    async (tool, surface) => {
      const f = await fixture();
      let late!: () => unknown;
      f.state.fates = [
        (commit) => {
          late = commit;
          throw lost["no answer in 90 seconds"]();
        },
      ];
      try {
        expect((await f.call(tool, surface, OURS, "late")).ok).toBe(false);
        expect(await f.call(tool, surface, OURS, "late")).toEqual({ ok: true });
        expect(late).toThrow(LOST_RACE);
        expect(ours(f.main())).toBe(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each(cases)(
    "%s frees its id when the ledger refuses it or was never reached, via %s",
    async (tool, surface) => {
      const f = await fixture();
      const unreached = () =>
        new FavaApiError(
          "Unknown API error",
          undefined,
          undefined,
          false,
          undefined,
          true,
        );
      try {
        // Opened already: refused by the check.
        expect(await f.call(tool, surface, "Assets:Cash", "id")).toMatchObject({
          code: "VALIDATION_FAILED",
        });
        f.state.fates = [never(unreached)];
        expect(await f.call(tool, surface, RIVAL, "id")).toMatchObject({
          code: "SERVICE_UNAVAILABLE",
        });
        expect(fakeRedisIdempotencyState.records.size).toBe(0);
        // Nothing holds the id, so it serves another write.
        expect(await f.call(tool, surface, OURS, "id")).toEqual({ ok: true });
        expect(opened(f.main())).toEqual(["Assets:Cash", OURS]);
      } finally {
        await f.close();
      }
    },
  );
});
