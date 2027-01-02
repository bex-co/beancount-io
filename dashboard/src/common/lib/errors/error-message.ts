import { EntryWriteMaybeSavedError } from "@/common/lib/entry-write/entry-write-maybe-saved-error";
import { useCallback, useContext, useEffect, useRef } from "react";
import { LedgerCreateUnconfirmedError } from "./ledger-create-unconfirmed-error";
import { storeCopy } from "@/common/lib/subscription/store-copy";
import { formatLedgerSize, KB } from "@/common/lib/format/format-ledger-size";
import {
  LimitRefusalReaderContext,
  type LimitRefusalReader,
} from "./limit-refusal-reader";
import {
  CombinedGraphQLErrors,
  ServerError,
  ServerParseError,
} from "@apollo/client/errors";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  configurationErrorDetail,
  getConfigurationError,
} from "./configuration-error";

/**
 * Maps backend error categories (surfaced as `extensions.code` on GraphQL
 * errors — see backend-cluster/backend-v2/src/shared/errors/) to localized
 * message keys. Raw server `error.message` strings are never shown to users;
 * they are internals meant for logs. The one exception is CONFIGURATION_ERROR,
 * whose message and hint are an instruction to the deployment's operator
 * (`configuration-error.ts`); `useErrorMessage` shows them after a localized
 * lead-in.
 */
const ERROR_CODE_TO_KEY: Record<string, string> = {
  UNAUTHENTICATED: "common.errors.unauthenticated",
  FORBIDDEN: "common.errors.forbidden",
  NOT_FOUND: "common.errors.notFound",
  BAD_USER_INPUT: "common.errors.badUserInput",
  VALIDATION_FAILED: "common.errors.validationFailed",
  CONFLICT: "common.errors.conflict",
  RATE_LIMITED: "common.errors.rateLimited",
  INTERNAL_SERVER_ERROR: "common.errors.internal",
  SERVICE_UNAVAILABLE: "common.errors.serviceUnavailable",
  OPERATION_NOT_ALLOWED: "common.errors.operationNotAllowed",
  PREMIUM_REQUIRED: "common.errors.premiumRequired",
  UNBALANCED: "common.errors.unbalanced",
};

const GENERIC_ERROR_KEY = "common.errors.generic";
const FILE_CONTENT_LIMIT =
  /\bfile content must be at most 1 MiB \(1048576 bytes\); received \d+ bytes$/;

type ErrorContext = "file-write" | "entry-write" | "import";

/**
 * A limit's words by whose plan set it (ADR 001 D13). The owner's limit reads
 * true for either reader, because the refusal cannot say who asked; a limit no
 * plan sets carries no owner, and upgrading will not lift it.
 */
const LIMIT_KEYS: Readonly<Record<string, string>> = {
  REQUESTER: "common.errors.resourceLimitReached",
  LEDGER_OWNER: "common.errors.ownerLimitReached",
};
const limitKey = (owner: unknown) =>
  (typeof owner === "string" && LIMIT_KEYS[owner]) ||
  "common.errors.limitReached";

/**
 * The resource a size refusal names (w7/m10): a write that would leave the
 * ledger above its owner's `maxRepoSizeKb` and larger than before. Its
 * `limit` and `current` are KB, `current` the size the write would leave.
 */
const LEDGER_SIZE_RESOURCE = "ledgerSizeKb";

/**
 * A size refusal's words by who reads it ({@link LimitRefusalReader}): each
 * names the size the change would leave and the limit, and says deleting
 * frees space. Only the owner, where billing shows, is offered a higher plan.
 */
const LEDGER_SIZE_KEYS: Readonly<Record<LimitRefusalReader, string>> = {
  owner: "common.errors.ledgerSizeOwnerUpgrade",
  ownerWithoutBilling: "common.errors.ledgerSizeOwner",
  other: "common.errors.ledgerSizeOwnerPlan",
};

