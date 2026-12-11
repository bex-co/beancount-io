import { readFileSync, readdirSync } from "fs";
import { join, relative } from "path";
import { describe, expect, it } from "vitest";
import * as locales from "../locales";
import {
  findFlatPluralIssues,
  pluralCategories,
  pluralFamily,
} from "../plural";
import { PLURAL_BASE_KEYS } from "../plural-keys";

const NON_PLURAL_COUNTS = new Set([
  // Overflow label with no counted noun.
  "common.moreCount",
  // Subscription quota labels.
  "aiAgent.tokensPerMonth",
  "userSettings.aiTokensPerMonth",
  "userSettings.includedDirectives",
  // Quota messages tracked in w5/1651.
  "aiAgent.upgradeDescription",
  "common.ownerDirectiveLimit",
  "userSettings.aiCfoUsageCount",
  "userSettings.ledgerUsageCount",
]);

describe("pluralCategories", () => {
  it("follows Intl.PluralRules per language", () => {
    expect(pluralCategories("en")).toEqual(["one", "other"]);
    expect(pluralCategories("ru")).toEqual(["one", "few", "many", "other"]);
    expect(pluralCategories("zh")).toEqual(["other"]);
  });
});

describe("findFlatPluralIssues", () => {
  it("accepts families matching each language's categories", () => {
    expect(
      findFlatPluralIssues("en", { k_one: "a", k_other: "b", plain: "text" }),
    ).toEqual([]);
    expect(findFlatPluralIssues("zh", { k_other: "c", plain: "文本" })).toEqual(
      [],
    );
  });

  it("reports a Russian message missing `few` and a Chinese one with `one`", () => {
    expect(
      findFlatPluralIssues("ru", { k_one: "a", k_many: "b", k_other: "c" }),
    ).toEqual([{ language: "ru", key: "k", missing: ["few"], extra: [] }]);
    expect(findFlatPluralIssues("zh", { k_one: "a", k_other: "b" })).toEqual([
      { language: "zh", key: "k", missing: [], extra: ["one"] },
    ]);
  });

  it("ignores keys that only look like a plural suffix", () => {
    expect(
      findFlatPluralIssues("ru", {
        k_one: "a",
        k_other: "c",
        plain_text: "not a plural family",
      }),
    ).toEqual([
      { language: "ru", key: "k", missing: ["few", "many"], extra: [] },
    ]);
  });
});

describe("shipped locales", () => {
  it("give every plural message exactly its language's categories", () => {
    const issues = Object.entries(locales).flatMap(([language, resources]) =>
      findFlatPluralIssues(language, resources),
    );
    expect(issues).toEqual([]);
  });

  it("are exactly the keys PLURAL_BASE_KEYS types as requiring count", () => {
    // Keeps the compile-time list in `plural-keys.ts` in step with the
    // catalogs: a new plural message must be listed to get its `count` check.
    const bases = Object.keys(locales.en)
      .filter((key) => key.endsWith("_other"))
      .map((key) => key.slice(0, -"_other".length))
      .sort();
    expect(bases).toEqual([...PLURAL_BASE_KEYS].sort());
  });

  it("use plural families for English word phrases that follow a numeric placeholder", () => {
    const offenders = Object.entries(locales.en)
      .filter(
        ([key, message]) =>
          /\{(?:count|total|shown|max|n)\}\s+[a-z]/i.test(message) &&
          !NON_PLURAL_COUNTS.has(key) &&
          !Object.hasOwn(locales.en, `${key}_other`) &&
          !pluralFamily(key, (variant) => Object.hasOwn(locales.en, variant)),
      )
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });
});

/** Every non-test `.ts`/`.tsx` file under `dir`, relative to `src/`. */
function sourceFiles(dir: string, root: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path, root);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [relative(root, path)]
      : [];
  });
}

describe("source", () => {
  it("never picks a count's noun with an English one/other test", () => {
    // `{n} {n === 1 ? t("…file") : t("…files")}` holds no `{count}` for the
    // catalog guard above to see, and reads "31 файлов" in Russian (w5/1219).
    // A branch that names the single item and counts the rest is fine.
    const nounPick = /[!=]==\s*1\s*\?\s*t\("[^"]+"\)\s*:\s*t\("[^"]+"\)/;
    const src = join(__dirname, "../..");
    const offenders = ["features", "common"]
      .flatMap((dir) => sourceFiles(join(src, dir), src))
      .filter((file) => nounPick.test(readFileSync(join(src, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
