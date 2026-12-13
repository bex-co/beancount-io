import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerJournalQueryResolver } from "../../../resolvers/ledger-journal-resolver.query";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { FavaApiError } from "@/foundation/fava";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { ENTRY_NOT_FOUND_HINT } from "@/foundation/fava/error-to-domain";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

/**
 * w21/443: an entry a plugin generated shares its source's text and checksum,
 * so its context names the source on every surface. A client that edits or
 * deletes "the copy" changes the source and every other copy.
 *
 * w5/m15: a document an `option "documents"` folder supplies has no text at
 * all; its context names its file on every surface.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
  ledgerScope: "alice/main",
};

/** Each surface's own journal, which a stale hash's refusal names (w31-routine/410). */
const JOURNAL: Record<string, string> = {
  mcp: "MCP `listLedgerEntries`",
  gql: "GraphQL `getLedgerJournal`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/journal`",
};

const SLICE = '2026-06-01 * "QA Insurer" "car insurance"\n';
// Entry hashes are 32 lowercase hex digits, with `:<k>` on the k-th
// byte-identical duplicate; anything else is refused unread.
const H = {
  copy: "c0".repeat(16),
  own: "a1".repeat(16),
  older: "b2".repeat(16),
  stale: "d3".repeat(16),
  duplicate: `${"e4".repeat(16)}:1`,
  document: "f5".repeat(16),
};
const DOCUMENT_FILE = "docs/Expenses/Food/Coffee/2026-08-05.receipt.txt";
type Context = {
  generated_from?: string | null;
  document_file?: string | null;
  slice?: string;
  sha256sum?: string;
};
const contexts: Record<string, Context> = {
  [H.copy]: { generated_from: "template-hash" },
  [H.own]: { generated_from: null },
  [H.older]: {},
  [H.duplicate]: { generated_from: "duplicate-of-e4" },
  [H.document]: {
    generated_from: null,
    document_file: DOCUMENT_FILE,
    slice: "",
    sha256sum: "",
  },
};

