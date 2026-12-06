import fs from "fs";
import path from "path";

/**
 * `i18n.t()` reads the locale once and does not re-render when the user
 * switches language; `useTranslations()` subscribes to `localeVar`. Screens,
 * components, and routes therefore translate through the hook.
 */

const SRC_ROOT = path.join(__dirname, "..");
const PKG_ROOT = path.join(SRC_ROOT, "..");
const SCANNED = ["app", "src/screens", "src/components"];

// Direct i18n.t( calls that predate this check: file → count. May only shrink.
const ALLOWED_CALLS: Record<string, number> = {
  // <Stack.Screen options={{ title }}> in route files.
  "app/(app)/account-picker.tsx": 1,
  "app/(app)/add-transaction.tsx": 1,
  "app/(app)/merchants.tsx": 1,
  "app/(app)/narration-input.tsx": 1,
  "app/(app)/payee-input.tsx": 1,
  "app/(app)/plan.tsx": 1,
  "app/(app)/referral.tsx": 1,
  // Tab titles memoized on localeVar.
  "src/components/ledger-tabs/index.tsx": 5,
  // A result message built inside a write callback.
  "src/screens/budget-screen/hooks/use-delete-budget-entry.ts": 1,
  // Render-time calls still to move onto the hook.
  "src/components/text-input-screen/index.tsx": 5,
  "src/screens/multi-postings-transaction/narration-input-screen.tsx": 1,
  "src/screens/multi-postings-transaction/payee-input-screen.tsx": 1,
};

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name)
      ? [full]
      : [];
  });
}

const calls = new Map<string, number>();
for (const dir of SCANNED) {
  for (const file of sourceFiles(path.join(PKG_ROOT, dir))) {
    const source = fs
      .readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    const count = (source.match(/\bi18n\.t\(/g) ?? []).length;
    if (count > 0) {
      calls.set(path.relative(PKG_ROOT, file).split(path.sep).join("/"), count);
    }
  }
}

describe("screens translate through useTranslations()", () => {
  it("adds no direct i18n.t() call", () => {
    const added = [...calls]
      .filter(([file, count]) => count > (ALLOWED_CALLS[file] ?? 0))
      .map(([file, count]) => `${file}: ${count}`);
    if (added.length > 0) {
      throw new Error(
        "Translate with `const { t } = useTranslations()` " +
          "(@/common/hooks/use-translations), not i18n.t(): i18n.t() does not " +
          "re-render when the locale changes, so the text stays in the old " +
          "language. Do not raise ALLOWED_CALLS in " +
          "src/__tests__/reactive-translations.test.ts.\n  " +
          added.join("\n  "),
      );
    }
  });

  it("the allowlist only shrinks", () => {
    const stale = Object.entries(ALLOWED_CALLS)
      .filter(([file, count]) => (calls.get(file) ?? 0) < count)
      .map(([file]) => file);
    if (stale.length > 0) {
      throw new Error(
        "Fewer i18n.t() calls remain than ALLOWED_CALLS allows; lower or " +
          `delete these entries:\n  ${stale.join("\n  ")}`,
      );
    }
  });
});
