import { ZodError } from "zod";
import { boundEchoes, DomainError, ErrorCategory } from "@/shared/errors";
import { carrierFields } from "../utils/run-tool";

/**
 * One shape for every MCP failure (w2/m28:t003).
 *
 * The field audit found four dialects in one session: `{ok:false,error:"…"}`
 * text from the tools' own error boundary, bare text with no
 * `structuredContent` for a pin violation, JSON-RPC `-32602` carrying a Zod
 * array dump, and `-32603` for both not-found and forbidden on resources —
 * the last of those double-prefixed, because the SDK's `McpError` stamps
 * `MCP error <code>:` onto the message it is given and the client stamps it
 * again on receipt.
 *
 * An agent cannot branch on four dialects. This module is the one translator:
 * a `DomainError` category becomes a machine `code`, a message, and a `hint`
 * naming the next call to make, and a resource failure additionally becomes
 * the right JSON-RPC code with the message left unprefixed so exactly one
 * prefix survives the round trip.
 */

/** What every MCP refusal carries, on tools and resources alike. */
export interface McpErrorEnvelope {
  /** Machine code an agent branches on — an {@link ErrorCategory} value. */
  readonly code: string;
  readonly message: string;
  /** The next thing to do about it. Never empty. */
  readonly hint: string;
  /** Seconds to wait, present only for `RATE_LIMITED`. */
  readonly retryAfter?: number;
  /**
   * The bean-check errors a refused write would introduce, `message
   * (file:line); …`, as REST `error.metadata` and GraphQL extensions carry
   * them; present only on that `VALIDATION_FAILED` (w23-routine/077).
   */
  readonly newLedgerErrors?: string;
  /**
   * Who can raise a limit: `REQUESTER` or `LEDGER_OWNER`. It names no plan, so
   * it stays within the rule below that keeps plan wording off MCP.
   */
  readonly limitOwner?: string;
  /**
   * Which refusal of its category this is, as REST `error.metadata` and
   * GraphQL extensions name it: `REQUEST_IN_PROGRESS`, `LEDGER_NAME_ALREADY_EXISTS`,
   * `LEDGER_NAME_RESERVED`. Absent when the category says all there is.
   */
  readonly reasonCode?: string;
  /**
   * `true` on the CONFLICT for a repeat of a `requestId` whose first attempt
   * is still running: the same call again, with the same id, returns that
   * attempt's result once it finishes (w31-routine/391).
   */
  readonly requestInProgress?: boolean;
  /**
   * The staged bank rows that look like an entry that the ledger has, each with that
   * entry, as REST `error.metadata` and GraphQL extensions carry them
   * (w31-routine/779).
   */
  readonly possibleDuplicates?: unknown[];
}

/**
 * JSON-RPC codes for resource failures.
 *
 * `-32002` is MCP's convention for a resource that does not exist. `-32003`
 * is an unassigned implementation-defined code used here for a refusal the
 * caller cannot fix by changing the request. `-32000` is the generic
 * implementation-defined server error the JSON-RPC spec reserves; the SDK
 * also uses that number *client-side* for `ConnectionClosed`, which it raises
 * locally and never receives in a response, so `data.code` below — not the
 * number — is what an agent should branch on.
 */
export const JSON_RPC_INVALID_PARAMS = -32602;
export const JSON_RPC_NOT_FOUND = -32002;
export const JSON_RPC_FORBIDDEN = -32003;
export const JSON_RPC_SERVER_ERROR = -32000;

const JSON_RPC_BY_CATEGORY: Partial<Record<ErrorCategory, number>> = {
  [ErrorCategory.BAD_USER_INPUT]: JSON_RPC_INVALID_PARAMS,
  [ErrorCategory.VALIDATION_FAILED]: JSON_RPC_INVALID_PARAMS,
  [ErrorCategory.UNBALANCED]: JSON_RPC_INVALID_PARAMS,
  [ErrorCategory.NOT_FOUND]: JSON_RPC_NOT_FOUND,
  [ErrorCategory.FORBIDDEN]: JSON_RPC_FORBIDDEN,
  [ErrorCategory.UNAUTHENTICATED]: JSON_RPC_FORBIDDEN,
  [ErrorCategory.OPERATION_NOT_ALLOWED]: JSON_RPC_FORBIDDEN,
  [ErrorCategory.PREMIUM_REQUIRED]: JSON_RPC_FORBIDDEN,
  [ErrorCategory.RESOURCE_LIMIT_REACHED]: JSON_RPC_FORBIDDEN,
};

