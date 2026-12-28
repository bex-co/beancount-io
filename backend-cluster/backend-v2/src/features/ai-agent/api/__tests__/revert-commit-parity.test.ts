import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerMutationResolver } from "@/features/ledger/api/resolvers/ledger-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { AccountRenameWorkflow } from "@/features/ledger/workflow/account-rename-workflow";
import type { LedgerBankMapping } from "@/features/ledger/workflow/account-rename-workflow.types";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { formatError } from "@/server/graphql/format-error";
import { FavaApiError } from "@/foundation/fava/api-client";
import {
  REVERT_MAX_RESTORED_BYTES,
  REVERT_NEWER_CHANGES_HINT,
  REVERT_ORDINARY_COMMIT_HINT,
  REVERT_SWAP_HINT,
  REVERT_TOO_LARGE_HINT,
  REVERT_WRITE_RACE_HINT,
} from "@/features/ledger/utils/commit-revert";
import { COMMIT_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";
import { createFakeLedger, type Snapshot } from "./fake-ledger";

/**
 * w23-routine/m42 — undoing a commit answers the same on REST, GraphQL and MCP.
 *
 * The write is the real `LedgerWorkflow` over a fake repository with a commit
 * history (`fake-ledger.ts`). Each surface gets the same four calls: a preview,
 * a commit, an undo a later commit built on, and an unknown commit; and a
 * credential that may not write. What differs between them is only the
 * envelope the answer arrives in.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const writer: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const reader: Identity = { ...writer, scopes: new Set(["ledger.read"]) };

const FINE: Snapshot = {
  "main.bean": 'include "ok.bean"\n',
  "ok.bean": "; fine\n",
};
const BROKEN: Snapshot = { ...FINE, "ok.bean": "BAD\n" };
const WORSE: Snapshot = { ...FINE, "ok.bean": "BAD\nBAD\n" };

/**
 * Each surface's own spelling of reading a file and of the writes that
 * change one, which the refusal of a revert that would lose newer changes
 * names (w31-routine/407).
 */
const FILE_READ_AND_WRITES: Record<string, string[]> = {
  mcp: [
    "MCP `readLedgerFiles`",
    "`updateLedgerFiles`",
    "`createLedgerFiles`",
    "`deleteLedgerFiles`",
  ],
  gql: [
    "GraphQL `getLedgerFile`",
    "`updateLedgerFile`",
    "`createLedgerFile`",
    "`deleteLedgerFile`",
  ],
  rest: ["REST `GET` on the file", "`PUT`", "`DELETE`"],
};

/** Where each surface lists a ledger's commits (w31-routine/407). */
const COMMIT_LIST: Record<string, string> = {
  mcp: "MCP `beancount://{owner}/{name}/commits`",
  gql: "GraphQL `listCommits`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/commits`",
};

/**
 * A ledger's bank mappings in memory, as `PlaidLedgerBankMappings` keeps them
 * in Postgres: every member's, the caller's own by name. `failing` makes the
 * next update throw, as a database outage would.
 */
function fakeBank(mappings: LedgerBankMapping[] = []) {
  const rows = new Map(mappings.map((mapping) => [mapping.id, { ...mapping }]));
  const bank = {
    failing: false,
    list: async () => [...rows.values()].map((row) => ({ ...row })),
    remap: async (changes: Omit<LedgerBankMapping, "name">[]) => {
      if (bank.failing) throw new Error("database is down");
      for (const change of changes) {
        rows.get(change.id)!.ledgerAccount = change.ledgerAccount;
      }
    },
    /** Each mapping's ledger account, by id. */
    accounts: () =>
      Object.fromEntries(
        [...rows.values()].map((row) => [row.id, row.ledgerAccount]),
      ),
  };
  return bank;
}

let resolver: LedgerMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerMutationResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

// Without resetting the in-process shadow counters, the whole file's MCP writes
// as alice share a single minute's write budget and later tests fail as
// RATE_LIMITED.
beforeEach(() => clearRateLimitShadows());

type Answer = {
  ok: boolean;
  status?: number;
  code?: string;
  field?: string;
  message?: string;
  hint?: string;
  result?: Record<string, unknown>;
};

/** A ledger service file commit, as `changeLedgerFiles` takes it. */
type CommitBody = {
  files: { operation: string; path: string; content?: string | null }[];
  message?: string;
};

async function fixture(
  history: Snapshot[],
  caller: Identity = writer,
  bank = fakeBank(),
  gitea: { inlineLimit?: number } = {},
) {
  const ledger = createFakeLedger(history, gitea);
  /** A commit made some other way than the surfaces under test. */
  const land = async (message: string, files: Snapshot) => {
    const client = await ledger.fava.getPublicApiClient();
    await client.ledgers.changeLedgerFiles("alice", "main", {
      message,
      files: Object.entries(files).map(([path, content]) => ({
        operation: "update",
        path,
        content: Buffer.from(content, "utf-8").toString("base64"),
      })),
    });
  };
  /**
   * Another caller's write, armed by `overtake`. It lands as the next commit
   * starts, after that commit's reads (w31-routine/406). Gitea then refuses the
   * commit, for a blob sha the rival made stale or for the branch that moved
   * under it, and the ledger answers `answer`; a create over a path the rival
   * took is answered in the ledger's wording for that.
   */
  let rival: { files: Snapshot; answer: string } | undefined;
  const fava = {
    ...ledger.fava,
    getPublicApiClient: async () => {
      const client = await ledger.fava.getPublicApiClient();
      const commit = client.ledgers.changeLedgerFiles;
      const overtaken = async (
        owner: string,
        name: string,
        body: CommitBody,
      ) => {
        const racing = rival;
        if (!racing) return commit(owner, name, body);
        rival = undefined;
        await land("rival", racing.files);
        const taken = body.files.find(
          ({ operation, path }) =>
            operation === "create" && ledger.snapshot()[path] !== undefined,
        );
        const error = taken
          ? `${taken.path} already exists; update it with its sha, or choose another path`
          : racing.answer;
        throw new FavaApiError(error, 409, { error } as never);
      };
      return {
        ...client,
        ledgers: { ...client.ledgers, changeLedgerFiles: overtaken },
      };
    },
  };
  const getUserApiClient = jest.spyOn(
    ledger.giteaClientFactory,
    "getUserApiClient",
  );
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
  const ledgerData = {
    getErrors: jest.fn(async () => ledger.errors()),
  };
  const ledgerRepo = new LedgerRepoService(fava as never, authorization);
  const workflow = new LedgerWorkflow(
    fava as never,
    ledger.giteaClientFactory as never,
    {} as never,
    {} as never,
    ledgerData as never,
    {} as never,
    {} as never,
    config,
    authorization,
    undefined,
    new AccountRenameWorkflow(
      ledgerRepo,
      ledgerData,
      new LedgerAccountService(fava as never, authorization),
      authorization,
      bank,
    ),
  );
  resolver = new LedgerMutationResolver(workflow);
  const rest = await startV1TestServer(
    {
      workflows: { ledger: workflow },
      services: { ledgerRepo, ledgerData },
    } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      ledgerWorkflow: workflow,
      services: { ledgerData, ledgerRepo },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "revert-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const call = async (
    surface: string,
    args: {
      sha: string;
      dryRun?: boolean;
      message?: string;
      description?: string;
    },
  ): Promise<Answer> => {
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/revert-commit`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        },
      );
      const body = await response.json();
      return response.status === 200
        ? { ok: true, status: response.status, result: body }
        : {
            ok: false,
            status: response.status,
            code: body.error?.code,
            field: body.error?.metadata?.field,
            message: body.error?.message,
            hint: body.error?.metadata?.hint,
          };
    }
    if (surface === "gql") {
      const response = await graphql({
        schema,
        source:
          'mutation($sha:String!,$message:String,$description:String,$dryRun:Boolean) { revertLedgerCommit(ledgerId:"alice/main",sha:$sha,message:$message,description:$description,dryRun:$dryRun) { sha subject message files { path change } bankMappings { plaidAccount from to updated } dryRun commit errorsBefore errorsAfter newErrors { message source } valid } }',
        variableValues: args,
        contextValue: {
          identity: caller,
          getCurrentIdentity: () => caller,
          platform: "web",
        },
      });
      const error = response.errors?.[0];
      if (error) {
        const formatted = formatError(error.toJSON(), error);
        return {
          ok: false,
          code: formatted.extensions?.code as string,
          field: formatted.extensions?.field as string | undefined,
          message: formatted.message,
          hint: formatted.extensions?.hint as string | undefined,
        };
      }
      return {
        ok: true,
        result: JSON.parse(JSON.stringify(response.data?.revertLedgerCommit)),
      };
    }
    const response = await client.callTool({
      name: "revertCommit",
      arguments: {
        sha: args.sha,
        ...(args.message && { message: args.message }),
        ...(args.description !== undefined && {
          description: args.description,
        }),
        ...(args.dryRun !== undefined && { dry_run: args.dryRun }),
      },
    });
    const content = response.structuredContent as {
      ok?: boolean;
      result?: Record<string, unknown>;
      error?: { code?: string; message?: string; hint?: string };
    };
    return response.isError
      ? {
          ok: false,
          code: content.error?.code,
          message: content.error?.message,
          hint: content.error?.hint,
        }
      : { ok: true, result: content.result };
  };
  return {
    call,
    /** A real renameAccount commit, as any surface makes one. */
    rename: (from: string, to: string) =>
      workflow.renameAccount({
        identity: caller,
        ledgerId: "alice/main",
        input: { from, to },
      }),
    /** A real renameLedgerFile commit, as any surface makes one. */
    renameFile: (oldPath: string, newPath: string, updateIncludes = true) =>
      workflow.renameLedgerFile({
        identity: caller,
        ledgerId: "alice/main",
        input: { oldPath, newPath, updateIncludes },
      }),
    /** A commit pushed some other way, with its own message. */
    push: land,
    /** A commit through the service every surface's file writes call. */
    write: (
      operations: {
        operation: "create" | "delete";
        path: string;
        content?: string;
      }[],
    ) =>
      ledgerRepo.changeFiles({
        ledgerId: "alice/main",
        identity: caller,
        operations,
        message: "write",
      }),
    /**
     * Land `files` as another caller's commit while the next commit is under
     * way; the ledger refuses that commit with `answer`.
     */
    overtake: (files: Snapshot, answer: string) => {
      rival = { files, answer };
    },
    getUserApiClient,
    repoGetRawFile: ledger.repoGetRawFile,
    snapshot: ledger.snapshot,
    shas: ledger.shas,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

/**
 * What every surface agrees on, leaving out each one's own envelope. GraphQL
 * answers an absent `commit` as `null`, as it does every nullable field.
 */
const common = (answer: Answer) => {
  const { sha, subject, message, files, bankMappings, commit, ...rest } =
    answer.result ?? {};
  // MCP nests the verdict under `validation`; REST and GraphQL publish it flat
  // (w23-routine/233).
  const validation =
    rest.validation ??
    (answer.ok
      ? {
          errorsBefore: rest.errorsBefore,
          errorsAfter: rest.errorsAfter,
          newErrors: rest.newErrors,
          valid: rest.valid,
        }
      : undefined);
  return {
    ok: answer.ok,
    code: answer.code,
    sha,
    subject,
    message,
    files,
    bankMappings,
    commit: commit ?? undefined,
    validation,
  };
};

describe.each(["rest", "gql", "mcp"])("revertCommit via %s", (surface) => {
  it("previews the files it would restore and writes nothing", async () => {
    const f = await fixture([FINE, BROKEN]);
    try {
      const answer = await f.call(surface, { sha: "c1", dryRun: true });
      expect(common(answer)).toEqual({
        ok: true,
        code: undefined,
        sha: "c1",
        subject: "Commit 1",
        message: 'Revert "Commit 1"\n\nThis reverts commit c1.',
        files: [{ path: "ok.bean", change: "updated" }],
        // Not a rename: no bank mapping moves.
        bankMappings: [],
        commit: undefined,
        // The projection of the files the revert would leave.
        validation: {
          errorsBefore: 1,
          errorsAfter: 0,
          newErrors: [],
          valid: true,
        },
      });
      expect(f.snapshot()).toEqual(BROKEN);
      expect(f.shas()).toEqual(["c0", "c1"]);
    } finally {
      await f.close();
    }
  });

  it("commits the undo as one new commit and returns its sha", async () => {
    const f = await fixture([FINE, BROKEN]);
    try {
      const answer = await f.call(surface, { sha: "main", message: "Undo it" });
      expect(common(answer)).toEqual({
        ok: true,
        code: undefined,
        sha: "c1",
        subject: "Commit 1",
        message: "Undo it",
        files: [{ path: "ok.bean", change: "updated" }],
        bankMappings: [],
        commit: "c2",
        // Read back after the commit: the revert fixed the file's one error.
        validation: {
          errorsBefore: 1,
          errorsAfter: 0,
          newErrors: [],
          valid: true,
        },
      });
      expect(f.snapshot()).toEqual(FINE);
      expect(f.shas()).toEqual(["c0", "c1", "c2"]);
    } finally {
      await f.close();
    }
  });

  // w31-routine/407: the hint names this surface's own read and file writes. It said
  // `readLedgerFiles` and "the file tools" on REST and GraphQL too, which
  // have neither.
  it("refuses a commit a later commit built on, writing nothing", async () => {
    const f = await fixture([FINE, BROKEN, WORSE]);
    try {
      const answer = await f.call(surface, { sha: "c1" });
      expect(answer).toMatchObject({
        ok: false,
        code: "CONFLICT",
        message: expect.stringContaining(
          "c1 cannot be reverted without losing newer changes: ok.bean has changed since the commit",
        ),
        hint: REVERT_NEWER_CHANGES_HINT,
      });
      for (const name of FILE_READ_AND_WRITES[surface]!) {
        expect(answer.hint).toContain(name);
      }
      expect(f.snapshot()).toEqual(WORSE);
      expect(f.shas()).toEqual(["c0", "c1", "c2"]);
    } finally {
      await f.close();
    }
  });

  it("refuses a commit that does not exist, and a root commit", async () => {
    const f = await fixture([FINE, BROKEN]);
    try {
      const unknown = await f.call(surface, { sha: "nope" });
      expect(common(unknown).code).toBe("NOT_FOUND");
      // w31-routine/408: an unknown commit is pointed at this surface's own commit
      // list too. It named only the MCP resource.
      expect(unknown.hint).toBe(COMMIT_NOT_FOUND_HINT);
      expect(unknown.hint).toContain(COMMIT_LIST[surface]!);
      const root = await f.call(surface, { sha: "c0" });
      expect(root).toMatchObject({
        code: "BAD_USER_INPUT",
        message: expect.stringContaining(
          "c0 is a root commit, which cannot be reverted",
        ),
        hint: REVERT_ORDINARY_COMMIT_HINT,
      });
      // w31-routine/407: where this surface lists the commits to choose from.
      expect(root.hint).toContain(COMMIT_LIST[surface]!);
    } finally {
      await f.close();
    }
  });

  // w31-routine/399: the file writes take the commit message as `description` or
  // `message` (w23-routine/m3), so the revert that undoes one of them does too.
  it("accepts description as the commit message, preview and commit", async () => {
    const f = await fixture([FINE, BROKEN]);
    try {
      const preview = await f.call(surface, {
        sha: "c1",
        description: "Undo it",
        dryRun: true,
      });
      expect(common(preview)).toMatchObject({
        ok: true,
        message: "Undo it",
        commit: undefined,
      });
      expect(f.shas()).toEqual(["c0", "c1"]);

      const committed = await f.call(surface, {
        sha: "c1",
        description: "Undo it",
        message: "Undo it",
      });
      expect(common(committed)).toMatchObject({
        ok: true,
        message: "Undo it",
        commit: "c2",
      });
      expect(f.snapshot()).toEqual(FINE);
      // The commit carries the text: reverting it names it as the subject.
      const next = await f.call(surface, { sha: "main", dryRun: true });
      expect(common(next).subject).toBe("Undo it");
    } finally {
      await f.close();
    }
  });

  it.each([true, false])(
    "refuses description and a different message (dryRun=%s) as BAD_USER_INPUT, writing nothing",
    async (dryRun) => {
      const f = await fixture([FINE, BROKEN]);
      try {
        const answer = await f.call(surface, {
          sha: "c1",
          description: "Undo it",
          message: "Something else",
          dryRun,
        });
        expect(answer.ok).toBe(false);
        expect(answer.code).toBe("BAD_USER_INPUT");
        if (surface === "rest") expect(answer.status).toBe(400);
        expect(answer.message).toContain("not two different texts");
        expect(f.getUserApiClient).not.toHaveBeenCalled();
        expect(f.snapshot()).toEqual(BROKEN);
        expect(f.shas()).toEqual(["c0", "c1"]);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["", "   "])(
    "defaults a blank description %j to the revert's own message",
    async (description) => {
      const f = await fixture([FINE, BROKEN]);
      try {
        const answer = await f.call(surface, {
          sha: "c1",
          description,
          dryRun: true,
        });
        expect(common(answer)).toMatchObject({
          ok: true,
          message: 'Revert "Commit 1"\n\nThis reverts commit c1.',
        });
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/024, w31-routine/056, w31-routine/061: the host answers a ref with a space it cannot
  // find with a 500, and leading/trailing spaces, bare `{…}` groups, and
  // non-leading-`:/` colon refs must never bypass validation or be silently
  // trimmed; refuse upfront with BAD_USER_INPUT before acquiring a Gitea
  // client.
  it.each([
    ["c1 c0", false],
    [" main ", true],
    [" main ", false],
    ["main ", true],
    ["main ", false],
    [" main", true],
    [" main", false],
    ["   ", true],
    ["main{ }", true],
    ["main:path with space.bean", true],
    [": ", false],
  ])(
    "refuses sha=%j (dryRun=%s) as BAD_USER_INPUT without calling Gitea",
    async (sha, dryRun) => {
      const f = await fixture([FINE, BROKEN]);
      try {
        const answer = await f.call(surface, {
          sha,
          ...(dryRun && { dryRun: true }),
        });
        expect(answer.ok).toBe(false);
        expect(answer.code).toBe("BAD_USER_INPUT");
        expect(answer.message).toContain("sha must not contain a space");
        if (surface === "rest") {
          expect(answer.status).toBe(400);
          expect(answer.field).toBe("sha");
        } else if (surface === "gql") {
          expect(answer.field).toBe("sha");
        }
        expect(f.getUserApiClient).not.toHaveBeenCalled();
        expect(f.snapshot()).toEqual(BROKEN);
        expect(f.shas()).toEqual(["c0", "c1"]);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/062: Gitea's line-oriented git ref lookup splits on `\n` and resolves
  // the first line (e.g. "main\nfoo" -> "main"). Refuse any line break upfront
  // with BAD_USER_INPUT before acquiring a Gitea client.
  it.each([
    ["main\nfoo", true],
    ["main\nfoo", false],
    ["b6d69fd\n", true],
    ["main\r\nfoo", true],
    ["main\rfoo", true],
    ["main@{1\nfoo}", true],
    [":/restore\nfoo", true],
    ["\n", true],
    ["\r\n", true],
  ])(
    "refuses line-break sha=%j (dryRun=%s) as BAD_USER_INPUT without calling Gitea",
    async (sha, dryRun) => {
      const f = await fixture([FINE, BROKEN]);
      try {
        const answer = await f.call(surface, {
          sha,
          ...(dryRun && { dryRun: true }),
        });
        expect(answer.ok).toBe(false);
        expect(answer.code).toBe("BAD_USER_INPUT");
        expect(answer.message).toContain("sha must not contain a line break");
        if (surface === "rest") {
          expect(answer.status).toBe(400);
          expect(answer.field).toBe("sha");
        } else if (surface === "gql") {
          expect(answer.field).toBe("sha");
        }
        expect(f.getUserApiClient).not.toHaveBeenCalled();
        expect(f.snapshot()).toEqual(BROKEN);
        expect(f.shas()).toEqual(["c0", "c1"]);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["", "\t"])(
    "refuses empty or blank sha=%j as BAD_USER_INPUT without calling Gitea",
    async (sha) => {
      const f = await fixture([FINE, BROKEN]);
      try {
        const answer = await f.call(surface, { sha, dryRun: true });
        expect(answer.ok).toBe(false);
        expect(answer.code).toBe("BAD_USER_INPUT");
        expect(answer.message).toBe("sha is required");
        if (surface === "rest") {
          expect(answer.status).toBe(400);
          expect(answer.field).toBe("sha");
        } else if (surface === "gql") {
          expect(answer.field).toBe("sha");
        }
        expect(f.getUserApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("refuses a credential that may not write, writing nothing", async () => {
    const f = await fixture([FINE, BROKEN], reader);
    try {
      expect(common(await f.call(surface, { sha: "c1" })).code).toBe(
        "FORBIDDEN",
      );
      expect(common(await f.call(surface, { sha: " main " })).code).toBe(
        "FORBIDDEN",
      );
      expect(f.getUserApiClient).not.toHaveBeenCalled();
      expect(f.snapshot()).toEqual(BROKEN);
    } finally {
      await f.close();
    }
  });

  // w31-routine/088: reverting a commit that deleted a file must run
  // assertNoPortableTwin before returning a dry-run preview or committing,
  // refusing case/Unicode/invisible-character twins and file-vs-folder
  // collisions with CONFLICT (HTTP 409 on REST) across all three surfaces.
  describe("portable-twin and file-vs-folder conflict guards (w31-routine/088)", () => {
    it.each([
      [
        "case twin",
        { ...FINE, "notes.bean": "; v1\n" },
        FINE,
        { ...FINE, "Notes.bean": "; v2\n" },
        "notes.bean already exists as Notes.bean",
      ],
      [
        "Unicode NFD twin",
        { ...FINE, "café.bean": "; v1\n" },
        FINE,
        { ...FINE, "cafe\u0301.bean": "; v2\n" },
        "café.bean already exists as cafe\u0301.bean",
      ],
      [
        "invisible-character twin",
        { ...FINE, "notes.bean": "; v1\n" },
        FINE,
        { ...FINE, "notes\u200b.bean": "; v2\n" },
        "notes.bean already exists as notes\u200b.bean",
      ],
      [
        "nested file beneath existing regular file",
        { ...FINE, "reports/sub.bean": "; v1\n" },
        FINE,
        { ...FINE, reports: "; now a file\n" },
        "reports/sub.bean cannot be created: reports is a file, not a folder",
      ],
      [
        "nested file beneath case-colliding folder",
        { ...FINE, "Reports/sub.bean": "; v1\n" },
        FINE,
        { ...FINE, "reports/other.bean": "; v2\n" },
        "Reports/sub.bean already exists as reports",
      ],
    ])(
      "refuses %s with CONFLICT on dryRun=true and dryRun=false, writing nothing",
      async (_label, c0, c1, c2, expectedMessage) => {
        for (const dryRun of [true, false]) {
          const f = await fixture([c0, c1, c2]);
          try {
            const answer = await f.call(surface, { sha: "c1", dryRun });
            expect(answer.ok).toBe(false);
            expect(answer.code).toBe("CONFLICT");
            expect(answer.message).toContain(expectedMessage);
            if (surface === "rest") {
              expect(answer.status).toBe(409);
            }
            expect(f.snapshot()).toEqual(c2);
            expect(f.shas()).toEqual(["c0", "c1", "c2"]);
          } finally {
            await f.close();
          }
        }
      },
    );

    it("allows reverting a case-only file rename commit on dryRun=true and dryRun=false", async () => {
      const before: Snapshot = { ...FINE, "notes.bean": "; notes\n" };
      const after: Snapshot = { ...FINE, "Notes.bean": "; notes\n" };
      const f = await fixture([before, after]);
      try {
        const preview = await f.call(surface, { sha: "c1", dryRun: true });
        expect(common(preview)).toMatchObject({
          ok: true,
          sha: "c1",
          files: expect.arrayContaining([
            { path: "notes.bean", change: "created" },
            { path: "Notes.bean", change: "deleted" },
          ]),
          commit: undefined,
        });
        expect(f.snapshot()).toEqual(after);

        const committed = await f.call(surface, { sha: "c1", dryRun: false });
        expect(common(committed)).toMatchObject({
          ok: true,
          sha: "c1",
          commit: "c2",
        });
        expect(f.snapshot()).toEqual(before);
      } finally {
        await f.close();
      }
    });

    it("allows reverting a case-only folder rename when emptied, and refuses when another file remains", async () => {
      const before: Snapshot = { ...FINE, "Reports/sub.bean": "; sub\n" };
      const renamed: Snapshot = { ...FINE, "reports/sub.bean": "; sub\n" };
      const withSibling: Snapshot = {
        ...renamed,
        "reports/other.bean": "; other\n",
      };

      const emptyDirFixture = await fixture([before, renamed]);
      try {
        const committed = await emptyDirFixture.call(surface, {
          sha: "c1",
          dryRun: false,
        });
        expect(common(committed)).toMatchObject({
          ok: true,
          sha: "c1",
          commit: "c2",
        });
        expect(emptyDirFixture.snapshot()).toEqual(before);
      } finally {
        await emptyDirFixture.close();
      }

      const survivingDirFixture = await fixture([before, renamed, withSibling]);
      try {
        const answer = await survivingDirFixture.call(surface, {
          sha: "c1",
          dryRun: true,
        });
        expect(answer.ok).toBe(false);
        expect(answer.code).toBe("CONFLICT");
        expect(answer.message).toContain(
          "Reports/sub.bean already exists as reports",
        );
        if (surface === "rest") {
          expect(answer.status).toBe(409);
        }
        expect(survivingDirFixture.snapshot()).toEqual(withSibling);
      } finally {
        await survivingDirFixture.close();
      }
    });

    // w31-routine/463: Gitea checks every path a commit creates against the
    // tree it starts from, where what the reverted commit added still stands.
    // Undoing a commit that turned a folder into a file previewed valid and
    // every commit was refused BAD_USER_INPUT; undoing one that turned a file
    // into a folder read the folder as the file "exists again".
    it.each([
      [
        "a folder into a file",
        { ...FINE, "d2/only.bean": "; only\n" },
        { ...FINE, d2: "; only\n" },
        "d2/only.bean cannot be created: d2 is a file, not a folder",
      ],
      [
        "a file into a folder",
        { ...FINE, acc: "; acc\n" },
        { ...FINE, "acc/x.bean": "; acc\n" },
        "acc cannot be created: it is an existing folder",
      ],
      [
        "a nested file into a folder",
        { ...FINE, "y/a.bean": "; a\n" },
        { ...FINE, "y/a.bean/b/c.bean": "; a\n" },
        "y/a.bean cannot be created: it is an existing folder",
      ],
    ])(
      "refuses undoing a commit that turned %s, preview and commit alike",
      async (_label, before, swapped, expectedMessage) => {
        for (const dryRun of [true, false]) {
          const f = await fixture([before, swapped]);
          try {
            const answer = await f.call(surface, { sha: "c1", dryRun });
            expect(answer).toMatchObject({
              ok: false,
              code: "CONFLICT",
              message: `File conflict: ${expectedMessage}`,
              hint: REVERT_SWAP_HINT,
            });
            if (surface === "rest") {
              expect(answer.status).toBe(409);
            }
            expect(f.snapshot()).toEqual(swapped);
            expect(f.shas()).toEqual(["c0", "c1"]);
          } finally {
            await f.close();
          }
        }
      },
    );

    it.each([
      ["d2", "d2/only.bean"],
      ["acc/x.bean", "acc"],
    ])(
      "undoes the swap in the two writes its hint names: delete %s, then create %s",
      async (added, removed) => {
        const before: Snapshot = { ...FINE, [removed]: "; moved\n" };
        const swapped: Snapshot = { ...FINE, [added]: "; moved\n" };
        const f = await fixture([before, swapped]);
        try {
          // In one commit the file writes refuse it as the revert does.
          await expect(
            f.write([
              { operation: "delete", path: added },
              { operation: "create", path: removed, content: "; moved\n" },
            ]),
          ).rejects.toMatchObject({ category: "CONFLICT" });
          await f.write([{ operation: "delete", path: added }]);
          await f.write([
            { operation: "create", path: removed, content: "; moved\n" },
          ]);
          expect(f.snapshot()).toEqual(before);
        } finally {
          await f.close();
        }
      },
    );

    it("refuses read-only credentials with FORBIDDEN before checking twins", async () => {
      const f = await fixture(
        [
          { ...FINE, "notes.bean": "; v1\n" },
          FINE,
          { ...FINE, "Notes.bean": "; v2\n" },
        ],
        reader,
      );
      try {
        const answer = await f.call(surface, { sha: "c1", dryRun: true });
        expect(answer.ok).toBe(false);
        expect(answer.code).toBe("FORBIDDEN");
        if (surface === "rest") {
          expect(answer.status).toBe(403);
        }
        expect(f.getUserApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  });

  // w31-routine/171: bean-check never reads a `custom "budget"` account, and neither
  // does the ledger's errors read, so undoing the commit that added the `open`
  // a later budget relies on committed as clean and left a budget no report
  // matches. A revert reports new errors rather than refusing them, so it
  // commits and names the budget at its line, as its preview does.
  describe("reverting a commit that strands a budget (w31-routine/171)", () => {
    const OTHERS =
      "2026-01-01 open Expenses:Food:Coffee USD\n2026-01-01 open Expenses:Food:Restaurants USD\n";
    const GROCERIES = "2026-01-01 open Expenses:Food:Groceries USD\n";
    const BUDGET =
      '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 500.00 USD\n';
    const MAIN = `include "budgets.bean"\n${OTHERS}`;
    const OPENED: Snapshot = {
      "main.bean": `${MAIN}${GROCERIES}`,
      "budgets.bean": "* Budgets\n",
    };
    const BUDGETED: Snapshot = {
      ...OPENED,
      "budgets.bean": `* Budgets\n${BUDGET}`,
    };
    /** c0 opens the others, c1 opens groceries, c2 budgets groceries. */
    const HISTORY = [{ ...OPENED, "main.bean": MAIN }, OPENED, BUDGETED];
    const ORPHANED = {
      message:
        "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Restaurants",
      source: "budgets.bean:2",
    };
    const INVALID = {
      errorsBefore: 0,
      errorsAfter: 1,
      newErrors: [ORPHANED],
      valid: false,
    };
    const CLEAN = {
      errorsBefore: 0,
      errorsAfter: 0,
      newErrors: [],
      valid: true,
    };

    it("previews undoing the budget's only open as invalid, naming the budget's line", async () => {
      const f = await fixture(HISTORY);
      try {
        const answer = await f.call(surface, { sha: "c1", dryRun: true });
        expect(common(answer)).toMatchObject({
          ok: true,
          files: [{ path: "main.bean", change: "updated" }],
          commit: undefined,
          validation: INVALID,
        });
        if (surface === "mcp") {
          expect(answer.result?.summary).toContain(
            `1 new bean-check error: ${ORPHANED.message} (budgets.bean:2)`,
          );
        }
        expect(f.snapshot()).toEqual(BUDGETED);
      } finally {
        await f.close();
      }
    });

    it("commits the undo and reports the stranded budget, as the preview did", async () => {
      const f = await fixture(HISTORY);
      try {
        const answer = await f.call(surface, { sha: "c1" });
        expect(common(answer)).toMatchObject({
          ok: true,
          commit: "c3",
          validation: INVALID,
        });
        if (surface === "mcp") {
          expect(answer.result?.summary).toContain(
            `1 new bean-check error: ${ORPHANED.message} (budgets.bean:2)`,
          );
        }
        expect(f.snapshot()).toEqual({ ...BUDGETED, "main.bean": MAIN });
      } finally {
        await f.close();
      }
    });

    it("reports a budget the undo restores on an account a later commit unopened", async () => {
      // c1 dropped the budget, c2 then dropped its `open`: undoing c1 brings
      // the budget back on an account nothing opens.
      const f = await fixture([
        BUDGETED,
        OPENED,
        { ...OPENED, "main.bean": MAIN },
      ]);
      try {
        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            files: [{ path: "budgets.bean", change: "updated" }],
            validation: INVALID,
          });
        }
        expect(f.snapshot()).toEqual({ ...BUDGETED, "main.bean": MAIN });
      } finally {
        await f.close();
      }
    });

    it.each([
      [
        "another loaded file still opens the account",
        HISTORY.map((snapshot) => ({
          ...snapshot,
          "budgets.bean": `${GROCERIES}${snapshot["budgets.bean"]}`,
        })),
        "c1",
      ],
      // Undoing the budget's own commit takes the budget with it.
      ["the undo removes the budget itself", HISTORY, "c2"],
      [
        "the budget is on a parent another opened account is under",
        HISTORY.map((snapshot) => ({
          ...snapshot,
          "budgets.bean": snapshot["budgets.bean"]!.replace(
            "Expenses:Food:Groceries",
            "Expenses:Food",
          ),
        })),
        "c1",
      ],
      // A budget that matched nothing before is an error the ledger had.
      [
        "the budget matched no opened account before",
        HISTORY.map((snapshot) => ({
          ...snapshot,
          "budgets.bean": snapshot["budgets.bean"]!.replace(
            "Expenses:Food:Groceries",
            "Expenses:Food:Grocery",
          ),
        })),
        "c1",
      ],
    ])("reports the undo clean when %s", async (_kind, history, sha) => {
      for (const dryRun of [true, false]) {
        const f = await fixture(history);
        try {
          const answer = await f.call(surface, { sha, dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            validation: CLEAN,
          });
        } finally {
          await f.close();
        }
      }
    });
  });

  // w31-routine/601: LedgerWorkflow.validationServices omitted getOpensUnder
  // and getClosesUnder, so unopenedBudgets short-circuited before checking
  // currency bounds or close dates on revertCommit previews and commits.
  describe("reverting a commit that restores a wrong-currency or post-close budget (w31-routine/601)", () => {
    const CLEAN = {
      errorsBefore: 0,
      errorsAfter: 0,
      newErrors: [],
      valid: true,
    };

    it("reports a wrong-currency budget restored in the same file on preview and commit", async () => {
      const BROKEN: Snapshot = {
        "main.bean":
          '2026-01-01 open Expenses:QA:Bud USD\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
      };
      const FIXED: Snapshot = {
        "main.bean":
          '2026-01-01 open Expenses:QA:Bud USD\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n',
      };
      const EXPECTED = {
        message:
          "Expenses:QA:Bud is opened at main.bean:1 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
        source: "main.bean:2",
      };
      const f = await fixture([BROKEN, FIXED]);
      try {
        const preview = await f.call(surface, { sha: "c1", dryRun: true });
        expect(common(preview)).toMatchObject({
          ok: true,
          files: [{ path: "main.bean", change: "updated" }],
          commit: undefined,
          validation: {
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [EXPECTED],
            valid: false,
          },
        });
        if (surface === "mcp") {
          expect(preview.result?.summary).toContain(
            `1 new bean-check error: ${EXPECTED.message} (main.bean:2)`,
          );
        }
        expect(f.snapshot()).toEqual(FIXED);

        const committed = await f.call(surface, { sha: "c1" });
        expect(common(committed)).toMatchObject({
          ok: true,
          files: [{ path: "main.bean", change: "updated" }],
          commit: "c2",
          validation: {
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [EXPECTED],
            valid: false,
          },
        });
        if (surface === "mcp") {
          expect(committed.result?.summary).toContain(
            `1 new bean-check error: ${EXPECTED.message} (main.bean:2)`,
          );
        }
        expect(f.snapshot()).toEqual(BROKEN);
      } finally {
        await f.close();
      }
    });

    it("reports a wrong-currency budget restored in a separate budgets file via getOpensUnder", async () => {
      const MAIN =
        'include "budgets.bean"\n2026-01-01 open Expenses:QA:Bud USD\n';
      const BROKEN: Snapshot = {
        "main.bean": MAIN,
        "budgets.bean":
          '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
      };
      const FIXED: Snapshot = {
        "main.bean": MAIN,
        "budgets.bean":
          '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n',
      };
      const EXPECTED = {
        message:
          "Expenses:QA:Bud is opened at main.bean:2 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
        source: "budgets.bean:1",
      };
      const f = await fixture([BROKEN, FIXED]);
      try {
        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            files: [{ path: "budgets.bean", change: "updated" }],
            commit: dryRun ? undefined : "c2",
            validation: {
              errorsBefore: 0,
              errorsAfter: 1,
              newErrors: [EXPECTED],
              valid: false,
            },
          });
        }
        expect(f.snapshot()).toEqual(BROKEN);
      } finally {
        await f.close();
      }
    });

    it("reports a post-close budget restored in a separate budgets file via getClosesUnder on preview and commit", async () => {
      const MAIN = [
        'include "budgets.bean"',
        "2026-01-01 open Expenses:QA:Open USD",
        "2026-01-01 open Expenses:QA:Closed USD",
        "2026-03-01 close Expenses:QA:Closed",
        "",
      ].join("\n");
      const BROKEN: Snapshot = {
        "main.bean": MAIN,
        "budgets.bean":
          '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
      };
      const FIXED: Snapshot = {
        "main.bean": MAIN,
        "budgets.bean":
          '2026-02-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
      };
      const EXPECTED = {
        message:
          "budget account Expenses:QA:Closed is closed on 2026-03-01 at main.bean:4, on or before the budget's date 2026-04-01, so a budget report would match no spending to it: Beancount refuses every posting to a closed account. Budget an account still open on 2026-04-01 (nearest open: Expenses:QA:Open), or open a new one first.",
        source: "budgets.bean:1",
      };
      const f = await fixture([BROKEN, FIXED]);
      try {
        const preview = await f.call(surface, { sha: "c1", dryRun: true });
        expect(common(preview)).toMatchObject({
          ok: true,
          files: [{ path: "budgets.bean", change: "updated" }],
          commit: undefined,
          validation: {
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [EXPECTED],
            valid: false,
          },
        });
        if (surface === "mcp") {
          expect(preview.result?.summary).toContain(
            `1 new bean-check error: ${EXPECTED.message} (budgets.bean:1)`,
          );
        }
        expect(f.snapshot()).toEqual(FIXED);

        const committed = await f.call(surface, { sha: "c1" });
        expect(common(committed)).toMatchObject({
          ok: true,
          files: [{ path: "budgets.bean", change: "updated" }],
          commit: "c2",
          validation: {
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [EXPECTED],
            valid: false,
          },
        });
        expect(f.snapshot()).toEqual(BROKEN);
      } finally {
        await f.close();
      }
    });

    it("reports valid: true when reverting a clean budget commit or leaving a pre-existing invalid budget unchanged", async () => {
      const MAIN = [
        'include "budgets.bean"',
        "2026-01-01 open Expenses:QA:Bud USD",
        "2026-01-01 open Expenses:QA:Closed USD",
        "2026-03-01 close Expenses:QA:Closed",
        "",
      ].join("\n");
      const histories: Snapshot[][] = [
        // Reverting a clean budget amount edit on an open USD account.
        [
          {
            "main.bean": MAIN,
            "budgets.bean":
              '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n',
          },
          {
            "main.bean": MAIN,
            "budgets.bean":
              '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 200 USD\n',
          },
        ],
        // Reverting a comment edit in a file that already carried wrong-currency
        // and post-close budgets before the revert: pre-existing errors do not
        // count as new.
        [
          {
            "main.bean": MAIN,
            "budgets.bean":
              '; before\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
          },
          {
            "main.bean": MAIN,
            "budgets.bean":
              '; after\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
          },
        ],
      ];
      for (const history of histories) {
        for (const dryRun of [true, false]) {
          const f = await fixture(history);
          try {
            const answer = await f.call(surface, { sha: "c1", dryRun });
            expect(common(answer)).toMatchObject({
              ok: true,
              validation: CLEAN,
            });
          } finally {
            await f.close();
          }
        }
      }
    });
  });

  // w31-routine/150: a rename moves the ledger's bank mappings with the account, so
  // undoing it puts them back, or the next sync posts to an account that no
  // ledger file opens any more.
  describe("reverting a renameAccount commit (w31-routine/150)", () => {
    const BANK: Snapshot = {
      "main.bean":
        'include "bank.bean"\n2026-01-01 open Assets:Bank:Checking USD\n2026-01-01 open Assets:Bank:Checking:Joint USD\n2026-01-01 open Expenses:Coffee USD\n',
      "bank.bean": "2026-02-01 balance Assets:Bank:Checking 0 USD\n",
    };
    const RENAMED: Snapshot = {
      "main.bean":
        'include "bank.bean"\n2026-01-01 open Assets:Bank:Main USD\n2026-01-01 open Assets:Bank:Main:Joint USD\n2026-01-01 open Expenses:Coffee USD\n',
      "bank.bean": "2026-02-01 balance Assets:Bank:Main 0 USD\n",
    };
    /** The caller's checking account, a member's joint one, and an unrelated card. */
    const MAPPINGS: LedgerBankMapping[] = [
      {
        id: "pa_own",
        plaidItemId: "pi_alice",
        ledgerAccount: "Assets:Bank:Checking",
        name: "Chase Checking",
      },
      {
        id: "pa_joint",
        plaidItemId: "pi_bob",
        ledgerAccount: "Assets:Bank:Checking:Joint",
        name: null,
      },
      {
        id: "pa_card",
        plaidItemId: "pi_alice",
        ledgerAccount: "Expenses:Coffee",
        name: "Chase Card",
      },
    ];
    const BEFORE = {
      pa_own: "Assets:Bank:Checking",
      pa_joint: "Assets:Bank:Checking:Joint",
      pa_card: "Expenses:Coffee",
    };
    const AFTER = {
      pa_own: "Assets:Bank:Main",
      pa_joint: "Assets:Bank:Main:Joint",
      pa_card: "Expenses:Coffee",
    };
    const movedBack = (updated: boolean) => [
      {
        plaidAccount: "Chase Checking",
        from: "Assets:Bank:Main",
        to: "Assets:Bank:Checking",
        updated,
      },
      {
        plaidAccount: null,
        from: "Assets:Bank:Main:Joint",
        to: "Assets:Bank:Checking:Joint",
        updated,
      },
    ];
    const SUBJECT = "Rename Assets:Bank:Checking to Assets:Bank:Main";

    it("previews the mappings it moves back, then moves them with the files", async () => {
      const bank = fakeBank(MAPPINGS);
      const f = await fixture([BANK], writer, bank);
      try {
        const renamed = await f.rename(
          "Assets:Bank:Checking",
          "Assets:Bank:Main",
        );
        expect(renamed.commit).toBe("c1");
        expect(bank.accounts()).toEqual(AFTER);

        const preview = await f.call(surface, { sha: "c1", dryRun: true });
        expect(common(preview)).toMatchObject({
          ok: true,
          subject: SUBJECT,
          // In git's order, whatever order the host lists them in (w31-routine/425).
          files: [
            { path: "bank.bean", change: "updated" },
            { path: "main.bean", change: "updated" },
          ],
          bankMappings: movedBack(false),
          commit: undefined,
        });
        expect(bank.accounts()).toEqual(AFTER);
        expect(f.snapshot()).toEqual(RENAMED);

        const committed = await f.call(surface, { sha: "c1" });
        expect(common(committed)).toMatchObject({
          ok: true,
          subject: SUBJECT,
          bankMappings: movedBack(true),
          commit: "c2",
          validation: { newErrors: [], valid: true },
        });
        expect(f.snapshot()).toEqual(BANK);
        expect(bank.accounts()).toEqual(BEFORE);
      } finally {
        await f.close();
      }
    });

    it("renames them again when the revert itself is reverted", async () => {
      const bank = fakeBank(MAPPINGS);
      const f = await fixture([BANK], writer, bank);
      try {
        await f.rename("Assets:Bank:Checking", "Assets:Bank:Main");
        await f.call(surface, { sha: "c1" });
        expect(bank.accounts()).toEqual(BEFORE);

        const redone = await f.call(surface, { sha: "c2" });
        expect(common(redone)).toMatchObject({
          ok: true,
          subject: `Revert "${SUBJECT}"`,
          bankMappings: [
            {
              plaidAccount: "Chase Checking",
              from: "Assets:Bank:Checking",
              to: "Assets:Bank:Main",
              updated: true,
            },
            {
              plaidAccount: null,
              from: "Assets:Bank:Checking:Joint",
              to: "Assets:Bank:Main:Joint",
              updated: true,
            },
          ],
          commit: "c3",
        });
        expect(f.snapshot()).toEqual(RENAMED);
        expect(bank.accounts()).toEqual(AFTER);
      } finally {
        await f.close();
      }
    });

    // w31-routine/458: the commit's content is the rename, whatever message
    // the revert, or the revert of it, was given.
    it("renames them again when a revert given its own message is reverted", async () => {
      const bank = fakeBank(MAPPINGS);
      const f = await fixture([BANK], writer, bank);
      try {
        await f.rename("Assets:Bank:Checking", "Assets:Bank:Main");
        const undone = await f.call(surface, {
          sha: "c1",
          message: "Undo the account rename",
        });
        expect(common(undone)).toMatchObject({
          message: "Undo the account rename",
          bankMappings: movedBack(true),
          commit: "c2",
        });
        expect(bank.accounts()).toEqual(BEFORE);

        const redo = (updated: boolean) => [
          {
            plaidAccount: "Chase Checking",
            from: "Assets:Bank:Checking",
            to: "Assets:Bank:Main",
            updated,
          },
          {
            plaidAccount: null,
            from: "Assets:Bank:Checking:Joint",
            to: "Assets:Bank:Main:Joint",
            updated,
          },
        ];
        const preview = await f.call(surface, { sha: "c2", dryRun: true });
        expect(common(preview)).toMatchObject({
          ok: true,
          subject: "Undo the account rename",
          bankMappings: redo(false),
          commit: undefined,
        });
        expect(bank.accounts()).toEqual(BEFORE);

        const redone = await f.call(surface, {
          sha: "c2",
          message: "Rename the account after all",
        });
        expect(common(redone)).toMatchObject({
          ok: true,
          bankMappings: redo(true),
          commit: "c3",
          validation: { newErrors: [], valid: true },
        });
        expect(f.snapshot()).toEqual(RENAMED);
        expect(bank.accounts()).toEqual(AFTER);

        // And once more, back to the first name.
        const again = await f.call(surface, { sha: "c3", message: "No" });
        expect(common(again)).toMatchObject({
          bankMappings: movedBack(true),
          commit: "c4",
        });
        expect(f.snapshot()).toEqual(BANK);
        expect(bank.accounts()).toEqual(BEFORE);
      } finally {
        await f.close();
      }
    });

    it("keeps the revert and names each mapping it could not move back", async () => {
      const bank = fakeBank(MAPPINGS);
      const f = await fixture([BANK], writer, bank);
      try {
        await f.rename("Assets:Bank:Checking", "Assets:Bank:Main");
        bank.failing = true;
        const answer = await f.call(surface, { sha: "c1" });
        expect(common(answer)).toMatchObject({
          ok: true,
          bankMappings: movedBack(false),
          commit: "c2",
        });
        expect(f.snapshot()).toEqual(BANK);
        expect(bank.accounts()).toEqual(AFTER);
        if (surface === "mcp") {
          expect(answer.result?.summary).toContain(
            "; 2 bank mappings were not moved: map Assets:Bank:Main to Assets:Bank:Checking, Assets:Bank:Main:Joint to Assets:Bank:Checking:Joint with mapBankAccount",
          );
        }
      } finally {
        await f.close();
      }
    });

    it("moves no mapping for a commit whose message names a rename it did not make", async () => {
      const bank = fakeBank(
        MAPPINGS.map((mapping) =>
          mapping.id === "pa_own"
            ? { ...mapping, ledgerAccount: "Assets:Bank:Main" }
            : mapping,
        ),
      );
      const f = await fixture([BANK], writer, bank);
      try {
        // Opens a second account rather than renaming the first one.
        await f.push(SUBJECT, {
          "main.bean": `${BANK["main.bean"]}2026-01-01 open Assets:Bank:Main USD\n`,
        });
        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            subject: SUBJECT,
            bankMappings: [],
          });
        }
        expect(f.snapshot()).toEqual(BANK);
        expect(bank.accounts().pa_own).toBe("Assets:Bank:Main");
      } finally {
        await f.close();
      }
    });

    // w23-routine/583: renameAccount makes no name such as `Expenses:食物`, so
    // undoing a rename away from one left the mapping on the new name, which
    // no file opened any more, and the next bank import was refused.
    it.each([
      ["Expenses:食物", "Expenses:Food"],
      ["Expenses:Bank:épargne", "Expenses:Bank:Savings"],
    ])(
      "moves the mapping back to %s, a name only a file opens",
      async (was, now) => {
        const text = (account: string) =>
          `2026-01-01 open ${account} USD\n2026-02-01 balance ${account} 0 USD\n`;
        const bank = fakeBank(
          MAPPINGS.map((mapping) =>
            mapping.id === "pa_card"
              ? { ...mapping, ledgerAccount: was }
              : mapping,
          ),
        );
        const f = await fixture([{ "main.bean": text(was) }], writer, bank);
        try {
          await f.rename(was, now);
          expect(f.snapshot()).toEqual({ "main.bean": text(now) });
          expect(bank.accounts().pa_card).toBe(now);

          const moved = (updated: boolean) => [
            { plaidAccount: "Chase Card", from: now, to: was, updated },
          ];
          const preview = await f.call(surface, { sha: "c1", dryRun: true });
          expect(common(preview)).toMatchObject({
            ok: true,
            bankMappings: moved(false),
          });
          expect(bank.accounts().pa_card).toBe(now);

          const undone = await f.call(surface, { sha: "c1" });
          expect(common(undone)).toMatchObject({
            ok: true,
            bankMappings: moved(true),
          });
          expect(f.snapshot()).toEqual({ "main.bean": text(was) });
          expect(bank.accounts().pa_card).toBe(was);
        } finally {
          await f.close();
        }
      },
    );

    // A commit can read as a rename from the files it changed alone and still
    // rename no account of the ledger: the mapping then stays where it is.
    const CHECKING = "Assets:Bank:Checking";
    const open = (...accounts: string[]) =>
      accounts.map((account) => `2026-01-01 open ${account} USD\n`).join("");
    const lunch = (account: string) =>
      `2026-03-01 * "Lunch"\n  Expenses:Food  10 USD\n  ${account}\n`;
    it.each<[string, Snapshot, Snapshot]>([
      [
        "one posting's account, both accounts still open",
        {
          "main.bean": `include "trip.bean"\n${open(CHECKING, "Assets:Cash", "Expenses:Food")}`,
          "trip.bean": lunch("Assets:Cash"),
        },
        { "trip.bean": lunch(CHECKING) },
      ],
      [
        "a file nothing includes, the account still loaded",
        {
          "main.bean": open(CHECKING, "Assets:Cash"),
          "notes.bean": open("Assets:Cash"),
        },
        { "notes.bean": open(CHECKING) },
      ],
      [
        "a file nothing includes, neither account loaded",
        {
          "main.bean": open("Expenses:Food"),
          "notes.bean": open("Assets:Cash"),
        },
        { "notes.bean": open(CHECKING) },
      ],
      [
        "an account under another root",
        { "main.bean": open("Expenses:Food") },
        { "main.bean": open(CHECKING) },
      ],
      [
        "an account whose old name the ledger does not load",
        { "main.bean": open("Assets:épargne") },
        { "main.bean": open(CHECKING) },
      ],
    ])("moves no mapping when the commit changed %s", async (_, was, now) => {
      const bank = fakeBank(MAPPINGS);
      const f = await fixture([was, { ...was, ...now }], writer, bank);
      try {
        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({ ok: true, bankMappings: [] });
        }
        expect(f.snapshot()).toEqual(was);
        expect(bank.accounts()).toEqual(BEFORE);
      } finally {
        await f.close();
      }
    });

    // w31-routine/585: a rename commit whose first changed account tokens sit
    // in colon-glued metadata (`  ref:Assets:...`, `pushmeta ref:Assets:...`)
    // still moves bank mappings back on revert.
    it("moves mappings back when reverting a rename commit with colon-glued metadata account refs (w31-routine/585)", async () => {
      const WITH_META: Snapshot = {
        "a-meta.bean": [
          "pushmeta pm_ref:Assets:Bank:Checking:Joint",
          '2026-02-02 * "t"',
          "  ref:Assets:Bank:Checking",
          "  Assets:Bank:Checking  1 USD",
          "  Expenses:Coffee",
          "popmeta pm_ref:",
          "",
        ].join("\n"),
        "main.bean": `${BANK["main.bean"]}include "a-meta.bean"\n`,
        "bank.bean": BANK["bank.bean"],
      };
      const bank = fakeBank(MAPPINGS);
      const f = await fixture([WITH_META], writer, bank);
      try {
        const renamed = await f.rename(
          "Assets:Bank:Checking",
          "Assets:Bank:Main",
        );
        expect(renamed.commit).toBe("c1");
        expect(f.snapshot()["a-meta.bean"]).toBe(
          [
            "pushmeta pm_ref:Assets:Bank:Main:Joint",
            '2026-02-02 * "t"',
            "  ref:Assets:Bank:Main",
            "  Assets:Bank:Main  1 USD",
            "  Expenses:Coffee",
            "popmeta pm_ref:",
            "",
          ].join("\n"),
        );
        expect(bank.accounts()).toEqual(AFTER);

        const committed = await f.call(surface, { sha: "c1" });
        expect(common(committed)).toMatchObject({
          ok: true,
          bankMappings: movedBack(true),
          commit: "c2",
        });
        expect(f.snapshot()).toEqual(WITH_META);
        expect(bank.accounts()).toEqual(BEFORE);
      } finally {
        await f.close();
      }
    });
  });

  // w31-routine/406: another write lands between the revert's reads and its commit,
  // so the ledger refuses the commit as a lost race, or as a create over a
  // path that exists when the revert restores a removed file. The revert
  // takes a commit, never a file `sha`, and chooses no path, yet it read the
  // file write's hint (retry with the file's current `sha`) or the create's
  // (update the file, or choose another path).
  describe("a revert another write overtakes at commit time (w31-routine/406)", () => {
    /** The ledger's two wordings for a commit that lost its race. */
    const LOST_RACE = [
      // Its error middleware, for a commit Gitea refused.
      "the ledger changed under a concurrent write; re-read it and retry",
      // Its file routes, for one they settled by reading back.
      "Ledger file conflict: the ledger changed under a concurrent write; re-read it and retry",
    ];
    const RIVAL = "BAD\n; rival\n";

    /** The one refusal, whichever way the ledger refused the commit. */
    const expectRaced = (answer: Answer) => {
      expect(answer).toMatchObject({
        ok: false,
        code: "CONFLICT",
        message: expect.stringContaining(
          "another write changed a file this revert touches after the revert read it; nothing was reverted",
        ),
        hint: REVERT_WRITE_RACE_HINT,
      });
      // No argument the revert lacks, and no write it does not make.
      expect(answer.hint).not.toMatch(
        /sha|readLedgerFiles|getLedgerFile|getEntryContext|another path/,
      );
    };

    it.each(LOST_RACE)(
      "a rival on a file it restores is CONFLICT with the resend hint, and the resend names the file (ledger said %p)",
      async (lostRace) => {
        const f = await fixture([FINE, BROKEN]);
        try {
          f.overtake({ "ok.bean": RIVAL }, lostRace);
          expectRaced(await f.call(surface, { sha: "c1" }));
          // Nothing reverted: only the rival landed.
          expect(f.snapshot()).toEqual({ ...FINE, "ok.bean": RIVAL });
          expect(f.shas()).toEqual(["c0", "c1", "c2"]);

          // The resend the hint asks for reads what landed and keeps it.
          expect(await f.call(surface, { sha: "c1" })).toMatchObject({
            ok: false,
            code: "CONFLICT",
            message: expect.stringContaining(
              "ok.bean has changed since the commit",
            ),
          });
          expect(f.shas()).toEqual(["c0", "c1", "c2"]);
        } finally {
          await f.close();
        }
      },
    );

    it("a rival on another file is the same refusal, and the resend reverts on top of it", async () => {
      const f = await fixture([FINE, BROKEN]);
      try {
        f.overtake({ "notes.bean": "; rival\n" }, LOST_RACE[0]!);
        expectRaced(await f.call(surface, { sha: "c1" }));
        expect(f.shas()).toEqual(["c0", "c1", "c2"]);

        expect(common(await f.call(surface, { sha: "c1" }))).toMatchObject({
          ok: true,
          sha: "c1",
          files: [{ path: "ok.bean", change: "updated" }],
          commit: "c3",
        });
        expect(f.snapshot()).toEqual({ ...FINE, "notes.bean": "; rival\n" });
      } finally {
        await f.close();
      }
    });

    it("a rival that creates a file it restores is the same refusal, not the create's", async () => {
      const f = await fixture([{ ...FINE, "old.bean": "; old\n" }, FINE]);
      try {
        f.overtake({ "old.bean": "; theirs\n" }, LOST_RACE[0]!);
        expectRaced(await f.call(surface, { sha: "c1" }));
        expect(f.snapshot()).toEqual({ ...FINE, "old.bean": "; theirs\n" });

        expect(await f.call(surface, { sha: "c1" })).toMatchObject({
          ok: false,
          code: "CONFLICT",
          message: expect.stringContaining(
            "old.bean was removed by the commit and exists again",
          ),
        });
        expect(f.snapshot()["old.bean"]).toBe("; theirs\n");
      } finally {
        await f.close();
      }
    });
  });

  // w31-routine/464: Gitea answers a contents read of a file past its inline
  // limit (10 MiB by default) with its sha, its size and `content: null`. The
  // revert took that for an empty file: undoing a commit that changed or
  // deleted a large export previewed `valid: true` and wrote the file back
  // empty, and a revert of that revert read the same nothing.
  describe("a file the git host leaves out of a contents read (w31-routine/464)", () => {
    /** A bank export of exactly `bytes` bytes. */
    const csv = (bytes: number, payee: string) =>
      `2026-01-01,${payee},3.50\n`
        .repeat(Math.ceil(bytes / (payee.length + 17)))
        .slice(0, bytes);
    const EXPORT = csv(780, "Cafe");
    /** Past Gitea's 10 MiB: it never sends this inline. */
    const HUGE = csv(11 * 1024 * 1024, "Cafe");
    /** Inline, but more than one revert writes. */
    const LARGE = csv(REVERT_MAX_RESTORED_BYTES + 1, "Cafe");

    it.each([
      ["modified", { ...FINE, "export.csv": csv(796, "Diner") }, "updated"],
      ["removed", FINE, "created"],
    ] as const)(
      "restores a %s file in full from the raw endpoint, preview and commit",
      async (_status, after, change) => {
        // Every file past 64 bytes comes back as one past 10 MiB does.
        const f = await fixture(
          [{ ...FINE, "export.csv": EXPORT }, after],
          writer,
          fakeBank(),
          { inlineLimit: 64 },
        );
        try {
          const preview = await f.call(surface, { sha: "c1", dryRun: true });
          expect(common(preview)).toMatchObject({
            ok: true,
            files: [{ path: "export.csv", change }],
            commit: undefined,
            validation: { valid: true },
          });
          expect(f.snapshot()).toEqual(after);

          const committed = await f.call(surface, { sha: "c1" });
          expect(common(committed)).toMatchObject({ ok: true, commit: "c2" });
          expect(f.snapshot()).toEqual({ ...FINE, "export.csv": EXPORT });
        } finally {
          await f.close();
        }
      },
    );

    it.each([
      ["the git host left out of its contents read", HUGE],
      ["past what one revert writes", LARGE],
    ])(
      "refuses to restore a file %s, preview and commit, writing nothing",
      async (_label, big) => {
        const histories: [Snapshot, Snapshot][] = [
          // Modified: the revert would set it back to its parent's bytes.
          [
            { ...FINE, "export.csv": big },
            { ...FINE, "export.csv": `${big}more\n` },
          ],
          // Removed: the revert would create it again.
          [{ ...FINE, "export.csv": big }, FINE],
        ];
        for (const history of histories) {
          const f = await fixture(history);
          try {
            for (const dryRun of [true, false]) {
              const answer = await f.call(surface, { sha: "c1", dryRun });
              expect(answer).toMatchObject({
                ok: false,
                code: "OPERATION_NOT_ALLOWED",
                message: expect.stringContaining(
                  `c1 would restore export.csv (${big.length} bytes), more than the ${REVERT_MAX_RESTORED_BYTES} bytes a revert writes in one commit; nothing was reverted`,
                ),
                hint: REVERT_TOO_LARGE_HINT,
              });
              if (surface === "rest") expect(answer.status).toBe(403);
            }
            expect(f.snapshot()).toEqual(history[1]);
            expect(f.shas()).toEqual(["c0", "c1"]);
            // A file it cannot write back is never fetched whole.
            expect(f.repoGetRawFile).not.toHaveBeenCalled();
          } finally {
            await f.close();
          }
        }
      },
    );

    it("still deletes such a file, and sets one back that the commit grew past the limit", async () => {
      // Undoing its addition needs only its sha.
      const added = await fixture([FINE, { ...FINE, "export.csv": HUGE }]);
      try {
        expect(
          common(await added.call(surface, { sha: "c1", dryRun: true })),
        ).toMatchObject({
          ok: true,
          files: [{ path: "export.csv", change: "deleted" }],
        });
        expect(common(await added.call(surface, { sha: "c1" }))).toMatchObject({
          ok: true,
          commit: "c2",
        });
        expect(added.snapshot()).toEqual(FINE);
      } finally {
        await added.close();
      }

      // Its parent's bytes are small; the commit's are never read, and no
      // account rename is read into them.
      const grown = await fixture([
        { ...FINE, "export.csv": EXPORT },
        { ...FINE, "export.csv": HUGE },
      ]);
      try {
        expect(common(await grown.call(surface, { sha: "c1" }))).toMatchObject({
          ok: true,
          files: [{ path: "export.csv", change: "updated" }],
          bankMappings: [],
          commit: "c2",
        });
        expect(grown.snapshot()).toEqual({ ...FINE, "export.csv": EXPORT });
        expect(grown.repoGetRawFile).not.toHaveBeenCalled();
      } finally {
        await grown.close();
      }
    });
  });

  // w31-routine/620: revertLedgerCommit omitted `renames` (same-SHA file moves)
  // and `account` (renamed accounts) when calling runWriteWithValidation, so
  // reverting a clean file rename or account rename on a ledger with a
  // pre-existing error falsely reported `valid: false` with that error in
  // `newErrors`.
  describe("reverting a file or account rename with pre-existing errors (w31-routine/620)", () => {
    it("reports valid: true when reverting a file rename whose file holds a pre-existing error", async () => {
      const INITIAL: Snapshot = {
        "main.bean": 'include "err1.bean"\n',
        "err1.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
      };
      const f = await fixture([INITIAL]);
      try {
        const renamed = await f.renameFile("err1.bean", "err2.bean", true);
        expect(renamed.commit).toBe("c1");
        expect(renamed.validation).toEqual({
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
          valid: true,
        });

        const preview = await f.call(surface, { sha: "c1", dryRun: true });
        expect(common(preview)).toMatchObject({
          ok: true,
          commit: undefined,
          validation: {
            errorsBefore: 1,
            errorsAfter: 1,
            newErrors: [],
            valid: true,
          },
        });
        expect(f.snapshot()).toEqual({
          "main.bean": 'include "err2.bean"\n',
          "err2.bean": INITIAL["err1.bean"],
        });

        const committed = await f.call(surface, { sha: "c1" });
        expect(common(committed)).toMatchObject({
          ok: true,
          commit: "c2",
          validation: {
            errorsBefore: 1,
            errorsAfter: 1,
            newErrors: [],
            valid: true,
          },
        });
        expect(f.snapshot()).toEqual(INITIAL);
      } finally {
        await f.close();
      }
    });

    it("reports valid: true when reverting an account rename whose account holds a pre-existing error", async () => {
      const INITIAL: Snapshot = {
        "main.bean": 'include "err.bean"\n',
        "err.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
      };
      const f = await fixture([INITIAL]);
      try {
        const renamed = await f.rename("Assets:QA:ErrOld", "Assets:QA:ErrNew");
        expect(renamed.commit).toBe("c1");
        expect(renamed.validation).toEqual({
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
          valid: true,
        });

        const preview = await f.call(surface, { sha: "c1", dryRun: true });
        expect(common(preview)).toMatchObject({
          ok: true,
          commit: undefined,
          validation: {
            errorsBefore: 1,
            errorsAfter: 1,
            newErrors: [],
            valid: true,
          },
        });

        const committed = await f.call(surface, { sha: "c1" });
        expect(common(committed)).toMatchObject({
          ok: true,
          commit: "c2",
          validation: {
            errorsBefore: 1,
            errorsAfter: 1,
            newErrors: [],
            valid: true,
          },
        });
        expect(f.snapshot()).toEqual(INITIAL);
      } finally {
        await f.close();
      }
    });

    it("reports valid: true when reverting a parent account rename with multiple children holding pre-existing errors", async () => {
      const INITIAL: Snapshot = {
        "main.bean": [
          "2026-01-05 balance Assets:Bank:Checking 100 USD",
          "2026-01-05 balance Assets:Bank:Savings 200 USD",
          "",
        ].join("\n"),
      };
      const f = await fixture([INITIAL]);
      try {
        const renamed = await f.rename("Assets:Bank", "Assets:Cash");
        expect(renamed.commit).toBe("c1");
        expect(renamed.validation).toEqual({
          errorsBefore: 2,
          errorsAfter: 2,
          newErrors: [],
          valid: true,
        });

        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            validation: {
              errorsBefore: 2,
              errorsAfter: 2,
              newErrors: [],
              valid: true,
            },
          });
        }
        expect(f.snapshot()).toEqual(INITIAL);
      } finally {
        await f.close();
      }
    });

    it("reports valid: true when reverting a child-to-parent account rename whose account holds a pre-existing error", async () => {
      const INITIAL: Snapshot = {
        "main.bean": "2026-01-05 balance Assets:Bank:Sub 100 USD\n",
      };
      const f = await fixture([INITIAL]);
      try {
        const renamed = await f.rename("Assets:Bank:Sub", "Assets:Bank");
        expect(renamed.commit).toBe("c1");
        expect(renamed.validation).toEqual({
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
          valid: true,
        });

        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            validation: {
              errorsBefore: 1,
              errorsAfter: 1,
              newErrors: [],
              valid: true,
            },
          });
        }
        expect(f.snapshot()).toEqual(INITIAL);
      } finally {
        await f.close();
      }
    });

    it("reports valid: true when reverting an account rename with a pre-existing wrong-currency budget", async () => {
      const INITIAL: Snapshot = {
        "main.bean": [
          "2026-01-01 open Expenses:QA:Old USD",
          '2026-01-01 custom "budget" Expenses:QA:Old "monthly" 100 EUR',
          "",
        ].join("\n"),
      };
      const f = await fixture([INITIAL]);
      try {
        const renamed = await f.rename("Expenses:QA:Old", "Expenses:QA:New");
        expect(renamed.commit).toBe("c1");
        expect(renamed.validation).toEqual({
          errorsBefore: 0,
          errorsAfter: 0,
          newErrors: [],
          valid: true,
        });

        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            validation: {
              errorsBefore: 0,
              errorsAfter: 0,
              newErrors: [],
              valid: true,
            },
          });
        }
        expect(f.snapshot()).toEqual(INITIAL);
      } finally {
        await f.close();
      }
    });

    it("still reports valid: false when reverting a commit that genuinely fixed an error", async () => {
      const BROKEN_BALANCE: Snapshot = {
        "main.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
      };
      const FIXED_BALANCE: Snapshot = {
        "main.bean": [
          "2026-01-01 open Assets:QA:ErrOld USD",
          "2026-01-05 balance Assets:QA:ErrOld 999 USD",
          "",
        ].join("\n"),
      };
      const f = await fixture([BROKEN_BALANCE, FIXED_BALANCE]);
      try {
        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, { sha: "c1", dryRun });
          expect(common(answer)).toMatchObject({
            ok: true,
            validation: {
              errorsBefore: 0,
              errorsAfter: 1,
              newErrors: [
                {
                  message: "Account Assets:QA:ErrOld was never opened",
                  source: "main.bean:1",
                },
              ],
              valid: false,
            },
          });
        }
        expect(f.snapshot()).toEqual(BROKEN_BALANCE);
      } finally {
        await f.close();
      }
    });
  });
});

// Without resetting the in-process shadow counters, the whole file's MCP writes
// as alice share a single minute's write budget and later tests fail as
// RATE_LIMITED.
beforeEach(() => clearRateLimitShadows());