/** The sizes a size refusal names, in KB, or null for any other error. */
function getLedgerSizeRefusal(
  error: unknown,
): { currentKb: number; limitKb: number } | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  for (const gqlError of error.errors) {
    const { code, resource, current, limit } = gqlError.extensions ?? {};
    if (
      code === "RESOURCE_LIMIT_REACHED" &&
      resource === LEDGER_SIZE_RESOURCE &&
      typeof current === "number" &&
      typeof limit === "number" &&
      Number.isFinite(current) &&
      limit > 0
    ) {
      return { currentKb: current, limitKb: limit };
    }
  }
  return null;
}

/**
 * Resolve any thrown value (ApolloError, fetch failure, plain Error, …) to
 * the i18n key of a human-readable, localized message.
 *
 * Pass the result to `t()`: `t(getErrorMessageKey(error))`, or use
 * {@link useErrorMessage} / the `error` prop on `ReportErrorState`.
 */
/**
 * Keep these prefixes in sync with AdvancedFilterParseError diagnostics in
 * backend-cluster/ledger/src/foundation/rustledger/directive-filter.ts.
 * The ledger's filter diagnostics are forwarded as
 * BAD_USER_INPUT. They name which header filter failed, which the generic
 * "information provided is invalid" did not (w0/020). Only the category is
 * used. A matcher refusal names its field and the limit it reached.
 */
const TIME_FILTER_ERROR = /^Failed to parse date:/;
const REVERSED_TIME_RANGE = / — the range ends before it begins\. [^—]*$/;
/**
 * An Account filter that is neither an account name nor a pattern Python's
 * `re` compiles, such as `*Food*` (w31-routine/281), or one using a construct the
 * pattern port cannot match as Python does: the ledger's statements and
 * journal and backend-v2's register, holdings and capital gains refuse it
 * in these words.
 */
