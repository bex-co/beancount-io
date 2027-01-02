import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import {
  fakeRedisIdempotency as mockFakeRedisIdempotency,
  fakeRedisIdempotencyState,
} from "@/foundation/redis/__tests__/fake-redis-idempotency";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerEntryMutationResolver } from "@/features/ledger/api/resolvers/ledger-entry-resolver.mutation";
import { LedgerJournalMutationResolver } from "@/features/ledger/api/resolvers/ledger-journal-resolver.mutation";
import { LedgerMutationResolver } from "@/features/ledger/api/resolvers/ledger-resolver.mutation";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import {
  createLedgerEntryWriter,
  LedgerEntryService,
} from "@/features/ledger/service/ledger-entry-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { AccountRenameWorkflow } from "@/features/ledger/workflow/account-rename-workflow";
import { DirectiveAppendWorkflow } from "@/features/ledger/workflow/directive-append-workflow";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { ApiClient, FavaApiError } from "@/foundation/fava";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { formatError } from "@/server/graphql/format-error";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { Identity } from "@/server/api/identity";
import { executeEditLedgerFiles } from "../../tools/edit-ledger-files-tool";
import type { McpRequestContext } from "../mcp-context";
import { blobSha, createFakeLedger } from "./fake-ledger";

jest.mock(
  "@/foundation/redis/redis-idempotency",
  () => mockFakeRedisIdempotency,
);

/**
 * w31-routine/791: what each write says on REST, GraphQL and MCP when its
 * answer is lost, through the real services. The fake ledger takes the write,
 * and the real client then meets the loss on that call's own route. A hint that
 * says a repeat is safe is put to the test by sending it.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const ACCOUNTS = "2026-01-01 open Assets:Probe USD\n";
const FILES = {
  "main.bean": 'include "accounts.bean"\n2026-01-01 open Assets:Cash USD\n',
  "accounts.bean": ACCOUNTS,
  "notes.txt": "a note\n",
};
const NEW_LINE = "2026-02-01 open Assets:New USD\n";
const ENTRY = { entryHash: "a".repeat(32), sha256sum: "b".repeat(64) };

const resolvers = new Map<unknown, unknown>();
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [
      LedgerMutationResolver,
      LedgerEntryMutationResolver,
      LedgerJournalMutationResolver,
      HealthResolver,
    ],
    container: {
      get: (target: unknown) => resolvers.get(target) ?? new HealthResolver(),
    } as never,
    validate: true,
  });
});
beforeEach(() => {
  clearRateLimitShadows();
  fakeRedisIdempotencyState.reset();
});

const SURFACES = ["rest", "gql", "mcp"] as const;
type Surface = (typeof SURFACES)[number];
type Answer = {
  ok: boolean;
  status?: number;
  code?: string;
  message?: string;
  reasonCode?: string;
  hint?: string;
};
/** One operation as each surface spells it; not all of them have each. */
type Write = {
  rest?: [method: string, path: string, body: object];
  gql?: [call: string, variables: string, values: Record<string, unknown>];
  mcp?: [tool: string, args: object];
};
/**
 * - `made`: the ledger takes the write, and the connection drops.
 * - `unsent`: nothing listens where the ledger service was.
 * - `down`: a proxy answers every read for it, previews included.
 */
type Loss = "made" | "unsent" | "down";

type Call = (...args: unknown[]) => Promise<unknown>;
type Group = Record<string, Call>;
const WRITES = new Set([
  "changeLedgerFiles",
  "createLedgerFile",
  "updateLedgerFile",
  "deleteLedgerFile",
  "addBulkEntries",
  "deleteSourceSlice",
  "deleteMultiSourceSlices",
  "updateSourceSlice",
  "moveSourceSlices",
]);

/** The real client, whose every request ends as `loss` says. */
const wire = (loss: Loss) =>
  new ApiClient({
    baseUrl: "http://ledger.test",
    customFetch: async () => {
      if (loss === "down") return new Response("<html>", { status: 502 });
      throw new TypeError("fetch failed", {
        cause: Object.assign(
          new Error(),
          loss === "unsent"
            ? { code: "ECONNREFUSED", syscall: "connect" }
            : { code: "UND_ERR_SOCKET" },
        ),
      });
    },
  }) as unknown as Record<string, Group>;

