import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerJournalQueryResolver } from "../../../resolvers/ledger-journal-resolver.query";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { AuthorizationService } from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  pinnedReadToken,
  startV1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

/**
 * w31-routine/389: a journal row names the file each `document*` value links to, as
 * Fava's statement link does, in `document_files` on the entry and on the
 * posting the key is on. The ledger service resolves it; every journal read
 * on every surface hands it on, and a row the ledger gives none has none.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity = pinnedReadToken;

const receipt = { document: "receipts/2024-01-05.pdf" };
const HASH = { named: "d0".repeat(16), unnamed: "e1".repeat(16) };
const named = {
  entry_hash: HASH.named,
  directive_type: "Transaction",
  date: "2024-01-06",
  narration: "main path",
  meta: { document: "receipts/2024-01-05.pdf" },
  document_files: receipt,
  postings: [
    {
      account: "Assets:Cash",
      units: { number: "-6.00", currency: "USD" },
    },
    {
      account: "Expenses:Food",
      units: { number: "6.00", currency: "USD" },
      meta: { document: "2024-01-05.pdf" },
      document_files: receipt,
    },
  ],
};
// Fava resolves a value in books/2024.bean from books/: it names nothing.
const unnamed = {
  entry_hash: HASH.unnamed,
  directive_type: "Transaction",
  date: "2024-01-10",
  narration: "books path",
  meta: { document: "receipts/2024-01-05.pdf" },
  postings: [
    { account: "Assets:Cash", units: { number: "-5.00", currency: "USD" } },
    { account: "Expenses:Food", units: { number: "5.00", currency: "USD" } },
  ],
};
const BY_HASH: Record<string, object> = {
  [HASH.named]: named,
  [HASH.unnamed]: unnamed,
};

type Row = {
  narration?: string;
  document_files?: Record<string, string>;
  postings?: { document_files?: Record<string, string> }[];
};
/** Each row's files: the entry's, then each posting's. */
const filesOf = (rows: Row[]) =>
  rows.map((row) => [
    row.narration,
    row.document_files,
    (row.postings ?? []).map((posting) => posting.document_files),
  ]);
const EXPECTED = [
  ["main path", receipt, [undefined, receipt]],
  ["books path", undefined, [undefined, undefined]],
];

let resolver: LedgerJournalQueryResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerJournalQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

async function fixture() {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const journal = {
    getJournal: jest.fn(async () =>
      envelope({ items: [named, unnamed], total: 2, is_empty: false }),
    ),
    getAccountJournal: jest.fn(async () =>
      envelope({
        items: [named, unnamed].map((entry) => ({
          entry,
          change: { USD: "1.00" },
          balance: { USD: "1.00" },
        })),
        total: 2,
        account: "Expenses:Food",
        with_children: true,
      }),
    ),
    getContext: jest.fn(async (_owner: string, _name: string, hash: string) =>
      envelope({
        entry: BY_HASH[hash],
        sha256sum: "sha",
        slice: "",
        managed_source: null,
      }),
    ),
  };
  const factory = { getPublicApiClient: async () => ({ journal }) };
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const service = new LedgerJournalService(factory as never, authorization);
  resolver = new LedgerJournalQueryResolver(service);
  const rest = await startV1TestServer(
    { services: { ledgerJournal: service } } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    {
      identity,
      services: { ledgerJournal: service },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "document-files-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const restRead = async (path: string) => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
    );
    expect(response.status).toBe(200);
    return response.json();
  };
  const gqlRead = async (source: string) => {
    const response = await graphql({
      schema,
      source: `{ ${source} }`,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
    expect(response.errors).toBeUndefined();
    return response.data as Record<string, never>;
  };
  const resource = async (path: string) => {
    const result = await client.readResource({
      uri: `beancount://alice/main/${path}`,
    });
    const content = result.contents[0];
    if (!("text" in content)) throw new Error("Expected JSON");
    return JSON.parse(content.text);
  };
  const tool = async (name: string, args: Record<string, unknown>) => {
    const response = await client.callTool({ name, arguments: args });
    expect(response.isError).toBeFalsy();
    return (response.structuredContent as { result: never }).result;
  };

  const reads: Record<
    string,
    {
      journal: () => Promise<Row[]>;
      accountJournal: () => Promise<Row[]>;
      context: (hash: string) => Promise<Row>;
    }
  > = {
    rest: {
      journal: async () => (await restRead("journal")).data,
      accountJournal: async () =>
        (await restRead("account-journal?account=Expenses%3AFood")).items.map(
          (item: { entry: Row }) => item.entry,
        ),
      context: async (hash) =>
        (await restRead(`entry-context?entryHash=${hash}`)).entry,
    },
    gql: {
      journal: async () =>
        (await gqlRead(`getLedgerJournal(ledgerId: "alice/main") { data }`))
          .getLedgerJournal["data"],
      accountJournal: async () =>
        (
          (
            await gqlRead(
              `getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Expenses:Food" }) { items { entry } }`,
            )
          ).getLedgerAccountJournal["items"] as { entry: Row }[]
        ).map((item) => item.entry),
      context: async (hash) =>
        (
          await gqlRead(
            `getLedgerEntryContext(ledgerId: "alice/main", entryHash: "${hash}") { entry }`,
          )
        ).getLedgerEntryContext["entry"],
    },
    mcpResource: {
      journal: async () => (await resource("journal")).data,
      accountJournal: async () =>
        (await resource("account-journal?account=Expenses%3AFood")).items.map(
          (item: { entry: Row }) => item.entry,
        ),
      context: async (hash) => (await resource(`entry-context/${hash}`)).entry,
    },
    mcpTool: {
      journal: async () =>
        ((await tool("listLedgerEntries", {})) as { data: Row[] }).data,
      // No tool reads the account journal; the resource above does.
      accountJournal: async () =>
        (await resource("account-journal?account=Expenses%3AFood")).items.map(
          (item: { entry: Row }) => item.entry,
        ),
      context: async (hash) =>
        ((await tool("getEntryContext", { entryHash: hash })) as { entry: Row })
          .entry,
    },
  };
  return {
    journal,
    reads,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe.each(["rest", "gql", "mcpResource", "mcpTool"])(
  "document_files via %s",
  (surface) => {
    it("passes the files the ledger names through the journal, account journal and entry context", async () => {
      const f = await fixture();
      try {
        const read = f.reads[surface];
        expect(filesOf(await read.journal())).toEqual(EXPECTED);
        expect(filesOf(await read.accountJournal())).toEqual(EXPECTED);
        expect(
          filesOf([
            await read.context(HASH.named),
            await read.context(HASH.unnamed),
          ]),
        ).toEqual(EXPECTED);
        // The row the ledger gives no files carries no field at all.
        const [, plain] = await read.journal();
        expect(plain).not.toHaveProperty("document_files");
      } finally {
        await f.close();
      }
    });
  },
);
