import "reflect-metadata";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerMutationResolver } from "@/features/ledger/api/resolvers/ledger-resolver.mutation";
import { LedgerQueryResolver } from "@/features/ledger/api/resolvers/ledger-resolver.query";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import { HISTORY_START_DESCRIPTION, previewLedgerSetup } from "../build-ledger";

/**
 * w31/225: an omitted `historyStart` falls back to the server's UTC date. At
 * 21:51 PST that is already tomorrow, so every account opened a day after the
 * user's today and their first entry was refused as using an inactive
 * account. The server cannot know the caller's zone, so the field itself has
 * to say what an omitted value means and ask for the user's local date — on
 * every surface a caller reads it from.
 */
describe("setup historyStart says what an omitted value means (w31/225)", () => {
  it("names the UTC fallback, the inactive-account refusal and the user's local date", () => {
    for (const phrase of [
      "YYYY-MM-DD",
      "every account opens on it",
      "Omitted",
      "UTC",
      "inactive account",
      "user's local date",
    ]) {
      expect(HISTORY_START_DESCRIPTION).toContain(phrase);
    }
  });

  it("is what the builder does: omitted, the accounts open on the given UTC day", () => {
    // 2026-12-02T05:51Z is 21:51 on 2026-12-01 in Los Angeles.
    const preview = previewLedgerSetup({ preset: "personal@1" }, "2026-12-02");
    expect(preview.historyStart).toBe("2026-12-02");
    expect(preview.files["main.bean"]).toMatch(/^2026-12-02 open /m);
    // The caller's local date, passed, is the one written.
    const local = previewLedgerSetup(
      { preset: "personal@1", historyStart: "2026-12-01" },
      "2026-12-02",
    );
    expect(local.files["main.bean"]).toMatch(/^2026-12-01 open /m);
    expect(local.files["main.bean"]).not.toMatch(/^2026-12-02 open /m);
  });

  it("is the REST field's description in the published OpenAPI snapshot, on create and preview", () => {
    const spec = JSON.parse(
      readFileSync(join(__dirname, "../../../../../docs/openapi/v1.json"), {
        encoding: "utf8",
      }),
    ) as {
      paths: Record<
        string,
        Record<
          string,
          {
            requestBody: {
              content: { "application/json": { schema: unknown } };
            };
          }
        >
      >;
    };
    for (const path of [
      "/api-gateway/v1/ledgers",
      "/api-gateway/v1/ledgers/preview",
    ]) {
      const body =
        spec.paths[path]!.post!.requestBody.content["application/json"].schema;
      expect(historyStartDescriptions(body)).toEqual([
        HISTORY_START_DESCRIPTION,
      ]);
    }
  });

  it("is the GraphQL LedgerSetupInput.historyStart description", async () => {
    const schema = await buildSchema({
      resolvers: [LedgerQueryResolver, LedgerMutationResolver, HealthResolver],
      container: {
        get: (target) =>
          target === HealthResolver
            ? new HealthResolver()
            : new (target as new (workflow: unknown) => unknown)({}),
      },
    });
    const result = await graphql({
      schema,
      source: `{ __type(name: "LedgerSetupInput") { inputFields { name description } } }`,
    });
    expect(result.errors).toBeUndefined();
    const fields = (
      result.data as {
        __type: { inputFields: { name: string; description: string | null }[] };
      }
    ).__type.inputFields;
    expect(
      fields.find((field) => field.name === "historyStart")?.description,
    ).toBe(HISTORY_START_DESCRIPTION);
  });

  it("is the MCP tools/list description on createLedger and previewLedgerSetup", async () => {
    const config = {
      api: { scopeEnforcement: "enforce" },
      gitea: { hostName: "gitea", httpPort: 3000 },
    } as unknown as AppConfig;
    const server = assembleMcpRegistry(
      {
        identity: {
          userId: "usr_alice",
          method: "oauth",
          scopes: new Set(["ledger.read", "ledger.write"]),
        },
        ledgerWorkflow: {},
        services: {},
      } as unknown as McpRequestContext,
      config,
    );
    const client = new Client({ name: "history-start", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    try {
      const { tools } = await client.listTools();
      for (const name of ["createLedger", "previewLedgerSetup"]) {
        const tool = tools.find((candidate) => candidate.name === name);
        expect(tool).toBeDefined();
        expect(historyStartDescriptions(tool!.inputSchema)).toEqual([
          HISTORY_START_DESCRIPTION,
        ]);
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});

/** Every `historyStart` property's description anywhere in a JSON schema. */
function historyStartDescriptions(schema: unknown): unknown[] {
  const found: unknown[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const properties = record.properties as Record<string, unknown> | undefined;
    const historyStart = properties?.historyStart as
      | { description?: unknown }
      | undefined;
    if (historyStart) found.push(historyStart.description);
    Object.values(record).forEach(walk);
  };
  walk(schema);
  return found;
}
