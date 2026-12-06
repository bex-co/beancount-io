import fs from "fs";
import path from "path";

/**
 * Expo Router route files under `app/` only mount a screen: the screen itself
 * (its UI, state, queries) lives in `src/screens/<name>/`. `yarn lint` runs
 * ESLint over `src` only, so this test is what guards `app/`.
 */

const PKG_ROOT = path.join(__dirname, "..", "..");
const APP_ROOT = path.join(PKG_ROOT, "app");
const MAX_ROUTE_LINES = 40;

// Expo Router special files that are not screen mounts. May only shrink.
const NOT_A_SCREEN_MOUNT: Record<string, string> = {
  "app/+native-intent.tsx": "rewrites incoming system paths; renders nothing",
  "app/+not-found.tsx": "Expo Router's own fallback page",
};

const RULE =
  "Route files under app/ only mount a screen: import it from " +
  "@/screens/<name> (or @/screens/<name>/<file>), wrap it in a guard or " +
  "<Stack.Screen options>, and nothing else. Put the UI, hooks, and queries " +
  `in src/screens/<name>/; keep the route under ${MAX_ROUTE_LINES} lines and ` +
  "free of react-native imports; never import a screen's internals " +
  "(@/screens/<name>/components/…, …/hooks/…). Navigator configuration " +
  "belongs in _layout.tsx.";

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : routeFiles(full);
    }
    return /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name)
      ? [full]
      : [];
  });
}

function specifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

/** Why a route file breaks the rule, or nothing when it is a plain mount. */
function problems(source: string): string[] {
  const found: string[] = [];
  const imports = specifiers(source);
  const screens = imports.filter((spec) => spec.startsWith("@/screens/"));
  if (screens.length === 0) found.push("mounts no screen from @/screens/");
  for (const spec of screens) {
    if (spec.split("/").length > 4) found.push(`reaches into ${spec}`);
  }
  for (const spec of imports) {
    if (spec === "react-native") found.push("imports react-native UI");
    if (spec.startsWith(".") || spec.includes("/src/")) {
      found.push(`imports ${spec} by path instead of the @/ alias`);
    }
  }
  const lines = source.trimEnd().split("\n").length;
  if (lines > MAX_ROUTE_LINES) found.push(`is ${lines} lines`);
  return found;
}

describe("app/ routes mount screens from src/screens", () => {
  const files = routeFiles(APP_ROOT).map((file) =>
    path.relative(PKG_ROOT, file).split(path.sep).join("/"),
  );
  const mounts = files.filter(
    (file) =>
      path.posix.basename(file) !== "_layout.tsx" &&
      !(file in NOT_A_SCREEN_MOUNT),
  );

  it("every route file is a thin screen mount", () => {
    const violations = mounts.flatMap((file) =>
      problems(fs.readFileSync(path.join(PKG_ROOT, file), "utf8")).map(
        (problem) => `${file} ${problem}`,
      ),
    );
    if (violations.length > 0) {
      throw new Error(`${RULE}\n  ${violations.join("\n  ")}`);
    }
  });

  it("the special-file allowlist names files that exist", () => {
    const stale = Object.keys(NOT_A_SCREEN_MOUNT).filter(
      (file) => !files.includes(file),
    );
    expect(stale).toEqual([]);
  });

  it("scans the route tree and recognises a violation", () => {
    expect(mounts.length > 20).toBe(true);
    expect(
      problems(
        'import { View } from "react-native";\nimport { X } from "@/screens/a/components/x";',
      ),
    ).toEqual([
      "reaches into @/screens/a/components/x",
      "imports react-native UI",
    ]);
    expect(problems('import { A } from "@/screens/a-screen";')).toEqual([]);
  });
});
