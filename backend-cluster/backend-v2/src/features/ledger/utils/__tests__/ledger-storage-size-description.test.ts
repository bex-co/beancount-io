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
import { MCP_LEDGER_SIZE_NOTE } from "@/features/ai-agent/tools/ledger-context-tools";
import { LEDGER_STORAGE_SIZE_DESCRIPTION } from "../ledger-storage-size-description";

/**
 * w1/598: a ledger's `size` is the Git server's repository size, passed through
 * unchanged — KiB of Git storage, history included. REST called the delete
 * preview's `size` bytes, the other reads left it undescribed, and the CLI
 * printed it bare, so a reader could be off by a factor of 1024 or more and
 * mistake it for the size the size limit measures (`…/size`'s `bytes`).
 */
describe("a ledger's size says it is KiB of Git storage on every surface (w1/598)", () => {
  it("names the unit, the history, and the size limit's other measure", () => {
    for (const phrase of [
      "Git repository storage in KiB",
      "whole history included",
      "Not the size the ledger's size limit measures",
      "`bytes`",
    ]) {
      expect(LEDGER_STORAGE_SIZE_DESCRIPTION).toContain(phrase);
    }
    // MCP's ledger reads carry no field schema; their descriptions say it.
    for (const phrase of [
      "in KiB",
      "history included",
      "beancount://{owner}/{name}/size",
    ]) {
      expect(MCP_LEDGER_SIZE_NOTE).toContain(phrase);
    }
  });

  it("is every REST ledger `size` description in the published OpenAPI snapshot", () => {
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
            responses: Record<
              string,
              { content?: { "application/json"?: { schema: unknown } } }
            >;
          }
        >
      >;
      components: { schemas: Record<string, unknown> };
    };
    const ledgerReads: [string, string][] = [
      ["/api-gateway/v1/ledgers", "get"],
      ["/api-gateway/v1/ledgers/owned", "get"],
      ["/api-gateway/v1/ledgers/search", "get"],
      ["/api-gateway/v1/ledgers", "post"],
      ["/api-gateway/v1/ledgers/{owner}/{name}", "get"],
      ["/api-gateway/v1/ledgers/{owner}/{name}", "put"],
    ];
    for (const [path, method] of ledgerReads) {
      const body =
        spec.paths[path]![method]!.responses["200"]!.content![
          "application/json"
        ]!.schema;
      expect(propertyDescriptions(body, "size")).toEqual([
        LEDGER_STORAGE_SIZE_DESCRIPTION,
      ]);
    }
    expect(
      propertyDescriptions(spec.components.schemas.LedgerDeletePreview, "size"),
    ).toEqual([LEDGER_STORAGE_SIZE_DESCRIPTION]);
    // A file's own size really is bytes, and keeps saying so.
    expect(
      propertyDescriptions(spec.components.schemas.LedgerDirEntry, "size"),
    ).toEqual(["Size in bytes"]);
  });

  it("is the GraphQL Ledger.size and LedgerDeletePreview.size description", async () => {
    const schema = await buildSchema({
      resolvers: [LedgerQueryResolver, LedgerMutationResolver, HealthResolver],
      container: {
        get: (target) =>
          target === HealthResolver
            ? new HealthResolver()
            : new (target as new (workflow: unknown) => unknown)({}),
      },
    });
    for (const type of ["Ledger", "LedgerDeletePreview"]) {
      const result = await graphql({
        schema,
        source: `{ __type(name: "${type}") { fields { name description } } }`,
      });
      expect(result.errors).toBeUndefined();
      const fields = (
        result.data as {
          __type: { fields: { name: string; description: string | null }[] };
        }
      ).__type.fields;
      expect(
        fields.find((candidate) => candidate.name === "size")?.description,
      ).toBe(LEDGER_STORAGE_SIZE_DESCRIPTION);
    }
  });

  it("is said by MCP's ledger tools and resources", async () => {
    const config = {
      api: { scopeEnforcement: "enforce" },
      gitea: { hostName: "gitea", httpPort: 3000 },
    } as unknown as AppConfig;
    const server = assembleMcpRegistry(
      {
        identity: {
          userId: "usr_alice",
          method: "oauth",
          scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
        },
        ledgerWorkflow: {},
        services: {},
      } as unknown as McpRequestContext,
      config,
    );
    const client = new Client({ name: "ledger-size", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    try {
      const { tools } = await client.listTools();
      const tool = (name: string) => {
        const found = tools.find((candidate) => candidate.name === name);
        expect(found).toBeDefined();
        return found!;
      };
      // The preview shown before an irreversible delete carries it on the field.
      expect(
        propertyDescriptions(tool("deleteLedger").outputSchema, "size"),
      ).toEqual([LEDGER_STORAGE_SIZE_DESCRIPTION]);
      // The reads return ledgers with no per-field schema.
      expect(tool("listLedgers").description).toContain(MCP_LEDGER_SIZE_NOTE);
      const { resourceTemplates } = await client.listResourceTemplates();
      for (const name of [
        "ledgerMetadata",
        "accessibleLedgers",
        "ownedLedgers",
        "searchLedgers",
      ]) {
        const template = resourceTemplates.find(
          (candidate) => candidate.name === name,
        );
        expect(template?.description).toContain(MCP_LEDGER_SIZE_NOTE);
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});

/** Every `field` property's description anywhere in a JSON schema. */
function propertyDescriptions(schema: unknown, field: string): unknown[] {
  const found: unknown[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const properties = record.properties as Record<string, unknown> | undefined;
    const property = properties?.[field] as
      | { description?: unknown }
      | undefined;
    if (property) found.push(property.description);
    Object.values(record).forEach(walk);
  };
  walk(schema);
  return found;
}
