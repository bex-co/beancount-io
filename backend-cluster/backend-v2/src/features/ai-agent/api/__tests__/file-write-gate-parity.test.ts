import "reflect-metadata";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { DIRECTORY_NOT_FILE_HINT } from "@/features/ledger/utils/directory-listing";
import { unifiedDiff } from "@/shared/unified-diff";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { Identity } from "@/server/api/identity";
import type { McpRequestContext } from "../mcp-context";

/**
 * w23-routine/m15. A file write that adds bean-check errors the ledger did not have
 * is refused with VALIDATION_FAILED, identically on REST (PUT, DELETE) and
 * MCP (create, update, delete), on commit and on dry run; `allowInvalid` /
 * `allow_invalid` commits deliberately; errors the ledger already had never
 * block.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const writer: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const shaOf = (path: string) =>
  createHash("sha1").update(`sha-${path}`).digest("hex");
const STALE_SHA = "b".repeat(40);
const NEW_ERROR = {
  message: "Account Assets:Chekcing was never opened",
  source: { filename: "main.bean", lineno: 3 },
};

// Every fixture is a fresh client of one process-wide limiter. Without a
// reset, the whole file's MCP writes as alice share a single minute's write
// budget, and whichever test runs past it is refused as RATE_LIMITED.
beforeEach(() => clearRateLimitShadows());

async function fixture(opts: {
  current?: unknown[];
  projected: unknown[];
  readOnly?: boolean;
  /** Files' text as they stand; any other path not starting `n` reads "; content". */
  files?: Record<string, string>;
  /** Extra paths treated as absent even if they do not start with `n`. */
  missing?: string[];
  /** The accounts the ledger opens. */
  accounts?: string[];
  /**
   * The files the ledger loads. When a function, computes the projected loaded
   * closure for `files` (empty `files` is the current closure before the write).
   * When omitted, every existing and newly written non-deleted file counts as loaded.
   */
  loaded?:
    | string[]
    | ((files: { path: string; content: string | null }[]) => string[]);
}) {
  const identity: Identity = opts.readOnly
    ? { ...writer, scopes: new Set(["ledger.read"]) }
    : writer;
  const changeLedgerFiles = jest.fn(async () => ({
    data: { success: true, data: {} },
  }));
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const resolveLoaded = (
    files: { path: string; content: string | null }[],
  ): string[] => {
    if (typeof opts.loaded === "function") return opts.loaded(files);
    if (opts.loaded) {
      return opts.loaded.filter(
        (path) =>
          !files.some((file) => file.path === path && file.content === null),
      );
    }
    const paths = new Set(Object.keys(opts.files ?? {}));
    for (const file of files) {
      if (file.content === null) paths.delete(file.path);
      else paths.add(file.path);
    }
    return [...paths];
  };
  const loadedBefore = resolveLoaded([]);
  const loadedBeforeSet = new Set(loadedBefore);
  const loadedFileEntries = Object.entries(opts.files ?? {}).filter(([path]) =>
    opts.loaded ? loadedBeforeSet.has(path) : true,
  );
  // The ledger's opens, as the journal answers them: each `open` line in the
  // loaded files with its currencies and place, then any other account the
  // ledger has as a plugin's open, which names none (w1/444).
  const fileOpens = loadedFileEntries.flatMap(([path, text]) =>
    text.split("\n").flatMap((line, index) => {
      const open = /^\d{4}-\d{2}-\d{2} open (\S+)(.*)$/.exec(line);
      if (!open) return [];
      const currencies = open[2].split(/[\s,]+/).filter(Boolean);
      return [
        {
          directive_type: "Open",
          account: open[1],
          currencies: currencies.length > 0 ? currencies : null,
          source: { path, lineno: index + 1 },
        },
      ];
    }),
  );
  const opens = [
    ...fileOpens,
    ...(opts.accounts ?? [])
      .filter((account) => !fileOpens.some((open) => open.account === account))
      .map((account) => ({
        directive_type: "Open",
        account,
        currencies: null,
        source: null,
      })),
  ];
  // The ledger's closes, each `close` line in the loaded files at its place (w1/468).
  const closes = loadedFileEntries.flatMap(([path, text]) =>
    text.split("\n").flatMap((line, index) => {
      const close = /^(\d{4}-\d{2}-\d{2}) close (\S+)/.exec(line);
      return close
        ? [
            {
              directive_type: "Close",
              account: close[2],
              date: close[1],
              source: { path, lineno: index + 1 },
            },
          ]
        : [];
    }),
  );
  const getProjectedSourceFiles = jest.fn(
    async (
      _owner: string,
      _name: string,
      { files }: { files: { path: string; content: string | null }[] },
    ) => ({
      data: {
        success: true,
        data: resolveLoaded(
          files.map((file) => ({
            path: file.path,
            content:
              file.content === null
                ? null
                : Buffer.from(file.content, "base64").toString("utf-8"),
          })),
        ),
      },
    }),
  );
  const favaClients = {
    getPublicApiClient: async () => ({
      journal: {
        getJournal: async (
          _owner: string,
          _name: string,
          query?: { directive_types?: string[] },
        ) => {
          const items = query?.directive_types?.includes("Close")
            ? closes
            : opens;
          return {
            data: { success: true, data: { items, total: items.length } },
          };
        },
      },
      reports: {
        checkProjectedErrors: async () => ({
          data: { success: true, data: opts.projected },
        }),
        getLedgerAccounts: async () => ({
          data: {
            success: true,
            data: Object.fromEntries(
              (opts.accounts ?? []).map((account) => [account, {}]),
            ),
          },
        }),
        getProjectedSourceFiles,
      },
      ledgers: {
        changeLedgerFiles,
        getLedgerFilesContent: async (
          _owner: string,
          _name: string,
          { files }: { files: string[] },
        ) => ({
          data: {
            success: true,
            data: files
              .filter(
                (path) =>
                  Object.hasOwn(opts.files ?? {}, path) ||
                  (!path.startsWith("n") && !opts.missing?.includes(path)),
              )
              .map((path) =>
                path === "FY2026"
                  ? {
                      path,
                      name: path,
                      type: "dir",
                      sha: shaOf(path),
                      content: null,
                    }
                  : {
                      path,
                      name: path,
                      type: "file",
                      sha: shaOf(path),
                      content: opts.files?.[path] ?? "; content\n",
                    },
              ),
          },
        }),
        getLedgerDirContent: async () => ({
          data: { success: true, data: [] },
        }),
      },
    }),
  } as never;
  const services = {
    ledgerData: {
      getErrors: jest.fn().mockResolvedValue(opts.current ?? []),
      getSourceFiles: jest.fn().mockResolvedValue(loadedBefore),
    },
    ledgerRepo: new LedgerRepoService(favaClients, authorization),
    ledgerAccount: new LedgerAccountService(favaClients, authorization),
  };
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "file-write-gate", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const url = (path: string) =>
    `${rest.url}/api-gateway/v1/ledgers/alice/main/files/${path}`;
  const send = (method: string, path: string, body: object) =>
    fetch(url(path), {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return {
    changeLedgerFiles,
    getProjectedSourceFiles,
    send,
    put: (body: object) =>
      send("PUT", "new.bean", { content: "; x\n", message: "m", ...body }),
    del: (body: object) =>
      send("DELETE", "old.bean", {
        sha: shaOf("old.bean"),
        message: "m",
        ...body,
      }),
    mcp: (name: string, args: object) =>
      client.callTool({ name, arguments: { description: "tidy", ...args } }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

async function withFixture(
  opts: Parameters<typeof fixture>[0],
  run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>,
) {
  const f = await fixture(opts);
  try {
    await run(f);
  } finally {
    await f.close();
  }
}

describe("file writes refuse new bean-check errors on every surface", () => {
  it("refuses a REST PUT and DELETE commit", () =>
    withFixture({ projected: [NEW_ERROR] }, async (f) => {
      for (const response of [await f.put({}), await f.del({})]) {
        expect(response.status).toBe(400);
        const body = (await response.json()) as any;
        expect(body.error.code).toBe("VALIDATION_FAILED");
        expect(JSON.stringify(body)).toContain("Assets:Chekcing");
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  // w23-routine/219: a preview reports the would-be errors instead of refusing.
  it("previews a REST PUT and DELETE dryRun as invalid, committing nothing", () =>
    withFixture({ projected: [NEW_ERROR] }, async (f) => {
      for (const response of [
        await f.put({ dryRun: true }),
        await f.del({ dryRun: true }),
      ]) {
        expect(response.status).toBe(200);
        const body = (await response.json()) as any;
        expect(body).toMatchObject({ dryRun: true, valid: false });
        expect(body.newErrors.length).toBeGreaterThan(0);
        expect(JSON.stringify(body.newErrors)).toContain("Assets:Chekcing");
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  const mcpCalls = [
    ["createLedgerFiles", { files: [{ path: "n.bean", content: "x" }] }],
    [
      "updateLedgerFiles",
      { files: [{ path: "a.bean", content: "x", sha: shaOf("a.bean") }] },
    ],
    [
      "deleteLedgerFiles",
      { files: [{ path: "a.bean", sha: shaOf("a.bean") }] },
    ],
  ] as const;

  it("refuses the MCP create, update and delete tools on commit", () =>
    withFixture({ projected: [NEW_ERROR] }, async (f) => {
      for (const [name, args] of mcpCalls) {
        const result = await f.mcp(name, { ...args, dry_run: false });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { code: "VALIDATION_FAILED" },
        });
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("previews the MCP create, update and delete tools as invalid on dry_run", () =>
    withFixture({ projected: [NEW_ERROR] }, async (f) => {
      for (const [name, args] of mcpCalls) {
        const result = await f.mcp(name, { ...args, dry_run: true });
        expect(result.isError).toBeFalsy();
        const body = result.structuredContent as any;
        expect(body.ok).toBe(true);
        expect(body.result.dry_run).toBe(true);
        expect(body.result.validation.valid).toBe(false);
        expect(JSON.stringify(body.result.validation.newErrors)).toContain(
          "Assets:Chekcing",
        );
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("commits deliberately with allowInvalid / allow_invalid", () =>
    withFixture({ projected: [NEW_ERROR] }, async (f) => {
      expect((await f.put({ allowInvalid: true })).status).toBe(200);
      expect((await f.del({ allow_invalid: true })).status).toBe(200);
      const result = await f.mcp("createLedgerFiles", {
        files: [{ path: "n.bean", content: "x" }],
        allow_invalid: true,
      });
      expect(result.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(3);
    }));

  it("lets a dryRun with allowInvalid preview without committing", () =>
    withFixture({ projected: [NEW_ERROR] }, async (f) => {
      const response = await f.put({ dryRun: true, allowInvalid: true });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ dryRun: true });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("never blocks on errors the ledger already had", () =>
    withFixture({ current: [NEW_ERROR], projected: [NEW_ERROR] }, async (f) => {
      expect((await f.put({})).status).toBe(200);
      expect((await f.del({})).status).toBe(200);
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
    }));
});

describe("a read-only credential is refused FORBIDDEN before any file lookup", () => {
  it("refuses a missing-file delete and update and a non-matching edit, REST and MCP", () =>
    withFixture({ projected: [], readOnly: true }, async (f) => {
      const calls = [
        ["deleteLedgerFiles", { files: [{ path: "nope.bean" }] }],
        [
          "updateLedgerFiles",
          { files: [{ path: "nope.bean", content: "x", sha: "s" }] },
        ],
        [
          "updateLedgerFiles",
          {
            files: [
              { path: "a.bean", old_string: "zzz-not-there", new_string: "b" },
            ],
          },
        ],
      ] as const;
      for (const [name, args] of calls) {
        for (const dry_run of [false, true]) {
          const result = await f.mcp(name, { ...args, dry_run });
          expect(result.isError).toBe(true);
          expect(result.structuredContent).toMatchObject({
            error: { code: "FORBIDDEN" },
          });
        }
      }
      const response = await f.del({ dryRun: true });
      expect(response.status).toBe(403);
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));
});

// w1/219: REST previewed an update or delete from a stale read as valid,
// and only the commit was refused; MCP refused the preview.
// w31-routine/066: malformed SHAs are refused upfront as BAD_USER_INPUT instead of
// round-tripping to Gitea and answering CONFLICT.
describe("a stale sha is refused as CONFLICT on preview and commit", () => {
  it.each([
    ["a stale 40-hex", STALE_SHA],
    ["a stale 64-hex", "c".repeat(64)],
  ])("refuses %s sha on a REST PUT and DELETE, dryRun or not", (_k, sha) =>
    withFixture({ projected: [] }, async (f) => {
      for (const dryRun of [true, false]) {
        for (const response of [
          await f.send("PUT", "a.bean", { content: "; x\n", sha, dryRun }),
          await f.send("DELETE", "a.bean", { sha, dryRun }),
        ]) {
          expect(response.status).toBe(409);
          const body = (await response.json()) as any;
          expect(body.error.code).toBe("CONFLICT");
          expect(body.error.message).toContain(
            "a.bean changed since you read it",
          );
        }
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }),
  );

  it.each(["", "   ", "not-a-sha", "A".repeat(40)])(
    "refuses malformed sha=%j as 400 BAD_USER_INPUT on REST PUT and DELETE, dryRun or not",
    (sha) =>
      withFixture({ projected: [] }, async (f) => {
        for (const dryRun of [true, false]) {
          for (const response of [
            await f.send("PUT", "a.bean", { content: "; x\n", sha, dryRun }),
            await f.send("DELETE", "a.bean", { sha, dryRun }),
          ]) {
            expect(response.status).toBe(400);
            const body = (await response.json()) as any;
            expect(body.error.code).toBe("BAD_USER_INPUT");
            expect(body.error.metadata?.field).toBe("sha");
          }
        }
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );

  it("refuses the same on the MCP update and delete tools", () =>
    withFixture({ projected: [] }, async (f) => {
      for (const dry_run of [true, false]) {
        for (const [name, args] of [
          [
            "updateLedgerFiles",
            { files: [{ path: "a.bean", content: "x", sha: STALE_SHA }] },
          ],
          [
            "deleteLedgerFiles",
            { files: [{ path: "a.bean", sha: STALE_SHA }] },
          ],
        ] as const) {
          const result = await f.mcp(name, { ...args, dry_run });
          expect(result.isError).toBe(true);
          expect(result.structuredContent).toMatchObject({
            error: {
              code: "CONFLICT",
              message: expect.stringContaining(
                "a.bean changed since you read it",
              ),
            },
          });
        }
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("still previews a current sha as valid", () =>
    withFixture({ projected: [] }, async (f) => {
      const response = await f.send("PUT", "a.bean", {
        content: "; x\n",
        sha: shaOf("a.bean"),
        dryRun: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        dryRun: true,
        valid: true,
      });
    }));
});

// w31-routine/075: REST DELETE with dryRun: true and no sha skipped the repository
// lookup and returned 200 OK for a nonexistent file or directory, diverging
// from dryRun: false and MCP deleteLedgerFiles.
describe("a SHA-less delete checks target existence and file type on preview (w31-routine/075)", () => {
  it("refuses deleting a nonexistent file without sha as 404 NOT_FOUND on REST dryRun and MCP dry_run", () =>
    withFixture({ projected: [] }, async (f) => {
      for (const dryRun of [true, false]) {
        const response = await f.send("DELETE", "nonexistent.bean", {
          message: "test",
          dryRun,
        });
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({
          ok: false,
          error: {
            code: "NOT_FOUND",
            message: "File with ID 'nonexistent.bean' not found",
          },
        });

        const mcpResult = await f.mcp("deleteLedgerFiles", {
          dry_run: dryRun,
          files: [{ path: "nonexistent.bean" }],
        });
        expect(mcpResult.isError).toBe(true);
        expect(mcpResult.structuredContent).toMatchObject({
          error: {
            code: "NOT_FOUND",
            message: expect.stringContaining(
              "File with ID 'nonexistent.bean' not found",
            ),
          },
        });
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  // w31-routine/410: the hint names each surface's directory listing; it named MCP's
  // and REST's in a shorthand. GraphQL's file writes take no preview and do
  // not reach this check.
  it("refuses deleting a directory without sha as 400 BAD_USER_INPUT on REST dryRun and MCP dry_run", () =>
    withFixture({ projected: [] }, async (f) => {
      for (const dryRun of [true, false]) {
        const response = await f.send("DELETE", "FY2026", {
          message: "test",
          dryRun,
        });
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            message: "FY2026 is a directory, not a file",
            metadata: { hint: DIRECTORY_NOT_FILE_HINT },
          },
        });

        const mcpResult = await f.mcp("deleteLedgerFiles", {
          dry_run: dryRun,
          files: [{ path: "FY2026" }],
        });
        expect(mcpResult.isError).toBe(true);
        expect(mcpResult.structuredContent).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(
              "FY2026 is a directory, not a file",
            ),
            hint: DIRECTORY_NOT_FILE_HINT,
          },
        });
      }
      expect(DIRECTORY_NOT_FILE_HINT).toContain(
        "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/files?dir=`",
      );
      expect(DIRECTORY_NOT_FILE_HINT).toContain(
        "MCP `listLedgerFiles` and `dir_path`",
      );
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("still previews deleting an existing file without sha as 200 OK", () =>
    withFixture({ projected: [] }, async (f) => {
      const response = await f.send("DELETE", "old.bean", {
        message: "test",
        dryRun: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        ok: true,
        path: "old.bean",
        dryRun: true,
        valid: true,
        newErrors: [],
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));
});

// w31-routine/168: bean-check never reads a `custom "budget"` account, so a file write
// committed a budget on an account the ledger never opens as "No new
// bean-check errors", while addLedgerEntries, appendLedgerText and
// updateEntrySource refused the same line.
describe("a file write that adds a budget on an unopened account is a new error", () => {
  const OPENS = [
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Food:Coffee USD",
    "2026-01-01 open Expenses:Food:Restaurants USD",
  ].join("\n");
  const MAIN = `${OPENS}\n`;
  const BUDGET = (account: string) =>
    `2026-09-01 custom "budget" ${account} "monthly" 500.00 USD`;
  const UNOPENED =
    "budget account Expenses:Food:Grocery is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries, Expenses:Food:Restaurants";
  const ledger = (files: Record<string, string> = { "main.bean": MAIN }) => ({
    projected: [],
    files,
    accounts: [
      "Expenses:Food:Groceries",
      "Expenses:Food:Coffee",
      "Expenses:Food:Restaurants",
    ],
  });
  /** The three writes the note names, each adding `line` after the file's last. */
  const writes = (line: string, file = MAIN) => ({
    edit: {
      files: [
        {
          path: "main.bean",
          old_string: OPENS.split("\n").at(-1)!,
          new_string: `${OPENS.split("\n").at(-1)}\n${line}`,
        },
      ],
    },
    whole: {
      files: [
        {
          path: "main.bean",
          content: `${file}${line}\n`,
          sha: shaOf("main.bean"),
        },
      ],
    },
    put: { content: `${file}${line}\n`, sha: shaOf("main.bean") },
  });

  it("previews updateLedgerFiles (edit and whole content) and REST PUT as invalid, naming the account and its line", () =>
    withFixture(ledger(), async (f) => {
      const { edit, whole, put } = writes(BUDGET("Expenses:Food:Grocery"));
      for (const args of [edit, whole]) {
        const result = await f.mcp("updateLedgerFiles", {
          ...args,
          dry_run: true,
        });
        expect(result.isError).toBeFalsy();
        const { validation } = (result.structuredContent as any).result;
        expect(validation).toMatchObject({
          valid: false,
          newErrors: [{ message: UNOPENED, source: "main.bean:4" }],
        });
      }
      const response = await f.send("PUT", "main.bean", {
        ...put,
        dryRun: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        dryRun: true,
        valid: false,
        newErrors: [{ message: UNOPENED, source: "main.bean:4" }],
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("refuses the commits VALIDATION_FAILED with nothing written", () =>
    withFixture(ledger(), async (f) => {
      const { edit, whole, put } = writes(BUDGET("Expenses:Food:Grocery"));
      const created = {
        files: [
          {
            path: "new-budgets.bean",
            content: `${BUDGET("Expenses:Food:Grocery")}\n`,
          },
        ],
      };
      for (const [name, args] of [
        ["updateLedgerFiles", edit],
        ["updateLedgerFiles", whole],
        ["createLedgerFiles", created],
      ] as const) {
        const result = await f.mcp(name, { ...args, dry_run: false });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(UNOPENED),
          },
        });
      }
      const response = await f.send("PUT", "main.bean", put);
      expect(response.status).toBe(400);
      const body = (await response.json()) as any;
      expect(body.error.code).toBe("VALIDATION_FAILED");
      expect(body.error.message).toContain(UNOPENED);
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("commits it with allow_invalid / allowInvalid, reporting the budget", () =>
    withFixture(ledger(), async (f) => {
      const { edit, whole, put } = writes(BUDGET("Expenses:Food:Grocery"));
      const created = {
        files: [
          {
            path: "new-budgets.bean",
            content: `${BUDGET("Expenses:Food:Grocery")}\n`,
          },
        ],
      };
      for (const [name, args, source] of [
        ["updateLedgerFiles", edit, "main.bean:4"],
        ["updateLedgerFiles", whole, "main.bean:4"],
        ["createLedgerFiles", created, "new-budgets.bean:1"],
      ] as const) {
        const result = await f.mcp(name, {
          ...args,
          dry_run: false,
          allow_invalid: true,
        });
        expect(result.isError).toBeFalsy();
        const out = (result.structuredContent as any).result;
        expect(out.validation).toMatchObject({
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [{ message: UNOPENED, source }],
        });
        expect(out.summary).toContain(
          `1 new bean-check error: ${UNOPENED} (${source})`,
        );
      }
      const response = await f.send("PUT", "main.bean", {
        ...put,
        allowInvalid: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: UNOPENED, source: "main.bean:4" }],
      });
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(4);
    }));

  it.each([
    ["a parent of opened accounts", BUDGET("Expenses:Food")],
    [
      "an account the same write opens",
      `2026-09-01 open Expenses:Food:Grocery USD\n${BUDGET("Expenses:Food:Grocery")}`,
    ],
  ])("previews a budget on %s as valid", (_kind, line) =>
    withFixture(ledger(), async (f) => {
      const { edit, whole, put } = writes(line);
      for (const args of [edit, whole]) {
        const result = await f.mcp("updateLedgerFiles", {
          ...args,
          dry_run: true,
        });
        expect(
          (result.structuredContent as any).result.validation,
        ).toMatchObject({ valid: true, newErrors: [] });
      }
      const response = await f.send("PUT", "main.bean", {
        ...put,
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: true,
        newErrors: [],
      });
    }),
  );

  // Errors the ledger already had never block: a budget the files already
  // held stays as it was, kept or moved to another file.
  it("passes a write that keeps or moves a budget the ledger already had", () => {
    const orphan = `${MAIN}${BUDGET("Expenses:Food:Grocery")}\n`;
    return withFixture(ledger({ "main.bean": orphan }), async (f) => {
      const kept = writes("; groceries are budgeted above", orphan);
      const result = await f.mcp("updateLedgerFiles", {
        ...kept.whole,
        dry_run: false,
      });
      expect(result.isError).toBeFalsy();
      const moved = await f.mcp("updateLedgerFiles", {
        files: [
          { path: "main.bean", content: MAIN, sha: shaOf("main.bean") },
          {
            path: "budgets.bean",
            content: `${BUDGET("Expenses:Food:Grocery")}\n`,
            sha: shaOf("budgets.bean"),
          },
        ],
        dry_run: false,
      });
      expect(moved.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
    });
  });

  it("reads a budget dated as Beancount also reads dates, `2026/9/1`", () =>
    withFixture(ledger(), async (f) => {
      const line =
        '2026/9/1 custom "budget" Expenses:Food:Grocery "monthly" 1 USD';
      const response = await f.send("PUT", "main.bean", {
        ...writes(line).put,
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: UNOPENED, source: "main.bean:4" }],
      });
    }));
});

// w1/444: `bea add custom` and the entry writes refuse a budget in a currency
// no open under its account allows; a file write that adds one names it at its
// line among the new errors, as it does a budget on an unopened account.
describe("a file write that adds a budget in a currency its account's open forbids is a new error", () => {
  const OPENS = [
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Food:Coffee USD",
  ].join("\n");
  const MAIN = `${OPENS}\n`;
  const BUDGET = (account: string, currency: string) =>
    `2026-09-01 custom "budget" ${account} "monthly" 500.00 ${currency}`;
  const GROCERIES =
    "Expenses:Food:Groceries is opened at main.bean:1 for USD only, so a EUR budget on Expenses:Food:Groceries would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.";
  const ledger = (files: Record<string, string> = { "main.bean": MAIN }) => ({
    projected: [],
    files,
    accounts: ["Expenses:Food:Groceries", "Expenses:Food:Coffee"],
  });
  const append = (line: string) => ({
    edit: {
      files: [
        {
          path: "main.bean",
          old_string: OPENS.split("\n").at(-1)!,
          new_string: `${OPENS.split("\n").at(-1)}\n${line}`,
        },
      ],
    },
    put: { content: `${MAIN}${line}\n`, sha: shaOf("main.bean") },
  });

  it("previews updateLedgerFiles and REST PUT as invalid, naming the open, its currencies and the budget's line", () =>
    withFixture(ledger(), async (f) => {
      const { edit, put } = append(BUDGET("Expenses:Food:Groceries", "EUR"));
      const result = await f.mcp("updateLedgerFiles", {
        ...edit,
        dry_run: true,
      });
      expect((result.structuredContent as any).result.validation).toMatchObject(
        {
          valid: false,
          newErrors: [{ message: GROCERIES, source: "main.bean:3" }],
        },
      );
      const response = await f.send("PUT", "main.bean", {
        ...put,
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: GROCERIES, source: "main.bean:3" }],
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("refuses the commits VALIDATION_FAILED with nothing written, naming every limiting open in another file", () =>
    withFixture(ledger(), async (f) => {
      const { edit, put } = append(BUDGET("Expenses:Food:Groceries", "EUR"));
      const updated = await f.mcp("updateLedgerFiles", {
        ...edit,
        dry_run: false,
      });
      expect(updated.structuredContent).toMatchObject({
        error: {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(`${GROCERIES} (main.bean:3)`),
        },
      });
      const created = await f.mcp("createLedgerFiles", {
        files: [
          {
            path: "new-budgets.bean",
            content: `${BUDGET("Expenses:Food", "EUR")}\n`,
          },
        ],
        dry_run: false,
      });
      expect(created.structuredContent).toMatchObject({
        error: {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(
            "Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:Coffee at main.bean:2 for USD; Expenses:Food:Groceries at main.bean:1 for USD), so a EUR budget on Expenses:Food would match no spending: budget reports never convert currencies. Budget in USD, or widen one of those opens. (new-budgets.bean:1)",
          ),
        },
      });
      const response = await f.send("PUT", "main.bean", put);
      expect(response.status).toBe(400);
      expect(((await response.json()) as any).error).toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining(GROCERIES),
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("commits it with allow_invalid / allowInvalid, reporting the budget", () =>
    withFixture(ledger(), async (f) => {
      const { edit, put } = append(BUDGET("Expenses:Food:Groceries", "EUR"));
      const updated = await f.mcp("updateLedgerFiles", {
        ...edit,
        dry_run: false,
        allow_invalid: true,
      });
      expect(updated.isError).toBeFalsy();
      expect((updated.structuredContent as any).result).toMatchObject({
        summary: expect.stringContaining(
          `1 new bean-check error: ${GROCERIES} (main.bean:3)`,
        ),
        validation: {
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [{ message: GROCERIES, source: "main.bean:3" }],
        },
      });
      const created = await f.mcp("createLedgerFiles", {
        files: [
          {
            path: "new-budgets.bean",
            content: `${BUDGET("Expenses:Food:Groceries", "EUR")}\n`,
          },
        ],
        dry_run: false,
        allow_invalid: true,
      });
      expect(created.isError).toBeFalsy();
      expect((created.structuredContent as any).result).toMatchObject({
        summary: expect.stringContaining(
          `1 new bean-check error: ${GROCERIES} (new-budgets.bean:1)`,
        ),
        validation: {
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [{ message: GROCERIES, source: "new-budgets.bean:1" }],
        },
      });
      const response = await f.send("PUT", "main.bean", {
        ...put,
        allowInvalid: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: GROCERIES, source: "main.bean:3" }],
      });
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(3);
    }));

  it.each([
    ["its open's own currency", BUDGET("Expenses:Food:Groceries", "USD")],
    [
      "a currency the same write opens a child for",
      `2026-09-01 open Expenses:Food:Abroad EUR\n${BUDGET("Expenses:Food", "EUR")}`,
    ],
    [
      "any currency once the same write opens a child without a list",
      `2026-09-01 open Expenses:Food:Misc\n${BUDGET("Expenses:Food", "GBP")}`,
    ],
  ])("previews a budget in %s as valid", (_kind, line) =>
    withFixture(ledger(), async (f) => {
      const response = await f.send("PUT", "main.bean", {
        ...append(line).put,
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: true,
        newErrors: [],
      });
    }),
  );

  it("reads the write's own opens, not the ones it replaces: widening the open passes", () =>
    withFixture(ledger(), async (f) => {
      const response = await f.send("PUT", "main.bean", {
        content: `${MAIN.replace("Groceries USD", "Groceries USD,EUR")}${BUDGET("Expenses:Food:Groceries", "EUR")}\n`,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: true,
        newErrors: [],
      });
    }));

  // w31-routine/276: Beancount reads `40 + 10 USD` as 50 USD and `50.00EUR` as
  // 50.00 EUR; the check read the `+` as the currency.
  const ARITHMETIC = (amount: string) =>
    `2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" ${amount}`;

  it.each(["40 + 10 USD", "600 / 12 USD"])(
    "previews and commits a budget of %s, and an edit into one, as valid (w31-routine/276)",
    (amount) => {
      const had = `${MAIN}${ARITHMETIC("50.00 USD")}\n`;
      return withFixture(ledger({ "main.bean": had }), async (f) => {
        const edit = {
          files: [
            {
              path: "main.bean",
              old_string: "50.00 USD",
              new_string: amount,
            },
          ],
        };
        const preview = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: true,
        });
        expect(
          (preview.structuredContent as any).result.validation,
        ).toMatchObject({ valid: true, newErrors: [] });
        const committed = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: false,
        });
        expect(committed.isError).toBeFalsy();
        const response = await f.send("PUT", "main.bean", {
          content: `${had}${ARITHMETIC(amount)}\n`,
          sha: shaOf("main.bean"),
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          valid: true,
          newErrors: [],
        });
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
      });
    },
  );

  it.each(["50.00EUR", "(40 + 10) EUR"])(
    "refuses a budget of %s as a EUR budget (w31-routine/276)",
    (amount) =>
      withFixture(ledger(), async (f) => {
        const { edit, put } = append(ARITHMETIC(amount));
        const updated = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: false,
        });
        expect(updated.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(`${GROCERIES} (main.bean:3)`),
          },
        });
        const response = await f.send("PUT", "main.bean", put);
        expect(response.status).toBe(400);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );

  // An error the ledger already had never blocks: the files held this budget.
  it("passes a write that keeps a budget the ledger already had", () => {
    const had = `${MAIN}${BUDGET("Expenses:Food:Groceries", "EUR")}\n`;
    return withFixture(ledger({ "main.bean": had }), async (f) => {
      const response = await f.send("PUT", "main.bean", {
        content: `${had}; still budgeted above\n`,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: true,
        newErrors: [],
      });
    });
  });
});

// w1/468: `bea add custom` and the entry writes refuse a budget dated on or
// after the close of its account and of every account under it (w1/467); a
// file write that adds one names it at its line among the new errors, as it
// does a budget on an unopened account.
describe("a file write that adds a budget on an account closed by its date is a new error", () => {
  const ACCOUNTS = [
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Rent USD",
    "2026-03-31 close Expenses:Rent",
  ].join("\n");
  const MAIN = `${ACCOUNTS}\n`;
  const BUDGET = (account: string, day: string) =>
    `${day} custom "budget" ${account} "monthly" 1500.00 USD`;
  const RENT = (day: string) =>
    `budget account Expenses:Rent is closed on 2026-03-31 at main.bean:3, on or before the budget's date ${day}, so a budget report would match no spending to it: Beancount refuses every posting to a closed account. Budget an account still open on ${day} (nearest open: Expenses:Food:Groceries), or open a new one first.`;
  const ledger = (files: Record<string, string> = { "main.bean": MAIN }) => ({
    projected: [],
    files,
    accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
  });
  const append = (line: string) => ({
    edit: {
      files: [
        {
          path: "main.bean",
          old_string: ACCOUNTS.split("\n").at(-1)!,
          new_string: `${ACCOUNTS.split("\n").at(-1)}\n${line}`,
        },
      ],
    },
    put: { content: `${MAIN}${line}\n`, sha: shaOf("main.bean") },
  });

  it.each(["2026-04-01", "2026-03-31"])(
    "previews updateLedgerFiles and REST PUT of one dated %s as invalid, naming the close and the budget's line",
    (day) =>
      withFixture(ledger(), async (f) => {
        const { edit, put } = append(BUDGET("Expenses:Rent", day));
        const result = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: true,
        });
        expect(
          (result.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [{ message: RENT(day), source: "main.bean:4" }],
        });
        const response = await f.send("PUT", "main.bean", {
          ...put,
          dryRun: true,
        });
        expect(await response.json()).toMatchObject({
          valid: false,
          newErrors: [{ message: RENT(day), source: "main.bean:4" }],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );

  it("refuses the commits VALIDATION_FAILED with nothing written, naming a close in another file", () =>
    withFixture(ledger(), async (f) => {
      const { edit, put } = append(BUDGET("Expenses:Rent", "2026-04-01"));
      const updated = await f.mcp("updateLedgerFiles", {
        ...edit,
        dry_run: false,
      });
      expect(updated.structuredContent).toMatchObject({
        error: {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(
            `${RENT("2026-04-01")} (main.bean:4)`,
          ),
        },
      });
      const created = await f.mcp("createLedgerFiles", {
        files: [
          {
            path: "new-budgets.bean",
            content: `${BUDGET("Expenses:Rent", "2026-05-01")}\n`,
          },
        ],
        dry_run: false,
      });
      expect(created.structuredContent).toMatchObject({
        error: {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(
            `${RENT("2026-05-01")} (new-budgets.bean:1)`,
          ),
        },
      });
      const response = await f.send("PUT", "main.bean", put);
      expect(response.status).toBe(400);
      expect(((await response.json()) as any).error).toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining(RENT("2026-04-01")),
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("commits it with allow_invalid / allowInvalid, reporting the budget", () =>
    withFixture(ledger(), async (f) => {
      const { edit, put } = append(BUDGET("Expenses:Rent", "2026-04-01"));
      const updated = await f.mcp("updateLedgerFiles", {
        ...edit,
        allow_invalid: true,
        dry_run: false,
      });
      expect(updated.isError).toBeFalsy();
      expect((updated.structuredContent as any).result).toMatchObject({
        summary: expect.stringContaining(
          `1 new bean-check error: ${RENT("2026-04-01")} (main.bean:4)`,
        ),
        validation: {
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [{ message: RENT("2026-04-01"), source: "main.bean:4" }],
        },
      });
      const created = await f.mcp("createLedgerFiles", {
        files: [
          {
            path: "new-budgets.bean",
            content: `${BUDGET("Expenses:Rent", "2026-05-01")}\n`,
          },
        ],
        allow_invalid: true,
        dry_run: false,
      });
      expect(created.isError).toBeFalsy();
      expect((created.structuredContent as any).result).toMatchObject({
        summary: expect.stringContaining(
          `1 new bean-check error: ${RENT("2026-05-01")} (new-budgets.bean:1)`,
        ),
        validation: {
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            { message: RENT("2026-05-01"), source: "new-budgets.bean:1" },
          ],
        },
      });
      const response = await f.send("PUT", "main.bean", {
        ...put,
        allowInvalid: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: RENT("2026-04-01"), source: "main.bean:4" }],
      });
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(3);
    }));

  it.each([
    ["one dated before the close", BUDGET("Expenses:Rent", "2026-03-30")],
    [
      "a parent with an account under it still open",
      BUDGET("Expenses", "2026-04-01"),
    ],
  ])("previews %s as valid", (_kind, line) =>
    withFixture(ledger(), async (f) => {
      const response = await f.send("PUT", "main.bean", {
        ...append(line).put,
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: true,
        newErrors: [],
      });
    }),
  );

  it("reads the write's own closes, not the ones it replaces", () =>
    withFixture(ledger(), async (f) => {
      // Dropping the close reopens the account: the budget matches again.
      const reopened = await f.send("PUT", "main.bean", {
        content: `${MAIN.replace("2026-03-31 close Expenses:Rent\n", "")}${BUDGET("Expenses:Rent", "2026-04-01")}\n`,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(await reopened.json()).toMatchObject({
        valid: true,
        newErrors: [],
      });
      // Closing Groceries in the same write leaves nothing open under Food.
      const closed = await f.send("PUT", "main.bean", {
        content: `${MAIN}2026-03-31 close Expenses:Food:Groceries\n${BUDGET("Expenses:Food", "2026-04-01")}\n`,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(await closed.json()).toMatchObject({
        valid: false,
        newErrors: [
          {
            message: expect.stringContaining(
              "Every account opened at or under Expenses:Food is closed on or before the budget's date 2026-04-01 (Expenses:Food:Groceries on 2026-03-31 at main.bean:4)",
            ),
            source: "main.bean:5",
          },
        ],
      });
    }));

  // An error the ledger already had never blocks: the files held this budget.
  it("passes a write that keeps a budget the ledger already had, and refuses moving its date past the close", () => {
    const had = `${MAIN}${BUDGET("Expenses:Rent", "2026-04-01")}\n`;
    return withFixture(ledger({ "main.bean": had }), async (f) => {
      const kept = await f.send("PUT", "main.bean", {
        content: `${had}; still budgeted above\n`,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(await kept.json()).toMatchObject({ valid: true, newErrors: [] });
      const moved = await f.send("PUT", "main.bean", {
        content: had.replace("2026-04-01 custom", "2026-05-01 custom"),
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(await moved.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: RENT("2026-05-01"), source: "main.bean:4" }],
      });
    });
  });
});

// w31-routine/169: the reverse of w31-routine/168. A write or delete that drops an account's
// only `open` while a budget on it stays in another file committed with
// "No new bean-check errors", leaving a budget that matches nothing.
describe("a file write that drops the only open of a budget's account is a new error", () => {
  const GROCERIES = "2026-01-01 open Expenses:Food:Groceries USD";
  const OTHERS = [
    "2026-01-01 open Expenses:Food:Coffee USD",
    "2026-01-01 open Expenses:Food:Restaurants USD",
  ].join("\n");
  const MAIN = `${GROCERIES}\n${OTHERS}\n`;
  const BUDGET = (account: string) =>
    `2026-09-01 custom "budget" ${account} "monthly" 500.00 USD`;
  const ORPHANED =
    "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Restaurants";
  const ACCOUNTS = [
    "Expenses:Food:Groceries",
    "Expenses:Food:Coffee",
    "Expenses:Food:Restaurants",
  ];
  /** main.bean opens the accounts; budgets.bean budgets groceries on line 2. */
  const ledger = (files: Record<string, string> = {}) => {
    const all = {
      "main.bean": MAIN,
      "budgets.bean": `* Budgets\n${BUDGET("Expenses:Food:Groceries")}\n`,
      ...files,
    };
    return {
      projected: [],
      files: all,
      accounts: ACCOUNTS,
      loaded: Object.keys(all),
    };
  };
  /** The writes that drop the groceries `open` from main.bean. */
  const drop = {
    edit: {
      files: [
        { path: "main.bean", old_string: `${GROCERIES}\n`, new_string: "" },
      ],
    },
    whole: {
      files: [
        { path: "main.bean", content: `${OTHERS}\n`, sha: shaOf("main.bean") },
      ],
    },
    put: { content: `${OTHERS}\n`, sha: shaOf("main.bean") },
  };
  /** The same `open` in a file of its own, which the deletes remove. */
  const split = () =>
    ledger({ "main.bean": `${OTHERS}\n`, "opens.bean": `${GROCERIES}\n` });
  const AT_BUDGET = { message: ORPHANED, source: "budgets.bean:2" };

  it("previews the edit, the whole write, the deletes and REST PUT/DELETE as invalid, naming the budget's line", async () => {
    await withFixture(ledger(), async (f) => {
      for (const args of [drop.edit, drop.whole]) {
        const result = await f.mcp("updateLedgerFiles", {
          ...args,
          dry_run: true,
        });
        expect(result.isError).toBeFalsy();
        expect(
          (result.structuredContent as any).result.validation,
        ).toMatchObject({ valid: false, newErrors: [AT_BUDGET] });
      }
      const response = await f.send("PUT", "main.bean", {
        ...drop.put,
        dryRun: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        dryRun: true,
        valid: false,
        newErrors: [AT_BUDGET],
      });
    });
    await withFixture(split(), async (f) => {
      const result = await f.mcp("deleteLedgerFiles", {
        files: [{ path: "opens.bean", sha: shaOf("opens.bean") }],
        dry_run: true,
      });
      expect(result.isError).toBeFalsy();
      expect((result.structuredContent as any).result.validation).toMatchObject(
        { valid: false, newErrors: [AT_BUDGET] },
      );
      const response = await f.send("DELETE", "opens.bean", {
        sha: shaOf("opens.bean"),
        message: "m",
        dryRun: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        dryRun: true,
        valid: false,
        newErrors: [AT_BUDGET],
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    });
  });

  it("refuses every commit VALIDATION_FAILED with nothing written", async () => {
    const refused = (structured: unknown) =>
      expect(structured).toMatchObject({
        error: {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(`${ORPHANED} (budgets.bean:2)`),
        },
      });
    await withFixture(ledger(), async (f) => {
      for (const args of [drop.edit, drop.whole]) {
        const result = await f.mcp("updateLedgerFiles", {
          ...args,
          dry_run: false,
        });
        expect(result.isError).toBe(true);
        refused(result.structuredContent);
      }
      const response = await f.send("PUT", "main.bean", drop.put);
      expect(response.status).toBe(400);
      refused(await response.json());
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    });
    await withFixture(split(), async (f) => {
      const result = await f.mcp("deleteLedgerFiles", {
        files: [{ path: "opens.bean", sha: shaOf("opens.bean") }],
        dry_run: false,
      });
      expect(result.isError).toBe(true);
      refused(result.structuredContent);
      const response = await f.send("DELETE", "opens.bean", {
        sha: shaOf("opens.bean"),
        message: "m",
      });
      expect(response.status).toBe(400);
      refused(await response.json());
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    });
  });

  it("commits it with allow_invalid / allowInvalid, reporting the budget", async () => {
    await withFixture(ledger(), async (f) => {
      for (const args of [drop.edit, drop.whole]) {
        const result = await f.mcp("updateLedgerFiles", {
          ...args,
          dry_run: false,
          allow_invalid: true,
        });
        expect(result.isError).toBeFalsy();
        expect((result.structuredContent as any).result).toMatchObject({
          summary: expect.stringContaining(
            `1 new bean-check error: ${ORPHANED} (budgets.bean:2)`,
          ),
          validation: {
            valid: false,
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [AT_BUDGET],
          },
        });
      }
      const response = await f.send("PUT", "main.bean", {
        ...drop.put,
        allowInvalid: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [AT_BUDGET],
      });
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(3);
    });
    await withFixture(split(), async (f) => {
      const result = await f.mcp("deleteLedgerFiles", {
        files: [{ path: "opens.bean", sha: shaOf("opens.bean") }],
        dry_run: false,
        allow_invalid: true,
      });
      expect(result.isError).toBeFalsy();
      expect((result.structuredContent as any).result).toMatchObject({
        summary: expect.stringContaining(
          `1 new bean-check error: ${ORPHANED} (budgets.bean:2)`,
        ),
        validation: {
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [AT_BUDGET],
        },
      });
      const response = await f.send("DELETE", "opens.bean", {
        sha: shaOf("opens.bean"),
        message: "m",
        allowInvalid: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [AT_BUDGET],
      });
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
    });
  });

  // The line a preview names is the one the file holds now, before the edit
  // moves it; a whole write and a committed allow_invalid edit name the line
  // the budget lands on once written (docs/mcp.md).
  it("names a budget in the file the write edits at its line as it stands, and at its written line on allow_invalid commit", () =>
    withFixture(
      ledger({
        "main.bean": `${MAIN}${BUDGET("Expenses:Food:Groceries")}\n`,
        "budgets.bean": "; none\n",
      }),
      async (f) => {
        const edited = await f.mcp("updateLedgerFiles", {
          ...drop.edit,
          dry_run: true,
        });
        expect(
          (edited.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [{ message: ORPHANED, source: "main.bean:4" }],
        });
        const committed = await f.mcp("updateLedgerFiles", {
          ...drop.edit,
          dry_run: false,
          allow_invalid: true,
        });
        expect(committed.isError).toBeFalsy();
        expect((committed.structuredContent as any).result).toMatchObject({
          summary: expect.stringContaining(
            `1 new bean-check error: ${ORPHANED} (main.bean:3)`,
          ),
          validation: {
            valid: false,
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [{ message: ORPHANED, source: "main.bean:3" }],
          },
        });
        const response = await f.send("PUT", "main.bean", {
          content: `${OTHERS}\n${BUDGET("Expenses:Food:Groceries")}\n`,
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(await response.json()).toMatchObject({
          valid: false,
          newErrors: [{ message: ORPHANED, source: "main.bean:3" }],
        });
      },
    ));

  it("refuses dropping the last open under a budgeted parent", () =>
    withFixture(
      ledger({ "budgets.bean": `${BUDGET("Expenses:Food")}\n` }),
      async (f) => {
        const response = await f.send("PUT", "main.bean", {
          content: "; nothing opened\n",
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(await response.json()).toMatchObject({
          valid: false,
          newErrors: [
            {
              message:
                "budget account Expenses:Food is not opened in this ledger, nor is any account under it",
              source: "budgets.bean:1",
            },
          ],
        });
      },
    ));

  it.each([
    [
      "the same write opens the account in another file",
      ledger({ "opens.bean": "; opens\n" }),
      {
        files: [
          ...drop.whole.files,
          {
            path: "opens.bean",
            content: `${GROCERIES}\n`,
            sha: shaOf("opens.bean"),
          },
        ],
      },
    ],
    [
      "another loaded file still opens it",
      ledger({ "more-opens.bean": `${GROCERIES}\n` }),
      drop.whole,
    ],
    [
      "the same write drops the budget too",
      ledger(),
      {
        files: [
          ...drop.whole.files,
          {
            path: "budgets.bean",
            content: "* Budgets\n",
            sha: shaOf("budgets.bean"),
          },
        ],
      },
    ],
    [
      "the budget is on a parent another opened account is under",
      ledger({ "budgets.bean": `${BUDGET("Expenses:Food")}\n` }),
      drop.whole,
    ],
    [
      "no budget names the account",
      ledger({ "budgets.bean": `${BUDGET("Expenses:Food:Coffee")}\n` }),
      drop.whole,
    ],
    // An orphan the ledger already had is an error it already had.
    [
      "the only orphaned budget was orphaned before",
      ledger({
        "budgets.bean": `${BUDGET("Expenses:Food:Grocery")}\n`,
      }),
      drop.whole,
    ],
  ])("commits the write when %s", (_kind, opts, args) =>
    withFixture(opts, async (f) => {
      const result = await f.mcp("updateLedgerFiles", {
        ...args,
        dry_run: false,
      });
      expect(result.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
    }),
  );

  it("refuses a budget the write adds on an account the same write unopens", () =>
    withFixture(ledger({ "budgets.bean": "; none\n" }), async (f) => {
      const response = await f.send("PUT", "main.bean", {
        content: `${OTHERS}\n${BUDGET("Expenses:Food:Groceries")}\n`,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(await response.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: ORPHANED, source: "main.bean:3" }],
      });
    }));

  // w31-routine/450: Fava 1.31 reads a quoted first value as the budget's
  // account, so dropping the only open under it orphans the budget too.
  it("names a budget whose account is quoted", () =>
    withFixture(
      ledger({
        "budgets.bean": `* Budgets\n${BUDGET('"Expenses:Food:Groceries"')}\n`,
      }),
      async (f) => {
        const response = await f.send("PUT", "main.bean", {
          ...drop.put,
          dryRun: true,
        });
        expect(await response.json()).toMatchObject({
          valid: false,
          newErrors: [AT_BUDGET],
        });
      },
    ));
});

// w31-routine/450: Fava 1.31 reads a quoted first value as the budget's
// account (`tuple[str, str, Amount]`), so a file write that adds
// `custom "budget" "Expenses:Fod" …` is judged as its unquoted twin is.
describe("a file write that adds a budget with its account quoted is judged by that account", () => {
  const OPENS = [
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Food:Coffee USD",
  ].join("\n");
  const MAIN = `${OPENS}\n`;
  const QUOTED = (account: string, currency = "USD") =>
    `2026-09-01 custom "budget" "${account}" "monthly" 500.00 ${currency}`;
  const ledger = () => ({
    projected: [],
    files: { "main.bean": MAIN },
    accounts: ["Expenses:Food:Groceries", "Expenses:Food:Coffee"],
  });
  const append = (line: string) => ({
    edit: {
      files: [
        {
          path: "main.bean",
          old_string: OPENS.split("\n").at(-1)!,
          new_string: `${OPENS.split("\n").at(-1)}\n${line}`,
        },
      ],
    },
    put: { content: `${MAIN}${line}\n`, sha: shaOf("main.bean") },
  });
  const cases = [
    [
      "an unopened account",
      QUOTED("Expenses:Fod"),
      "budget account Expenses:Fod is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
    ],
    [
      "a currency its open forbids",
      QUOTED("Expenses:Food:Groceries", "EUR"),
      "Expenses:Food:Groceries is opened at main.bean:1 for USD only, so a EUR budget on Expenses:Food:Groceries would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
    ],
  ] as const;

  it.each(cases)(
    "previews one on %s as invalid at its line, and refuses the commits VALIDATION_FAILED",
    (_case, line, message) =>
      withFixture(ledger(), async (f) => {
        const { edit, put } = append(line);
        const preview = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: true,
        });
        expect(
          (preview.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [{ message, source: "main.bean:3" }],
        });
        const updated = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: false,
        });
        expect(updated.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(message),
          },
        });
        const response = await f.send("PUT", "main.bean", put);
        expect(response.status).toBe(400);
        expect(((await response.json()) as any).error).toMatchObject({
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(message),
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );

  it("commits one on an opened account in its open's currency", () =>
    withFixture(ledger(), async (f) => {
      const response = await f.send(
        "PUT",
        "main.bean",
        append(QUOTED("Expenses:Food:Groceries")).put,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        valid: true,
        newErrors: [],
      });
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
    }));
});

// w31-routine/549: unopenedBudgets scanned unloaded and non-Beancount overlay
// files, refusing README.md / unincluded .bean writes and letting open/close
// lines in unloaded files mask or falsely block budgets in loaded files.
describe("unloaded files do not participate in budget gating (w31-routine/549)", () => {
  const MAIN = [
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Rent USD",
    "2026-03-31 close Expenses:Rent",
    "",
  ].join("\n");
  const BUDGET = (account: string, currency = "USD", day = "2026-09-01") =>
    `${day} custom "budget" ${account} "monthly" 100.00 ${currency}`;

  it.each([
    [
      "README.md with an unopened budget",
      "README.md",
      `# Notes\n${BUDGET("Expenses:NeverOpened")}\n`,
      false,
    ],
    [
      "README.md with a currency-mismatched budget",
      "README.md",
      `# Notes\n${BUDGET("Expenses:Food:Groceries", "EUR")}\n`,
      false,
    ],
    [
      "README.md with a closed-account budget",
      "README.md",
      `# Notes\n${BUDGET("Expenses:Rent", "USD", "2026-04-01")}\n`,
      false,
    ],
    [
      "an unincluded .bean file with an unopened budget",
      "qa-unloaded.bean",
      `${BUDGET("Expenses:NeverOpened")}\n`,
      true,
    ],
  ])(
    "allows creating and updating %s on MCP and REST (dry_run and commit)",
    async (_label, path, content, expectNotLoaded) => {
      // Creating the unloaded file
      await withFixture(
        {
          projected: [],
          files: { "main.bean": MAIN },
          missing: [path],
          accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
          loaded: ["main.bean"],
        },
        async (f) => {
          for (const dryRun of [true, false]) {
            const mcp = await f.mcp("createLedgerFiles", {
              files: [{ path, content }],
              dry_run: dryRun,
            });
            expect(mcp.isError).toBeFalsy();
            const out = (mcp.structuredContent as any).result;
            expect(out.validation).toMatchObject({
              valid: true,
              errorsBefore: 0,
              errorsAfter: 0,
              newErrors: [],
            });
            expect(out.summary).toContain("No new bean-check errors.");
            if (expectNotLoaded) {
              expect(out.notLoaded).toEqual([path]);
              expect(out.summary).toContain(
                `${path} is not included by any loaded file`,
              );
            } else {
              expect(out.notLoaded).toBeUndefined();
            }

            const rest = await f.send("PUT", path, {
              content,
              message: "add notes",
              dryRun,
            });
            expect(rest.status).toBe(200);
            const body = (await rest.json()) as any;
            expect(body).toMatchObject({
              ok: true,
              valid: true,
              newErrors: [],
            });
            if (expectNotLoaded) expect(body.notLoaded).toEqual([path]);
            else expect(body.notLoaded).toBeUndefined();
          }
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
        },
      );

      // Updating the unloaded file
      await withFixture(
        {
          projected: [],
          files: { "main.bean": MAIN, [path]: "; before\n" },
          accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
          loaded: ["main.bean"],
        },
        async (f) => {
          for (const dryRun of [true, false]) {
            const mcp = await f.mcp("updateLedgerFiles", {
              files: [{ path, content, sha: shaOf(path) }],
              dry_run: dryRun,
            });
            expect(mcp.isError).toBeFalsy();
            expect(
              (mcp.structuredContent as any).result.validation,
            ).toMatchObject({ valid: true, newErrors: [] });

            const rest = await f.send("PUT", path, {
              content,
              sha: shaOf(path),
              message: "update notes",
              dryRun,
            });
            expect(rest.status).toBe(200);
            expect(await rest.json()).toMatchObject({
              ok: true,
              valid: true,
              newErrors: [],
            });
          }
          expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
        },
      );
    },
  );

  it("still refuses an unopened budget in main.bean when an unloaded file in the same batch opens it", () =>
    withFixture(
      {
        projected: [],
        files: { "main.bean": MAIN, "notes.md": "# Notes\n" },
        accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
        loaded: ["main.bean"],
      },
      async (f) => {
        const files = [
          {
            path: "main.bean",
            content: `${MAIN}${BUDGET("Expenses:NeverOpened")}\n`,
            sha: shaOf("main.bean"),
          },
          {
            path: "notes.md",
            content: "2020-01-01 open Expenses:NeverOpened USD\n",
            sha: shaOf("notes.md"),
          },
        ];
        const preview = await f.mcp("updateLedgerFiles", {
          files,
          dry_run: true,
        });
        expect(preview.isError).toBeFalsy();
        expect(
          (preview.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(
                "budget account Expenses:NeverOpened is not opened",
              ),
              source: "main.bean:4",
            },
          ],
        });

        const committed = await f.mcp("updateLedgerFiles", {
          files,
          dry_run: false,
        });
        expect(committed.isError).toBe(true);
        expect(committed.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(
              "budget account Expenses:NeverOpened is not opened",
            ),
          },
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      },
    ));

  it("passes a valid budget in main.bean when an unloaded file in the same batch contains a close for it", () =>
    withFixture(
      {
        projected: [],
        files: { "main.bean": MAIN, "notes.md": "# Notes\n" },
        accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
        loaded: ["main.bean"],
      },
      async (f) => {
        const files = [
          {
            path: "main.bean",
            content: `${MAIN}${BUDGET("Expenses:Food:Groceries")}\n`,
            sha: shaOf("main.bean"),
          },
          {
            path: "notes.md",
            content: "2020-01-01 close Expenses:Food:Groceries\n",
            sha: shaOf("notes.md"),
          },
        ];
        for (const dryRun of [true, false]) {
          const result = await f.mcp("updateLedgerFiles", {
            files,
            dry_run: dryRun,
          });
          expect(result.isError).toBeFalsy();
          expect(
            (result.structuredContent as any).result.validation,
          ).toMatchObject({ valid: true, newErrors: [] });
        }
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      },
    ));

  it("allows deleting an unloaded file containing an open without falsely orphaning a loaded budget", () =>
    withFixture(
      {
        projected: [],
        files: {
          "main.bean":
            'plugin "beancount.plugins.auto_accounts"\ninclude "budgets.bean"\n',
          "budgets.bean": `${BUDGET("Expenses:Auto")}\n`,
          "notes.md": "2020-01-01 open Expenses:Auto USD\n",
        },
        accounts: ["Expenses:Auto"],
        loaded: ["main.bean", "budgets.bean"],
      },
      async (f) => {
        for (const dryRun of [true, false]) {
          const mcp = await f.mcp("deleteLedgerFiles", {
            files: [{ path: "notes.md", sha: shaOf("notes.md") }],
            dry_run: dryRun,
          });
          expect(mcp.isError).toBeFalsy();
          expect(
            (mcp.structuredContent as any).result.validation,
          ).toMatchObject({ valid: true, newErrors: [] });

          const rest = await f.send("DELETE", "notes.md", {
            sha: shaOf("notes.md"),
            message: "delete notes",
            dryRun,
          });
          expect(rest.status).toBe(200);
          expect(await rest.json()).toMatchObject({
            ok: true,
            valid: true,
            newErrors: [],
          });
        }
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
      },
    ));

  it("refuses adding an include to an existing file that holds an unopened budget on MCP and REST", () =>
    withFixture(
      {
        projected: [],
        files: {
          "main.bean": MAIN,
          "extra-budgets.bean": `${BUDGET("Expenses:NeverOpened")}\n`,
        },
        accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
        loaded: (overlays) =>
          overlays.some(
            (o) =>
              o.path === "main.bean" &&
              o.content?.includes('include "extra-budgets.bean"'),
          )
            ? ["main.bean", "extra-budgets.bean"]
            : ["main.bean"],
      },
      async (f) => {
        const nextMain = `include "extra-budgets.bean"\n${MAIN}`;
        const mcpPreview = await f.mcp("updateLedgerFiles", {
          files: [
            { path: "main.bean", content: nextMain, sha: shaOf("main.bean") },
          ],
          dry_run: true,
        });
        expect(mcpPreview.isError).toBeFalsy();
        expect(
          (mcpPreview.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(
                "budget account Expenses:NeverOpened is not opened",
              ),
              source: "extra-budgets.bean:1",
            },
          ],
        });

        const mcpCommit = await f.mcp("updateLedgerFiles", {
          files: [
            { path: "main.bean", content: nextMain, sha: shaOf("main.bean") },
          ],
          dry_run: false,
        });
        expect(mcpCommit.isError).toBe(true);
        expect(mcpCommit.structuredContent).toMatchObject({
          error: { code: "VALIDATION_FAILED" },
        });

        const restPreview = await f.send("PUT", "main.bean", {
          content: nextMain,
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(restPreview.status).toBe(200);
        expect(await restPreview.json()).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(
                "budget account Expenses:NeverOpened is not opened",
              ),
              source: "extra-budgets.bean:1",
            },
          ],
        });

        const restCommit = await f.send("PUT", "main.bean", {
          content: nextMain,
          sha: shaOf("main.bean"),
          dryRun: false,
        });
        expect(restCommit.status).toBe(400);
        expect(((await restCommit.json()) as any).error.code).toBe(
          "VALIDATION_FAILED",
        );
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      },
    ));

  it("reuses one getProjectedSourceFiles call across budget gating and notLoaded on MCP and REST", () =>
    withFixture(
      {
        projected: [],
        files: { "main.bean": MAIN },
        missing: ["qa-unloaded.bean"],
        accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
        loaded: ["main.bean"],
      },
      async (f) => {
        const content = `${BUDGET("Expenses:NeverOpened")}\n`;
        const mcp = await f.mcp("createLedgerFiles", {
          files: [{ path: "qa-unloaded.bean", content }],
          dry_run: true,
        });
        expect(mcp.isError).toBeFalsy();
        expect(f.getProjectedSourceFiles).toHaveBeenCalledTimes(1);

        f.getProjectedSourceFiles.mockClear();
        const rest = await f.send("PUT", "qa-unloaded.bean", {
          content,
          message: "add unloaded",
          dryRun: true,
        });
        expect(rest.status).toBe(200);
        expect(f.getProjectedSourceFiles).toHaveBeenCalledTimes(1);
      },
    ));
});

// w31-routine/551: stock Beancount, rustledger and Fava require no whitespace
// adjacent to quoted strings and unescape string literals (`cunescape`), so
// file writes (`createLedgerFiles`, `updateLedgerFiles`, REST PUT) must gate
// those spellings for unopened, closed, orphaned and currency-mismatched budgets.
describe("file write budget gating handles tight spacing and escaped custom types (w31-routine/551)", () => {
  const OPENS = [
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Rent USD",
    "2026-03-31 close Expenses:Rent",
  ].join("\n");
  const MAIN = `${OPENS}\n`;
  const UNOPENED =
    "budget account Expenses:NeverOpened is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Groceries, Expenses:Rent";
  const CLOSED =
    "budget account Expenses:Rent is closed on 2026-03-31 at main.bean:3, on or before the budget's date 2026-04-01";
  const FOREIGN =
    "Expenses:Food:Groceries is opened at main.bean:1 for USD only, so a EUR budget on Expenses:Food:Groceries would match no spending";

  const ledger = (files: Record<string, string> = { "main.bean": MAIN }) => ({
    projected: [],
    files,
    accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
    loaded: Object.keys(files),
  });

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
      '2026-04-01 custom"budget" Expenses:Rent "monthly" 100.00 USD',
      CLOSED,
    ],
    [
      'currency-mismatched custom"budget"',
      '2026-02-10 custom"budget" Expenses:Food:Groceries "monthly" 100.00 EUR',
      FOREIGN,
    ],
    [
      'currency-mismatched Account"monthly"',
      '2026-02-10 custom "budget" Expenses:Food:Groceries"monthly" 100.00 EUR',
      FOREIGN,
    ],
    [
      'currency-mismatched "Account""monthly"',
      '2026-02-10 custom "budget" "Expenses:Food:Groceries""monthly" 100.00 EUR',
      FOREIGN,
    ],
    [
      'currency-mismatched "monthly"100.00 EUR',
      '2026-02-10 custom "budget" Expenses:Food:Groceries "monthly"100.00 EUR',
      FOREIGN,
    ],
  ] as const;

  it.each(invalidCases)(
    "previews and refuses %s on updateLedgerFiles, createLedgerFiles, and REST PUT",
    (_label, line, message) =>
      withFixture(ledger(), async (f) => {
        const edit = {
          files: [
            {
              path: "main.bean",
              old_string: "2026-03-31 close Expenses:Rent",
              new_string: `2026-03-31 close Expenses:Rent\n${line}`,
            },
          ],
        };
        const preview = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: true,
        });
        expect(
          (preview.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(message),
              source: "main.bean:4",
            },
          ],
        });

        const updated = await f.mcp("updateLedgerFiles", {
          ...edit,
          dry_run: false,
        });
        expect(updated.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(message),
          },
        });

        const rest = await f.send("PUT", "main.bean", {
          content: `${MAIN}${line}\n`,
          sha: shaOf("main.bean"),
        });
        expect(rest.status).toBe(400);
        expect(((await rest.json()) as any).error).toMatchObject({
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(message),
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );

  it('refuses createLedgerFiles adding a loaded file with custom"budget" on an unopened account', () =>
    withFixture(
      {
        projected: [],
        files: { "main.bean": `${MAIN}include "budgets.bean"\n` },
        missing: ["budgets.bean"],
        accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
        loaded: ["main.bean", "budgets.bean"],
      },
      async (f) => {
        const created = await f.mcp("createLedgerFiles", {
          files: [
            {
              path: "budgets.bean",
              content:
                '2026-02-10 custom"budget" Expenses:NeverOpened "monthly" 100.00 USD\n',
            },
          ],
          dry_run: false,
        });
        expect(created.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(`${UNOPENED} (budgets.bean:1)`),
          },
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      },
    ));

  it('orphans custom"budget" and custom "bud\\get" when their account\'s open is dropped', () =>
    withFixture(
      ledger({
        "main.bean": MAIN,
        "budgets.bean": [
          '2026-02-10 custom"budget" Expenses:Food:Groceries "monthly" 100.00 USD',
          String.raw`2026-02-11 custom "bud\get" Expenses:Food:Groceries "monthly" 100.00 USD`,
          "",
        ].join("\n"),
      }),
      async (f) => {
        const response = await f.send("PUT", "main.bean", {
          content:
            "2026-01-01 open Expenses:Rent USD\n2026-03-31 close Expenses:Rent\n",
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(await response.json()).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(
                "budget account Expenses:Food:Groceries is not opened",
              ),
              source: "budgets.bean:1",
            },
            {
              message: expect.stringContaining(
                "budget account Expenses:Food:Groceries is not opened",
              ),
              source: "budgets.bean:2",
            },
          ],
        });
      },
    ));

  // w31-routine/568: date-glued, indented, and recovered custom budgets, opens,
  // and closes must be gated identically across MCP and REST file writes.
  it.each([
    [
      "unopened date-glued custom",
      '2026-02-10custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
      UNOPENED,
    ],
    [
      "unopened date-glued tight custom",
      '2026-02-10custom"budget"Expenses:NeverOpened"monthly"100.00USD',
      UNOPENED,
    ],
    [
      "unopened indented custom",
      '  2026-02-10 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
      UNOPENED,
    ],
    [
      "unopened recovered custom",
      'junk 2026-02-10 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
      UNOPENED,
    ],
    [
      "closed date-glued custom",
      '2026-04-01custom "budget" Expenses:Rent "monthly" 100.00 USD',
      CLOSED,
    ],
    [
      "currency-mismatched date-glued custom",
      '2026-02-10custom "budget" Expenses:Food:Groceries "monthly" 100.00 EUR',
      FOREIGN,
    ],
  ])(
    "previews and refuses %s on updateLedgerFiles and REST PUT (w31-routine/568)",
    (_label, line, message) =>
      withFixture(ledger(), async (f) => {
        const content = `${MAIN}\n${line}\n`;
        const preview = await f.mcp("updateLedgerFiles", {
          files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
          dry_run: true,
        });
        expect(
          (preview.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(message),
              source: "main.bean:5",
            },
          ],
        });

        const rest = await f.send("PUT", "main.bean", {
          content,
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(rest.status).toBe(200);
        expect(await rest.json()).toMatchObject({
          dryRun: true,
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(message),
              source: "main.bean:5",
            },
          ],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );

  // w31-routine/576: extended zero-padded dates (`02026-12-12`, `2026-012-012`)
  // must participate in unopened-budget, extended-open, and close-date checks
  // identically across MCP (`updateLedgerFiles`, `createLedgerFiles`) and REST PUT.
  it.each([
    [
      "unopened 5-digit year budget",
      '02026-12-12 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
      UNOPENED,
    ],
    [
      "unopened 3-digit month/day budget",
      '2026-012-012 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
      UNOPENED,
    ],
    [
      "closed 5-digit year budget",
      '02026-04-01 custom "budget" Expenses:Rent "monthly" 100.00 USD',
      CLOSED,
    ],
    [
      "closed 3-digit month/day budget",
      '2026-004-001 custom "budget" Expenses:Rent "monthly" 100.00 USD',
      CLOSED,
    ],
    [
      "currency-mismatched 5-digit year budget",
      '02026-02-10 custom "budget" Expenses:Food:Groceries "monthly" 100.00 EUR',
      FOREIGN,
    ],
  ])(
    "previews and refuses %s on updateLedgerFiles and REST PUT (w31-routine/576)",
    (_label, line, message) =>
      withFixture(ledger(), async (f) => {
        const content = `${MAIN}\n${line}\n`;
        const preview = await f.mcp("updateLedgerFiles", {
          files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
          dry_run: true,
        });
        expect(
          (preview.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(message),
              source: "main.bean:5",
            },
          ],
        });

        const updated = await f.mcp("updateLedgerFiles", {
          files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
          dry_run: false,
        });
        expect(updated.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(message),
          },
        });

        const restPreview = await f.send("PUT", "main.bean", {
          content,
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(restPreview.status).toBe(200);
        expect(await restPreview.json()).toMatchObject({
          dryRun: true,
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(message),
              source: "main.bean:5",
            },
          ],
        });

        const restCommit = await f.send("PUT", "main.bean", {
          content,
          sha: shaOf("main.bean"),
        });
        expect(restCommit.status).toBe(400);
        expect(((await restCommit.json()) as any).error).toMatchObject({
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(message),
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );

  it("refuses createLedgerFiles adding a loaded file with an extended-date unopened budget (w31-routine/576)", () =>
    withFixture(
      {
        projected: [],
        files: { "main.bean": `${MAIN}include "budgets.bean"\n` },
        missing: ["budgets.bean"],
        accounts: ["Expenses:Food:Groceries", "Expenses:Rent"],
        loaded: ["main.bean", "budgets.bean"],
      },
      async (f) => {
        const created = await f.mcp("createLedgerFiles", {
          files: [
            {
              path: "budgets.bean",
              content:
                '02026-12-12 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD\n',
            },
          ],
          dry_run: false,
        });
        expect(created.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(`${UNOPENED} (budgets.bean:1)`),
          },
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      },
    ));

  it("accepts a budget opened by an extended-date open and refuses one after an extended-date close across MCP and REST (w31-routine/576)", () =>
    withFixture(ledger(), async (f) => {
      const validContent = [
        MAIN.trimEnd(),
        "02026-01-01 open Expenses:QA20261214Ext USD",
        '2026-07-01 custom "budget" Expenses:QA20261214Ext "monthly" 100.00 USD',
        "",
      ].join("\n");
      const mcpValid = await f.mcp("updateLedgerFiles", {
        files: [
          { path: "main.bean", content: validContent, sha: shaOf("main.bean") },
        ],
        dry_run: true,
      });
      expect(
        (mcpValid.structuredContent as any).result.validation,
      ).toMatchObject({ valid: true, newErrors: [] });

      const restValid = await f.send("PUT", "main.bean", {
        content: validContent,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(restValid.status).toBe(200);
      expect(await restValid.json()).toMatchObject({
        dryRun: true,
        valid: true,
        newErrors: [],
      });

      const closedContent = [
        MAIN.trimEnd(),
        "02026-06-01 close Expenses:Food:Groceries",
        '2026-07-01 custom "budget" Expenses:Food:Groceries "monthly" 100.00 USD',
        "",
      ].join("\n");
      const expectedClosed =
        "budget account Expenses:Food:Groceries is closed on 2026-06-01 at main.bean:4, on or before the budget's date 2026-07-01";
      const mcpClosed = await f.mcp("updateLedgerFiles", {
        files: [
          {
            path: "main.bean",
            content: closedContent,
            sha: shaOf("main.bean"),
          },
        ],
        dry_run: true,
      });
      expect(
        (mcpClosed.structuredContent as any).result.validation,
      ).toMatchObject({
        valid: false,
        newErrors: [
          {
            message: expect.stringContaining(expectedClosed),
            source: "main.bean:5",
          },
        ],
      });

      const restClosed = await f.send("PUT", "main.bean", {
        content: closedContent,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(restClosed.status).toBe(200);
      expect(await restClosed.json()).toMatchObject({
        dryRun: true,
        valid: false,
        newErrors: [
          {
            message: expect.stringContaining(expectedClosed),
            source: "main.bean:5",
          },
        ],
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  // w31-routine/602: syntax-recovered custom "budget", open, and close
  // directives on custom lines, double-date headers, and brace-preceded lines
  // must report budget errors in newErrors (clean dry_run / allow_invalid) and
  // refuse VALIDATION_FAILED even when a pre-existing P0012 syntax error sits
  // on the same line across MCP and REST.
  it.each([
    [
      "custom line missing type string",
      "2026-01-01 custom",
      '2026-01-01 custom 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "custom line past refused token",
      '2026-01-01 custom "x" *',
      '2026-01-01 custom "x" * 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "double-date header",
      "2026-01-01 2026-01-02",
      '2026-01-01 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "brace-preceded note line",
      '2026-01-01 note Assets:Cash "ok" {',
      '2026-01-01 note Assets:Cash "ok" { 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
  ])(
    "reports unopened budget on clean and pre-existing-P0012 %s across MCP and REST (w31-routine/602)",
    async (_label, preExistingLine, line) => {
      // 1) Clean ledger: dry_run: true and allow_invalid: true include the
      //    unopened budget error alongside the syntax error in newErrors.
      const syntaxError = {
        message: "syntax error (P0012)",
        source: { filename: "main.bean", lineno: 4 },
      };
      await withFixture(
        { ...ledger(), current: [], projected: [syntaxError] },
        async (f) => {
          const content = `${MAIN}${line}\n`;
          const mcpPreview = await f.mcp("updateLedgerFiles", {
            files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
            dry_run: true,
          });
          expect(
            (mcpPreview.structuredContent as any).result.validation,
          ).toMatchObject({
            valid: false,
            errorsBefore: 0,
            errorsAfter: 2,
            newErrors: expect.arrayContaining([
              {
                message: expect.stringContaining(UNOPENED),
                source: "main.bean:4",
              },
            ]),
          });

          const restPreview = await f.send("PUT", "main.bean", {
            content,
            sha: shaOf("main.bean"),
            dryRun: true,
          });
          expect(restPreview.status).toBe(200);
          expect(await restPreview.json()).toMatchObject({
            dryRun: true,
            valid: false,
            newErrors: expect.arrayContaining([
              {
                message: "syntax error (P0012)",
                source: "main.bean:4",
              },
              {
                message: expect.stringContaining(UNOPENED),
                source: "main.bean:4",
              },
            ]),
          });

          const mcpAllowInvalid = await f.mcp("updateLedgerFiles", {
            files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
            dry_run: false,
            allow_invalid: true,
          });
          expect(mcpAllowInvalid.isError).toBeFalsy();
          expect(
            (mcpAllowInvalid.structuredContent as any).result.validation,
          ).toMatchObject({
            valid: false,
            errorsBefore: 0,
            errorsAfter: 2,
            newErrors: expect.arrayContaining([
              {
                message: expect.stringContaining(UNOPENED),
                source: "main.bean:4",
              },
            ]),
          });

          const restAllowInvalid = await f.send("PUT", "main.bean", {
            content,
            sha: shaOf("main.bean"),
            allowInvalid: true,
          });
          expect(restAllowInvalid.status).toBe(200);
          expect(await restAllowInvalid.json()).toMatchObject({
            valid: false,
            newErrors: expect.arrayContaining([
              {
                message: "syntax error (P0012)",
                source: "main.bean:4",
              },
              {
                message: expect.stringContaining(UNOPENED),
                source: "main.bean:4",
              },
            ]),
          });
        },
      );

      // 2) Pre-existing P0012 on the same line: diffBeanCheckErrors sees 0 new
      //    syntax errors, so allow_invalid: false must still refuse
      //    VALIDATION_FAILED on both MCP updateLedgerFiles and REST PUT.
      await withFixture(
        {
          ...ledger({ "main.bean": `${MAIN}${preExistingLine}\n` }),
          current: [syntaxError],
          projected: [syntaxError],
        },
        async (f) => {
          const content = `${MAIN}${line}\n`;
          const mcpPreview = await f.mcp("updateLedgerFiles", {
            files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
            dry_run: true,
          });
          expect(
            (mcpPreview.structuredContent as any).result.validation,
          ).toMatchObject({
            valid: false,
            errorsBefore: 1,
            errorsAfter: 2,
            newErrors: [
              {
                message: expect.stringContaining(UNOPENED),
                source: "main.bean:4",
              },
            ],
          });

          const restPreview = await f.send("PUT", "main.bean", {
            content,
            sha: shaOf("main.bean"),
            dryRun: true,
          });
          expect(restPreview.status).toBe(200);
          expect(await restPreview.json()).toMatchObject({
            dryRun: true,
            valid: false,
            newErrors: [
              {
                message: expect.stringContaining(UNOPENED),
                source: "main.bean:4",
              },
            ],
          });

          const mcpCommit = await f.mcp("updateLedgerFiles", {
            files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
            dry_run: false,
          });
          expect(mcpCommit.isError).toBe(true);
          expect(mcpCommit.structuredContent).toMatchObject({
            error: {
              code: "VALIDATION_FAILED",
              message: expect.stringContaining(`${UNOPENED} (main.bean:4)`),
            },
          });

          const restCommit = await f.send("PUT", "main.bean", {
            content,
            sha: shaOf("main.bean"),
          });
          expect(restCommit.status).toBe(400);
          expect(((await restCommit.json()) as any).error).toMatchObject({
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(`${UNOPENED} (main.bean:4)`),
          });
          expect(f.changeLedgerFiles).not.toHaveBeenCalled();
        },
      );
    },
  );

  it.each([
    [
      "custom line",
      "2026-01-01 custom 2026-01-02 open Expenses:Recovered USD",
      "2026-01-01 custom 2026-02-28 close Expenses:Food:Groceries",
    ],
    [
      "double-date header",
      "2026-01-01 2026-01-02 open Expenses:Recovered USD",
      "2026-01-01 2026-02-28 close Expenses:Food:Groceries",
    ],
    [
      "brace-preceded note line",
      '2026-01-01 note Assets:Cash "ok" { 2026-01-02 open Expenses:Recovered USD',
      '2026-01-01 note Assets:Cash "ok" { 2026-02-28 close Expenses:Food:Groceries',
    ],
  ])(
    "honors recovered open and close on %s across MCP and REST (w31-routine/602)",
    (_label, openLine, closeLine) =>
      withFixture(ledger(), async (f) => {
        const openedContent = [
          MAIN.trimEnd(),
          openLine,
          '2026-02-01 custom "budget" Expenses:Recovered "monthly" 100 USD',
          "",
        ].join("\n");
        const mcpOpen = await f.mcp("updateLedgerFiles", {
          files: [
            {
              path: "main.bean",
              content: openedContent,
              sha: shaOf("main.bean"),
            },
          ],
          dry_run: true,
        });
        expect(
          (mcpOpen.structuredContent as any).result.validation,
        ).toMatchObject({ valid: true, newErrors: [] });

        const restOpen = await f.send("PUT", "main.bean", {
          content: openedContent,
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(restOpen.status).toBe(200);
        expect(await restOpen.json()).toMatchObject({
          dryRun: true,
          valid: true,
          newErrors: [],
        });

        const closedContent = [
          MAIN.trimEnd(),
          closeLine,
          '2026-03-01 custom "budget" Expenses:Food:Groceries "monthly" 100 USD',
          "",
        ].join("\n");
        const expectedClosed =
          "budget account Expenses:Food:Groceries is closed on 2026-02-28 at main.bean:4, on or before the budget's date 2026-03-01";
        const mcpClose = await f.mcp("updateLedgerFiles", {
          files: [
            {
              path: "main.bean",
              content: closedContent,
              sha: shaOf("main.bean"),
            },
          ],
          dry_run: true,
        });
        expect(
          (mcpClose.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(expectedClosed),
              source: "main.bean:5",
            },
          ],
        });

        const restClose = await f.send("PUT", "main.bean", {
          content: closedContent,
          sha: shaOf("main.bean"),
          dryRun: true,
        });
        expect(restClose.status).toBe(200);
        expect(await restClose.json()).toMatchObject({
          dryRun: true,
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(expectedClosed),
              source: "main.bean:5",
            },
          ],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      }),
  );
});

// w31-routine/603: unmatchedBudgetCurrency must still run on new or moved budget
// dates even when an earlier budget already existed on the same (account, currency)
// before a currency-bearing child account closed.
describe("a file write refuses a post-close wrong-currency budget even when an earlier budget shared (account, currency) (w31-routine/603)", () => {
  const ACCOUNTS = [
    "2026-01-01 open Expenses:Food:USD USD",
    "2026-01-01 open Expenses:Food:EUR EUR",
    "2026-03-01 close Expenses:Food:USD",
  ].join("\n");
  const BUDGET = (day: string, amount = "100 USD") =>
    `${day} custom "budget" Expenses:Food "monthly" ${amount}`;
  const MAIN = `${ACCOUNTS}\n${BUDGET("2026-01-01")}\n`;
  const EXPECTED_ERROR =
    "Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:EUR at main.bean:2 for EUR), so a USD budget on Expenses:Food would match no spending: budget reports never convert currencies. Budget in EUR, or widen one of those opens.";
  const ledger = (files: Record<string, string> = { "main.bean": MAIN }) => ({
    projected: [],
    files,
    accounts: ["Expenses:Food:USD", "Expenses:Food:EUR"],
  });

  it("previews and refuses adding a 2026-06-01 USD budget on MCP updateLedgerFiles and REST PUT, and commits with allowInvalid", () =>
    withFixture(ledger(), async (f) => {
      const appendedLine = BUDGET("2026-06-01", "200 USD");
      const updatedContent = `${MAIN}${appendedLine}\n`;
      const editArgs = {
        files: [
          {
            path: "main.bean",
            old_string: BUDGET("2026-01-01"),
            new_string: `${BUDGET("2026-01-01")}\n${appendedLine}`,
          },
        ],
      };
      const wholeArgs = {
        files: [
          {
            path: "main.bean",
            content: updatedContent,
            sha: shaOf("main.bean"),
          },
        ],
      };

      for (const args of [editArgs, wholeArgs]) {
        const preview = await f.mcp("updateLedgerFiles", {
          ...args,
          dry_run: true,
        });
        expect(preview.isError).toBeFalsy();
        expect(
          (preview.structuredContent as any).result.validation,
        ).toMatchObject({
          valid: false,
          newErrors: [{ message: EXPECTED_ERROR, source: "main.bean:5" }],
        });

        const commit = await f.mcp("updateLedgerFiles", {
          ...args,
          dry_run: false,
        });
        expect(commit.isError).toBe(true);
        expect(commit.structuredContent).toMatchObject({
          error: {
            code: "VALIDATION_FAILED",
            message: expect.stringContaining(`${EXPECTED_ERROR} (main.bean:5)`),
          },
        });
      }

      const restPreview = await f.send("PUT", "main.bean", {
        content: updatedContent,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(restPreview.status).toBe(200);
      expect(await restPreview.json()).toMatchObject({
        dryRun: true,
        valid: false,
        newErrors: [{ message: EXPECTED_ERROR, source: "main.bean:5" }],
      });

      const restCommit = await f.send("PUT", "main.bean", {
        content: updatedContent,
        sha: shaOf("main.bean"),
      });
      expect(restCommit.status).toBe(400);
      expect(((await restCommit.json()) as any).error).toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining(`${EXPECTED_ERROR} (main.bean:5)`),
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();

      const mcpAllow = await f.mcp("updateLedgerFiles", {
        ...editArgs,
        dry_run: false,
        allow_invalid: true,
      });
      expect(mcpAllow.isError).toBeFalsy();
      expect(
        (mcpAllow.structuredContent as any).result.validation,
      ).toMatchObject({
        valid: false,
        newErrors: [{ message: EXPECTED_ERROR, source: "main.bean:5" }],
      });

      const restAllow = await f.send("PUT", "main.bean", {
        content: updatedContent,
        sha: shaOf("main.bean"),
        allowInvalid: true,
      });
      expect(restAllow.status).toBe(200);
      expect(await restAllow.json()).toMatchObject({
        valid: false,
        newErrors: [{ message: EXPECTED_ERROR, source: "main.bean:5" }],
      });
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(2);
    }));

  it("refuses moving an existing USD budget from 2026-01-01 to 2026-06-01 on MCP updateLedgerFiles and REST PUT", () =>
    withFixture(ledger(), async (f) => {
      const movedContent = MAIN.replace(
        "2026-01-01 custom",
        "2026-06-01 custom",
      );
      const mcpCommit = await f.mcp("updateLedgerFiles", {
        files: [
          {
            path: "main.bean",
            old_string: BUDGET("2026-01-01"),
            new_string: BUDGET("2026-06-01"),
          },
        ],
        dry_run: false,
      });
      expect(mcpCommit.isError).toBe(true);
      expect(mcpCommit.structuredContent).toMatchObject({
        error: {
          code: "VALIDATION_FAILED",
          message: expect.stringContaining(`${EXPECTED_ERROR} (main.bean:4)`),
        },
      });

      const restCommit = await f.send("PUT", "main.bean", {
        content: movedContent,
        sha: shaOf("main.bean"),
      });
      expect(restCommit.status).toBe(400);
      expect(((await restCommit.json()) as any).error).toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining(`${EXPECTED_ERROR} (main.bean:4)`),
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("does not newly flag a pre-existing broken post-close budget when editing an unrelated transaction", () => {
    const legacyBroken = [
      ACCOUNTS,
      BUDGET("2026-06-01"),
      '2026-04-01 * "Cafe" "lunch"',
      "  Expenses:Food:EUR  12.00 EUR",
      "  Assets:Cash",
      "",
    ].join("\n");
    return withFixture(ledger({ "main.bean": legacyBroken }), async (f) => {
      const editedContent = legacyBroken.replace('"lunch"', '"dinner"');
      const mcpPreview = await f.mcp("updateLedgerFiles", {
        files: [
          {
            path: "main.bean",
            old_string: '"lunch"',
            new_string: '"dinner"',
          },
        ],
        dry_run: true,
      });
      expect(
        (mcpPreview.structuredContent as any).result.validation,
      ).toMatchObject({ valid: true, newErrors: [] });

      const restPreview = await f.send("PUT", "main.bean", {
        content: editedContent,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(restPreview.status).toBe(200);
      expect(await restPreview.json()).toMatchObject({
        dryRun: true,
        valid: true,
        newErrors: [],
      });
    });
  });

  it("accepts adding a 2026-02-01 USD budget dated before the 2026-03-01 child account close", () =>
    withFixture(ledger(), async (f) => {
      const preCloseLine = BUDGET("2026-02-01", "200 USD");
      const preCloseContent = `${MAIN}${preCloseLine}\n`;
      const mcpPreview = await f.mcp("updateLedgerFiles", {
        files: [
          {
            path: "main.bean",
            old_string: BUDGET("2026-01-01"),
            new_string: `${BUDGET("2026-01-01")}\n${preCloseLine}`,
          },
        ],
        dry_run: true,
      });
      expect(
        (mcpPreview.structuredContent as any).result.validation,
      ).toMatchObject({ valid: true, newErrors: [] });

      const restPreview = await f.send("PUT", "main.bean", {
        content: preCloseContent,
        sha: shaOf("main.bean"),
        dryRun: true,
      });
      expect(restPreview.status).toBe(200);
      expect(await restPreview.json()).toMatchObject({
        dryRun: true,
        valid: true,
        newErrors: [],
      });
    }));
});

/**
 * w31-routine/633: a file write's diff grows with the change up to 10,000
 * rendered lines, about five times the result ceiling, so a 3,000-line append
 * was a 112 KB MCP result, past the limit at which a host cuts or refuses one
 * before the agent reads `validation`. The tool cuts the diff at a line
 * boundary to fit 100 KB and keeps the verdict whole.
 */
describe("an updateLedgerFiles preview stays within 100 KB on MCP", () => {
  const HEAD = "; head\n";
  const appended = (count: number) =>
    Array.from(
      { length: count },
      (_, i) => `2026-11-01 * "qa payee ${i}" "qa card purchase ${i}"\n`,
    ).join("");
  const preview = async (
    f: Awaited<ReturnType<typeof fixture>>,
    content: string,
  ) => {
    const result = await f.mcp("updateLedgerFiles", {
      files: [{ path: "main.bean", content, sha: shaOf("main.bean") }],
      dry_run: true,
    });
    expect(result.isError).toBeFalsy();
    const [block] = result.content as { type: "text"; text: string }[];
    expect(Buffer.byteLength(block.text)).toBeLessThanOrEqual(100_000);
    const lines = block.text.split("\n");
    expect(JSON.parse(lines[lines.length - 1])).toEqual(
      result.structuredContent,
    );
    return {
      lead: lines[0],
      body: (result.structuredContent as any).result as {
        summary: string;
        diff: { path: string; diff: string }[];
        validation: unknown;
      },
    };
  };

  it("cuts a 9,999-line diff at a line boundary, verdict whole", () =>
    withFixture({ projected: [], files: { "main.bean": HEAD } }, async (f) => {
      const content = `${HEAD}${appended(9999)}`;
      const whole = unifiedDiff("main.bean", HEAD, content);
      expect(Buffer.byteLength(whole)).toBeGreaterThan(400_000);
      const { lead, body } = await preview(f, content);
      expect(body.validation).toMatchObject({
        errorsBefore: 0,
        errorsAfter: 0,
        newErrors: [],
        valid: true,
      });
      const [{ path, diff }] = body.diff;
      expect(path).toBe("main.bean");
      const [marker = "", shown, total] =
        /@@ cut at 100 KB: (\d+) of (\d+) lines shown @@$/.exec(diff) ?? [];
      expect(Number(total)).toBe(whole.match(/\n/g)?.length);
      expect(Number(shown)).toBeGreaterThan(1000);
      expect(Number(shown)).toBeLessThan(Number(total));
      const kept = diff.slice(0, -marker.length);
      expect(kept.endsWith("\n")).toBe(true);
      expect(whole.startsWith(kept)).toBe(true);
      expect(body.summary).toMatch(
        new RegExp(
          `No new bean-check errors\\. Result cut at 100 KB: diff shows ${shown} of ${total} lines\\.$`,
        ),
      );
      expect(lead).toBe(body.summary);
      // REST previews the same write; it has no diff to cut.
      const rest = await f.send("PUT", "main.bean", {
        content,
        sha: shaOf("main.bean"),
        message: "m",
        dryRun: true,
      });
      expect(await rest.json()).toMatchObject({
        dryRun: true,
        valid: true,
        newErrors: [],
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    }));

  it("returns a 100-line diff whole", () =>
    withFixture({ projected: [], files: { "main.bean": HEAD } }, async (f) => {
      const content = `${HEAD}${appended(100)}`;
      const { body } = await preview(f, content);
      expect(body.diff).toEqual([
        { path: "main.bean", diff: unifiedDiff("main.bean", HEAD, content) },
      ]);
      expect(body.summary).not.toContain("cut at");
    }));
});