const ACCOUNT_FILTER_ERROR = /^(?:Invalid account filter '|Account filter )/;
const PATTERN_TOO_LONG =
  /^(?:Account filter|Filter pattern) exceeds 256 characters\b/;
const PATTERN_TOO_COMPLEX =
  /^(?:Account filter|Filter pattern) is too complex:/;
const FILTER_TOO_DEEP =
  /^Unexpected token (?:\(|-|any\(|all\() in filter — the filter nests more than 100 levels deep\b/;
const ADVANCED_FILTER_ERROR =
  /^(?:Illegal character|Trailing tokens|Unexpected end of filter|Unexpected token|Unterminated or misplaced quote|Unexpected .+ after "|Expected .+, got|Expected : or comparison|Filter pattern )/;
/**
 * A report whose interval splits its span into more intervals than one report
 * holds (3,660, ten years of days), refused in these words by
 * backend-cluster/ledger/src/foundation/rustledger/interval-series.ts since
 * w31-routine/392. A reader reaches it on a ledger with over ten years of history at
 * Daily with no Time filter (w31-routine/394).
 */
const TOO_MANY_INTERVALS_ERROR = /^Too many intervals:/;
/**
 * A report conversion the server cannot apply, refused in these words by the
 * ledger (`backend-cluster/ledger/src/foundation/rustledger/cost-valuation.ts`)
 * and by backend-v2's own conversion checks. A reader meets it when the
 * dashboard offers a currency the deployed ledger service does not accept yet
 * (w3-routine/688), and the choice is saved for every report page.
 */
const UNSUPPORTED_CONVERSION_ERROR = /^Unsupported conversion "/;

/**
 * The catalog key for `error`. `fallbackKey` replaces the generic "something
 * went wrong" for an error the app has no words for, so an action can keep its
 * own failure text.
 */
export function getErrorMessageKey(
  error: unknown,
  fallbackKey: string = GENERIC_ERROR_KEY,
  context?: ErrorContext,
): string {
  if (error instanceof Error) {
    // An error that carries its key: the outage throw of `assertUserIsKnown`
    // (w3-routine/646), and what the server could not load (`src/router.tsx`).
    const { messageKey } = error as { messageKey?: unknown };
    if (
      typeof messageKey === "string" &&
      messageKey.startsWith("common.errors.")
    ) {
      return messageKey;
    }
    // That throw when it comes from the server, where only its message has
    // survived (w31-routine/721), and Node's for an API that it cannot reach.
    if (
      error.name === "AuthUnavailableError" ||
      error.message === "Authentication unavailable" ||
      (error instanceof TypeError && error.message === "fetch failed")
    ) {
      return "common.errors.serviceUnavailable";
    }
  }

  // A retry-safe write still in progress after every retry (w3-routine/m61).
  if (error instanceof EntryWriteMaybeSavedError) {
    return "common.errors.entryMaybeSaved";
  }

  if (error instanceof LedgerCreateUnconfirmedError) {
    return "common.errors.ledgerCreateUnconfirmed";
  }

  // A feature this deployment's operator has not set up. Its REST form
  // is a 503, which must not read as a passing outage worth retrying.
  if (getConfigurationError(error)) return "common.errors.notConfigured";

  if (CombinedGraphQLErrors.is(error)) {
    for (const gqlError of error.errors) {
      if (gqlError.extensions?.code !== "BAD_USER_INPUT") continue;
      if (
        gqlError.extensions.field === "content" &&
        FILE_CONTENT_LIMIT.test(gqlError.message)
      ) {
        return "common.errors.fileContentTooLarge";
      }
      if (TIME_FILTER_ERROR.test(gqlError.message)) {
        return REVERSED_TIME_RANGE.test(gqlError.message)
          ? "common.errors.reversedTimeFilter"
          : "common.errors.invalidTimeFilter";
      }
      const isAccountFilter =
        gqlError.extensions?.field === "account" ||
        gqlError.message.startsWith("Account filter ");
      if (PATTERN_TOO_LONG.test(gqlError.message)) {
        return isAccountFilter
          ? "common.errors.accountFilterTooLong"
          : "common.errors.filterPatternTooLong";
      }
      if (PATTERN_TOO_COMPLEX.test(gqlError.message)) {
        return isAccountFilter
          ? "common.errors.accountFilterTooComplex"
          : "common.errors.filterPatternTooComplex";
      }
      if (FILTER_TOO_DEEP.test(gqlError.message)) {
        return "common.errors.filterTooDeep";
      }
      if (ACCOUNT_FILTER_ERROR.test(gqlError.message)) {
        return "common.errors.invalidAccountFilter";
      }
      if (ADVANCED_FILTER_ERROR.test(gqlError.message)) {
        return "common.errors.invalidFilterExpression";
      }
      if (TOO_MANY_INTERVALS_ERROR.test(gqlError.message)) {
        return "common.errors.tooManyIntervals";
      }
      if (UNSUPPORTED_CONVERSION_ERROR.test(gqlError.message)) {
        return "common.errors.unsupportedConversion";
      }
    }
    for (const gqlError of error.errors) {
      const code = gqlError.extensions?.code;
      if (code === "RESOURCE_LIMIT_REACHED") {
        // Without its sizes (`useErrorMessage` names them), a size refusal
        // still says it is about space, not the entry limit.
        return gqlError.extensions?.resource === LEDGER_SIZE_RESOURCE
          ? "common.errors.ledgerSizeLimitReached"
          : limitKey(gqlError.extensions?.limitOwner);
      }
      if (code === "BILLED_BY_STORE") {
        return storeCopy(gqlError.extensions?.provider).refusal;
      }
      if (typeof code === "string" && code in ERROR_CODE_TO_KEY) {
        return ERROR_CODE_TO_KEY[code];
      }
    }
    return fallbackKey;
  }

  // Non-2xx / unparseable responses from the API gateway.
  if (
    context === "file-write" &&
    ServerError.is(error) &&
    error.statusCode === 413
  ) {
    return "common.errors.fileContentTooLarge";
  }
  if (ServerError.is(error) || ServerParseError.is(error)) {
    return "common.errors.serviceUnavailable";
  }

  // fetch() rejects with a TypeError when the network request itself fails
  // (offline, DNS, CORS) — before any server response exists. Only the known
  // per-browser fetch-failure messages are treated as network errors; any
  // other TypeError is almost certainly a programming bug and must not be
  // reported to the user as a connectivity problem.
  if (error instanceof TypeError && isFetchFailureMessage(error.message)) {
    return "common.errors.network";
  }

  return fallbackKey;
}

/**
 * Whether the ledger refused a report for spanning more intervals than one
 * report holds. The same read is refused the same way every time, so its
 * error view offers no Try Again: a longer interval or a narrower Time
 * filter is the way out (w31-routine/394).
 */
export function isTooManyIntervalsError(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      (gqlError) =>
        gqlError.extensions?.code === "BAD_USER_INPUT" &&
        TOO_MANY_INTERVALS_ERROR.test(gqlError.message),
    )
  );
}

/**
 * Whether the server refused the report's conversion. The same read is
 * refused every time, and the reader's choice is saved for every report
 * page, so its error view offers the conversion selector instead of Try
 * Again: picking another conversion, such as At Cost, is the way out
 * (w3-routine/688).
 */
export function isUnsupportedConversionError(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      (gqlError) =>
        gqlError.extensions?.code === "BAD_USER_INPUT" &&
        UNSUPPORTED_CONVERSION_ERROR.test(gqlError.message),
    )
  );
}

/**
 * A backend input refusal repeats until the reader changes the request.
 * A transport or service failure can recover on the same read.
 */
export function isRetryableQueryError(error: unknown): boolean {
  return !(
    CombinedGraphQLErrors.is(error) &&
    error.errors.some((item) => item.extensions?.code === "BAD_USER_INPUT")
  );
}

/** Codes that answer a read, rather than report that it got no answer. */
const READ_REFUSALS: ReadonlySet<unknown> = new Set([
  "BAD_USER_INPUT",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
]);

/**
 * Whether the server refused the read: its filters, or the reader (signed
 * out, or without access). The refusal then takes the place of the content,
 * also on a refresh; after any other failure the content stays
 * (`useReadFailure`).
 */
export function isReadRefusal(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some((item) => READ_REFUSALS.has(item.extensions?.code))
  );
}

