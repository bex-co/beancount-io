import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Boundary rules for the forwarded-context envelope (ADR 016), checked over
 * the source tree. The `x-bcio-context` header is caller-influenced: backend-v2
 * adopts an inbound request ID, so nothing in it may decide authentication,
 * authorization or a limit. Authority arrives only on `Authorization` and
 * `x-directive-limit-exempt`, which `src/server/auth.ts` reads off the request.
 *
 * Each failure message is the rule and its fix.
 */
const PACKAGE_ROOT = path.resolve(__dirname, "../..");

function productionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory())
      return name === "__tests__" || name === "__mocks__"
        ? []
        : productionFiles(full);
    return name.endsWith(".ts") &&
      !name.endsWith(".test.ts") &&
      !name.endsWith(".d.ts")
      ? [full]
      : [];
  });
}

/** `@/x` → `src/x`; `./x` → resolved from the importing file; packages as-is. */
function resolveSpecifier(file: string, specifier: string): string {
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`;
  if (specifier.startsWith("."))
    return path.posix.normalize(
      path.posix.join(path.posix.dirname(file), specifier),
    );
  return specifier;
}

const SOURCES = [
  ...productionFiles(path.join(PACKAGE_ROOT, "src")),
  path.join(PACKAGE_ROOT, "server.ts"),
].map((full) => {
  const file = path.relative(PACKAGE_ROOT, full).split(path.sep).join("/");
  const text = readFileSync(full, "utf8");
  // The compiler's own pre-scanner: static imports, `export … from`,
  // `require()` and `import()`, with comments and strings handled.
  const imports = ts
    .preProcessFile(text, true, true)
    .importedFiles.map(({ fileName }) => resolveSpecifier(file, fileName));
  return { file, text, imports };
});

const ENVELOPE_PARSER = "src/server/forwarded-context";
const ENVELOPE_READER = "src/server/request-context-middleware.ts";
const CONTEXT_STORE = "src/shared/async-context";

function expectClean(rule: string, fix: string, found: string[]): void {
  if (found.length > 0)
    throw new Error(
      `${rule}\nFix: ${fix}\nViolations:\n${found.map((v) => `  - ${v}`).join("\n")}`,
    );
}

describe("forwarded-context boundary", () => {
  it("scans the source tree", () => {
    expect(SOURCES.length).toBeGreaterThan(100);
    expect(SOURCES.some((s) => s.file === `${ENVELOPE_PARSER}.ts`)).toBe(true);
    expect(SOURCES.some((s) => s.file === ENVELOPE_READER)).toBe(true);
  });

  it("only the parser names the x-bcio-context header", () => {
    expectClean(
      `The x-bcio-context header is named only in ${ENVELOPE_PARSER}.ts.`,
      `read the envelope through ${ENVELOPE_READER}, which stores the fields this service uses in the async context; never read the header directly.`,
      SOURCES.filter(
        (s) =>
          s.file !== `${ENVELOPE_PARSER}.ts` && /x-bcio-context/i.test(s.text),
      ).map((s) => s.file),
    );
  });

  it("only the request-context middleware parses the envelope", () => {
    expectClean(
      `Only ${ENVELOPE_READER} imports ${ENVELOPE_PARSER}.`,
      "take request-scoped values from @/shared/async-context, which the middleware populates; add a new field there deliberately rather than parsing the envelope again.",
      SOURCES.filter(
        (s) =>
          s.file !== ENVELOPE_READER && s.imports.includes(ENVELOPE_PARSER),
      ).map((s) => s.file),
    );
  });

  it("authentication and limit decisions never read the envelope", () => {
    const authority = SOURCES.filter(
      (s) => s.file === "src/server/auth.ts" || s.file.startsWith("src/core/"),
    );
    expect(authority.length).toBeGreaterThan(1);
    expectClean(
      "Authentication (src/server/auth.ts) and limit decisions (src/core/) never read the forwarded context: it is caller-influenced (ADR 016).",
      "decide from the Authorization or x-directive-limit-exempt request header (server/auth.ts); never move an authority header into the envelope.",
      authority
        .filter((s) =>
          s.imports.some(
            (target) => target === ENVELOPE_PARSER || target === CONTEXT_STORE,
          ),
        )
        .map((s) => s.file),
    );
  });
});