/** The JSON-RPC code a machine code travels under. */
export function jsonRpcCodeFor(code: string): number {
  return JSON_RPC_BY_CATEGORY[code as ErrorCategory] ?? JSON_RPC_SERVER_ERROR;
}

/**
 * Which MCP primitive refused: the catalog a fallback hint points at
 * differs by surface (w23-routine/099).
 */
export type McpHintSurface = "tool" | "resource" | "prompt";

/**
 * The fallback hint per category: what to do when the message itself does not
 * name something more specific.
 */
const CATEGORY_HINTS: Record<ErrorCategory, string> = {
  [ErrorCategory.UNAUTHENTICATED]:
    "Re-authenticate: complete the OAuth flow again, or use an API key that is still live.",
  [ErrorCategory.FORBIDDEN]:
    "This credential lacks the authority for that operation. Check `beancount://{owner}/{name}/metadata` for your permission on the ledger.",
  [ErrorCategory.NOT_FOUND]:
    "Confirm the target exists: `listLedgers` for ledgers, `listLedgerFiles` or `beancount://{owner}/{name}/source-files` for files, `listLedgerEntries` for entry hashes, which change when an entry is edited.",
  [ErrorCategory.BAD_USER_INPUT]:
    "Fix the named argument and call again; `tools/list` publishes each tool's input schema.",
  [ErrorCategory.VALIDATION_FAILED]:
    "Fix the named field and call again; `tools/list` publishes each tool's input schema.",
  [ErrorCategory.CONFLICT]:
    "Re-read the current state and retry with fresh values — `getEntryContext` returns the entry's current `sha256sum`, and `listLedgerEntries` with `include_source` returns a page of them.",
  [ErrorCategory.RATE_LIMITED]:
    "Wait `retryAfter` seconds before the next call. Reads have a much larger budget than writes; batch writes rather than looping.",
  [ErrorCategory.INTERNAL_SERVER_ERROR]:
    "Retry once. If it persists the failure is server-side and changing the request will not help.",
  [ErrorCategory.SERVICE_UNAVAILABLE]:
    "A dependency is down. Retry with backoff; this is not a problem with the request.",
  [ErrorCategory.RESOURCE_LIMIT_REACHED]:
    "The account is at its limit for this resource; removing something frees room.",
  [ErrorCategory.OPERATION_NOT_ALLOWED]:
    "The ledger's current state forbids this operation; read its metadata before retrying.",
  [ErrorCategory.UNBALANCED]:
    "Postings do not sum to zero. Add the missing posting, elide one amount, or pass `allowInvalid: true` to record it deliberately.",
  [ErrorCategory.CONFIGURATION_ERROR]:
    "The deployment is missing configuration this operation needs. Nothing about the request will fix it.",
  [ErrorCategory.PREMIUM_REQUIRED]:
    "This operation is not available for the account the credential belongs to.",
  [ErrorCategory.BILLED_BY_STORE]:
    "The account's plan is managed in the store that bills it.",
};

/**
 * Plan wording stays off MCP (ADR 019, 2026-10-09 amendment): OpenAI's app
 * guidelines forbid an app to display subscription plans or promote upgrades,
 * and Claude's reject text that promotes products. The domain messages these
 * two categories carry are written for the dashboard ("Upgrade to Premium…"),
 * so MCP keeps their factual sentences and drops any that mention a plan.
 */
const PLAN_CATEGORIES: ReadonlySet<ErrorCategory> = new Set([
  ErrorCategory.RESOURCE_LIMIT_REACHED,
  ErrorCategory.PREMIUM_REQUIRED,
]);
const PLAN_WORDING = /upgrade|premium|subscri|pricing|\bplans?\b|paid/i;

