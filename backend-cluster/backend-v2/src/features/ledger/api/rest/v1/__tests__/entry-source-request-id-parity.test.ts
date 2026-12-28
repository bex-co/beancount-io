import "reflect-metadata";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import {
  fakeRedisIdempotency as mockFakeRedisIdempotency,
  fakeRedisIdempotencyState,
} from "@/foundation/redis/__tests__/fake-redis-idempotency";
import { LedgerJournalMutationResolver } from "../../../resolvers/ledger-journal-resolver.mutation";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { formatError } from "@/server/graphql/format-error";
import { FavaApiError } from "@/foundation/fava/api-client";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

/**
 * w23-routine/549: a delete or an edit of one of two identical entries, sent
 * again with the same `requestId` after its answer was lost, on all three
 * surfaces. The hash counts the identical entries before the one it means, so
 * once the first call has landed it names the twin that is left.
 *
 * The fake ledger keeps the ledger service's contract over a real history: it
 * names an entry on `base`, writes on the latest commit, refuses a write once
 * the number of twins has changed, and answers `dryRun` with a `base` with the
 * commit since then that made the same change.
 */
jest.mock(
  "@/foundation/redis/redis-idempotency",
  () => mockFakeRedisIdempotency,
);
jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn(),
}));

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};

const COFFEE =
  '2026-12-23 * "Coffee"\n  Assets:Cash  -4.00 USD\n  Expenses:Coffee  4.00 USD';
const EDITED = COFFEE.replaceAll("4.00", "5.50");
const BAKERY =
  '2026-12-24 * "Bakery"\n  Assets:Cash  -7.00 USD\n  Expenses:Food  7.00 USD';
const digest = (kind: string, text: string) =>
  createHash(kind).update(text).digest("hex");
const refTo = (text: string, twin = 0) => ({
  entryHash: `${digest("md5", text)}${twin ? `:${twin}` : ""}`,
  sha256sum: digest("sha256", text),
});
type Ref = { entry_hash: string; sha256sum: string };
type Body = { base?: string; dryRun?: boolean; allowInvalid?: boolean };

let resolver: LedgerJournalMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerJournalMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerJournalMutationResolver
          ? resolver
          : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});
beforeEach(() => fakeRedisIdempotencyState.reset());

const lost = () => new FavaApiError("fetch failed");
const conflict = () => {
  const error =
    "Entry conflict: it has changed since it was loaded; refresh and retry";
  return new FavaApiError(error, 409, { error });
};