/**
 * Whether a write that failed may have been made, or may still be: the
 * connection dropped, a proxy answered for the API (a 502 or 504, or a page
 * that is not JSON), or the API itself had no answer from the ledger service,
 * which it waits 90 seconds for and which may go on writing. Any other answer
 * is a refusal, given before anything was written, and so is a feature the
 * deployment lacks, though its status is a 503 too.
 *
 * This is about one request. A repeat under the same `requestId` also has to
 * settle the earlier one: `isEntrySourceUnsettled`.
 */
export function mayHaveBeenWritten(error: unknown): boolean {
  if (getConfigurationError(error)) return false;
  if (CombinedGraphQLErrors.is(error)) {
    return error.errors.some(
      ({ extensions }) =>
        extensions?.code === "SERVICE_UNAVAILABLE" ||
        extensions?.code === "INTERNAL_SERVER_ERROR",
    );
  }
  if (ServerError.is(error) || ServerParseError.is(error)) {
    return error.statusCode < 400 || error.statusCode >= 500;
  }
  return getErrorMessageKey(error) === "common.errors.network";
}

/** Whether the server refused with this `reasonCode`. */
export const refusedFor = (error: unknown, reasonCode: string) =>
  CombinedGraphQLErrors.is(error) &&
  error.errors.some(({ extensions }) => extensions?.reasonCode === reasonCode);

/**
 * `message`, for an AI request that failed after the AI had answered it
 * followed by a sentence saying so: a parse or suggestion whose answer could
 * not be used counts in the month's AI tokens all the same.
 */
export function withAiTokensUsed(
  message: string,
  error: unknown,
  t: (key: string) => string,
): string {
  const used =
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(({ extensions }) => extensions?.aiAllowanceUsed === true);
  return used ? `${message} ${t("common.errors.aiTokensUsed")}` : message;
}

