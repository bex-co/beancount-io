/**
 * Beancount account names are colon-separated components with no spaces.
 * Each component starts with an uppercase, titlecase (`ǅ`) or caseless letter,
 * or an ASCII digit, then letters, combining marks, numbers, the zero-width
 * joiners or hyphens — matching what the ledger accepts (hyphenated, numeric,
 * accented, decomposed `É` and Devanagari `हिंदी` names, w4/279; Persian
 * `فارسی‌حساب` with its ZWNJ, `Qa²` and `QaⅣ`, w4/1048) while rejecting empty
 * segments, whitespace, lowercase-leading Latin components like
 * `Assets:checking`, and components the ledger cannot parse that start with
 * another script's digits (`١٢٣`, `１２３`). Names are kept as authored, never
 * normalized.
 */
const ACCOUNT_COMPONENT =
  /^[\p{Lu}\p{Lt}\p{Lo}0-9](?:[\p{L}\p{M}\p{N}-]|‌|‍)*$/u;

/**
 * Stock Beancount reads an account only when its root is a capital followed by
 * letters, digits or hyphens and the part right after the root starts with a
 * capital or a digit (w31-routine/251). A caseless or titlecase letter may start
 * a later part only: `Expenses:Food:食物` loads there and `Expenses:食物` does not
 * (w31-routine/252). The ledger refuses to open such a name, though it reads one a
 * file already opens, and takes entries on it (w23-routine/581; `ACCOUNT` in
 * `common/lib/editor/beancount-token-patterns.ts`).
 */
const ROOT = /^\p{Lu}[\p{L}\p{Nd}-]*$/u;
const FIRST_COMPONENT_START = /^[\p{Lu}0-9]/u;

/** Why a name is not a complete account token (w0/017). */
export type AccountTokenProblem =
  | { kind: "incomplete" }
  | { kind: "whitespace" }
  | { kind: "empty-component" }
  | { kind: "root"; component: string }
  | { kind: "first-component-start"; root: string; component: string }
  | { kind: "component-start"; component: string }
  | { kind: "invalid-character"; component: string };

const COMPONENT_START = /^[\p{Lu}\p{Lt}\p{Lo}0-9]/u;

/**
 * The first reason `account` is not a complete account token, or `null` when
 * it is one. Lets forms say *why* — a lowercase `Assets:bank` was once told to
 * remove spaces and empty parts it never had.
 */
export function accountTokenProblem(
  account: string,
): AccountTokenProblem | null {
  if (account.length === 0) return { kind: "incomplete" };
  if (/\s/.test(account)) return { kind: "whitespace" };
  const [root = "", ...components] = account.split(":");
  if (components.length === 0) return { kind: "incomplete" };
  if (root.length === 0 || components.some((part) => part.length === 0)) {
    return { kind: "empty-component" };
  }
  if (!ROOT.test(root)) return { kind: "root", component: root };
  for (const [index, component] of components.entries()) {
    if (!ACCOUNT_COMPONENT.test(component)) {
      return COMPONENT_START.test(component)
        ? { kind: "invalid-character", component }
        : { kind: "component-start", component };
    }
    if (index === 0 && !FIRST_COMPONENT_START.test(component)) {
      return { kind: "first-component-start", root, component };
    }
  }
  return null;
}

export function isCompleteAccountToken(account: string): boolean {
  return accountTokenProblem(account) === null;
}
