import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MCP_TOOLS } from "../mcp-tools";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { UnbalancedTransactionError } from "@/shared/errors";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "../mcp-context";
import type { Identity } from "@/server/api/identity";

const IDENTITY: Identity = {
  userId: "user-123",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
};
const LEDGER_ID = "alice/personal";

const entries = [
  {
    type: "transaction",
    entry: {
      date: "2026-03-06",
      flag: "*",
      postings: [
        {
          account: "Expenses:Food",
          units: { number: "10.00", currency: "USD" },
        },
        {
          account: "Assets:Cash",
          units: { number: "-5.00", currency: "USD" },
        },
      ],
    },
  },
];

function context(ledgerEntryService: unknown) {
  return {
    services: {
      ledgerData: { getErrors: jest.fn().mockResolvedValue([]) },
    } as any,
    identity: IDENTITY,
    ledgerEntryService,
  } as any;
}

type Execute = (ctx: any, input: any) => Promise<any>;
function addLedgerEntries(): Execute {
  const tool = MCP_TOOLS.find((t) => t.name === "addLedgerEntries");
  if (!tool) throw new Error("addLedgerEntries tool missing");
  return tool.execute as Execute;
}

/**
 * Commit `entries` through MCP's `addLedgerEntries`, returning the ledger's
 * reported projection `validation` directly without re-reading `getErrors`.
 */
async function commit(
  validation: {
    errorsBefore: number;
    errorsAfter: number;
    newErrors: { message: string; source?: string; code?: string }[];
    valid: boolean;
    checked?: false;
    checkError?: string;
  },
  extra?: { allowInvalid?: boolean; requestId?: string },
) {
  const addBulkEntries = jest.fn().mockResolvedValue({
    success: true,
    dryRun: false,
    message: "Added 1 entry successfully",
    files: ["main.bean"],
    validation,
  });
  const getErrors = jest.fn().mockResolvedValue([
    {
      message: "Unrelated concurrent error",
      source: { filename: "other.bean", lineno: 9 },
    },
  ]);
  const result = await addLedgerEntries()(
    {
      services: { ledgerData: { getErrors } },
      identity: IDENTITY,
      ledgerEntryService: { addBulkEntries },
    },
    { ledger: LEDGER_ID, entries, ...extra },
  );
  if (!result.ok) throw new Error("expected ok");
  return { result: result.result, getErrors };
}

describe("addLedgerEntries", () => {
  /**
   * Through the real registry rather than the bare `execute`, because the
   * envelope is the boundary's job now (w2/m28:t003): the tool throws its
   * domain error and every tool's refusal is shaped in one place. Calling
   * `execute` directly would prove only that the throw happens.
   */
  it("refuses an unbalanced transaction with UNBALANCED and the residual", async () => {
    const addBulkEntries = jest
      .fn()
      .mockRejectedValue(
        new UnbalancedTransactionError(
          "Transaction does not balance",
          "5.00 USD",
          0,
        ),
      );
    const server = assembleMcpRegistry(
      {
        ...context({ addBulkEntries }),
        identity: { ...IDENTITY, ledgerScope: LEDGER_ID },
      } as unknown as McpRequestContext,
      { api: { scopeEnforcement: "shadow" } } as AppConfig,
    );
    const client = new Client({ name: "add-entries", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    try {
      const result = await client.callTool({
        name: "addLedgerEntries",
        arguments: { ledger: LEDGER_ID, entries },
      });

      expect(addBulkEntries).toHaveBeenCalled();
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toEqual({
        ok: false,
        error: {
          code: "UNBALANCED",
          message: "Transaction does not balance",
          hint: "residual 5.00 USD; add a posting or pass allowInvalid: true",
        },
      });
      // The text half says the same thing in the words a person would use,
      // then carries the envelope for a client that reads only text.
      const lines = (result.content as { text: string }[])[0].text.split("\n");
      expect(lines.slice(0, -1)).toEqual([
        "UNBALANCED: Transaction does not balance",
        "Hint: residual 5.00 USD; add a posting or pass allowInvalid: true",
      ]);
      expect(JSON.parse(lines.at(-1) ?? "")).toEqual(result.structuredContent);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("writes with allowInvalid and reports committed.validation without reading getErrors (w31-routine/500)", async () => {
    const { result, getErrors } = await commit(
      {
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [
          {
            message: "Transaction does not balance (5.00 USD)",
            source: "main.bean:87",
            code: "E3001",
          },
        ],
        valid: false,
      },
      { allowInvalid: true },
    );

    expect(getErrors).not.toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        wrote: [{ path: "main.bean" }],
        validation: {
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            {
              message: "Transaction does not balance (5.00 USD)",
              source: "main.bean:87",
              code: "E3001",
            },
          ],
          valid: false,
        },
      }),
    );
    expect(String(result.summary)).toContain(
      "1 new bean-check error: Transaction does not balance (5.00 USD) (main.bean:87)",
    );
  });

  it("relays a clean committed.validation without reading getErrors", async () => {
    const { result, getErrors } = await commit({
      errorsBefore: 2,
      errorsAfter: 2,
      newErrors: [],
      valid: true,
    });

    expect(getErrors).not.toHaveBeenCalled();
    expect(result.validation).toEqual({
      errorsBefore: 2,
      errorsAfter: 2,
      newErrors: [],
      valid: true,
    });
    expect(String(result.summary)).toBe(
      "Added 1 entry to main.bean. No new bean-check errors.",
    );
  });

  it("preserves an unverified checked: false validation cleanly", async () => {
    const { result, getErrors } = await commit({
      errorsBefore: 0,
      errorsAfter: 0,
      newErrors: [],
      valid: false,
      checked: false,
      checkError: "the ledger check failed",
    });

    expect(getErrors).not.toHaveBeenCalled();
    expect(result.validation).toEqual({
      errorsBefore: 0,
      errorsAfter: 0,
      newErrors: [],
      valid: false,
      checked: false,
      checkError: "the ledger check failed",
    });
    expect(String(result.summary)).toBe(
      "Added 1 entry to main.bean. bean-check could not run, so the ledger is unverified: the ledger check failed",
    );
  });
});
