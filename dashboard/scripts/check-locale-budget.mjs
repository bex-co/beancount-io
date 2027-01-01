import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { resolve } from "node:path";
import ts from "typescript";

// Inspect production assets, never source size or unstable hashed filenames.
const root = resolve(process.argv[2] ?? ".output/public");
const manifest = JSON.parse(
  await readFile(resolve(root, ".vite/manifest.json"), "utf8"),
);
const config = await readFile(
  new URL("../src/i18n/config.ts", import.meta.url),
  "utf8",
);
const languages = [
  ...config.split("as const")[0].matchAll(/"([a-z]{2})"/g),
].map((match) => match[1]);
const nonEnglish = new Set(languages.filter((language) => language !== "en"));
const localeKeys = [...nonEnglish].map(
  (language) => `src/i18n/locales/${language}.ts`,
);
const failures = [];
function closure(keys, seen = new Set()) {
  for (const key of keys) {
    if (seen.has(key)) continue;
    if (!manifest[key]) throw new Error(`Missing manifest import: ${key}`);
    seen.add(key);
    closure(manifest[key].imports ?? [], seen);
  }
  return seen;
}
const entries = Object.keys(manifest).filter((key) => manifest[key].isEntry);
if (!entries.length)
  throw new Error("No client entry found; run yarn build first");
const initial = closure(entries);
const files = new Set();
for (const key of localeKeys) {
  const chunk = manifest[key];
  if (!chunk?.isDynamicEntry) {
    failures.push(`${key} must remain a dynamic locale entry`);
    continue;
  }
  if (files.has(chunk.file))
    failures.push(`${key} shares its chunk with another language`);
  files.add(chunk.file);
  if (initial.has(key))
    failures.push(`${key} is eagerly reachable from the client entry`);
  const imports = closure([key]);
  for (const other of localeKeys) {
    if (other !== key && imports.has(other))
      failures.push(`${key} eagerly imports ${other}`);
  }
}
// Also guard against a route statically importing a non-English locale.
for (const key of Object.keys(manifest).filter(
  (key) => !localeKeys.includes(key),
)) {
  for (const imported of manifest[key].imports ?? []) {
    if (localeKeys.includes(imported))
      failures.push(`${key} eagerly imports ${imported}`);
  }
}
const initialFiles = [
  ...new Set([...initial].map((key) => manifest[key].file)),
];

// Locale dictionaries can be inlined into the entry, with no manifest entry
// of their own. The production source map identifies those modules.
function hasCatalogStrings(object) {
  return object.properties.some(
    (entry) =>
      ts.isPropertyAssignment(entry) &&
      (ts.isStringLiteralLike(entry.initializer) ||
        (ts.isObjectLiteralExpression(entry.initializer) &&
          hasCatalogStrings(entry.initializer))),
  );
}