/** Whether a refusal is a limit the ledger owner's plan sets. */
export function isOwnerLimitError(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      (gqlError) =>
        gqlError.extensions?.code === "RESOURCE_LIMIT_REACHED" &&
        gqlError.extensions?.limitOwner === "LEDGER_OWNER",
    )
  );
}

/** Whether a store bills the plan a Stripe action just tried to change. */
export function isBilledByStoreError(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      (gqlError) => gqlError.extensions?.code === "BILLED_BY_STORE",
    )
  );
}

/**
 * The residual an UNBALANCED refusal names (`"1 USD"`, `"0.003 EUR, 1 JPY"`),
 * so an entry form can say how far off the postings are; `null` for any
 * other error.
 */
export function getUnbalancedResidual(error: unknown): string | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  for (const gqlError of error.errors) {
    const { code, residual } = gqlError.extensions ?? {};
    if (
      code === "UNBALANCED" &&
      typeof residual === "string" &&
      residual !== "" &&
      residual !== "unknown"
    ) {
      return residual;
    }
  }
  return null;
}

/**
 * How the ledger's errors say to record an entry as it is, in words for an API
 * caller (`statement-balances.ts` and `unheld-lot-corrections.ts` in
 * `backend-cluster/ledger/src/features/ledger/utils/`).
 */
const SEND_ANYWAY = /\bsend this write with allowInvalid\b/g;

/**
 * The same for the user. New Entry and the import ask whether to save it
 * anyway; for an edit, which has no such question, Files takes what it is given.
 */
const sendAnywayFor = (context: ErrorContext | undefined) =>
  context === "entry-write"
    ? "save this anyway"
    : context === "import"
      ? "import this anyway"
      : "make this change in Files";

/**
 * What a would-break refusal names: a write that would add bean-check errors
 * is refused as VALIDATION_FAILED, each new error named in
 * `extensions.newLedgerErrors` (w0/m2). That text is the ledger's own
 * diagnostic — account names and file:line — so, like the UNBALANCED
 * residual, it is shown; `null` for any other error. It never tells the user to
 * send `allowInvalid` (w31-routine/807).
 */
export function getNewLedgerErrorDetail(
  error: unknown,
  context?: ErrorContext,
): string | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  for (const gqlError of error.errors) {
    const { code, newLedgerErrors } = gqlError.extensions ?? {};
    if (code === "VALIDATION_FAILED" && typeof newLedgerErrors === "string") {
      const detail = newLedgerErrors.trim();
      if (detail) return detail.replace(SEND_ANYWAY, sendAnywayFor(context));
    }
  }
  return null;
}

/**
 * The ledger's refusal of a token a structured write would emit unquoted
 * (w23-routine/033): `entry 0: postings[0].units.currency "usd" is not a valid
 * currency`. The value is the reader's own input, so it is shown; the field
 * path never is (w2/114).
 */
const INVALID_TOKEN =
  /\bentry \d+: \S+ ("(?:[^"\\]|\\.)*"|\S+) is not a valid (account|currency|tag|link|flag|transaction flag)(?=$|:)/;

const INVALID_TOKEN_KEYS: Record<string, string> = {
  account: "common.errors.invalidAccount",
  currency: "common.errors.invalidCurrency",
  tag: "common.errors.invalidTag",
  link: "common.errors.invalidLink",
  flag: "common.errors.invalidFlag",
  "transaction flag": "common.errors.invalidFlag",
};

/**
 * The ledger's refusal of an amount: `entry 0: postings[0].units.number
 * "999…" has more than 28 significant digits`, which before w2/129 it called
 * "is not a decimal number". Either came back as the generic invalid-input
 * toast, pointing at nothing.
 */
const INVALID_NUMBER =
  /\bentry \d+: \S+ ("(?:[^"\\]|\\.)*"|\S+) (is not a decimal number|has more than \d+ significant digits)(?=$|[:;])/;

