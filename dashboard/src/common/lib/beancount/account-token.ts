import { ACCOUNT } from "@/common/lib/editor/beancount-token-patterns";

/**
 * Beancount account names are colon-separated components with no spaces.
 * Each component of a name a form may open starts with an uppercase, titlecase
 * (`ǅ`) or caseless letter, or an ASCII digit, then letters, combining marks,
 * numbers, the zero-width joiners or hyphens — matching what the ledger opens
 * (hyphenated, numeric, accented, decomposed `É` and Devanagari `हिंदी` names,
 * w4/279; Persian `فارسی‌حساب` with its ZWNJ, `Qa²` and `QaⅣ`, w4/1048) while
 * rejecting empty segments, whitespace, lowercase-leading Latin components like
 * `Assets:checking`, and components that start with another script's digits
 * (`١٢٣`, `１２３`). Names are kept as authored, never normalized.
 */
const ACCOUNT_COMPONENT =
  /^[\p{Lu}\p{Lt}\p{Lo}0-9](?:[\p{L}\p{M}\p{N}-]|\u200c|\u200d)*$/u;

/**
 * Stock Beancount reads an account only when its root is a capital followed by
 * letters, digits or hyphens and the part right after the root starts with a
 * capital or a digit (w31-routine/251). A caseless or titlecase letter may start
 * a later part only: `Expenses:Food:食物` loads there and `Expenses:食物` does not
 * (w31-routine/252). The ledger refuses to open such a name, though it reads one a
 * file already opens, and takes entries on it (w23-routine/581): see
 * {@link isLedgerAccountName}.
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

/**
 * Whether a form may open an account named `account`. Of an account the ledger
 * may have open already, ask {@link isLedgerAccountName}.
 */
export function isCompleteAccountToken(account: string): boolean {
  return accountTokenProblem(account) === null;
}

const WHOLE_ACCOUNT = new RegExp(`^${ACCOUNT}$`, "u");

/**
 * Whitespace, controls and format characters. The editor's pattern takes those
 * outside ASCII, such as a no-break space or a line separator, and the ledger
 * writes none of them in a name. The zero-width joiners of Persian and Indic
 * words are the exception.
 */
const NOT_IN_A_NAME = /(?!\u200c|\u200d)[\s\p{C}]/u;

/**
 * Whether a ledger can have an account named `account`, which is what to ask of
 * one that is not being opened. A ledger loads `Assets:银行`, `Assets:Bank:épargne`
 * and `Assets:Cash:🍕` once a file opens them, though no form may
 * (w23-routine/584). Whether this ledger opens it is for the ledger to say.
 * `isLedgerAccountName` in backend-v2's `account-matcher.ts` and `entry-tokens.ts`
 * in the ledger service take the same names; keep the three in step.
 */
export function isLedgerAccountName(account: string): boolean {
  return !NOT_IN_A_NAME.test(account) && WHOLE_ACCOUNT.test(account);
}
