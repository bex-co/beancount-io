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

// A screen a navigator declares by name: `<Stack.Screen name="…">`,
// `<Tabs.Screen name="…">` or `<NativeTabs.Trigger name="…">`.
const DECLARED_SCREEN =
  /<(?:Stack|Tabs|NativeTabs)\.(?:Screen|Trigger)(?=[\s/>])(?:=>|[^>])*?\bname=\{?["']([^"']+)["']/g;

function declaredScreens(source: string): string[] {
  return [...source.matchAll(DECLARED_SCREEN)].map((match) => match[1]);
}

/** A layout's own source, or the `@/` module it re-exports as default. */
function layoutSource(layoutFile: string): string {
  const source = fs.readFileSync(layoutFile, "utf8");
  const reexport = source.match(
    /export\s*\{[^}]*\bas\s+default\b[^}]*\}\s*from\s*["']@\/([^"']+)["']/,
  );
  if (!reexport) return source;
  const base = path.join(PKG_ROOT, "src", reexport[1]);
  const file = [`${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx")].find(
    (candidate) => fs.existsSync(candidate),
  );
  if (!file)
    throw new Error(`${layoutFile} re-exports missing @/${reexport[1]}`);
  return fs.readFileSync(file, "utf8");
}

/** Declared names with no route beside the layout: `<name>.tsx` or `<name>/`. */
function missingRoutes(layoutDir: string, source: string): string[] {
  return declaredScreens(source).filter(
    (name) =>
      ![`${name}.tsx`, `${name}.ts`, name].some((entry) =>
        fs.existsSync(path.join(layoutDir, entry)),
      ),
  );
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

  it("every screen a layout declares names a route beside it", () => {
    // Expo Router warns `No route named "…"` on every launch and drops the
    // entry when a navigator names a screen that has no route file.
    const layouts = files.filter(
      (file) => path.posix.basename(file) === "_layout.tsx",
    );
    let declared = 0;
    const dangling = layouts.flatMap((file) => {
      const source = layoutSource(path.join(PKG_ROOT, file));
      declared += declaredScreens(source).length;
      const dir = path.join(PKG_ROOT, path.posix.dirname(file));
      return missingRoutes(dir, source).map(
        (name) =>
          `${file} declares "${name}" but ${path.posix.dirname(file)}/ has ` +
          `no ${name}.tsx or ${name}/`,
      );
    });
    expect(declared > 20).toBe(true);
    if (dangling.length > 0) {
      throw new Error(
        "Remove the declaration, or add the route it names:\n  " +
          dangling.join("\n  "),
      );
    }
  });

  it("recognises a declared screen with no route", () => {
    const source = [
      '<Stack.Screen name="settings" />',
      '<Stack.Screen\n  options={{ headerLeft: () => null }}\n  name="gone"\n/>',
      '<NativeTabs.Trigger name="index">',
      "<NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>",
      '<Stack.Screen options={{ title: "x" }} />',
    ].join("\n");
    expect(declaredScreens(source)).toEqual(["settings", "gone", "index"]);
    expect(missingRoutes(path.join(APP_ROOT, "(app)"), source)).toEqual([
      "gone",
      "index",
    ]);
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
