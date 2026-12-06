import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Feature isolation: code under `src/features/<a>/` must not import from
 * `src/features/<b>/`. A component, hook, or utility two features need belongs
 * in `src/common/`; a route composes features by importing each one's page.
 */

const SRC = join(__dirname, "..");
const FEATURES = join(SRC, "features");

// Crossings that predate this check, as "<importing file> -> <specifier>".
// This list may only shrink: move the shared code to src/common/ and delete
// the entry. Never add one.
const ALLOWED_CROSSINGS = [
  "features/importer/components/steps/upload/__tests__/picker-hydration.test.tsx -> @/features/receipt/components/receipt-upload-zone",
  "features/journal/pages/__tests__/journal-pagination-focus.test.tsx -> @/features/reports/account",
  "features/journal/pages/__tests__/journal-pagination-focus.test.tsx -> @/features/reports/account/search",
  "features/ledger-data/accounts/__tests__/open-account-already-open.test.tsx -> @/features/journal/components/new-directive-dialog/open-account-form",
  "features/ledger-data/accounts/__tests__/open-account-options.test.tsx -> @/features/journal/components/new-directive-dialog/open-account-form",
  "features/ledger-data/accounts/__tests__/open-account-skipped-day.test.tsx -> @/features/journal/components/new-directive-dialog/open-account-form",
  "features/ledger-data/accounts/__tests__/open-account-would-break.test.tsx -> @/features/journal/components/new-directive-dialog/open-account-form",
  "features/ledger-data/settings/collaborators-section/index.tsx -> @/features/collaboration/components/collaborator-row",
  "features/ledger-data/settings/collaborators-section/index.tsx -> @/features/collaboration/components/invite-collaborators-dialog",
  "features/ledger-data/settings/collaborators-section/index.tsx -> @/features/collaboration/components/types",
  "features/ledger-data/statistics/__tests__/entries-count-percentage-locale.test.tsx -> @/features/journal/locales/de",
  "features/ledger-data/statistics/__tests__/entries-count-percentage-locale.test.tsx -> @/features/journal/locales/en",
  "features/oauth/components/consent-steps.tsx -> @/features/auth/components/login-form",
  "features/oauth/components/consent-steps.tsx -> @/features/auth/components/otp-form",
  "features/oauth/components/consent-steps.tsx -> @/features/auth/components/register-form",
  "features/oauth/components/consent-steps.tsx -> @/features/auth/hooks/use-login-form",
  "features/oauth/components/consent-steps.tsx -> @/features/auth/hooks/use-otp-form",
  "features/oauth/hooks/use-consent-register-form.ts -> @/features/auth/hooks/use-register-form",
  "features/oauth/pages/consent.tsx -> @/features/auth/components/auth-page-layout",
  "features/oauth/pages/consent.tsx -> @/features/auth/components/forgot-password-form",
  "features/oauth/pages/identity-consent.tsx -> @/features/auth/components/auth-page-layout",
  "features/oauth/pages/identity-consent.tsx -> @/features/auth/components/forgot-password-form",
  "features/oauth/pages/mobile-consent.tsx -> @/features/auth/components/auth-page-layout",
  "features/oauth/pages/mobile-consent.tsx -> @/features/auth/components/forgot-password-form",
  "features/reports/__tests__/chart-tooltip-bounds.test.tsx -> @/features/bql/lib/chart-utils",
  "features/reports/__tests__/chart-tooltip-bounds.test.tsx -> @/features/ledger-data/commodities",
  "features/reports/account/index.tsx -> @/features/journal/components/entry-context-dialog",
  "features/reports/account/index.tsx -> @/features/journal/components/journal-filters",
  "features/reports/account/index.tsx -> @/features/journal/components/journal-pagination",
  "features/reports/account/index.tsx -> @/features/journal/components/journal-states",
  "features/reports/account/index.tsx -> @/features/journal/components/journal-table",
  "features/reports/account/index.tsx -> @/features/journal/hooks/use-journal-filter-state",
  "features/reports/account/index.tsx -> @/features/journal/hooks/use-journal-money",
  "features/reports/overview/components/recent-activity-card.tsx -> @/features/journal/components/entry-context-dialog",
  "features/reports/overview/components/recent-activity-card.tsx -> @/features/journal/components/journal-table",
  "features/reports/overview/index.tsx -> @/features/ai-agent/components/quick-ask-input",
  "features/user-settings/pages/general/oidc-section.tsx -> @/features/auth/lib/oidc-error",
];

const toPosix = (path: string) => path.split(sep).join("/");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** `from "x"`, `import "x"`, and `import("x")` specifiers in a module. */
function importSpecifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

/** The feature a specifier resolves into, or null when it is not a feature. */
function targetFeature(file: string, specifier: string): string | null {
  let target: string;
  if (specifier.startsWith("@/")) target = join(SRC, specifier.slice(2));
  else if (specifier.startsWith(".")) {
    target = normalize(join(dirname(file), specifier));
  } else return null;
  const parts = toPosix(relative(FEATURES, target)).split("/");
  return parts[0] && parts[0] !== ".." ? parts[0] : null;
}

function crossings(): string[] {
  return sourceFiles(FEATURES).flatMap((file) => {
    const owner = toPosix(relative(FEATURES, file)).split("/")[0];
    return importSpecifiers(readFileSync(file, "utf8"))
      .filter((specifier) => {
        const target = targetFeature(file, specifier);
        return target !== null && target !== owner;
      })
      .map((specifier) => `${toPosix(relative(SRC, file))} -> ${specifier}`);
  });
}

describe("feature isolation", () => {
  const found = crossings();

  it("no feature imports another feature's code", () => {
    const added = found.filter((edge) => !ALLOWED_CROSSINGS.includes(edge));
    expect(
      added,
      "A file in src/features/<a>/ imports from src/features/<b>/. Features " +
        "must not import each other: move the shared component, hook, or " +
        "utility to src/common/ and import it from both features (a route " +
        "may compose two features by importing each one's page). Do not add " +
        "the import to ALLOWED_CROSSINGS in src/test/feature-isolation.test.ts.",
    ).toEqual([]);
  });

  it("the frozen crossings list only shrinks", () => {
    const gone = ALLOWED_CROSSINGS.filter((edge) => !found.includes(edge));
    expect(
      gone,
      "These ALLOWED_CROSSINGS entries in src/test/feature-isolation.test.ts " +
        "no longer exist. Delete them so the crossing cannot come back.",
    ).toEqual([]);
  });

  it("sees both alias and relative imports", () => {
    const file = join(FEATURES, "a", "x.ts");
    expect(targetFeature(file, "@/features/b/y")).toBe("b");
    expect(targetFeature(file, "../b/y")).toBe("b");
    expect(targetFeature(file, "./z")).toBe("a");
    expect(targetFeature(file, "@/common/z")).toBeNull();
    expect(found.length).toBeGreaterThan(0);
  });
});
