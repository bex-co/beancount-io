import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { Identity } from "@/server/api/identity";
import type { McpRequestContext } from "../mcp-context";

/**
 * w5/035. The file-edit tools promise that a dry run gives "the same refusal as
 * the commit", and describes `create` as a new file. The preview nevertheless
 * approved a `create` over a file that already exists. Driven through the real
 * registry and repo service, with only the ledger client faked.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
// A Windows-1252 export: `E9` is "é" there and invalid UTF-8 (w23-routine/030).
const LATIN1 = Buffer.concat([
  Buffer.from("; qa Caf"),
  Buffer.from([0xe9]),
  Buffer.from(" latin-1 comment\nqa-tail\n"),
]);
const SHA_CURRENT = "a".repeat(40);
const SHA_STALE = "b".repeat(40);
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_edit_preview",
};

async function fixture() {
  const existing = new Set([
    "main.bean",
    "accounts.bean",
    "extra.bean",
    "qa-latin1.txt",
    // A legacy name a new file could no longer take (w23-routine/054).
    "aux.bean",
    // Holds a long literal committed before the 28-digit refusal (w23-routine/081).
    "legacy.bean",
    // Holds a normal posting and multiline narration for fragment checks (w31-routine/095).
    "amounts.bean",
  ]);
  const LEGACY_BEAN = [
    '2021-01-02 * "legacy"',
    "  Assets:Cash  999999999999999999999999999.99 USD",
    "  Equity:Initial",
    "",
  ].join("\n");
  const AMOUNTS_BEAN = [
    '2026-01-01 * "Paycheck" "line 1',
    "placeholder",
    'line 3"',
    "  Assets:Bank:Checking      3000.00 USD",
    "  Income:Salary",
    "",
  ].join("\n");
  const getLedgerFilesContent = jest.fn(
    async (_owner: string, _name: string, { files }: { files: string[] }) => ({
      data: {
        success: true,
        data: files
          .filter((path) => existing.has(path))
          .map((path) =>
            path === "qa-latin1.txt"
              ? {
                  path,
                  name: path,
                  type: "file",
                  sha: SHA_CURRENT,
                  encoding: "base64",
                  content: LATIN1.toString("base64"),
                }
              : {
                  path,
                  name: path,
                  type: "file",
                  sha: SHA_CURRENT,
                  content:
                    path === "legacy.bean"
                      ? LEGACY_BEAN
                      : path === "amounts.bean"
                        ? AMOUNTS_BEAN
                        : '2026-01-05 * "Cafe"\n2026-02-05 * "Cafe"\n',
                },
          ),
      },
    }),
  );
  const changeLedgerFiles = jest.fn();
  const checkProjectedErrors = jest.fn(async () => ({
    data: { success: true, data: [] },
  }));
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const services = {
    ledgerRepo: new LedgerRepoService(
      {
        getPublicApiClient: async () => ({
          ledgers: {
            getLedgerFilesContent,
            changeLedgerFiles,
            // The repository root, for the portable-name check (w21/770).
            getLedgerDirContent: async () => ({
              data: {
                success: true,
                data: [...existing].map((path) => ({
                  path,
                  name: path,
                  type: "file",
                })),
              },
            }),
          },
          reports: { checkProjectedErrors },
        }),
      } as never,
      authorization,
    ),
  };
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "edit-preview", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    changeLedgerFiles,
    checkProjectedErrors,
    getLedgerFilesContent,
    preview: (path: string) =>
      client.callTool({
        name: "createLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "add a file",
          dry_run: true,
          files: [{ path, content: "; new\n" }],
        },
      }),
    client,
    update: (old_string: string) =>
      client.callTool({
        name: "updateLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "rename a payee",
          dry_run: true,
          files: [{ path: "main.bean", old_string, new_string: "Bakery" }],
        },
      }),
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("previewing a create under the dryRun twin", () => {
  // w23-routine/m9/t007: the per-kind file tools publish the twin too — a
  // preview through it diffs without committing.
  it("previews a new file without committing it", async () => {
    const f = await fixture();
    try {
      const result = await f.client.callTool({
        name: "createLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "add a file",
          dryRun: true,
          files: [{ path: "new.bean", content: "; new\n" }],
        },
      });
      expect(result.isError).not.toBe(true);
      const { result: out } = result.structuredContent as {
        result: { dry_run: boolean; diff: { path: string }[] };
      };
      expect(out.dry_run).toBe(true);
      expect(out.diff).toHaveLength(1);
      expect(out.diff[0]?.path).toBe("new.bean");
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

describe("previewing a create over an existing file", () => {
  it("is refused as a conflict that names the file and the way to overwrite it", async () => {
    const f = await fixture();
    try {
      const result = await f.preview("main.bean");
      expect(result.isError).toBe(true);
      const { error } = result.structuredContent as {
        error: { code: string; message: string; hint: string };
      };
      expect(error.code).toBe("CONFLICT");
      expect(error.message).toContain("main.bean already exists");
      // It names a remedy the MCP surface has (w23-routine/217): `updateLedgerFiles`,
      // not the legacy `editLedgerFiles` word `replace` that no tool carries.
      expect(error.hint).toContain("updateLedgerFiles");
      expect(error.hint).not.toContain("replace");
      // The category's fallback hint is about entry editing; it must not win.
      expect(error.hint).not.toContain("getEntryContext");
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/027. A preview never reaches Gitea, which refuses any `.git` component,
 * so it approved a create that the commit then failed as "malformed path
 * component".
 */
