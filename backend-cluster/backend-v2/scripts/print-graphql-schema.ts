/**
 * Print the GraphQL schema's SDL from source: no server, database or Redis.
 *
 * It is the text `/api-gateway/schema.graphql` serves, because both print the
 * schema `buildGraphqlSchema` builds (without a resolver container, which
 * TypeGraphQL only needs at execution time).
 *
 * Usage: yarn schema:print [out-file]   (stdout when no file is given)
 *
 * The dashboard's codegen reads the copy at `dashboard/api-gateway.graphql`;
 * CI (backend parity) regenerates it and fails when the committed copy differs:
 *   yarn schema:print ../../dashboard/api-gateway.graphql
 */

// TypeGraphQL's decorators need the metadata polyfill before any resolver loads.
import "reflect-metadata";

import fs from "fs";
import path from "path";
import { printSchema } from "graphql";

import { buildGraphqlSchema } from "@/server/graphql/api-gateway";

async function main(): Promise<void> {
  const sdl = printSchema(await buildGraphqlSchema()) + "\n";
  const out = process.argv[2];
  if (!out) {
    process.stdout.write(sdl);
    return;
  }
  const outputPath = path.resolve(process.cwd(), out);
  fs.writeFileSync(outputPath, sdl);
  console.error(`Wrote ${outputPath}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