function fakeLedger() {
  /** The entries each commit left. */
  const history = [[COFFEE, COFFEE, BAKERY]];
  const shaOf = (at: number) => digest("sha1", `commit ${at}`);
  const head = () => history.at(-1)!;
  const state = {
    history,
    head,
    /** One per call that reached the ledger: what becomes of it. */
    fates: [] as ("lands, unanswered" | "never arrives")[],
    bodies: [] as Body[],
    /** The accounts it opens, which are what a budget may name. */
    accounts: ["Expenses:Food"],
    /** Runs once, when the ledger did not find the commit it was asked for. */
    afterSearch: undefined as undefined | (() => void),
    /** Runs once, after the preview it answers with instead. */
    afterAsk: undefined as undefined | (() => void),
  };
  const twins = (entries: readonly string[], text: string) =>
    entries.filter((entry) => entry === text).length;

  /** One slice write, `change` being what it leaves of the entries it names. */
  const write = async (
    refs: readonly Ref[],
    body: Body,
    replacement: string | undefined,
  ) => {
    state.bodies.push(body);
    const ask = body.base !== undefined && body.dryRun === true;
    const fate = ask ? undefined : state.fates.shift();
    if (fate === "never arrives") throw lost();
    const from = body.base
      ? history[history.findIndex((_, at) => shaOf(at) === body.base)]!
      : head();
    const named = refs.map(({ entry_hash }) => {
      const [hash, twin = "0"] = entry_hash.split(":");
      const text = from.filter((entry) => digest("md5", entry) === hash);
      if (!text[Number(twin)]) {
        throw new FavaApiError("not found", 404, {
          error: `Entry with ID '${entry_hash}' not found`,
        });
      }
      return { text: text[0]!, twin: Number(twin), count: text.length };
    });
    const apply = (entries: readonly string[]) => {
      if (named.some(({ text, count }) => twins(entries, text) !== count)) {
        return undefined;
      }
      const seen = new Map<string, number>();
      return entries.flatMap((entry) => {
        const place = seen.get(entry) ?? 0;
        seen.set(entry, place + 1);
        const hit = named.some((n) => n.text === entry && n.twin === place);
        return hit ? (replacement === undefined ? [] : [replacement]) : [entry];
      });
    };
    const answer = (commit?: string) => ({
      data: {
        success: true,
        data: {
          message: commit ? "done" : "Would do it",
          entry_hash: replacement
            ? digest("md5", replacement)
            : refs[0]!.entry_hash,
          new_entry_hash: replacement && digest("md5", replacement),
          new_sha256sum: replacement && digest("sha256", replacement),
          deleted_hashes: refs.map(({ entry_hash }) => entry_hash),
          unchanged: false,
          files: ["main.bean"],
          errors_before: 0,
          errors_after: 0,
          new_errors: [],
          ...(commit
            ? { commit }
            : { preview: [{ path: "main.bean", text: "entry" }] }),
        },
      },
    });
    if (ask) {
      const start = history.indexOf(from);
      const made = history.findIndex(
        (left, at) =>
          at > start &&
          JSON.stringify(apply(history[at - 1]!)) === JSON.stringify(left),
      );
      if (made > 0) return answer(shaOf(made));
      state.afterSearch?.();
      state.afterSearch = undefined;
    }
    const left = apply(head());
    if (!left) throw conflict();
    if (body.dryRun) {
      state.afterAsk?.();
      state.afterAsk = undefined;
      return answer();
    }
    history.push(left);
    if (fate === "lands, unanswered") throw lost();
    return answer(shaOf(history.length - 1));
  };

  const client = {
    repo: {
      repoGetAllCommits: async () => ({
        data: { success: true, data: [{ sha: shaOf(history.length - 1) }] },
      }),
    },
    reports: {
      getLedgerAccounts: async () => ({
        data: {
          success: true,
          data: Object.fromEntries(state.accounts.map((name) => [name, {}])),
        },
      }),
    },
    journal: {
      getJournal: async (
        _o: string,
        _n: string,
        { directive_types }: { directive_types: string[] },
      ) => {
        const items = directive_types.includes("Open")
          ? state.accounts.map((account) => ({
              directive_type: "Open",
              account,
              currencies: null,
              source: { path: "main.bean", lineno: 1 },
            }))
          : [];
        return {
          data: { success: true, data: { items, total: items.length } },
        };
      },
      deleteSourceSlice: (_o: string, _n: string, body: Ref & Body) =>
        write([body], body, undefined),
      deleteMultiSourceSlices: (
        _o: string,
        _n: string,
        body: { entries: Ref[] } & Body,
      ) => write(body.entries, body, undefined),
      updateSourceSlice: (
        _o: string,
        _n: string,
        body: Ref & { new_content: string } & Body,
      ) => write([body], body, body.new_content),
    },
  };
  return { state, client };
}