/** The catalog key and value of an invalid-token refusal, or null. */
export function getInvalidTokenRefusal(
  error: unknown,
): { key: string; value: string } | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  for (const gqlError of error.errors) {
    if (gqlError.extensions?.code !== "BAD_USER_INPUT") continue;
    const token = INVALID_TOKEN.exec(gqlError.message);
    const number = token ? null : INVALID_NUMBER.exec(gqlError.message);
    const refusal = token
      ? { raw: token[1], key: INVALID_TOKEN_KEYS[token[2]] }
      : number
        ? {
            raw: number[1],
            key:
              number[2] === "is not a decimal number"
                ? "common.errors.invalidAmount"
                : "common.errors.amountTooLong",
          }
        : null;
    if (!refusal) continue;
    let value = refusal.raw;
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === "string") value = parsed;
    } catch {
      // An unquoted value is shown as written.
    }
    if (value.length > 100 || /\p{Cc}/u.test(value)) return null;
    return { key: refusal.key, value };
  }
  return null;
}

const FETCH_FAILURE_MESSAGES = [
  "failed to fetch", // Chromium
  "networkerror when attempting to fetch resource", // Firefox
  "load failed", // Safari
];

function isFetchFailureMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return FETCH_FAILURE_MESSAGES.some((pattern) => normalized.includes(pattern));
}

/**
 * Hook returning a stable formatter that resolves any error to a localized,
 * user-safe message string. Intended for imperative contexts (toasts,
 * mutation callbacks):
 *
 * ```tsx
 * const formatError = useErrorMessage();
 * mutate().catch((error) => toast.error(formatError(error)));
 * ```
 *
 * `fallbackKey` replaces the generic "something went wrong" for an error the
 * app has no words for, so an action keeps its own try-again copy while a
 * refusal it recognizes (a spent limit, an unconfigured feature) says why.
 *
 * A size refusal names the size the change would leave and the limit, in
 * words chosen by who reads it (`LimitRefusalReaderContext`, which the ledger
 * layout provides): a higher plan is offered only to the ledger's owner, and
 * only where billing is shown.
 *
 * With `"entry-write"`, a save that got no answer also says that the entry may
 * be in the ledger (w31-routine/783). That and `"import"` stand beside a way to
 * save what the ledger refused for the errors it would add, and the message
 * names it (w31-routine/807).
 *
 * The returned function keeps a stable identity across renders (it reads the
 * latest `t`, language and reader through a ref), so it is safe in
 * effect/callback dependency arrays without re-triggering them.
 */
export function useErrorMessage(
  context?: ErrorContext,
): (error: unknown, fallbackKey?: string) => string {
  const { t, i18n } = useTranslations();
  const reader = useContext(LimitRefusalReaderContext);
  // The language is read when a size refusal is formatted, not before.
  const latest = useRef({ t, i18n, reader });
  useEffect(() => {
    latest.current = { t, i18n, reader };
  });
  return useCallback(
    (error: unknown, fallbackKey?: string) => {
      const { t, i18n, reader } = latest.current;
      const configuration = getConfigurationError(error);
      if (configuration) {
        return `${t("common.errors.notConfigured")} ${configurationErrorDetail(configuration)}`.trim();
      }
      const detail = getNewLedgerErrorDetail(error, context);
      if (detail) return t("common.errors.wouldBreakLedger", { detail });
      const token = getInvalidTokenRefusal(error);
      if (token) return t(token.key, { value: token.value });
      const size = getLedgerSizeRefusal(error);
      if (size) {
        return t(LEDGER_SIZE_KEYS[reader], {
          // The size is over the limit: rounding up keeps it reading so.
          size: formatLedgerSize(size.currentKb * KB, i18n.language, "up"),
          limit: formatLedgerSize(size.limitKb * KB, i18n.language),
        });
      }
      const message = withAiTokensUsed(
        t(getErrorMessageKey(error, fallbackKey, context)),
        error,
        t,
      );
      return context === "entry-write" && mayHaveBeenWritten(error)
        ? `${message} ${t("common.errors.entryMaybeSaved")}`
        : message;
    },
    [context],
  );
}
