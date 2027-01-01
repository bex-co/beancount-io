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
      return /^(?:__tests__|locales|test)$/.test(name) ? [] : sourceFiles(path);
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
    [...text.matchAll(/(?:component: |<)(\w+)/g)].flatMap(([, name]) => {
      const imported = new RegExp(
        `import (?:${name}|\\{[^}]*\\b${name}\\b[^}]*\\}) from "@/([^"]+)"`,
      ).exec(text);
      return imported ? [imported[1]] : [];
    }),
  );

const texts = new Map(sources.map(({ path, text }) => [path, text]));

/** The modules a module brings with it, as paths under `src/`. */
function broughtBy(path: string, { onDemand = false } = {}): string[] {
  const statics =
    /^(?:import|export)\s(?!type\b)(?:[^"';]*?\sfrom\s+)?"([^"]+)";/gm;
  const found = [...texts.get(path)!.matchAll(statics)];
  if (onDemand)
    found.push(...texts.get(path)!.matchAll(/\bimport\(\s*"([^"]+)"/g));
  return found.flatMap(([, specifier]) => {
    const base = specifier.startsWith("@/")
      ? specifier.slice(2)
      : specifier.startsWith(".")
        ? join(dirname(path), specifier)
        : null;
    if (base === null) return [];
    const file = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
      .map((ending) => base + ending)
      .find((candidate) => texts.has(candidate));
    return file ? [file] : [];
  });
}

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
      "features/journal",
      "features/ledger-data/settings",
      "features/ledger-data/accounts",
      "features/ledger-data/commodities",
      "features/ledger-data/documents",
      "features/ledger-data/errors",
      "features/ledger-data/events",
      "features/ledger-data/holdings",
      "features/ledger-data/statistics",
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

  // A page shows parts of another feature, such as the Journal's table on the
  // Overview, and the shell does too. Each must bring the English it speaks,
  // or the reader sees a key (w31-routine/761).
  it.each(DEFERRED)(
    "registers %s English with every part of it that other code shows",
    async (feature) => {
      const keys = await namedKeys(feature);
      const inside = (path: string) => path.startsWith(`${feature}/`);
      const shownElsewhere = new Set(
        [...texts.keys()]
          // The server's own entry registers all of English.
          .filter((path) => !inside(path) && !path.endsWith("-everywhere.ts"))
          .flatMap((path) => broughtBy(path, { onDemand: true }))
          .filter(inside),
      );
      expect(shownElsewhere.size).toBeGreaterThan(0);
      const silent = [...shownElsewhere].flatMap((entry) => {
        const brought = new Set([entry]);
        for (const path of brought)
          for (const next of broughtBy(path)) brought.add(next);
        if (brought.has(`${feature}/english.ts`)) return [];
        return [...brought].filter(inside).flatMap((path) => {
          const named = keys.filter((key) =>
            texts.get(path)!.includes(`"${key}"`),
          );
          return named.map((key) => `${entry} brings ${path}: ${key}`);
        });
      });
      expect(silent).toEqual([]);
    },
  );
});