const OPERATIONS = {
  delete: {
    rest: ["POST", "entry-source/delete"],
    gql: ["deleteLedgerEntrySourceSlice", "DeleteSourceSliceInput"],
    mcp: "deleteEntrySource",
    input: (twin: number) => refTo(COFFEE, twin),
    left: [[COFFEE, BAKERY]],
  },
  "delete many": {
    rest: ["POST", "entry-source/delete-many"],
    gql: [
      "deleteMultipleLedgerEntrySourceSlices",
      "DeleteMultiSourceSlicesInput",
    ],
    mcp: "deleteEntrySources",
    input: (twin: number) => ({
      entries: [refTo(COFFEE, twin), refTo(BAKERY)],
    }),
    left: [[COFFEE]],
  },
  edit: {
    rest: ["PUT", "entry-source"],
    gql: ["updateLedgerEntrySourceSlice", "UpdateSourceSliceInput"],
    mcp: "updateEntrySource",
    input: (twin: number) => ({ ...refTo(COFFEE, twin), newContent: EDITED }),
    left: [
      [EDITED, COFFEE, BAKERY],
      [COFFEE, EDITED, BAKERY],
    ],
  },
} as const;
type Operation = keyof typeof OPERATIONS;
const SURFACES = ["rest", "gql", "mcp"] as const;
type Surface = (typeof SURFACES)[number];
type Outcome = {
  ok: boolean;
  code?: string;
  commit?: string;
  message?: string;
};

