import { describe, it, expect } from "vitest";
import ts from "typescript";
import { PLURAL_SUFFIX, pluralFamily } from "@/i18n/plural";
import { TODO_MARKER, isTodoMessage } from "./locale-scan";

/**
 * Translation entry interface matching the actual structure
 */
interface TranslationEntry {
  message: string;
  description: string;
}

/**
 * A plural variant (`key_few`) folded to its family's base key, so languages
 * that use different CLDR categories compare equal. Which categories each
 * language must carry is checked by `src/i18n/__tests__/plural.test.ts`.
 */
function familyKeys(keys: Iterable<string>): Set<string> {
  const all = new Set(keys);
  return new Set(
    [...all].map((key) => pluralFamily(key, (other) => all.has(other)) ?? key),
  );
}

/** `key` names a message, or a plural family called with `{ count }`. */
function isKnownKey(key: string, validKeys: Set<string>): boolean {
  return validKeys.has(key) || validKeys.has(`${key}_other`);
}

function isProductionSourceFile(filePath: string): boolean {
  return !(
    filePath.includes("__tests__") ||
    filePath.includes(".test.") ||
    filePath.includes(".spec.") ||
    filePath.includes("locales/") ||
    filePath.includes("generated") ||
    filePath.includes("/test/")
  );
}

function collectReferencedTranslationKeys(
  sourceFiles: Record<string, unknown>,
  validKeys: Set<string>,
): Set<string> {
  const referencedKeys = new Set<string>();

  for (const [filePath, module] of Object.entries(sourceFiles)) {
    if (!isProductionSourceFile(filePath)) continue;

    const fileContent = (module as { default: string }).default;
    const scriptKind = filePath.endsWith(".tsx")
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(
      filePath,
      fileContent,
      ts.ScriptTarget.Latest,
      true,
      scriptKind,
    );
    const ledgerHeadImports = new Set<string>();
    for (const statement of sourceFile.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== "@/common/lib/seo/ledger-head"
      ) {
        continue;
      }
      const bindings = statement.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      for (const binding of bindings.elements) {
        if (
          (binding.propertyName ?? binding.name).text === "createLedgerHead"
        ) {
          ledgerHeadImports.add(binding.name.text);
        }
      }
    }

    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node) && isKnownKey(node.text, validKeys)) {
        referencedKeys.add(node.text);
      }

      // The ledger head helper builds the title/description keys from its
      // static second argument. Only calls to the imported helper count.
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        ledgerHeadImports.has(node.expression.text) &&
        node.arguments[1] &&
        ts.isStringLiteralLike(node.arguments[1])
      ) {
        referencedKeys.add(`seo.${node.arguments[1].text}.title`);
        referencedKeys.add(`seo.${node.arguments[1].text}.description`);
      }

      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
  }

  return referencedKeys;
}

function isReferencedTranslationKey(
  key: string,
  referencedKeys: Set<string>,
): boolean {
  if (referencedKeys.has(key)) return true;

  // i18next selects CLDR plural variants from a base-key call such as
  // t("items", { count }), so the suffixed locale entries are also in use.
  const baseKey = key.replace(PLURAL_SUFFIX, "");
  return baseKey !== key && referencedKeys.has(baseKey);
}

/**
 * Extract all interpolation variables from a message string
 * @example "Hello {name}, you have {count} messages" → ["name", "count"]
 */
function extractInterpolationVars(message: string): string[] {
  const pattern = /\{([a-zA-Z0-9_]+)\}/g;
  const matches = [...message.matchAll(pattern)];
  return matches.map((match) => match[1]);
}

/**
 * Check if message uses correct single-brace syntax
 * Returns array of invalid double-brace patterns found
 * @example "Hello {{name}}" → ["{{name}}"]
 */
function findInvalidInterpolation(message: string): string[] {
  // Match {{word}} (double braces, which are invalid)
  const pattern = /\{\{([a-zA-Z0-9_]+)\}\}/g;
  const matches = [...message.matchAll(pattern)];
  return matches.map((match) => match[0]); // Return full match like "{{name}}"
}

/**
 * Load all locale files using Vite's import.meta.glob
 * Note: Using eager: true to ensure test catches changes immediately without caching issues
 */
