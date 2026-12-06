import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Runs after `vite build` (yarn build): every /lgassets/ file the server
// bundle names must be one the client build emitted. The server and the client
// are separate Vite environments, and only the client's files are written to
// .output/public. The root stylesheet's URL (routes/__root.tsx, `?url`) is
// hashed from the server's own compile of src/style.css: when that differs
// from the client's, every page links a stylesheet that answers 404, paints
// unstyled until script runs and fails hydration (w5/1467). Failing here stops
// such an image from being built at all.

const ASSET_URL = /\/lgassets\/[\w.-]+/g;

/**
 * @param {string} outputDir the build's `.output` directory
 * @returns {{ missing: Map<string, string[]>, emittedStylesheets: string[] }}
 *   each named-but-missing URL with the server files that name it, and the
 *   stylesheets the client build did emit
 */
export function findMissingLinkedAssets(outputDir) {
  const serverDir = join(outputDir, "server");
  const assetsDir = join(outputDir, "public", "lgassets");
  if (!existsSync(serverDir) || !existsSync(assetsDir)) {
    throw new Error(`No server and client build in ${outputDir}`);
  }
  const missing = new Map();
  let stylesheets = 0;
  for (const file of readdirSync(serverDir, { recursive: true })) {
    if (!/\.m?js$/.test(file)) continue;
    const code = readFileSync(join(serverDir, file), "utf8");
    for (const [url] of code.matchAll(ASSET_URL)) {
      if (url.endsWith(".css")) stylesheets++;
      if (existsSync(join(outputDir, "public", url))) continue;
      missing.set(url, [...new Set([...(missing.get(url) ?? []), file])]);
    }
  }
  // An empty scan would pass every build; the root stylesheet is always named.
  if (stylesheets === 0) {
    throw new Error(`The server bundle in ${serverDir} names no stylesheet`);
  }
  const emittedStylesheets = readdirSync(assetsDir).filter((name) =>
    name.endsWith(".css"),
  );
  return { missing, emittedStylesheets };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const outputDir = resolve(process.argv[2] ?? ".output");
  const { missing, emittedStylesheets } = findMissingLinkedAssets(outputDir);
  if (missing.size > 0) {
    console.error(
      "The server bundle links files the client build did not emit, so they would answer 404:",
    );
    for (const [url, files] of missing) {
      console.error(`  ${url} (named in ${files.join(", ")})`);
    }
    console.error(
      `The client build emitted these stylesheets: ${emittedStylesheets.join(", ") || "none"}.`,
    );
    console.error(
      "A server-only stylesheet means the two builds compiled different CSS: keep Tailwind's scan independent of the build context (the source() on src/style.css's tailwindcss import).",
    );
    process.exitCode = 1;
  } else {
    console.log(
      `Every /lgassets/ file the server bundle names was emitted (${emittedStylesheets.join(", ")}).`,
    );
  }
}