describe("previewing a create inside .git", () => {
  it.each([".git/qa-x.bean", "sub/.git/qa-x.bean", ".Git/qa-x.bean"])(
    "refuses %p as bad input, as the commit would",
    async (path) => {
      const f = await fixture();
      try {
        const result = await f.preview(path);
        expect(result.isError).toBe(true);
        const { error } = result.structuredContent as {
          error: { code: string; message: string };
        };
        expect(error.code).toBe("BAD_USER_INPUT");
        expect(error.message).toContain("inside .git");
        expect(f.getLedgerFilesContent).not.toHaveBeenCalled();
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w1/m38. Splitting `editLedgerFiles` into one tool per kind of change kept
 * the batch: every file a call names lands in the same commit, so a partial
 * write cannot leave the ledger half-restructured.
 */
describe("one call to a file tool", () => {
  const decode = (content?: string) =>
    content === undefined
      ? undefined
      : Buffer.from(content, "base64").toString();

  it.each([
    [
      "createLedgerFiles",
      [
        { path: "a.bean", content: "; a\n" },
        { path: "b.bean", content: "; b\n" },
      ],
      [
        { operation: "create", path: "a.bean", text: "; a\n" },
        { operation: "create", path: "b.bean", text: "; b\n" },
      ],
    ],
    [
      "updateLedgerFiles",
      [
        {
          path: "main.bean",
          old_string: '01-05 * "Cafe"',
          new_string: '01-05 * "Bakery"',
        },
        { path: "accounts.bean", content: "; replaced\n" },
      ],
      [
        {
          operation: "update",
          path: "main.bean",
          text: '2026-01-05 * "Bakery"\n2026-02-05 * "Cafe"\n',
        },
        { operation: "update", path: "accounts.bean", text: "; replaced\n" },
      ],
    ],
    [
      "deleteLedgerFiles",
      // Not main.bean: the entry point cannot be deleted (w23-routine/031).
      [{ path: "extra.bean" }, { path: "accounts.bean" }],
      [
        { operation: "delete", path: "extra.bean", text: undefined },
        { operation: "delete", path: "accounts.bean", text: undefined },
      ],
    ],
  ])(
    "%s commits every file it names in one commit",
    async (name, files, expected) => {
      const f = await fixture();
      f.changeLedgerFiles.mockResolvedValue({
        data: { success: true, data: {} },
      });
      try {
        const result = await f.client.callTool({
          name,
          arguments: {
            ledger: "alice/main",
            description: "restructure",
            files,
          },
        });
        expect(result.isError).toBeFalsy();
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
        const [, , body] = f.changeLedgerFiles.mock.calls[0] as [
          string,
          string,
          {
            message: string;
            files: { operation: string; path: string; content?: string }[];
          },
        ];
        expect(body.message).toBe("restructure");
        expect(
          body.files.map(({ operation, path, content }) => ({
            operation,
            path,
            text: decode(content),
          })),
        ).toEqual(expected);
      } finally {
        await f.close();
      }
    },
  );

  // w23-routine/m3/t006: the alias keeps the old requiredness — one of the two
  // spellings must be present, and its absence refuses before any work.
  it("createLedgerFiles refuses without description or message", async () => {
    const f = await fixture();
    try {
      const result = await f.client.callTool({
        name: "createLedgerFiles",
        arguments: {
          ledger: "alice/main",
          files: [{ path: "a.bean", content: "; a\n" }],
        },
      });
      expect(result.isError).toBe(true);
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w23-routine/m3/t002: REST and GraphQL spell the commit message `message`, so the
  // file tools accept it where they took only `description`.
  it("deleteLedgerFiles commits under the message spelling", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    try {
      const result = await f.client.callTool({
        name: "deleteLedgerFiles",
        arguments: {
          ledger: "alice/main",
          message: "prune",
          files: [{ path: "extra.bean" }],
        },
      });
      expect(result.isError).toBeFalsy();
      const [, , body] = f.changeLedgerFiles.mock.calls[0] as [
        string,
        string,
        { message: string },
      ];
      expect(body.message).toBe("prune");
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/028. The preview chained edits to one file, but the commit built each
 * from the original text and sent one whole-file write per edit, so only the
 * last landed — under a success that named the file twice.
 */
describe("several changes to one file in one call", () => {
  type Committed = {
    files: {
      operation: string;
      path: string;
      content?: string;
      sha?: string;
    }[];
  };
  const edits = (
    f: Awaited<ReturnType<typeof fixture>>,
    name: string,
    files: Record<string, string>[],
    dry_run: boolean,
  ) =>
    f.client.callTool({
      name,
      arguments: { ledger: "alice/main", description: "edit", dry_run, files },
    });
  const outcome = (result: Awaited<ReturnType<typeof edits>>) =>
    result.structuredContent as {
      result?: {
        summary: string;
        count: number;
        diff: { path: string; diff: string }[];
      };
      error?: { code: string; message: string };
    };

  it("commits every old_string edit to the file, as the preview showed", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    const files = [
      {
        path: "main.bean",
        old_string: '01-05 * "Cafe"',
        new_string: '01-05 * "Bakery"',
      },
      // Matches only the text the first edit produced.
      { path: "main.bean", old_string: '"Bakery"', new_string: '"Bakery Two"' },
      {
        path: "main.bean",
        old_string: '02-05 * "Cafe"',
        new_string: '02-05 * "Diner"',
      },
    ];
    const final = '2026-01-05 * "Bakery Two"\n2026-02-05 * "Diner"\n';
    try {
      const preview = outcome(await edits(f, "updateLedgerFiles", files, true));
      expect(preview.error).toBeUndefined();
      expect(preview.result!.count).toBe(1);
      expect(preview.result!.diff).toHaveLength(1);
      expect(preview.result!.diff[0]!.diff).toContain(
        '+2026-01-05 * "Bakery Two"',
      );
      expect(preview.result!.diff[0]!.diff).toContain('+2026-02-05 * "Diner"');
      // bean-check ran over the text the commit will write.
      expect(f.checkProjectedErrors).toHaveBeenCalledWith("alice", "main", {
        files: [
          { path: "main.bean", content: Buffer.from(final).toString("base64") },
        ],
      });

      const commit = outcome(await edits(f, "updateLedgerFiles", files, false));
      expect(commit.error).toBeUndefined();
      expect(commit.result!.summary).toMatch(
        /^Committed 1 change\(s\) to main\.bean\./,
      );
      const [, , body] = f.changeLedgerFiles.mock.calls[0] as [
        string,
        string,
        Committed,
      ];
      expect(body.files).toHaveLength(1);
      expect(body.files[0]).toMatchObject({
        operation: "update",
        path: "main.bean",
        sha: SHA_CURRENT,
      });
      expect(Buffer.from(body.files[0]!.content!, "base64").toString()).toBe(
        final,
      );
    } finally {
      await f.close();
    }
  });

  it("refuses alike in the preview and the commit an edit that an earlier one made ambiguous", async () => {
    const f = await fixture();
    // The first edit gives `01-05` a second occurrence.
    const files = [
      {
        path: "main.bean",
        old_string: '02-05 * "Cafe"',
        new_string: '01-05 * "Cafe"',
      },
      { path: "main.bean", old_string: "01-05", new_string: "01-06" },
    ];
    try {
      for (const dryRun of [true, false]) {
        expect(
          outcome(await edits(f, "updateLedgerFiles", files, dryRun)).error,
        ).toMatchObject({
          code: "BAD_USER_INPUT",
          message: expect.stringContaining(
            "main.bean: old_string matches 2 times",
          ),
          // w1/225: it offered a `replace` operation the tool no longer has.
          hint: expect.stringContaining(
            "send the whole file as `content`, with its `sha`",
          ),
        });
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it.each([
    [
      "createLedgerFiles",
      [
        { path: "new.bean", content: "; a\n" },
        { path: "new.bean", content: "; b\n" },
      ],
      "created twice",
    ],
    [
      "deleteLedgerFiles",
      [{ path: "accounts.bean" }, { path: "accounts.bean" }],
      "deleted twice",
    ],
  ])(
    "%s refuses one path named twice before any request",
    async (name, files, problem) => {
      const f = await fixture();
      try {
        for (const dryRun of [true, false]) {
          expect(
            outcome(await edits(f, name, files, dryRun)).error,
          ).toMatchObject({
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(problem),
          });
        }
        expect(f.getLedgerFilesContent).not.toHaveBeenCalled();
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w23-routine/030. The file cache decoded leniently, so an `old_string` edit to a
 * Latin-1 file committed U+FFFD over every byte it never touched.
 */
describe("editing a file that is not valid UTF-8", () => {
  const call = (
    f: Awaited<ReturnType<typeof fixture>>,
    name: string,
    file: Record<string, string>,
    dry_run = false,
  ) =>
    f.client.callTool({
      name,
      arguments: {
        ledger: "alice/main",
        description: "edit",
        dry_run,
        files: [{ path: "qa-latin1.txt", ...file }],
      },
    });

  it("refuses an old_string edit in the preview and the commit", async () => {
    const f = await fixture();
    try {
      for (const dryRun of [true, false]) {
        const result = await call(
          f,
          "updateLedgerFiles",
          { old_string: "qa-tail", new_string: "qa-tail2" },
          dryRun,
        );
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(
              "qa-latin1.txt is not valid UTF-8",
            ),
          },
        });
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it.each([
    ["updateLedgerFiles", { content: "; now utf-8\n" }, "update"],
    ["deleteLedgerFiles", {}, "delete"],
  ])(
    "still lets %s write the file without reading its text",
    async (name, file, operation) => {
      const f = await fixture();
      f.changeLedgerFiles.mockResolvedValue({
        data: { success: true, data: {} },
      });
      try {
        expect((await call(f, name, file)).isError).toBeFalsy();
        const [, , body] = f.changeLedgerFiles.mock.calls[0] as [
          string,
          string,
          { files: { operation: string; path: string }[] },
        ];
        expect(body.files).toEqual([
          expect.objectContaining({ operation, path: "qa-latin1.txt" }),
        ]);
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w23-routine/039. A whole-file rewrite or a delete carried the sha the tool fetched
 * just before committing, so it overwrote whatever another writer committed
 * after the agent read the file. The caller's sha now names its base.
 */
describe("a whole-file write or delete with the sha the caller read", () => {
  const write = (
    f: Awaited<ReturnType<typeof fixture>>,
    name: string,
    file: Record<string, string>,
    dry_run = false,
  ) =>
    f.client.callTool({
      name,
      arguments: {
        ledger: "alice/main",
        description: "rewrite",
        dry_run,
        files: [{ path: "main.bean", ...file }],
      },
    });

  it.each([
    ["updateLedgerFiles", { content: "; rewritten\n" }],
    ["deleteLedgerFiles", {}],
  ])("%s refuses a sha the file has moved past", async (name, file) => {
    const f = await fixture();
    try {
      for (const dryRun of [true, false]) {
        const result = await write(
          f,
          name,
          { ...file, sha: SHA_STALE },
          dryRun,
        );
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: "CONFLICT",
            message: expect.stringContaining(
              "main.bean changed since you read it",
            ),
          },
        });
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it.each([
    ["the current sha", { sha: SHA_CURRENT }],
    ["no sha", {}],
  ])("commits a content rewrite with %s", async (_case, base) => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    try {
      const result = await write(f, "updateLedgerFiles", {
        content: "; rewritten\n",
        ...base,
      });
      expect(result.isError).toBeFalsy();
      const [, , body] = f.changeLedgerFiles.mock.calls[0] as [
        string,
        string,
        { files: { operation: string; sha?: string }[] },
      ];
      expect(body.files).toEqual([
        expect.objectContaining({ operation: "update", sha: SHA_CURRENT }),
      ]);
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/051. `String.replace` reads `$$`, `$&`, `` $` ``, `$'` and `$1` in its
 * replacement as patterns, so the commit wrote the matched text and its
 * surroundings where the preview showed the literal `new_string`. The fix
 * shipped with w23-routine/028's single fold; this pins it.
 */
describe("a new_string holding replacement patterns", () => {
  it("commits the literal text the preview showed", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    const new_string = '02-05 * "price $$5 and $& and $` and $\' and $1 end"';
    const files = [
      { path: "main.bean", old_string: '02-05 * "Cafe"', new_string },
    ];
    const expected = `2026-01-05 * "Cafe"\n2026-${new_string}\n`;
    try {
      const preview = await f.client.callTool({
        name: "updateLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "edit",
          dry_run: true,
          files,
        },
      });
      expect(f.checkProjectedErrors).toHaveBeenCalledWith("alice", "main", {
        files: [
          {
            path: "main.bean",
            content: Buffer.from(expected).toString("base64"),
          },
        ],
      });
      expect(
        (preview.structuredContent as { result: { diff: { diff: string }[] } })
          .result.diff[0]!.diff,
      ).toContain(`+2026-${new_string}`);
      await f.client.callTool({
        name: "updateLedgerFiles",
        arguments: { ledger: "alice/main", description: "edit", files },
      });
      const [, , body] = f.changeLedgerFiles.mock.calls[0] as [
        string,
        string,
        { files: { content: string }[] },
      ];
      expect(Buffer.from(body.files[0]!.content, "base64").toString()).toBe(
        expected,
      );
    } finally {
      await f.close();
    }
  });
});

/** w23-routine/052: small gaps in what updateLedgerFiles accepts and reports. */
describe("updateLedgerFiles edge cases", () => {
  const update = (
    f: Awaited<ReturnType<typeof fixture>>,
    file: Record<string, unknown>,
    dry_run = false,
  ) =>
    f.client.callTool({
      name: "updateLedgerFiles",
      arguments: {
        ledger: "alice/main",
        description: "edit",
        dry_run,
        files: [{ path: "main.bean", ...file }],
      },
    });

  it.each([false, true])(
    "commits nothing when old_string and new_string match (dry run %p)",
    async (dryRun) => {
      const f = await fixture();
      try {
        const result = await update(
          f,
          { old_string: '01-05 * "Cafe"', new_string: '01-05 * "Cafe"' },
          dryRun,
        );
        expect(result.isError).toBeFalsy();
        expect(
          (result.structuredContent as { result: unknown }).result,
        ).toMatchObject({
          summary: "No changes — nothing committed",
          count: 0,
          operations: [],
          diff: [],
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    [
      { old_string: "", new_string: "x" },
      "files.0.old_string: old_string must not be empty",
    ],
    [
      { old_string: '01-05 * "Cafe"', new_string: "x", replace_all: true },
      'files.0: Unrecognized key: "replace_all"',
    ],
  ])("refuses %j naming the problem", async (file, message) => {
    const f = await fixture();
    try {
      const result = await update(f, file);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: "BAD_USER_INPUT", message },
      });
      expect(f.getLedgerFilesContent).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/** w23-routine/054: a new file's name has to work on every checkout. */
describe("creating a file whose name a checkout cannot hold", () => {
  it.each(["qa\nx.bean", "aux.bean", "a:b.bean", "qa\u202ex.bean"])(
    "refuses %j in the preview and the commit",
    async (path) => {
      const f = await fixture();
      try {
        for (const dryRun of [true, false]) {
          const result = await f.client.callTool({
            name: "createLedgerFiles",
            arguments: {
              ledger: "alice/main",
              description: "add",
              dry_run: dryRun,
              files: [{ path, content: "; x\n" }],
            },
          });
          expect(result.isError).toBe(true);
          expect(result.structuredContent).toMatchObject({
            error: { code: "BAD_USER_INPUT" },
          });
        }
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("still deletes an existing file with such a name", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    try {
      const result = await f.client.callTool({
        name: "deleteLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "tidy",
          files: [{ path: "aux.bean" }],
        },
      });
      expect(result.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });
});

/** w5/036: an ambiguous `old_string` is the caller's to fix, in production too. */
describe("an old_string that matches more than once", () => {
  it("is refused as bad input with the count and a way forward", async () => {
    const f = await fixture();
    try {
      const result = await f.update("Cafe");
      expect(result.isError).toBe(true);
      const { error } = result.structuredContent as {
        error: { code: string; message: string; hint: string };
      };
      expect(error.code).toBe("BAD_USER_INPUT");
      expect(error.message).toContain("matches 2 times");
      expect(error.hint).not.toMatch(/retry/i);
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w5/039. A plain Zod object strips keys it does not name, so a misspelt
 * `dry_run` was dropped, the default of false applied, and the call committed
 * what the caller meant to preview. The `tools/call` boundary now refuses an
 * argument the tool does not declare, on every tool.
 */
describe("an argument the tool does not declare", () => {
  // w23-routine/m9/t002: dryRun is the declared preview twin now, so only the
  // true typos stay in this list.
  it.each(["dryrun", "bogus"])(
    "refuses %s on createLedgerFiles instead of committing",
    async (typo) => {
      const f = await fixture();
      try {
        const result = await f.client.callTool({
          name: "createLedgerFiles",
          arguments: {
            ledger: "alice/main",
            description: "add a file",
            [typo]: true,
            files: [{ path: "new.bean", content: "x\n" }],
          },
        });
        expect(result.isError).toBe(true);
        const { error } = result.structuredContent as {
          error: { code: string; message: string };
        };
        expect(error.code).toBe("BAD_USER_INPUT");
        expect(error.message).toContain(typo);
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    ["readLedgerFiles", { files: [{ path: "main.bean" }] }],
    ["listLedgerFiles", {}],
    ["refreshBankConnection", { item_id: "pitm_1" }],
    ["syncBankTransactions", { item_id: "pitm_1" }],
  ])(
    "refuses an unknown argument on %s before the tool runs",
    async (name, args) => {
      const f = await fixture();
      try {
        const result = await f.client.callTool({
          name,
          arguments: { ledger: "alice/main", ...args, bogus: 1 },
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("bogus"),
          },
        });
        expect(f.getLedgerFilesContent).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w23-routine/081. Amounts past the engine's 28 digits read back rounded with no
 * check failing, so the file tools refuse them in the new text — and only
 * the new text, so an edit elsewhere in a file holding a legacy long
 * literal still lands.
 */
describe("amounts past 28 digits in file writes", () => {
  const LONG_TXN = [
    '2021-01-02 * "raw"',
    "  Assets:Cash  999999999999999999999999999.99 USD",
    "  Equity:Initial",
    "",
  ].join("\n");

  it("refuses a create holding one, naming the literal", async () => {
    const f = await fixture();
    try {
      const result = await f.client.callTool({
        name: "createLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "add raw",
          files: [{ path: "raw.bean", content: LONG_TXN }],
        },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining(
            "999999999999999999999999999.99 has more than 28 significant digits",
          ),
        },
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("refuses an exact-text edit inserting one", async () => {
    const f = await fixture();
    try {
      const result = await f.client.callTool({
        name: "updateLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "edit amount",
          files: [
            {
              path: "main.bean",
              old_string: '2026-01-05 * "Cafe"',
              new_string: LONG_TXN,
            },
          ],
        },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("more than 28 significant digits"),
        },
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("still edits around a legacy long literal it does not touch", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    try {
      const result = await f.client.callTool({
        name: "updateLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "rename a payee",
          files: [
            {
              path: "legacy.bean",
              old_string: '"legacy"',
              new_string: '"renamed"',
            },
          ],
        },
      });
      expect(result.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });

  // w31-routine/095: exact-text updates validate the post-fold changed lines so a
  // numeric-only replacement (leaving " USD" outside old_string) cannot
  // bypass the 28-digit gate, while multiline string context and untouched
  // legacy lines stay accurate.
  it.each([true, false])(
    "refuses a numeric-only old_string/new_string fragment that leaves currency on the line (dry_run: %p)",
    async (dry_run) => {
      const f = await fixture();
      try {
        const result = await f.client.callTool({
          name: "updateLedgerFiles",
          arguments: {
            ledger: "alice/main",
            description: "edit numeric fragment",
            dry_run,
            files: [
              {
                path: "amounts.bean",
                old_string: "  Assets:Bank:Checking      3000.00",
                new_string:
                  "  Assets:Bank:Checking      1.0000000000000000000000000001",
              },
            ],
          },
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(
              "1.0000000000000000000000000001 has more than 28 significant digits",
            ),
          },
        });
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("refuses chained fragment updates that combine into an over-long amount", async () => {
    const f = await fixture();
    try {
      const result = await f.client.callTool({
        name: "updateLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "chain numeric fragments",
          dry_run: true,
          files: [
            {
              path: "amounts.bean",
              old_string: "3000.00",
              new_string: "1.000000000000000",
            },
            {
              path: "amounts.bean",
              old_string: "1.000000000000000",
              new_string: "1.0000000000000000000000000001",
            },
          ],
        },
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining(
            "1.0000000000000000000000000001 has more than 28 significant digits",
          ),
        },
      });
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("accepts editing a line inside an existing multiline string to hold 30 digits + USD", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    try {
      const result = await f.client.callTool({
        name: "updateLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "update multiline narration",
          files: [
            {
              path: "amounts.bean",
              old_string: "placeholder",
              new_string: "123456789012345678901234567890 USD",
            },
          ],
        },
      });
      expect(result.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });

  it("still skips an untouched legacy long literal when inserting lines above it or ending old_string with newline", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    try {
      const result = await f.client.callTool({
        name: "updateLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "add heading above legacy entry",
          files: [
            {
              path: "legacy.bean",
              old_string: '2021-01-02 * "legacy"\n',
              new_string:
                '* Ref 123456789012345678901234567890 USD\n2021-01-02 * "renamed"\n',
            },
          ],
        },
      });
      expect(result.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/108. An exact-text edit that writes posting units with no currency, a
 * number flush against its currency, or a `custom` value under an unpadded
 * date puts an amount the engine reads back rounded into the file: refused on
 * preview and commit, while the same edit with 28 digits lands.
 */
describe("amounts written without a spaced currency in exact-text edits (w31-routine/108)", () => {
  const BIG = "1.0000000000000000000000000000001";
  const FITS = "1.000000000000000000000000001";
  const edits = (amount: string): [string, string, string][] => [
    ["posting units with no currency", "3000.00 USD", `-${amount}`],
    [
      "posting units flush against their currency",
      "3000.00 USD",
      `${amount}USD`,
    ],
    [
      "a custom value under an unpadded date",
      "  Income:Salary\n",
      `  Income:Salary\n2026-9-1 custom "qa" ${amount}\n`,
    ],
    [
      "a date-glued custom value (w31-routine/575)",
      "  Income:Salary\n",
      `  Income:Salary\n2026-12-12custom "qa" ${amount}\n`,
    ],
    [
      "a date+quote-glued custom value (w31-routine/575)",
      "  Income:Salary\n",
      `  Income:Salary\n2026-12-12custom"qa" ${amount}\n`,
    ],
    [
      "a 5-digit year custom value (w31-routine/575)",
      "  Income:Salary\n",
      `  Income:Salary\n02026-12-12 custom "qa" ${amount}\n`,
    ],
    [
      "a multiline date-glued custom value (w31-routine/575)",
      "  Income:Salary\n",
      `  Income:Salary\n2026-12-12custom "qa\nline2" ${amount}\n`,
    ],
    [
      "a colon-glued bare metadata value (w31-routine/584)",
      "  Income:Salary\n",
      `  Income:Salary\n  num:${amount}\n`,
    ],
    [
      "a colon-glued negative metadata value (w31-routine/584)",
      "  Income:Salary\n",
      `  Income:Salary\n  num:-${amount}\n`,
    ],
    [
      "a colon-glued positive metadata value (w31-routine/584)",
      "  Income:Salary\n",
      `  Income:Salary\n  num:+${amount}\n`,
    ],
    [
      "a colon-glued parenthesized metadata value (w31-routine/584)",
      "  Income:Salary\n",
      `  Income:Salary\n  num:(${amount})\n`,
    ],
    [
      "a colon-glued metadata amount with currency (w31-routine/584)",
      "  Income:Salary\n",
      `  Income:Salary\n  num:${amount} USD\n`,
    ],
    [
      "a pushmeta colon-glued metadata value (w31-routine/584)",
      "  Income:Salary\n",
      `  Income:Salary\npushmeta num:${amount}\n`,
    ],
  ];
  const edit = (
    f: Awaited<ReturnType<typeof fixture>>,
    dry_run: boolean,
    old_string: string,
    new_string: string,
  ) =>
    f.client.callTool({
      name: "updateLedgerFiles",
      arguments: {
        ledger: "alice/main",
        description: "edit amount",
        dry_run,
        files: [{ path: "amounts.bean", old_string, new_string }],
      },
    });

  it.each(edits(BIG))(
    "refuses an edit writing %s on dry_run and commit",
    async (_label, old_string, new_string) => {
      const f = await fixture();
      try {
        for (const dry_run of [true, false]) {
          const result = await edit(f, dry_run, old_string, new_string);
          expect(result.isError).toBe(true);
          expect(result.structuredContent).toMatchObject({
            error: {
              code: "BAD_USER_INPUT",
              message: expect.stringContaining(
                `${BIG} has more than 28 significant digits`,
              ),
            },
          });
        }
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(edits(FITS))(
    "still commits an edit writing %s with 28 digits",
    async (_label, old_string, new_string) => {
      const f = await fixture();
      f.changeLedgerFiles.mockResolvedValue({
        data: { success: true, data: {} },
      });
      try {
        const result = await edit(f, false, old_string, new_string);
        expect(result.isError).toBeFalsy();
        expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w31-routine/438. Every other refusal in a batch names its file; the 1 MiB
 * cap and the 28-digit amount did not, so a caller that sent several files
 * had to find the offending one itself. Each names the file, and the amount
 * its line in the text as written, in the preview and the refused commit.
 */
describe("a batch refusal names the file it means (w31-routine/438)", () => {
  const LIMIT = 1024 * 1024;
  const LONG = "-12345678901234567890123456789.00";
  const refuse = async (
    name: "createLedgerFiles" | "updateLedgerFiles",
    files: Record<string, string>[],
    expected: (verb: string) => unknown,
  ) => {
    const f = await fixture();
    try {
      for (const dry_run of [true, false]) {
        const result = await f.client.callTool({
          name,
          arguments: {
            ledger: "alice/main",
            description: "qa",
            dry_run,
            files,
          },
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: "BAD_USER_INPUT",
            message: expected(dry_run ? "preview refused" : "commit failed"),
          },
        });
      }
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  };

  it("names the created file over 1 MiB", () =>
    refuse(
      "createLedgerFiles",
      [
        { path: "qa/ok.bean", content: "; ok\n" },
        { path: "qa/big.bean", content: `; ${"x".repeat(LIMIT)}\n` },
      ],
      (verb) =>
        `${verb}: qa/big.bean: file content must be at most 1 MiB (${LIMIT} bytes); received ${LIMIT + 3} bytes`,
    ));

  it("names the file an exact-text edit grows past 1 MiB", () =>
    refuse(
      "updateLedgerFiles",
      [
        {
          path: "main.bean",
          old_string: '2026-01-05 * "Cafe"',
          new_string: '2026-01-05 * "Bakery"',
        },
        {
          path: "extra.bean",
          old_string: '2026-02-05 * "Cafe"\n',
          new_string: `2026-02-05 * "Cafe"\n; ${"x".repeat(LIMIT)}\n`,
        },
      ],
      (verb) =>
        expect.stringMatching(
          new RegExp(
            `^${verb}: extra\\.bean: file content must be at most 1 MiB`,
          ),
        ),
    ));

  it("names the file and line of a long amount an edit writes", () =>
    refuse(
      "updateLedgerFiles",
      [
        {
          path: "main.bean",
          old_string: '2026-01-05 * "Cafe"',
          new_string: '2026-01-05 * "Bakery"',
        },
        {
          path: "amounts.bean",
          old_string: "3000.00 USD",
          new_string: `${LONG} USD`,
        },
      ],
      (verb) =>
        `${verb}: amounts.bean:4: amount ${LONG} has more than 28 significant digits; the engine would read it back rounded`,
    ));

  it("counts the line in the text an earlier edit to the file produced", () =>
    refuse(
      "updateLedgerFiles",
      [
        {
          path: "amounts.bean",
          old_string: "placeholder\n",
          new_string: "placeholder\nmore\nlines\n",
        },
        {
          path: "amounts.bean",
          old_string: "3000.00 USD",
          new_string: `${LONG} USD`,
        },
      ],
      (verb) =>
        expect.stringMatching(
          new RegExp(`^${verb}: amounts\\.bean:6: amount `),
        ),
    ));

  it("names the file and line of a long amount a create writes", () =>
    refuse(
      "createLedgerFiles",
      [
        { path: "qa/one.bean", content: "; one\n" },
        {
          path: "qa/two.bean",
          content: `2026-01-02 * "raw"\n  Assets:Cash  ${LONG} USD\n  Equity:Initial\n`,
        },
      ],
      (verb) =>
        `${verb}: qa/two.bean:2: amount ${LONG} has more than 28 significant digits; the engine would read it back rounded`,
    ));

  it("names a whole-file update by its path", () =>
    refuse(
      "updateLedgerFiles",
      [
        { path: "main.bean", content: "; fine\n" },
        {
          path: "extra.bean",
          content: `; header\n2026-01-02 * "raw"\n  Assets:Cash  ${LONG} USD\n  Equity:Initial\n`,
        },
      ],
      (verb) =>
        expect.stringMatching(new RegExp(`^${verb}: extra\\.bean:3: amount `)),
    ));
});

/**
 * w31-routine/085. A batch creating files inside case-, Unicode-, or
 * invisible-character-colliding parent folders must be refused upfront on both
 * dry-run and commit, while multiple files in the exact same new folder remain
 * allowed.
 */
describe("colliding parent folders in createLedgerFiles (w31-routine/085)", () => {
  it.each([
    [
      "Reports/q1.bean",
      "reports/q2.bean",
      "reports/q2.bean already exists as Reports",
    ],
    [
      "Caf\u00e9/a.bean",
      "Cafe\u0301/b.bean",
      "Cafe\u0301/b.bean already exists as Caf\u00e9",
    ],
    [
      "dir\u200b/a.bean",
      "dir/b.bean",
      "dir/b.bean already exists as dir\u200b",
    ],
  ])(
    "refuses %j and %j with CONFLICT on dry_run and commit",
    async (first, second, expectedMessage) => {
      const f = await fixture();
      try {
        for (const dry_run of [true, false]) {
          const result = await f.client.callTool({
            name: "createLedgerFiles",
            arguments: {
              ledger: "alice/main",
              description: "create quarterly files",
              dry_run,
              files: [
                { path: first, content: "; a\n" },
                { path: second, content: "; b\n" },
              ],
            },
          });
          expect(result.isError).toBe(true);
          expect(result.structuredContent).toMatchObject({
            error: {
              code: "CONFLICT",
              message: expect.stringContaining(expectedMessage),
              hint: "macOS and Windows keep one of two names that differ only by letter case, accents or an invisible character.",
            },
          });
        }
        expect(f.changeLedgerFiles).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("allows creating multiple files inside the exact same new folder spelling", async () => {
    const f = await fixture();
    f.changeLedgerFiles.mockResolvedValue({
      data: { success: true, data: {} },
    });
    try {
      const preview = await f.client.callTool({
        name: "createLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "create quarterly files",
          dry_run: true,
          files: [
            { path: "Reports/q1.bean", content: "; a\n" },
            { path: "Reports/q2.bean", content: "; b\n" },
          ],
        },
      });
      expect(preview.isError).toBeFalsy();
      expect(f.changeLedgerFiles).not.toHaveBeenCalled();

      const committed = await f.client.callTool({
        name: "createLedgerFiles",
        arguments: {
          ledger: "alice/main",
          description: "create quarterly files",
          dry_run: false,
          files: [
            { path: "Reports/q1.bean", content: "; a\n" },
            { path: "Reports/q2.bean", content: "; b\n" },
          ],
        },
      });
      expect(committed.isError).toBeFalsy();
      expect(f.changeLedgerFiles).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });
});
