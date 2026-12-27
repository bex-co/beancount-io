import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse, type DefinitionNode } from "graphql";

/**
 * The GraphQL documents the dashboard and mobile app send: what each client's
 * codegen compiles (`dashboard/codegen.ts`, `mobile/codegen.ts`) and the
 * inline `gql` documents in their source. CI (backend parity) also runs when
 * the `.graphql` documents change.
 */

// helpers → __tests__ → graphql → server → src → backend-v2 → backend-cluster → repository root
export const REPO_ROOT = path.resolve(__dirname, "../../../../../../..");
export const CLIENT_SOURCE_DIRS = ["dashboard/src", "mobile/src"];
// `dashboard/src/test` is test support (setup, mocks, cache priming): its
// documents never reach the API.
const SKIPPED_DIRS = new Set([
  "node_modules",
  "__tests__",
  "test",
  "generated-graphql",
]);

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) yield* sourceFiles(full);
    } else if (
      /\.(graphql|ts|tsx)$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name)
    ) {
      yield full;
    }
  }
}

/** The GraphQL documents in one source file. */
function documentsIn(file: string): string[] {
  const source = readFileSync(file, "utf8");
  if (file.endsWith(".graphql")) return [source];
  return [...source.matchAll(/gql`([^`]*)`/g)].map((match) =>
    // Interpolated fragments are defined elsewhere; drop the placeholders.
    match[1].replace(/\$\{[^}]*\}/g, ""),
  );
}

/** Every definition one client's documents hold, with its file relative to the repository root. */
export function clientDefinitions(
  client: string,
): { file: string; definition: DefinitionNode }[] {
  const definitions: { file: string; definition: DefinitionNode }[] = [];
  for (const file of sourceFiles(path.join(REPO_ROOT, client))) {
    for (const source of documentsIn(file)) {
      for (const definition of parse(source).definitions) {
        definitions.push({ file: path.relative(REPO_ROOT, file), definition });
      }
    }
  }
  return definitions;
}
