import "reflect-metadata";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { LedgerQueryResolver } from "@/features/ledger/api/resolvers/ledger-resolver.query";
import { FILE_NOT_DIRECTORY_HINT } from "@/features/ledger/utils/directory-listing";
import { AuthorizationService } from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { FavaApiError } from "@/foundation/fava";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w23-routine/014. A directory that does not exist listed as `[]` on every surface —
 * the same answer as an empty one, which Git cannot even store below the
 * root — so a misspelled `Imports` read as empty.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
/** Where each surface reads a file, which a listing of one names (w31-routine/410). */
const FILE_READ: Record<string, string> = {
  mcp: "MCP `readLedgerFiles`",
  gql: "GraphQL `getLedgerFile`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/files/{path}`",
};
const entry = (path: string, type: "file" | "dir") => ({
  name: path.split("/").at(-1)!,
  path,
  type,
  sha: `sha-${path}`,
  size: path.length,
  // One entry has no last commit, which every surface reports as null.
  last_commit_sha: path === "imports" ? undefined : `commit-${path}`,
  // The two dates differ, so a surface that swaps them fails.
  last_committer_date: path === "imports" ? null : "2026-08-18T22:59:09-07:00",
  last_author_date: path === "imports" ? undefined : "2026-08-17T09:30:00Z",
});
/**
 * w31-routine/637: a year of receipts as the receipt flow names them, with
 * real-length shas, about 350 bytes an entry. The ledger service sends them
 * newest first, so a page cut before the sort would show.
 */
const RECEIPTS = "documents";
const receipt = (i: number) => {
  const day = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000);
  const path = `${RECEIPTS}/${day.toISOString().slice(0, 10)}-blue-bottle-${String(i).padStart(8, "0")}.txt`;
  const sha = (seed: string) => createHash("sha1").update(seed).digest("hex");
  return {
    ...entry(path, "file"),
    sha: sha(path),
    last_commit_sha: sha(`commit-${path}`),
  };
};
/** An entry past 100 KB on its own: its name is 120,000 characters. */
const HUGE = `huge/${"a".repeat(120_000)}.bean`;
// The ledger service's answers: a listing per existing directory, `[]` for a
// missing one, and 404 when the path names a file.
const TREE: Record<string, ReturnType<typeof entry>[]> = {
  "": [entry("imports", "dir"), entry("main.bean", "file")],
  imports: [entry("imports/2026.bean", "file")],
  [RECEIPTS]: Array.from({ length: 400 }, (_, i) => receipt(399 - i)),
  huge: [entry("huge/b.bean", "file"), entry(HUGE, "file")],
};
/** w31-routine/284: a path of short words, and a file named by one. */
const WORDS = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
const WORDS_FILE = `${WORDS}.bean`;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;
let resolver: LedgerQueryResolver;

