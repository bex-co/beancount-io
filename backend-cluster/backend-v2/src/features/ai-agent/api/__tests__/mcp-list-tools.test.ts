import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { RESOURCE_SCHEME } from "../mcp-resources";
import {
  authorizationActionForOp,
  classifyOp,
  mcpOpId,
  mcpResourceOpId,
} from "@/server/api/op-class";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "../mcp-context";

/**
 * The list tools tools-only hosts need (ADR 019 D7): each must return exactly
 * what its resource twin returns, from the same service call with the same
 * identity and ledger, so the two surfaces cannot disagree.
 */

const config = { api: { scopeEnforcement: "shadow" } } as AppConfig;
const LEDGER = "alice/main";
const CONNECTIONS = [{ id: "pitm_1", institutionName: "Bank A" }];
const ACCOUNTS = [{ id: "pacc_1", itemId: "pitm_1", mappedAccount: null }];
const STAGED = [{ id: "ptxn_1", accountId: "pacc_1", amount: 12.5 }];
const fakeServices = () => ({
  plaidItem: {
    getItems: jest.fn().mockResolvedValue(CONNECTIONS),
    getAccountsForLedger: jest.fn().mockResolvedValue(ACCOUNTS),
    getUnsyncedTransactions: jest.fn().mockResolvedValue(STAGED),
  },
  ledgerWorkflow: {
    listLedgers: jest.fn().mockResolvedValue([]),
  },
});

const identity = {
  userId: "usr_1",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_1",
  ledgerScope: LEDGER,
};

function ctx(services: ReturnType<typeof fakeServices>): McpRequestContext {
  return {
    services,
    identity,
    ledgerId: LEDGER,
    llmService: {},
    ledgerReceiptWorkflow: {},
    ledgerWorkflow: services.ledgerWorkflow,
  } as unknown as McpRequestContext;
}

async function connect(services: ReturnType<typeof fakeServices>) {
  const server = assembleMcpRegistry(ctx(services), config);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

async function readJson(client: Client, path: string) {
  const { contents } = await client.readResource({
    uri: `${RESOURCE_SCHEME}://${LEDGER}/${path}`,
  });
  return JSON.parse(String((contents[0] as { text: string }).text));
}

describe("listBankConnections", () => {
  it("returns what the banks and bank-accounts resources return", async () => {
    const services = fakeServices();
    const { client, close } = await connect(services);
    const result = await client.callTool({
      name: "listBankConnections",
      arguments: {},
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      ok: true,
      result: {
        connections: await readJson(client, "banks"),
        accounts: await readJson(client, "bank-accounts"),
      },
    });
    expect(services.plaidItem.getItems).toHaveBeenCalledWith(identity, LEDGER);
    expect(services.plaidItem.getAccountsForLedger).toHaveBeenCalledWith(
      identity,
      LEDGER,
    );
    await close();
  });

  it("reports a refusal from the service as a tool error", async () => {
    const services = fakeServices();
    services.plaidItem.getItems.mockRejectedValue(
      Object.assign(new Error("Not allowed to list bank connections"), {
        category: "FORBIDDEN",
      }),
    );
    const { client, close } = await connect(services);
    const result = await client.callTool({
      name: "listBankConnections",
      arguments: {},
    });
    expect(result.isError).toBe(true);
    await close();
  });
});

describe("listStagedBankTransactions", () => {
  it.each([
    [undefined, "bank-transactions/unsynced"],
    ["pacc_1", "bank-transactions/unsynced?accountId=pacc_1"],
  ])(
    "returns what the unsynced resource returns (accountId %s)",
    async (accountId, path) => {
      const services = fakeServices();
      const { client, close } = await connect(services);
      const result = await client.callTool({
        name: "listStagedBankTransactions",
        arguments: accountId ? { accountId } : {},
      });
      const rows = await readJson(client, path);
      // Without `limit` the tool returns every row and says nothing remains.
      expect(result.structuredContent).toEqual({
        ok: true,
        result: rows,
        page: { returned: (rows as unknown[]).length, page: 1, hasMore: false },
      });
      expect(
        services.plaidItem.getUnsyncedTransactions,
      ).toHaveBeenNthCalledWith(1, identity, accountId, LEDGER, {
        page: undefined,
        limit: undefined,
      });
      await close();
    },
  );

  it("refuses an argument the resource does not take", async () => {
    const { client, close } = await connect(fakeServices());
    const result = await client.callTool({
      name: "listStagedBankTransactions",
      arguments: { itemId: "pitm_1" },
    });
    expect(result.isError).toBe(true);
    await close();
  });

  it("publishes parameter descriptions for accountId, page, and limit in tools/list", async () => {
    const { client, close } = await connect(fakeServices());
    try {
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "listStagedBankTransactions");
      const props = tool?.inputSchema.properties as
        | Record<string, { description?: string }>
        | undefined;
      expect(props?.accountId?.description).toContain("listBankConnections");
      expect(props?.page?.description).toBeTruthy();
      expect(props?.limit?.description).toBeTruthy();
    } finally {
      await close();
    }
  });
});