function languagesInCatalogs(source, content) {
  const tree = ts.createSourceFile(source, content, ts.ScriptTarget.Latest);
  const combined = new Set();
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const catalogs = node.properties.flatMap((property) => {
        if (
          !ts.isPropertyAssignment(property) ||
          !(
            ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
          ) ||
          !nonEnglish.has(property.name.text) ||
          !ts.isObjectLiteralExpression(property.initializer)
        ) {
          return [];
        }
        // Ignore mappings such as date locale configuration and language names.
        return hasCatalogStrings(property.initializer)
          ? [property.name.text]
          : [];
      });
      if (new Set(catalogs).size > 1) {
        catalogs.forEach((language) => combined.add(language));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return [...combined].sort();
}

/**
 * The notes to translators that `vite.config.ts` takes out of a catalog: each
 * entry's `description`, and a helper's table of `descriptions`.
 */
function translatorNotes(source, content) {
  const tree = ts.createSourceFile(source, content, ts.ScriptTarget.Latest);
  const notes = [];
  function visit(node, inNotes) {
    if (inNotes && ts.isStringLiteralLike(node)) notes.push(node.text);
    const isNotes =
      (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) &&
      /^descriptions?$/.test(node.name.text);
    ts.forEachChild(node, (child) => visit(child, inNotes || isNotes));
  }
  visit(tree, false);
  // A short one can also be a message, and a quote in one is escaped in the
  // asset. A table's keys have no spaces.
  return notes.filter((note) => /^(?=.* )[\w ,.;:()/-]{25,}$/.test(note));
}

const inspectedSources = new Set();
for (const file of initialFiles) {
  const asset = await readFile(resolve(root, file), "utf8");
  const map = JSON.parse(await readFile(resolve(root, `${file}.map`), "utf8"));
  for (const [index, mapped] of map.sources.entries()) {
    const source = mapped.replace(/^(?:\.\.\/)+/u, "");
    if (!source.startsWith("src/") || inspectedSources.has(source)) continue;
    inspectedSources.add(source);
    const locale =
      /\/(?:locales|translations)\/(?:[^/]+\/)*([a-z]{2})\.tsx?$/u.exec(source);
    if (locale && nonEnglish.has(locale[1])) {
      failures.push(`${source} is included in initial asset ${file}`);
    }
    const content = map.sourcesContent?.[index];
    if (content == null)
      throw new Error(`Missing source map content for ${source}`);
    if (/\/locales\/|-(?:locale|translations)\.ts$/.test(source)) {
      const notes = translatorNotes(source, content);
      if (notes.some((note) => asset.includes(note)))
        failures.push(`${source} ships notes to translators in ${file}`);
    }
    const combined = languagesInCatalogs(source, content);
    if (combined.length) {
      failures.push(
        `${source} ships translations for ${combined.join(", ")} in initial asset ${file}`,
      );
    }
  }
}

// A chunk spells the names of the files it loads, and each ends in a hash of
// that file's content. So a change anywhere in the dashboard gave chunks that
// it does not touch other letters, which compress to up to 180 bytes more or
// less over a page (w31-routine/760). Here the letters come from the rest of
// the name and its place among equal ones: as many, and as hard to compress,
// but the same in every build.
function evenHashes(code) {
  const names = new Map();
  return code.replace(
    /([\w.$-]+-)([\w-]{8})(?=\.(?:js|css)\b)/g,
    (_, name, hash) => {
      if (!names.has(name)) names.set(name, []);
      const hashes = names.get(name);
      if (!hashes.includes(hash)) hashes.push(hash);
      const even = createHash("sha256")
        .update(`${name}${hashes.indexOf(hash)}`)
        .digest("base64url");
      return name + even.slice(0, 8);
    },
  );
}

const gzipSizes = new Map();
async function gzipBytesOf(fileList) {
  let total = 0;
  for (const file of fileList) {
    if (!gzipSizes.has(file)) {
      const code = await readFile(resolve(root, file), "utf8");
      gzipSizes.set(file, gzipSync(evenHashes(code), { level: 9 }).length);
    }
    total += gzipSizes.get(file);
  }
  return total;
}
const gzipBytes = await gzipBytesOf(initialFiles);
// Baseline: 951,559 bytes. The first locale split measured ~334 KB gzip; the
// entry grew to 368,426 by 2026-12-11 and w1/m51 cut it to 295,920. It was
// 300,305 before w31-routine/760 and 289,817 after w31-routine/761; the budget
// is that plus about 10 KB, as for the pages below.
const maxGzipBytes = 300_000;
if (gzipBytes > maxGzipBytes)
  failures.push(`Initial JS gzip ${gzipBytes} exceeds ${maxGzipBytes} bytes`);

// What a ledger page downloads before it can respond (w1/m51): the entry plus
// every chunk its matched routes modulepreload (component, loader, error and
// not-found pieces, with their static imports). `yarn perf:interactive`
// measures what these bytes cost in time on a phone-class connection; CI
// checks the bytes, which, unlike a runner's timing, do not vary.
const ledgerRoutes = [
  "src/routes/ledger.tsx",
  "src/routes/ledger.$ledgerOwner.$ledgerName.tsx",
];
const routeBudgets = [
  {
    page: "ledger overview",
    routes: [
      ...ledgerRoutes,
      "src/routes/ledger.$ledgerOwner.$ledgerName.index.tsx",
    ],
    // 668,366 before w1/m51 and 468,701 after it; 479,477 before
    // w31-routine/760 and 466,730 after w31-routine/761, plus about 10 KB.
    maxGzipBytes: 477_000,
  },
  {
    page: "ledger files",
    routes: [
      ...ledgerRoutes,
      "src/routes/ledger.$ledgerOwner.$ledgerName.files.tree.$branch.$.tsx",
    ],
    // 625,339 before w1/m51 and 432,495 after it; 442,715 before
    // w31-routine/760 and 429,083 after w31-routine/761, plus about 10 KB.
    maxGzipBytes: 439_500,
  },
];
// Code those pages load on demand, which must not return to what they preload.
const onDemand = [
  "src/common/components/markdown-renderer.tsx",
  "src/features/journal/components/journal-table.tsx",
  "src/features/ledger-list/components/ledger-form.tsx",
  "src/common/lib/entry-write/entry-write.ts",
  "src/features/user-settings/hooks/use-stripe-redirect.ts",
  "node_modules/react-hook-form/",
  "node_modules/zod/v4/classic/",
  "node_modules/date-fns/parse.js",
  "node_modules/culori/src/index.js",
];
// English a feature registers with its own pages (src/i18n/english.ts).
const everywhere = await readFile(
  new URL("../src/i18n/english-everywhere.ts", import.meta.url),
  "utf8",
);
const pageEnglish = [
  ...everywhere.matchAll(/import "@\/(features\/.+)\/english";/g),
].map((match) => `src/${match[1]}/locales/en.ts`);
if (!pageEnglish.length)
  failures.push("src/i18n/english-everywhere.ts names no page English");

async function sourcesOf(fileList) {
  const sources = new Set();
  for (const file of fileList) {
    const map = JSON.parse(
      await readFile(resolve(root, `${file}.map`), "utf8"),
    );
    for (const source of map.sources)
      sources.add(source.replace(/^(?:\.\.\/)+/u, ""));
  }
  return sources;
}
for (const source of await sourcesOf(initialFiles)) {
  if (pageEnglish.includes(source))
    failures.push(`${source} loads with its pages but is in the entry`);
}
const routeBytes = {};
for (const { page, routes, maxGzipBytes: max } of routeBudgets) {
  const keys = routes.flatMap((route) => {
    const split = Object.keys(manifest).filter((key) =>
      key.startsWith(`${route}?tsr-split=`),
    );
    if (!split.length) failures.push(`${route} has no route chunks`);
    return split;
  });
  const pageFiles = [
    ...new Set(
      [...closure([...entries, ...keys])].map((key) => manifest[key].file),
    ),
  ];
  routeBytes[page] = await gzipBytesOf(pageFiles);
  if (routeBytes[page] > max)
    failures.push(
      `${page}: JS before hydration gzip ${routeBytes[page]} exceeds ${max} bytes`,
    );
  for (const source of await sourcesOf(pageFiles)) {
    const deferred = onDemand.find((path) => source.includes(path));
    if (deferred)
      failures.push(`${page} preloads ${source}, which loads on demand`);
  }
}
console.log(
  JSON.stringify(
    {
      initialGzipBytes: gzipBytes,
      maxGzipBytes,
      routeGzipBytes: routeBytes,
      routeMaxGzipBytes: Object.fromEntries(
        routeBudgets.map(({ page, maxGzipBytes: max }) => [page, max]),
      ),
      lazyLocales: files.size,
      failures,
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
