import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerEntryMutationResolver } from "@/features/ledger/api/resolvers/ledger-entry-resolver.mutation";
import { LedgerMutationResolver } from "@/features/ledger/api/resolvers/ledger-resolver.mutation";
import {
  createLedgerEntryWriter,
  LedgerEntryService,
} from "@/features/ledger/service/ledger-entry-service";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { DirectiveAppendWorkflow } from "@/features/ledger/workflow/directive-append-workflow";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { FavaApiError } from "@/foundation/fava";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { formatError } from "@/server/graphql/format-error";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { Identity } from "@/server/api/identity";
import type { McpRequestContext } from "../mcp-context";
import { blobSha, createFakeLedger } from "./fake-ledger";

/**
 * w31-routine/787: writes to one ledger at the same moment, on REST, GraphQL
 * and MCP, through the real services over the fake ledger. Its commits take a
 * moment and compare each file's `sha`, as the ledger service's do.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const OPEN_PROBE = "2026-01-01 open Assets:Probe USD\n";
const FILES = {
  "main.bean": 'include "accounts.bean"\n2026-01-01 open Assets:Cash USD\n',
  "accounts.bean": OPEN_PROBE,
};
const RACED =
  "Ledger file conflict: the ledger changed under a concurrent write; re-read it and retry";

const resolvers = new Map<unknown, unknown>();
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [
      LedgerMutationResolver,
      LedgerEntryMutationResolver,
      HealthResolver,
    ],
    container: {
      get: (target: unknown) => resolvers.get(target) ?? new HealthResolver(),
    } as never,
    validate: true,
  });
});
beforeEach(() => clearRateLimitShadows());

type Surface = "rest" | "gql" | "mcp";
type Answer = { ok: boolean; commit?: string; code?: string; hint?: string };
type File = {
  operation: string;
  path: string;
  content?: string | null;
  sha?: string;
};

async function fixture() {
  // A commit to undo on top of one that stays.
  const ledger = createFakeLedger([{ "main.bean": "" }, FILES]);
  const state = {
    /** Commits still to refuse because a push to another file came first. */
    pushes: 0,
    attempts: 0,
  };
  const inner = ledger.fava.getPublicApiClient;
  const getPublicApiClient = async () => {
    const client = await inner();
    const change = async (
      owner: string,
      name: string,
      body: { files: File[]; message?: string },
    ) => {
      state.attempts += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (state.pushes > 0) {
        state.pushes -= 1;
        throw new FavaApiError(RACED, 409, {
          error: RACED,
          code: "LEDGER_MOVED",
        } as never);
      }
      const stale = body.files.some(({ path, sha }) => {
        const held = ledger.snapshot()[path];
        return sha !== undefined && blobSha(held ?? "") !== sha;
      });
      if (stale) throw new FavaApiError(RACED, 409, { error: RACED } as never);
      return client.ledgers.changeLedgerFiles(owner, name, body);
    };
    return {
      ...client,
      reports: {
        ...client.reports,
        getLedgerBcioOptions: async () => ({
          data: { success: true, data: { default_file: "main.bean" } },
        }),
        getProjectedEntryIds: async () => ({
          data: { success: true, data: { entry_hashes: [] } },
        }),
      },
      ledgers: {
        ...client.ledgers,
        changeLedgerFiles: change,
        updateLedgerFile: async (
          owner: string,
          name: string,
          { message, ...file }: Omit<File, "operation"> & { message?: string },
        ) => {
          const { data } = await change(owner, name, {
            files: [{ operation: "update", ...file }],
            message,
          });
          return { data: { ...data, data: { ...file, ...data.data! } } };
        },
      },
    };
  };
  const fava = { ...ledger.fava, getPublicApiClient } as never;
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const ledgerRepo = new LedgerRepoService(fava, authorization);
  const ledgerData = { getErrors: async () => ledger.errors() };
  const entries = new LedgerEntryService(
    createLedgerEntryWriter(fava),
    authorization,
    new DirectiveAppendWorkflow(
      ledgerRepo,
      fava,
      ledger.giteaClientFactory as never,
    ),
  );
  const workflow = new LedgerWorkflow(
    fava,
    ledger.giteaClientFactory as never,
    {} as never,
    {} as never,
    ledgerData as never,
    {} as never,
    {} as never,
    config,
    authorization,
  );
  resolvers.set(LedgerMutationResolver, new LedgerMutationResolver(workflow));
  resolvers.set(
    LedgerEntryMutationResolver,
    new LedgerEntryMutationResolver(entries),
  );
  const services = { ledgerRepo, ledgerData, ledgerEntry: entries };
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
  const client = new Client({ name: "parallel-writes", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const overRest = async (
    method: string,
    path: string,
    body: object,
  ): Promise<Answer> => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
      {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const answer = await response.json();
    return response.status === 200
      ? { ok: true, commit: answer.commit }
      : {
          ok: false,
          code: answer.error.code,
          hint: answer.error.metadata?.hint,
        };
  };
  const overGraphql = async (
    write: string,
    variables: string,
    variableValues: Record<string, unknown>,
  ): Promise<Answer> => {
    const result = await graphql({
      schema,
      source: `mutation(${variables}) { r: ${write} { commit } }`,
      variableValues,
      contextValue: {
        identity,
        getCurrentIdentity: () => identity,
        platform: "web",
      },
    });
    const error = result.errors?.[0];
    const extensions = error && formatError(error.toJSON(), error).extensions;
    return error
      ? {
          ok: false,
          code: extensions?.code as string,
          hint: extensions?.hint as string,
        }
      : { ok: true, commit: (result.data!.r as Answer).commit };
  };
  const overMcp = async (name: string, args: object): Promise<Answer> => {
    const answer = await client.callTool({
      name,
      arguments: args as Record<string, unknown>,
    });
    const { error, result } = answer.structuredContent as {
      error?: { code: string; hint?: string };
      result?: { commit?: string };
    };
    return answer.isError
      ? { ok: false, code: error?.code, hint: error?.hint }
      : { ok: true, commit: result?.commit };
  };

  const append = (surface: Surface, text: string) =>
    ({
      rest: () => overRest("POST", "directives/text", { text }),
      gql: () =>
        overGraphql(
          'appendLedgerText(ledgerId:"alice/main",text:$text)',
          "$text:String!",
          { text },
        ),
      mcp: () => overMcp("appendLedgerText", { text }),
    })[surface]();
  const update = (surface: Surface, path: string, content: string) => {
    const sha = blobSha(ledger.snapshot()[path]!);
    return {
      rest: () =>
        overRest("PUT", `files/${path}`, { content, sha, allowInvalid: false }),
      gql: () =>
        overGraphql(
          'updateLedgerFile(ledgerId:"alice/main",path:$path,content:$content,sha:$sha)',
          "$path:String!,$content:String!,$sha:String!",
          { path, content: Buffer.from(content).toString("base64"), sha },
        ),
      mcp: () =>
        overMcp("updateLedgerFiles", {
          description: "update",
          files: [{ path, content, sha }],
        }),
    }[surface]();
  };
  const undo = (surface: Surface, sha: string) =>
    ({
      rest: () => overRest("POST", "revert-commit", { sha }),
      gql: () =>
        overGraphql(
          'revertLedgerCommit(ledgerId:"alice/main",sha:$sha)',
          "$sha:String!",
          { sha },
        ),
      mcp: () => overMcp("revertCommit", { sha }),
    })[surface]();

  return {
    ledger,
    state,
    append,
    update,
    undo,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe.each(["rest", "gql", "mcp"] as const)("writes at once via %s", (s) => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => {
    f = await fixture();
  });
  afterEach(() => f.close());

  // Three attempts each were not enough: of ten, three were written.
  it("writes each of ten, in one commit of its own, at the first attempt", async () => {
    const answers = await Promise.all(
      [...Array(10).keys()].map((n) =>
        f.append(s, `2026-02-01 open Assets:N${n} USD\n`),
      ),
    );
    const made = f.ledger.shas().slice(2);
    expect(answers.every(({ ok }) => ok)).toBe(true);
    expect(answers.map(({ commit }) => commit).sort()).toEqual(
      [...made].sort(),
    );
    expect(made).toHaveLength(10);
    expect(f.state.attempts).toBe(10);
  });

  // Each is valid on the ledger it finds, and the second is not on the
  // ledger the first one leaves, though they share no file.
  it("checks a write on the ledger it lands on", async () => {
    const answers = await Promise.all([
      f.append(s, "2026-08-31 balance Assets:Probe 0.00 USD\n"),
      // GraphQL's file update has no check of its own to fail.
      f.update(s === "gql" ? "mcp" : s, "accounts.bean", "; none\n"),
    ]);
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(answers.find(({ ok }) => !ok)?.code).toBe("VALIDATION_FAILED");
    expect(f.ledger.errors()).toEqual([]);
  });

  it("refuses the second of two updates of one version of a file", async () => {
    const answers = await Promise.all([
      f.update(s, "accounts.bean", `${OPEN_PROBE}; 1\n`),
      f.update(s, "accounts.bean", `${OPEN_PROBE}; 2\n`),
    ]);
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(answers.find(({ ok }) => !ok)).toMatchObject({
      code: "CONFLICT",
      hint: expect.stringContaining("current `sha`"),
    });
    expect(f.ledger.shas()).toHaveLength(3);
  });

  describe.each([
    ["an append", () => f.append(s, "2026-02-01 open Assets:New USD\n")],
    [
      "an update",
      () => f.update(s, "accounts.bean", `${OPEN_PROBE}; changed\n`),
    ],
    ["an undo", () => f.undo(s, "c1")],
  ])("%s that a push to another file overtakes", (_name, write) => {
    it("is made again, and names its one commit", async () => {
      f.state.pushes = 2;
      expect(await write()).toMatchObject({ ok: true, commit: "c2" });
      expect(f.ledger.shas()).toHaveLength(3);
    });

    it("is refused after three, with what to do", async () => {
      f.state.pushes = 9;
      expect(await write()).toMatchObject({
        ok: false,
        code: "CONFLICT",
        hint: expect.stringContaining("Send the same call again"),
      });
      expect(f.state.attempts).toBe(3);
      expect(f.ledger.shas()).toHaveLength(2);
    });
  });
});