/**
 * w31-routine/628: `limit` goes to 1,000 and an entry has no size bound, so
 * 1,000 transactions of the demo ledger were a 640 KB result, past a host's
 * tool-result limit, which cut or refused it before the agent read
 * `page.hasMore`. The page now stops at 100 KB and says where to resume.
 */
describe("listLedgerEntries byte ceiling", () => {
  /** About 640 bytes serialized, the demo ledger's transaction row. */
  const transaction = (i: number) => ({
    t: "Transaction",
    date: "2016-01-04",
    flag: "*",
    payee: "Farmer Fresh",
    narration: `Buying groceries ${String(i).padStart(4, "0")}`,
    entry_hash: `${String(i).padStart(4, "0")}${"0".repeat(28)}`,
    meta: { filename: "/ledger/main.bean", lineno: 100 + i },
    tags: ["groceries"],
    links: [],
    postings: [
      { account: "Liabilities:US:CreditCard", amount: "-62.03 USD" },
      { account: "Expenses:Food:Groceries", amount: "62.03 USD" },
    ],
    notes: "x".repeat(260),
  });
  const narrow = (i: number) => ({ t: "Open", entry_hash: `h${i}` });

  /** A journal service that pages `entries` by `offset` and `limit`. */
  function journalOf(entries: Record<string, unknown>[]) {
    const getJournal = jest.fn(
      async ({ query }: { query?: { offset?: number; limit?: number } }) => {
        const offset = query?.offset ?? 0;
        const data = entries.slice(offset, offset + (query?.limit ?? 20));
        return { total: entries.length, data, is_empty: entries.length === 0 };
      },
    );
    return { ...fakeServices(), ledgerJournal: { getJournal } };
  }

  async function list(
    services: ReturnType<typeof journalOf>,
    args: Record<string, unknown>,
  ) {
    const server = assembleMcpRegistry(
      ctx(services as unknown as ReturnType<typeof fakeServices>),
      config,
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([client.connect(a), server.connect(b)]);
    try {
      const result = await client.callTool({
        name: "listLedgerEntries",
        arguments: args,
      });
      expect(result.isError).toBeFalsy();
      const [block] = result.content as { type: "text"; text: string }[];
      const [lead, last, ...rest] = block.text.split("\n");
      expect(rest).toEqual([]);
      // The text block's last line is what structuredContent carries.
      expect(JSON.parse(last)).toEqual(result.structuredContent);
      const { result: page, page: signal } = result.structuredContent as {
        result: { total: number; data: { entry_hash: string }[] };
        page: {
          returned: number;
          hasMore: boolean;
          nextOffset?: number;
        };
      };
      return { lead, bytes: Buffer.byteLength(last), page, signal };
    } finally {
      await client.close();
      await server.close();
    }
  }

  it("keeps fewer than 1,000 wide entries, within 100 KB, and pages on", async () => {
    const entries = Array.from({ length: 1044 }, (_, i) => transaction(i));
    expect(JSON.stringify(entries[0]).length).toBeGreaterThan(600);
    const services = journalOf(entries);
    const first = await list(services, { limit: 1000 });
    const kept = first.page.data.length;
    expect(kept).toBeGreaterThan(100);
    expect(kept).toBeLessThan(1000);
    expect(first.bytes).toBeLessThanOrEqual(100_000);
    expect(first.page.total).toBe(1044);
    expect(first.page.data).toEqual(entries.slice(0, kept));
    expect(first.signal).toMatchObject({
      returned: kept,
      hasMore: true,
      nextOffset: kept,
    });
    expect(first.lead).toBe(
      `1044 entries (showing 1–${kept}, cut at 100 KB; next offset ${kept})`,
    );

    // Paging by nextOffset reaches every entry once, in order.
    const seen = first.page.data.map((entry) => entry.entry_hash);
    let next = first.signal.nextOffset;
    while (next !== undefined) {
      const page = await list(services, { limit: 1000, offset: next });
      expect(page.bytes).toBeLessThanOrEqual(100_000);
      seen.push(...page.page.data.map((entry) => entry.entry_hash));
      next = page.signal.nextOffset;
    }
    expect(seen).toEqual(entries.map((entry) => entry.entry_hash));
  });

  it("keeps every one of 1,000 narrow entries", async () => {
    const entries = Array.from({ length: 1000 }, (_, i) => narrow(i));
    const { lead, page, signal } = await list(journalOf(entries), {
      limit: 1000,
    });
    expect(page.data).toEqual(entries);
    expect(signal).toMatchObject({ returned: 1000, hasMore: false });
    expect(lead).toBe("1000 entries");
  });

  it("returns a first entry that alone is over the ceiling", async () => {
    const entries = [
      { ...narrow(0), notes: "é".repeat(100_000) },
      narrow(1),
      narrow(2),
    ];
    const { lead, page, signal } = await list(journalOf(entries), {});
    expect(page.data).toEqual(entries.slice(0, 1));
    expect(signal).toMatchObject({ returned: 1, hasMore: true, nextOffset: 1 });
    expect(lead).toBe("3 entries (showing 1–1, cut at 100 KB; next offset 1)");
  });
});

/**
 * The unpaged lists stop at 100 KB too. Omitting `page`/`limit` returns every
 * staged row, and a bank sync stages hundreds: past about 260 rows the result
 * passes what a host hands a model, which cuts or refuses it before the agent
 * reads `page.hasMore` — the same failure w31-routine/628 and /637 fixed for
 * the paged lists. The cut page counts every row and resumes by `offset`;
 * the resource twin and REST still list every row.
 */
describe("unpaged MCP lists stop at 100 KB", () => {
  /** A staged row as the service returns it, about 380 bytes serialized. */
  const stagedRow = (i: number) => ({
    id: `ptxn_${i}`,
    plaidAccountId: "pacc_1",
    transactionId: `plaid-txn-${i}`,
    date: "2026-09-14",
    amount: 12.5,
    merchantName: "Farmer Fresh",
    name: "FARMER FRESH MARKET #0042",
    category: "FOOD_AND_DRINK",
    isPending: false,
    syncedToLedger: false,
    createdAt: "2026-09-15T08:30:00.000Z",
    accountName: "Everyday Checking",
    institutionName: "Bank A",
    ledgerAccount: "Assets:Bank:Checking",
  });

  /** A ledger catalog row as `mapToLedger` returns it, about 355 bytes. */
  const ledgerRow = (i: number) => ({
    id: `alice/book-${i}`,
    name: `book-${i}`,
    fullName: `alice/book-${i}`,
    sshUrl: "git@beancount.io:alice/book-1.git",
    httpUrl: "https://beancount.io/alice/book-1",
    empty: false,
    private: true,
    createdAt: "2026-01-04T05:06:07.000Z",
    updatedAt: "2026-09-14T08:30:00.000Z",
    size: 1024,
    permissions: { canWrite: true, canAdmin: false },
    description: "Household ledger",
  });

  /** Slice `rows` the way the real services page: all of them, or one page. */
  const paged = (rows: readonly unknown[]) =>
    jest.fn(
      async (
        _a: unknown,
        _b: unknown,
        _c?: unknown,
        paging?: {
          page?: number;
          limit?: number;
        },
      ) => {
        if (paging?.page === undefined && paging?.limit === undefined) {
          return [...rows];
        }
        const size = paging.limit ?? 30;
        const start = ((paging.page ?? 1) - 1) * size;
        return rows.slice(start, start + size);
      },
    );

  async function callList(
    services: ReturnType<typeof fakeServices>,
    name: string,
    args: Record<string, unknown>,
  ) {
    const { client, close } = await connect(services);
    try {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).toBeFalsy();
      const [block] = result.content as { type: "text"; text: string }[];
      const [lead, last, ...rest] = block.text.split("\n");
      expect(rest).toEqual([]);
      expect(JSON.parse(last)).toEqual(result.structuredContent);
      const structured = result.structuredContent as {
        result: { id: string }[];
        page: {
          returned: number;
          hasMore: boolean;
          total?: number;
          nextOffset?: number;
        };
      };
      return {
        lead,
        bytes: Buffer.byteLength(JSON.stringify(result.structuredContent)),
        rows: structured.result,
        signal: structured.page,
      };
    } finally {
      await close();
    }
  }

  it.each([["listStagedBankTransactions"], ["listLedgers"]])(
    "cuts %s at 100 KB unpaged and resumes by offset",
    async (name) => {
      const total = 1000;
      const services = fakeServices();
      const rows =
        name === "listStagedBankTransactions"
          ? Array.from({ length: total }, (_, i) => stagedRow(i))
          : Array.from({ length: total }, (_, i) => ledgerRow(i));
      expect(JSON.stringify(rows[0]).length).toBeGreaterThan(250);
      if (name === "listStagedBankTransactions") {
        services.plaidItem.getUnsyncedTransactions = paged(rows) as never;
      } else {
        services.ledgerWorkflow.listLedgers = jest.fn(
          async ({ args }: { args: { page?: number; limit?: number } }) => {
            if (args.page === undefined && args.limit === undefined)
              return rows;
            const size = args.limit ?? 30;
            const start = ((args.page ?? 1) - 1) * size;
            return rows.slice(start, start + size);
          },
        ) as never;
      }

      const first = await callList(services, name, {});
      const kept = first.rows.length;
      expect(kept).toBeGreaterThan(100);
      expect(kept).toBeLessThan(total);
      expect(first.bytes).toBeLessThanOrEqual(100_000);
      expect(first.rows).toEqual(rows.slice(0, kept));
      expect(first.signal).toMatchObject({
        returned: kept,
        total,
        hasMore: true,
        nextOffset: kept,
      });
      expect(first.lead).toBe(
        `${total} items (showing 1–${kept}, cut at 100 KB; next offset ${kept})`,
      );

      // Paging by nextOffset reaches every row once, in order.
      const seen = first.rows.map((row) => row.id);
      let next = first.signal.nextOffset;
      while (next !== undefined) {
        const page = await callList(services, name, { offset: next });
        expect(page.bytes).toBeLessThanOrEqual(100_000);
        seen.push(...page.rows.map((row) => row.id));
        next = page.signal.nextOffset;
      }
      expect(seen).toEqual(rows.map((row) => row.id));
    },
  );

  it("refuses offset beside page or limit on listStagedBankTransactions", async () => {
    const services = fakeServices();
    const { client, close } = await connect(services);
    try {
      const result = await client.callTool({
        name: "listStagedBankTransactions",
        arguments: { offset: 10, page: 1 },
      });
      expect(result.isError).toBe(true);
      expect(services.plaidItem.getUnsyncedTransactions).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });
});

/**
 * Each tool is authorized the way its resource twin is. Bank and key reads are
 * PDP-routed: the transport gate defers to the service's own policy check. A
 * single-row tool therefore carries exactly its resource's PDP action. The
 * two-row `listBankConnections` has no single action at the transport, so the
 * legacy gate holds it to its class (`admin`) before either service runs its
 * own check — never weaker than the resources it reads.
 */
describe("list tools are authorized like their resource twins", () => {
  it.each([["listStagedBankTransactions", "bankUnsyncedTransactions"]])(
    "%s defers to the same PDP action as the %s resource",
    (tool, resource) => {
      const action = authorizationActionForOp(mcpOpId(tool));
      expect(action).toBeDefined();
      expect(action).toBe(authorizationActionForOp(mcpResourceOpId(resource)));
    },
  );

  it("holds listBankConnections to admin, the class of both resources it reads", async () => {
    expect(
      authorizationActionForOp(mcpOpId("listBankConnections")),
    ).toBeUndefined();
    for (const resource of ["bankList", "bankAccounts"]) {
      expect(classifyOp(mcpResourceOpId(resource)).class).toBe("admin");
      expect(authorizationActionForOp(mcpResourceOpId(resource))).toBeDefined();
    }

    const services = fakeServices();
    const server = assembleMcpRegistry(
      {
        ...ctx(services),
        identity: { ...identity, scopes: new Set(["ledger.read"]) },
      } as unknown as McpRequestContext,
      { api: { scopeEnforcement: "enforce" } } as AppConfig,
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([client.connect(a), server.connect(b)]);
    const result = await client.callTool({
      name: "listBankConnections",
      arguments: {},
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.structuredContent)).toContain("ledger.admin");
    expect(services.plaidItem.getItems).not.toHaveBeenCalled();
    await client.close();
    await server.close();
  });
});
