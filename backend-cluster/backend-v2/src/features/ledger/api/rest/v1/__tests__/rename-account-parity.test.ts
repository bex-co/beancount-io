import "reflect-metadata";
import { posix } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerMutationResolver } from "../../../resolvers/ledger-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { AccountRenameWorkflow } from "@/features/ledger/workflow/account-rename-workflow";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { formatError } from "@/server/graphql/format-error";
import { ForbiddenError, NotFoundError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

/**
 * w1/m43/t004 — `renameAccount` on REST, GraphQL and MCP, through the real
 * adapters and the real rename workflow over a fake repository: the same
 * inputs, previews, refusals and results on every surface.
 */

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const MAIN =
  'include "2026.bean"\n2026-01-01 open Assets:Bank:Checking USD\n2026-01-01 open Expenses:Coffee USD\n';
const YEAR =
  '2026-02-01 * "Coffee at Assets:Bank:Checking"\n  Expenses:Coffee  3 USD\n  Assets:Bank:Checking\n';
/** A non-Latin leaf, which stock Beancount and the hosted engine both load (w31-routine/013). */
const FOOD =
  '2026-01-01 open Expenses:Food:日本 USD\n2026-03-01 * "Ramen"\n  Expenses:Food:日本  12 USD\n  Expenses:Coffee\n';
const openAndClose = (account: string) =>
  `2026-08-30 open ${account} USD\n2026-08-31 close ${account}\n`;
/** Lines Beancount skips whole, one with an unmatched quote (w31-routine/099). */
const SKIPPED = [
  "2026-08-30 open Assets:Qa:Wallet USD",
  "# Assets:Qa:Wallet is the petty cash box",
  '2026-08-30 * "payee" "top-up"',
  "  Expenses:Coffee    1.00 USD",
  "  Assets:Qa:Wallet   -1.00 USD",
  '# a 5" ruler',
  '2026-08-31 * "payee" "paid from Assets:Qa:Wallet"',
  "  Expenses:Coffee    1.00 USD",
  "  Assets:Qa:Wallet   -1.00 USD",
  "",
].join("\n");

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

/** An assertion that fails before the rename and after it, naming `account` (w31-routine/114). */
const failingAssertion = (account: string) => ({
  message: `Balance failed for ${account}: expected 40.00 USD, got 49.75 USD`,
  source: { filename: "2026.bean", lineno: 4 },
});

/**
 * check_commodity's error for USD, which names the first account using it
 * (w31-routine/127): `Assets:Bank:Checking` before a rename to `Assets:Bank:Wells`,
 * and `Assets:Bank:Savings` after it.
 */
const missingUsd = (account: string) => ({
  message: `Missing Commodity directive for 'USD' in '${account}'`,
});
const SAVINGS = "2026-01-01 open Assets:Bank:Savings USD\n";

/**
 * A documents root, as Fava files an uploaded statement: each file in
 * `docs/Assets/Bank/Checking/` is a document of that account while an entry
 * names it (w31-routine/149).
 */
const DOCS_OPTION = 'option "documents" "docs"\n';
const STATEMENT = "docs/Assets/Bank/Checking/2026-08-15.statement.pdf";
const JOINT = "docs/Assets/Bank/Checking/Joint/2026-08-16.joint.pdf";

/**
 * Explicit `document` lines naming the moved files (w31-routine/181): from main.bean
 * at the root with `./`, and from a file in a subfolder by a relative and a
 * root-anchored path, one of them for an account the rename leaves alone.
 */
const MAIN_DOCUMENT = `2026-08-15 document Assets:Bank:Checking "./${STATEMENT}" ^stmt-aug\n`;
const STATEMENTS = [
  `2026-08-16 document Assets:Bank:Checking:Joint "../${JOINT}"`,
  `2026-08-16 document Expenses:Coffee "/${STATEMENT}" ; copied`,
  "",
].join("\n");

/**
 * Options that name equity accounts by their leaf under `Equity` (w31-routine/214):
 * every balance sheet books net income to `Equity:NetIncome`, and a time
 * filter books opening balances to `Equity:Opening`.
 */
const EQUITY_OPTIONS = [
  'option "account_current_earnings" "NetIncome"',
  'option "account_previous_balances" "Opening"',
  'option "title" "NetIncome"',
  "2026-01-01 open Equity:NetIncome",
  "2026-01-01 open Equity:Opening",
  "",
].join("\n");

/**
 * What the engine checks against the tree (w31-routine/027): a `document` line whose
 * file, resolved from its own file's folder, is not in the tree, and a
 * documents root `main.bean` declares that holds no file.
 */
function treeErrors(texts: ReadonlyMap<string, string>, tree: Set<string>) {
  const errors: {
    message: string;
    source: { filename: string; lineno: number };
  }[] = [];
  for (const [path, text] of texts) {
    text.split("\n").forEach((line, index) => {
      const source = { filename: path, lineno: index + 1 };
      const root = /^(?:\/\/\s*)?option "documents" "([^"]*)"/.exec(line)?.[1];
      if (root && ![...tree].some((file) => file.startsWith(`${root}/`))) {
        errors.push({
          message: `Document root '${root}' does not exist`,
          source,
        });
      }
      const rawTarget =
        /^\uFEFF?[ \t]*\d{4,}[-/]\d+[-/]\d+[ \t]*document[ \t]+[^\s"]+[ \t]*"((?:[^"\\]|\\[^\n])*)"/.exec(
          line,
        )?.[1];
      if (rawTarget === undefined) return;
      const target = rawTarget.replace(/\\(.)/g, (_, ch: string) =>
        ch === "n" ? "\n" : ch === "t" ? "\t" : ch === "r" ? "\r" : ch,
      );
      const file = posix
        .normalize(posix.join(posix.dirname(path), target))
        .replace(/^\/+/, "");
      if (!tree.has(target.startsWith("/") ? target.slice(1) : file)) {
        errors.push({ message: `Document file not found: ${target}`, source });
      }
    });
  }
  return errors;
}

async function fixture(
  options: {
    newErrors?: boolean;
    readOnly?: boolean;
    /** The ledger already fails an assertion on the account it renames. */
    failing?: boolean;
    /** The ledger declares no USD, and opens Assets:Bank:Savings in it. */
    undeclaredUsd?: boolean;
    /** main.bean declares the `docs` documents root, holding these files. */
    documents?: string[];
    /** Custom `option "documents"` line in main.bean (defaults to `DOCS_OPTION`). */
    documentsOption?: string;
    /** Lines main.bean adds after the documents option. */
    options?: string;
    /** main.bean and books/statements.bean name the statements (w31-routine/181). */
    documentLines?: boolean;
    /** Custom books/statements.bean content (w31-routine/571). */
    statements?: string;
    /** file-only.bean opens and closes this account, which no write opens. */
    fileOnly?: string;
    /** Lines main.bean starts with (w31-routine/214). */
    head?: string;
    /** budgets.bean, a loaded file of opens and budgets (w31-routine/437). */
    budgets?: string;
  } = {},
) {
  const files = new Map([
    [
      "main.bean",
      {
        content: `${options.head ?? ""}${
          options.documents
            ? `${options.documentsOption ?? DOCS_OPTION}${options.options ?? ""}${MAIN}${options.documentLines ? MAIN_DOCUMENT : ""}`
            : MAIN
        }`,
        sha: "sha-main",
      },
    ],
    ["2026.bean", { content: YEAR, sha: "sha-year" }],
    ["food.bean", { content: FOOD, sha: "sha-food" }],
    ["skipped.bean", { content: SKIPPED, sha: "sha-skipped" }],
    ...(options.undeclaredUsd
      ? [["savings.bean", { content: SAVINGS, sha: "sha-savings" }] as const]
      : []),
    ...(options.fileOnly
      ? [
          [
            "file-only.bean",
            { content: openAndClose(options.fileOnly), sha: "sha-file-only" },
          ] as const,
        ]
      : []),
    ...(options.budgets
      ? [
          [
            "budgets.bean",
            { content: options.budgets, sha: "sha-budgets" },
          ] as const,
        ]
      : []),
    ...(options.documentLines || options.statements !== undefined
      ? [
          [
            "books/statements.bean",
            {
              content: options.statements ?? STATEMENTS,
              sha: "sha-statements",
            },
          ] as const,
        ]
      : []),
  ]);
  const texts = new Map(
    [...files].map(([path, { content }]) => [path, content]),
  );
  const tree = new Set([...files.keys(), ...(options.documents ?? [])]);
  const commits: {
    operation: string;
    path: string;
    content?: string | null;
    from_path?: string;
    sha?: string | null;
  }[][] = [];
  /** Every path whose content was read, statements included. */
  const reads: string[] = [];
  const ledgerRepo = {
    projectedSourceFiles: async () => [...files.keys()],
    // One level, as the repo service lists it: a folder Git does not have is
    // NOT_FOUND.
    listDirContent: async ({ dirPath }: { dirPath?: string }) => {
      const prefix = dirPath ? `${dirPath}/` : "";
      const entries = new Map<string, { path: string; type: string }>();
      for (const path of [...files.keys(), ...(options.documents ?? [])]) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...below] = path.slice(prefix.length).split("/");
        const child = `${prefix}${name}`;
        entries.set(child, {
          path: child,
          type: below.length > 0 ? "dir" : "file",
        });
      }
      if (entries.size === 0) throw new NotFoundError(`Directory '${dirPath}'`);
      return [...entries.values()].map((entry) => ({
        ...entry,
        name: entry.path.split("/").pop(),
        size: 1,
        sha: `sha-${entry.path}`,
        lastCommitSha: null,
      }));
    },
    getFilesContent: async ({ paths }: { paths: string[] }) => {
      reads.push(...paths);
      return paths.map((path) => ({ path, ...files.get(path)! }));
    },
    checkProjectedFiles: async ({
      overlays,
    }: {
      overlays: { path: string; content: string | null }[];
    }) => [
      ...treeErrors(
        new Map([
          ...texts,
          ...overlays.flatMap(({ path, content }) =>
            content === null ? [] : [[path, content] as const],
          ),
        ]),
        new Set([
          ...[...tree].filter(
            (path) =>
              !overlays.some(
                (overlay) => overlay.path === path && overlay.content === null,
              ),
          ),
          ...overlays.flatMap(({ path, content }) =>
            content === null ? [] : [path],
          ),
        ]),
      ),
      ...(options.undeclaredUsd
        ? [
            missingUsd(
              overlays.length > 0
                ? "Assets:Bank:Savings"
                : "Assets:Bank:Checking",
            ),
          ]
        : []),
      ...(options.failing
        ? [
            failingAssertion(
              overlays.length > 0 ? "Assets:Bank:Main" : "Assets:Bank:Checking",
            ),
          ]
        : []),
      ...(overlays.length > 0 && options.newErrors
        ? [
            {
              message:
                "Invalid reference to unknown account 'Assets:Bank:Main'",
            },
          ]
        : []),
    ],
    changeGeneratedFiles: async ({
      operations,
    }: {
      operations: (typeof commits)[number];
    }) => {
      commits.push(operations);
      return { commit: `c${commits.length}` };
    },
  };
  const ledgerData = {
    getErrors: async () => [
      ...treeErrors(texts, tree),
      ...(options.undeclaredUsd ? [missingUsd("Assets:Bank:Checking")] : []),
      ...(options.failing ? [failingAssertion("Assets:Bank:Checking")] : []),
    ],
  };
  // The ledger's accounts: those an `open` in its files opens, as they stand.
  const ledgerAccount = {
    getAccounts: async () => [
      ...new Set(
        [...texts.values()].flatMap((text) =>
          [...text.matchAll(/^\S+ open (\S+)/gmu)].map((match) => match[1]!),
        ),
      ),
    ],
  };
  const authorization = {
    authorizeOrThrow: async () => {
      if (options.readOnly)
        throw new ForbiddenError(
          "Write access to ledger alice/main is required",
        );
    },
  };
  const workflow = new LedgerWorkflow(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    ledgerData as never,
    {} as never,
    {} as never,
    config,
    authorization as never,
    undefined,
    new AccountRenameWorkflow(
      ledgerRepo as never,
      ledgerData as never,
      ledgerAccount,
      authorization as never,
      // No bank connections on this ledger.
      { list: async () => [], remap: async () => {} },
    ),
  );
  resolver = new LedgerMutationResolver(workflow);
  const rest = await startV1TestServer(
    { workflows: { ledger: workflow }, services: {} } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    {
      identity,
      ledgerWorkflow: workflow,
      services: {},
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "rename-account-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const call = async (surface: string, args: Record<string, unknown>) => {
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/rename-account`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(args),
        },
      );
      const body = (await response.json()) as Record<string, unknown> & {
        error?: { code?: string; message?: string };
      };
      return {
        success: response.status === 200,
        result: body,
        code: body.error?.code,
        message: body.error?.message,
      };
    }
    if (surface === "gql") {
      const result = await graphql({
        schema,
        source:
          'mutation($from:String!,$to:String!,$dryRun:Boolean,$allowInvalid:Boolean) { renameLedgerAccount(ledgerId:"alice/main",from:$from,to:$to,dryRun:$dryRun,allowInvalid:$allowInvalid) { message dryRun from to commit valid newErrors { message source } accounts { from to } files { path changes { line before after } } documents { from to } bankMappings { plaidAccount from to updated } } }',
        variableValues: args,
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const error = result.errors?.[0];
      return {
        success: !result.errors,
        result: result.data?.renameLedgerAccount as
          | Record<string, unknown>
          | undefined,
        code: error
          ? formatError(error.toJSON(), error).extensions?.code
          : undefined,
        message: error?.message,
      };
    }
    const { dryRun, allowInvalid, ...others } = args;
    const result = await client.callTool({
      name: "renameAccount",
      arguments: {
        ...others,
        ...(dryRun === undefined ? {} : { dry_run: dryRun }),
        ...(allowInvalid === undefined ? {} : { allow_invalid: allowInvalid }),
      },
    });
    const structured = result.structuredContent as {
      result?: Record<string, unknown>;
      error?: { code?: string; message?: string };
    };
    return {
      success: !result.isError,
      result: structured?.result,
      code: structured?.error?.code,
      message: structured?.error?.message,
    };
  };
  return {
    files,
    commits,
    reads,
    call,
    close: async () => {
      await client.close();
      await rest.close();
    },
  };
}

const SURFACES = ["rest", "gql", "mcp"] as const;
const RENAME = { from: "Assets:Bank:Checking", to: "Assets:Bank:Main" };

describe.each(SURFACES)("renameAccount on %s (w1/m43)", (surface) => {
  it("renames every loaded file in one commit and names the lines it changed", async () => {
    const env = await fixture();
    try {
      const { success, result } = await env.call(surface, RENAME);
      expect(success).toBe(true);
      expect(env.commits).toHaveLength(1);
      expect(env.commits[0].map((op) => [op.path, op.sha])).toEqual([
        ["main.bean", "sha-main"],
        ["2026.bean", "sha-year"],
      ]);
      expect(env.commits[0][1].content).toContain(
        '"Coffee at Assets:Bank:Checking"',
      );
      expect(result).toMatchObject({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        commit: "c1",
        accounts: [{ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" }],
        documents: [],
        bankMappings: [],
      });
      expect(
        (result!.files as { path: string; changes: { line: number }[] }[]).map(
          (f) => [f.path, f.changes.map((c) => c.line)],
        ),
      ).toEqual([
        ["main.bean", [2]],
        ["2026.bean", [3]],
      ]);
    } finally {
      await env.close();
    }
  });

  it("previews a breaking rename as invalid without allowInvalid, committing nothing", async () => {
    const env = await fixture({ newErrors: true });
    try {
      const { success, result } = await env.call(surface, {
        ...RENAME,
        dryRun: true,
      });
      expect(success).toBe(true);
      // MCP nests the verdict under validation; REST and GraphQL flatten it.
      const verdict =
        (result as { valid?: boolean; validation?: { valid: boolean } }) ?? {};
      expect(verdict.valid ?? verdict.validation?.valid).toBe(false);
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  it("still refuses the commit of a breaking rename unless allowInvalid, committing nothing", async () => {
    const env = await fixture({ newErrors: true });
    try {
      const refused = await env.call(surface, RENAME);
      expect(refused).toMatchObject({
        success: false,
        code: "VALIDATION_FAILED",
      });
      expect(env.commits).toHaveLength(0);
      const forced = await env.call(surface, { ...RENAME, allowInvalid: true });
      expect(forced.success).toBe(true);
      expect(env.commits).toHaveLength(1);
    } finally {
      await env.close();
    }
  });

  it("previews and commits a rename whose account already fails an assertion, with no allowInvalid (w31-routine/114)", async () => {
    const env = await fixture({ failing: true });
    try {
      const preview = await env.call(surface, { ...RENAME, dryRun: true });
      expect(preview.success).toBe(true);
      // MCP nests the verdict under validation; REST and GraphQL flatten it.
      const verdict = preview.result as {
        valid?: boolean;
        newErrors?: unknown[];
        validation?: { valid: boolean; newErrors: unknown[] };
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
      expect(verdict.newErrors ?? verdict.validation?.newErrors).toEqual([]);
      expect(env.commits).toHaveLength(0);
      const renamed = await env.call(surface, RENAME);
      expect(renamed.success).toBe(true);
      expect(renamed.result).toMatchObject({ commit: "c1" });
      if (surface === "mcp") {
        expect(renamed.result?.summary).toMatch(/No new bean-check errors\.$/);
      }
      expect(env.commits).toHaveLength(1);
    } finally {
      await env.close();
    }
  });

  it("previews and commits a rename that makes another account the first to use an undeclared currency (w31-routine/127)", async () => {
    const env = await fixture({ undeclaredUsd: true });
    const rename = { from: "Assets:Bank:Checking", to: "Assets:Bank:Wells" };
    try {
      const preview = await env.call(surface, { ...rename, dryRun: true });
      expect(preview.success).toBe(true);
      const verdict = preview.result as {
        valid?: boolean;
        newErrors?: unknown[];
        validation?: { valid: boolean; newErrors: unknown[] };
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
      expect(verdict.newErrors ?? verdict.validation?.newErrors).toEqual([]);
      expect(env.commits).toHaveLength(0);
      const renamed = await env.call(surface, rename);
      expect(renamed.success).toBe(true);
      expect(env.commits).toHaveLength(1);
    } finally {
      await env.close();
    }
  });

  it("still refuses an error the rename adds beside one the account already had (w31-routine/114)", async () => {
    const env = await fixture({ failing: true, newErrors: true });
    try {
      const refused = await env.call(surface, RENAME);
      expect(refused).toMatchObject({
        success: false,
        code: "VALIDATION_FAILED",
      });
      expect(refused.message).toContain("1 new bean-check error");
      expect(refused.message).toContain("unknown account 'Assets:Bank:Main'");
      expect(refused.message).not.toContain("Balance failed");
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  it("previews and commits a non-Latin leaf renamed in and out (w31-routine/013)", async () => {
    const env = await fixture();
    try {
      const preview = await env.call(surface, {
        from: "Expenses:Food:日本",
        to: "Expenses:Food:食品",
        dryRun: true,
      });
      expect(preview.success).toBe(true);
      const verdict = preview.result as {
        valid?: boolean;
        validation?: { valid: boolean };
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
      expect(preview.result).toMatchObject({
        accounts: [{ from: "Expenses:Food:日本", to: "Expenses:Food:食品" }],
        files: [
          {
            path: "food.bean",
            changes: [
              { line: 1, after: "2026-01-01 open Expenses:Food:食品 USD" },
              { line: 3, after: "  Expenses:Food:食品  12 USD" },
            ],
          },
        ],
      });
      expect(env.commits).toHaveLength(0);
      const renamed = await env.call(surface, {
        from: "Expenses:Food:日本",
        to: "Expenses:Food:Japan",
      });
      expect(renamed.success).toBe(true);
      expect(env.commits).toEqual([
        [
          {
            operation: "update",
            path: "food.bean",
            content: FOOD.replaceAll(
              "Expenses:Food:日本",
              "Expenses:Food:Japan",
            ),
            sha: "sha-food",
          },
        ],
      ]);
    } finally {
      await env.close();
    }
  });

  it("leaves lines Beancount skips and the narrations after them alone, renaming every posting (w31-routine/099)", async () => {
    const env = await fixture();
    try {
      const wallet = { from: "Assets:Qa:Wallet", to: "Assets:Qa:Purse" };
      const preview = await env.call(surface, { ...wallet, dryRun: true });
      expect(preview.success).toBe(true);
      const verdict = preview.result as {
        valid?: boolean;
        validation?: { valid: boolean };
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
      expect(preview.result).toMatchObject({
        files: [
          {
            path: "skipped.bean",
            changes: [
              { line: 1, after: "2026-08-30 open Assets:Qa:Purse USD" },
              { line: 5, after: "  Assets:Qa:Purse   -1.00 USD" },
              { line: 9, after: "  Assets:Qa:Purse   -1.00 USD" },
            ],
          },
        ],
      });
      expect(env.commits).toHaveLength(0);
      const renamed = await env.call(surface, wallet);
      expect(renamed.success).toBe(true);
      const lines = SKIPPED.split("\n");
      for (const index of [0, 4, 8]) {
        lines[index] = lines[index].replace("Wallet", "Purse");
      }
      expect(env.commits).toEqual([
        [
          {
            operation: "update",
            path: "skipped.bean",
            content: lines.join("\n"),
            sha: "sha-skipped",
          },
        ],
      ]);
    } finally {
      await env.close();
    }
  });

  it.each([
    ["a lowercase ASCII start", "Expenses:Food:coffee"],
    ["a non-Latin first component", "Expenses:日本"],
    ["a lowercase non-ASCII start", "Expenses:Food:épargne"],
    ["a currency symbol start", "Expenses:Food:€"],
    ["an emoji start", "Expenses:Food:😀"],
    ["an em-dash start", "Expenses:Food:—"],
    ["a zero-width space", "Expenses:Food:Foo\u200bBar"],
    ["a Persian digit start", "Expenses:Food:۱۲۳۴"],
    ["an Arabic-Indic digit first component", "Expenses:١٢"],
    ["a full-width digit start", "Expenses:Food:１２"],
    ["a Devanagari digit start", "Expenses:Food:२०२६"],
  ])(
    "refuses a to with %s by BAD_USER_INPUT, stating the rule (w31-routine/013, w31-routine/081, w31-routine/212)",
    async (_case, to) => {
      const env = await fixture();
      try {
        const refused = await env.call(surface, {
          from: "Expenses:Food:日本",
          to,
          dryRun: true,
        });
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });
        expect(refused.message).toContain(
          `to "${to}" is not an account name Beancount loads.`,
        );
        expect(refused.message).toContain(
          "the first component starts with a capital letter or a digit 0–9",
        );
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    },
  );

  // w31-routine/284: an account of short words formed no run long enough for the
  // w1/225 bound, so the refusal quoted all 1,889 characters of it.
  it("refuses a from of short words quoting it bounded", async () => {
    const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
    const from = `Assets:${words}`;
    const env = await fixture();
    try {
      const refused = await env.call(surface, {
        from,
        to: "Assets:Bank:Main",
        dryRun: true,
      });
      expect(refused).toMatchObject({ success: false, code: "BAD_USER_INPUT" });
      expect(refused.message).toContain(`from "${from.slice(0, 120)}…" is`);
      // The rest is the account-name rule, ours to state in full.
      expect(refused.message).not.toContain("w399");
      expect(refused.message!.length).toBeLessThan(800);
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  // Stock Beancount and the hosted engine load each of these and no write
  // opens one (w31-routine/212, w23-routine/583).
  it.each(["Assets:Cash:۱۲۳۴", "Assets:Cash:épargne", "Assets:Cash:🍕"])(
    "renames out of %s",
    async (from) => {
      const env = await fixture({ fileOnly: from });
      const rename = { from, to: "Assets:Cash:N1234" };
      try {
        const preview = await env.call(surface, { ...rename, dryRun: true });
        expect(preview.success).toBe(true);
        expect(preview.result).toMatchObject({
          files: [
            {
              path: "file-only.bean",
              changes: [
                { line: 1, after: "2026-08-30 open Assets:Cash:N1234 USD" },
                { line: 2, after: "2026-08-31 close Assets:Cash:N1234" },
              ],
            },
          ],
        });
        expect(env.commits).toHaveLength(0);
        const renamed = await env.call(surface, rename);
        expect(renamed.success).toBe(true);
        expect(env.commits).toEqual([
          [
            {
              operation: "update",
              path: "file-only.bean",
              content: openAndClose(rename.to),
              sha: "sha-file-only",
            },
          ],
        ]);
      } finally {
        await env.close();
      }
    },
  );

  it.each([
    "Expenses:Food:Épargne",
    "Expenses:Food:Café",
    "Expenses:Food:خانه‌ها",
  ])(
    "accepts valid Unicode target %s on preview (w31-routine/081)",
    async (to) => {
      const env = await fixture();
      try {
        const preview = await env.call(surface, {
          from: "Expenses:Food:日本",
          to,
          dryRun: true,
        });
        expect(preview.success).toBe(true);
        const verdict = preview.result as {
          valid?: boolean;
          validation?: { valid: boolean };
        };
        expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    },
  );

  it("moves the account's documents folder in the same commit and lists each move (w31-routine/149)", async () => {
    const env = await fixture({ documents: [STATEMENT, JOINT] });
    const moves = [
      {
        from: STATEMENT,
        to: "docs/Assets/Bank/Main/2026-08-15.statement.pdf",
      },
      { from: JOINT, to: "docs/Assets/Bank/Main/Joint/2026-08-16.joint.pdf" },
    ];
    try {
      const preview = await env.call(surface, { ...RENAME, dryRun: true });
      expect(preview.success).toBe(true);
      expect(preview.result).toMatchObject({
        message:
          "Would rename Assets:Bank:Checking to Assets:Bank:Main: 2 lines in 2 files, 2 documents moved",
        documents: moves,
      });
      expect(env.commits).toHaveLength(0);
      const renamed = await env.call(surface, RENAME);
      expect(renamed.success).toBe(true);
      expect(renamed.result).toMatchObject({
        message:
          "Renamed Assets:Bank:Checking to Assets:Bank:Main: 2 lines in 2 files, 2 documents moved",
        documents: moves,
        commit: "c1",
      });
      // One commit: the rewritten files, then each move at its listed sha.
      expect(env.commits).toHaveLength(1);
      expect(env.commits[0].map((op) => [op.operation, op.path])).toEqual([
        ["update", "main.bean"],
        ["update", "2026.bean"],
        ["move", moves[0].to],
        ["move", moves[1].to],
      ]);
      expect(env.commits[0].slice(2)).toEqual([
        {
          operation: "move",
          path: moves[0].to,
          from_path: STATEMENT,
          sha: `sha-${STATEMENT}`,
        },
        {
          operation: "move",
          path: moves[1].to,
          from_path: JOINT,
          sha: `sha-${JOINT}`,
        },
      ]);
      if (surface === "mcp") {
        expect(renamed.result?.summary).toMatch(/, 2 documents moved\./);
        expect(renamed.result?.wrote).toEqual(
          [
            "main.bean",
            "2026.bean",
            moves[0].to,
            STATEMENT,
            moves[1].to,
            JOINT,
          ].map((path) => ({ path })),
        );
      }
    } finally {
      await env.close();
    }
  });

  it("moves the folders of every account under a renamed parent (w31-routine/149)", async () => {
    const env = await fixture({ documents: [STATEMENT, JOINT] });
    try {
      const renamed = await env.call(surface, {
        from: "Assets:Bank",
        to: "Assets:Vault",
      });
      expect(renamed.success).toBe(true);
      expect(renamed.result).toMatchObject({
        accounts: [
          { from: "Assets:Bank:Checking", to: "Assets:Vault:Checking" },
        ],
        documents: [
          {
            from: STATEMENT,
            to: "docs/Assets/Vault/Checking/2026-08-15.statement.pdf",
          },
          {
            from: JOINT,
            to: "docs/Assets/Vault/Checking/Joint/2026-08-16.joint.pdf",
          },
        ],
      });
      expect(env.commits).toHaveLength(1);
    } finally {
      await env.close();
    }
  });

  it("refuses a rename onto a documents folder that already holds a file, committing nothing (w31-routine/149)", async () => {
    const held = "docs/Assets/Bank/Main/2025-12-31.old.pdf";
    const env = await fixture({ documents: [STATEMENT, held] });
    try {
      for (const dryRun of [true, false]) {
        const refused = await env.call(surface, { ...RENAME, dryRun });
        expect(refused).toMatchObject({
          success: false,
          code: "BAD_USER_INPUT",
        });
        expect(refused.message).toContain(
          `${held} is already in docs/Assets/Bank/Main, the documents folder of Assets:Bank:Main`,
        );
      }
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  // w31-routine/586: parent → child and child → parent renames enforce the
  // target documents-folder collision check identically on REST, GraphQL and MCP.
  describe("ancestor and descendant documents folders (w31-routine/586)", () => {
    const VAULT_OPEN = "2026-01-01 open Assets:Vault USD\n";
    const VAULT_STMT = "docs/Assets/Vault/2026-01-01.stmt.txt";
    const VAULT_CHECKING_STMT =
      "docs/Assets/Vault/Checking/2026-01-02.stmt.txt";
    const BANK_STMT = "docs/Assets/Bank/2026-01-01.stmt.txt";

    it("refuses parent to child when the target child folder already holds a file, committing nothing", async () => {
      const env = await fixture({
        documents: [VAULT_STMT, VAULT_CHECKING_STMT],
        options: VAULT_OPEN,
      });
      try {
        for (const dryRun of [true, false]) {
          const refused = await env.call(surface, {
            from: "Assets:Vault",
            to: "Assets:Vault:Checking",
            dryRun,
          });
          expect(refused).toMatchObject({
            success: false,
            code: "BAD_USER_INPUT",
          });
          expect(refused.message).toContain(
            `${VAULT_CHECKING_STMT} is already in docs/Assets/Vault/Checking, the documents folder of Assets:Vault:Checking`,
          );
        }
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    });

    it("moves parent documents into a new child folder when the child folder does not exist", async () => {
      const env = await fixture({
        documents: [VAULT_STMT],
        options: VAULT_OPEN,
      });
      const moved = "docs/Assets/Vault/Checking/2026-01-01.stmt.txt";
      try {
        const preview = await env.call(surface, {
          from: "Assets:Vault",
          to: "Assets:Vault:Checking",
          dryRun: true,
        });
        expect(preview.success).toBe(true);
        expect(preview.result).toMatchObject({
          documents: [{ from: VAULT_STMT, to: moved }],
        });
        expect(env.commits).toHaveLength(0);

        const renamed = await env.call(surface, {
          from: "Assets:Vault",
          to: "Assets:Vault:Checking",
        });
        expect(renamed.success).toBe(true);
        expect(renamed.result).toMatchObject({
          documents: [{ from: VAULT_STMT, to: moved }],
          commit: "c1",
        });
        expect(env.commits).toHaveLength(1);
        expect(env.commits[0].filter((op) => op.operation === "move")).toEqual([
          {
            operation: "move",
            path: moved,
            from_path: VAULT_STMT,
            sha: `sha-${VAULT_STMT}`,
          },
        ]);
      } finally {
        await env.close();
      }
    });

    it("moves child documents up into an empty parent folder and refuses when the parent already holds a file", async () => {
      const emptyParent = await fixture({ documents: [STATEMENT] });
      const moved = "docs/Assets/Bank/2026-08-15.statement.pdf";
      try {
        const preview = await emptyParent.call(surface, {
          from: "Assets:Bank:Checking",
          to: "Assets:Bank",
          dryRun: true,
        });
        expect(preview.success).toBe(true);
        expect(preview.result).toMatchObject({
          documents: [{ from: STATEMENT, to: moved }],
        });
        expect(emptyParent.commits).toHaveLength(0);

        const renamed = await emptyParent.call(surface, {
          from: "Assets:Bank:Checking",
          to: "Assets:Bank",
        });
        expect(renamed.success).toBe(true);
        expect(renamed.result).toMatchObject({
          documents: [{ from: STATEMENT, to: moved }],
          commit: "c1",
        });
        expect(emptyParent.commits).toHaveLength(1);
      } finally {
        await emptyParent.close();
      }

      const occupiedParent = await fixture({
        documents: [STATEMENT, BANK_STMT],
      });
      try {
        for (const dryRun of [true, false]) {
          const refused = await occupiedParent.call(surface, {
            from: "Assets:Bank:Checking",
            to: "Assets:Bank",
            dryRun,
          });
          expect(refused).toMatchObject({
            success: false,
            code: "BAD_USER_INPUT",
          });
          expect(refused.message).toContain(
            `${BANK_STMT} is already in docs/Assets/Bank, the documents folder of Assets:Bank`,
          );
        }
        expect(occupiedParent.commits).toHaveLength(0);
      } finally {
        await occupiedParent.close();
      }
    });
  });

  it("renames as before when the documents root has no folder for the account (w31-routine/149)", async () => {
    const env = await fixture({ documents: [STATEMENT] });
    try {
      const renamed = await env.call(surface, {
        from: "Expenses:Coffee",
        to: "Expenses:Cafe",
      });
      expect(renamed.success).toBe(true);
      expect(renamed.result).toMatchObject({ documents: [] });
      expect(renamed.result!.message).not.toContain("moved");
      expect(env.commits).toHaveLength(1);
      expect(env.commits[0].every((op) => op.operation === "update")).toBe(
        true,
      );
    } finally {
      await env.close();
    }
  });

  it("moves a documents folder stored decomposed, as discovery reads it (w31-routine/429)", async () => {
    // macOS often stores `Café` as `Cafe` and U+0301; stock discovery reads
    // the folder NFKC-normalized, so its statements are `Expenses:Café`'s.
    const cafe = "Expenses:Café".normalize("NFC");
    const receipt = `docs/Expenses/${"Café".normalize("NFD")}/2026-08-15.receipt.pdf`;
    const moved = "docs/Expenses/Bistro/2026-08-15.receipt.pdf";
    const env = await fixture({
      documents: [receipt],
      options: `2026-01-01 open ${cafe} USD\n`,
    });
    try {
      const preview = await env.call(surface, {
        from: cafe,
        to: "Expenses:Bistro",
        dryRun: true,
      });
      expect(preview.success).toBe(true);
      expect(preview.result).toMatchObject({
        documents: [{ from: receipt, to: moved }],
      });
      expect(env.commits).toHaveLength(0);
      const renamed = await env.call(surface, {
        from: cafe,
        to: "Expenses:Bistro",
      });
      expect(renamed.success).toBe(true);
      expect(renamed.result).toMatchObject({
        accounts: [{ from: cafe, to: "Expenses:Bistro" }],
        documents: [{ from: receipt, to: moved }],
        commit: "c1",
      });
      expect(env.commits).toHaveLength(1);
      expect(env.commits[0].filter((op) => op.operation === "move")).toEqual([
        {
          operation: "move",
          path: moved,
          from_path: receipt,
          sha: `sha-${receipt}`,
        },
      ]);
    } finally {
      await env.close();
    }
  });

  it("rewrites each document line naming a moved file, previewing and committing a ledger that checks clean (w31-routine/181)", async () => {
    const env = await fixture({
      documents: [STATEMENT, JOINT],
      documentLines: true,
    });
    const moved = "docs/Assets/Bank/Main/2026-08-15.statement.pdf";
    const joint = "docs/Assets/Bank/Main/Joint/2026-08-16.joint.pdf";
    const rewritten = {
      main: `2026-08-15 document Assets:Bank:Main "./${moved}" ^stmt-aug`,
      joint: `2026-08-16 document Assets:Bank:Main:Joint "../${joint}"`,
      coffee: `2026-08-16 document Expenses:Coffee "/${moved}" ; copied`,
    };
    try {
      const preview = await env.call(surface, { ...RENAME, dryRun: true });
      expect(preview.success).toBe(true);
      const verdict = preview.result as {
        valid?: boolean;
        newErrors?: unknown[];
        validation?: { valid: boolean; newErrors: unknown[] };
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
      expect(verdict.newErrors ?? verdict.validation?.newErrors).toEqual([]);
      expect(preview.result).toMatchObject({
        message:
          "Would rename Assets:Bank:Checking to Assets:Bank:Main: 5 lines in 3 files, 2 documents moved",
        files: [
          {
            path: "main.bean",
            changes: [
              { line: 3, after: "2026-01-01 open Assets:Bank:Main USD" },
              {
                line: 5,
                before: MAIN_DOCUMENT.trimEnd(),
                after: rewritten.main,
              },
            ],
          },
          { path: "2026.bean", changes: [{ line: 3 }] },
          {
            path: "books/statements.bean",
            changes: [
              { line: 1, after: rewritten.joint },
              { line: 2, after: rewritten.coffee },
            ],
          },
        ],
        documents: [
          { from: STATEMENT, to: moved },
          { from: JOINT, to: joint },
        ],
      });
      expect(env.commits).toHaveLength(0);

      const renamed = await env.call(surface, RENAME);
      expect(renamed.success).toBe(true);
      expect(renamed.result).toMatchObject({ commit: "c1" });
      expect(env.commits).toHaveLength(1);
      const [main, , statements, ...moves] = env.commits[0];
      expect(main.content).toContain(`\n${rewritten.main}\n`);
      expect(statements).toEqual({
        operation: "update",
        path: "books/statements.bean",
        content: `${rewritten.joint}\n${rewritten.coffee}\n`,
        sha: "sha-statements",
      });
      expect(moves.map((op) => [op.operation, op.from_path, op.path])).toEqual([
        ["move", STATEMENT, moved],
        ["move", JOINT, joint],
      ]);
    } finally {
      await env.close();
    }
  });

  // w31-routine/571: date-glued, indented, BOM-line-1, and escape-bearing
  // `document` lines naming moved files are rewritten cleanly across all three
  // surfaces with valid: true and 0 new errors.
  it("rewrites date-glued, indented, BOM-prefixed, and escape-bearing document lines across surfaces (w31-routine/571)", async () => {
    const TAB_STMT = "docs/Assets/Bank/Checking/2026-08-17\tstmt.pdf";
    const TAB_MOVED = "docs/Assets/Bank/Main/2026-08-17\tstmt.pdf";
    const moved = "docs/Assets/Bank/Main/2026-08-15.statement.pdf";
    const env = await fixture({
      documents: [STATEMENT, TAB_STMT],
      statements: [
        `\uFEFF2026-08-15document Assets:Bank:Checking "../${STATEMENT}"`,
        `  2026-08-16 document Assets:Bank:Checking "../docs/Assets/Bank/Checking/2026-08-17\\tstmt.pdf"`,
        `2026-08-17document Expenses:Coffee"../${STATEMENT}"`,
        "",
      ].join("\n"),
    });
    const expected = [
      `\uFEFF2026-08-15document Assets:Bank:Main "../${moved}"`,
      `  2026-08-16 document Assets:Bank:Main "../docs/Assets/Bank/Main/2026-08-17\\tstmt.pdf"`,
      `2026-08-17document Expenses:Coffee"../${moved}"`,
      "",
    ].join("\n");
    try {
      const preview = await env.call(surface, { ...RENAME, dryRun: true });
      expect(preview.success).toBe(true);
      const verdict = preview.result as {
        valid?: boolean;
        newErrors?: unknown[];
        validation?: { valid: boolean; newErrors: unknown[] };
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
      expect(verdict.newErrors ?? verdict.validation?.newErrors).toEqual([]);

      const renamed = await env.call(surface, RENAME);
      expect(renamed.success).toBe(true);
      const statementsOp = env.commits[0].find(
        (op) => op.path === "books/statements.bean",
      );
      expect(statementsOp?.content).toBe(expected);
      expect(
        env.commits[0]
          .filter((op) => op.operation === "move")
          .map((op) => [op.from_path, op.path]),
      ).toEqual([
        [STATEMENT, moved],
        [TAB_STMT, TAB_MOVED],
      ]);
    } finally {
      await env.close();
    }
  });

  it("checks the tree the moves leave: a documents root inside the moved folder refuses the commit (w31-routine/181)", async () => {
    const archive = "docs/Assets/Bank/Checking/archive";
    const env = await fixture({
      documents: [STATEMENT, `${archive}/2025-12-31.old.pdf`],
      options: `option "documents" "${archive}"\n`,
    });
    const gone = `Document root '${archive}' does not exist`;
    try {
      const preview = await env.call(surface, { ...RENAME, dryRun: true });
      expect(preview.success).toBe(true);
      const verdict = preview.result as {
        valid?: boolean;
        newErrors?: { message: string }[];
        validation?: { valid: boolean; newErrors: { message: string }[] };
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(false);
      expect(
        (verdict.newErrors ?? verdict.validation?.newErrors)?.map(
          (error) => error.message,
        ),
      ).toEqual([gone]);
      const refused = await env.call(surface, RENAME);
      expect(refused).toMatchObject({
        success: false,
        code: "VALIDATION_FAILED",
      });
      expect(refused.message).toContain(gone);
      expect(env.commits).toHaveLength(0);
      const forced = await env.call(surface, { ...RENAME, allowInvalid: true });
      expect(forced.success).toBe(true);
      expect(env.commits).toHaveLength(1);
    } finally {
      await env.close();
    }
  });

  it("rewrites the option that names the account by its equity leaf, previewing and committing it (w31-routine/214)", async () => {
    const env = await fixture({ head: EQUITY_OPTIONS });
    const rename = { from: "Equity:NetIncome", to: "Equity:CurrentYear" };
    const earnings = 'option "account_current_earnings" "CurrentYear"';
    try {
      const preview = await env.call(surface, { ...rename, dryRun: true });
      expect(preview.success).toBe(true);
      expect(preview.result).toMatchObject({
        message:
          "Would rename Equity:NetIncome to Equity:CurrentYear: 2 lines in 1 file",
        accounts: [rename],
        files: [
          {
            path: "main.bean",
            changes: [
              {
                line: 1,
                before: 'option "account_current_earnings" "NetIncome"',
                after: earnings,
              },
              {
                line: 4,
                before: "2026-01-01 open Equity:NetIncome",
                after: "2026-01-01 open Equity:CurrentYear",
              },
            ],
          },
        ],
      });
      expect(env.commits).toHaveLength(0);

      const renamed = await env.call(surface, rename);
      expect(renamed.success).toBe(true);
      expect(renamed.result).toMatchObject({ commit: "c1" });
      expect(env.commits[0]).toEqual([
        {
          operation: "update",
          path: "main.bean",
          content: `${EQUITY_OPTIONS.replace(
            'option "account_current_earnings" "NetIncome"',
            earnings,
          ).replace(
            "open Equity:NetIncome",
            "open Equity:CurrentYear",
          )}${MAIN}`,
          sha: "sha-main",
        },
      ]);
    } finally {
      await env.close();
    }
  });

  it("refuses a new name the option cannot hold, committing nothing (w31-routine/214)", async () => {
    const env = await fixture({ head: EQUITY_OPTIONS });
    try {
      const refused = await env.call(surface, {
        from: "Equity:NetIncome",
        to: "Equity:Earnings:日本",
        dryRun: true,
      });
      expect(refused).toMatchObject({ success: false, code: "BAD_USER_INPUT" });
      expect(refused.message).toContain(
        'option "account_current_earnings" "NetIncome"',
      );
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  // w31-routine/573: syntax-recovered `option "documents"`, `option "name_equity"`,
  // and `option "account_current_*"` directives are honored across REST,
  // GraphQL, and MCP.
  it("honors syntax-recovered documents, name_equity, and equity leaf options across surfaces (w31-routine/573)", async () => {
    const recoveredHead = [
      '// option "name_equity" "Kapital"',
      '// option "account_current_earnings" "Earnings:QA" ; keep',
      "2026-01-01 open Kapital:Earnings:QA USD",
      "",
    ].join("\n");
    const stmt = "docs/Kapital/Earnings/QA/2026-01-15.stmt.txt";
    const movedStmt = "docs/Kapital/Earnings/New/2026-01-15.stmt.txt";
    const env = await fixture({
      head: recoveredHead,
      documents: [stmt],
      documentsOption: '// option "documents" "docs"\n',
    });
    const rename = { from: "Kapital:Earnings:QA", to: "Kapital:Earnings:New" };
    try {
      const preview = await env.call(surface, { ...rename, dryRun: true });
      expect(preview.success).toBe(true);
      const verdict = preview.result as {
        valid?: boolean;
        newErrors?: unknown[];
        validation?: { valid: boolean; newErrors: unknown[] };
        documents?: { from: string; to: string }[];
      };
      expect(verdict.valid ?? verdict.validation?.valid).toBe(true);
      expect(verdict.newErrors ?? verdict.validation?.newErrors).toEqual([]);
      expect(verdict.documents).toEqual([{ from: stmt, to: movedStmt }]);
      expect(env.commits).toHaveLength(0);

      const renamed = await env.call(surface, rename);
      expect(renamed.success).toBe(true);
      expect(env.commits[0]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            operation: "update",
            path: "main.bean",
            content: expect.stringContaining(
              '// option "account_current_earnings" "Earnings:New" ; keep',
            ),
          }),
          expect.objectContaining({
            operation: "move",
            from_path: stmt,
            path: movedStmt,
          }),
        ]),
      );
    } finally {
      await env.close();
    }
  });

  it("refuses a rename to another root and a read-only credential by the same codes", async () => {
    const env = await fixture();
    try {
      await expect(
        env.call(surface, {
          from: "Assets:Bank:Checking",
          to: "Liabilities:Bank",
        }),
      ).resolves.toMatchObject({
        success: false,
        code: "BAD_USER_INPUT",
      });
      const readOnly = await fixture({ readOnly: true });
      try {
        await expect(readOnly.call(surface, RENAME)).resolves.toMatchObject({
          success: false,
          code: "FORBIDDEN",
        });
        expect(readOnly.commits).toHaveLength(0);
      } finally {
        await readOnly.close();
      }
      expect(env.commits).toHaveLength(0);
    } finally {
      await env.close();
    }
  });

  // w31-routine/437: the rename runs the file writes' budget check. bean-check
  // never reads a `custom "budget"` account, so moving the last account under
  // a budgeted parent out from under it committed as clean, while
  // updateLedgerFiles refused the same text.
  describe("a budget the rename strands (w31-routine/437)", () => {
    const BUDGETS = [
      "2026-01-01 open Expenses:Home:Rent USD",
      '2026-01-01 custom "budget" Expenses:Home "monthly" 300.00 USD',
      "",
    ].join("\n");
    const STRAND = { from: "Expenses:Home:Rent", to: "Expenses:Rent" };
    const STRANDED =
      "budget account Expenses:Home is not opened in this ledger, nor is any account under it";
    type Verdict = {
      valid?: boolean;
      newErrors?: { message: string; source?: string | null }[];
    };
    // MCP nests the verdict under validation; REST and GraphQL flatten it.
    const verdictOf = (result: Record<string, unknown> | undefined) =>
      ((result as { validation?: Verdict } | undefined)?.validation ??
        result ??
        {}) as Verdict;

    it("previews the rename as invalid, naming the budget at its line", async () => {
      const env = await fixture({ budgets: BUDGETS });
      try {
        const preview = await env.call(surface, { ...STRAND, dryRun: true });
        expect(preview.success).toBe(true);
        const verdict = verdictOf(preview.result);
        expect(verdict.valid).toBe(false);
        expect(verdict.newErrors).toEqual([
          expect.objectContaining({
            message: expect.stringContaining(STRANDED),
            source: "budgets.bean:2",
          }),
        ]);
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    });

    it("refuses the commit unless allowInvalid, which commits and reports the budget", async () => {
      const env = await fixture({ budgets: BUDGETS });
      try {
        const refused = await env.call(surface, STRAND);
        expect(refused).toMatchObject({
          success: false,
          code: "VALIDATION_FAILED",
        });
        expect(refused.message).toContain(STRANDED);
        expect(refused.message).toContain("(budgets.bean:2)");
        expect(env.commits).toHaveLength(0);
        const forced = await env.call(surface, {
          ...STRAND,
          allowInvalid: true,
        });
        expect(forced.success).toBe(true);
        expect(env.commits).toHaveLength(1);
        const verdict = verdictOf(forced.result);
        expect(verdict.valid).toBe(false);
        expect(verdict.newErrors?.map((error) => error.source)).toEqual([
          "budgets.bean:2",
        ]);
      } finally {
        await env.close();
      }
    });

    it.each([
      [
        "the budgeted parent itself",
        BUDGETS,
        { from: "Expenses:Home", to: "Expenses:House" },
      ],
      [
        "a child while another stays under the parent",
        `${BUDGETS}2026-01-01 open Expenses:Home:Power USD\n`,
        STRAND,
      ],
    ])("previews and commits renaming %s", async (_, budgets, rename) => {
      const env = await fixture({ budgets });
      try {
        const preview = await env.call(surface, { ...rename, dryRun: true });
        expect(verdictOf(preview.result)).toMatchObject({
          valid: true,
          newErrors: [],
        });
        const renamed = await env.call(surface, rename);
        expect(renamed.success).toBe(true);
        expect(env.commits).toHaveLength(1);
        expect(env.commits[0][0]).toMatchObject({ path: "budgets.bean" });
      } finally {
        await env.close();
      }
    });

    // w31-routine/450: Fava 1.31 reads a quoted first value as the budget's
    // account, and the rename rewrites no string, so renaming the account
    // strands the budget.
    it("names a budget on the renamed account written quoted", async () => {
      const env = await fixture({
        budgets: BUDGETS.replace(
          '"budget" Expenses:Home',
          '"budget" "Expenses:Home"',
        ),
      });
      try {
        const rename = { from: "Expenses:Home", to: "Expenses:House" };
        const preview = await env.call(surface, { ...rename, dryRun: true });
        expect(verdictOf(preview.result)).toMatchObject({
          valid: false,
          newErrors: [
            {
              message: expect.stringContaining(STRANDED),
              source: "budgets.bean:2",
            },
          ],
        });
        const refused = await env.call(surface, rename);
        expect(refused).toMatchObject({
          success: false,
          code: "VALIDATION_FAILED",
        });
        expect(env.commits).toHaveLength(0);
      } finally {
        await env.close();
      }
    });

    it("moves a documents folder beside a budget without reading the statements", async () => {
      const env = await fixture({
        documents: [STATEMENT],
        budgets:
          '2026-01-01 custom "budget" Assets:Bank:Checking "monthly" 100.00 USD\n',
      });
      try {
        const renamed = await env.call(surface, RENAME);
        expect(renamed.success).toBe(true);
        expect(verdictOf(renamed.result)).toMatchObject({
          valid: true,
          newErrors: [],
        });
        expect(env.commits[0].map((op) => [op.operation, op.path])).toEqual([
          ["update", "main.bean"],
          ["update", "2026.bean"],
          ["update", "budgets.bean"],
          ["move", "docs/Assets/Bank/Main/2026-08-15.statement.pdf"],
        ]);
        expect(env.reads.filter((path) => path.startsWith("docs/"))).toEqual(
          [],
        );
      } finally {
        await env.close();
      }
    });
  });

  // w31-routine/585: colon-glued metadata account references (`  ref:Assets:...`,
  // `pushmeta ref:Assets:...`) are rewritten and checked for target collisions
  // identically across REST, GraphQL, and MCP.
  describe("colon-glued metadata account references (w31-routine/585)", () => {
    const META_FILE = [
      "pushmeta pm_ref:Assets:Bank:Checking",
      '2026-01-05 * "ref:Assets:Bank:Checking"',
      "  ref:Assets:Bank:Checking",
      "  child:Assets:Bank:Checking:Sub",
      '  quoted:"Assets:Bank:Checking"',
      "  other:Other:Assets:Bank:Checking",
      "  ; ref:Assets:Bank:Checking",
      "  Assets:Bank:Checking  10 USD",
      "  Expenses:Coffee",
      "popmeta pm_ref:",
      "",
    ].join("\n");

    it("rewrites colon-glued metadata and pushmeta refs on preview and commit while leaving negative controls untouched", async () => {
      const env = await fixture({ budgets: META_FILE });
      try {
        const preview = await env.call(surface, { ...RENAME, dryRun: true });
        expect(preview.success).toBe(true);
        expect(preview.result).toMatchObject({
          accounts: [
            { from: "Assets:Bank:Checking", to: "Assets:Bank:Main" },
            { from: "Assets:Bank:Checking:Sub", to: "Assets:Bank:Main:Sub" },
          ],
          files: expect.arrayContaining([
            {
              path: "budgets.bean",
              changes: [
                {
                  line: 1,
                  before: "pushmeta pm_ref:Assets:Bank:Checking",
                  after: "pushmeta pm_ref:Assets:Bank:Main",
                },
                {
                  line: 3,
                  before: "  ref:Assets:Bank:Checking",
                  after: "  ref:Assets:Bank:Main",
                },
                {
                  line: 4,
                  before: "  child:Assets:Bank:Checking:Sub",
                  after: "  child:Assets:Bank:Main:Sub",
                },
                {
                  line: 8,
                  before: "  Assets:Bank:Checking  10 USD",
                  after: "  Assets:Bank:Main  10 USD",
                },
              ],
            },
          ]),
        });
        expect(env.commits).toHaveLength(0);

        const renamed = await env.call(surface, RENAME);
        expect(renamed.success).toBe(true);
        const committed = env.commits[0].find(
          (op) => op.path === "budgets.bean",
        );
        expect(committed?.content).toBe(
          [
            "pushmeta pm_ref:Assets:Bank:Main",
            '2026-01-05 * "ref:Assets:Bank:Checking"',
            "  ref:Assets:Bank:Main",
            "  child:Assets:Bank:Main:Sub",
            '  quoted:"Assets:Bank:Checking"',
            "  other:Other:Assets:Bank:Checking",
            "  ; ref:Assets:Bank:Checking",
            "  Assets:Bank:Main  10 USD",
            "  Expenses:Coffee",
            "popmeta pm_ref:",
            "",
          ].join("\n"),
        );
      } finally {
        await env.close();
      }
    });

    it.each([
      [
        "an indented colon-glued metadata line",
        '2026-01-05 * "t"\n  ref:Assets:Bank:Main\n  Assets:Bank:Checking  10 USD\n  Expenses:Coffee\n',
      ],
      [
        "a colon-glued pushmeta line",
        "pushmeta ref:Assets:Bank:Main\npopmeta ref:\n",
      ],
    ])(
      "refuses renaming onto a target referenced only via %s on preview and commit",
      async (_where, meta) => {
        const env = await fixture({ budgets: meta });
        try {
          for (const dryRun of [true, false]) {
            const refused = await env.call(surface, { ...RENAME, dryRun });
            expect(refused).toMatchObject({
              success: false,
              code: "BAD_USER_INPUT",
            });
            expect(refused.message).toContain(
              "Assets:Bank:Main is already in the ledger; renaming Assets:Bank:Checking onto it would merge the two accounts.",
            );
          }
          expect(env.commits).toHaveLength(0);
        } finally {
          await env.close();
        }
      },
    );
  });
});