let resolver: LedgerJournalQueryResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerJournalQueryResolver, HealthResolver],
    container: {
      get: (target) =>
        target === LedgerJournalQueryResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

async function fixture() {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const journal = {
    getContext: jest.fn(async (_owner: string, _name: string, hash: string) => {
      // The ledger service's own answer for a hash it cannot resolve.
      if (!(hash in contexts)) {
        const error = `Entry with ID '${hash}' not found`;
        throw new FavaApiError(error, 404, { success: false, error } as never);
      }
      return envelope({
        entry: {},
        sha256sum: "sha",
        slice: SLICE,
        managed_source: null,
        ...contexts[hash],
      });
    }),
  };
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 42, private: true }) },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        collaborators: {
          getLedgerCollaboratorPermission: async () =>
            envelope({ permission: "read" }),
        },
        journal,
      },
    }),
    getPublicApiClient: async () => ({ journal }),
  };
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: identity.userId, ledger_username: "alice" }),
    },
  };
  const service = new LedgerJournalService(
    fava as never,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        models as never,
        {} as never,
        fava as never,
      ),
    ),
  );
  resolver = new LedgerJournalQueryResolver(service);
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
  const client = new Client({ name: "entry-context-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  /** Each surface's read of an entry's context, as that surface returns it. */
  const read = async (
    surface: string,
    entryHash: string,
    key = "entryHash",
  ): Promise<Context | undefined> => {
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/entry-context?${key}=${entryHash}`,
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      return body.data ?? body;
    }
    if (surface === "gql") {
      const response = await graphql({
        schema,
        source: `query { getLedgerEntryContext(ledgerId:"alice/main",${key}:"${entryHash}") { generated_from document_file slice sha256sum } }`,
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      expect(response.errors).toBeUndefined();
      return (response.data as { getLedgerEntryContext: Context })
        .getLedgerEntryContext;
    }
    const response = await client.callTool({
      name: "getEntryContext",
      arguments: { [key]: entryHash },
    });
    expect(response.isError).toBeFalsy();
    return (response.structuredContent as { result?: Context }).result;
  };
  return {
    read,
    generatedFrom: async (surface: string, entryHash: string, key?: string) =>
      (await read(surface, entryHash, key))?.generated_from,
    journal,
    /** Two different hashes in one call refuse before the ledger read. */
    conflictRefused: async (surface: string) => {
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/entry-context?entryHash=${H.copy}&entry_hash=${H.own}`,
        );
        expect(response.status).toBe(400);
        return;
      }
      if (surface === "gql") {
        const response = await graphql({
          schema,
          source: `query { getLedgerEntryContext(ledgerId:"alice/main",entryHash:"${H.copy}",entry_hash:"${H.own}") { slice } }`,
          contextValue: { identity, getCurrentIdentity: () => identity },
        });
        expect(response.errors).not.toBeUndefined();
        return;
      }
      const response = await client.callTool({
        name: "getEntryContext",
        arguments: { entryHash: H.copy, entry_hash: H.own },
      });
      expect(response.isError).toBe(true);
    },
    /**
     * Each surface's refusal message for an entry hash. Its hint names this
     * surface's own journal, where fresh hashes come from (w31-routine/410); it named
     * MCP's `listLedgerEntries` on all three.
     */
    refusal: async (surface: string, entryHash: string) => {
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/entry-context?entryHash=${entryHash}`,
        );
        expect(response.status).toBe(404);
        const { error } = (await response.json()) as {
          error: { message: string; metadata: { hint: string } };
        };
        expect(error.metadata.hint).toBe(ENTRY_NOT_FOUND_HINT);
        expect(error.metadata.hint).toContain(JOURNAL.rest);
        return error.message;
      }
      if (surface === "gql") {
        const response = await graphql({
          schema,
          source: `query { getLedgerEntryContext(ledgerId:"alice/main",entryHash:"${entryHash}") { slice } }`,
          contextValue: { identity, getCurrentIdentity: () => identity },
        });
        const error = response.errors?.[0];
        const { hint } = formatError(error!.toJSON(), error!).extensions as {
          hint: string;
        };
        expect(hint).toBe(ENTRY_NOT_FOUND_HINT);
        expect(hint).toContain(JOURNAL.gql);
        return error?.message;
      }
      const response = await client.callTool({
        name: "getEntryContext",
        arguments: { entryHash },
      });
      expect(response.isError).toBe(true);
      const { error } = response.structuredContent as {
        error: { code: string; message: string; hint: string };
      };
      expect(error.code).toBe("NOT_FOUND");
      expect(error.hint).toBe(ENTRY_NOT_FOUND_HINT);
      expect(error.hint).toContain(JOURNAL.mcp);
      return error.message;
    },
    /** Each surface's error code for a value that is not an entry hash. */
    badShapeCode: async (surface: string, entryHash: string) => {
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/entry-context?entryHash=${encodeURIComponent(entryHash)}`,
        );
        return ((await response.json()) as { error: { code: string } }).error
          .code;
      }
      if (surface === "gql") {
        const response = await graphql({
          schema,
          source: `query { getLedgerEntryContext(ledgerId:"alice/main",entryHash:${JSON.stringify(entryHash)}) { slice } }`,
          contextValue: { identity, getCurrentIdentity: () => identity },
        });
        return (
          response.errors?.[0]?.originalError as
            | { category?: string }
            | undefined
        )?.category;
      }
      const response = await client.callTool({
        name: "getEntryContext",
        arguments: { entryHash },
      });
      expect(response.isError).toBe(true);
      return (response.structuredContent as { error: { code: string } }).error
        .code;
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe.each(["rest", "gql", "mcp"])("entry context via %s", (surface) => {
  it("names the entry a copy was generated from, null otherwise", async () => {
    const f = await fixture();
    try {
      expect(await f.generatedFrom(surface, H.copy)).toBe("template-hash");
      expect(await f.generatedFrom(surface, H.own)).toBeNull();
      // An older ledger service omits the field: read as "not a copy".
      expect(await f.generatedFrom(surface, H.older)).toBeNull();
    } finally {
      await f.close();
    }
  });

  // w5/m15: the journal lists a document the documents folder supplies, and
  // reading it answered NOT_FOUND with advice to refresh a hash that was not
  // stale. Its context names its file, with no text to edit.
  it("names the file of a document the documents folder supplies", async () => {
    const f = await fixture();
    try {
      expect(await f.read(surface, H.document)).toMatchObject({
        document_file: DOCUMENT_FILE,
        slice: "",
        sha256sum: "",
        generated_from: null,
      });
      // A ledger answer without the field reads as "not a document".
      expect((await f.read(surface, H.older))?.document_file).toBeNull();
    } finally {
      await f.close();
    }
  });

  // w23-routine/047: a stale hash read "Ledger resource not found", as if the ledger
  // itself were gone.
  it("names the entry a stale hash no longer resolves to", async () => {
    const f = await fixture();
    try {
      expect(await f.refusal(surface, H.stale)).toBe(
        `Entry with ID '${H.stale}' not found`,
      );
    } finally {
      await f.close();
    }
  });

  // List output names the second of two byte-identical entries
  // `<hash>:1`; that ID must resolve like any other.
  it("resolves the :<k> ID of a repeated entry", async () => {
    const f = await fixture();
    try {
      expect(await f.generatedFrom(surface, H.duplicate)).toBe(
        "duplicate-of-e4",
      );
    } finally {
      await f.close();
    }
  });

  // w23-routine/m3/t001: the note's repro — the `entry_hash` spelling list output
  // uses works where `entryHash` did. (The MCP resource twin carries the hash in
  // its required path segment `entry-context/{entryHash}`, without a query alias;
  // w31-routine/506.)
  it("accepts the entry_hash spelling list output uses", async () => {
    const f = await fixture();
    try {
      expect(await f.generatedFrom(surface, H.copy, "entry_hash")).toBe(
        "template-hash",
      );
    } finally {
      await f.close();
    }
  });

  // w23-routine/m3/t006: two different hashes refuse before the ledger read.
  it("refuses conflicting entryHash and entry_hash", async () => {
    const f = await fixture();
    try {
      await f.conflictRefused(surface);
      expect(f.journal.getContext).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // The hash is one URL segment on the ledger service: a value that could
  // add segments, a query or a fragment is refused before any ledger read.
  it.each([
    `../../other/context/${H.copy}`,
    `${H.copy}?x=1`,
    `${H.copy}#x`,
    `${H.copy}/x`,
    `${H.copy}%2Fx`,
    H.copy.toUpperCase(),
    `${H.copy}:`,
    `${H.copy}:0`,
    `${H.copy}:01`,
    `${H.copy}:1:2`,
    "",
  ])("refuses %j as BAD_USER_INPUT without a ledger read", async (bad) => {
    const f = await fixture();
    try {
      expect(await f.badShapeCode(surface, bad)).toBe("BAD_USER_INPUT");
      expect(f.journal.getContext).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

// w31-routine/504: typed GraphQL clients bind unused nullable alias variables to
// explicit null; that must match omitting the unused twin, and both-null must
// return the required-field error rather than the hash-format error.
describe("GraphQL explicit null on entryHash/entry_hash alias (w31-routine/504)", () => {
  const QUERY = `query($entryHash: String, $entry_hash: String) {
    getLedgerEntryContext(ledgerId: "alice/main", entryHash: $entryHash, entry_hash: $entry_hash) {
      generated_from
      document_file
      slice
      sha256sum
    }
  }`;

  it.each([
    ["entryHash set, entry_hash null", { entryHash: H.copy, entry_hash: null }],
    ["entryHash null, entry_hash set", { entryHash: null, entry_hash: H.copy }],
  ])(
    "accepts %s identically to omitting the unused twin",
    async (_label, vars) => {
      const f = await fixture();
      try {
        const baseline = await f.read("gql", H.copy);
        f.journal.getContext.mockClear();

        const response = await graphql({
          schema,
          source: QUERY,
          variableValues: vars,
          contextValue: { identity, getCurrentIdentity: () => identity },
        });
        expect(response.errors).toBeUndefined();
        expect(
          (response.data as { getLedgerEntryContext: Context })
            .getLedgerEntryContext,
        ).toEqual(baseline);
        expect(f.journal.getContext).toHaveBeenCalledWith(
          "alice",
          "main",
          H.copy,
        );
      } finally {
        await f.close();
      }
    },
  );

  it("refuses both entryHash and entry_hash null with the required-field error", async () => {
    const f = await fixture();
    try {
      const response = await graphql({
        schema,
        source: QUERY,
        variableValues: { entryHash: null, entry_hash: null },
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const error = response.errors?.[0];
      expect(error).toBeDefined();
      expect(error?.originalError).toMatchObject({
        category: "BAD_USER_INPUT",
        message:
          "entryHash is required (entry_hash, as list output spells it, also works).",
      });
      expect(f.journal.getContext).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});
