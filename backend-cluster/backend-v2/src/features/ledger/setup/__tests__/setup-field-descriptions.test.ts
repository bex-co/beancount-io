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
import {
  HISTORY_START_DESCRIPTION,
  OPENING_AMOUNT_DESCRIPTION,
  previewLedgerSetup,
} from "../build-ledger";

/**
 * w31-routine/225: an omitted `historyStart` falls back to the server's UTC date. At
 * 21:51 PST that is already tomorrow, so every account opened a day after the
 * user's today and their first entry was refused as using an inactive
 * account. The server cannot know the caller's zone, so the field itself has
 * to say what an omitted value means and ask for the user's local date — on
 * every surface a caller reads it from.
 */
describe("setup historyStart says what an omitted value means (w31-routine/225)", () => {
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
});

/**
 * w31-routine/306: a setup account's `amount` is its own opening posting, but the
 * balance assertion written for it counts the accounts under it, so a parent
 * known alongside its sub-accounts asserts their sum. The field says so.
 */
describe("setup account amount says what its assertion covers (w31-routine/306)", () => {
  it("names the own posting, the owed sign and the accounts under it", () => {
    for (const phrase of [
      "openingState known",
      "own opening posting",
      "unsigned on a liability means owed",
      "counts the accounts under it",
      "a parent asserts its amount plus theirs",
    ]) {
      expect(OPENING_AMOUNT_DESCRIPTION).toContain(phrase);
    }
  });

  it("is what the builder does: the parent posts its amount and asserts the sum", () => {
    const main = previewLedgerSetup(
      {
        preset: "blank@1",
        historyStart: "2026-01-01",
        accounts: [
          { name: "Assets:Bank", openingState: "known", amount: "100" },
          { name: "Assets:Bank:Checking", openingState: "known", amount: "50" },
        ],
      },
      "2026-01-01",
    ).files["main.bean"];
    expect(main).toContain("  Assets:Bank 100 USD\n");
    expect(main).toContain("2026-01-01 balance Assets:Bank 150 USD\n");
  });
});

/**
 * Each shared field description, with the GraphQL input type that carries
 * the field: REST and MCP publish the one zod schema, GraphQL its own type.
 */
describe.each([
  ["historyStart", HISTORY_START_DESCRIPTION, "LedgerSetupInput"],
  ["amount", OPENING_AMOUNT_DESCRIPTION, "LedgerSetupAccountInput"],
])("the setup %s description on every surface", (field, description, type) => {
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
      expect(propertyDescriptions(body, field)).toEqual([description]);
    }
  });

  it(`is the GraphQL ${type}.${field} description`, async () => {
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
      source: `{ __type(name: "${type}") { inputFields { name description } } }`,
    });
    expect(result.errors).toBeUndefined();
    const fields = (
      result.data as {
        __type: { inputFields: { name: string; description: string | null }[] };
      }
    ).__type.inputFields;
    expect(
      fields.find((candidate) => candidate.name === field)?.description,
    ).toBe(description);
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
    const client = new Client({ name: "setup-descriptions", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    try {
      const { tools } = await client.listTools();
      for (const name of ["createLedger", "previewLedgerSetup"]) {
        const tool = tools.find((candidate) => candidate.name === name);
        expect(tool).toBeDefined();
        expect(propertyDescriptions(tool!.inputSchema, field)).toEqual([
          description,
        ]);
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
