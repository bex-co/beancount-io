import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import {
  CombinedGraphQLErrors,
  ServerError,
  ServerParseError,
} from "@apollo/client/errors";
import {
  getErrorMessageKey,
  getNewLedgerErrorDetail,
  getUnbalancedResidual,
  isBilledByStoreError,
  isRetryableQueryError,
  isTooManyIntervalsError,
  isUnsupportedConversionError,
  mayHaveBeenWritten,
  useErrorMessage,
  getInvalidTokenRefusal,
} from "../error-message";
import {
  LimitRefusalReaderContext,
  type LimitRefusalReader,
} from "../limit-refusal-reader";

function graphQLError(code?: string): CombinedGraphQLErrors {
  return new CombinedGraphQLErrors({
    errors: [
      {
        message: "raw internal server message",
        ...(code ? { extensions: { code } } : {}),
      },
    ],
  });
}

describe("getErrorMessageKey", () => {
  it.each([
    ["UNAUTHENTICATED", "common.errors.unauthenticated"],
    ["FORBIDDEN", "common.errors.forbidden"],
    ["NOT_FOUND", "common.errors.notFound"],
    ["BAD_USER_INPUT", "common.errors.badUserInput"],
    ["VALIDATION_FAILED", "common.errors.validationFailed"],
    ["CONFLICT", "common.errors.conflict"],
    ["RATE_LIMITED", "common.errors.rateLimited"],
    ["INTERNAL_SERVER_ERROR", "common.errors.internal"],
    ["SERVICE_UNAVAILABLE", "common.errors.serviceUnavailable"],
    ["RESOURCE_LIMIT_REACHED", "common.errors.limitReached"],
    ["OPERATION_NOT_ALLOWED", "common.errors.operationNotAllowed"],
    ["PREMIUM_REQUIRED", "common.errors.premiumRequired"],
    ["UNBALANCED", "common.errors.unbalanced"],
  ])("maps GraphQL extensions.code %s to %s", (code, expectedKey) => {
    expect(getErrorMessageKey(graphQLError(code))).toBe(expectedKey);
  });

  it.each([
    ["APP_STORE", "common.errors.billedByAppStore"],
    ["GOOGLE_PLAY", "common.errors.billedByGooglePlay"],
  ])("names the store a %s refusal points to", (provider, key) => {
    const error = new CombinedGraphQLErrors({
      errors: [
        {
          message: "raw internal server message",
          extensions: { code: "BILLED_BY_STORE", provider },
        },
      ],
    });

    expect(getErrorMessageKey(error)).toBe(key);
    expect(isBilledByStoreError(error)).toBe(true);
  });

  it.each([
    ["REQUESTER", "common.errors.resourceLimitReached"],
    ["LEDGER_OWNER", "common.errors.ownerLimitReached"],
  ])("says whose limit a %s refusal is", (limitOwner, key) => {
    const error = new CombinedGraphQLErrors({
      errors: [
        {
          message: "raw internal server message",
          extensions: { code: "RESOURCE_LIMIT_REACHED", limitOwner },
        },
      ],
    });

    expect(getErrorMessageKey(error)).toBe(key);
  });

  it("does not read another refusal as a store's", () => {
    expect(isBilledByStoreError(graphQLError("FORBIDDEN"))).toBe(false);
  });

  it("falls back to the generic key for unknown GraphQL error codes", () => {
    expect(getErrorMessageKey(graphQLError("SOME_NEW_CODE"))).toBe(
      "common.errors.generic",
    );
  });

  it("falls back to the generic key when a GraphQL error has no code", () => {
    expect(getErrorMessageKey(graphQLError())).toBe("common.errors.generic");
  });

  it("uses the first recognized code among multiple GraphQL errors", () => {
    const error = new CombinedGraphQLErrors({
      errors: [
        { message: "no code here" },
        { message: "forbidden", extensions: { code: "FORBIDDEN" } },
      ],
    });
    expect(getErrorMessageKey(error)).toBe("common.errors.forbidden");
  });

  it("maps server (non-2xx) responses to the service-unavailable key", () => {
    const error = new ServerError("Bad Gateway", {
      response: new Response(null, { status: 502 }),
      bodyText: "",
    });
    expect(getErrorMessageKey(error)).toBe("common.errors.serviceUnavailable");
  });

  it("does not blame the reader's connection when the server cannot reach the API", () => {
    expect(getErrorMessageKey(new TypeError("fetch failed"))).toBe(
      "common.errors.serviceUnavailable",
    );
  });

  it("names a file content size refusal", () => {
    const error = new CombinedGraphQLErrors({
      errors: [
        {
          message:
            "notes.bean: file content must be at most 1 MiB (1048576 bytes); received 1048577 bytes",
          extensions: { code: "BAD_USER_INPUT", field: "content" },
        },
      ],
    });
    expect(getErrorMessageKey(error)).toBe("common.errors.fileContentTooLarge");
  });

  it("uses the file size copy for a 413 in a file write", () => {
    const error = new ServerError("Response not successful", {
      response: new Response(null, { status: 413 }),
      bodyText: "",
    });
    expect(getErrorMessageKey(error, undefined, "file-write")).toBe(
      "common.errors.fileContentTooLarge",
    );
    expect(getErrorMessageKey(error)).toBe("common.errors.serviceUnavailable");
  });

  it.each([
    "Failed to fetch",
    "NetworkError when attempting to fetch resource.",
    "Load failed",
  ])("maps the fetch-failure TypeError %j to the network key", (message) => {
    expect(getErrorMessageKey(new TypeError(message))).toBe(
      "common.errors.network",
    );
  });

  it("maps programming-bug TypeErrors to the generic key, not network", () => {
    expect(
      getErrorMessageKey(
        new TypeError("Cannot read properties of undefined (reading 'foo')"),
      ),
    ).toBe("common.errors.generic");
    expect(getErrorMessageKey(new TypeError("x is not a function"))).toBe(
      "common.errors.generic",
    );
  });

  it("maps plain errors, strings, and undefined to the generic key", () => {
    expect(getErrorMessageKey(new Error("boom"))).toBe("common.errors.generic");
    expect(getErrorMessageKey("boom")).toBe("common.errors.generic");
    expect(getErrorMessageKey(undefined)).toBe("common.errors.generic");
  });
});