async function fixture() {
  const { state, client } = fakeLedger();
  const service = new LedgerJournalService(
    { getPublicApiClient: async () => client } as never,
    {} as never,
  );
  resolver = new LedgerJournalMutationResolver(service);
  const rest = await startV1TestServer(
    { services: { ledgerJournal: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    {
      identity,
      services: { ledgerJournal: service },
    } as unknown as McpRequestContext,
    config,
  );
  const mcp = new Client({ name: "request-id-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(a), server.connect(b)]);

  const call = async (
    surface: Surface,
    operation: Operation,
    input: object,
  ): Promise<Outcome> => {
    const names = OPERATIONS[operation];
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/${names.rest[1]}`,
        {
          method: names.rest[0],
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      const body = await response.json();
      return response.status === 200
        ? { ok: true, commit: body.commit, message: body.message }
        : { ok: false, code: body.error.code };
    }
    if (surface === "gql") {
      const result = await graphql({
        schema,
        source: `mutation($input:${names.gql[1]}!) { r: ${names.gql[0]}(ledgerId:"alice/main",input:$input) { message commit } }`,
        variableValues: { input },
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const error = result.errors?.[0];
      return error
        ? {
            ok: false,
            code: formatError(error.toJSON(), error).extensions?.code as string,
          }
        : { ok: true, ...(result.data!.r as object) };
    }
    const result = await mcp.callTool({
      name: names.mcp,
      arguments: input as Record<string, unknown>,
    });
    const { error, result: written } = result.structuredContent as {
      result?: { commit?: string; summary: string };
      error?: { code: string };
    };
    return result.isError
      ? { ok: false, code: error!.code }
      : { ok: true, commit: written!.commit, message: written!.summary };
  };
  const close = async () => {
    await mcp.close();
    await server.close();
    await rest.close();
  };
  return { state, call, close };
}

const CASES = SURFACES.flatMap((surface) =>
  (Object.keys(OPERATIONS) as Operation[]).flatMap((operation) =>
    [0, 1].map((twin) => [surface, operation, twin] as const),
  ),
);

describe.each(CASES)("%s: a %s of twin %i", (surface, operation, twin) => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => {
    f = await fixture();
  });
  afterEach(() => f.close());
  const { input, left } = OPERATIONS[operation];
  const once = left[twin] ?? left[0];
  const send = (requestId?: string, more?: object) =>
    f.call(surface, operation, {
      ...input(twin),
      ...(requestId && { requestId }),
      ...more,
    });
  const commitAt = (at: number) => digest("sha1", `commit ${at}`);

  it("writes once when the caller lost the answer, or the ledger's was lost", async () => {
    f.state.fates = ["lands, unanswered"];
    expect(await send("id")).toEqual({
      ok: false,
      code: "SERVICE_UNAVAILABLE",
    });
    // Another client writes on top before the caller tries again.
    f.state.history.push([...f.state.head(), "theirs"]);
    for (const _again of [1, 2]) {
      expect(await send("id")).toMatchObject({ ok: true, commit: commitAt(1) });
    }
    expect(f.state.head()).toEqual([...once, "theirs"]);
  });

  it("answers the same after another client undid it", async () => {
    f.state.fates = ["lands, unanswered"];
    await send("id");
    f.state.history.push([COFFEE, COFFEE, BAKERY]);
    expect(await send("id")).toMatchObject({ ok: true, commit: commitAt(1) });
    expect(f.state.history).toHaveLength(3);
  });

  it("writes on the repeat when the first call never arrived", async () => {
    f.state.fates = ["never arrives", "lands, unanswered"];
    await send("id");
    f.state.history.push([...f.state.head(), "theirs"]);
    await send("id");
    expect(await send("id")).toMatchObject({ ok: true, commit: commitAt(2) });
    expect(f.state.head()).toEqual([...once, "theirs"]);
  });

  it.each(["afterSearch", "afterAsk"] as const)(
    "finds a first call that lands %s",
    async (moment) => {
      f.state.fates = ["never arrives"];
      await send("id");
      f.state[moment] = () => f.state.history.push([...once]);
      expect(await send("id")).toMatchObject({ ok: true, commit: commitAt(1) });
      expect(f.state.head()).toEqual(once);
      expect(f.state.history).toHaveLength(2);
    },
  );

  it("is refused when the twins changed, and stays refused", async () => {
    f.state.fates = ["never arrives"];
    await send("id");
    f.state.history.push([COFFEE, ...f.state.head()]);
    for (const _again of [1, 2]) {
      expect(await send("id")).toEqual({ ok: false, code: "CONFLICT" });
    }
    expect(f.state.history).toHaveLength(2);
  });

  it("refuses the id for another request, and previews what it did", async () => {
    await send("id");
    const { history } = f.state;
    const others = [
      { allowInvalid: true },
      ...(operation === "edit" ? [{ newContent: BAKERY }] : []),
    ];
    for (const other of others) {
      expect(await send("id", other)).toEqual({
        ok: false,
        code: "VALIDATION_FAILED",
      });
    }
    expect(await send("id", { dryRun: true })).toEqual({
      ok: true,
      ...(surface === "gql" && { commit: null }),
      message: expect.stringMatching(
        /^Would (change|delete) nothing: this requestId already made this write in commit /,
      ),
    });
    expect(history).toHaveLength(2);
  });

  it("goes to the ledger as before without an id", async () => {
    f.state.fates = ["lands, unanswered"];
    await send();
    await send(undefined, { allowInvalid: true });
    for (const body of f.state.bodies) expect(body).not.toHaveProperty("base");
    expect(f.state.bodies).toHaveLength(2);
    expect(fakeRedisIdempotencyState.records.size).toBe(0);
  });
});

describe.each(SURFACES)("%s: two deliberate deletes", (surface) => {
  it("remove both, each with its own id", async () => {
    const f = await fixture();
    try {
      for (const requestId of ["one", "two"]) {
        expect(
          await f.call(surface, "delete", { ...refTo(COFFEE), requestId }),
        ).toMatchObject({ ok: true });
      }
      expect(f.state.head()).toEqual([BAKERY]);
    } finally {
      await f.close();
    }
  });
});

it("answers the edit of a budget that landed, though its account is gone since", async () => {
  const f = await fixture();
  try {
    const newContent =
      '2026-12-01 custom "budget" Expenses:Food "monthly" 90 USD';
    const send = () =>
      f.call("rest", "edit", { ...refTo(COFFEE), newContent, requestId: "id" });
    f.state.fates = ["lands, unanswered"];
    await send();
    f.state.accounts = [];
    expect(await send()).toMatchObject({ ok: true });
    expect(f.state.history).toHaveLength(2);
  } finally {
    await f.close();
  }
});
