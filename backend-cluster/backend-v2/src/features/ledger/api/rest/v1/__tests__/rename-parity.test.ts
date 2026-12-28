import "reflect-metadata";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerMutationResolver } from "../../../resolvers/ledger-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { RENAME_DIRECTORY_HINT } from "@/features/ledger/utils/directory-listing";
import {
  globMatches,
  isGlobPattern,
} from "@/features/ledger/utils/include-target";
import { ENTRY_POINT_HINT } from "@/features/ledger/utils/ledger-entry-point";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { formatError } from "@/server/graphql/format-error";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { FavaApiError } from "@/foundation/fava/api-client";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
/** Each surface's own directory listing, which a directory rename names (w31-routine/408). */
const DIRECTORY_LISTING: Record<string, string> = {
  mcp: "MCP `listLedgerFiles`",
  gql: "GraphQL `getLedgerDirContent`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/files?dir=`",
};
/** Each surface's own file update, which the entry point's refusal names (w31-routine/410). */
const FILE_UPDATE: Record<string, string> = {
  mcp: "MCP `updateLedgerFiles` with `content`",
  gql: "GraphQL `updateLedgerFile`",
  rest: "REST `PUT` on the file",
};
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
// Every MCP call here is charged to one identity's write budget; the file
// makes more than a minute's worth, so each test starts with a fresh one.
beforeEach(() => clearRateLimitShadows());

type FixtureFiles = Map<
  string,
  { content: string; sha: string; encoding?: string }
>;