function withoutPlanWording(text: string, fallback: string): string {
  const kept = text
    .split(/(?<=\.)\s+/)
    .filter((sentence) => !PLAN_WORDING.test(sentence))
    .join(" ")
    .trim();
  return kept || fallback;
}

/**
 * Zod's prose, reduced to the field that is wrong.
 *
 * The SDK hands a validation failure over as the whole issue array
 * pretty-printed — a screenful per bad argument. What an agent needs is which
 * argument and why, so the path is kept and the dump is dropped.
 */
type ZodIssueJson = {
  code?: string;
  path?: unknown[];
  message?: string;
  errors?: ZodIssueJson[][];
};

/**
 * One issue as `path: message`. A union refusal says only "Invalid input",
 * which named neither the unknown key nor the expected fields (w23-routine/052), so it
 * speaks for the branch that came closest — the one with the fewest issues.
 */
function describeIssue(issue: ZodIssueJson, prefix: unknown[] = []): string {
  const path = [...prefix, ...(Array.isArray(issue.path) ? issue.path : [])];
  if (issue.code === "invalid_union" && Array.isArray(issue.errors)) {
    const closest = issue.errors
      .filter((branch) => Array.isArray(branch) && branch.length > 0)
      .sort((a, b) => a.length - b.length)[0];
    if (closest) return describeIssue(closest[0], path);
  }
  const named = path.join(".");
  return named ? `${named}: ${issue.message}` : String(issue.message);
}

function describeIssues(issues: readonly ZodIssueJson[]): string | undefined {
  if (issues.length === 0) return undefined;
  return issues.map((issue) => describeIssue(issue)).join("; ");
}

