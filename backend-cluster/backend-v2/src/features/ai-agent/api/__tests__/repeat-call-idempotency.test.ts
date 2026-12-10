import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { Identity } from "@/server/api/identity";
import type { McpRequestContext } from "../mcp-context";
import { createFakeLedger } from "./fake-ledger";

/**
 * w31-routine/436. MCP's `idempotentHint: true` promises that the same call
 * sent again "will have no additional effect on its environment", so a host
 * may resend it after a lost reply. Each case sends one file-tool call twice
 * and records whether the repeat committed again; a tool that advertises the
 * hint may have no case whose repeat does.
 *
 * `updateLedgerFiles` advertised it until two identical tag edits left the tag
 * twice and made two commits on production: the `old_string` still occurs
 * once, at the start of the `new_string` the first call wrote. A whole-file
 * `content` write converges, and a repeated delete finds its path gone.
 * The hints are MCP's alone: REST and GraphQL publish none.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};

const HEADER = '2026-01-02 * "Coffee"';
const TAGGED = `${HEADER} #trip`;
const MAIN = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  HEADER,
  "  Assets:Cash -3.00 USD",
  "  Expenses:Food",
  "",
].join("\n");

const CASES = [
  {
    tool: "updateLedgerFiles",
    label: "an exact-text edit that adds a tag",
    files: [{ path: "main.bean", old_string: HEADER, new_string: TAGGED }],
    repeatCommits: true,
  },
  {
    tool: "updateLedgerFiles",
    label: "a whole-file content write",
    files: [{ path: "main.bean", content: MAIN.replace(HEADER, TAGGED) }],
    repeatCommits: false,
  },
  {
    tool: "deleteLedgerFiles",
    label: "a delete",
    files: [{ path: "notes.txt" }],
    repeatCommits: false,
  },
];

async function fixture() {
  const ledger = createFakeLedger([{ "main.bean": MAIN, "notes.txt": "x\n" }]);
  const services = {
    ledgerData: { getErrors: jest.fn(async () => ledger.errors()) },
    ledgerRepo: new LedgerRepoService(
      ledger.fava as never,
      new AuthorizationService(
        { check: jest.fn().mockResolvedValue(true) },
        jest.fn(),
      ),
    ),
  };
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "repeat-call", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    ledger,
    client,
    call: (tool: string, files: readonly object[]) =>
      client.callTool({
        name: tool,
        arguments: { description: "qa probe", files },
      }),
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("a file tool sent twice with the same arguments", () => {
  it.each(CASES)(
    "$tool, $label: the repeat commits again only when expected",
    async ({ tool, files, repeatCommits }) => {
      const f = await fixture();
      try {
        expect((await f.call(tool, files)).isError).toBeFalsy();
        const commits = f.ledger.shas().length;
        const afterFirst = f.ledger.snapshot();
        await f.call(tool, files);
        expect({
          commitsAgain: f.ledger.shas().length > commits,
          changesAgain:
            JSON.stringify(f.ledger.snapshot()) !== JSON.stringify(afterFirst),
        }).toEqual({
          commitsAgain: repeatCommits,
          changesAgain: repeatCommits,
        });
      } finally {
        await f.close();
      }
    },
  );

  it("leaves the tag twice after a repeated exact-text edit", async () => {
    const f = await fixture();
    try {
      const [edit] = CASES;
      await f.call(edit.tool, edit.files);
      await f.call(edit.tool, edit.files);
      expect(f.ledger.snapshot()["main.bean"]).toContain(`${TAGGED} #trip\n`);
    } finally {
      await f.close();
    }
  });

  it("advertises idempotentHint: true on no tool whose repeat commits again", async () => {
    const f = await fixture();
    try {
      const { tools } = await f.client.listTools();
      const idempotent = new Set(
        tools
          .filter((tool) => tool.annotations?.idempotentHint === true)
          .map((tool) => tool.name),
      );
      expect(
        CASES.filter(
          ({ tool, repeatCommits }) => repeatCommits && idempotent.has(tool),
        ).map(({ tool, label }) => `${tool}: ${label}`),
      ).toEqual([]);
      // The delete's hint stays true: its repeat changes nothing.
      expect(idempotent.has("deleteLedgerFiles")).toBe(true);
    } finally {
      await f.close();
    }
  });
});
