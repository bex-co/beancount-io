import { z } from "zod";
import { BookingMethod, type LedgerOpenInput } from "@/graphql/definitions";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { accountTokenProblem, type AccountTokenProblem } from "./account-token";
import { isCurrencyToken } from "./currency-token";

/**
 * The booking methods an `open` may name, in the order the API lists them and
 * `bea add open --booking` offers them. AVERAGE is not among them: the API
 * refuses it, because beancount cannot reduce a position booked that way.
 */
export const OPEN_BOOKING_METHODS: readonly BookingMethod[] = [
  BookingMethod.Strict,
  BookingMethod.StrictWithSize,
  BookingMethod.None,
  BookingMethod.Fifo,
  BookingMethod.Lifo,
  BookingMethod.Hifo,
];

/** What both Open Account forms hold. */
export interface OpenAccountFormData {
  date: string;
  account: string;
  /** The commodities the account may hold, as typed; empty allows any. */
  currencies: string;
  /** Empty leaves the ledger's `booking_method` option in force. */
  booking: BookingMethod | "";
}

/** A new draft: today, no name, unrestricted, the ledger's booking. */
export function emptyOpenAccountDraft(): OpenAccountFormData {
  return { date: todayIsoDate(), account: "", currencies: "", booking: "" };
}

/** The codes a typed list names, split at commas and spaces, each once. */
export function currencyList(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

/**
 * The `open` a form writes. An account is unrestricted unless currencies were
 * typed, and books by the ledger's default unless a method was chosen; neither
 * is sent otherwise (w3-routine/669).
 */
export function openAccountInput(data: OpenAccountFormData): LedgerOpenInput {
  const currencies = currencyList(data.currencies);
  return {
    date: data.date,
    account: data.account,
    ...(currencies.length > 0 ? { currencies } : {}),
    ...(data.booking ? { booking: data.booking } : {}),
  };
}

/** An account the ledger already opens, as the Accounts directory lists it. */
export interface ExistingAccount {
  openedAt: string;
  closedAt?: string | null;
}

export function buildOpenAccountSchema(
  prefixes: string[],
  messages: {
    required: string;
    mustStartWith: string;
    needsChild: (root: string) => string;
    /** Message for each reason the name is not a complete account token. */
    invalid: (problem: AccountTokenProblem) => string;
    /** Message for a name the ledger already opens, open or closed. */
    exists: (account: string, existing: ExistingAccount) => string;
    /** Message for a typed code that is not a commodity, such as `usd`. */
    invalidCurrency: (code: string) => string;
  },
  existing: ReadonlyMap<string, ExistingAccount> = new Map(),
) {
  return z.object({
    date: z.iso.date(),
    account: z
      .string()
      .min(1, messages.required)
      .superRefine((val, ctx) => {
        if (prefixes.includes(val)) {
          ctx.addIssue({ code: "custom", message: messages.needsChild(val) });
          return;
        }
        if (
          prefixes.length > 0 &&
          !prefixes.some((prefix) => val.startsWith(`${prefix}:`))
        ) {
          ctx.addIssue({ code: "custom", message: messages.mustStartWith });
        }
        const problem = accountTokenProblem(val);
        if (problem) {
          ctx.addIssue({ code: "custom", message: messages.invalid(problem) });
        }
      })
      // A second `open` breaks the ledger, and a closed account cannot be
      // reopened. Names compare exactly, as Beancount's do.
      .superRefine((val, ctx) => {
        const account = existing.get(val);
        if (account) {
          ctx.addIssue({
            code: "custom",
            message: messages.exists(val, account),
          });
        }
      }),
    currencies: z.string().superRefine((val, ctx) => {
      const code = currencyList(val).find((code) => !isCurrencyToken(code));
      if (code !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: messages.invalidCurrency(code),
        });
      }
    }),
    booking: z.union([z.literal(""), z.enum(BookingMethod)]),
  });
}

/** The localized message for an account the ledger already opens. */
export function accountExistsMessage(
  t: (key: string, params?: Record<string, string>) => string,
): (account: string, existing: ExistingAccount) => string {
  return (account, { openedAt, closedAt }) => {
    if (!closedAt) {
      return t("page.accounts.accountAlreadyOpen", { account, date: openedAt });
    }
    return t(
      closedAt <= todayIsoDate()
        ? "page.accounts.accountAlreadyClosed"
        : "page.accounts.accountClosesLater",
      { account, date: closedAt },
    );
  };
}

/**
 * The localized message for each `AccountTokenProblem`, shared by the Accounts
 * dialog and the Journal "Account" tab so both name the same reason.
 */
export function accountProblemMessage(
  t: (key: string, params?: Record<string, string>) => string,
): (problem: AccountTokenProblem) => string {
  return (problem) => {
    switch (problem.kind) {
      case "whitespace":
        return t("page.accounts.accountNameWhitespace");
      case "empty-component":
        return t("page.accounts.accountNameEmptyComponent");
      case "root":
        return t("page.accounts.accountNameRoot", {
          component: problem.component,
        });
      case "first-component-start":
        return t("page.accounts.accountNameFirstComponentStart", {
          root: problem.root,
          component: problem.component,
        });
      case "component-start":
        return t("page.accounts.accountNameComponentStart", {
          component: problem.component,
        });
      case "invalid-character":
        return t("page.accounts.accountNameInvalidCharacter", {
          component: problem.component,
        });
      default:
        return t("page.accounts.accountNameInvalid");
    }
  };
}