async function loadAllLocales(): Promise<
  Map<string, Record<string, TranslationEntry>>
> {
  const locales = new Map<string, Record<string, TranslationEntry>>();

  // Use Vite's import.meta.glob to load all locale files
  // eager: true ensures modules are loaded at build time, avoiding runtime caching issues
  const commonLocales = import.meta.glob("../i18n/locales/common/*.ts", {
    eager: true,
  });
  const seoLocales = import.meta.glob("../i18n/locales/seo/*.ts", {
    eager: true,
  });
  const featureLocales = import.meta.glob("../features/**/locales/*.ts", {
    eager: true,
  });

  const allLocales = { ...commonLocales, ...seoLocales, ...featureLocales };

  for (const [path, module] of Object.entries(allLocales)) {
    // Extract filename from path (e.g., "en.ts" -> "en")
    const fileName = path.split("/").pop()?.replace(".ts", "") || "";

    // Skip index files
    if (fileName === "index") continue;

    try {
      const moduleTyped = module as {
        default?: Record<string, TranslationEntry>;
      };
      const translations = moduleTyped.default || {};

      // Merge translations for the same language from different features
      if (locales.has(fileName)) {
        const existing = locales.get(fileName)!;
        locales.set(fileName, { ...existing, ...translations });
      } else {
        locales.set(fileName, translations);
      }
    } catch (error) {
      console.error(`Failed to load locale file: ${path}`, error);
    }
  }

  return locales;
}

/**
 * Check if a variable name is valid (alphanumeric, camelCase)
 */
function isValidVariableName(name: string): boolean {
  // Must start with lowercase letter, can contain letters and numbers
  return /^[a-z][a-zA-Z0-9]*$/.test(name);
}

/**
 * Get the feature name from a translation key
 * @example "auth.login" → "auth"
 */
function getFeatureFromKey(key: string): string | null {
  const parts = key.split(".");
  return parts.length > 1 ? parts[0] : null;
}