describe("header filter diagnostics (w0/020)", () => {
  const badInput = (message: string, code = "BAD_USER_INPUT") =>
    new CombinedGraphQLErrors({ errors: [{ message, extensions: { code } }] });

  it("names the Time filter when the period cannot be parsed", () => {
    expect(
      getErrorMessageKey(badInput("Failed to parse date: last mnth")),
    ).toBe("common.errors.invalidTimeFilter");
  });

  it("offers to put the earlier date first when a Time range is reversed", () => {
    expect(
      getErrorMessageKey(
        badInput(
          "Failed to parse date: 2016-12 - 2016-01 — the range ends before it begins. Put the earlier period first, such as 2016-01 - 2016-12",
        ),
      ),
    ).toBe("common.errors.reversedTimeFilter");
    expect(
      getErrorMessageKey(
        badInput("Failed to parse date: 2016-13 — month must be in 1..12"),
      ),
    ).toBe("common.errors.invalidTimeFilter");
    expect(
      getErrorMessageKey(
        badInput(
          "Failed to parse date: — the range ends before it begins. Hi — time takes a year",
        ),
      ),
    ).toBe("common.errors.invalidTimeFilter");
  });

  it("names the filter expression for its parser errors", () => {
    for (const message of [
      'Illegal character """',
      "Trailing tokens",
      "Unexpected end of filter",
      "Unexpected token RPAREN",
      "Expected STRING, got EOF",
    ]) {
      expect(getErrorMessageKey(badInput(message)), message).toBe(
        "common.errors.invalidFilterExpression",
      );
    }
  });

  it.each([
    'Unterminated or misplaced quote — wrap the whole value in matching quotes, e.g. key:"a:b"',
    'Unexpected #trip after "payee:" — write payee:trip or a bare #trip term',
    // w31-routine/162: the refusals name `filter` and quote the whole value.
    'Unexpected 7 after "payee:" in filter — quote the whole value when it starts with a digit, e.g. payee:"7eleven"',
    'Illegal character "." in filter — quote the whole value, e.g. "ACME.CORP"',
    'Illegal character "&" in filter — quote the whole value, e.g. "AT&T"',
    'Illegal character "!" in filter — quote the whole value, e.g. flag:"!"',
    'Illegal character "." in filter — quote the whole value, e.g. narration:"3M.Co"',
    'Illegal character "$" in filter — a comparison takes a plain number, e.g. >100',
    'Illegal character "\u00a0" in filter — separate terms with plain spaces',
    // w31-routine/278: a construct the ledger cannot match as Python's re does.
    "Filter pattern uses (?a), Python's ASCII-only mode, which the filter cannot match as Python does — write [A-Za-z0-9_] for an ASCII \\w",
  ])("names newer filter diagnostics: %s", (message) => {
    expect(getErrorMessageKey(badInput(message))).toBe(
      "common.errors.invalidFilterExpression",
    );
    expect(getErrorMessageKey(badInput(message, "INTERNAL_SERVER_ERROR"))).toBe(
      "common.errors.internal",
    );
  });

  it.each([
    [
      "Account filter exceeds 256 characters",
      undefined,
      "common.errors.accountFilterTooLong",
    ],
    [
      "Filter pattern exceeds 256 characters",
      "account",
      "common.errors.accountFilterTooLong",
    ],
    [
      "Filter pattern exceeds 256 characters",
      undefined,
      "common.errors.filterPatternTooLong",
    ],
    [
      "Account filter is too complex: more than 2 repeats in a row can match the same text, as in .*.*.*",
      undefined,
      "common.errors.accountFilterTooComplex",
    ],
    [
      "Filter pattern is too complex: a repeated part can match the same text in more than one way, as in (a+)+ or (a|a)*",
      "account",
      "common.errors.accountFilterTooComplex",
    ],
    [
      "Filter pattern is too complex: a repeated part can match the same text in more than one way, as in (a+)+ or (a|a)*",
      undefined,
      "common.errors.filterPatternTooComplex",
    ],
    [
      "Unexpected token ( in filter — the filter nests more than 100 levels deep, and each (, any(, all( and - opens one: remove redundant parentheses and repeated - signs",
      undefined,
      "common.errors.filterTooDeep",
    ],
  ])("recognizes the field and limit for %s", (message, field, key) => {
    expect(
      getErrorMessageKey(
        new CombinedGraphQLErrors({
          errors: [{ message, extensions: { code: "BAD_USER_INPUT", field } }],
        }),
      ),
    ).toBe(key);
    expect(getErrorMessageKey(badInput(message, "INTERNAL_SERVER_ERROR"))).toBe(
      "common.errors.internal",
    );
  });

  // w31-routine/281: `*Food*` in the Account filter answered empty reports; the
  // ledger and backend-v2 now refuse it, and the words name that filter.
  it.each([
    "Invalid account filter '*Food*': nothing to repeat. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.",
    "Invalid account filter '[': unterminated character set. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.",
    "Account filter '(?a)\\w' uses (?a), Python's ASCII-only mode, which the filter cannot match as Python does — write [A-Za-z0-9_] for an ASCII \\w.",
    "Account filter uses (?a), Python's ASCII-only mode, which the filter cannot match as Python does — write [A-Za-z0-9_] for an ASCII \\w",
  ])("names the Account filter: %s", (message) => {
    expect(getErrorMessageKey(badInput(message))).toBe(
      "common.errors.invalidAccountFilter",
    );
    expect(getErrorMessageKey(badInput(message, "INTERNAL_SERVER_ERROR"))).toBe(
      "common.errors.internal",
    );
  });

  // w31-routine/394: since w31-routine/392 the ledger refuses a report longer than 3,660
  // intervals; the generic "information provided is invalid" named neither
  // the cause nor the way out.
  const tooManyIntervals =
    'Too many intervals: "day" splits 2000-01-01 through 2010-01-08 into 3,661 intervals, and a report holds at most 3,660 (ten years of days). Pass a coarser interval or a shorter time.';

  it("names a report that spans too many intervals, and no retry", () => {
    expect(getErrorMessageKey(badInput(tooManyIntervals))).toBe(
      "common.errors.tooManyIntervals",
    );
    expect(isTooManyIntervalsError(badInput(tooManyIntervals))).toBe(true);
  });

  it.each([
    ["another code", badInput(tooManyIntervals, "INTERNAL_SERVER_ERROR")],
    ["another refusal", badInput("Failed to parse date: 2016-13")],
    ["a network failure", new TypeError("Failed to fetch")],
    ["no error", undefined],
  ])("keeps Try Again for %s", (_case, error) => {
    expect(isTooManyIntervalsError(error)).toBe(false);
  });

  // w3-routine/688: a conversion the ledger service refuses, as an older
  // build refuses a currency only `conversion-currencies` lists. The choice is
  // saved for every report page, so the view names it and offers no retry.
  const unsupportedConversion =
    'Unsupported conversion "CHF": pass "units", "at_cost", "at_value", "units_by_cost", or a currency in this ledger (USD).';

  it("names a refused conversion, and no retry", () => {
    expect(getErrorMessageKey(badInput(unsupportedConversion))).toBe(
      "common.errors.unsupportedConversion",
    );
    expect(isUnsupportedConversionError(badInput(unsupportedConversion))).toBe(
      true,
    );
    expect(isRetryableQueryError(badInput(unsupportedConversion))).toBe(false);
    expect(isRetryableQueryError(badInput(tooManyIntervals))).toBe(false);
  });

  it.each([
    ["another code", badInput(unsupportedConversion, "INTERNAL_SERVER_ERROR")],
    ["a network failure", new TypeError("Failed to fetch")],
    ["no error", undefined],
  ])("keeps Try Again after a conversion for %s", (_case, error) => {
    expect(isUnsupportedConversionError(error)).toBe(false);
    expect(isRetryableQueryError(error)).toBe(true);
  });

  it("keeps the generic bad-input message for other diagnostics and codes", () => {
    expect(getErrorMessageKey(badInput("Ledger option missing"))).toBe(
      "common.errors.badUserInput",
    );
    expect(isRetryableQueryError(badInput("Ledger option missing"))).toBe(
      false,
    );
    expect(
      getErrorMessageKey(
        badInput("Failed to parse date: x", "INTERNAL_SERVER_ERROR"),
      ),
    ).toBe("common.errors.internal");
  });
});

