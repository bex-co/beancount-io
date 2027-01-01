import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en";
import enCore from "@/i18n/locales/en-core";
import { extractMessages } from "@/i18n/utils";

/**
 * Some features' English loads with their own pages, not in the entry chunk
 * every page downloads (`@/i18n/english`, w1/m51). That holds only while no
 * code a page shares with others names those keys, and every route into the
 * feature reaches a module that registers its English before rendering.
 */

const SRC = join(__dirname, "..", "..");
const everywhere = readFileSync(
  join(SRC, "i18n/english-everywhere.ts"),
  "utf8",
);
const DEFERRED = [
  ...everywhere.matchAll(/import "@\/(features\/.+)\/english";/g),
].map((match) => match[1]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === "__tests__" || name === "locales"
        ? []
        : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const sources = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path),
  text: readFileSync(path, "utf8"),
}));

async function catalogKeys(feature: string): Promise<string[]> {
  const catalog = await import(join(SRC, feature, "locales/en.ts"));
  return Object.keys(extractMessages(catalog.default));
}

/** A plural family is named by its base key in code. */
const namedKeys = async (feature: string) => [
  ...new Set(
    (await catalogKeys(feature)).map((key) =>
      key.replace(/_(zero|one|two|few|many|other)$/, ""),
    ),
  ),
];

/** The module each route renders as its page, as `@/…` specifiers. */
const routeComponents = sources
  .filter(({ path }) => path.startsWith("routes/"))
  .flatMap(({ text }) =>
    [...text.matchAll(/component: (\w+)/g)].flatMap(([, name]) => {
      const imported = new RegExp(
        `import (?:${name}|\\{[^}]*\\b${name}\\b[^}]*\\}) from "@/([^"]+)"`,
      ).exec(text);
      return imported ? [imported[1]] : [];
    }),
  );

describe("English that loads with its pages", () => {
  it("defers the catalogs it names", () => {
    expect(DEFERRED).toEqual([
      "features/importer",
      "features/receipt",
      "features/plaid",
      "features/bql",
      "features/ledger-data/budget",
      "features/user-settings",
      "features/ai-agent",
      "features/user-profile",
    ]);
  });

  it("keeps every English message, in the core or a deferred catalog", async () => {
    const deferredKeys = (await Promise.all(DEFERRED.map(catalogKeys))).flat();
    expect(deferredKeys.length).toBeGreaterThan(400);
    for (const key of deferredKeys) expect(enCore).not.toHaveProperty([key]);
    expect(Object.keys(en).sort()).toEqual(
      [...Object.keys(enCore), ...deferredKeys].sort(),
    );
  });

  it.each(DEFERRED)(
    "names %s keys only inside that feature",
    async (feature) => {
      const keys = await namedKeys(feature);
      const outside = sources.filter(
        ({ path }) =>
          !path.startsWith(`${feature}/`) &&
          // The plural-key list is a type, not a lookup.
          path !== "i18n/plural-keys.ts",
      );
      const leaks = outside.flatMap(({ path, text }) =>
        keys
          .filter((key) => text.includes(`"${key}"`))
          .map((key) => `${path}: ${key}`),
      );
      expect(leaks).toEqual([]);
    },
  );

  it.each(DEFERRED)(
    "registers %s English in every page a route renders from it",
    (feature) => {
      const entries = routeComponents.filter(
        (specifier) =>
          specifier === feature || specifier.startsWith(`${feature}/`),
      );
      expect(entries.length).toBeGreaterThan(0);
      for (const specifier of entries) {
        const base = join(SRC, specifier);
        const file = [
          `${base}.tsx`,
          `${base}.ts`,
          join(base, "index.tsx"),
          join(base, "index.ts"),
        ].find((candidate) => {
          try {
            return statSync(candidate).isFile();
          } catch {
            return false;
          }
        })!;
        const imports = [
          ...readFileSync(file, "utf8").matchAll(/^import "([^"]+)";$/gm),
        ].map((match) => resolve(dirname(file), match[1]));
        expect(imports, relative(SRC, file)).toContain(
          join(SRC, feature, "english"),
        );
      }
    },
  );
});
