import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Layering and boundary rules for backend-v2, checked over the source tree.
 *
 * Each rule's failure message is the rule: it says what is forbidden and how
 * to fix it. An `allow` list freezes violations that predate the rule. It may
 * only shrink: fix the import instead of adding to it, and delete an entry
 * once its violation is gone (the test fails on stale entries).
 */
const PACKAGE_ROOT = path.resolve(__dirname, "../..");
const THIS_FILE = "src/__tests__/architecture.test.ts";

const TEST_DIRS = new Set([
  "__tests__",
  "__test__",
  "__mocks__",
  "__integration__",
  "__migration__",
]);

interface SourceFile {
  /** Package-relative POSIX path, e.g. `src/features/plaid/api/x.ts`. */
  file: string;
  /** Directory segments of `file`. */
  dirs: string[];
  text: string;
  /** Resolved import targets: a package-relative path or a bare package name. */
  imports: string[];
}

function productionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory())
      return TEST_DIRS.has(name) ? [] : productionFiles(full);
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

const SOURCES: SourceFile[] = productionFiles(
  path.join(PACKAGE_ROOT, "src"),
).map((full) => {
  const file = path.relative(PACKAGE_ROOT, full).split(path.sep).join("/");
  const text = readFileSync(full, "utf8");
  // The compiler's own pre-scanner: static imports, `export … from`,
  // `require()` and `import()`, with comments and strings handled.
  const imports = ts
    .preProcessFile(text, true, true)
    .importedFiles.map(({ fileName }) => resolveSpecifier(file, fileName));
  return { file, dirs: file.split("/").slice(0, -1), text, imports };
});

const segments = (target: string) => target.split("/");
const inLayer = (f: SourceFile, ...layers: string[]) =>
  layers.some((layer) => f.dirs.includes(layer));
const isFeatureApi = (target: string) =>
  target.startsWith("src/features/") && segments(target).includes("api");
const isPersistence = (target: string) =>
  (target.startsWith("src/") && segments(target).includes("data")) ||
  target === "src/foundation/models" ||
  target.startsWith("src/foundation/models/");

/** Fail with the rule and its fix for new violations, and on stale allowlist entries. */
function expectClean(
  rule: string,
  fix: string,
  found: string[],
  allow: readonly string[] = [],
): void {
  const list = (items: string[]) => items.map((v) => `  - ${v}`).join("\n");
  const fresh = [...new Set(found)].filter((v) => !allow.includes(v)).sort();
  const stale = allow.filter((v) => !found.includes(v));
  const parts: string[] = [];
  if (fresh.length > 0)
    parts.push(
      `${rule}\nFix: ${fix}\nViolations:\n${list(fresh)}\nDo not add these to the allowlist in ${THIS_FILE}: it only holds violations that predate the rule.`,
    );
  if (stale.length > 0)
    parts.push(
      `${rule}\nThese allowlist entries in ${THIS_FILE} no longer violate the rule; delete them so the allowlist only shrinks:\n${list(stale)}`,
    );
  if (parts.length > 0) throw new Error(parts.join("\n\n"));
}

interface ImportRule {
  name: string;
  rule: string;
  fix: string;
  from: (f: SourceFile) => boolean;
  forbids: (target: string) => boolean;
  /** Pre-existing `file -> target` violations. May only shrink. */
  allow: readonly string[];
}

const TRANSPORT_PACKAGE =
  /^(graphql|graphql-.+|type-graphql|koa|koa-.+|@koa\/.+|@as-integrations\/koa|@modelcontextprotocol\/.+)$/;

