import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Billing must stay hidden in the mobile app's web view and on every page an
 * app opened (`beancount_app=1`, ADR 001 D14), and every upgrade offer must
 * route a store subscriber to the store that bills them. Both live in one
 * place each: `useHidesBilling` and `UpgradePromptLink`.
 */

const SRC = join(__dirname, "..");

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

/** Source with block and line comments blanked, so prose mentions don't count. */
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const files = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path).split(sep).join("/"),
  code: code(readFileSync(path, "utf8")),
}));

const BRIDGE = "common/providers/react-native-bridge-provider/";

// Files outside the bridge that read `isReactNative` for an app-only behavior
// that is not billing. This list may only shrink.
const IS_REACT_NATIVE_ALLOWED: Record<string, string> = {
  "common/hooks/use-hides-billing.ts": "the billing gate itself",
  "common/components/ledger-layout/index.tsx":
    "the app draws its own header in the web view",
  "common/components/ledger-layout/ledger-switcher.tsx":
    "the app switches ledgers natively",
  "features/auth/pages/auth-callback-page/index.tsx":
    "only an older app's web view signs in with the link",
  "features/user-settings/pages/general/appearance-section/index.tsx":
    "the app owns the language setting",
};

// Links into Billing from outside its own pages and routes. Any other one is an
// upgrade prompt and must be an UpgradePromptLink. This list may only shrink.
const BILLING_LINK_ALLOWED: Record<string, string> = {
  "common/components/upgrade-prompt-link.tsx": "the upgrade prompt itself",
  "common/components/billing/billing-status-banner.tsx":
    "a duplicate-billing notice, not an upgrade offer",
};

describe("billing surfaces", () => {
  it("pricing, billing and upgrade surfaces read useHidesBilling, not isReactNative", () => {
    const readers = files
      .filter(({ path }) => !path.startsWith(BRIDGE))
      .filter(({ code }) => /\bisReactNative\b/.test(code))
      .map(({ path }) => path);
    expect(
      readers.filter((path) => !(path in IS_REACT_NATIVE_ALLOWED)),
      "Hide pricing, billing, and upgrade UI with useHidesBilling() " +
        "(@/common/hooks/use-hides-billing): it also covers pages an app " +
        "opened in the system browser (beancount_app=1), which isReactNative " +
        "misses. Keep sign-in destinations going through getSafeRedirectPath. " +
        "Only a non-billing, app-only behavior may read isReactNative, and only " +
        "after adding the file with its reason to IS_REACT_NATIVE_ALLOWED in " +
        "src/test/billing-surfaces.test.ts.",
    ).toEqual([]);
    expect(
      Object.keys(IS_REACT_NATIVE_ALLOWED).filter(
        (path) => !readers.includes(path),
      ),
      "These IS_REACT_NATIVE_ALLOWED entries no longer read isReactNative; delete them.",
    ).toEqual([]);
  });

  it("upgrade prompts link to Billing only through UpgradePromptLink", () => {
    const linkers = files
      .filter(
        ({ path }) =>
          !path.startsWith("features/user-settings/") &&
          !path.startsWith("routes/") &&
          path !== "routeTree.gen.ts",
      )
      .filter(({ code }) => /["'`]\/settings\/billing\b/.test(code))
      .map(({ path }) => path);
    expect(
      linkers.filter((path) => !(path in BILLING_LINK_ALLOWED)),
      "Render every upgrade prompt as <UpgradePromptLink surface=… plan=…> " +
        "(@/common/components/upgrade-prompt-link): it hides itself where " +
        "billing is hidden, names the store's app for a store subscriber, and " +
        "records upgrade_prompt_clicked. Decide whether to offer an upgrade " +
        "from a refusal's extensions.limitOwner, never its message, and only " +
        "when the reader is the ledger's owner.",
    ).toEqual([]);
    expect(
      Object.keys(BILLING_LINK_ALLOWED).filter(
        (path) => !linkers.includes(path),
      ),
      "These BILLING_LINK_ALLOWED entries no longer link to Billing; delete them.",
    ).toEqual([]);
  });
});