async function fixture(
  caller = identity,
  initial: Record<string, string> = {
    "old.bean": "; Café\n",
    "occupied.bean": "; existing\n",
  },
  errorBatches: {
    message: string;
    source?: { filename: string; lineno: number };
  }[][] = [[], []],
) {
  const errorCalls = { count: 0 };
  const shaOf = (seed: string) => createHash("sha1").update(seed).digest("hex");
  const files: FixtureFiles = new Map(
    Object.entries(initial).map(([path, content], index) => [
      path,
      { content, sha: shaOf(`sha-${index}-${path}`) },
    ]),
  );
  const state = {
    writable: true,
    exists: true,
    visible: true,
    commit: undefined as string | undefined,
  };
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  // The include closure from main.bean, as the ledger service lists it (exact
  // and glob includes): a non-`.bean` file in it is an includer (w31-routine/023).
  const sourceFilesOf = (map: ReadonlyMap<string, { content: string }>) => {
    const reached = new Set<string>();
    const pending = ["main.bean"];
    for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
      const content = map.get(path)?.content;
      if (content === undefined || reached.has(path)) continue;
      reached.add(path);
      for (const [, target = ""] of content.matchAll(
        /^include[ \t]*"([^"]+)"/gm,
      )) {
        const resolved = target.startsWith("/")
          ? target.slice(1)
          : posix.join(posix.dirname(path), target);
        if (isGlobPattern(resolved)) {
          for (const candidate of map.keys()) {
            if (globMatches(resolved, candidate)) pending.push(candidate);
          }
        } else {
          pending.push(resolved);
        }
      }
    }
    return [...reached].sort();
  };
  const sourceFiles = () => sourceFilesOf(files);
  const OPEN_RE = /^\d{4}-\d{2}-\d{2} open (\S+)(.*)$/;
  const CLOSE_RE = /^(\d{4}-\d{2}-\d{2}) close (\S+)/;
  const loadedOpens = () =>
    sourceFiles().flatMap((path) =>
      (files.get(path)?.content ?? "").split("\n").flatMap((line, index) => {
        const open = OPEN_RE.exec(line);
        if (!open) return [];
        const currencies = open[2]!
          .replace(/"[^"]*"/g, " ")
          .split(";")[0]!
          .split(/[\s,]+/)
          .filter(Boolean);
        return [
          {
            directive_type: "Open",
            account: open[1]!,
            currencies: currencies.length > 0 ? currencies : null,
            source: { path, lineno: index + 1 },
          },
        ];
      }),
    );
  const loadedCloses = () =>
    sourceFiles().flatMap((path) =>
      (files.get(path)?.content ?? "").split("\n").flatMap((line, index) => {
        const close = CLOSE_RE.exec(line);
        return close
          ? [
              {
                directive_type: "Close",
                account: close[2]!,
                date: close[1]!,
                source: { path, lineno: index + 1 },
              },
            ]
          : [];
      }),
    );
  const toPublic = (path: string) => {
    const entry = files.get(path);
    if (!entry) return null;
    return {
      name: path.split("/").pop(),
      path,
      type: "file",
      sha: entry.sha,
      size: entry.content.length,
      content: entry.content,
      encoding: entry.encoding ?? null,
    };
  };
  // Matches ledger/src/api/files.ts: GET /files collapses directories to null,
  // while POST /files-content preserves `{ type: "dir" }` entries (w31-routine/087).
  const toContentEntry = (path: string) => {
    const file = toPublic(path);
    if (file) return file;
    const prefix = `${path}/`;
    if ([...files.keys()].some((candidate) => candidate.startsWith(prefix))) {
      return {
        name: path.split("/").pop(),
        path,
        type: "dir",
        sha: shaOf(`dir-${path}`),
        size: 0,
        content: null,
        encoding: null,
      };
    }
    return null;
  };
  const change = jest.fn(async (_owner, _name, options) => {
    // Gitea checks every path a batch creates against the tree the commit
    // starts from, where a file the same batch deletes still stands, and
    // answers 422 (w31-routine/459).
    const isFolder = (path: string) =>
      [...files.keys()].some((candidate) => candidate.startsWith(`${path}/`));
    for (const op of options.files) {
      if (op.operation !== "create") continue;
      const segments = (op.path as string).split("/");
      for (let depth = 1; depth < segments.length; depth += 1) {
        const parent = segments.slice(0, depth).join("/");
        if (files.has(parent)) {
          throw new FavaApiError(
            `a file exists where you’re trying to create a subdirectory [path: ${parent}]`,
            422,
          );
        }
      }
      if (isFolder(op.path)) {
        throw new FavaApiError(
          `a directory exists where you’re trying to create a file [path: ${op.path}]`,
          422,
        );
      }
    }
    for (const op of options.files) {
      if (op.operation === "create" && files.has(op.path)) {
        throw new Error("Fixture repository conflict");
      }
      if (
        (op.operation === "update" || op.operation === "delete") &&
        !files.has(op.path)
      ) {
        throw new Error("Fixture missing file");
      }
    }
    for (const op of options.files) {
      if (op.operation === "create") {
        const content = op.content
          ? Buffer.from(op.content.replace(/\s/g, ""), "base64").toString(
              "utf-8",
            )
          : "";
        files.set(op.path, { content, sha: shaOf(`sha-new-${op.path}`) });
      } else if (op.operation === "update") {
        const content = op.content
          ? Buffer.from(op.content.replace(/\s/g, ""), "base64").toString(
              "utf-8",
            )
          : "";
        files.set(op.path, { content, sha: shaOf(`sha-upd-${op.path}`) });
      } else if (op.operation === "delete") {
        files.delete(op.path);
      }
    }
    return envelope(state.commit ? { commit: state.commit } : {});
  });
  const fava = {
    getAdminClient: () => ({
      ledgers: {
        getLedger: async () => {
          if (!state.exists) throw new FavaApiError("Not Found", 404);
          return envelope({ id: 42, private: true });
        },
      },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        collaborators: {
          getLedgerCollaboratorPermission: async () => {
            // Not a collaborator: a private ledger the caller cannot see.
            if (!state.visible) throw new FavaApiError("Not Found", 404);
            return envelope({ permission: state.writable ? "write" : "read" });
          },
        },
      },
    }),
    getPublicApiClient: async () => ({
      journal: {
        getJournal: async (
          _o: string,
          _n: string,
          query?: {
            directive_types?: string[];
            limit?: number;
            offset?: number;
          },
        ) => {
          const all = [...loadedOpens(), ...loadedCloses()];
          const filtered = query?.directive_types?.length
            ? all.filter((item) =>
                query.directive_types!.includes(item.directive_type),
              )
            : all;
          const offset = query?.offset ?? 0;
          const items =
            query?.limit !== undefined
              ? filtered.slice(offset, offset + query.limit)
              : filtered.slice(offset);
          return envelope({ items, total: filtered.length });
        },
      },
      // The file-write gate projects bean-check over the new contents.
      reports: {
        checkProjectedErrors: async () => envelope([]),
        getLedgerSourceFiles: async () => envelope(sourceFiles()),
        getProjectedSourceFiles: async (
          _o: string,
          _n: string,
          body: { files: { path: string; content: string | null }[] },
        ) => {
          const projected = new Map(files);
          for (const overlay of body.files) {
            if (overlay.content === null) {
              projected.delete(overlay.path);
            } else {
              projected.set(overlay.path, {
                content: Buffer.from(
                  overlay.content.replace(/\s/g, ""),
                  "base64",
                ).toString("utf-8"),
                sha: shaOf(`proj-${overlay.path}`),
              });
            }
          }
          return envelope(sourceFilesOf(projected));
        },
        getLedgerAccounts: async () =>
          envelope(
            Object.fromEntries(
              loadedOpens().map(({ account }) => [account, {}]),
            ),
          ),
      },
      ledgers: {
        changeLedgerFiles: change,
        deleteLedgerFile: async (
          _o: string,
          _n: string,
          options: { path: string },
        ) => {
          if (!files.has(options.path)) throw new Error("Fixture missing file");
          files.delete(options.path);
          return envelope(state.commit ? { commit: state.commit } : {});
        },
        getLedgerFile: async (
          _o: string,
          _n: string,
          query: { path: string },
        ) => envelope(toPublic(query.path)),
        getLedgerFilesContent: async (
          _o: string,
          _n: string,
          body: { files: string[] },
        ) => envelope(body.files.map(toContentEntry).filter(Boolean)),
        getLedgerDirContent: async (
          _o: string,
          _n: string,
          query?: { dir_path?: string | null },
        ) => {
          const prefix = query?.dir_path ? `${query.dir_path}/` : "";
          const seen = new Map<
            string,
            { type: string; path: string; name: string }
          >();
          for (const path of files.keys()) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length);
            const slash = rest.indexOf("/");
            if (slash === -1) {
              seen.set(path, { type: "file", path, name: rest });
            } else {
              const sub = prefix + rest.slice(0, slash);
              seen.set(sub, {
                type: "dir",
                path: sub,
                name: rest.slice(0, slash),
              });
            }
          }
          return envelope([...seen.values()]);
        },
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
  const ledgerData = {
    getSourceFiles: async () => sourceFiles(),
    getErrors: jest.fn(async () => {
      const batch =
        errorBatches[Math.min(errorCalls.count, errorBatches.length - 1)] ?? [];
      errorCalls.count += 1;
      return batch;
    }),
  };
  const workflow = new LedgerWorkflow(
    fava as never,
    {} as never,
    {} as never,
    {} as never,
    // The workflow reads the ledger's errors around a rename itself (w23-routine/233).
    ledgerData as never,
    {} as never,
    {} as never,
    config,
    authorization,
  );
  resolver = new LedgerMutationResolver(workflow);
  // The delete-guard parity below drives the real repo service through the
  // same fake repository; rename never touches it.
  const ledgerRepo = new LedgerRepoService(fava as never, authorization);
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
  const client = new Client({ name: "rename-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    files,
    state,
    change,
    sourceFiles,
    listTools: () => client.listTools(),
    call: async (
      surface: string,
      oldPath: string,
      newPath: string,
      extra: Record<string, unknown> = {},
      messageKey = "message",
    ) => {
      const { message: messageOverride, ...restExtra } = extra;
      const args = {
        oldPath,
        newPath,
        [messageKey]: "message" in extra ? messageOverride : "Move café file",
        ...restExtra,
      };
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/rename-file`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(args),
          },
        );
        const body = await response.json();
        const hint = (body as { error?: { metadata?: { hint?: string } } })
          .error?.metadata?.hint;
        return {
          success: response.status === 200,
          result: body,
          code: (body as { error?: { code?: string } }).error?.code,
          ...(response.status === 200
            ? {}
            : {
                status: response.status,
                message: (body as { error?: { message?: string } }).error
                  ?.message,
              }),
          ...(hint !== undefined && { hint }),
        };
      }
      if (surface === "gql") {
        // Declare whichever commit-message spellings this call carries, so
        // the conflict case actually sends both.
        const keys = ["message", "description"].filter((key) => key in args);
        const defs = [
          "$oldPath:String!",
          "$newPath:String!",
          ...keys.map((key) => `$${key}:String`),
          "$updateIncludes:Boolean",
          "$dryRun:Boolean",
          // Twin (w23-routine/m9/t002): MCP spells the preview flag dry_run.
          "$dry_run:Boolean",
        ].join(",");
        const uses = [
          "oldPath:$oldPath",
          "newPath:$newPath",
          ...keys.map((key) => `${key}:$${key}`),
          "updateIncludes:$updateIncludes",
          "dryRun:$dryRun",
          "dry_run:$dry_run",
        ].join(",");
        const result = await graphql({
          schema,
          source: `mutation(${defs}) { renameLedgerFile(ledgerId:"alice/main",${uses}) { message dryRun oldPath newPath updatedIncludes preview { path text } errorsBefore errorsAfter newErrors { message source } valid } }`,
          variableValues: args,
          contextValue: { identity: caller, getCurrentIdentity: () => caller },
        });
        const error = result.errors?.[0];
        const extensions = error
          ? formatError(error.toJSON(), error).extensions
          : undefined;
        return {
          success: !result.errors,
          result: result.data?.renameLedgerFile,
          code: extensions?.code,
          message: error?.message,
          ...(extensions?.field !== undefined && { field: extensions.field }),
          ...(extensions?.hint !== undefined && { hint: extensions.hint }),
        };
      }
      const result = await client.callTool({
        name: "renameLedgerFile",
        arguments: {
          ...args,
          ...(caller.ledgerScope ? {} : { ledger: "alice/main" }),
        },
      });
      const failure = (
        result.structuredContent as {
          error?: { code?: string; message?: string; hint?: string };
        }
      )?.error;
      return {
        success: !result.isError,
        result: (result.structuredContent as { result?: unknown })?.result,
        code: failure?.code,
        message: failure?.message,
        ...(failure?.hint !== undefined && { hint: failure.hint }),
      };
    },
    deleteFile: async (
      surface: string,
      path: string,
      removeIncludes?:
        | boolean
        | {
            removeIncludes?: boolean | null;
            remove_includes?: boolean | null;
          },
    ) => {
      if (surface === "rest") {
        const bodyPayload =
          typeof removeIncludes === "object"
            ? removeIncludes
            : removeIncludes
              ? { removeIncludes }
              : {};
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/files/${path}`,
          {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(bodyPayload),
          },
        );
        const body = (await response.json()) as {
          commit?: string;
          error?: { code?: string; message?: string };
        };
        return {
          success: response.status === 200,
          result: body,
          code: body.error?.code,
          message: body.error?.message,
          commit: body.commit,
        };
      }
      if (surface === "gql") {
        const flags =
          typeof removeIncludes === "object"
            ? removeIncludes
            : removeIncludes === undefined
              ? {}
              : { removeIncludes };
        const flagKeys = (
          ["removeIncludes", "remove_includes"] as const
        ).filter((key) => key in flags);
        const defs = [
          "$path:String!",
          "$sha:String!",
          ...flagKeys.map((key) => `$${key}:Boolean`),
        ].join(",");
        const uses = [
          "path:$path",
          "sha:$sha",
          ...flagKeys.map((key) => `${key}:$${key}`),
        ].join(",");
        const result = await graphql({
          schema,
          source: `mutation(${defs}) { deleteLedgerFile(ledgerId:"alice/main",${uses}) { path commit } }`,
          variableValues: {
            path,
            sha: files.get(path)?.sha ?? "0".repeat(40),
            ...flags,
          },
          contextValue: { identity: caller, getCurrentIdentity: () => caller },
        });
        const error = result.errors?.[0];
        const extensions = error
          ? formatError(error.toJSON(), error).extensions
          : undefined;
        return {
          success: !result.errors,
          result,
          code: extensions?.code,
          message: error?.message,
          commit:
            (
              result.data?.deleteLedgerFile as
                | { commit?: string | null }
                | undefined
            )?.commit ?? undefined,
        };
      }
      const flagArgs =
        typeof removeIncludes === "object"
          ? removeIncludes
          : removeIncludes
            ? { remove_includes: true }
            : {};
      const result = await client.callTool({
        name: "deleteLedgerFiles",
        arguments: {
          description: "prune",
          files: [{ path }],
          ...flagArgs,
        },
      });
      const failure = (
        result.structuredContent as {
          error?: { code?: string; message?: string };
        }
      )?.error;
      return {
        success: !result.isError,
        result: result.structuredContent,
        code: failure?.code,
        message: failure?.message,
        commit: (result.structuredContent as { result?: { commit?: string } })
          ?.result?.commit,
      };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

// MCP write results carry the write outcome (summary first, then wrote,
// entryHashes, validation); REST and GraphQL keep the plain paths contract.
// Every surface echoes the preview flag — dryRun, except MCP's dry_run —
// with an empty preview on a commit, and a preview reports nothing written
// (w23-routine/m7/t004, shared w23-routine/m7/t007).
const withRenameOutcome = (
  surface: string,
  base: Record<string, unknown>,
  summary: string,
  preview: boolean,
) =>
  surface === "mcp"
    ? {
        ...base,
        dry_run: preview,
        summary,
        wrote: preview
          ? []
          : [
              ...new Set([
                base["newPath"],
                base["oldPath"],
                ...(base["updatedIncludes"] as string[]),
              ]),
            ].map((path) => ({ path })),
        entryHashes: [],
        validation: {
          errorsBefore: 0,
          errorsAfter: 0,
          newErrors: [],
          valid: true,
        },
      }
    : {
        ...base,
        dryRun: preview,
        errorsBefore: 0,
        errorsAfter: 0,
        newErrors: [],
        valid: true,
      };

describe.each(["rest", "gql", "mcp"])("rename via %s", (surface) => {
  const withOutcome = (base: Record<string, unknown>, summary: string) =>
    withRenameOutcome(surface, base, summary, false);
  it.each([identity, { ...identity, ledgerScope: undefined }])(
    "moves the contents with the supplied message for %j",
    async (caller) => {
      const f = await fixture(caller);
      try {
        expect(await f.call(surface, "old.bean", "folder/new.bean")).toEqual({
          success: true,
          result: withOutcome(
            {
              message: "Renamed old.bean → folder/new.bean",
              oldPath: "old.bean",
              newPath: "folder/new.bean",
              updatedIncludes: [],
              preview: [],
            },
            "Renamed old.bean → folder/new.bean. No new bean-check errors.",
          ),
        });
        expect(
          [...f.files].map(([path, entry]) => [path, entry.content]),
        ).toEqual([
          ["occupied.bean", "; existing\n"],
          ["folder/new.bean", "; Café\n"],
        ]);
        expect(f.change).toHaveBeenCalledWith(
          "alice",
          "main",
          expect.objectContaining({
            files: expect.arrayContaining([
              expect.objectContaining({
                operation: "create",
                path: "folder/new.bean",
              }),
              expect.objectContaining({
                operation: "delete",
                path: "old.bean",
              }),
            ]),
            message: "Move café file",
          }),
        );
        const created = f.change.mock.calls[0][2].files.find(
          (op: { operation: string }) => op.operation === "create",
        );
        expect(
          Buffer.from(created.content.replace(/\s/g, ""), "base64").toString(
            "utf-8",
          ),
        ).toBe("; Café\n");
      } finally {
        await f.close();
      }
    },
  );
  it.each(["occupied.bean", "../escape.bean", "/absolute.bean"])(
    "refuses target %s without losing source contents",
    async (target) => {
      const f = await fixture();
      const before = [...f.files].map(([path, entry]) => [path, entry.content]);
      try {
        expect((await f.call(surface, "old.bean", target)).success).toBe(false);
        expect(
          [...f.files].map(([path, entry]) => [path, entry.content]),
        ).toEqual(before);
        if (target !== "occupied.bean") expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("answers a source that does not exist as NOT_FOUND and writes nothing", async () => {
    const f = await fixture();
    try {
      const outcome = await f.call(surface, "ghost.bean", "new.bean");
      expect(outcome).toMatchObject({ success: false, code: "NOT_FOUND" });
      if (surface === "rest") {
        expect(outcome).toMatchObject({ status: 404 });
      }
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  // w31-routine/087: GET /files collapses directories to null; rename must still
  // distinguish an existing directory from a missing file on every surface.
  it.each([false, true])(
    "refuses renaming an existing directory as BAD_USER_INPUT (dryRun=%s)",
    async (dryRun) => {
      const f = await fixture(identity, {
        "old.bean": "; Café\n",
        "reports/q1.bean": "; q1\n",
      });
      try {
        const previewFlag = dryRun
          ? surface === "mcp"
            ? { dry_run: true }
            : { dryRun: true }
          : {};
        const outcome = await f.call(
          surface,
          "reports",
          "reports2",
          previewFlag,
        );
        expect(outcome).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: "reports is a directory, not a file",
          hint: RENAME_DIRECTORY_HINT,
        });
        // w31-routine/408: the listing it points to is this surface's own. It named
        // only MCP's `listLedgerFiles` on all three.
        expect(outcome.hint).toContain(DIRECTORY_LISTING[surface]);
        if (surface === "rest") {
          expect(outcome).toMatchObject({ status: 400 });
        }
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("refuses renaming onto an existing directory as CONFLICT and writes nothing", async () => {
    const f = await fixture(identity, {
      "old.bean": "; Café\n",
      "reports/q1.bean": "; q1\n",
    });
    try {
      const outcome = await f.call(surface, "old.bean", "reports");
      expect(outcome).toMatchObject({
        success: false,
        code: "CONFLICT",
        message: expect.stringContaining(
          "reports cannot be created: it is an existing folder",
        ),
      });
      if (surface === "rest") {
        expect(outcome).toMatchObject({ status: 409 });
      }
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  // w31-routine/459: the moved file still stands in the tree the commit starts
  // from, so it blocks a path beneath itself, and a folder it alone holds
  // blocks a file of that name. The preview approved both and every commit
  // was refused.
  describe.each<{
    files: Record<string, string>;
    oldPath: string;
    newPath: string;
    message: string;
    outside: string;
    extra?: Record<string, unknown>;
  }>([
    {
      files: { acc: "; acc\n" },
      oldPath: "acc",
      newPath: "acc/x.bean",
      message: "acc/x.bean cannot be created: acc is a file, not a folder",
      outside: "acc",
    },
    {
      files: { "d2/only.bean": "; only\n" },
      oldPath: "d2/only.bean",
      newPath: "d2",
      message: "d2 cannot be created: it is an existing folder",
      outside: "d2",
    },
    {
      files: { "d1/a.bean": 'include "b.bean"\n', "d1/b.bean": "; b\n" },
      oldPath: "d1/b.bean",
      newPath: "d1/b.bean/x.bean",
      message:
        "d1/b.bean/x.bean cannot be created: d1/b.bean is a file, not a folder",
      outside: "d1/b.bean",
      extra: { updateIncludes: true },
    },
  ])(
    "$oldPath onto $newPath",
    ({ files, oldPath, newPath, message, outside, extra = {} }) => {
      it.each([true, false])(
        "is refused as CONFLICT, preview and commit alike (dryRun=%s)",
        async (dryRun) => {
          const f = await fixture(identity, files);
          const before = [...f.files].map(([path, entry]) => [
            path,
            entry.content,
          ]);
          try {
            const outcome = await f.call(surface, oldPath, newPath, {
              ...extra,
              ...(dryRun &&
                (surface === "mcp" ? { dry_run: true } : { dryRun: true })),
            });
            expect(outcome).toMatchObject({
              success: false,
              code: "CONFLICT",
              message: `File conflict: ${message}`,
              hint: `Git checks ${newPath} against the tree the rename starts from, where ${oldPath} still stands. Rename in two calls: first to an interim path outside ${outside}, then from there to ${newPath}.`,
            });
            if (surface === "rest") {
              expect(outcome).toMatchObject({ status: 409 });
            }
            expect(f.change).not.toHaveBeenCalled();
            expect(
              [...f.files].map(([path, entry]) => [path, entry.content]),
            ).toEqual(before);
          } finally {
            await f.close();
          }
        },
      );
      it("commits in two renames through an interim path", async () => {
        const f = await fixture(identity, files);
        try {
          const interim = `${outside}.tmp`;
          expect(await f.call(surface, oldPath, interim, extra)).toMatchObject({
            success: true,
          });
          expect(await f.call(surface, interim, newPath, extra)).toMatchObject({
            success: true,
          });
          expect(f.files.get(newPath)?.content).toBe(files[oldPath]);
          expect(f.files.has(oldPath)).toBe(false);
        } finally {
          await f.close();
        }
      });
    },
  );
  it("still moves a file into a new folder beside its own name", async () => {
    const f = await fixture(identity, { acc: "; acc\n" });
    try {
      expect(await f.call(surface, "acc", "acc.d/x.bean")).toMatchObject({
        success: true,
      });
      expect([...f.files.keys()]).toEqual(["acc.d/x.bean"]);
    } finally {
      await f.close();
    }
  });
  // A clone on macOS or Windows keeps one of two paths that differ only by
  // letter case, a folder's included (w23-routine/068).
  it.each([
    ["OCCUPIED.bean", "occupied.bean"],
    ["Txns/old.bean", "txns"],
  ])(
    "refuses target %s, a twin of %s on case-insensitive checkouts",
    async (target, twin) => {
      const f = await fixture(identity, {
        "old.bean": "; Café\n",
        "occupied.bean": "; existing\n",
        "txns/2026.bean": "; txns\n",
      });
      try {
        const outcome = await f.call(surface, "old.bean", target);
        expect(outcome.success).toBe(false);
        if (surface === "rest") {
          expect(outcome.result).toMatchObject({
            ok: false,
            error: {
              code: "CONFLICT",
              message: expect.stringContaining(`as ${twin}`),
            },
          });
        }
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each([
    ["old.bean", "Old.bean"],
    ["txns/only.bean", "Txns/only.bean"],
    ["qa/a.bean", "qa/A.bean"],
  ])(
    "renames %s to %s, which only the moved file shares a name with",
    async (oldPath, newPath) => {
      const f = await fixture(identity, {
        [oldPath]: "; Café\n",
        "occupied.bean": "; existing\n",
      });
      try {
        expect((await f.call(surface, oldPath, newPath)).success).toBe(true);
        expect([...f.files.keys()].sort()).toEqual(
          [newPath, "occupied.bean"].sort(),
        );
      } finally {
        await f.close();
      }
    },
  );
  it("defaults the commit message to Rename a → b", async () => {
    const f = await fixture();
    try {
      const result = await f.call(surface, "old.bean", "new.bean", {
        message: undefined,
      });
      expect(result).toEqual({
        success: true,
        result: withOutcome(
          {
            message: "Renamed old.bean → new.bean",
            oldPath: "old.bean",
            newPath: "new.bean",
            updatedIncludes: [],
            preview: [],
          },
          "Renamed old.bean → new.bean. No new bean-check errors.",
        ),
      });
      expect(f.change).toHaveBeenCalledWith(
        "alice",
        "main",
        expect.objectContaining({ message: "Rename old.bean → new.bean" }),
      );
    } finally {
      await f.close();
    }
  });

  // w1/212: a blank message wrote a blank commit; it is an omitted one.
  it.each(["", "   "])(
    "defaults a blank message %j to Rename a → b",
    async (blank) => {
      const f = await fixture();
      try {
        const result = await f.call(surface, "old.bean", "new.bean", {
          message: blank,
        });
        expect(result.success).toBe(true);
        expect(f.change).toHaveBeenCalledWith(
          "alice",
          "main",
          expect.objectContaining({ message: "Rename old.bean → new.bean" }),
        );
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/m3/t002: the MCP file tools spell the commit message `description`,
  // so rename accepts it too; two different texts refuse without renaming.
  it("accepts description as the commit message", async () => {
    const f = await fixture();
    try {
      const result = await f.call(
        surface,
        "old.bean",
        "new.bean",
        {},
        "description",
      );
      expect(result.success).toBe(true);
      expect(f.change).toHaveBeenCalledWith(
        "alice",
        "main",
        expect.objectContaining({ message: "Move café file" }),
      );
    } finally {
      await f.close();
    }
  });

  it("refuses conflicting description and message without renaming", async () => {
    const f = await fixture();
    try {
      const result = await f.call(surface, "old.bean", "new.bean", {
        description: "A different text",
      });
      expect(result.success).toBe(false);
      expect(f.change).not.toHaveBeenCalled();
      expect(f.files.has("new.bean")).toBe(false);
    } finally {
      await f.close();
    }
  });
  it("refuses a rename whose old path is still included", async () => {
    const f = await fixture(identity, {
      "main.bean": 'include "old.bean"\n',
      "old.bean": "; Café\n",
    });
    try {
      const result = await f.call(surface, "old.bean", "new.bean");
      expect(result.success).toBe(false);
      expect(f.change).not.toHaveBeenCalled();
      expect(f.files.has("old.bean")).toBe(true);
    } finally {
      await f.close();
    }
  });
  // w31-routine/093: rewriting an exact include line to a path containing `[` emits a
  // glob pattern that Beancount / rustledger cannot load literally.
  it.each([true, false])(
    "refuses renaming an included file to a bracketed newPath as BAD_USER_INPUT (dryRun=%s)",
    async (dryRun) => {
      const f = await fixture(identity, {
        "main.bean": 'include "qa-20261124-small.bean"\n',
        "qa-20261124-small.bean": "2026-01-01 open Assets:Cash USD\n",
      });
      try {
        const previewFlag = dryRun
          ? surface === "mcp"
            ? { dry_run: true }
            : { dryRun: true }
          : {};
        const refused = await f.call(
          surface,
          "qa-20261124-small.bean",
          "qa-20261124-[1].bean",
          { updateIncludes: true, ...previewFlag },
        );
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });
        expect(refused.message).toMatch(/newPath/);
        expect(refused.message).toMatch(/glob metacharacter/);
        if (surface === "rest") {
          expect(refused).toMatchObject({ status: 400 });
        }
        expect(f.change).not.toHaveBeenCalled();
        expect(f.files.has("qa-20261124-small.bean")).toBe(true);
        expect(f.files.has("qa-20261124-[1].bean")).toBe(false);

        // Non-bracket control succeeds.
        const control = await f.call(
          surface,
          "qa-20261124-small.bean",
          "qa-20261124-1.bean",
          { updateIncludes: true, ...previewFlag },
        );
        expect(control.success).toBe(true);
      } finally {
        await f.close();
      }
    },
  );
  it("still allows renaming a non-included attachment to a bracketed path", async () => {
    const f = await fixture(identity, {
      "main.bean": "2026-01-01 open Assets:Cash USD\n",
      "documents/receipt.pdf": "%PDF-1.4\n",
    });
    try {
      const outcome = await f.call(
        surface,
        "documents/receipt.pdf",
        "documents/receipt[1].pdf",
      );
      expect(outcome.success).toBe(true);
      expect(f.files.has("documents/receipt[1].pdf")).toBe(true);
      expect(f.files.has("documents/receipt.pdf")).toBe(false);
    } finally {
      await f.close();
    }
  });
  it("rewrites includes with updateIncludes in the same commit", async () => {
    const f = await fixture(identity, {
      "main.bean": 'include "old.bean"\n',
      "old.bean": "; Café\n",
    });
    try {
      const result = await f.call(surface, "old.bean", "new.bean", {
        updateIncludes: true,
      });
      expect(result).toEqual({
        success: true,
        result: withOutcome(
          {
            message: "Renamed old.bean → new.bean",
            oldPath: "old.bean",
            newPath: "new.bean",
            updatedIncludes: ["main.bean"],
            preview: [],
          },
          "Renamed old.bean → new.bean (updated includes: main.bean). No new bean-check errors.",
        ),
      });
      expect(f.files.get("new.bean")?.content).toBe("; Café\n");
      expect(f.files.get("main.bean")?.content).toBe('include "new.bean"\n');
      // An agent reading wrote learns main.bean changed too (w1/186).
      if (surface === "mcp") {
        expect((result.result as { wrote: unknown }).wrote).toEqual([
          { path: "new.bean" },
          { path: "old.bean" },
          { path: "main.bean" },
        ]);
      }
    } finally {
      await f.close();
    }
  });
  it("names the moved file once when it rewrites its own includes", async () => {
    const f = await fixture(identity, {
      "d/x.bean": "; x\n",
      "d/inc.bean": 'include "x.bean"\n',
    });
    try {
      const result = await f.call(surface, "d/inc.bean", "e/inc.bean", {
        updateIncludes: true,
      });
      expect(result.success).toBe(true);
      expect(f.files.get("e/inc.bean")?.content).toBe(
        'include "../d/x.bean"\n',
      );
      if (surface === "mcp") {
        expect((result.result as { wrote: unknown }).wrote).toEqual([
          { path: "e/inc.bean" },
          { path: "d/inc.bean" },
        ]);
      }
    } finally {
      await f.close();
    }
  });
  it("refuses a stale include in a file the entry point does not reach", async () => {
    const f = await fixture(identity, {
      "main.bean": "; no includes here\n",
      "orphan.bean": 'include "old.bean"\n',
      "old.bean": "; Café\n",
    });
    try {
      const result = await f.call(surface, "old.bean", "new.bean");
      expect(result.success).toBe(false);
      expect(f.change).not.toHaveBeenCalled();
      expect(f.files.has("old.bean")).toBe(true);
    } finally {
      await f.close();
    }
  });
  it("reports bean-check's verdict around the write", async () => {
    const f = await fixture(identity, undefined, [
      [],
      [
        {
          message: "Failed to read file folder/new.bean",
          source: { filename: "main.bean", lineno: 1 },
        },
      ],
    ]);
    try {
      const result = await f.call(surface, "old.bean", "folder/new.bean");
      if (surface === "mcp") {
        expect(result).toEqual({
          success: true,
          result: {
            summary:
              "Renamed old.bean → folder/new.bean. 1 new bean-check error: Failed to read file folder/new.bean (main.bean:1)",
            message: "Renamed old.bean → folder/new.bean",
            oldPath: "old.bean",
            newPath: "folder/new.bean",
            updatedIncludes: [],
            preview: [],
            dry_run: false,
            wrote: [{ path: "folder/new.bean" }, { path: "old.bean" }],
            entryHashes: [],
            validation: {
              errorsBefore: 0,
              errorsAfter: 1,
              newErrors: [
                {
                  message: "Failed to read file folder/new.bean",
                  source: "main.bean:1",
                },
              ],
              valid: false,
            },
          },
        });
      } else {
        // w23-routine/233: REST and GraphQL carry the same verdict, flat.
        expect(result).toMatchObject({
          success: true,
          result: {
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [
              {
                message: "Failed to read file folder/new.bean",
                source: "main.bean:1",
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
  it("refuses revoked write access before a repository mutation", async () => {
    const f = await fixture();
    f.state.writable = false;
    try {
      expect((await f.call(surface, "old.bean", "new.bean")).success).toBe(
        false,
      );
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  // w1/194: a write to a ledger the caller cannot see answered FORBIDDEN while
  // its reads answered NOT_FOUND, so a mistyped name read as missing authority.
  it.each(["exists", "visible"] as const)(
    "answers a rename as NOT_FOUND when the ledger fails %s",
    async (fact) => {
      const f = await fixture();
      f.state[fact] = false;
      try {
        const outcome = await f.call(surface, "old.bean", "new.bean");
        expect(outcome).toMatchObject({ success: false, code: "NOT_FOUND" });
        if (surface === "rest")
          expect(outcome.result).toMatchObject({
            error: { message: "Ledger not found" },
          });
        else expect(outcome.message).toBe("Ledger not found");
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("tells a read-only collaborator the rename needs write access", async () => {
    const f = await fixture();
    f.state.writable = false;
    try {
      const outcome = await f.call(surface, "old.bean", "new.bean");
      expect(outcome).toMatchObject({ success: false, code: "FORBIDDEN" });
      const message =
        surface === "rest"
          ? (outcome.result as { error: { message: string } }).error.message
          : outcome.message;
      expect(message).toBe(
        "Changing the files of alice/main requires write access to it",
      );
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("refuses read-only credentials before a repository mutation", async () => {
    const f = await fixture({ ...identity, scopes: new Set(["ledger.read"]) });
    try {
      expect((await f.call(surface, "old.bean", "new.bean")).success).toBe(
        false,
      );
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

// A preview (w23-routine/m7/t004) runs every check the commit runs, names the move
// plus the include rewrites, and commits nothing: no files changed, no
// commit recorded, nothing reported as written.
describe.each(["rest", "gql", "mcp"])("rename preview via %s", (surface) => {
  const previewFlag = surface === "mcp" ? { dry_run: true } : { dryRun: true };
  const withPreviewOutcome = (base: Record<string, unknown>, summary: string) =>
    withRenameOutcome(surface, base, summary, true);
  const contents = (f: { files: FixtureFiles }) =>
    [...f.files].map(([path, entry]) => [path, entry.content]);

  it("previews a move without committing it", async () => {
    const f = await fixture();
    const before = contents(f);
    try {
      expect(
        await f.call(surface, "old.bean", "folder/new.bean", previewFlag),
      ).toEqual({
        success: true,
        result: withPreviewOutcome(
          {
            message: "Would rename old.bean → folder/new.bean",
            oldPath: "old.bean",
            newPath: "folder/new.bean",
            updatedIncludes: [],
            preview: [],
          },
          "Would rename old.bean → folder/new.bean. No new bean-check errors.",
        ),
      });
      expect(contents(f)).toEqual(before);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("previews include rewrites without committing them", async () => {
    const f = await fixture(identity, {
      "main.bean": 'include "old.bean"\n',
      "old.bean": "; Café\n",
    });
    const before = contents(f);
    try {
      expect(
        await f.call(surface, "old.bean", "new.bean", {
          ...previewFlag,
          updateIncludes: true,
        }),
      ).toEqual({
        success: true,
        result: withPreviewOutcome(
          {
            message: "Would rename old.bean → new.bean",
            oldPath: "old.bean",
            newPath: "new.bean",
            updatedIncludes: ["main.bean"],
            preview: [{ path: "main.bean", text: 'include "new.bean"' }],
          },
          "Would rename old.bean → new.bean (would update includes: main.bean). No new bean-check errors.",
        ),
      });
      expect(contents(f)).toEqual(before);
      expect(f.files.get("main.bean")?.content).toBe('include "old.bean"\n');
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("previews the moved file's own rewritten includes", async () => {
    const f = await fixture(identity, {
      "d/x.bean": "; x\n",
      "d/inc.bean": '; mine\ninclude "x.bean" ; sibling\ninclude "/d/x.bean"\n',
    });
    const before = contents(f);
    try {
      expect(
        await f.call(surface, "d/inc.bean", "e/inc.bean", {
          ...previewFlag,
          updateIncludes: true,
        }),
      ).toEqual({
        success: true,
        result: withPreviewOutcome(
          {
            message: "Would rename d/inc.bean → e/inc.bean",
            oldPath: "d/inc.bean",
            newPath: "e/inc.bean",
            updatedIncludes: ["e/inc.bean"],
            preview: [
              {
                path: "e/inc.bean",
                text: 'include "../d/x.bean" ; sibling',
              },
            ],
          },
          "Would rename d/inc.bean → e/inc.bean (would update includes: e/inc.bean). No new bean-check errors.",
        ),
      });
      expect(contents(f)).toEqual(before);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("refuses a still-included rename on a preview", async () => {
    const f = await fixture(identity, {
      "main.bean": 'include "old.bean"\n',
      "old.bean": "; Café\n",
    });
    const before = contents(f);
    try {
      const result = await f.call(surface, "old.bean", "new.bean", previewFlag);
      expect(result.success).toBe(false);
      expect(contents(f)).toEqual(before);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("refuses a missing source on a preview", async () => {
    const f = await fixture();
    try {
      const result = await f.call(
        surface,
        "ghost.bean",
        "new.bean",
        previewFlag,
      );
      expect(result.success).toBe(false);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("refuses an occupied target on a preview", async () => {
    const f = await fixture();
    const before = contents(f);
    try {
      const result = await f.call(
        surface,
        "old.bean",
        "occupied.bean",
        previewFlag,
      );
      expect(result.success).toBe(false);
      expect(contents(f)).toEqual(before);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // The rewrite loop runs on a preview too (w23-routine/m7/t008): refusing to
  // re-encode a non-UTF-8 includer is a check, not a commit step (w23-routine/030).
  it("refuses to rewrite a non-UTF-8 includer on a preview", async () => {
    const f = await fixture(identity, { "b.bean": "; b\n" });
    const latin1 = Buffer.concat([
      Buffer.from("; Caf"),
      Buffer.from([0xe9]),
      Buffer.from('\ninclude "b.bean"\n'),
    ]).toString("base64");
    f.files.set("main.bean", {
      content: latin1,
      sha: "sha-l",
      encoding: "base64",
    });
    const before = contents(f);
    try {
      const result = await f.call(surface, "b.bean", "c.bean", {
        ...previewFlag,
        updateIncludes: true,
      });
      expect(result.success).toBe(false);
      if (surface === "rest")
        expect(result.result).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("main.bean is not valid UTF-8"),
          },
        });
      expect(contents(f)).toEqual(before);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w23-routine/m9/t002: the twin spelling previews exactly like the native one.
  it("accepts the other surface's preview spelling", async () => {
    const f = await fixture();
    const before = contents(f);
    try {
      const twinFlag = surface === "mcp" ? { dryRun: true } : { dry_run: true };
      expect(
        await f.call(surface, "old.bean", "folder/new.bean", twinFlag),
      ).toEqual({
        success: true,
        result: withPreviewOutcome(
          {
            message: "Would rename old.bean → folder/new.bean",
            oldPath: "old.bean",
            newPath: "folder/new.bean",
            updatedIncludes: [],
            preview: [],
          },
          "Would rename old.bean → folder/new.bean. No new bean-check errors.",
        ),
      });
      expect(contents(f)).toEqual(before);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("refuses one true and one false preview flag", async () => {
    const f = await fixture();
    const before = contents(f);
    try {
      const result = await f.call(surface, "old.bean", "folder/new.bean", {
        dry_run: true,
        dryRun: false,
      });
      expect(result.success).toBe(false);
      expect(contents(f)).toEqual(before);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/029. Includes resolve against the directory of the file that declares
 * them, but the rename matched their text against repo-root paths: it missed
 * `d/inc.bean`'s `include "x.bean"`, refused over `d/inc2.bean`'s unrelated
 * `include "b.bean"`, and with `updateIncludes` rewrote that one to a file
 * that does not exist while leaving `include "./b.bean"` dangling.
 */
describe.each(["rest", "gql", "mcp"])(
  "rename with relative includes via %s",
  (surface) => {
    const tree = {
      "d/x.bean": "; x\n",
      "d/inc.bean": 'include "x.bean"\n',
      "d/b.bean": "; d/b\n",
      "d/inc2.bean": 'include "b.bean"\n',
      "d/up.bean": 'include "../b.bean" ; parent\n',
      "b.bean": "; b\n",
      "inc3.bean": 'include "./b.bean"\n',
    };
    const message = (result: unknown) => JSON.stringify(result ?? "");
    const updated = (result: unknown) =>
      (result as { updatedIncludes?: string[] } | undefined)?.updatedIncludes;

    it("refuses a rename an include in a subdirectory still names", async () => {
      const f = await fixture(identity, tree);
      try {
        const outcome = await f.call(surface, "d/x.bean", "d/y.bean");
        expect(outcome.success).toBe(false);
        expect(f.change).not.toHaveBeenCalled();
        const done = await f.call(surface, "d/x.bean", "d/y.bean", {
          updateIncludes: true,
        });
        expect(updated(done.result)).toEqual(["d/inc.bean"]);
        expect(f.files.get("d/inc.bean")?.content).toBe('include "y.bean"\n');
      } finally {
        await f.close();
      }
    });

    it("names only the includes that resolve to the file", async () => {
      const f = await fixture(identity, tree);
      try {
        const outcome = await f.call(surface, "b.bean", "c.bean");
        expect(outcome.success).toBe(false);
        if (surface === "rest") {
          const text = message(outcome.result);
          expect(text).toContain("inc3.bean");
          expect(text).toContain("d/up.bean");
          expect(text).not.toContain("d/inc2.bean");
        }
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("rewrites each include relative to its own file and leaves others alone", async () => {
      const f = await fixture(identity, tree);
      try {
        const done = await f.call(surface, "b.bean", "e/c.bean", {
          updateIncludes: true,
        });
        expect(done.success).toBe(true);
        expect(updated(done.result)).toEqual(
          expect.arrayContaining(["inc3.bean", "d/up.bean"]),
        );
        expect(updated(done.result)).toHaveLength(2);
        expect(f.files.get("inc3.bean")?.content).toBe(
          'include "./e/c.bean"\n',
        );
        expect(f.files.get("d/up.bean")?.content).toBe(
          'include "../e/c.bean" ; parent\n',
        );
        expect(f.files.get("d/inc2.bean")?.content).toBe('include "b.bean"\n');
      } finally {
        await f.close();
      }
    });

    // w23-routine/533: the ledger loads the file, so a rename that left its
    // include as written took its entries out of the ledger.
    it("refuses a rename an include with Windows separators names, then rewrites it", async () => {
      const f = await fixture(identity, {
        "main.bean": 'include "d\\\\x.bean" ; year\n',
        "d/x.bean": "; x\n",
        "d/inc.bean": 'include ".\\\\x.bean"\n',
        "d/all.bean": 'include "..\\\\d\\\\*.bean"\n',
      });
      try {
        const refused = await f.call(surface, "d/x.bean", "d/y.bean");
        expect(refused.success).toBe(false);
        expect(f.change).not.toHaveBeenCalled();
        const done = await f.call(surface, "d/x.bean", "d/y.bean", {
          updateIncludes: true,
        });
        expect(done.success).toBe(true);
        expect([...(updated(done.result) ?? [])].sort()).toEqual([
          "d/inc.bean",
          "main.bean",
        ]);
        expect(f.files.get("main.bean")?.content).toBe(
          'include "d/y.bean" ; year\n',
        );
        expect(f.files.get("d/inc.bean")?.content).toBe('include "./y.bean"\n');
        // The pattern would lose the file in another folder.
        const lost = await f.call(surface, "d/y.bean", "e/y.bean", {
          updateIncludes: true,
        });
        expect(lost.success).toBe(false);
      } finally {
        await f.close();
      }
    });

    // A quote is no longer a name a new file can take (w23-routine/054); a space is.
    it.each(["my file.bean"])(
      "writes a new name %p that reads back as the same path",
      async (newPath) => {
        const f = await fixture(identity, {
          "main.bean": 'include "b.bean"\n',
          "b.bean": "; b\n",
        });
        try {
          const done = await f.call(surface, "b.bean", newPath, {
            updateIncludes: true,
          });
          expect(done.success).toBe(true);
          // Renaming it back finds the include it wrote, so that include names it.
          const back = await f.call(surface, newPath, "b.bean", {
            updateIncludes: true,
          });
          expect(updated(back.result)).toEqual(["main.bean"]);
          expect(f.files.get("main.bean")?.content).toBe('include "b.bean"\n');
        } finally {
          await f.close();
        }
      },
    );

    it("refuses a new name a Windows checkout or an include cannot hold", async () => {
      const f = await fixture(identity, {
        "main.bean": 'include "b.bean"\n',
        "b.bean": "; b\n",
      });
      try {
        for (const newPath of [
          'c"x.bean',
          "aux.bean",
          "qa\nx.bean",
          "notes.\u202ebean",
        ]) {
          const outcome = await f.call(surface, "b.bean", newPath, {
            updateIncludes: true,
          });
          expect(outcome.success).toBe(false);
        }
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("keeps a glob that still matches and refuses one the file would leave", async () => {
      const f = await fixture(identity, {
        "main.bean": 'include "d/*.bean"\n',
        "d/x.bean": "; x\n",
      });
      try {
        const kept = await f.call(surface, "d/x.bean", "d/y.bean");
        expect(kept.success).toBe(true);
        expect(updated(kept.result)).toEqual([]);
        const left = await f.call(surface, "d/y.bean", "e/y.bean", {
          updateIncludes: true,
        });
        expect(left.success).toBe(false);
        if (surface === "rest")
          expect(message(left.result)).toContain('include \\"d/*.bean\\"');
        expect(f.files.has("d/y.bean")).toBe(true);
        expect(f.files.get("main.bean")?.content).toBe('include "d/*.bean"\n');
      } finally {
        await f.close();
      }
    });
  },
);

/**
 * w23-routine/030. Rewriting an include re-encoded the whole including file from its
 * lenient decode, so a Latin-1 includer lost every non-ASCII byte. Moving a
 * Latin-1 file itself never decodes it and must keep its bytes.
 */
describe.each(["rest", "gql", "mcp"])(
  "rename around a non-UTF-8 file via %s",
  (surface) => {
    const latin1 = Buffer.concat([
      Buffer.from("; Caf"),
      Buffer.from([0xe9]),
      Buffer.from('\ninclude "b.bean"\n'),
    ]).toString("base64");

    it("refuses to rewrite an include in a file that is not valid UTF-8", async () => {
      const f = await fixture(identity, { "b.bean": "; b\n" });
      f.files.set("main.bean", {
        content: latin1,
        sha: "sha-l",
        encoding: "base64",
      });
      try {
        const outcome = await f.call(surface, "b.bean", "c.bean", {
          updateIncludes: true,
        });
        expect(outcome.success).toBe(false);
        if (surface === "rest")
          expect(outcome.result).toMatchObject({
            error: {
              code: "BAD_USER_INPUT",
              message: expect.stringContaining("main.bean is not valid UTF-8"),
            },
          });
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("moves a file that is not valid UTF-8 byte for byte", async () => {
      const f = await fixture(identity, {});
      f.files.set("old.bean", {
        content: latin1,
        sha: "sha-l",
        encoding: "base64",
      });
      try {
        expect((await f.call(surface, "old.bean", "new.bean")).success).toBe(
          true,
        );
        const created = f.change.mock.calls[0][2].files.find(
          (op: { operation: string }) => op.operation === "create",
        );
        expect(created.content).toBe(latin1);
      } finally {
        await f.close();
      }
    });
  },
);

/** w23-routine/031: renaming or deleting the entry point leaves a ledger that cannot load. */
describe.each(["rest", "gql", "mcp"])("the entry point via %s", (surface) => {
  it("cannot be renamed", async () => {
    const f = await fixture(identity, { "main.bean": "; main\n" });
    try {
      const outcome = await f.call(surface, "main.bean", "ledger.bean", {
        updateIncludes: true,
      });
      expect(outcome).toMatchObject({
        success: false,
        code: "BAD_USER_INPUT",
        message: expect.stringContaining(
          "main.bean is the ledger's entry point and can't be renamed",
        ),
        hint: ENTRY_POINT_HINT,
      });
      // w31-routine/410: the file update it points to is this surface's own. It named
      // MCP's and REST's only.
      expect(outcome.hint).toContain(FILE_UPDATE[surface]);
      if (surface === "rest")
        expect(outcome.result).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message:
              "main.bean is the ledger's entry point and can't be renamed",
          },
        });
      expect(f.change).not.toHaveBeenCalled();
      expect(f.files.has("main.bean")).toBe(true);
    } finally {
      await f.close();
    }
  });

  if (surface === "gql")
    it("cannot be deleted through deleteLedgerFile", async () => {
      const f = await fixture(identity, { "main.bean": "; main\n" });
      try {
        const result = await graphql({
          schema,
          source:
            'mutation { deleteLedgerFile(ledgerId: "alice/main", path: "main.bean", sha: "sha-0-main.bean") { path } }',
          contextValue: { identity, getCurrentIdentity: () => identity },
        });
        expect(result.errors?.[0]?.originalError).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { hint: ENTRY_POINT_HINT },
        });
        expect(ENTRY_POINT_HINT).toContain(FILE_UPDATE.gql);
        expect(result.errors?.[0]?.message).toBe(
          "main.bean is the ledger's entry point and can't be deleted",
        );
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
});

/**
 * w23-routine/056. A moved file's bytes moved as they were, so its own relative
 * includes resolved from the new folder: `include "x.bean"` in `d/inc.bean`
 * pointed at `e/x.bean` after a move to `e/`.
 */
describe.each(["rest", "gql", "mcp"])(
  "moving a file that includes others via %s",
  (surface) => {
    const tree = {
      "d/x.bean": "; x\n",
      "d/inc.bean": '; mine\ninclude "x.bean" ; sibling\ninclude "/d/x.bean"\n',
    };
    const updated = (result: unknown) =>
      (result as { updatedIncludes?: string[] } | undefined)?.updatedIncludes;

    it("moves the bytes unchanged within its folder", async () => {
      const f = await fixture(identity, tree);
      try {
        expect(
          (await f.call(surface, "d/inc.bean", "d/inc2.bean")).success,
        ).toBe(true);
        expect(f.files.get("d/inc2.bean")?.content).toBe(tree["d/inc.bean"]);
      } finally {
        await f.close();
      }
    });

    it("refuses a move to another folder that would break its include, then rewrites it", async () => {
      const f = await fixture(identity, tree);
      try {
        const refused = await f.call(surface, "d/inc.bean", "e/inc.bean");
        expect(refused.success).toBe(false);
        if (surface === "rest")
          expect(JSON.stringify(refused.result)).toContain(
            'd/inc.bean includes \\"x.bean\\"',
          );
        expect(f.change).not.toHaveBeenCalled();

        const moved = await f.call(surface, "d/inc.bean", "e/inc.bean", {
          updateIncludes: true,
        });
        expect(moved.success).toBe(true);
        expect(updated(moved.result)).toEqual(["e/inc.bean"]);
        // Relative to its new folder; the root-anchored include needs nothing.
        expect(f.files.get("e/inc.bean")?.content).toBe(
          '; mine\ninclude "../d/x.bean" ; sibling\ninclude "/d/x.bean"\n',
        );
      } finally {
        await f.close();
      }
    });

    it("rewrites its includes with Windows separators for the new folder", async () => {
      const f = await fixture(identity, {
        "d/x.bean": "; x\n",
        "b.bean": "; b\n",
        "d/inc.bean": 'include ".\\\\x.bean"\ninclude "..\\\\b.bean"\n',
      });
      try {
        const moved = await f.call(surface, "d/inc.bean", "e/f/inc.bean", {
          updateIncludes: true,
        });
        expect(moved.success).toBe(true);
        expect(f.files.get("e/f/inc.bean")?.content).toBe(
          'include "../../d/x.bean"\ninclude "../../b.bean"\n',
        );
      } finally {
        await f.close();
      }
    });

    it("refuses to move a glob include to another folder", async () => {
      const f = await fixture(identity, {
        "d/x.bean": "; x\n",
        "d/all.bean": 'include "*.bean"\n',
      });
      try {
        const outcome = await f.call(surface, "d/all.bean", "e/all.bean", {
          updateIncludes: true,
        });
        expect(outcome.success).toBe(false);
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

/**
 * w31-routine/133. Beancount resolves a relative `document` filename against the
 * directory of the file that declares it, as it does an include, so moving
 * `qa-books/docs.bean` to the root left `document … "receipt.txt"` naming a
 * root `receipt.txt` that is not there, and the commit was red.
 */
describe.each(["rest", "gql", "mcp"])(
  "moving a file whose documents name files beside it via %s",
  (surface) => {
    const previewFlag =
      surface === "mcp" ? { dry_run: true } : { dryRun: true };
    const DOC = '2026-08-30 document Assets:Cash "receipt.txt"';
    const tree = {
      "main.bean": 'include "qa-books/docs.bean"\n',
      "qa-books/docs.bean": `${DOC}\n`,
      "qa-books/receipt.txt": "receipt\n",
    };

    it("refuses the move without updateIncludes, naming the document", async () => {
      // Nothing includes the file, so the document is all the refusal names.
      const f = await fixture(identity, {
        "qa-books/docs.bean": `${DOC}\n`,
        "qa-books/receipt.txt": "receipt\n",
      });
      try {
        for (const extra of [{}, previewFlag]) {
          const refused = await f.call(
            surface,
            "qa-books/docs.bean",
            "docs.bean",
            extra,
          );
          expect(refused).toMatchObject({
            success: false,
            code: "BAD_USER_INPUT",
          });
          expect(refused.message).toContain(
            'qa-books/docs.bean names the document "receipt.txt" relative to its folder; pass updateIncludes: true to rewrite it for docs.bean',
          );
        }
        expect(f.change).not.toHaveBeenCalled();
        expect(f.files.get("qa-books/docs.bean")?.content).toBe(`${DOC}\n`);
      } finally {
        await f.close();
      }
    });

    it("previews the document line rewritten to name the same file", async () => {
      const f = await fixture(identity, tree);
      try {
        const preview = await f.call(
          surface,
          "qa-books/docs.bean",
          "docs.bean",
          {
            ...previewFlag,
            updateIncludes: true,
          },
        );
        expect(preview.success).toBe(true);
        expect(preview.result).toMatchObject({
          updatedIncludes: ["docs.bean", "main.bean"],
          preview: [
            {
              path: "docs.bean",
              text: '2026-08-30 document Assets:Cash "qa-books/receipt.txt"',
            },
            { path: "main.bean", text: 'include "docs.bean"' },
          ],
        });
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it.each([
      ["docs.bean", '"qa-books/receipt.txt"'],
      ["qa-books/sub/docs.bean", '"../receipt.txt"'],
      ["other/docs.bean", '"../qa-books/receipt.txt"'],
    ])(
      "commits a move to %s with the filename %s",
      async (newPath, written) => {
        const f = await fixture(identity, tree);
        try {
          const moved = await f.call(surface, "qa-books/docs.bean", newPath, {
            updateIncludes: true,
          });
          expect(moved.success).toBe(true);
          expect(f.files.get(newPath)?.content).toBe(
            `2026-08-30 document Assets:Cash ${written}\n`,
          );
          expect(f.files.has("qa-books/docs.bean")).toBe(false);
        } finally {
          await f.close();
        }
      },
    );

    it("moves the bytes unchanged within the folder", async () => {
      const f = await fixture(identity, tree);
      try {
        const moved = await f.call(
          surface,
          "qa-books/docs.bean",
          "qa-books/docs2.bean",
          { updateIncludes: true },
        );
        expect(moved.success).toBe(true);
        expect(f.files.get("qa-books/docs2.bean")?.content).toBe(`${DOC}\n`);
      } finally {
        await f.close();
      }
    });

    it("rewrites only the relative filenames that name a file, keeping each line's other bytes", async () => {
      const content = [
        '\uFEFF2026-08-30 document Assets:Cash "receipt.txt" #trip ^r1 ; kept',
        '2026/8/31\tdocument  Assets:Cash   "./receipt.txt"\r',
        '2026-09-01 document Assets:Cash "/qa-books/receipt.txt"',
        '2026-09-02 document Assets:Cash "https://example.com/r.txt"',
        '2026-09-03 document Assets:Cash "missing.txt"',
        '2026-09-04 note Assets:Cash "document Assets:Cash \\"receipt.txt\\""',
        '2026-09-05 * "multi',
        '2026-09-05 document Assets:Cash "receipt.txt"',
        'line"',
        "  Assets:Cash  0 USD",
        '; 2026-09-06 document Assets:Cash "receipt.txt"',
        '2026-09-07 document Assets:Cash "we\\"ird.txt"',
        "",
      ].join("\n");
      const f = await fixture(identity, {
        "qa-books/docs.bean": content,
        "qa-books/receipt.txt": "receipt\n",
        'qa-books/we"ird.txt': "odd\n",
      });
      try {
        const moved = await f.call(surface, "qa-books/docs.bean", "docs.bean", {
          updateIncludes: true,
        });
        expect(moved.success).toBe(true);
        expect(f.files.get("docs.bean")?.content).toBe(
          content
            .replace('"receipt.txt" #trip', '"qa-books/receipt.txt" #trip')
            .replace('"./receipt.txt"\r', '"./qa-books/receipt.txt"\r')
            .replace('"we\\"ird.txt"', '"qa-books/we\\"ird.txt"'),
        );
      } finally {
        await f.close();
      }
    });

    // w31-routine/571: date-glued, indented, BOM-prefixed, and escape-bearing
    // `document` lines are guarded without updateIncludes and rewritten with it.
    it("guards and rewrites date-glued, indented, BOM-prefixed, and escape-bearing document lines (w31-routine/571)", async () => {
      const content = [
        '\uFEFF2026-01-15document Assets:Cash "receipt.txt" #trip',
        '  2026-01-16 document Assets:Cash "a\\tb.txt"',
        '\t2026-01-17document Assets:Cash"./receipt.txt"\r',
        "",
      ].join("\n");
      const f = await fixture(identity, {
        "main.bean": 'include "qa-books/docs.bean"\n',
        "qa-books/docs.bean": content,
        "qa-books/receipt.txt": "receipt\n",
        "qa-books/a\tb.txt": "tabbed\n",
      });
      try {
        const refused = await f.call(
          surface,
          "qa-books/docs.bean",
          "docs.bean",
          previewFlag,
        );
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });

        const preview = await f.call(
          surface,
          "qa-books/docs.bean",
          "docs.bean",
          { ...previewFlag, updateIncludes: true },
        );
        expect(preview.success).toBe(true);
        expect(preview.result).toMatchObject({
          updatedIncludes: ["docs.bean", "main.bean"],
          preview: [
            {
              path: "docs.bean",
              text: [
                '\uFEFF2026-01-15document Assets:Cash "qa-books/receipt.txt" #trip',
                '  2026-01-16 document Assets:Cash "qa-books/a\\tb.txt"',
                '\t2026-01-17document Assets:Cash"./qa-books/receipt.txt"\r',
              ].join("\n"),
            },
            { path: "main.bean", text: 'include "docs.bean"' },
          ],
        });

        const moved = await f.call(surface, "qa-books/docs.bean", "docs.bean", {
          updateIncludes: true,
        });
        expect(moved.success).toBe(true);
        expect(f.files.get("docs.bean")?.content).toBe(
          [
            '\uFEFF2026-01-15document Assets:Cash "qa-books/receipt.txt" #trip',
            '  2026-01-16 document Assets:Cash "qa-books/a\\tb.txt"',
            '\t2026-01-17document Assets:Cash"./qa-books/receipt.txt"\r',
            "",
          ].join("\n"),
        );
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/023: a non-`.bean` file the ledger loads (`include "qa/list.txt"`) is
// an includer like any `.bean` file, for rename, its own moved includes and
// delete, on every surface. A text file the ledger never loads is not, even
// when it quotes an include line.
describe.each(["rest", "gql", "mcp"])(
  "includes in a loaded non-.bean file via %s",
  (surface) => {
    const tree = {
      "main.bean": '; main\ninclude "qa/list.txt"\n',
      "qa/list.txt": 'include "y.bean"\n',
      "qa/y.bean": "; y\n",
      "notes/README.txt": 'include "y.bean"\n',
      "notes/y.bean": "; quoted by a file the ledger never loads\n",
    };
    const updated = (result: unknown) =>
      (result as { updatedIncludes?: string[] } | undefined)?.updatedIncludes;

    it("refuses renaming a file a loaded .txt includes, then rewrites the .txt", async () => {
      const f = await fixture(identity, tree);
      try {
        const refused = await f.call(surface, "qa/y.bean", "qa/z.bean");
        expect(refused.success).toBe(false);
        expect(JSON.stringify(refused)).toContain(
          "qa/y.bean is still included by qa/list.txt",
        );
        expect(f.change).not.toHaveBeenCalled();

        const done = await f.call(surface, "qa/y.bean", "qa/z.bean", {
          updateIncludes: true,
        });
        expect(done.success).toBe(true);
        expect(updated(done.result)).toEqual(["qa/list.txt"]);
        expect(f.files.get("qa/list.txt")?.content).toBe('include "z.bean"\n');
        expect(f.files.get("notes/README.txt")?.content).toBe(
          tree["notes/README.txt"],
        );
      } finally {
        await f.close();
      }
    });

    it("rewrites a moved .txt's own includes for its new folder", async () => {
      const f = await fixture(identity, tree);
      try {
        const done = await f.call(surface, "qa/list.txt", "qa/sub/list.txt", {
          updateIncludes: true,
        });
        expect(done.success).toBe(true);
        expect(updated(done.result)).toEqual(["qa/sub/list.txt", "main.bean"]);
        expect(f.files.get("qa/sub/list.txt")?.content).toBe(
          'include "../y.bean"\n',
        );
        expect(f.files.get("main.bean")?.content).toBe(
          '; main\ninclude "qa/sub/list.txt"\n',
        );
      } finally {
        await f.close();
      }
    });

    it("leaves the include lines of a file the ledger never loads alone", async () => {
      const f = await fixture(identity, tree);
      try {
        const renamed = await f.call(surface, "notes/y.bean", "notes/w.bean");
        expect(renamed.success).toBe(true);
        expect(updated(renamed.result)).toEqual([]);
        const moved = await f.call(
          surface,
          "notes/README.txt",
          "docs/README.txt",
        );
        expect(moved.success).toBe(true);
        expect(updated(moved.result)).toEqual([]);
        expect(f.files.get("docs/README.txt")?.content).toBe(
          tree["notes/README.txt"],
        );
      } finally {
        await f.close();
      }
    });

    it("refuses deleting a file a loaded .txt includes, then drops the line", async () => {
      const f = await fixture(identity, tree);
      try {
        const refused = await f.deleteFile(surface, "qa/y.bean");
        expect(refused.success).toBe(false);
        expect(JSON.stringify(refused.result)).toContain(
          "qa/y.bean is still included by qa/list.txt",
        );
        expect(f.files.has("qa/y.bean")).toBe(true);
        expect(f.change).not.toHaveBeenCalled();

        const done = await f.deleteFile(surface, "qa/y.bean", true);
        expect(done.success).toBe(true);
        expect(f.files.has("qa/y.bean")).toBe(false);
        expect(f.files.get("qa/list.txt")?.content).toBe("");
        expect(f.change).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });
  },
);

// w23-routine/084: models spell shell-style `./old.bean`; every file tool except
// rename already normalizes that at the MCP layer. REST and GraphQL stay
// strict behind the shared validator — pinned here, not an oversight.
describe("dot-prefix normalization", () => {
  const tree = { "main.bean": "; root\n", "old.bean": "; old\n" };

  it("renames ./old to new on MCP and reports canonical paths", async () => {
    const f = await fixture(identity, tree);
    try {
      const outcome = await f.call("mcp", "./old.bean", "./new.bean");
      expect(outcome.success).toBe(true);
      expect(outcome.result).toEqual(
        expect.objectContaining({
          oldPath: "old.bean",
          newPath: "new.bean",
          wrote: [{ path: "new.bean" }, { path: "old.bean" }],
        }),
      );
      expect(f.files.get("new.bean")?.content).toBe("; old\n");
    } finally {
      await f.close();
    }
  });

  it.each(["rest", "gql"])("still refuses ./old on %s", async (surface) => {
    const f = await fixture(identity, tree);
    try {
      const outcome = await f.call(surface, "./old.bean", "new.bean");
      expect(outcome.success).toBe(false);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("still refuses ../x on MCP", async () => {
    const f = await fixture(identity, tree);
    try {
      const outcome = await f.call("mcp", "../old.bean", "new.bean");
      expect(outcome.success).toBe(false);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/137. Both paths were refused with the bare "Invalid file path", and MCP
 * drops the `field` REST and GraphQL carry, so an agent could not tell whether
 * `oldPath` or `newPath` was wrong. The message now quotes the wrong one and
 * names the rule, on every surface, and REST and GraphQL keep the field.
 */
describe.each(["rest", "gql", "mcp"])("a malformed path via %s", (surface) => {
  const previewFlag = surface === "mcp" ? { dry_run: true } : { dryRun: true };

  it.each([
    [
      "old.bean",
      "x//y.bean",
      "newPath",
      'File path "x//y.bean" has an empty part: remove the doubled "/"',
    ],
    [
      "old.bean/",
      "y.bean",
      "oldPath",
      'File path "old.bean/" ends with "/": remove the trailing "/"',
    ],
    [
      "old.bean",
      "qa/../y.bean",
      "newPath",
      'File path "qa/../y.bean" has a "." or ".." part: write it relative to the ledger root',
    ],
  ])("refuses %j → %j naming %s", async (oldPath, newPath, field, message) => {
    const f = await fixture();
    try {
      const outcome = await f.call(surface, oldPath, newPath, previewFlag);
      expect(outcome).toMatchObject({
        success: false,
        code: "BAD_USER_INPUT",
        message,
      });
      if (surface === "rest")
        expect(outcome.result).toMatchObject({
          error: { metadata: { field } },
        });
      if (surface === "gql") expect(outcome).toMatchObject({ field });
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

// w23-routine/m4/t001–t002: deleting a still-included file refuses naming the
// includers, like rename — on every surface.
describe.each(["rest", "mcp", "gql"])("delete guard via %s", (surface) => {
  const included = {
    "main.bean": '; main\ninclude "second.bean"\n',
    "second.bean": "; doomed\n",
  };
  it("refuses deleting a still-included file naming the includers", async () => {
    const f = await fixture(identity, included);
    try {
      const outcome = await f.deleteFile(surface, "second.bean");
      expect(outcome.success).toBe(false);
      expect(JSON.stringify(outcome.result)).toContain(
        "second.bean is still included by main.bean",
      );
      expect(f.files.has("second.bean")).toBe(true);
      expect(f.change).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w31-routine/398: the refusal names the one-call fix in the surface's own
  // spelling, as the rename refusal names `updateIncludes`.
  it("names this surface's removeIncludes flag as the fix", async () => {
    const flag = surface === "mcp" ? "remove_includes" : "removeIncludes";
    const f = await fixture(identity, included);
    try {
      const outcome = await f.deleteFile(surface, "second.bean");
      expect(outcome.success).toBe(false);
      const text = JSON.stringify(outcome.result);
      expect(text).toContain(
        `second.bean is still included by main.bean; pass ${flag}: true`,
      );
      // The hint names it too (backticked; the message is not). Raw
      // `graphql()` skips format-error, which merges it into extensions.
      if (surface !== "gql") expect(text).toContain(`\`${flag}: true\``);
      expect(text).not.toContain("then resend the delete");
      expect(f.files.has("second.bean")).toBe(true);
    } finally {
      await f.close();
    }
  });

  it("removeIncludes drops the exact include line in the same commit", async () => {
    const f = await fixture(identity, {
      "main.bean":
        '; main\ninclude "second.bean"\ninclude "books/*.bean"\ninclude "keep.bean"\n',
      "second.bean": "; doomed\n",
      "keep.bean": "; keep\n",
    });
    const commitSha = "deadbeef".repeat(5);
    f.state.commit = commitSha;
    try {
      const outcome = await f.deleteFile(surface, "second.bean", true);
      expect(outcome.success).toBe(true);
      expect(outcome.commit).toBe(commitSha);
      expect(f.files.has("second.bean")).toBe(false);
      // The glob and the other exact include stay; only the deleted file's goes.
      expect(f.files.get("main.bean")?.content).toBe(
        '; main\ninclude "books/*.bean"\ninclude "keep.bean"\n',
      );
      expect(f.change).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });

  it("removeIncludes still deletes a file nothing includes", async () => {
    const f = await fixture(identity, {
      "main.bean": "; main\n",
      "lone.bean": "; lone\n",
    });
    const commitSha = "cafebabe".repeat(5);
    f.state.commit = commitSha;
    try {
      const outcome = await f.deleteFile(surface, "lone.bean", true);
      expect(outcome.success).toBe(true);
      expect(outcome.commit).toBe(commitSha);
      expect(f.files.has("lone.bean")).toBe(false);
      expect(f.files.get("main.bean")?.content).toBe("; main\n");
    } finally {
      await f.close();
    }
  });

  it("deletes a file nothing includes", async () => {
    const f = await fixture(identity, {
      "main.bean": "; main\n",
      "lone.bean": "; lone\n",
    });
    const commitSha = "feedface".repeat(5);
    f.state.commit = commitSha;
    try {
      const outcome = await f.deleteFile(surface, "lone.bean");
      expect(outcome.success).toBe(true);
      expect(outcome.commit).toBe(commitSha);
      expect(f.files.has("lone.bean")).toBe(false);
    } finally {
      await f.close();
    }
  });

  // w31-routine/505: DELETE_INCLUDE_GUARD_DESCRIPTION advertises both
  // `removeIncludes` and `remove_includes`; GraphQL omitted the alias arg.
  it("accepts the other surface's removeIncludes spelling", async () => {
    const f = await fixture(identity, {
      "main.bean":
        '; main\ninclude "second.bean"\ninclude "books/*.bean"\ninclude "keep.bean"\n',
      "second.bean": "; doomed\n",
      "keep.bean": "; keep\n",
    });
    const commitSha = "deadbeef".repeat(5);
    f.state.commit = commitSha;
    try {
      const twinFlag =
        surface === "mcp"
          ? { removeIncludes: true }
          : { remove_includes: true };
      const outcome = await f.deleteFile(surface, "second.bean", twinFlag);
      expect(outcome.success).toBe(true);
      expect(outcome.commit).toBe(commitSha);
      expect(f.files.has("second.bean")).toBe(false);
      expect(f.files.get("main.bean")?.content).toBe(
        '; main\ninclude "books/*.bean"\ninclude "keep.bean"\n',
      );
      expect(f.change).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });

  it.each([
    { removeIncludes: true, remove_includes: false },
    { removeIncludes: false, remove_includes: true },
  ])(
    "refuses conflicting removeIncludes and remove_includes flags (%j)",
    async (flags) => {
      const f = await fixture(identity, included);
      try {
        const outcome = await f.deleteFile(surface, "second.bean", flags);
        expect(outcome).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: expect.stringMatching(/remove_includes.*removeIncludes/),
        });
        expect(f.files.has("second.bean")).toBe(true);
        expect(f.files.get("main.bean")?.content).toBe(included["main.bean"]);
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

// w31-routine/505: REST and GraphQL expose both removeIncludes twins as
// nullable booleans, so explicit null on either twin must act as absent.
describe.each(["rest", "gql"])(
  "delete guard nullable removeIncludes twins via %s (w31-routine/505)",
  (surface) => {
    const included = {
      "main.bean": '; main\ninclude "second.bean"\ninclude "keep.bean"\n',
      "second.bean": "; doomed\n",
      "keep.bean": "; keep\n",
    };

    it.each([
      { removeIncludes: true, remove_includes: null },
      { removeIncludes: null, remove_includes: true },
    ])(
      "treats explicit null on the unused twin as absent (%j)",
      async (flags) => {
        const f = await fixture(identity, included);
        const commitSha = "abcd1234".repeat(5);
        f.state.commit = commitSha;
        try {
          const outcome = await f.deleteFile(surface, "second.bean", flags);
          expect(outcome.success).toBe(true);
          expect(outcome.commit).toBe(commitSha);
          expect(f.files.has("second.bean")).toBe(false);
          expect(f.files.get("main.bean")?.content).toBe(
            '; main\ninclude "keep.bean"\n',
          );
          expect(f.change).toHaveBeenCalledTimes(1);
        } finally {
          await f.close();
        }
      },
    );

    it("treats both twins explicitly null as absent", async () => {
      const f = await fixture(identity, included);
      try {
        const outcome = await f.deleteFile(surface, "second.bean", {
          removeIncludes: null,
          remove_includes: null,
        });
        expect(outcome.success).toBe(false);
        expect(outcome.code).toBe("BAD_USER_INPUT");
        expect(JSON.stringify(outcome.result)).toContain(
          "second.bean is still included by main.bean",
        );
        expect(f.files.has("second.bean")).toBe(true);
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/097: lines inside multiline Beancount strings must never be treated as
// `include` directives by delete, rename, or cross-folder file moves.
describe.each(["rest", "gql", "mcp"])(
  "multiline strings containing include lines via %s (w31-routine/097)",
  (surface) => {
    const MAIN_WITH_MULTILINE = [
      '2026-08-30 * "Landlord" "Monthly rent',
      "include qa-sub.bean",
      "include 'qa-sub.bean'",
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    const updated = (result: unknown) =>
      (result as { updatedIncludes?: string[] } | undefined)?.updatedIncludes;

    it.each([false, true])(
      "deletes an unincluded file without touching a multiline string (removeIncludes=%s)",
      async (removeIncludes) => {
        const f = await fixture(identity, {
          "main.bean": MAIN_WITH_MULTILINE,
          "qa-sub.bean": "; disposable\n",
        });
        try {
          const outcome = await f.deleteFile(
            surface,
            "qa-sub.bean",
            removeIncludes,
          );
          expect(outcome.success).toBe(true);
          expect(f.files.has("qa-sub.bean")).toBe(false);
          expect(f.files.get("main.bean")?.content).toBe(MAIN_WITH_MULTILINE);
        } finally {
          await f.close();
        }
      },
    );

    it("removeIncludes strips only a real include and leaves a matching line inside a multiline string intact", async () => {
      const mainWithBoth = `${MAIN_WITH_MULTILINE}include "qa-sub.bean"\n`;
      const f = await fixture(identity, {
        "main.bean": mainWithBoth,
        "qa-sub.bean": "; disposable\n",
      });
      try {
        const outcome = await f.deleteFile(surface, "qa-sub.bean", true);
        expect(outcome.success).toBe(true);
        expect(f.files.has("qa-sub.bean")).toBe(false);
        expect(f.files.get("main.bean")?.content).toBe(MAIN_WITH_MULTILINE);
      } finally {
        await f.close();
      }
    });

    it.each([false, true])(
      "renames an unincluded file without refusing or rewriting a multiline string (updateIncludes=%s)",
      async (updateIncludes) => {
        const f = await fixture(identity, {
          "main.bean": MAIN_WITH_MULTILINE,
          "qa-sub.bean": "; disposable\n",
        });
        try {
          const outcome = await f.call(
            surface,
            "qa-sub.bean",
            "qa-moved.bean",
            updateIncludes ? { updateIncludes: true } : {},
          );
          expect(outcome.success).toBe(true);
          expect(updated(outcome.result)).toEqual([]);
          expect(f.files.has("qa-moved.bean")).toBe(true);
          expect(f.files.get("main.bean")?.content).toBe(MAIN_WITH_MULTILINE);
        } finally {
          await f.close();
        }
      },
    );

    it("moves a file across folders without rewriting include-like lines inside its multiline strings", async () => {
      const movedText = [
        '2026-08-30 * "Landlord" "Monthly rent',
        "include x.bean",
        "include *.bean",
        'end of memo"',
        "  Expenses:Food:Groceries  1.00 USD",
        "  Assets:Bank:Checking",
        "",
      ].join("\n");
      const f = await fixture(identity, {
        "main.bean": "; main\n",
        "d/doc.bean": movedText,
      });
      try {
        const outcome = await f.call(surface, "d/doc.bean", "e/doc.bean");
        expect(outcome.success).toBe(true);
        expect(updated(outcome.result)).toEqual([]);
        expect(f.files.get("e/doc.bean")?.content).toBe(movedText);
      } finally {
        await f.close();
      }
    });
  },
);

// w6/m11/t008: the advertised hint must cover the committed branch even
// though the same tool also accepts a non-mutating dry_run.
describe("rename annotation follows its real effects", () => {
  it("declares the source deletion and include overwrite as destructive", async () => {
    const f = await fixture(identity, {
      "main.bean": 'include "old.bean"\n',
      "old.bean": "; preserved contents\n",
    });
    try {
      const { tools } = await f.listTools();
      const advertised = tools.find((tool) => tool.name === "renameLedgerFile");
      expect(
        (
          await f.call("mcp", "old.bean", "new.bean", {
            updateIncludes: true,
          })
        ).success,
      ).toBe(true);
      expect(f.files.has("old.bean")).toBe(false);
      expect(f.files.get("new.bean")?.content).toBe("; preserved contents\n");
      expect(f.files.get("main.bean")?.content).toBe('include "new.bean"\n');
      expect(advertised?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      });
    } finally {
      await f.close();
    }
  });
});

// w31-routine/170: a rename moves a file's text unchanged and refuses every rename
// that would take it, or a file it includes, out of what the ledger loads, so
// it cannot drop the only `open` a budget relies on. Every way it could is
// refused with nothing written; the renames that commit leave the `open` in a
// loaded file, byte for byte.
describe.each(["rest", "gql", "mcp"])(
  "a rename never unloads the only open of a budgeted account via %s (w31-routine/170)",
  (surface) => {
    const OPEN = "2026-01-01 open Expenses:Food:Groceries USD\n";
    const ledger = {
      "main.bean": 'include "books/index.bean"\ninclude "budgets.bean"\n',
      "books/index.bean": 'include "accounts.bean"\n',
      "books/accounts.bean": OPEN,
      "budgets.bean":
        '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 500.00 USD\n',
    };
    /** The loaded files that hold the `open`, as the include closure reaches them. */
    const loadedOpens = (f: Awaited<ReturnType<typeof fixture>>) =>
      f.sourceFiles().filter((path) => f.files.get(path)?.content === OPEN);

    it("refuses moving the open's file, or the file that includes it, out of the closure", async () => {
      const f = await fixture(identity, ledger);
      try {
        expect(loadedOpens(f)).toEqual(["books/accounts.bean"]);
        const before = [...f.files];
        // Still included by books/index.bean.
        const included = await f.call(
          surface,
          "books/accounts.bean",
          "accounts.bean",
        );
        // Its relative include would name accounts.bean from the root.
        const includer = await f.call(
          surface,
          "books/index.bean",
          "index.bean",
        );
        for (const refused of [included, includer]) {
          expect(refused).toMatchObject({
            success: false,
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("updateIncludes: true"),
          });
        }
        expect([...f.files]).toEqual(before);
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("refuses moving it out of a glob include", async () => {
      const f = await fixture(identity, {
        "main.bean": 'include "accounts/*.bean"\n',
        "accounts/food.bean": OPEN,
      });
      try {
        const refused = await f.call(
          surface,
          "accounts/food.bean",
          "food.bean",
        );
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: expect.stringContaining(
            "is included by the glob in main.bean",
          ),
        });
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it.each([
      ["books/accounts.bean", "accounts.bean"],
      ["books/index.bean", "index.bean"],
    ])(
      "commits %s -> %s with updateIncludes, the open still loaded",
      async (oldPath, newPath) => {
        const f = await fixture(identity, ledger);
        try {
          const result = await f.call(surface, oldPath, newPath, {
            updateIncludes: true,
          });
          expect(result.success).toBe(true);
          expect(f.change).toHaveBeenCalledTimes(1);
          expect(loadedOpens(f)).toHaveLength(1);
          expect(f.sourceFiles()).toContain("budgets.bean");
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/553: `include"..."` without whitespace between `include` and the
// quoted path must trigger the delete-include guard, `removeIncludes`, and
// `renameLedgerFile` (`updateIncludes: true`) identically to `include "..."`.
describe.each(["rest", "mcp", "gql"])(
  'tight-spaced `include"..."` delete guard and rename via %s (w31-routine/553)',
  (surface) => {
    const tightIncluded = {
      "main.bean": "; main\n",
      "qa-a.bean": 'include"qa-b.bean"\n',
      "qa-b.bean": "2026-01-01 open Expenses:QaIncTest USD\n",
    };

    it('refuses deleting the target of `include"..."` without removeIncludes', async () => {
      const flag = surface === "mcp" ? "remove_includes" : "removeIncludes";
      const f = await fixture(identity, tightIncluded);
      try {
        const outcome = await f.deleteFile(surface, "qa-b.bean");
        expect(outcome.success).toBe(false);
        expect(JSON.stringify(outcome.result)).toContain(
          `qa-b.bean is still included by qa-a.bean; pass ${flag}: true`,
        );
        expect(f.files.has("qa-b.bean")).toBe(true);
        expect(f.change).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it('strips `include"..."` when deleting with removeIncludes: true', async () => {
      const f = await fixture(identity, {
        ...tightIncluded,
        "qa-a.bean": '; keep\ninclude"qa-b.bean"\n',
      });
      try {
        const outcome = await f.deleteFile(surface, "qa-b.bean", true);
        expect(outcome.success).toBe(true);
        expect(f.files.has("qa-b.bean")).toBe(false);
        expect(f.files.get("qa-a.bean")?.content).toBe("; keep\n");
        expect(f.change).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it('refuses renaming without updateIncludes, and rewrites `include"..."` with updateIncludes: true', async () => {
      const f = await fixture(identity, tightIncluded);
      try {
        const refused = await f.call(surface, "qa-b.bean", "qa-b2.bean");
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("qa-a.bean"),
        });
        expect(f.change).not.toHaveBeenCalled();

        const renamed = await f.call(surface, "qa-b.bean", "qa-b2.bean", {
          updateIncludes: true,
        });
        expect(renamed.success).toBe(true);
        expect(
          (renamed.result as { updatedIncludes?: string[] }).updatedIncludes,
        ).toEqual(["qa-a.bean"]);
        expect(f.files.get("qa-a.bean")?.content).toBe('include"qa-b2.bean"\n');
        expect(f.files.has("qa-b2.bean")).toBe(true);
        expect(f.files.has("qa-b.bean")).toBe(false);
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/573: syntax-recovered `include` directives (`// include "..."`,
// `option "title" "t" include "..."`, and indented inside a dated directive)
// must trigger the delete-include guard, `removeIncludes`, and
// `renameLedgerFile` (`updateIncludes: true`) identically across REST, MCP, and
// GraphQL.
describe.each(["rest", "mcp", "gql"])(
  "syntax-recovered `include` delete guard and rename via %s (w31-routine/573)",
  (surface) => {
    const recoveredSlash = {
      "main.bean": '; keep\n// include "qa-rec.bean"\n',
      "qa-rec.bean": "2026-01-01 open Assets:Bank:QaRec USD\n",
    };

    const recoveredAfterOption = {
      "main.bean": 'option "title" "t" include "qa-rec.bean"\n',
      "qa-rec.bean": "2026-01-01 open Assets:Bank:QaRec USD\n",
    };

    it.each([
      ["comment-like prefix", recoveredSlash],
      ["preceding option", recoveredAfterOption],
    ])(
      "refuses deleting a file loaded via recovered include (%s) without removeIncludes",
      async (_label, initial) => {
        const flag = surface === "mcp" ? "remove_includes" : "removeIncludes";
        const f = await fixture(identity, initial);
        try {
          const outcome = await f.deleteFile(surface, "qa-rec.bean");
          expect(outcome.success).toBe(false);
          expect(JSON.stringify(outcome.result)).toContain(
            `qa-rec.bean is still included by main.bean; pass ${flag}: true`,
          );
          expect(f.files.has("qa-rec.bean")).toBe(true);
          expect(f.change).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it("drops junk-prefixed recovered include lines and strips only the include slice after a valid option or posting with removeIncludes: true", async () => {
      const f = await fixture(identity, {
        "main.bean": [
          "; keep",
          '// include "qa-rec.bean"',
          'option "title" "t" include "qa-rec.bean" ; keep',
          '2026-02-01 * "a"',
          '  Assets:Cash -5.00 USD include "qa-rec.bean"',
          "  Expenses:Food 5.00 USD",
          "",
        ].join("\n"),
        "qa-rec.bean": "2026-01-01 open Assets:Bank:QaRec USD\n",
      });
      try {
        const outcome = await f.deleteFile(surface, "qa-rec.bean", true);
        expect(outcome.success).toBe(true);
        expect(f.files.has("qa-rec.bean")).toBe(false);
        expect(f.files.get("main.bean")?.content).toBe(
          [
            "; keep",
            'option "title" "t" ; keep',
            '2026-02-01 * "a"',
            "  Assets:Cash -5.00 USD",
            "  Expenses:Food 5.00 USD",
            "",
          ].join("\n"),
        );
        expect(f.change).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("refuses renaming without updateIncludes, and rewrites recovered includes in preview and commit with updateIncludes: true", async () => {
      const f = await fixture(identity, {
        "main.bean": [
          '// include "qa-rec.bean"',
          'option "title" "t" include "qa-rec.bean"',
          "",
        ].join("\n"),
        "qa-rec.bean": "2026-01-01 open Assets:Bank:QaRec USD\n",
      });
      try {
        const refused = await f.call(surface, "qa-rec.bean", "qa-rec2.bean");
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("main.bean"),
        });
        expect(f.change).not.toHaveBeenCalled();

        const previewFlag =
          surface === "mcp" ? { dry_run: true } : { dryRun: true };
        const preview = await f.call(surface, "qa-rec.bean", "qa-rec2.bean", {
          updateIncludes: true,
          ...previewFlag,
        });
        expect(preview.success).toBe(true);
        expect(preview.result).toMatchObject({
          updatedIncludes: ["main.bean"],
          preview: [
            {
              path: "main.bean",
              text: [
                '// include "qa-rec2.bean"',
                'option "title" "t" include "qa-rec2.bean"',
              ].join("\n"),
            },
          ],
        });
        expect(f.change).not.toHaveBeenCalled();

        const renamed = await f.call(surface, "qa-rec.bean", "qa-rec2.bean", {
          updateIncludes: true,
        });
        expect(renamed.success).toBe(true);
        expect(
          (renamed.result as { updatedIncludes?: string[] }).updatedIncludes,
        ).toEqual(["main.bean"]);
        expect(f.files.get("main.bean")?.content).toBe(
          [
            '// include "qa-rec2.bean"',
            'option "title" "t" include "qa-rec2.bean"',
            "",
          ].join("\n"),
        );
        expect(f.files.has("qa-rec2.bean")).toBe(true);
        expect(f.files.has("qa-rec.bean")).toBe(false);
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/588: astral Unicode paths in glob includes (e.g. `📒/*.bean`)
// must match by Unicode code point, so moving a file out of the glob is
// refused with BAD_USER_INPUT / HTTP 400 across REST, GraphQL, and MCP.
describe.each(["rest", "gql", "mcp"])(
  "astral Unicode glob include guard via %s (w31-routine/588)",
  (surface) => {
    it.each([true, false])(
      'refuses moving 📒/2026.bean out of include "📒/*.bean" (dryRun=%s)',
      async (dryRun) => {
        const f = await fixture(identity, {
          "main.bean": 'include "📒/*.bean"\n',
          "📒/2026.bean": "2026-01-01 open Assets:Bank:Checking USD\n",
        });
        try {
          const previewFlag = dryRun
            ? surface === "mcp"
              ? { dry_run: true }
              : { dryRun: true }
            : {};
          const refused = await f.call(
            surface,
            "📒/2026.bean",
            "archive/2026.bean",
            { updateIncludes: true, ...previewFlag },
          );
          expect(refused).toMatchObject({
            success: false,
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(
              "is included by the glob in main.bean",
            ),
          });
          if (surface === "rest") {
            expect(refused).toMatchObject({ status: 400 });
          }
          expect(f.files.has("📒/2026.bean")).toBe(true);
          expect(f.files.has("archive/2026.bean")).toBe(false);
          expect(f.change).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it('allows renaming 📒/2026.bean within include "📒/*.bean"', async () => {
      const f = await fixture(identity, {
        "main.bean": 'include "📒/*.bean"\n',
        "📒/2026.bean": "2026-01-01 open Assets:Bank:Checking USD\n",
      });
      try {
        const kept = await f.call(surface, "📒/2026.bean", "📒/2027.bean", {
          updateIncludes: true,
        });
        expect(kept.success).toBe(true);
        expect(
          (kept.result as { updatedIncludes?: string[] }).updatedIncludes,
        ).toEqual([]);
        expect(f.files.has("📒/2027.bean")).toBe(true);
        expect(f.files.has("📒/2026.bean")).toBe(false);
      } finally {
        await f.close();
      }
    });
  },
);

// w23-routine/483: an include of a file named `a[1].bean` has to escape the `[`,
// as `a[[]1].bean`. That names one file, so delete and rename treat it as a
// plain include; a real pattern is still never counted or rewritten.
describe.each(["rest", "mcp", "gql"])(
  "an include of an escaped file name via %s (w23-routine/483)",
  (surface) => {
    const OPEN = "2026-01-01 open Assets:Bank:Checking USD\n";
    const tree = {
      "main.bean":
        '; main\ninclude "a[[]1].bean"\ninclude "[ab].bean"\ninclude "keep.bean"\n',
      "a[1].bean": OPEN,
      "a.bean": "; matched by the class\n",
      "keep.bean": "; keep\n",
    };

    it("loads the bracketed file, so the fixture is the case reported", async () => {
      const f = await fixture(identity, tree);
      try {
        expect(f.sourceFiles()).toEqual([
          "a.bean",
          "a[1].bean",
          "keep.bean",
          "main.bean",
        ]);
      } finally {
        await f.close();
      }
    });

    it("refuses the delete, then drops only that line with removeIncludes", async () => {
      const flag = surface === "mcp" ? "remove_includes" : "removeIncludes";
      const f = await fixture(identity, tree);
      try {
        const refused = await f.deleteFile(surface, "a[1].bean");
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: expect.stringContaining(
            `a[1].bean is still included by main.bean; pass ${flag}: true`,
          ),
        });
        expect(f.files.has("a[1].bean")).toBe(true);
        expect(f.change).not.toHaveBeenCalled();

        const done = await f.deleteFile(surface, "a[1].bean", true);
        expect(done.success).toBe(true);
        expect(f.files.has("a[1].bean")).toBe(false);
        expect(f.files.get("main.bean")?.content).toBe(
          '; main\ninclude "[ab].bean"\ninclude "keep.bean"\n',
        );
        expect(f.change).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    });

    it("still skips a real pattern that matches the deleted file", async () => {
      const f = await fixture(identity, tree);
      try {
        const done = await f.deleteFile(surface, "a.bean");
        expect(done.success).toBe(true);
        expect(f.files.has("a.bean")).toBe(false);
        expect(f.files.get("main.bean")?.content).toBe(tree["main.bean"]);
      } finally {
        await f.close();
      }
    });

    it("refuses the rename without updateIncludes, then rewrites the line with it", async () => {
      const f = await fixture(identity, tree);
      try {
        const refused = await f.call(surface, "a[1].bean", "a-1.bean");
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: expect.stringContaining(
            "a[1].bean is still included by main.bean; pass updateIncludes: true",
          ),
        });
        expect(f.change).not.toHaveBeenCalled();

        const renamed = await f.call(surface, "a[1].bean", "a-1.bean", {
          updateIncludes: true,
        });
        expect(renamed.success).toBe(true);
        expect(renamed.result).toMatchObject({
          updatedIncludes: ["main.bean"],
        });
        expect(f.files.get("main.bean")?.content).toBe(
          tree["main.bean"].replace("a[[]1].bean", "a-1.bean"),
        );
        expect(f.sourceFiles()).toContain("a-1.bean");
      } finally {
        await f.close();
      }
    });

    it("keeps the escape when the file that declares the include moves", async () => {
      const f = await fixture(identity, {
        "main.bean": 'include "d/inc.bean"\n',
        "d/inc.bean": 'include "x[[]1].bean"\n',
        "d/x[1].bean": OPEN,
      });
      try {
        const moved = await f.call(surface, "d/inc.bean", "e/inc.bean", {
          updateIncludes: true,
        });
        expect(moved.success).toBe(true);
        expect(f.files.get("e/inc.bean")?.content).toBe(
          'include "../d/x[[]1].bean"\n',
        );
        expect(f.sourceFiles()).toContain("d/x[1].bean");
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/604: standalone indented includes with trailing non-comment text
// (`  include "qa-sub.bean" extra`) are refused by stock Beancount 3.2.3 and
// `ledger`, so `deleteLedgerFiles` and `renameLedgerFile` treat them as not
// including the file, whereas clean standalone indented includes
// (`  include "qa-sub.bean"`) are guarded, removed, and rewritten identically
// across REST, MCP, and GraphQL.
describe.each(["rest", "mcp", "gql"])(
  "standalone indented include delete guard and rename via %s (w31-routine/604)",
  (surface) => {
    it("allows deleting and renaming a file mentioned only by standalone indented `  include ... extra` without touching main.bean", async () => {
      const mainWithExtra = [
        "2026-01-01 open Assets:Cash USD",
        "",
        '  include "qa-sub.bean" extra',
        "",
      ].join("\n");
      const f = await fixture(identity, {
        "main.bean": mainWithExtra,
        "qa-sub.bean": "2026-01-02 open Assets:Sub USD\n",
      });
      try {
        const renamed = await f.call(surface, "qa-sub.bean", "qa-sub2.bean", {
          updateIncludes: true,
        });
        expect(renamed.success).toBe(true);
        expect(
          (renamed.result as { updatedIncludes?: string[] }).updatedIncludes,
        ).toEqual([]);
        expect(f.files.get("main.bean")?.content).toBe(mainWithExtra);
        expect(f.files.has("qa-sub2.bean")).toBe(true);
        expect(f.files.has("qa-sub.bean")).toBe(false);

        const deleted = await f.deleteFile(surface, "qa-sub2.bean");
        expect(deleted.success).toBe(true);
        expect(f.files.get("main.bean")?.content).toBe(mainWithExtra);
        expect(f.files.has("qa-sub2.bean")).toBe(false);
      } finally {
        await f.close();
      }
    });

    it("refuses deleting/renaming without the flag and drops/rewrites clean standalone indented includes with it", async () => {
      const mainClean = [
        "2026-01-01 open Assets:Cash USD",
        "",
        '  include "qa-sub.bean" ; keep',
        "",
      ].join("\n");
      const f = await fixture(identity, {
        "main.bean": mainClean,
        "qa-sub.bean": "2026-01-02 open Assets:Sub USD\n",
      });
      try {
        const deleteFlag =
          surface === "mcp" ? "remove_includes" : "removeIncludes";
        const deleteRefused = await f.deleteFile(surface, "qa-sub.bean");
        expect(deleteRefused.success).toBe(false);
        expect(JSON.stringify(deleteRefused.result)).toContain(
          `qa-sub.bean is still included by main.bean; pass ${deleteFlag}: true`,
        );

        const renameRefused = await f.call(
          surface,
          "qa-sub.bean",
          "qa-sub2.bean",
        );
        expect(renameRefused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("main.bean"),
        });

        const renamed = await f.call(surface, "qa-sub.bean", "qa-sub2.bean", {
          updateIncludes: true,
        });
        expect(renamed.success).toBe(true);
        expect(
          (renamed.result as { updatedIncludes?: string[] }).updatedIncludes,
        ).toEqual(["main.bean"]);
        expect(f.files.get("main.bean")?.content).toBe(
          [
            "2026-01-01 open Assets:Cash USD",
            "",
            '  include "qa-sub2.bean" ; keep',
            "",
          ].join("\n"),
        );

        const deleted = await f.deleteFile(surface, "qa-sub2.bean", true);
        expect(deleted.success).toBe(true);
        expect(f.files.has("qa-sub2.bean")).toBe(false);
        expect(f.files.get("main.bean")?.content).toBe(
          ["2026-01-01 open Assets:Cash USD", "", ""].join("\n"),
        );
      } finally {
        await f.close();
      }
    });
  },
);

// w31-routine/619: renameLedgerFile must run budget validation (including
// getOpensUnder/getClosesUnder) so renaming an unloaded file into an existing
// glob include reports any unopened, wrong-currency, or post-close budget it
// activates on both preview and commit across REST, GraphQL, and MCP, while
// renaming an already-loaded file carrying pre-existing broken budgets still
// reports newErrors: [].
describe.each(["rest", "gql", "mcp"])(
  "budget validation on renameLedgerFile via %s (w31-routine/619)",
  (surface) => {
    const validationOf = (result: unknown) => {
      const r = result as {
        validation?: {
          valid: boolean;
          errorsBefore: number;
          errorsAfter: number;
          newErrors: { message: string; source?: string }[];
        };
        valid?: boolean;
        errorsBefore?: number;
        errorsAfter?: number;
        newErrors?: { message: string; source?: string }[];
      };
      return surface === "mcp"
        ? r.validation
        : {
            valid: r.valid,
            errorsBefore: r.errorsBefore,
            errorsAfter: r.errorsAfter,
            newErrors: r.newErrors,
          };
    };

    const CLEAN = {
      valid: true,
      errorsBefore: 0,
      errorsAfter: 0,
      newErrors: [],
    };

    it("reports an unopened budget when renaming an unloaded file into a glob include (preview and commit)", async () => {
      const expected = {
        message:
          "budget account Expenses:QA:NeverOpened is not opened in this ledger, nor is any account under it; nearest: Expenses:QA:Food",
        source: "txns/2026.bean:1",
      };
      const f = await fixture(identity, {
        "main.bean":
          'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Food USD\n',
        "txns/dummy.bean": "; keep glob non-empty\n",
        "draft.bean":
          '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n',
      });
      try {
        const preview = await f.call(surface, "draft.bean", "txns/2026.bean", {
          dryRun: true,
        });
        expect(preview.success).toBe(true);
        expect(validationOf(preview.result)).toEqual({
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [expected],
        });
        if (surface === "mcp") {
          expect((preview.result as { summary?: string }).summary).toContain(
            `1 new bean-check error: ${expected.message} (txns/2026.bean:1)`,
          );
        }
        expect(f.files.has("draft.bean")).toBe(true);
        expect(f.files.has("txns/2026.bean")).toBe(false);

        const committed = await f.call(surface, "draft.bean", "txns/2026.bean");
        expect(committed.success).toBe(true);
        expect(validationOf(committed.result)).toEqual({
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [expected],
        });
        if (surface === "mcp") {
          expect((committed.result as { summary?: string }).summary).toContain(
            `1 new bean-check error: ${expected.message} (txns/2026.bean:1)`,
          );
        }
        expect(f.files.has("draft.bean")).toBe(false);
        expect(f.files.has("txns/2026.bean")).toBe(true);
      } finally {
        await f.close();
      }
    });

    it("reports a wrong-currency budget when renaming an unloaded file into a glob include (preview and commit)", async () => {
      const expected = {
        message:
          "Expenses:QA:Bud is opened at main.bean:2 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
        source: "txns/2026.bean:1",
      };
      const f = await fixture(identity, {
        "main.bean":
          'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
        "txns/dummy.bean": "; keep glob non-empty\n",
        "draft.bean":
          '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
      });
      try {
        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, "draft.bean", "txns/2026.bean", {
            dryRun,
          });
          expect(answer.success).toBe(true);
          expect(validationOf(answer.result)).toEqual({
            valid: false,
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [expected],
          });
        }
      } finally {
        await f.close();
      }
    });

    it("reports a post-close budget when renaming an unloaded file into a glob include (preview and commit)", async () => {
      const expected = {
        message:
          "budget account Expenses:QA:Closed is closed on 2026-03-01 at main.bean:4, on or before the budget's date 2026-04-01, so a budget report would match no spending to it: Beancount refuses every posting to a closed account. Budget an account still open on 2026-04-01 (nearest open: Expenses:QA:Open), or open a new one first.",
        source: "txns/2026.bean:1",
      };
      const f = await fixture(identity, {
        "main.bean": [
          'include "txns/*.bean"',
          "2026-01-01 open Expenses:QA:Open USD",
          "2026-01-01 open Expenses:QA:Closed USD",
          "2026-03-01 close Expenses:QA:Closed",
          "",
        ].join("\n"),
        "txns/dummy.bean": "; keep glob non-empty\n",
        "draft.bean":
          '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
      });
      try {
        for (const dryRun of [true, false]) {
          const answer = await f.call(surface, "draft.bean", "txns/2026.bean", {
            dryRun,
          });
          expect(answer.success).toBe(true);
          expect(validationOf(answer.result)).toEqual({
            valid: false,
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [expected],
          });
        }
      } finally {
        await f.close();
      }
    });

    it("keeps newErrors empty when renaming an already-loaded file carrying pre-existing broken budgets (glob and explicit include)", async () => {
      const legacy = [
        '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD',
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR',
        '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD',
        "",
      ].join("\n");
      const accountsHeader = [
        "2026-01-01 open Expenses:QA:Bud USD",
        "2026-01-01 open Expenses:QA:Closed USD",
        "2026-03-01 close Expenses:QA:Closed",
        "",
      ].join("\n");
      const cases: {
        files: Record<string, string>;
        oldPath: string;
        newPath: string;
        extra: Record<string, unknown>;
      }[] = [
        {
          files: {
            "main.bean": `include "txns/*.bean"\n${accountsHeader}`,
            "txns/legacy.bean": legacy,
          },
          oldPath: "txns/legacy.bean",
          newPath: "txns/renamed.bean",
          extra: {},
        },
        {
          files: {
            "main.bean": `include "legacy.bean"\n${accountsHeader}`,
            "legacy.bean": legacy,
          },
          oldPath: "legacy.bean",
          newPath: "renamed.bean",
          extra: { updateIncludes: true },
        },
      ];
      for (const c of cases) {
        const f = await fixture(identity, c.files);
        try {
          for (const dryRun of [true, false]) {
            const answer = await f.call(surface, c.oldPath, c.newPath, {
              ...c.extra,
              dryRun,
            });
            expect(answer.success).toBe(true);
            expect(validationOf(answer.result)).toEqual(CLEAN);
          }
        } finally {
          await f.close();
        }
      }
    });

    it("keeps valid: true when moving an unloaded invalid budget to another unloaded path or activating a valid budget", async () => {
      const fUnloaded = await fixture(identity, {
        "main.bean":
          'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
        "draft.bean":
          '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n',
      });
      try {
        for (const dryRun of [true, false]) {
          const answer = await fUnloaded.call(
            surface,
            "draft.bean",
            "draft2.bean",
            { dryRun },
          );
          expect(answer.success).toBe(true);
          expect(validationOf(answer.result)).toEqual(CLEAN);
        }
      } finally {
        await fUnloaded.close();
      }

      const fValid = await fixture(identity, {
        "main.bean":
          'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
        "txns/dummy.bean": "; keep glob non-empty\n",
        "draft.bean":
          '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n',
      });
      try {
        for (const dryRun of [true, false]) {
          const answer = await fValid.call(
            surface,
            "draft.bean",
            "txns/2026.bean",
            { dryRun },
          );
          expect(answer.success).toBe(true);
          expect(validationOf(answer.result)).toEqual(CLEAN);
        }
      } finally {
        await fValid.close();
      }
    });
  },
);