const IMPORT_RULES: ImportRule[] = [
  {
    name: "transport adapters do not touch persistence",
    rule: "Transport adapters (src/features/**/api/: resolvers, REST and MCP handlers) authenticate, validate, map and delegate; they never import a data/ folder or @/foundation/models.",
    fix: "call a service or workflow that owns the model; move a constant or enum both sides need out of data/.",
    from: (f) => f.file.startsWith("src/features/") && inLayer(f, "api"),
    forbids: isPersistence,
    allow: [
      "src/features/ai-agent/api/mcp-archive-route.ts -> src/features/oauth/data/config",
      "src/features/ai-agent/api/mcp-route.ts -> src/features/oauth/data/config",
      "src/features/auth/api/cli-auth-resolver.ts -> src/features/auth/data/cli-auth-session-model/types",
      "src/features/auth/api/cli-auth-wire.ts -> src/features/auth/data/cli-auth-session-model/types",
      "src/features/gitea/api/git-proxy-handler.ts -> src/features/auth/data/user-model",
      "src/features/oauth/api/oidc-route.ts -> src/features/oauth/data/config",
      "src/features/oauth/api/oidc-route.ts -> src/features/oauth/data/memory-adapter",
      "src/features/oauth/api/oidc-route.ts -> src/features/oauth/data/oauth-adapter-model",
      "src/features/oauth/api/oidc-route.ts -> src/features/oauth/data/refresh-reuse-grace",
      "src/features/stripe/api/subscription-resolver.ts -> src/features/store-billing/data/store-subscription-model",
    ],
  },
  {
    name: "domain layers do not import transport DTOs",
    rule: "Domain code (service/, workflow/, operations/) is transport-agnostic: it never imports from a feature api/ folder (GraphQL DTOs, resolver types, REST schemas).",
    fix: "declare the domain type beside the service or workflow and let the adapter map it to its DTO.",
    from: (f) => inLayer(f, "service", "workflow", "operations"),
    forbids: isFeatureApi,
    allow: [
      "src/features/gitea/commits/service/commits-service.ts -> src/features/gitea/commits/api/commits-resolver.types",
      "src/features/gitea/feed/service/activity-transformer.ts -> src/features/gitea/feed/api/feed-resolver.types",
      "src/features/gitea/feed/service/feed-service.ts -> src/features/gitea/feed/api/feed-resolver.types",
      "src/features/gitea/user-profile/service/user-profile-service.ts -> src/features/gitea/user-profile/api/user-profile-resolver.types",
      "src/features/ledger/operations/create-ledger.ts -> src/features/ledger/api/resolvers/ledger-resolver.types",
      "src/features/plaid/service/plaid-item-service.ts -> src/features/llm/api/ai-categorization-resolver.types",
      "src/features/plaid/service/plaid-item-service.ts -> src/features/plaid/api/resolvers/plaid-resolver.types",
      "src/features/plaid/service/plaid-webhook-service.ts -> src/features/plaid/api/rest/plaid-webhook-schemas",
    ],
  },
  {
    name: "domain layers import no transport package",
    rule: "Domain code (service/, workflow/, operations/, data/) imports no transport package (graphql*, type-graphql, koa*, @koa/*, @modelcontextprotocol/*).",
    fix: "throw a DomainError subclass from @/shared/errors and return plain domain types; GraphQL, REST and MCP translation lives in src/server/ and the api/ adapters.",
    from: (f) => inLayer(f, "service", "workflow", "operations", "data"),
    forbids: (target) => TRANSPORT_PACKAGE.test(target),
    allow: [],
  },
  {
    name: "models are the bottom layer",
    rule: "Models (data/) persist one aggregate: they never import service/, workflow/, operations/, api/ or src/server/ code (no tier rules, orchestration or cache policy in a model).",
    fix: "move the rule into the service or workflow that calls the model, or move the shared constant down into the model's types.ts.",
    from: (f) => f.file.startsWith("src/features/") && inLayer(f, "data"),
    forbids: (target) =>
      target.startsWith("src/server/") ||
      (target.startsWith("src/") &&
        ["service", "workflow", "operations", "api"].some((layer) =>
          segments(target).includes(layer),
        )),
    allow: [
      "src/features/store-billing/data/store-subscription-model/schema.ts -> src/features/stripe/service/stripe",
    ],
  },
  {
    name: "application caches go through CacheHelper",
    rule: "Application caches use CacheHelper from @/shared/cache, not cache-manager. Only src/foundation/, src/shared/ and Redis-backed data/ models import cache-manager.",
    fix: "use CacheHelper.getOrSet / get / set / del (or the *Strict variants when a dropped write must fail), with TTL and CACHE_KEYS.",
    from: (f) =>
      !f.file.startsWith("src/foundation/") &&
      !f.file.startsWith("src/shared/") &&
      !inLayer(f, "data"),
    forbids: (target) => target === "cache-manager",
    allow: [],
  },
  {
    name: "Gitea clients come from IGiteaClientFactory",
    rule: "Application code depends on IGiteaClientFactory from @/foundation/clients/gitea-client-factory; only src/foundation/clients/ imports the low-level src/features/gitea/service/gitea-client-factory.",
    fix: "inject IGiteaClientFactory (it provisions the right client without exposing user credentials).",
    from: (f) => !f.file.startsWith("src/foundation/clients/"),
    forbids: (target) =>
      target === "src/features/gitea/service/gitea-client-factory",
    allow: [],
  },
];