type File = {
  operation: string;
  path: string;
  content?: string | null;
  sha?: string;
};
const refusal = (status: number, error: string) =>
  new FavaApiError(error, status, { error } as never);
const envelope = (data: unknown) => ({ data: { success: true, data } });

async function fixture() {
  const ledger = createFakeLedger([{ "main.bean": "" }, FILES]);
  const state = { loss: undefined as Loss | undefined };
  /** The bank mappings of the ledger. */
  const mappings = [
    {
      id: "pacc_1",
      plaidItemId: "pi_1",
      ledgerAccount: "Assets:Cash",
      name: "Chase",
    },
  ];
  const inner = ledger.fava.getPublicApiClient;
  const getPublicApiClient = async () => {
    const client = await inner();
    // As the ledger service: each file as the write names it, or none.
    const change = async (
      owner: string,
      name: string,
      body: { files: File[]; message?: string },
    ) => {
      for (const { operation, path, sha } of body.files) {
        const held = ledger.snapshot()[path];
        if (operation === "create" && held !== undefined)
          throw refusal(
            409,
            `${path} already exists; update it with its sha, or choose another path`,
          );
        if (operation !== "create" && held === undefined)
          throw refusal(404, `File ${path} does not exist`);
        if (sha !== undefined && blobSha(held!) !== sha)
          throw refusal(
            409,
            "Ledger file conflict: the ledger changed under a concurrent write; re-read it and retry",
          );
      }
      return client.ledgers.changeLedgerFiles(owner, name, body);
    };
    const one =
      (operation: string) =>
      async (
        owner: string,
        name: string,
        { message, ...file }: Omit<File, "operation"> & { message?: string },
      ) => {
        const { data } = await change(owner, name, {
          files: [{ operation, ...file }],
          message,
        });
        return envelope({ ...file, ...data.data! });
      };
    const slice = async () =>
      envelope({
        message: "done",
        entry_hash: ENTRY.entryHash,
        new_entry_hash: ENTRY.entryHash,
        new_sha256sum: ENTRY.sha256sum,
        deleted_hashes: [ENTRY.entryHash],
        moved_hashes: [ENTRY.entryHash],
        include_added: false,
        files: ["main.bean"],
        errors_before: 0,
        errors_after: 0,
        new_errors: [],
      });
    const groups = {
      ...client,
      repo: {
        repoGetAllCommits: async () =>
          envelope([{ sha: ledger.shas().at(-1)! }]),
      },
      reports: {
        ...client.reports,
        getLedgerBcioOptions: async () =>
          envelope({ default_file: "main.bean" }),
        getProjectedEntryIds: async () => envelope({ entry_hashes: [] }),
      },
      ledgers: {
        ...client.ledgers,
        changeLedgerFiles: change,
        createLedgerFile: one("create"),
        updateLedgerFile: one("update"),
        deleteLedgerFile: one("delete"),
      },
      entries: {
        addBulkEntries: async (
          owner: string,
          name: string,
          body: { dryRun?: boolean },
        ) => {
          const held = ledger.snapshot()["main.bean"]!;
          if (!body.dryRun)
            await change(owner, name, {
              files: [
                {
                  operation: "update",
                  path: "main.bean",
                  content: Buffer.from(held + NEW_LINE).toString("base64"),
                },
              ],
            });
          return envelope({ entry_hashes: [] });
        },
      },
      journal: {
        ...client.journal,
        deleteSourceSlice: slice,
        deleteMultiSourceSlices: slice,
        updateSourceSlice: slice,
        moveSourceSlices: slice,
      },
    } as unknown as Record<string, Group>;
    return Object.fromEntries(
      Object.entries(groups).map(([group, calls]) => [
        group,
        Object.fromEntries(
          Object.entries(calls).map(([name, call]) => [
            name,
            async (...args: unknown[]) => {
              const { loss } = state;
              const asks =
                !WRITES.has(name) ||
                args.some((arg) => (arg as { dryRun?: unknown })?.dryRun);
              if (!loss || asks !== (loss === "down")) return call(...args);
              if (loss === "made") await call(...args);
              return wire(loss)[group]![name]!(...args);
            },
          ]),
        ),
      ]),
    );
  };
  const fava = { ...ledger.fava, getPublicApiClient } as never;
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const gitea = ledger.giteaClientFactory as never;
  const ledgerRepo = new LedgerRepoService(fava, authorization);
  const ledgerData = { getErrors: async () => ledger.errors() } as never;
  const entries = new LedgerEntryService(
    createLedgerEntryWriter(fava),
    authorization,
    new DirectiveAppendWorkflow(ledgerRepo, fava, gitea),
  );
  const ledgerJournal = new LedgerJournalService(fava, authorization);
  const workflow = new LedgerWorkflow(
    fava,
    gitea,
    {} as never,
    {} as never,
    ledgerData,
    {} as never,
    {} as never,
    config,
    authorization,
    undefined,
    new AccountRenameWorkflow(
      ledgerRepo,
      ledgerData,
      new LedgerAccountService(fava, authorization),
      authorization,
      {
        list: async () => mappings.map((mapping) => ({ ...mapping })),
        remap: async (changes) => {
          for (const { id, ledgerAccount } of changes)
            mappings.find((mapping) => mapping.id === id)!.ledgerAccount =
              ledgerAccount;
        },
      },
    ),
  );
  resolvers.set(LedgerMutationResolver, new LedgerMutationResolver(workflow));
  resolvers.set(
    LedgerEntryMutationResolver,
    new LedgerEntryMutationResolver(entries),
  );
  resolvers.set(
    LedgerJournalMutationResolver,
    new LedgerJournalMutationResolver(ledgerJournal),
  );
  const services = {
    ledgerRepo,
    ledgerData,
    ledgerEntry: entries,
    ledgerJournal,
  };
  const rest = await startV1TestServer(
    { services, workflows: { ledger: workflow } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    {
      identity,
      services,
      ledgerEntryService: entries,
      ledgerWorkflow: workflow,
    } as unknown as McpRequestContext,
    config,
  );
  const mcp = new Client({ name: "lost-answers", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(a), server.connect(b)]);

  const send = async (surface: Surface, write: Write): Promise<Answer> => {
    if (surface === "rest") {
      const [method, path, body] = write.rest!;
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
        {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const { error } = await response.json();
      return error
        ? {
            ok: false,
            status: response.status,
            code: error.code,
            message: error.message,
            ...error.metadata,
          }
        : { ok: true };
    }
    if (surface === "gql") {
      const [call, variables, variableValues] = write.gql!;
      const result = await graphql({
        schema,
        source: `mutation(${variables}) { r: ${call} { __typename } }`,
        variableValues,
        contextValue: {
          identity,
          getCurrentIdentity: () => identity,
          platform: "web",
        },
      });
      const error = result.errors?.[0];
      if (!error) return { ok: true };
      const { message, extensions } = formatError(error.toJSON(), error);
      return { ok: false, message, ...extensions };
    }
    const [name, args] = write.mcp!;
    const answer = await mcp.callTool({
      name,
      arguments: args as Record<string, unknown>,
    });
    return answer.isError
      ? { ok: false, ...(answer.structuredContent as { error: object }).error }
      : { ok: true };
  };

  return {
    ledger,
    state,
    mappings,
    services,
    send,
    close: async () => {
      await mcp.close();
      await server.close();
      await rest.close();
    },
  };
}

const LEDGER = 'ledgerId:"alice/main"';
const base64 = (text: string) => Buffer.from(text).toString("base64");
const sha = blobSha(ACCOUNTS);
const NEW_ENTRY = { date: "2026-02-01", account: "Assets:New" };
const text = (requestId?: string): Write => ({
  rest: ["POST", "directives/text", { text: NEW_LINE, requestId }],
  gql: [
    `appendLedgerText(${LEDGER},text:$text,requestId:$id)`,
    "$text:String!,$id:String",
    { text: NEW_LINE, id: requestId },
  ],
  mcp: ["appendLedgerText", { text: NEW_LINE, requestId }],
});
const entry = (requestId?: string): Write => ({
  rest: [
    "POST",
    "entries",
    { entries: [{ type: "open", entry: NEW_ENTRY }], requestId },
  ],
  gql: [
    `bulkEntries(${LEDGER},entries:$entries,requestId:$id)`,
    "$entries:[AddEntryInput!]!,$id:String",
    { entries: [{ type: "OPEN", open: NEW_ENTRY }], id: requestId },
  ],
  mcp: [
    "addLedgerEntries",
    { entries: [{ type: "open", entry: NEW_ENTRY }], requestId },
  ],
});
const slice = (
  rest: [string, string],
  gql: [string, string],
  tool: string,
  input: object,
): Write => ({
  rest: [...rest, input],
  gql: [`${gql[0]}(${LEDGER},input:$input)`, `$input:${gql[1]}!`, { input }],
  mcp: [tool, input],
});
const remove = (requestId?: string) =>
  slice(
    ["POST", "entry-source/delete"],
    ["deleteLedgerEntrySourceSlice", "DeleteSourceSliceInput"],
    "deleteEntrySource",
    { ...ENTRY, requestId },
  );
const removeMany = (requestId?: string) =>
  slice(
    ["POST", "entry-source/delete-many"],
    ["deleteMultipleLedgerEntrySourceSlices", "DeleteMultiSourceSlicesInput"],
    "deleteEntrySources",
    { entries: [ENTRY], requestId },
  );
const edit = (requestId?: string) =>
  slice(
    ["PUT", "entry-source"],
    ["updateLedgerEntrySourceSlice", "UpdateSourceSliceInput"],
    "updateEntrySource",
    { ...ENTRY, newContent: NEW_LINE.trim(), requestId },
  );

/** Writes that a `requestId` protects, by what a repeat without one does. */
const UNDER_AN_ID: [string, (id?: string) => Write, string][] = [
  ["appended text", text, "a second time"],
  ["added entries", entry, "a second time"],
  ["a deleted entry", remove, "identical entry"],
  ["deleted entries", removeMany, "identical entry"],
  ["an edited entry", edit, "identical entry"],
];

const renameAccount = (from: string, to: string): Write => ({
  rest: ["POST", "rename-account", { from, to }],
  gql: [
    `renameLedgerAccount(${LEDGER},from:$from,to:$to)`,
    "$from:String!,$to:String!",
    { from, to },
  ],
  mcp: ["renameAccount", { from, to }],
});

/** Writes that a repeat cannot make twice, and how it is refused. */
const REFUSED_IF_MADE: [string, Write, string][] = [
  [
    "a new version of a file",
    {
      rest: ["PUT", "files/accounts.bean", { content: "; new\n", sha }],
      gql: [
        `updateLedgerFile(${LEDGER},path:"accounts.bean",content:$content,sha:$sha)`,
        "$content:String!,$sha:String!",
        { content: base64("; new\n"), sha },
      ],
      mcp: [
        "updateLedgerFiles",
        {
          description: "update",
          files: [{ path: "accounts.bean", content: "; new\n", sha }],
        },
      ],
    },
    "CONFLICT",
  ],
  [
    "a new file",
    {
      rest: ["PUT", "files/new.bean", { content: "; new\n" }],
      gql: [
        `createLedgerFile(${LEDGER},path:"new.bean",content:$content)`,
        "$content:String!",
        { content: base64("; new\n") },
      ],
      mcp: [
        "createLedgerFiles",
        {
          description: "create",
          files: [{ path: "new.bean", content: "; new\n" }],
        },
      ],
    },
    "CONFLICT",
  ],
  [
    "a deleted file",
    {
      rest: ["DELETE", "files/notes.txt", {}],
      gql: [
        `deleteLedgerFile(${LEDGER},path:"notes.txt",sha:$sha)`,
        "$sha:String!",
        { sha: blobSha(FILES["notes.txt"]) },
      ],
      mcp: [
        "deleteLedgerFiles",
        { description: "delete", files: [{ path: "notes.txt" }] },
      ],
    },
    "NOT_FOUND",
  ],
  [
    "a renamed file",
    {
      rest: [
        "POST",
        "rename-file",
        { oldPath: "notes.txt", newPath: "moved.txt" },
      ],
      gql: [
        `renameLedgerFile(${LEDGER},oldPath:$from,newPath:$to)`,
        "$from:String!,$to:String!",
        { from: "notes.txt", to: "moved.txt" },
      ],
      mcp: ["renameLedgerFile", { oldPath: "notes.txt", newPath: "moved.txt" }],
    },
    "NOT_FOUND",
  ],
  [
    "a renamed account",
    renameAccount("Assets:Probe", "Assets:Test"),
    "NOT_FOUND",
  ],
  [
    "a reverted commit",
    {
      rest: ["POST", "revert-commit", { sha: "c1" }],
      gql: [
        `revertLedgerCommit(${LEDGER},sha:$sha)`,
        "$sha:String!",
        { sha: "c1" },
      ],
      mcp: ["revertCommit", { sha: "c1" }],
    },
    "CONFLICT",
  ],
];

describe.each(SURFACES)("a write whose answer is lost, via %s", (surface) => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => {
    f = await fixture();
  });
  afterEach(() => f.close());
  const unconfirmed = (hint: string) => ({
    ok: false,
    ...(surface === "rest" && { status: 503 }),
    code: "SERVICE_UNAVAILABLE",
    message: "Ledger API did not confirm this write; it may have been made",
    reasonCode: "WRITE_UNCONFIRMED",
    hint: expect.stringContaining(hint),
  });

  it.each(UNDER_AN_ID)(
    "%s without an id: read first, and what a repeat would do",
    async (_name, write, repeat) => {
      f.state.loss = "made";
      const answer = await f.send(surface, write());
      expect(answer).toMatchObject(unconfirmed(repeat));
      expect(answer.hint).toMatch(
        /Wait two minutes, then .+ `listLedgerEntries`.+ `getLedgerJournal`.+ REST `GET .+`requestId` \(1-200 characters/,
      );
      expect(answer.hint).not.toContain("Send the same call again");
    },
  );

  it("counts an append twice that is sent again without an id, as its hint says", async () => {
    f.state.loss = "made";
    await f.send(surface, text());
    f.state.loss = undefined;
    expect(await f.send(surface, text())).toEqual({ ok: true });
    expect(f.ledger.snapshot()["main.bean"]!.split(NEW_LINE)).toHaveLength(3);
  });

  it.each(UNDER_AN_ID)(
    "%s under an id: send it again, also after the repeat met an outage",
    async (_name, write) => {
      const again = unconfirmed(
        "Send the same call again with the same `requestId`",
      );
      f.state.loss = "made";
      expect(await f.send(surface, write("once"))).toMatchObject(again);
      // The repeat never gets to ask what became of the first.
      for (const loss of ["unsent", "down"] as const) {
        f.state.loss = loss;
        expect(await f.send(surface, write("once"))).toMatchObject(again);
      }
    },
  );

  it.each(UNDER_AN_ID)(
    "%s under an id that could not be recorded: it protects nothing",
    async (_name, write, repeat) => {
      fakeRedisIdempotencyState.down = true;
      f.state.loss = "made";
      const answer = await f.send(surface, write("once"));
      expect(answer).toMatchObject(unconfirmed(repeat));
      expect(answer.hint).toMatch(/^The `requestId` could not be recorded/);
    },
  );

  it.each(REFUSED_IF_MADE)(
    "%s: the same call again is refused, and changes nothing",
    async (_name, write, code) => {
      f.state.loss = "made";
      expect(await f.send(surface, write)).toMatchObject(
        unconfirmed("The same call can be sent again as it is"),
      );
      const made = f.ledger.snapshot();
      expect(made).not.toEqual(FILES);
      f.state.loss = undefined;
      expect(await f.send(surface, write)).toMatchObject({ ok: false, code });
      expect(f.ledger.snapshot()).toEqual(made);
      expect(f.ledger.shas()).toHaveLength(3);
    },
  );

  // w31-routine/793: they move only after the commit's answer.
  it("a renamed account with a bank mapping: the same call again moves it, once", async () => {
    const write = renameAccount("Assets:Cash", "Assets:Wallet");
    f.state.loss = "made";
    expect(await f.send(surface, write)).toMatchObject(
      unconfirmed("moves the bank mappings that still name Assets:Cash"),
    );
    const made = f.ledger.snapshot();
    expect(made["main.bean"]).toContain("open Assets:Wallet USD");
    expect(f.mappings[0]!.ledgerAccount).toBe("Assets:Cash");
    f.state.loss = undefined;
    expect(await f.send(surface, write)).toEqual({ ok: true });
    expect(f.mappings[0]!.ledgerAccount).toBe("Assets:Wallet");
    expect(f.ledger.snapshot()).toEqual(made);
    expect(await f.send(surface, write)).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
  });

  it("an account renamed to one under it: read first, since a repeat goes deeper", async () => {
    const write = renameAccount("Assets:Cash", "Assets:Cash:Wallet");
    f.state.loss = "made";
    const answer = await f.send(surface, write);
    expect(answer).toMatchObject(
      unconfirmed("it would rename Assets:Cash:Wallet too"),
    );
    expect(answer.hint).not.toContain("can be sent again as it is");
    f.state.loss = undefined;
    expect(await f.send(surface, write)).toEqual({ ok: true });
    expect(f.ledger.snapshot()["main.bean"]).toContain(
      "Assets:Cash:Wallet:Wallet",
    );
  });

  it("moved entries: read first", async () => {
    f.state.loss = "made";
    const answer = await f.send(
      surface,
      slice(
        ["POST", "entries/move"],
        ["moveLedgerEntrySources", "MoveEntrySourcesInput"],
        "moveEntrySources",
        { entries: [ENTRY], toPath: "accounts.bean" },
      ),
    );
    expect(answer).toMatchObject(unconfirmed("identical entry"));
    // It takes none.
    expect(answer.hint).not.toContain("requestId");
  });

  it("is a plain outage when it never went out, or stopped at a read", async () => {
    const writes = [
      ...UNDER_AN_ID.flatMap(([, write]) => [write(), write("once")]),
      ...REFUSED_IF_MADE.map(([, write]) => write),
    ];
    const outages = async (loss: Loss) => {
      f.state.loss = loss;
      const answers: Answer[] = [];
      for (const write of writes) answers.push(await f.send(surface, write));
      // Some writes read nothing first, and are made.
      const failed = answers.filter(({ ok }) => !ok);
      for (const answer of failed) {
        expect(answer).toMatchObject({
          code: "SERVICE_UNAVAILABLE",
          message: expect.stringMatching(
            /Ledger API is temporarily unavailable$/,
          ),
        });
        expect(answer).not.toHaveProperty("reasonCode");
        expect(answer.hint).toEqual(
          surface === "mcp"
            ? "A dependency is down. Retry with backoff; this is not a problem with the request."
            : undefined,
        );
      }
      return failed.length;
    };
    expect(await outages("unsent")).toBe(writes.length);
    expect(f.ledger.shas()).toHaveLength(2);
    expect(await outages("down")).toBeGreaterThan(writes.length / 2);
  });
});

describe("MCP's file edits that take no `sha`", () => {
  const edits = (...files: object[]): Write => ({
    mcp: ["updateLedgerFiles", { description: "edit", files }],
  });
  const TAG = {
    path: "accounts.bean",
    old_string: "Assets:Probe USD",
    new_string: "Assets:Probe USD ; note",
  };
  it.each([
    ["an exact-text edit", edits(TAG), "would be applied twice"],
    [
      "a whole file without one",
      edits({ path: "accounts.bean", content: "; new\n" }),
      "overwrites whatever was written since",
    ],
    [
      "an edit beside a file that has one",
      edits(TAG, {
        path: "notes.txt",
        content: "new\n",
        sha: blobSha(FILES["notes.txt"]),
      }),
      "The same call can be sent again as it is",
    ],
  ])("%s says what a repeat does", async (_name, write, hint) => {
    const f = await fixture();
    try {
      f.state.loss = "made";
      expect(await f.send("mcp", write)).toMatchObject({
        reasonCode: "WRITE_UNCONFIRMED",
        hint: expect.stringContaining(hint),
      });
      f.state.loss = undefined;
      const again = await f.send("mcp", write);
      const notes = f.ledger.snapshot()["accounts.bean"]!.split("; note");
      if (hint.includes("twice")) expect(notes).toHaveLength(3);
      if (hint.startsWith("The same call")) {
        expect(again).toMatchObject({ ok: false, code: "CONFLICT" });
        expect(notes).toHaveLength(2);
      }
    } finally {
      await f.close();
    }
  });

  // Only Ask's tool takes both in one call, and neither refuses a repeat.
  it("says so of a file that is deleted and made anew in one commit", async () => {
    const f = await fixture();
    const path = "notes.txt";
    try {
      f.state.loss = "made";
      expect(
        await executeEditLedgerFiles(
          {
            services: f.services as never,
            identity,
            ledgerId: "alice/main",
          },
          {
            description: "replace",
            files: [
              { operation: "delete", path },
              { operation: "create", path, content: "new\n" },
            ],
          },
        ),
      ).toMatchObject({
        error: "Ledger API did not confirm this write; it may have been made",
        reasonCode: "WRITE_UNCONFIRMED",
        errorHint: expect.stringContaining(
          "overwrites whatever was written since",
        ),
      });
    } finally {
      await f.close();
    }
  });
});