describe("getUnbalancedResidual", () => {
  const refusal = (extensions: Record<string, unknown>) =>
    new CombinedGraphQLErrors({
      errors: [{ message: "entry 0: does not balance", extensions }],
    });

  it("returns the residual an UNBALANCED refusal names", () => {
    expect(
      getUnbalancedResidual(
        refusal({ code: "UNBALANCED", residual: "0.003 EUR, 1 JPY" }),
      ),
    ).toBe("0.003 EUR, 1 JPY");
  });

  it.each([
    ["another code", { code: "VALIDATION_FAILED", residual: "1 USD" }],
    ["no residual", { code: "UNBALANCED" }],
    ["an unparsed residual", { code: "UNBALANCED", residual: "unknown" }],
  ])("returns null for %s", (_case, extensions) => {
    expect(getUnbalancedResidual(refusal(extensions))).toBeNull();
  });

  it("returns null for errors that are not GraphQL refusals", () => {
    expect(getUnbalancedResidual(new Error("UNBALANCED"))).toBeNull();
  });
});

// A write that would add bean-check errors is refused as VALIDATION_FAILED,
// each new error named in `extensions.newLedgerErrors` (w0/m2). The forms say
// what the write would break instead of "Validation failed".
describe("would-break refusals", () => {
  const refusal = (extensions: Record<string, unknown>) =>
    new CombinedGraphQLErrors({
      errors: [{ message: "Validation failed for entries", extensions }],
    });
  const DUPLICATE_OPEN =
    "Duplicate open directive for Assets:Cash (main.bean:74)";
  const wouldBreak = (named: string, field = "entries") =>
    refusal({ code: "VALIDATION_FAILED", field, newLedgerErrors: named });

  it("names the errors a refused write would add, on either write path", () => {
    expect(getNewLedgerErrorDetail(wouldBreak(DUPLICATE_OPEN))).toBe(
      DUPLICATE_OPEN,
    );
    expect(
      getNewLedgerErrorDetail(
        wouldBreak("A (main.bean:1); B (main.bean:2)", "text"),
      ),
    ).toBe("A (main.bean:1); B (main.bean:2)");
  });

  it.each([
    ["no named errors", { code: "VALIDATION_FAILED", field: "username" }],
    ["another code", { code: "BAD_USER_INPUT", newLedgerErrors: "X" }],
    ["blank named errors", { code: "VALIDATION_FAILED", newLedgerErrors: " " }],
  ])("returns null for %s", (_case, extensions) => {
    expect(getNewLedgerErrorDetail(refusal(extensions))).toBeNull();
  });

  it("returns null for errors that are not GraphQL refusals", () => {
    expect(getNewLedgerErrorDetail(new Error(DUPLICATE_OPEN))).toBeNull();
  });

  // The ledger words its advice for an API caller (w31-routine/807).
  it.each([
    ["entry-write", "save this anyway"],
    ["import", "import this anyway"],
    [undefined, "make this change in Files"],
  ] as const)("never says to send allowInvalid (%s)", (context, words) => {
    const named =
      "That balance has to change: delete it first. Or send this write with allowInvalid and do that next. If it is right, send this write with allowInvalid, and leave the balance (main.bean:12)";
    const { result } = renderHook(() => useErrorMessage(context));
    expect(result.current(wouldBreak(named))).toBe(
      `This would add an error to your ledger: That balance has to change: delete it first. Or ${words} and do that next. If it is right, ${words}, and leave the balance (main.bean:12)`,
    );
  });

  it("formats the refusal with what it would break", () => {
    const { result } = renderHook(() => useErrorMessage());
    expect(result.current(wouldBreak(DUPLICATE_OPEN))).toBe(
      `This would add an error to your ledger: ${DUPLICATE_OPEN}`,
    );
    expect(
      result.current(refusal({ code: "VALIDATION_FAILED", field: "entries" })),
    ).toBe("Validation failed. Please review your input and try again.");
  });
});