describe("backend-v2 architecture", () => {
  it("scans the source tree", () => {
    expect(SOURCES.length).toBeGreaterThan(300);
    expect(SOURCES.flatMap((s) => s.imports).length).toBeGreaterThan(3000);
  });

  it.each(IMPORT_RULES)("$name", ({ rule, fix, from, forbids, allow }) => {
    const found = SOURCES.filter(from).flatMap((s) =>
      s.imports.filter(forbids).map((target) => `${s.file} -> ${target}`),
    );
    expectClean(rule, fix, found, allow);
  });

  it("process.env is read only in src/config/", () => {
    const readsEnv = (node: ts.Node): boolean => {
      const isProcess = (e: ts.Expression) =>
        (ts.isIdentifier(e) && e.text === "process") ||
        (ts.isPropertyAccessExpression(e) && e.name.text === "process");
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === "env" &&
        isProcess(node.expression)
      )
        return true;
      if (
        ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === "env" &&
        isProcess(node.expression)
      )
        return true;
      if (
        ts.isVariableDeclaration(node) &&
        ts.isObjectBindingPattern(node.name) &&
        node.initializer !== undefined &&
        isProcess(node.initializer)
      )
        return true;
      return ts.forEachChild(node, readsEnv) === true;
    };
    const found = SOURCES.filter(
      (s) => !s.file.startsWith("src/config/") && /\bprocess\b/.test(s.text),
    )
      .filter((s) =>
        readsEnv(
          ts.createSourceFile(s.file, s.text, ts.ScriptTarget.Latest, false),
        ),
      )
      .map((s) => s.file);
    expectClean(
      "process.env is read only in src/config/: every setting is a typed AppConfig field parsed once in src/config/config.ts.",
      "add the variable to AppConfig in src/config/config.ts (typed, defaulted), document it in .env.example and README.md, and pass config (or a Pick<AppConfig, …>) to the code that needs it.",
      found,
      // Pre-existing violations; this list may only shrink.
      [
        "src/features/llm/utils/fallback-language-model.ts",
        "src/server/api/allowed-origin.ts",
        "src/server/start-server.ts",
        "src/shared/cookie-utils.ts",
        "src/shared/logger/index.ts",
      ],
    );
  });

  it("extendZodWithOpenApi is called only in the shared setup", () => {
    const found = SOURCES.filter(
      (s) =>
        s.file !== "src/shared/zod-openapi-setup.ts" &&
        /\bextendZodWithOpenApi\b/.test(s.text),
    ).map((s) => s.file);
    expectClean(
      "extendZodWithOpenApi() runs once, in src/shared/zod-openapi-setup.ts.",
      'import "@/shared/zod-openapi-setup" (or its z) in the schema file instead of extending Zod again.',
      found,
    );
  });

  it("the x-bcio-context envelope is built in one place", () => {
    const found = SOURCES.filter(
      (s) =>
        s.file !== "src/foundation/fava/forwarded-context.ts" &&
        /x-bcio-context/i.test(s.text),
    ).map((s) => s.file);
    expectClean(
      "The x-bcio-context envelope to the ledger service is built only by src/foundation/fava/forwarded-context.ts (ADR 016).",
      "add a field in forwarded-context.ts; never copy inbound request headers into an outbound call. Authority (Authorization, x-directive-limit-exempt) never travels in the envelope.",
      found,
    );
  });

  it("every data model declares its interface in types.ts", () => {
    const featuresDir = path.join(PACKAGE_ROOT, "src/features");
    const modelDirs = readdirSync(featuresDir).flatMap((feature) => {
      const dataDir = path.join(featuresDir, feature, "data");
      if (!existsSync(dataDir)) return [];
      return readdirSync(dataDir)
        .filter((name) => name.endsWith("-model"))
        .map((name) => `src/features/${feature}/data/${name}`);
    });
    expect(modelDirs.length).toBeGreaterThan(10);
    const found = modelDirs.filter(
      (dir) => !existsSync(path.join(PACKAGE_ROOT, dir, "types.ts")),
    );
    expectClean(
      "Every data model directory (src/features/*/data/*-model/) exports its I*Model interface from types.ts, and the implementation implements it.",
      "add types.ts with the model's interface and have each implementation `implements` it; register the model under src/foundation/models/.",
      found,
      // Pre-existing violation; this list may only shrink.
      ["src/features/oauth/data/oauth-adapter-model"],
    );
  });

  it("primary keys are text columns", () => {
    const schemas = SOURCES.filter((s) =>
      /^src\/features\/[^/]+\/data\/[^/]+\/schema\.ts$/.test(s.file),
    );
    const column =
      /\b\w+\s*:\s*(\w+)\s*\([^()]*\)(?:\s*\.\s*\$?\w+(?:<[^<>]*>)?\s*\([^()]*\))*\s*\.\s*primaryKey\s*\(\s*\)/g;
    let seen = 0;
    const found = schemas.flatMap((s) =>
      [...s.text.matchAll(column)].flatMap((m) => {
        seen += 1;
        return m[1] === "text" ? [] : [`${s.file}: ${m[1]}(…).primaryKey()`];
      }),
    );
    expect(seen).toBeGreaterThan(10);
    expectClean(
      "Primary keys are Drizzle text(...).primaryKey() columns; new ids come from prefixedNanoidBase58() (@/shared/nanoid-base58) with a lowercase prefix ending in `_`, e.g. ptxn_.",
      "never use uuid(), serial(), integer() or a bare nanoid for a new primary key.",
      found,
      // Pre-existing violation; this list may only shrink.
      [
        "src/features/stripe/data/paid-customer-model/schema.ts: uuid(…).primaryKey()",
      ],
    );
  });

  it("every service and workflow class implements its I<Name> interface", () => {
    const declares = (text: string, name: string) =>
      new RegExp(`\\b(interface|type)\\s+I${name}\\b`).test(text);
    let seen = 0;
    const found = SOURCES.filter((s) =>
      inLayer(s, "service", "workflow"),
    ).flatMap((s) =>
      [
        ...s.text.matchAll(
          /^export\s+class\s+(\w+(?:Service|Workflow))\b([^{]*)\{/gm,
        ),
      ].flatMap(([, name, header]) => {
        seen += 1;
        const implemented = new RegExp(
          `\\bimplements\\b[^{]*\\bI${name}\\b`,
        ).test(header);
        const declared = SOURCES.some(
          (other) =>
            other.dirs.join("/") === s.dirs.join("/") &&
            declares(other.text, name),
        );
        return implemented && declared ? [] : [`${s.file}: ${name}`];
      }),
    );
    expect(seen).toBeGreaterThan(30);
    expectClean(
      "Every service/workflow class implements an I<Name> interface declared beside it; consumers and tests depend on the interface (or a Pick<> of it), and only the composition builder names the class.",
      "declare `export interface I<Name>` in the same file or folder and add `implements I<Name>` to the class.",
      found,
    );
  });
});