async function fixture() {
  const getLedgerDirContent = jest.fn(
    async (_o: string, _n: string, query: { dir_path?: string }) => {
      const path = query.dir_path ?? "";
      if (path === "main.bean" || path === WORDS_FILE)
        throw new FavaApiError(`${path} is a file, expected a directory`, 404);
      return { data: { success: true, data: TREE[path] ?? [] } };
    },
  );
  const factory = {
    getPublicApiClient: async () => ({ ledgers: { getLedgerDirContent } }),
  };
  const authorization = new AuthorizationService(
    { check: async () => true },
    jest.fn(),
  );
  const ledgerRepo = new LedgerRepoService(factory as never, authorization);
  const workflow = new LedgerWorkflow(
    factory as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    config,
    authorization,
  );
  resolver = new LedgerQueryResolver(workflow);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const services = { ledgerRepo };
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(pinnedReadToken);
  const server = assembleMcpRegistry(
    { identity: pinnedReadToken, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "dir-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    /** Each surface's names, or its error code. */
    list: async (dir?: string) => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/files${dir === undefined ? "" : `?dir=${encodeURIComponent(dir)}`}`,
      );
      const restBody = (await response.json()) as
        | Array<{ path: string }>
        | { error: { code: string; message: string } };
      const tool = await client.callTool({
        name: "listLedgerFiles",
        arguments: dir === undefined ? {} : { dir_path: dir },
      });
      const gql = await graphql({
        schema,
        source: `query($dir: String) { getLedgerDirContent(ledgerId: "alice/main", dirPath: $dir) { path } }`,
        variableValues: { dir },
        contextValue: { identity: pinnedReadToken },
      });
      const gqlError = gql.errors?.[0];
      return {
        rest: Array.isArray(restBody)
          ? restBody.map(({ path }) => path)
          : restBody.error,
        mcp: tool.isError
          ? (tool.structuredContent as { error: { code: string } }).error
          : (
              tool.structuredContent as { result: Array<{ path: string }> }
            ).result.map(({ path }) => path),
        gql: gqlError
          ? formatError(gqlError.toJSON(), gqlError).extensions
          : (gql.data?.getLedgerDirContent as Array<{ path: string }>).map(
              ({ path }) => path,
            ),
      };
    },
    /** One MCP page of a directory: its text block and structured result. */
    page: async (dir: string, offset?: number) => {
      const tool = await client.callTool({
        name: "listLedgerFiles",
        arguments:
          offset === undefined ? { dir_path: dir } : { dir_path: dir, offset },
      });
      const [content] = tool.content as Array<{ text: string }>;
      return {
        text: content.text,
        structured: tool.structuredContent as {
          result: Array<{ path: string }>;
          page: Record<string, unknown>;
        },
      };
    },
    /** Each surface's full entries, for the field-level comparison. */
    fields: async () => {
      const restBody = (await (
        await fetch(`${rest.url}/api-gateway/v1/ledgers/alice/main/files`)
      ).json()) as Array<Record<string, unknown>>;
      const tool = await client.callTool({
        name: "listLedgerFiles",
        arguments: {},
      });
      const gql = await graphql({
        schema,
        source: `{ getLedgerDirContent(ledgerId: "alice/main") { path name type size sha lastCommitSha lastCommitterDate lastAuthorDate } }`,
        contextValue: { identity: pinnedReadToken },
      });
      return {
        rest: restBody,
        mcp: (
          tool.structuredContent as { result: Array<Record<string, unknown>> }
        ).result,
        gql: gql.data?.getLedgerDirContent as Array<Record<string, unknown>>,
      };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("directory listing on REST, MCP and GraphQL", () => {
  it("lists the root and an existing directory", async () => {
    const f = await fixture();
    try {
      const root = await f.list();
      expect(root.rest).toEqual(["imports", "main.bean"]);
      expect(root.mcp).toEqual(root.rest);
      expect(root.gql).toEqual(root.rest);
      const imports = await f.list("imports");
      expect(imports.rest).toEqual(["imports/2026.bean"]);
      expect(imports.mcp).toEqual(imports.rest);
      expect(imports.gql).toEqual(imports.rest);
    } finally {
      await f.close();
    }
  });

  // w21/200: REST and MCP dropped size, sha and lastCommitSha, which GraphQL
  // returned, so a client could not do a sha-guarded delete from a listing.
  // w31-routine/395: they dropped lastCommitterDate and lastAuthorDate too, so "which
  // files changed recently?" took one commit read per file off GraphQL.
  it("returns the same fields for the same directory on every surface", async () => {
    const f = await fixture();
    try {
      const { rest, mcp, gql } = await f.fields();
      expect(rest).toEqual([
        {
          path: "imports",
          name: "imports",
          type: "dir",
          size: 7,
          sha: "sha-imports",
          lastCommitSha: null,
          lastCommitterDate: null,
          lastAuthorDate: null,
        },
        {
          path: "main.bean",
          name: "main.bean",
          type: "file",
          size: 9,
          sha: "sha-main.bean",
          lastCommitSha: "commit-main.bean",
          lastCommitterDate: "2026-08-18T22:59:09-07:00",
          lastAuthorDate: "2026-08-17T09:30:00Z",
        },
      ]);
      expect(mcp).toEqual(rest);
      // GraphQL's enum value for `type` is the same word, and its nullable
      // fields are null when the listing does not know them.
      expect(JSON.parse(JSON.stringify(gql))).toEqual(rest);
    } finally {
      await f.close();
    }
  });

  // w31-routine/637: a folder of 400 receipts listed as one 143 KB result,
  // past what a host hands the model, with no smaller request to make.
  it("pages a 400-file folder within 100 KB on MCP while REST and GraphQL list it whole", async () => {
    const f = await fixture();
    try {
      const whole = await f.list(RECEIPTS);
      const paths = whole.rest as string[];
      expect(paths).toHaveLength(400);
      expect(paths).toEqual([...paths].sort());
      expect([...(whole.gql as string[])].sort()).toEqual(paths);

      const listed: string[] = [];
      const pages: Array<{ lead: string; from: number; to: number }> = [];
      let offset = 0;
      for (;;) {
        const { text, structured } = await f.page(
          RECEIPTS,
          offset || undefined,
        );
        expect(Buffer.byteLength(text)).toBeLessThan(100_000);
        expect(Buffer.byteLength(JSON.stringify(structured))).toBeLessThan(
          100_000,
        );
        const { result, page } = structured;
        expect(page).toMatchObject({
          returned: result.length,
          offset,
          total: 400,
        });
        listed.push(...result.map(({ path }) => path));
        pages.push({
          lead: text.split("\n")[0],
          from: offset,
          to: offset + result.length,
        });
        if (page.hasMore !== true) break;
        expect(page.nextOffset).toBe(offset + result.length);
        offset = page.nextOffset as number;
      }
      // In order, none skipped or repeated, over more than one page.
      expect(listed).toEqual(paths);
      expect(pages.length).toBeGreaterThan(1);
      const [first, last] = [pages[0], pages.at(-1)!];
      expect(first.lead).toBe(
        `400 items (showing 1–${first.to}, cut at 100 KB; next offset ${first.to})`,
      );
      expect(last.lead).toBe(`400 items (showing ${last.from + 1}–400)`);
    } finally {
      await f.close();
    }
  });

  it("returns a folder that fits whole on MCP, with no cut note", async () => {
    const f = await fixture();
    try {
      const { text, structured } = await f.page(".");
      expect(structured.result.map(({ path }) => path)).toEqual([
        "imports",
        "main.bean",
      ]);
      expect(structured.page).toEqual({
        returned: 2,
        offset: 0,
        total: 2,
        hasMore: false,
      });
      expect(text.split("\n")[0]).toBe("2 items");
    } finally {
      await f.close();
    }
  });

  it("still returns an entry larger than 100 KB, so paging advances", async () => {
    const f = await fixture();
    try {
      const first = await f.page("huge");
      expect(first.structured.result.map(({ path }) => path)).toEqual([HUGE]);
      expect(first.structured.page).toMatchObject({
        returned: 1,
        total: 2,
        hasMore: true,
        nextOffset: 1,
      });
      const next = await f.page("huge", 1);
      expect(next.structured.result.map(({ path }) => path)).toEqual([
        "huge/b.bean",
      ]);
      expect(next.structured.page).toMatchObject({ hasMore: false });
    } finally {
      await f.close();
    }
  });

  it.each([
    ["a directory that does not exist", "Imports", "case-sensitive"],
    ["a file", "main.bean", FILE_NOT_DIRECTORY_HINT],
  ])("answers %s with NOT_FOUND naming it", async (_case, dir, hint) => {
    const f = await fixture();
    try {
      const { rest, mcp, gql } = await f.list(dir);
      const named = expect.stringContaining(`'${dir}'`);
      const hinted = expect.stringContaining(hint);
      // REST carries the hint in its error metadata; MCP and GraphQL beside
      // the code.
      expect(rest).toMatchObject({
        code: "NOT_FOUND",
        message: named,
        metadata: { hint: hinted },
      });
      expect(mcp).toMatchObject({
        code: "NOT_FOUND",
        message: named,
        hint: hinted,
      });
      expect(gql).toMatchObject({ code: "NOT_FOUND", hint: hinted });
    } finally {
      await f.close();
    }
  });

  // w31-routine/410: a path that names a file says how each surface reads it. It
  // said "read it with readLedgerFiles" on all three.
  it("names each surface's own file read for a path that names a file", async () => {
    const f = await fixture();
    try {
      const { rest, mcp, gql } = await f.list("main.bean");
      const hints = {
        rest: (rest as unknown as { metadata: { hint: string } }).metadata.hint,
        mcp: (mcp as unknown as { hint: string }).hint,
        gql: (gql as unknown as { hint: string }).hint,
      };
      for (const [surface, name] of Object.entries(FILE_READ)) {
        const hint = hints[surface as keyof typeof hints];
        expect(hint).toBe(FILE_NOT_DIRECTORY_HINT);
        expect(hint).toContain(name);
      }
    } finally {
      await f.close();
    }
  });

  // w31-routine/284: a path of short words formed no run long enough for the w1/225
  // bound, so the message, the resource in metadata and the file hint all
  // carried it whole.
  it.each([
    ["a directory that does not exist", WORDS],
    ["a file", WORDS_FILE],
  ])(
    "answers %s named by a long path of short words with it bounded everywhere",
    async (_case, dir) => {
      const f = await fixture();
      try {
        const { rest, mcp, gql } = await f.list(dir);
        const named = expect.stringContaining(`'${WORDS.slice(0, 120)}…'`);
        expect(rest).toMatchObject({ code: "NOT_FOUND", message: named });
        expect(mcp).toMatchObject({ code: "NOT_FOUND", message: named });
        expect(gql).toMatchObject({ code: "NOT_FOUND", resource: named });
        for (const surface of [rest, mcp, gql]) {
          expect(JSON.stringify(surface)).not.toContain("w399");
          expect(JSON.stringify(surface).length).toBeLessThan(800);
        }
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/027: Gitea refuses any `.git` component, and the ledger service's
  // listing rethrew that as an outage, so every retry read SERVICE_UNAVAILABLE.
  it.each([".git", ".Git", "sub/.git", ".git/objects"])(
    "refuses %p as bad input on every surface",
    async (dir) => {
      const f = await fixture();
      try {
        const { rest, mcp, gql } = await f.list(dir);
        const refused = {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("inside .git"),
        };
        expect(rest).toMatchObject(refused);
        expect(mcp).toMatchObject(refused);
        expect(gql).toMatchObject({ code: "BAD_USER_INPUT" });
      } finally {
        await f.close();
      }
    },
  );

  it.each([".github", ".gitx"])(
    "still lists %p, whose name only starts with .git",
    async (dir) => {
      const f = await fixture();
      try {
        const { rest, mcp, gql } = await f.list(dir);
        expect(rest).toMatchObject({ code: "NOT_FOUND" });
        expect(mcp).toMatchObject({ code: "NOT_FOUND" });
        expect(gql).toMatchObject({ code: "NOT_FOUND" });
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/064: MCP listLedgerFiles normalizes shell-style current-directory
  // spellings and leading `./` prefixes; REST and GraphQL stay strict behind
  // assertSafeRepoPath.
  describe("MCP shell-style dir_path normalization", () => {
    it.each([".", "./", "./.", "././", "././."])(
      "lists the repository root on MCP for %p while REST and GraphQL refuse it",
      async (dir) => {
        const f = await fixture();
        try {
          const { rest, mcp, gql } = await f.list(dir);
          expect(mcp).toEqual(["imports", "main.bean"]);
          expect(rest).toMatchObject({ code: "BAD_USER_INPUT" });
          expect(gql).toMatchObject({ code: "BAD_USER_INPUT" });
        } finally {
          await f.close();
        }
      },
    );

    it("lists a ./-prefixed subdirectory on MCP while REST and GraphQL refuse it", async () => {
      const f = await fixture();
      try {
        const { rest, mcp, gql } = await f.list("./imports");
        expect(mcp).toEqual(["imports/2026.bean"]);
        expect(rest).toMatchObject({ code: "BAD_USER_INPUT" });
        expect(gql).toMatchObject({ code: "BAD_USER_INPUT" });
      } finally {
        await f.close();
      }
    });

    // w31-routine/137: `ls -F` prints a folder as `imports/`. REST and GraphQL stay
    // strict, but their refusal now quotes the value and names the rule.
    it.each(["imports/", "./imports/"])(
      "lists %p on MCP as its folder while REST and GraphQL refuse it naming the rule",
      async (dir) => {
        const f = await fixture();
        try {
          const { rest, mcp, gql } = await f.list(dir);
          expect(mcp).toEqual(["imports/2026.bean"]);
          const refused = {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(
              `File path ${JSON.stringify(dir)} `,
            ),
          };
          expect(rest).toMatchObject({
            ...refused,
            metadata: { field: "dirPath" },
          });
          expect(gql).toMatchObject({
            code: "BAD_USER_INPUT",
            field: "dirPath",
          });
        } finally {
          await f.close();
        }
      },
    );

    it("refuses a missing folder with a trailing '/' as NOT_FOUND on MCP, like the folder without it", async () => {
      const f = await fixture();
      try {
        const { mcp } = await f.list("Imports/");
        expect(mcp).toMatchObject({
          code: "NOT_FOUND",
          message: expect.stringContaining("'Imports'"),
        });
      } finally {
        await f.close();
      }
    });

    it.each(["", "/", ".//", "..", "../", "./..", ".\\", "imports//"])(
      "still refuses %p with BAD_USER_INPUT on MCP, REST and GraphQL",
      async (dir) => {
        const f = await fixture();
        try {
          const { rest, mcp, gql } = await f.list(dir);
          expect(mcp).toMatchObject({ code: "BAD_USER_INPUT" });
          expect(rest).toMatchObject({ code: "BAD_USER_INPUT" });
          expect(gql).toMatchObject({ code: "BAD_USER_INPUT" });
        } finally {
          await f.close();
        }
      },
    );
  });
});