function compactZodMessage(message: string): string | undefined {
  const trimmed = message.trim();
  if (!trimmed.startsWith("[") && !trimmed.includes('"path"')) return undefined;
  try {
    const issues = JSON.parse(
      trimmed.slice(trimmed.indexOf("[")),
    ) as ZodIssueJson[];
    return Array.isArray(issues) ? describeIssues(issues) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a caller reads in place of an unexpected error's own message (ADR 0007
 * D7) — the same words REST and GraphQL use.
 */
const MASKED_MESSAGE = "Internal server error";

/**
 * Whether to mask a failure nobody shaped for a client.
 *
 * An unexpected error's message is written by whatever threw it, for whoever
 * reads logs: a `RangeError`'s "Invalid time value", a driver's SQL text. In
 * production it is replaced, with its category kept. A `DomainError` (a tool
 * guard's `NotFoundError` included) and a Zod refusal keep their message,
 * because those were written for the caller. The full message still goes to the logger,
 * which is why this is an option and not the only behaviour.
 */
export interface EnvelopeOptions {
  readonly maskUnexpected?: boolean;
  /**
   * Which primitive refused; picks the catalog the fallback hint points
   * at. Tools by default — the only surface that had a fallback before.
   */
  readonly surface?: McpHintSurface;
  /**
   * The resource template that refused (its descriptor name), named in
   * the resource fallback so the agent opens the right template.
   */
  readonly template?: string;
}

/**
 * Fallback for `RATE_LIMITED` when no `retryAfter` value is carried (e.g. an
 * upstream 429 without a `Retry-After` header, w31-routine/554): avoids
 * directing callers to a nonexistent `retryAfter` field.
 */
const RATE_LIMITED_NO_RETRY_AFTER_HINT =
  "Wait briefly and retry with backoff. Reads have a much larger budget than writes; batch writes rather than looping.";

/**
 * The category fallback for the refusing surface. The two validation
 * categories name the surface's catalog, and `RATE_LIMITED` drops the
 * `retryAfter` reference when no `retryAfter` value is carried.
 */
function fallbackHintFor(
  category: ErrorCategory,
  options: EnvelopeOptions,
  retryAfter?: number,
): string {
  if (category === ErrorCategory.RATE_LIMITED && retryAfter === undefined) {
    return RATE_LIMITED_NO_RETRY_AFTER_HINT;
  }
  const fallback = CATEGORY_HINTS[category];
  if (options.surface === "resource") {
    if (category === ErrorCategory.BAD_USER_INPUT)
      return (
        "Fix the named parameter and call again; `resources/templates/list` " +
        `publishes ${options.template ? `the \`${options.template}\` template's` : "each resource's"} parameters.`
      );
    if (category === ErrorCategory.VALIDATION_FAILED)
      return (
        "Fix the named field and call again; `resources/templates/list` " +
        `publishes ${options.template ? `the \`${options.template}\` template's` : "each resource's"} parameters.`
      );
  }
  if (options.surface === "prompt") {
    if (category === ErrorCategory.BAD_USER_INPUT)
      return "Fix the named argument and call again; `prompts/list` publishes each prompt's arguments.";
    if (category === ErrorCategory.VALIDATION_FAILED)
      return "Fix the named field and call again; `prompts/list` publishes each prompt's arguments.";
  }
  return fallback;
}

/** The mask applies in production only, exactly as on REST and GraphQL. */
export function maskingFor(config: { env?: string }): EnvelopeOptions {
  return { maskUnexpected: config.env === "production" };
}

function unexpectedMessage(
  category: ErrorCategory,
  message: string,
  options: EnvelopeOptions,
): string {
  return options.maskUnexpected &&
    category === ErrorCategory.INTERNAL_SERVER_ERROR
    ? MASKED_MESSAGE
    : message;
}

/** The envelope for a thrown failure, whatever threw it. */
export function envelopeFromThrown(
  error: unknown,
  options: EnvelopeOptions = {},
): McpErrorEnvelope {
  if (error instanceof DomainError) {
    const metadata = error.metadata as { hint?: unknown } | undefined;
    const carriers = carrierFields(error.metadata);
    // The throw site's own hint wins; the category fallback is what a
    // refusal that has nothing more specific to say still carries (w2/013).
    const fallbackHint = fallbackHintFor(
      error.category,
      options,
      carriers.retryAfter,
    );
    let hint =
      typeof metadata?.hint === "string" ? metadata.hint : fallbackHint;
    let message = error.message;
    if (PLAN_CATEGORIES.has(error.category)) {
      message = withoutPlanWording(message, fallbackHint);
      hint = withoutPlanWording(hint, fallbackHint);
    }
    return {
      code: error.category,
      message,
      hint,
      ...carriers,
    };
  }
  // A DomainError bounded its own echoes; anything else is bounded here
  // (w1/225), and a Zod refusal only once it is read. Its message is the
  // issue array as JSON, where a control character is already `\u001b` and a
  // backslash `\\`: a cut inside one left JSON that did not parse, and parsing
  // turned the escapes the bound had let through back into ESC (w31-routine/135).
  const text = error instanceof Error ? error.message : String(error);
  const compacted =
    error instanceof ZodError
      ? describeIssues(error.issues)
      : compactZodMessage(text);
  if (compacted) {
    return {
      code: ErrorCategory.BAD_USER_INPUT,
      message: boundEchoes(compacted),
      hint: fallbackHintFor(ErrorCategory.BAD_USER_INPUT, options),
    };
  }
  const raw = boundEchoes(text);
  // Anything else is unexpected, whatever its text says: a database error
  // that quoted "Plaid Item not found" was once read as NOT_FOUND and so
  // escaped the mask, SQL and user id included (w1/189). A guard that means
  // NOT_FOUND throws `NotFoundError`.
  const category = ErrorCategory.INTERNAL_SERVER_ERROR;
  return {
    code: category,
    message: unexpectedMessage(category, raw, options),
    hint: fallbackHintFor(category, options),
  };
}

/**
 * The envelope for a failure a tool *returned* rather than threw, and whatever
 * else that failure carried.
 *
 * `runToolSafely` is the tools' error boundary: it catches and returns
 * `{ok:false, error}`, so the class of the original throw is gone by the time
 * the MCP boundary sees it. The boundary therefore preserves the category and
 * hint alongside the message, and this reads them back.
 *
 * Splitting is one operation rather than two because the carrier fields
 * (`errorCode`, `errorHint`, `retryAfter`, `newLedgerErrors`, `limitOwner`,
 * `reasonCode`, `requestInProgress`) must not also
 * travel on as loose fields — and a caller that had to remember to strip them
 * would eventually forget.
 */
export function splitToolFailure(
  result: Record<string, unknown>,
  options: EnvelopeOptions = {},
): {
  envelope: McpErrorEnvelope;
  /** Everything the failure carried besides its error, for the wire. */
  rest: Record<string, unknown>;
} {
  const {
    ok: _ok,
    error,
    errorCode,
    errorHint,
    retryAfter,
    newLedgerErrors,
    limitOwner,
    reasonCode,
    requestInProgress,
    possibleDuplicates,
    ...rest
  } = result as {
    ok?: unknown;
    error?: unknown;
    errorCode?: unknown;
    errorHint?: unknown;
    retryAfter?: unknown;
    newLedgerErrors?: unknown;
    limitOwner?: unknown;
    reasonCode?: unknown;
    requestInProgress?: unknown;
    possibleDuplicates?: unknown;
  } & Record<string, unknown>;
  const raw = boundEchoes(
    typeof error === "string" ? error : "The tool failed.",
  );
  // A failure with no category of its own came from something other than a
  // `DomainError`, so it is the one kind the mask applies to.
  const uncoded = typeof errorCode !== "string";
  const code = uncoded ? ErrorCategory.INTERNAL_SERVER_ERROR : errorCode;
  const message = uncoded
    ? unexpectedMessage(code as ErrorCategory, raw, options)
    : raw;
  const carriers = carrierFields({
    retryAfter,
    newLedgerErrors,
    limitOwner,
    reasonCode,
    requestInProgress,
    possibleDuplicates,
  });
  const knownCategory = Object.prototype.hasOwnProperty.call(
    CATEGORY_HINTS,
    code,
  )
    ? (code as ErrorCategory)
    : ErrorCategory.INTERNAL_SERVER_ERROR;
  const fallbackHint = fallbackHintFor(
    knownCategory,
    options,
    carriers.retryAfter,
  );
  const hint = typeof errorHint === "string" ? errorHint : fallbackHint;
  const plain = PLAN_CATEGORIES.has(code as ErrorCategory)
    ? (text: string) => withoutPlanWording(text, fallbackHint)
    : (text: string) => text;
  return {
    envelope: {
      code,
      message: plain(message),
      hint: plain(hint),
      ...carriers,
    },
    rest,
  };
}

/**
 * A resource or prompt failure, in the one form the SDK serializes without
 * adding a prefix of its own.
 *
 * The protocol layer reads `code`, `message`, and `data` straight off the
 * thrown value, so a plain `Error` carrying a numeric `code` produces the
 * JSON-RPC error we want. Throwing the SDK's `McpError` instead would stamp
 * `MCP error <code>:` onto the message here, and the client stamps it again on
 * receipt — which is precisely the double prefix the audit reported.
 *
 * Tools do not use this: a tool failure is an `isError` *result*, not a
 * transport error. Resources and prompts have no result to put a refusal in,
 * so the JSON-RPC error is their only channel — which is why an unmatched
 * resource URI and a malformed prompt argument, both refused by the SDK
 * before any handler of ours ran, spoke a dialect of their own until w4/070.
 */
export class McpRequestFailure extends Error {
  readonly code: number;
  readonly data: McpErrorEnvelope;

  constructor(envelope: McpErrorEnvelope) {
    // The same lines a tool refusal's text leads with: a host that shows only
    // the JSON-RPC message still reads the code and what to do next, and
    // `data` keeps the envelope for clients that branch on it (w23-routine/m44/t005).
    super(renderErrorText(envelope));
    this.name = "McpRequestFailure";
    this.code = jsonRpcCodeFor(envelope.code);
    this.data = envelope;
  }
}

/** Render an envelope as the text block beside the structured one. */
export function renderErrorText(envelope: McpErrorEnvelope): string {
  const retry =
    envelope.retryAfter !== undefined
      ? `\nRetry after: ${envelope.retryAfter}s`
      : "";
  return `${envelope.code}: ${envelope.message}\nHint: ${envelope.hint}${retry}`;
}
