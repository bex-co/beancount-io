import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every `VITE_*` variable the code reads is baked into the public browser
 * bundle at build time, so each one must be declared and documented where a
 * deployer looks for it, and none may carry a secret.
 */

const ROOT = join(__dirname, "../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

/** `import.meta.env.VITE_X`, `import.meta.env["VITE_X"]`, `{ VITE_X } = import.meta.env`. */
function viteNamesUsed(source: string): string[] {
  const names = [
    ...source.matchAll(/import\.meta\.env\s*(?:\.|\[\s*["'])(VITE_\w+)/g),
  ].map((match) => match[1]);
  for (const destructure of source.matchAll(
    /\{([^}]*)\}\s*=\s*import\.meta\.env\b/g,
  )) {
    names.push(...(destructure[1].match(/\bVITE_\w+/g) ?? []));
  }
  return names;
}

const used = new Map<string, string[]>();
for (const file of [
  ...sourceFiles(join(ROOT, "src")),
  ...sourceFiles(join(ROOT, "server")),
]) {
  for (const name of viteNamesUsed(readFileSync(file, "utf8"))) {
    used.set(name, [...(used.get(name) ?? []), relative(ROOT, file)]);
  }
}

describe("VITE_* environment variables", () => {
  it("finds the variables the app reads", () => {
    expect([...used.keys()]).toContain("VITE_API_URL");
  });

  it.each([
    [
      "src/vite-env.d.ts",
      (name: string) =>
        new RegExp(String.raw`readonly\s+${name}\??\s*:`).test(
          read("src/vite-env.d.ts"),
        ),
    ],
    [
      ".env.example",
      (name: string) =>
        new RegExp(String.raw`^#?\s*${name}=`, "m").test(read(".env.example")),
    ],
    ["README.md", (name: string) => read("README.md").includes(`\`${name}\``)],
    [
      "Dockerfile",
      (name: string) =>
        new RegExp(String.raw`^ARG\s+${name}\b`, "m").test(read("Dockerfile")),
    ],
  ])("each one read by the code is listed in %s", (file, listed) => {
    const missing = [...used.keys()].filter((name) => !listed(name)).sort();
    expect(
      missing,
      `These VITE_* variables are read by the code but missing from ${file}. ` +
        "A VITE_* value varies per build and ships to every browser. Declare " +
        "it in src/vite-env.d.ts (readonly, optional unless required), add a " +
        "commented example to .env.example, a row to README.md's variable " +
        "table, and an ARG to Dockerfile; also pass it in " +
        "../deploy/docker-mac/docker-compose.yml. Prefer typed config in " +
        "src/config/ when the value need not vary per deployment.",
    ).toEqual([]);
  });

  it("no VITE_* variable is named like a secret", () => {
    const secretLike = [...used.keys()].filter((name) =>
      /SECRET|PASSWORD|PRIVATE|TOKEN/.test(name),
    );
    expect(
      secretLike,
      "Every VITE_* value is public: Vite inlines it into the browser bundle. " +
        "Read credentials on the server from process.env (see " +
        "src/config/config.server.ts) instead.",
    ).toEqual([]);
  });
});