describe("a failed AI request the AI had answered", () => {
  const failed = (aiAllowanceUsed?: boolean) =>
    new CombinedGraphQLErrors({
      errors: [
        {
          message: "raw internal server message",
          extensions: { code: "SERVICE_UNAVAILABLE", aiAllowanceUsed },
        },
      ],
    });

  it("says after its own message that it used AI tokens", () => {
    const { result } = renderHook(() => useErrorMessage());
    const plain = result.current(failed());
    expect(plain).not.toContain("AI tokens");
    expect(result.current(failed(true))).toBe(
      `${plain} This attempt used some of this month's AI tokens.`,
    );
  });
});

/**
 * The ledger names a token it cannot write unquoted (w23-routine/033); the dialog
 * showed "information provided is invalid" instead (w2/114).
 */
describe("mayHaveBeenWritten", () => {
  const answered = (status: number, bodyText = "<html></html>") =>
    new ServerError(`status ${status}`, {
      response: new Response(null, { status }),
      bodyText,
    });

  it.each<[string, unknown]>([
    ["no connection", new TypeError("Failed to fetch")],
    ["a 502 from a proxy", answered(502)],
    ["a 504 from a proxy", answered(504)],
    ["a 503 from a proxy", answered(503)],
    [
      "a page in place of the answer",
      new ServerParseError(new SyntaxError("Unexpected token <"), {
        response: new Response(null, { status: 200 }),
        bodyText: "<html></html>",
      }),
    ],
    ["SERVICE_UNAVAILABLE", graphQLError("SERVICE_UNAVAILABLE")],
    ["INTERNAL_SERVER_ERROR", graphQLError("INTERNAL_SERVER_ERROR")],
  ])("is open after %s", (_, error) => {
    expect(mayHaveBeenWritten(error)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["CONFLICT", graphQLError("CONFLICT")],
    ["BAD_USER_INPUT", graphQLError("BAD_USER_INPUT")],
    ["RATE_LIMITED", graphQLError("RATE_LIMITED")],
    ["RESOURCE_LIMIT_REACHED", graphQLError("RESOURCE_LIMIT_REACHED")],
    ["UNAUTHENTICATED", graphQLError("UNAUTHENTICATED")],
    ["an error without a code", graphQLError()],
    ["a 413", answered(413)],
    ["a 429", answered(429)],
    [
      "a feature the deployment lacks, a 503 as well",
      answered(
        503,
        JSON.stringify({
          ok: false,
          error: {
            code: "CONFIGURATION_ERROR",
            message: "Storage is not configured",
            metadata: { hint: "Set STORAGE_URL" },
          },
        }),
      ),
    ],
    ["a fault of the page itself", new TypeError("x is not a function")],
  ])("is settled after %s", (_, error) => {
    expect(mayHaveBeenWritten(error)).toBe(false);
  });
});

describe("getInvalidTokenRefusal", () => {
  const badInput = (message: string, code = "BAD_USER_INPUT") =>
    new CombinedGraphQLErrors({ errors: [{ message, extensions: { code } }] });

  it.each([
    [
      'entry 0: postings[0].units.currency "usd" is not a valid currency',
      { key: "common.errors.invalidCurrency", value: "usd" },
    ],
    [
      'entry 0: amount.currency "U$D" is not a valid currency',
      { key: "common.errors.invalidCurrency", value: "U$D" },
    ],
    [
      'entry 0: tags[0] "a b" is not a valid tag',
      { key: "common.errors.invalidTag", value: "a b" },
    ],
    [
      'entry 1: flag "%" is not a valid transaction flag: the ledger engine cannot read a "%" flag yet, and would drop the posting; use another flag',
      { key: "common.errors.invalidFlag", value: "%" },
    ],
    // The ledger's amount refusals, before and since w2/129.
    [
      `entry 0: postings[0].units.number "${"9".repeat(29)}" is not a decimal number`,
      { key: "common.errors.invalidAmount", value: "9".repeat(29) },
    ],
    [
      `entry 0: postings[0].units.number "${"9".repeat(29)}" has more than 28 significant digits`,
      { key: "common.errors.amountTooLong", value: "9".repeat(29) },
    ],
    [
      'entry 0: amount.number "abc" is not a decimal number',
      { key: "common.errors.invalidAmount", value: "abc" },
    ],
  ])("reads %s", (message, expected) => {
    expect(getInvalidTokenRefusal(badInput(message))).toEqual(expected);
  });

  it("leaves other codes, control characters and metadata keys generic", () => {
    const usd =
      'entry 0: postings[0].units.currency "usd" is not a valid currency';
    expect(
      getInvalidTokenRefusal(badInput(usd, "INTERNAL_SERVER_ERROR")),
    ).toBeNull();
    expect(
      getInvalidTokenRefusal(
        badInput(
          'entry 0: amount.currency "\u001b[0m" is not a valid currency',
        ),
      ),
    ).toBeNull();
    expect(
      getInvalidTokenRefusal(
        badInput(
          'entry 0: meta.filename "filename" is not a valid metadata key',
        ),
      ),
    ).toBeNull();
    expect(getInvalidTokenRefusal(new Error(usd))).toBeNull();
  });

  it("names the value in the reader's words, never the field path", () => {
    const { result } = renderHook(() => useErrorMessage());
    const message = result.current(
      badInput(
        'entry 0: postings[0].units.currency "usd" is not a valid currency',
      ),
    );
    expect(message).toBe(
      "“usd” isn't a valid currency. Write currencies in capital letters, such as USD.",
    );
    expect(message).not.toContain("postings");
  });

  it("says a 29-digit amount is too long, not that the input is invalid", () => {
    const { result } = renderHook(() => useErrorMessage());
    const nines = "9".repeat(29);
    expect(
      result.current(
        badInput(
          `entry 0: postings[0].units.number "${nines}" has more than 28 significant digits`,
        ),
      ),
    ).toBe(
      `“${nines}” has more than 28 digits. Amounts can have at most 28 digits.`,
    );
    expect(
      result.current(
        badInput(
          `entry 0: postings[0].units.number "${nines}" is not a decimal number`,
        ),
      ),
    ).toBe(
      `“${nines}” isn't an amount the ledger can read. Write it as a number of at most 28 digits.`,
    );
  });
});

/**
 * The ledger service refuses a write that would grow the ledger past its
 * owner's size limit (w7/m10). The refusal names the size the change would
 * leave and the limit in KB; the words say both, that deleting frees space,
 * and offer a higher plan only to the owner where billing shows.
 */
describe("a ledger size refusal", () => {
  const sizeRefusal = (extensions: Record<string, unknown> = {}) =>
    new CombinedGraphQLErrors({
      errors: [
        {
          message:
            "This change would bring the ledger to 100 MB (it is 99.9 MB now), over its 100 MB size limit.",
          extensions: {
            code: "RESOURCE_LIMIT_REACHED",
            resource: "ledgerSizeKb",
            // 100.04 MB over a 100 MB limit.
            limit: 102_400,
            current: 102_441,
            limitOwner: "LEDGER_OWNER",
            ...extensions,
          },
        },
      ],
    });

  const formatAs = (reader?: LimitRefusalReader) =>
    renderHook(() => useErrorMessage(), {
      wrapper: reader
        ? ({ children }: { children: ReactNode }) =>
            createElement(
              LimitRefusalReaderContext,
              { value: reader },
              children,
            )
        : undefined,
    }).result.current;

  it("is not read as the entry limit, even without its sizes", () => {
    expect(getErrorMessageKey(sizeRefusal())).toBe(
      "common.errors.ledgerSizeLimitReached",
    );
    expect(
      formatAs("owner")(sizeRefusal({ limit: undefined, current: undefined })),
    ).toBe(
      "This change would take the ledger over its size limit. Deleting files or entries frees space, and only the ledger owner's plan can raise the limit.",
    );
  });

  it("offers the owner a higher plan where billing shows", () => {
    expect(formatAs("owner")(sizeRefusal())).toBe(
      "This change would bring the ledger to 100.1 MB, over its 100 MB size limit. Delete files or entries to free space, or upgrade your plan to raise the limit.",
    );
  });

  it("offers the owner no plan where billing is hidden", () => {
    const message = formatAs("ownerWithoutBilling")(sizeRefusal());
    expect(message).toBe(
      "This change would bring the ledger to 100.1 MB, over its 100 MB size limit. Delete files or entries to free space.",
    );
    expect(message).not.toMatch(/upgrade|plan/i);
  });

  it("tells a collaborator only the owner can raise it, with nothing to buy", () => {
    const message = formatAs("other")(sizeRefusal());
    expect(message).toBe(
      "This change would bring the ledger to 100.1 MB, over its 100 MB size limit. Deleting files or entries frees space; only the ledger owner can raise the limit.",
    );
    expect(message).not.toMatch(/upgrade/i);
  });

  it("reads outside a ledger as true for anyone", () => {
    expect(formatAs()(sizeRefusal())).toBe(formatAs("other")(sizeRefusal()));
  });

  it("names a paid plan's limit in GB", () => {
    expect(
      formatAs("owner")(sizeRefusal({ limit: 1_048_576, current: 1_153_433 })),
    ).toMatch(
      /^This change would bring the ledger to 1\.1 GB, over its 1 GB size limit\./,
    );
  });

  it("leaves the entry limit's words to the entry limit", () => {
    const entries = new CombinedGraphQLErrors({
      errors: [
        {
          message: "Directive limit reached.",
          extensions: {
            code: "RESOURCE_LIMIT_REACHED",
            resource: "directives",
            limit: 1000,
            current: 1001,
            limitOwner: "LEDGER_OWNER",
          },
        },
      ],
    });
    expect(getErrorMessageKey(entries)).toBe("common.errors.ownerLimitReached");
    expect(formatAs("owner")(entries)).toBe(
      "This ledger has reached the limit of its owner's plan. The owner can raise it.",
    );
  });
});
