import "reflect-metadata";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { AssetStorageResolver } from "../api/asset-storage-resolver";
import { LedgerAssetQueryResolver } from "@/features/ledger/api/resolvers/ledger-asset-resolver";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import {
  PREVIEW_EXTENSIONS,
  viewResponseOverrides,
} from "../asset-view-response";
import { ASSET_VIEW_DESCRIPTION } from "../asset-view-description";

/**
 * w1/m3/018: every download URL a person opens previews only the allowlisted
 * types and downloads the rest (4c129d071). Each surface's description of the
 * ledger asset URL and the temporary asset URL states that rule in one shared
 * sentence, so a client learns it before it opens a link.
 */

const named = (extension: string) =>
  new RegExp(`\\${extension}\\b`).test(ASSET_VIEW_DESCRIPTION);
const previews = async (objectKey: string) =>
  (await viewResponseOverrides(objectKey, async () => undefined))
    .ResponseContentDisposition === undefined;

it.each([
  ...PREVIEW_EXTENSIONS,
  ".html",
  ".htm",
  ".svg",
  ".xml",
  ".xhtml",
  ".js",
  ".eml",
])(
  "names %s exactly when a file ending in it previews, in any case",
  async (extension) => {
    const preview = await previews(`assets/repo_42/receipt${extension}`);
    expect(named(extension)).toBe(preview);
    expect(await previews(`assets/repo_42/r${extension.toUpperCase()}`)).toBe(
      preview,
    );
  },
);

it("states which downloads preview on every surface", async () => {
  expect(PREVIEW_EXTENSIONS.length).toBeGreaterThan(0);

  const spec = JSON.parse(
    readFileSync(join(__dirname, "../../../../docs/openapi/v1.json"), "utf8"),
  ) as { paths: Record<string, Record<string, { description?: string }>> };
  const rest = [
    spec.paths["/api-gateway/v1/asset-download-url"]!.get!.description,
    spec.paths["/api-gateway/v1/temp-assets/download-url"]!.get!.description,
  ];

  const schema = await buildSchema({
    resolvers: [LedgerAssetQueryResolver, AssetStorageResolver],
    container: { get: () => ({}) },
    validate: true,
  });
  const introspection = await graphql({
    schema,
    source: '{ __type(name: "Query") { fields { name description } } }',
  });
  const queryFields = (
    introspection.data!.__type as {
      fields: { name: string; description: string | null }[];
    }
  ).fields;
  const gql = ["getLedgerAssetDownloadUrl", "generateTempAssetDownloadUrl"].map(
    (name) => queryFields.find((field) => field.name === name)!.description,
  );

  const server = assembleMcpRegistry(
    {
      identity: { userId: "usr_alice", method: "oauth", scopes: new Set() },
    } as unknown as McpRequestContext,
    { api: { scopeEnforcement: "enforce" } } as AppConfig,
  );
  const client = new Client({ name: "asset-view-description", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  try {
    const { resourceTemplates } = await client.listResourceTemplates();
    const mcp = ["ledgerAssetDownloadUrl", "tempAssetDownloadUrl"].map(
      (name) =>
        resourceTemplates.find((template) => template.name === name)!
          .description,
    );
    for (const description of [...rest, ...gql, ...mcp]) {
      expect(description).toContain(ASSET_VIEW_DESCRIPTION);
    }
  } finally {
    await client.close();
    await server.close();
  }
});