describe("Translation Files Validation", () => {
  describe("Structure Validation", () => {
    it("should have message and description for all entries", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      for (const [lang, translations] of locales) {
        for (const [key, entry] of Object.entries(translations)) {
          if (!entry || typeof entry !== "object") {
            errors.push(`[${lang}] ${key}: Entry is not an object`);
            continue;
          }

          if (!("message" in entry) || typeof entry.message !== "string") {
            errors.push(`[${lang}] ${key}: Missing or invalid 'message' field`);
          }

          if (
            !("description" in entry) ||
            typeof entry.description !== "string"
          ) {
            errors.push(
              `[${lang}] ${key}: Missing or invalid 'description' field`,
            );
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nStructure validation errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });

    it("should not have empty messages or descriptions", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      for (const [lang, translations] of locales) {
        for (const [key, entry] of Object.entries(translations)) {
          if (entry.message.trim() === "") {
            errors.push(`[${lang}] ${key}: Empty message`);
          }

          if (entry.description.trim() === "") {
            errors.push(`[${lang}] ${key}: Empty description`);
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nEmpty string errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });
  });

  describe("Completion Validation", () => {
    it("should not contain TODO placeholders in non-English translations", async () => {
      const locales = await loadAllLocales();
      const incompleteByLanguage = new Map<string, string[]>();

      for (const [lang, translations] of locales) {
        if (lang === "en") continue;

        const incompleteKeys = Object.entries(translations)
          .filter(([, entry]) => isTodoMessage(entry.message))
          .map(([key]) => key);

        if (incompleteKeys.length > 0) {
          incompleteByLanguage.set(lang, incompleteKeys);
        }
      }

      const totalIncomplete = [...incompleteByLanguage.values()].reduce(
        (total, keys) => total + keys.length,
        0,
      );

      if (totalIncomplete > 0) {
        console.error("\nIncomplete translations found:");
        for (const [lang, keys] of incompleteByLanguage) {
          const preview = keys.slice(0, 5).join(", ");
          const remaining = keys.length - 5;
          console.error(
            `  - [${lang}] ${keys.length} TODO placeholder(s): ${preview}${remaining > 0 ? `... and ${remaining} more` : ""}`,
          );
        }
      }

      expect(
        totalIncomplete,
        `Found ${totalIncomplete} unfinished translation(s). Replace every "${TODO_MARKER}" placeholder before merging.`,
      ).toBe(0);
    });
  });

  describe("Interpolation Syntax", () => {
    it("should use single braces {variable} not double braces {{variable}}", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      for (const [lang, translations] of locales) {
        for (const [key, entry] of Object.entries(translations)) {
          const invalid = findInvalidInterpolation(entry.message);

          if (invalid.length > 0) {
            errors.push(
              `[${lang}] ${key}: Found invalid double-brace interpolation: ${invalid.join(", ")}`,
            );
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nInterpolation syntax errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });

    it("should have valid variable names (alphanumeric, camelCase)", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      for (const [lang, translations] of locales) {
        for (const [key, entry] of Object.entries(translations)) {
          const vars = extractInterpolationVars(entry.message);

          for (const varName of vars) {
            if (!isValidVariableName(varName)) {
              errors.push(
                `[${lang}] ${key}: Invalid variable name '${varName}' (should be camelCase alphanumeric)`,
              );
            }
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nInvalid variable name errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });

    it("should not have malformed interpolation syntax", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      for (const [lang, translations] of locales) {
        for (const [key, entry] of Object.entries(translations)) {
          // Check for unclosed braces: {{ without }}
          if (entry.message.includes("{{") && !entry.message.includes("}}")) {
            errors.push(
              `[${lang}] ${key}: Unclosed interpolation ({{ without }})`,
            );
          }

          // Check for mismatched braces: {{{ or }}}
          if (entry.message.match(/\{{3,}/) || entry.message.match(/\}{3,}/)) {
            errors.push(`[${lang}] ${key}: Malformed braces (too many)`);
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nMalformed interpolation errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });
  });

  describe("Cross-Language Consistency", () => {
    it("should have same keys across all languages", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      // Get English as the reference language
      const enTranslations = locales.get("en");
      if (!enTranslations) {
        throw new Error("English translations not found");
      }

      const enKeys = familyKeys(Object.keys(enTranslations));

      // Check all other languages have the same keys
      for (const [lang, translations] of locales) {
        if (lang === "en") continue;

        const langKeys = familyKeys(Object.keys(translations));

        // Find missing keys (in English but not in this language)
        const missing = [...enKeys].filter((key) => !langKeys.has(key));
        if (missing.length > 0) {
          errors.push(
            `[${lang}] Missing ${missing.length} keys: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "..." : ""}`,
          );
        }

        // Find extra keys (in this language but not in English)
        const extra = [...langKeys].filter((key) => !enKeys.has(key));
        if (extra.length > 0) {
          errors.push(
            `[${lang}] Extra ${extra.length} keys not in English: ${extra.slice(0, 5).join(", ")}${extra.length > 5 ? "..." : ""}`,
          );
        }
      }

      if (errors.length > 0) {
        console.error("\nKey consistency errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });

    it("should have matching interpolation variables for same keys", async () => {
      const locales = await loadAllLocales();
      const enTranslations = locales.get("en")!;
      const errors: string[] = [];

      // For each English translation with variables
      for (const [key, enEntry] of Object.entries(enTranslations)) {
        const enVars = extractInterpolationVars(enEntry.message);
        const enVarSet = new Set(enVars);

        // Check all other languages have same variables
        for (const [lang, translations] of locales) {
          if (lang === "en") continue;

          const translation = translations[key];
          if (!translation) {
            // Already reported in previous test
            continue;
          }

          const langVars = extractInterpolationVars(translation.message);
          const langVarSet = new Set(langVars);

          // Check for missing or extra variables
          const missing = [...enVarSet].filter((v) => !langVarSet.has(v));
          const extra = [...langVarSet].filter((v) => !enVarSet.has(v));

          if (missing.length > 0 || extra.length > 0) {
            errors.push(
              `[${lang}] ${key}: Variable mismatch. Expected: [${enVars.join(", ")}], Got: [${langVars.join(", ")}]`,
            );
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nCross-language variable consistency errors:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });

    // A line break English lacks is a translation artifact: zh's "Unlimited
    // collaborators" shipped as "无限合作者\n每个账本最多" on the plan cards.
    it("should not add line breaks the English message does not have", async () => {
      const locales = await loadAllLocales();
      const enTranslations = locales.get("en")!;
      const breaks = (message: string) => message.split("\n").length - 1;
      const errors: string[] = [];
      let compared = 0;

      for (const [lang, translations] of locales) {
        if (lang === "en") continue;
        for (const [key, entry] of Object.entries(translations)) {
          const en = enTranslations[key];
          if (!en) continue;
          compared++;
          if (breaks(entry.message) > breaks(en.message)) {
            errors.push(`[${lang}] ${key}: ${JSON.stringify(entry.message)}`);
          }
        }
      }

      expect(compared).toBeGreaterThan(10_000);
      expect(errors).toEqual([]);
    });

    // fa's "{count} directives" shipped as a bare "{count}", so the plan
    // banner read "۱٬۰۰۰ ·" with no noun.
    it("should not reduce a worded message to bare placeholders", async () => {
      // Sentences assembled from fragments that carry every word themselves.
      const assembledFromFragments = new Set([
        "zh:plaid.management.toast.syncAllCompleteDescription",
      ]);
      const locales = await loadAllLocales();
      const enTranslations = locales.get("en")!;
      const hasWords = (message: string) =>
        /\p{L}/u.test(message.replace(/\{\w+\}/g, ""));
      const errors: string[] = [];
      const exempted = new Set<string>();

      for (const [lang, translations] of locales) {
        if (lang === "en") continue;
        for (const [key, entry] of Object.entries(translations)) {
          const en = enTranslations[key];
          if (!en || hasWords(entry.message) || !hasWords(en.message)) continue;
          const id = `${lang}:${key}`;
          if (assembledFromFragments.has(id)) exempted.add(id);
          else
            errors.push(`[${lang}] ${key}: ${JSON.stringify(entry.message)}`);
        }
      }

      expect(errors).toEqual([]);
      // An exemption that no longer matches anything must be deleted.
      expect(
        [...assembledFromFragments].filter((id) => !exempted.has(id)),
      ).toEqual([]);
    });
  });

  // w23-routine/390: Persian's zero `۰` is a dot at mid height, so a middle
  // dot `·` (U+00B7) beside a Persian digit reads as one more zero: the
  // Statistics summary's "ثبت‌ها: ۱۸۰ · انواع" read as "۱۸۰۰". Persian joins
  // the parts of a line with "، " (`partSeparator`).
  describe("Persian separators", () => {
    it("puts no middle dot beside a digit or a placeholder", async () => {
      // Placeholders that are words, never digits.
      const wordsOnly = new Set([
        // The consent step's title, then the product name.
        "auth.oauthPageTitle",
      ]);
      const fa = (await loadAllLocales()).get("fa")!;
      // A placeholder is filled with a count, an amount or a date: digits.
      const filled = (message: string) => message.replace(/\{\w+\}/g, "۱");
      // Spaces and direction marks do not keep the two apart on screen.
      const gap = "[\\s\\u200e\\u200f\\u2066-\\u2069]*";
      const dotBesideDigit = new RegExp(
        `\\p{Nd}${gap}\\u00b7|\\u00b7${gap}\\p{Nd}`,
        "u",
      );
      expect(dotBesideDigit.test(filled("ثبت‌ها: {entries} · انواع"))).toBe(
        true,
      );
      expect(dotBesideDigit.test("هنوز هدفی تعیین نشده · اولین هدف")).toBe(
        false,
      );

      const errors: string[] = [];
      const exempted = new Set<string>();
      for (const [key, entry] of Object.entries(fa)) {
        if (!dotBesideDigit.test(filled(entry.message))) continue;
        if (wordsOnly.has(key)) exempted.add(key);
        else errors.push(`${key}: ${JSON.stringify(entry.message)}`);
      }

      expect(Object.keys(fa).length).toBeGreaterThan(1000);
      expect(errors).toEqual([]);
      // An exemption that no longer matches anything must be deleted.
      expect([...wordsOnly].filter((key) => !exempted.has(key))).toEqual([]);
    });
  });

  // w23-routine/478: a dot has no direction of its own, so in right-to-left
  // text the refusal of a file inside ".git" was drawn "git.". A left-to-right
  // mark (\u200E) before the dot, or an isolate around the name, holds it.
  describe("Persian file names", () => {
    it("keeps a leading dot on the left of the Latin name it starts", async () => {
      const bareLeadingDot =
        /(?<![A-Za-z0-9}/\u200e\u2066\u2068])\.(?=[A-Za-z])/;
      for (const bare of [".git", "داخل .git", "داخل «.git»", "داخل،.git"]) {
        expect(bareLeadingDot.test(bare), bare).toBe(true);
      }
      for (const held of [
        "داخل \u200e.git",
        "داخل \u2066.git\u2069",
        "فایل main.bean",
        "خروجی cat ~/.ssh/id_ed25519.pub",
      ]) {
        expect(bareLeadingDot.test(held), held).toBe(false);
      }

      const fa = (await loadAllLocales()).get("fa")!;
      expect(Object.keys(fa).length).toBeGreaterThan(1000);
      expect(
        Object.entries(fa)
          .filter(([, entry]) => bareLeadingDot.test(entry.message))
          .map(([key, entry]) => `${key}: ${JSON.stringify(entry.message)}`),
      ).toEqual([]);
    });
  });

  describe("Namespace Validation", () => {
    it("should have properly prefixed namespace for feature locales", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      // Common keys don't need a feature prefix
      const commonPrefixes = ["common", "seo"];

      for (const [lang, translations] of locales) {
        for (const key of Object.keys(translations)) {
          const feature = getFeatureFromKey(key);

          if (feature === null) {
            errors.push(
              `[${lang}] ${key}: Missing namespace prefix (should be like 'featureName.keyName')`,
            );
          } else if (!commonPrefixes.includes(feature)) {
            // Check that feature prefix is meaningful (not just random text)
            if (feature.length < 2) {
              errors.push(
                `[${lang}] ${key}: Feature prefix '${feature}' is too short`,
              );
            }
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nNamespace validation errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });

    it("should not have namespace conflicts between features", async () => {
      const locales = await loadAllLocales();
      const errors: string[] = [];

      // Track which top-level prefixes exist
      const topLevelPrefixes = new Set<string>();

      for (const [lang, translations] of locales) {
        if (lang !== "en") continue; // Only check English to avoid duplicates

        for (const key of Object.keys(translations)) {
          const parts = key.split(".");
          if (parts.length > 0) {
            const topLevelPrefix = parts[0];
            topLevelPrefixes.add(topLevelPrefix);
          }
        }
      }

      // Check for actual conflicts: keys that are both a namespace and a leaf key
      // For example: "auth" exists as both "auth.login" and "auth" (leaf)
      for (const [lang, translations] of locales) {
        if (lang !== "en") continue;

        const allKeys = Object.keys(translations);
        for (const key of allKeys) {
          // Check if this key is used as both a prefix and a complete key
          const hasAsPrefix = allKeys.some(
            (k) => k !== key && k.startsWith(key + "."),
          );
          const hasAsLeaf = allKeys.includes(key);

          if (hasAsPrefix && hasAsLeaf) {
            errors.push(
              `Namespace conflict: '${key}' is used as both a complete key and a prefix for other keys`,
            );
          }
        }
      }

      if (errors.length > 0) {
        console.error("\nNamespace conflict errors found:");
        errors.forEach((err) => console.error(`  - ${err}`));
      }

      expect(errors).toHaveLength(0);
    });
  });

  describe("Source Code Translation Key Validation", () => {
    it.each(["createLedgerHead", "routeHead"])(
      "recognizes generated metadata keys through the imported %s helper",
      (localName) => {
        const referenced = collectReferencedTranslationKeys(
          {
            "../routes/ledger.tsx": {
              default: `import { createLedgerHead as ${localName} } from "@/common/lib/seo/ledger-head";
                export const head = args => ${localName}(args, "ledgerOverview");`,
            },
          },
          new Set([
            "seo.ledgerOverview.title",
            "seo.ledgerOverview.description",
            "seo.ledgerUnused.title",
            "seo.ledgerUnused.description",
          ]),
        );
        expect(referenced).toEqual(
          new Set([
            "seo.ledgerOverview.title",
            "seo.ledgerOverview.description",
          ]),
        );
      },
    );

    it("does not treat unrelated calls, unused imports, obsolete JSX or tests as metadata usage", () => {
      const referenced = collectReferencedTranslationKeys(
        {
          "../routes/unrelated.ts": {
            default: `import { createLedgerHead } from "./another-helper";
              createLedgerHead(args, "ledgerUnused");`,
          },
          "../routes/unused.tsx": {
            default: `import { createLedgerHead } from "@/common/lib/seo/ledger-head";
              export const content = <OtherComponent seoKey="ledgerUnused" />;`,
          },
          "../routes/__tests__/ledger.test.ts": {
            default: `import { createLedgerHead } from "@/common/lib/seo/ledger-head";
              createLedgerHead(args, "ledgerUnused");`,
          },
        },
        new Set(["seo.ledgerUnused.title", "seo.ledgerUnused.description"]),
      );
      expect(referenced.size).toBe(0);
    });

    it("should not define translations that are unused by production code", async () => {
      const locales = await loadAllLocales();
      const enTranslations = locales.get("en");

      if (!enTranslations) {
        throw new Error("English translations not found");
      }

      const validKeys = new Set(Object.keys(enTranslations));
      const tsFiles = import.meta.glob(
        "../!(node_modules|dist|build|test)/**/*.{ts,tsx}",
        { query: "?raw", eager: true },
      );
      const referencedKeys = collectReferencedTranslationKeys(
        tsFiles,
        validKeys,
      );
      const unusedKeys = [...validKeys]
        .filter((key) => !isReferencedTranslationKey(key, referencedKeys))
        .sort();

      if (unusedKeys.length > 0) {
        console.error("\nUnused English translation keys found:");
        unusedKeys.slice(0, 20).forEach((key) => console.error(`  - ${key}`));
        if (unusedKeys.length > 20) {
          console.error(`  ... and ${unusedKeys.length - 20} more`);
        }
      }

      expect(
        unusedKeys.length,
        `Found ${unusedKeys.length} translation key(s) that are not referenced by production TypeScript or TSX source files. Remove obsolete entries from every locale.`,
      ).toBe(0);
    });

    it("should only use namespaced keys in t() calls", async () => {
      const errors: string[] = [];

      // Load valid keys from locale files
      const locales = await loadAllLocales();
      const enTranslations = locales.get("en");

      if (!enTranslations) {
        throw new Error("English translations not found");
      }

      const validKeys = new Set(Object.keys(enTranslations));
      const validPrefixes = new Set<string>();

      // Extract all valid namespace prefixes
      for (const key of validKeys) {
        const prefix = key.split(".")[0];
        if (prefix) {
          validPrefixes.add(prefix);
        }
      }

      // Find all TypeScript files in src (eager: true avoids sequential async loads)
      const tsFiles = import.meta.glob(
        "../!(node_modules|dist|build|test)/**/*.{ts,tsx}",
        { query: "?raw", eager: true },
      );

      // Pattern to match t() calls
      const tCallRegex = /\bt\(\s*["']([^"']+)["']/g;

      for (const [filePath, module] of Object.entries(tsFiles)) {
        // Skip test files, locale files, and the translations hook itself (contains examples)
        if (
          filePath.includes("__tests__") ||
          filePath.includes("locales/") ||
          filePath.includes("translations.test.ts") ||
          filePath.includes("use-translations.ts")
        ) {
          continue;
        }

        try {
          const fileContent = (module as { default: string }).default;
          const matches = fileContent.matchAll(tCallRegex);

          for (const match of matches) {
            const key = match[1];
            const relativePath = filePath.replace("../", "src/");

            // Check 1: Key must contain a dot (namespace prefix)
            if (!key.includes(".")) {
              errors.push(
                `${relativePath}:\n` +
                  `  ❌ t("${key}") uses unprefixed key\n` +
                  `  Required: t("namespace.keyName")\n` +
                  `  Examples: t("auth.login"), t("common.save"), t("journal.export")\n` +
                  `  Valid prefixes: ${Array.from(validPrefixes).sort().join(", ")}`,
              );
              continue;
            }

            // Check 2: Namespace prefix must be valid
            const prefix = key.split(".")[0];
            if (!validPrefixes.has(prefix)) {
              errors.push(
                `${relativePath}:\n` +
                  `  ⚠️  t("${key}") uses unknown namespace "${prefix}"\n` +
                  `  Valid prefixes: ${Array.from(validPrefixes).sort().join(", ")}`,
              );
            }

            // Check 3: Key must exist in locale files
            if (!isKnownKey(key, validKeys)) {
              errors.push(
                `${relativePath}:\n` +
                  `  ⚠️  t("${key}") key not found in locale files\n` +
                  `  Add this key to src/features/${prefix}/locales/en.ts, src/i18n/locales/common/en.ts, or src/i18n/locales/seo/en.ts`,
              );
            }
          }
        } catch (error) {
          console.error(`Failed to process file: ${filePath}`, error);
        }
      }

      if (errors.length > 0) {
        console.error("\n" + "=".repeat(80));
        console.error("❌ TRANSLATION KEY VALIDATION ERRORS\n");
        errors.forEach((err) => console.error(err + "\n"));
        console.error("=".repeat(80) + "\n");
        console.error("All translation keys must use namespace prefixes!");
        console.error('Format: t("namespace.keyName")');
        console.error("\nValid namespace prefixes:");
        console.error("  " + Array.from(validPrefixes).sort().join(", "));
      }

      expect(errors).toHaveLength(0);
    });
  });

  describe("Parameter Usage Validation", () => {
    it("should provide all required parameters when calling t()", async () => {
      const errors: string[] = [];

      // Load all locale files to extract required parameters
      const locales = await loadAllLocales();
      const enTranslations = locales.get("en");

      if (!enTranslations) {
        throw new Error("English translations not found");
      }

      // Build map of key -> required parameters
      const requiredParams = new Map<string, Set<string>>();
      for (const [key, entry] of Object.entries(enTranslations)) {
        const params = extractInterpolationVars(entry.message);
        if (params.length > 0) {
          requiredParams.set(key, new Set(params));
        }
      }

      // Find all TypeScript/TSX files in src (eager: true avoids sequential async loads)
      const tsFiles = import.meta.glob(
        "../!(node_modules|dist|build)/**/*.{ts,tsx}",
        {
          query: "?raw",
          eager: true,
        },
      );

      // Pattern to match t() calls: t("key", { params })
      // Handles: t("key"), t("key", {}), t("key", { foo }), t("key", { foo: bar })
      const tCallRegex =
        /\bt\(\s*["']([^"']+)["']\s*(?:,\s*\{([^}]*)\})?\s*\)/g;

      for (const [filePath, module] of Object.entries(tsFiles)) {
        // Skip test files, generated files, and this file
        if (
          filePath.includes("__tests__") ||
          filePath.includes("generated") ||
          filePath.includes("test/translations.test.ts")
        ) {
          continue;
        }

        try {
          const fileContent = (module as { default: string }).default;
          const matches = fileContent.matchAll(tCallRegex);

          for (const match of matches) {
            const key = match[1];
            const paramsStr = match[2] || "";

            // Check if this key requires parameters
            if (!requiredParams.has(key)) {
              continue; // No parameters required
            }

            const required = requiredParams.get(key)!;

            // Parse provided parameters from object: { foo, bar: baz, count }
            const provided = new Set<string>();
            if (paramsStr.trim()) {
              // Match parameter names (handles shorthand and key: value syntax)
              // Examples: "foo" from "foo,", "bar" from "bar: baz,", "count" from "count }"
              const paramPattern = /([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::|,|}|$)/g;
              const paramMatches = paramsStr.matchAll(paramPattern);
              for (const pm of paramMatches) {
                provided.add(pm[1]);
              }
            }

            // Check for missing parameters
            const missing = [...required].filter((p) => !provided.has(p));

            if (missing.length > 0) {
              // Get relative path for better error messages
              const relativePath = filePath.replace("../", "src/");
              errors.push(
                `${relativePath}:\n` +
                  `  t("${key}") missing required parameters: ${missing.join(", ")}\n` +
                  `  Required: {${[...required].join(", ")}}\n` +
                  `  Provided: {${[...provided].join(", ")}}`,
              );
            }
          }
        } catch (error) {
          console.error(`Failed to process file: ${filePath}`, error);
        }
      }

      if (errors.length > 0) {
        console.error("\n❌ Translation parameter validation errors found:\n");
        errors.forEach((err) => console.error(err + "\n"));
      }

      expect(errors).toHaveLength(0);
    });
  });
});
