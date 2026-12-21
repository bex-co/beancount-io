import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { PullRequestService } from "@/features/gitea/pull-request/service/pull-request-service";
import { PullRequestWorkflow } from "@/features/gitea/pull-request/workflow/pull-request-workflow";
import { PullRequestResolver } from "@/features/gitea/pull-request/api/pull-request-resolver";
import {
  AuthorizationService,
  AUTHORIZATION_ACTIONS,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { PULL_REQUEST_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * The MCP tool for one managePullRequests operation (ADR 019, 2026-10-18; w1/m38):
 * each operation is its own tool, so the call names it and drops `operation`.
 * An unknown operation names a tool that does not exist.
 */
const MCP_TOOL_FOR: Readonly<Record<string, string>> = {
  create: "createPullRequest",
  approve: "mergePullRequest",
  reject: "rejectPullRequest",
};
function perOperation(args: Record<string, unknown>) {
  const { operation, ...rest } = args;
  return {
    name:
      MCP_TOOL_FOR[String(operation)] ?? `no-such-tool-${String(operation)}`,
    arguments: rest,
  };
}

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
// MCP masks an uncoded failure's message in production; REST and GraphQL
// keep a DomainError's.
const prodConfig = { ...config, env: "production" } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.write"]),
  tokenId: "tok_pr",
};
const resultFields = "success message prNumber prUrl baseBranch headBranch";
const detailsFields =
  "number title description state author headBranch baseBranch files{filename additions deletions changes} diff";
let resolver: PullRequestResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;
type Surface = "rest" | "mcp" | "gql";
const surfaces: Surface[] = ["rest", "mcp", "gql"];
async function fixture(caller = identity, appConfig = config) {
  const branches = new Map<string, Map<string, string>>([
    ["main", new Map([["main.bean", "old"]])],
    ["feature/base", new Map([["main.bean", "old"]])],
  ]);
  const prs = new Map<
    number,
    {
      number: number;
      title: string;
      body: string;
      state: string;
      user: { login: string };
      head: { ref: string };
      base: { ref: string };
    }
  >();
  const check = jest.fn().mockResolvedValue(true);
  const authorization = new AuthorizationService({ check }, jest.fn());
  const authorize = jest.spyOn(authorization, "authorizeOrThrow");
  const user = { ledger_username: "alice", ledger_password: "fixture-only" };
  const models = { user: { getById: async () => user } };
  // A folder's entries on a branch, as Gitea lists them.
  const listing = (ref: string, dir?: string) => {
    const prefix = dir === undefined ? "" : `${dir}/`;
    const entries = new Map<string, { path: string; type: string }>();
    for (const file of branches.get(ref)?.keys() ?? []) {
      if (!file.startsWith(prefix)) continue;
      const [name, ...below] = file.slice(prefix.length).split("/");
      const path = prefix + name;
      entries.set(path, { path, type: below.length > 0 ? "dir" : "file" });
    }
    return [...entries.values()];
  };
  const repos = {
    repoGetContentsList: jest.fn(
      async (_o: string, _n: string, { ref }: { ref: string }) => ({
        data: listing(ref),
      }),
    ),
    repoGetBranch: jest.fn(async (_o: string, _n: string, branch: string) => {
      if (!branches.has(branch)) throw new Error("Base branch missing");
      return { data: { name: branch } };
    }),
    repoCompareDiff: jest.fn(async () => ({ data: { total_commits: 1 } })),
    repoDeleteBranch: jest.fn(
      async (_o: string, _n: string, branch: string) => {
        branches.delete(branch);
        return { data: null };
      },
    ),
    repoCreateBranch: jest.fn(
      async (
        _o: string,
        _n: string,
        input: { new_branch_name: string; old_ref_name: string },
      ) => {
        branches.set(
          input.new_branch_name,
          new Map(branches.get(input.old_ref_name)),
        );
        return { data: { name: input.new_branch_name } };
      },
    ),
    repoChangeFiles: jest.fn(
      async (
        _o: string,
        _n: string,
        input: {
          branch: string;
          new_branch: string;
          files: Array<{
            operation: "create" | "update";
            path: string;
            content: string;
            sha?: string;
          }>;
        },
      ) => {
        // One request: the branch and the commit land together or not at all.
        const next = new Map(branches.get(input.branch));
        for (const file of input.files) {
          if (file.operation === "update" && file.sha !== "sha-original")
            throw new Error("Stale SHA");
          next.set(file.path, Buffer.from(file.content, "base64").toString());
        }
        branches.set(input.new_branch, next);
        return { data: { files: [] } };
      },
    ),
    repoGetContents: jest.fn(
      async (
        _o: string,
        _n: string,
        filepath: string,
        { ref }: { ref: string },
      ) => {
        // Model gitea-api.ts URL interpolation (`/contents/${filepath}?ref=...`):
        // unencoded `#` or `?` truncates the path and drops `ref`, and a bare `%`
        // sequence fails with 400 Bad Request before lookup.
        const url = new URL(
          `/api/v1/repos/o/r/contents/${filepath}?ref=${encodeURIComponent(ref)}`,
          "https://git.test",
        );
        const rawPath = url.pathname.replace(
          /^\/api\/v1\/repos\/o\/r\/contents\//,
          "",
        );
        let path: string;
        try {
          path = rawPath.split("/").map(decodeURIComponent).join("/");
        } catch {
          throw { status: 400, error: { message: "400 Bad Request" } };
        }
        const resolvedRef = url.searchParams.get("ref") ?? "main";
        if (branches.get(resolvedRef)?.has(path))
          return { data: { sha: "sha-original" } };
        const folder = listing(resolvedRef, path);
        if (folder.length === 0) throw { status: 404 };
        return { data: folder };
      },
    ),
    repoUpdateFile: jest.fn(
      async (
        _o: string,
        _n: string,
        path: string,
        input: { branch: string; content: string; sha: string },
      ) => {
        if (input.sha !== "sha-original") throw new Error("Stale SHA");
        branches
          .get(input.branch)!
          .set(path, Buffer.from(input.content, "base64").toString());
        return { data: {} };
      },
    ),
    repoCreateFile: jest.fn(
      async (
        _o: string,
        _n: string,
        path: string,
        input: { branch: string; content: string },
      ) => {
        branches
          .get(input.branch)!
          .set(path, Buffer.from(input.content, "base64").toString());
        return { data: {} };
      },
    ),
    repoCreatePullRequest: jest.fn(
      async (
        _o: string,
        _n: string,
        input: { title: string; body: string; head: string; base: string },
      ) => {
        const pr = {
          number: 1,
          title: input.title,
          body: input.body,
          state: "open",
          user: { login: "alice" },
          head: { ref: input.head },
          base: { ref: input.base },
        };
        prs.set(1, pr);
        // Gitea's own page, on GIT_DOMAIN: a Docker target does not serve it.
        return {
          data: {
            ...pr,
            html_url: "https://git.example.com/alice/main/pulls/1",
          },
        };
      },
    ),
    repoGetPullRequest: jest.fn(async () => ({ data: prs.get(1) })),
    repoGetPullRequestFiles: jest.fn(async () => ({
      data: [
        { filename: "main.bean", additions: 1, deletions: 1, changes: 2 },
        { filename: "café.bean", additions: 1, deletions: 0, changes: 1 },
      ],
    })),
    repoDownloadPullDiffOrPatch: jest.fn(async () => ({
      data: "diff --git a/main.bean b/main.bean\n-old\n+new\n",
    })),
    repoMergePullRequest: jest.fn(async () => {
      const pr = prs.get(1);
      if (!pr || pr.state !== "open") throw new Error("PR is no longer open");
      branches.set(pr.base.ref, new Map(branches.get(pr.head.ref)));
      pr.state = "merged";
      return { data: {} };
    }),
    repoEditPullRequest: jest.fn(async () => {
      const pr = prs.get(1);
      if (!pr || pr.state !== "open") throw new Error("PR is no longer open");
      pr.state = "closed";
      return { data: {} };
    }),
  };
  const getUserApiClient = jest.fn(async () => ({ repos }));
  const service = new PullRequestService(
    { getUserApiClient } as never,
    authorization,
    NO_DIRECTIVE_LIMIT,
    { dashboard: { url: "https://app.example.com" } },
  );
  const workflow = new PullRequestWorkflow(
    service,
    models as never,
    {} as never,
  );
  resolver = new PullRequestResolver(workflow);
  schemaPromise ??= buildSchema({
    resolvers: [PullRequestResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { workflows: { pullRequest: workflow } } as unknown as AppLayers,
    appConfig,
    { apiKeys: false },
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      pullRequestWorkflow: workflow,
    } as unknown as McpRequestContext,
    appConfig,
  );
  const client = new Client({ name: "pr-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const gql = (source: string, variableValues?: Record<string, unknown>) =>
    graphql({
      schema,
      source,
      variableValues,
      contextValue: { identity: caller, getCurrentIdentity: () => caller },
    });
  const normalize = (v: unknown) =>
    JSON.parse(JSON.stringify(v), (_k, value) =>
      value === null ? undefined : value,
    );
  return {
    repos,
    branches,
    gql,
    prs,
    check,
    authorize,
    user,
    getUserApiClient,
    client,
    restUrl: rest.url,
    call: async (
      surface: Surface,
      operation: "create" | "approve" | "reject",
      input: Record<string, unknown> = {},
    ) => {
      if (surface === "rest") {
        const suffix = operation === "create" ? "" : `/1/${operation}`;
        const r = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/pull-requests${suffix}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          },
        );
        return { failed: !r.ok, data: await r.json() };
      }
      if (surface === "mcp") {
        const r = await client.callTool(
          perOperation({
            operation,
            ledger: "alice/main",
            ...(operation !== "create" && { prNumber: 1 }),
            ...input,
          }),
        );
        return {
          failed: r.isError === true,
          data: (r.structuredContent as { result?: unknown } | undefined)
            ?.result,
        };
      }
      const r =
        operation === "create"
          ? await gql(
              `mutation($input:CreatePRFromPatchInput!){createPullRequestFromPatch(input:$input){${resultFields}}}`,
              { input: { ledgerOwner: "alice", ledgerName: "main", ...input } },
            )
          : await gql(
              `mutation{${operation}PullRequest(ledgerOwner:"alice",ledgerName:"main",prNumber:1){${resultFields}}}`,
            );
      return {
        failed: Boolean(r.errors),
        data: r.data ? normalize(Object.values(r.data)[0]) : undefined,
      };
    },
    details: async (surface: Surface) => {
      if (surface === "rest") {
        const r = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/pull-requests/1`,
        );
        if (!r.ok) throw new Error(`REST ${r.status}`);
        return r.json();
      }
      if (surface === "mcp") {
        const r = await client.readResource({
          uri: "beancount://alice/main/pull-request?prNumber=1",
        });
        const c = r.contents[0];
        if (!("text" in c)) throw new Error("Expected JSON");
        return JSON.parse(c.text);
      }
      const r = await gql(
        `{getPullRequestDetails(ledgerOwner:"alice",ledgerName:"main",prNumber:1){${detailsFields}}}`,
      );
      if (r.errors) throw r.errors[0];
      return r.data?.getPullRequestDetails;
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}
const changes = [
  { path: "main.bean", content: "new" },
  { path: "café.bean", content: "Unicode café" },
];
// Create inputs require a description and a commit message on every surface.
const validCreate = {
  description: "Patch description",
  clearCommitMessage: "Patch commit",
};
// The merge's directive-limit check has its own tests
// (pull-request-merge-directive-limit.test.ts); here the ledger is unlimited.
jest.mock("@/features/gitea/policy/directive-limit-gate", () => ({
  ...jest.requireActual("@/features/gitea/policy/directive-limit-gate"),
  evaluateMergeDirectiveLimit: async () => ({ decision: "unlimited" }),
}));
const NO_DIRECTIVE_LIMIT = {
  favaClientFactory: { getPublicApiClient: async () => ({}) },
} as never;

describe("PR creation, inspection, and review through real adapters/workflow/service", () => {
  it.each(surfaces)(
    "creates patches, reads details, and merges via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const created = await f.call(surface, "create", {
          title: "Café patch",
          ...validCreate,
          description: "Review",
          baseBranch: "feature/base",
          changes,
        });
        expect(created.failed).toBe(false);
        // headBranch carries a timestamped random suffix; assert its shape.
        expect(created.data).toMatchObject({
          success: true,
          prNumber: 1,
          // The dashboard's page for it, the same on every surface.
          prUrl: "https://app.example.com/ledger/alice/main/pull/1",
          message: "Pull request created successfully",
          baseBranch: "feature/base",
        });
        expect((created.data as { headBranch?: unknown }).headBranch).toMatch(
          /^pr-patch-/,
        );
        const pr = f.prs.get(1)!;
        expect([...f.branches.get(pr.head.ref)!]).toEqual([
          ["main.bean", "new"],
          ["café.bean", "Unicode café"],
        ]);
        expect(f.branches.get("feature/base")?.get("main.bean")).toBe("old");
        expect(await f.details(surface)).toEqual({
          number: 1,
          title: "Café patch",
          description: "Review",
          state: "open",
          author: "alice",
          headBranch: pr.head.ref,
          baseBranch: "feature/base",
          files: [
            { filename: "main.bean", additions: 1, deletions: 1, changes: 2 },
            { filename: "café.bean", additions: 1, deletions: 0, changes: 1 },
          ],
          diff: "diff --git a/main.bean b/main.bean\n-old\n+new\n",
        });
        expect((await f.call(surface, "approve")).data).toEqual({
          success: true,
          message: "PR merged successfully",
        });
        expect(f.branches.get("feature/base")?.get("main.bean")).toBe("new");
        expect(pr.state).toBe("merged");
        expect((await f.call(surface, "approve")).data).toEqual({
          success: false,
          message: "PR is no longer open",
        });
        expect(f.authorize.mock.calls.map(([v]) => v.action)).toEqual([
          AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_CREATE,
          AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_READ,
          AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_APPROVE,
          AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_APPROVE,
        ]);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "defaults creation inputs and closes without merging via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const createData = (
          await f.call(surface, "create", {
            title: "Patch",
            ...validCreate,
            changes,
          })
        ).data;
        expect(createData).toMatchObject({ success: true });
        expect(f.prs.get(1)?.base.ref).toBe("main");
        expect(f.prs.get(1)?.body).toBe(validCreate.description);
        expect((await f.call(surface, "reject")).data).toEqual({
          success: true,
          message: "PR closed successfully",
        });
        expect(f.prs.get(1)?.state).toBe("closed");
        expect(f.branches.get("main")?.get("main.bean")).toBe("old");
        expect((await f.call(surface, "approve")).data).toMatchObject({
          success: false,
        });
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "preserves missing-credential failures via %s",
    async (surface) => {
      const f = await fixture();
      f.user.ledger_password = "";
      try {
        for (const op of ["create", "approve", "reject"] as const)
          expect(
            (
              await f.call(
                surface,
                op,
                op === "create"
                  ? { title: "Patch", ...validCreate, changes }
                  : {},
              )
            ).data,
          ).toEqual({
            success: false,
            message: "Ledger credentials not configured",
          });
        await expect(f.details(surface)).rejects.toThrow();
        expect(f.getUserApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "rejects malformed paths before branch creation via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const r = await f.call(surface, "create", {
          title: "Bad patch",
          ...validCreate,
          changes: [changes[0], { path: "../escape.bean", content: "bad" }],
        });
        expect(r.failed).toBe(true);
        expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
        expect(f.branches.size).toBe(2);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "refuses revoked access before repository calls via %s",
    async (surface) => {
      const f = await fixture();
      f.check.mockResolvedValue(false);
      try {
        for (const op of ["create", "approve", "reject"] as const)
          expect(
            (
              await f.call(
                surface,
                op,
                op === "create"
                  ? { title: "Patch", ...validCreate, changes }
                  : {},
              )
            ).failed,
          ).toBe(true);
        await expect(f.details(surface)).rejects.toThrow();
        expect(f.getUserApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "refuses write operations with read scope via %s",
    async (surface) => {
      const f = await fixture({
        ...identity,
        scopes: new Set(["ledger.read"]),
      });
      try {
        for (const op of ["create", "approve", "reject"] as const)
          expect(
            (
              await f.call(
                surface,
                op,
                op === "create"
                  ? { title: "Patch", ...validCreate, changes }
                  : {},
              )
            ).failed,
          ).toBe(true);
        expect(f.getUserApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)("refuses different-ledger pins via %s", async (surface) => {
    const f = await fixture({ ...identity, ledgerScope: "other/books" });
    try {
      for (const op of ["create", "approve", "reject"] as const)
        expect(
          (
            await f.call(
              surface,
              op,
              op === "create"
                ? { title: "Patch", ...validCreate, changes }
                : {},
            )
          ).failed,
        ).toBe(true);
      await expect(f.details(surface)).rejects.toThrow();
      expect(f.getUserApiClient).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it.each(surfaces)(
    "leaves no branch behind when a create is refused via %s",
    async (surface) => {
      const f = await fixture();
      try {
        // Nothing to apply: refused before any branch is minted.
        const empty = await f.call(surface, "create", {
          title: "Patch",
          ...validCreate,
          changes: [],
        });
        expect(empty.failed).toBe(true);
        expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
        // Changes that turn out identical to the base: the branch exists by
        // the time the empty diff is seen, and is removed again.
        f.repos.repoCompareDiff.mockResolvedValue({
          data: { total_commits: 0 },
        });
        const same = await f.call(surface, "create", {
          title: "Patch",
          ...validCreate,
          changes,
        });
        expect(same.failed).toBe(true);
        expect(f.repos.repoChangeFiles).toHaveBeenCalledTimes(1);
        expect([...f.branches.keys()]).toEqual(["main", "feature/base"]);
        expect(f.prs.size).toBe(0);
      } finally {
        await f.close();
      }
    },
  );
  it("answers creating against an unknown base branch as NOT_FOUND on every surface", async () => {
    const f = await fixture();
    f.repos.repoGetBranch.mockRejectedValue({ status: 404 });
    const input = {
      title: "Patch",
      ...validCreate,
      baseBranch: "qa-no-such-branch",
      changes,
    };
    try {
      const rest = await f.call("rest", "create", input);
      expect(rest.failed).toBe(true);
      expect(rest.data).toMatchObject({ error: { code: "NOT_FOUND" } });
      const mcp = await f.client.callTool(
        perOperation({ operation: "create", ledger: "alice/main", ...input }),
      );
      expect(mcp.isError).toBe(true);
      expect(mcp.structuredContent).toMatchObject({
        error: {
          code: "NOT_FOUND",
          hint: expect.stringContaining("baseBranch"),
        },
      });
      expect((await f.call("gql", "create", input)).failed).toBe(true);
      expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
      expect(f.branches.size).toBe(2);
    } finally {
      await f.close();
    }
  });
  // A clone on macOS or Windows keeps one of two paths that differ only by
  // letter case (w23-routine/068): one the branch has, or one this request creates.
  it.each([
    [
      [{ path: "MAIN.bean", content: "x" }],
      "MAIN.bean already exists as main.bean",
    ],
    [
      [
        { path: "notes.bean", content: "x" },
        { path: "Notes.bean", content: "y" },
      ],
      "Notes.bean already exists as notes.bean",
    ],
    [
      [{ path: "Main.bean/x.bean", content: "x" }],
      "already exists as main.bean",
    ],
  ])(
    "refuses creating %j, a case twin, on every surface and deletes its branch",
    async (twinChanges, message) => {
      const f = await fixture();
      const input = { title: "Patch", ...validCreate, changes: twinChanges };
      try {
        const rest = await f.call("rest", "create", input);
        expect(rest).toMatchObject({
          failed: true,
          data: {
            error: {
              code: "CONFLICT",
              message: expect.stringContaining(message),
            },
          },
        });
        const mcp = await f.client.callTool(
          perOperation({ operation: "create", ledger: "alice/main", ...input }),
        );
        expect(mcp.isError).toBe(true);
        expect(mcp.structuredContent).toMatchObject({
          error: {
            code: "CONFLICT",
            message: expect.stringContaining(message),
          },
        });
        expect((await f.call("gql", "create", input)).failed).toBe(true);
        expect(f.repos.repoCreatePullRequest).not.toHaveBeenCalled();
        expect([...f.branches.keys()]).toEqual(["main", "feature/base"]);
      } finally {
        await f.close();
      }
    },
  );
  describe("file-vs-folder and in-batch prefix collisions on every surface (w31-routine/084)", () => {
    const createMutation = `mutation($input:CreatePRFromPatchInput!){createPullRequestFromPatch(input:$input){${resultFields}}}`;

    it.each([
      [
        "a file beneath an existing file",
        [{ path: "main.bean/sub.bean", content: "; test\n" }],
        "main.bean is a file, not a folder",
        "Choose another path, or delete the file first.",
      ],
      [
        "a file at an existing folder",
        [{ path: "existingDir", content: "; test\n" }],
        "existing folder",
        "Choose another path, or delete the folder's files first.",
      ],
      [
        "a file and a nested path beneath it in one PR",
        [
          { path: "qa-dir", content: "; a\n" },
          { path: "qa-dir/sub.bean", content: "; b\n" },
        ],
        "would be both a file and a folder",
        "Create only one of the two, or rename one of them.",
      ],
      [
        "a file and a case-variant nested path beneath it in one PR",
        [
          { path: "qa-dir", content: "; a\n" },
          { path: "QA-DIR/sub.bean", content: "; b\n" },
        ],
        "would be both a file and a folder",
        "Create only one of the two, or rename one of them.",
      ],
      [
        "case-colliding new parent folders in one PR (w31-routine/085)",
        [
          { path: "Reports/q1.bean", content: "; a\n" },
          { path: "reports/q2.bean", content: "; b\n" },
        ],
        "reports/q2.bean already exists as Reports",
        "macOS and Windows keep one of two names that differ only by letter case, accents or an invisible character.",
      ],
      [
        "Unicode NFC/NFD-colliding new parent folders in one PR (w31-routine/085)",
        [
          { path: "Caf\u00e9/a.bean", content: "; a\n" },
          { path: "Cafe\u0301/b.bean", content: "; b\n" },
        ],
        "Cafe\u0301/b.bean already exists as Caf\u00e9",
        "macOS and Windows keep one of two names that differ only by letter case, accents or an invisible character.",
      ],
    ])(
      "refuses creating %s as CONFLICT on REST (409), MCP, and GraphQL before committing",
      async (_label, collisionChanges, expectedMessage, expectedHint) => {
        const f = await fixture();
        f.branches.get("main")!.set("existingDir/2026.bean", "; existing\n");
        const input = {
          title: "Collision patch",
          ...validCreate,
          changes: collisionChanges,
        };
        try {
          const restRes = await fetch(
            `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(input),
            },
          );
          expect(restRes.status).toBe(409);
          expect(await restRes.json()).toMatchObject({
            error: {
              code: "CONFLICT",
              message: expect.stringContaining(expectedMessage),
              metadata: { hint: expectedHint },
            },
          });

          const mcpRes = await f.client.callTool(
            perOperation({
              operation: "create",
              ledger: "alice/main",
              ...input,
            }),
          );
          expect(mcpRes.isError).toBe(true);
          expect(mcpRes.structuredContent).toMatchObject({
            error: {
              code: "CONFLICT",
              message: expect.stringContaining(expectedMessage),
              hint: expectedHint,
            },
          });

          const gqlRes = await f.gql(createMutation, {
            input: { ledgerOwner: "alice", ledgerName: "main", ...input },
          });
          expect(gqlRes.errors?.[0]).toMatchObject({
            message: expect.stringContaining(expectedMessage),
            originalError: {
              category: "CONFLICT",
              metadata: { hint: expectedHint },
            },
          });

          expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
          expect(f.repos.repoCreatePullRequest).not.toHaveBeenCalled();
          expect([...f.branches.keys()]).toEqual(["main", "feature/base"]);
        } finally {
          await f.close();
        }
      },
    );

    it("still refuses a read-only token as FORBIDDEN before path collision checks", async () => {
      const f = await fixture({
        ...identity,
        scopes: new Set(["ledger.read"]),
      });
      const input = {
        title: "Collision patch",
        ...validCreate,
        changes: [{ path: "main.bean/sub.bean", content: "; test\n" }],
      };
      try {
        const restRes = await fetch(
          `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          },
        );
        expect(restRes.status).toBe(403);

        const mcpRes = await f.client.callTool(
          perOperation({
            operation: "create",
            ledger: "alice/main",
            ...input,
          }),
        );
        expect(mcpRes.isError).toBe(true);
        expect(mcpRes.structuredContent).toMatchObject({
          error: { code: "FORBIDDEN" },
        });

        const gqlRes = await f.gql(createMutation, {
          input: { ledgerOwner: "alice", ledgerName: "main", ...input },
        });
        expect(gqlRes.errors?.[0]).toMatchObject({
          originalError: { category: "FORBIDDEN" },
        });
        expect(f.getUserApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  });
  it("answers reading an unknown pull request as NOT_FOUND on every surface", async () => {
    const f = await fixture();
    // What the generated client throws for a number Gitea does not know.
    f.repos.repoGetPullRequest.mockRejectedValue({ status: 404 });
    try {
      await expect(f.details("rest")).rejects.toThrow("REST 404");
      const rest = await fetch(
        `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests/1`,
      );
      // w31-routine/408: one hint on every surface, naming no surface's own read; it
      // named the MCP resource on REST and GraphQL too.
      expect(await rest.json()).toMatchObject({
        error: {
          code: "NOT_FOUND",
          metadata: { hint: PULL_REQUEST_NOT_FOUND_HINT },
        },
      });
      await expect(f.details("mcp")).rejects.toMatchObject({
        code: -32002,
        data: { code: "NOT_FOUND", hint: PULL_REQUEST_NOT_FOUND_HINT },
      });
      await expect(f.details("gql")).rejects.toMatchObject({
        originalError: { category: "NOT_FOUND" },
      });
      const gql = await f.gql(
        `{getPullRequestDetails(ledgerOwner:"alice",ledgerName:"main",prNumber:1){number}}`,
      );
      const [error] = gql.errors ?? [];
      expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
        code: "NOT_FOUND",
        hint: PULL_REQUEST_NOT_FOUND_HINT,
      });
      expect(PULL_REQUEST_NOT_FOUND_HINT).not.toMatch(
        /beancount:\/\/|getPullRequestDetails|\/api-gateway\//,
      );
    } finally {
      await f.close();
    }
  });
  it.each(["approve", "reject"] as const)(
    "answers %s of an unknown pull request as NOT_FOUND on every surface",
    async (operation) => {
      const f = await fixture();
      // What the generated client throws for a number Gitea does not know.
      f.repos.repoMergePullRequest.mockRejectedValue({ status: 404 });
      f.repos.repoEditPullRequest.mockRejectedValue({ status: 404 });
      try {
        const rest = await f.call("rest", operation);
        expect(rest.failed).toBe(true);
        expect(rest.data).toMatchObject({
          error: {
            code: "NOT_FOUND",
            metadata: { hint: PULL_REQUEST_NOT_FOUND_HINT },
          },
        });
        const mcp = await f.client.callTool(
          perOperation({ operation, ledger: "alice/main", prNumber: 1 }),
        );
        expect(mcp.isError).toBe(true);
        expect(mcp.structuredContent).toMatchObject({
          error: { code: "NOT_FOUND", hint: PULL_REQUEST_NOT_FOUND_HINT },
        });
        expect(JSON.stringify(mcp.structuredContent)).not.toContain(
          "Unknown error",
        );
        const gql = await f.gql(
          `mutation{${operation}PullRequest(ledgerOwner:"alice",ledgerName:"main",prNumber:1){${resultFields}}}`,
        );
        const [error] = gql.errors ?? [];
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "NOT_FOUND",
          hint: PULL_REQUEST_NOT_FOUND_HINT,
        });
      } finally {
        await f.close();
      }
    },
  );
  describe("a Gitea failure while creating names its step on every surface (w3-routine/645)", () => {
    const input = { title: "Patch", ...validCreate, changes };
    const createMutation = `mutation($input:CreatePRFromPatchInput!){createPullRequestFromPatch(input:$input){${resultFields}}}`;
    const mcpCreate = (f: Awaited<ReturnType<typeof fixture>>) =>
      f.client.callTool(
        perOperation({ operation: "create", ledger: "alice/main", ...input }),
      );

    it.each([
      ["repoChangeFiles", "committing the changes to new branch pr-patch-"],
      ["repoCreatePullRequest", "opening the pull request"],
    ] as const)(
      "reports a 500 in %s as SERVICE_UNAVAILABLE",
      async (method, step) => {
        const f = await fixture(identity, prodConfig);
        // A text body, as a panic or proxy page arrives through the client.
        f.repos[method].mockRejectedValue({
          status: 500,
          error: new SyntaxError("Unexpected token"),
          text: async () => "gitea panic",
        });
        const expected = expect.stringContaining(`Gitea 500 while ${step}`);
        try {
          const rest = await f.call("rest", "create", input);
          expect(rest.failed).toBe(true);
          expect(rest.data).toMatchObject({
            error: { code: "SERVICE_UNAVAILABLE", message: expected },
          });
          expect(rest.data.error.message).toContain("gitea panic");
          const mcp = await mcpCreate(f);
          expect(mcp.isError).toBe(true);
          expect(mcp.structuredContent).toMatchObject({
            error: {
              code: "SERVICE_UNAVAILABLE",
              message: expected,
              hint: expect.stringContaining("changing the request will not"),
            },
          });
          const gql = await f.gql(createMutation, {
            input: { ledgerOwner: "alice", ledgerName: "main", ...input },
          });
          expect(gql.errors?.[0]).toMatchObject({
            message: expected,
            originalError: { category: "SERVICE_UNAVAILABLE" },
          });
          // Nothing was opened, so every minted branch was removed again.
          expect([...f.branches.keys()]).toEqual(["main", "feature/base"]);
        } finally {
          await f.close();
        }
      },
    );

    it("keeps a repository refusal's step and reason on MCP in production", async () => {
      const f = await fixture(identity, prodConfig);
      f.repos.repoChangeFiles.mockRejectedValue({
        status: 409,
        error: { message: "sha does not match" },
      });
      const refused = {
        success: false,
        message: expect.stringMatching(
          /^Failed to create PR: Gitea 409 while committing the changes to new branch pr-patch-\S+: sha does not match$/,
        ),
      };
      try {
        expect((await f.call("rest", "create", input)).data).toEqual(refused);
        expect((await f.call("gql", "create", input)).data).toEqual(refused);
        const mcp = await mcpCreate(f);
        expect(mcp.isError).toBe(true);
        expect(mcp.structuredContent).toMatchObject({
          error: { code: "OPERATION_NOT_ALLOWED", message: refused.message },
          result: refused,
        });
      } finally {
        await f.close();
      }
    });
  });
  describe("non-positive and empty prNumber refusal on every surface (w31-routine/035)", () => {
    it.each([0, -1])(
      "refuses prNumber=%i for inspection on REST, MCP, and GraphQL without calling Gitea",
      async (badPrNumber) => {
        const f = await fixture();
        try {
          const restRes = await fetch(
            `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests/${badPrNumber}`,
          );
          expect(restRes.status).toBe(400);
          const restBody = await restRes.json();
          expect(restBody).toMatchObject({
            error: {
              code: "VALIDATION_FAILED",
              message: expect.stringContaining("prNumber"),
            },
          });

          await expect(
            f.client.readResource({
              uri: `beancount://alice/main/pull-request?prNumber=${badPrNumber}`,
            }),
          ).rejects.toMatchObject({
            code: -32602,
            data: {
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("prNumber"),
            },
          });

          const gqlRes = await f.gql(
            `{getPullRequestDetails(ledgerOwner:"alice",ledgerName:"main",prNumber:${badPrNumber}){${detailsFields}}}`,
          );
          expect(gqlRes.errors?.[0]).toMatchObject({
            message: expect.stringContaining("prNumber"),
            originalError: { category: "BAD_USER_INPUT" },
          });

          expect(f.getUserApiClient).not.toHaveBeenCalled();
          expect(f.repos.repoGetPullRequest).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("refuses empty ?prNumber= on MCP pull-request resource without calling Gitea", async () => {
      const f = await fixture();
      try {
        await expect(
          f.client.readResource({
            uri: "beancount://alice/main/pull-request?prNumber=",
          }),
        ).rejects.toMatchObject({
          code: -32602,
          data: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("prNumber"),
          },
        });
        expect(f.getUserApiClient).not.toHaveBeenCalled();
        expect(f.repos.repoGetPullRequest).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it.each([
      ["approve", 0],
      ["approve", -1],
      ["reject", 0],
      ["reject", -1],
    ] as const)(
      "refuses %s with prNumber=%i on REST, MCP, and GraphQL without calling Gitea",
      async (operation, badPrNumber) => {
        const f = await fixture();
        try {
          const restRes = await fetch(
            `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests/${badPrNumber}/${operation}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: "{}",
            },
          );
          expect(restRes.status).toBe(400);
          expect(await restRes.json()).toMatchObject({
            error: {
              code: "VALIDATION_FAILED",
              message: expect.stringContaining("prNumber"),
            },
          });

          const mcpRes = await f.client.callTool(
            perOperation({
              operation,
              ledger: "alice/main",
              prNumber: badPrNumber,
            }),
          );
          expect(mcpRes.isError).toBe(true);
          expect(mcpRes.structuredContent).toMatchObject({
            error: {
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("prNumber"),
            },
          });

          const gqlRes = await f.gql(
            `mutation{${operation}PullRequest(ledgerOwner:"alice",ledgerName:"main",prNumber:${badPrNumber}){${resultFields}}}`,
          );
          expect(gqlRes.errors?.[0]).toMatchObject({
            message: expect.stringContaining("prNumber"),
            originalError: { category: "BAD_USER_INPUT" },
          });

          expect(f.getUserApiClient).not.toHaveBeenCalled();
          expect(f.repos.repoMergePullRequest).not.toHaveBeenCalled();
          expect(f.repos.repoEditPullRequest).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  });

  describe("baseBranch with leading or trailing whitespace refusal on every surface (w31-routine/056)", () => {
    const createMutation = `mutation($input:CreatePRFromPatchInput!){createPullRequestFromPatch(input:$input){${resultFields}}}`;

    it.each([" main ", "main ", "\tmain\n", " no-such-branch-qa "])(
      "refuses baseBranch=%j as BAD_USER_INPUT on REST, MCP, and GraphQL without calling Gitea",
      async (badBaseBranch) => {
        const f = await fixture();
        const input = {
          title: "Patch",
          ...validCreate,
          baseBranch: badBaseBranch,
          changes,
        };
        try {
          const restRes = await fetch(
            `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(input),
            },
          );
          expect(restRes.status).toBe(400);
          expect(await restRes.json()).toMatchObject({
            error: {
              code: "BAD_USER_INPUT",
              metadata: { field: "baseBranch" },
            },
          });

          const mcpRes = await f.client.callTool(
            perOperation({
              operation: "create",
              ledger: "alice/main",
              ...input,
            }),
          );
          expect(mcpRes.isError).toBe(true);
          expect(mcpRes.structuredContent).toMatchObject({
            error: {
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("baseBranch"),
            },
          });

          const gqlRes = await f.gql(createMutation, {
            input: { ledgerOwner: "alice", ledgerName: "main", ...input },
          });
          expect(gqlRes.errors?.[0]).toMatchObject({
            message: expect.stringContaining("baseBranch"),
            originalError: {
              category: "BAD_USER_INPUT",
              metadata: { field: "baseBranch" },
            },
          });

          expect(f.getUserApiClient).not.toHaveBeenCalled();
          expect(f.repos.repoGetBranch).not.toHaveBeenCalled();
          expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
          expect(f.branches.size).toBe(2);
        } finally {
          await f.close();
        }
      },
    );

    it.each(["", "   "])(
      "refuses empty or blank baseBranch=%j as BAD_USER_INPUT on REST, MCP, and GraphQL without calling Gitea",
      async (blankBaseBranch) => {
        const f = await fixture();
        const input = {
          title: "Patch",
          ...validCreate,
          baseBranch: blankBaseBranch,
          changes,
        };
        try {
          const restRes = await fetch(
            `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(input),
            },
          );
          expect(restRes.status).toBe(400);
          expect(await restRes.json()).toMatchObject({
            error: {
              code: "BAD_USER_INPUT",
              message: "baseBranch must not be empty",
              metadata: { field: "baseBranch" },
            },
          });

          const mcpRes = await f.client.callTool(
            perOperation({
              operation: "create",
              ledger: "alice/main",
              ...input,
            }),
          );
          expect(mcpRes.isError).toBe(true);
          expect(mcpRes.structuredContent).toMatchObject({
            error: {
              code: "BAD_USER_INPUT",
              message: "baseBranch must not be empty",
            },
          });

          const gqlRes = await f.gql(createMutation, {
            input: { ledgerOwner: "alice", ledgerName: "main", ...input },
          });
          expect(gqlRes.errors?.[0]).toMatchObject({
            message: "baseBranch must not be empty",
            originalError: {
              category: "BAD_USER_INPUT",
              metadata: { field: "baseBranch" },
            },
          });

          expect(f.getUserApiClient).not.toHaveBeenCalled();
          expect(f.repos.repoGetBranch).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("still refuses a read-only token as FORBIDDEN when baseBranch has surrounding whitespace", async () => {
      const f = await fixture({
        ...identity,
        scopes: new Set(["ledger.read"]),
      });
      const input = {
        title: "Patch",
        ...validCreate,
        baseBranch: " main ",
        changes,
      };
      try {
        const restRes = await fetch(
          `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          },
        );
        expect(restRes.status).toBe(403);

        const mcpRes = await f.client.callTool(
          perOperation({
            operation: "create",
            ledger: "alice/main",
            ...input,
          }),
        );
        expect(mcpRes.isError).toBe(true);
        expect(mcpRes.structuredContent).toMatchObject({
          error: { code: "FORBIDDEN" },
        });

        const gqlRes = await f.gql(createMutation, {
          input: { ledgerOwner: "alice", ledgerName: "main", ...input },
        });
        expect(gqlRes.errors?.[0]).toMatchObject({
          originalError: { category: "FORBIDDEN" },
        });
        expect(f.getUserApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  });

  it("marks failed MCP reviews as errors while retaining their domain result", async () => {
    const f = await fixture();
    try {
      const r = await f.call("mcp", "approve");
      expect(r.failed).toBe(true);
      expect(r.data).toEqual({
        success: false,
        message: "PR is no longer open",
      });
      for (const args of [
        { operation: "create", ledger: "alice/main" },
        { operation: "approve", ledger: "alice/main" },
        { operation: "approve", ledger: "alice/main", prNumber: 1, changes },
        {
          operation: "reject",
          ledger: "alice/main",
          prNumber: 1,
          dry_run: true,
        },
      ])
        expect((await f.client.callTool(perOperation(args))).isError).toBe(
          true,
        );
    } finally {
      await f.close();
    }
  });

  // w31-routine/067: models spell shell-style `./` paths on MCP; normalize changes[].path
  // only at the MCP adapter so REST and GraphQL stay strict behind
  // assertSafeRepoPath.
  describe("dot-prefix path normalization on createPullRequest (w31-routine/067)", () => {
    it("normalizes ./ paths on MCP and commits canonical paths to the branch", async () => {
      const f = await fixture();
      try {
        const created = await f.call("mcp", "create", {
          title: "Dot patch",
          ...validCreate,
          changes: [
            { path: "./main.bean", content: "updated" },
            { path: "././imports/2026.bean", content: "; imported\n" },
          ],
        });
        expect(created.failed).toBe(false);
        expect(created.data).toMatchObject({ success: true, prNumber: 1 });
        const pr = f.prs.get(1)!;
        expect([...f.branches.get(pr.head.ref)!]).toEqual([
          ["main.bean", "updated"],
          ["imports/2026.bean", "; imported\n"],
        ]);
        expect(f.repos.repoChangeFiles).toHaveBeenCalledWith(
          "alice",
          "main",
          expect.objectContaining({
            files: [
              expect.objectContaining({
                operation: "update",
                path: "main.bean",
              }),
              expect.objectContaining({
                operation: "create",
                path: "imports/2026.bean",
              }),
            ],
          }),
          { format: "json" },
        );
      } finally {
        await f.close();
      }
    });

    it.each([
      "",
      ".",
      "./",
      "../escape.bean",
      "./../escape.bean",
      "a/../b.bean",
      "/main.bean",
      ".\\main.bean",
    ])(
      "still refuses unsafe change path %j on MCP with BAD_USER_INPUT",
      async (badPath) => {
        const f = await fixture();
        try {
          const mcpRes = await f.client.callTool(
            perOperation({
              operation: "create",
              ledger: "alice/main",
              title: "Bad patch",
              ...validCreate,
              changes: [{ path: badPath, content: "bad" }],
            }),
          );
          expect(mcpRes.isError).toBe(true);
          expect(mcpRes.structuredContent).toMatchObject({
            error: { code: "BAD_USER_INPUT" },
          });
          expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
          expect(f.branches.size).toBe(2);
        } finally {
          await f.close();
        }
      },
    );

    it.each(["rest", "gql"] as const)(
      "still refuses ./ paths on %s with BAD_USER_INPUT",
      async (surface) => {
        const f = await fixture();
        const input = {
          title: "Dot patch",
          ...validCreate,
          changes: [{ path: "./main.bean", content: "updated" }],
        };
        try {
          if (surface === "rest") {
            const r = await f.call("rest", "create", input);
            expect(r.failed).toBe(true);
            expect(r.data).toMatchObject({
              error: { code: "BAD_USER_INPUT" },
            });
          } else {
            const gqlRes = await f.gql(
              `mutation($input:CreatePRFromPatchInput!){createPullRequestFromPatch(input:$input){${resultFields}}}`,
              { input: { ledgerOwner: "alice", ledgerName: "main", ...input } },
            );
            expect(gqlRes.errors?.[0]).toMatchObject({
              originalError: { category: "BAD_USER_INPUT" },
            });
          }
          expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
          expect(f.branches.size).toBe(2);
        } finally {
          await f.close();
        }
      },
    );
  });

  describe("percent-encoded repoGetContents paths across REST, MCP, and GraphQL (w31-routine/090)", () => {
    const createMutation = `mutation($input:CreatePRFromPatchInput!){createPullRequestFromPatch(input:$input){${resultFields}}}`;

    it.each(surfaces)(
      "creates files with %% and # paths and nested %%/# directories via %s",
      async (surface) => {
        const f = await fixture();
        f.branches
          .get("main")!
          .set("dir%1/sub#2/existing.bean", "; existing\n");
        try {
          const created = await f.call(surface, "create", {
            title: "Special path patch",
            ...validCreate,
            baseBranch: "main",
            changes: [
              { path: "qa-100%.bean", content: "; pct\n" },
              { path: "main.bean#probe", content: "; hash\n" },
              { path: "dir%1/sub#2/note.bean", content: "; nested\n" },
            ],
          });
          expect(created.failed).toBe(false);
          expect(created.data).toMatchObject({ success: true, prNumber: 1 });
          expect(
            f.repos.repoGetContents.mock.calls.map((call) => call[2]),
          ).toEqual([
            "qa-100%25.bean",
            "main.bean%23probe",
            "dir%251/sub%232/note.bean",
            "dir%251",
            "dir%251/sub%232",
          ]);
          const body = f.repos.repoChangeFiles.mock.calls[0][2];
          expect(body.files).toEqual([
            expect.objectContaining({
              operation: "create",
              path: "qa-100%.bean",
            }),
            expect.objectContaining({
              operation: "create",
              path: "main.bean#probe",
            }),
            expect.objectContaining({
              operation: "create",
              path: "dir%1/sub#2/note.bean",
            }),
          ]);
          const pr = f.prs.get(1)!;
          expect(f.branches.get(pr.head.ref)!.get("qa-100%.bean")).toBe(
            "; pct\n",
          );
          expect(f.branches.get(pr.head.ref)!.get("main.bean#probe")).toBe(
            "; hash\n",
          );
          expect(
            f.branches.get(pr.head.ref)!.get("dir%1/sub#2/note.bean"),
          ).toBe("; nested\n");
        } finally {
          await f.close();
        }
      },
    );

    it("refuses main.bean#aux?bad as BAD_USER_INPUT on REST, MCP, and GraphQL without writing", async () => {
      const f = await fixture();
      const input = {
        title: "Bypass check",
        ...validCreate,
        baseBranch: "main",
        changes: [{ path: "main.bean#aux?bad", content: "; probe\n" }],
      };
      try {
        const restRes = await fetch(
          `${f.restUrl}/api-gateway/v1/ledgers/alice/main/pull-requests`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          },
        );
        expect(restRes.status).toBe(400);
        expect(await restRes.json()).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining('<>:"|?*'),
          },
        });

        const mcpRes = await f.client.callTool(
          perOperation({
            operation: "create",
            ledger: "alice/main",
            ...input,
          }),
        );
        expect(mcpRes.isError).toBe(true);
        expect(mcpRes.structuredContent).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining('<>:"|?*'),
          },
        });

        const gqlRes = await f.gql(createMutation, {
          input: { ledgerOwner: "alice", ledgerName: "main", ...input },
        });
        expect(gqlRes.errors?.[0]).toMatchObject({
          message: expect.stringContaining('<>:"|?*'),
          originalError: { category: "BAD_USER_INPUT" },
        });

        expect(f.repos.repoChangeFiles).not.toHaveBeenCalled();
        expect(f.branches.size).toBe(2);
      } finally {
        await f.close();
      }
    });
  });
});
