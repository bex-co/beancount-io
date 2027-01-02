import {
  BadUserInputError,
  boundEchoes,
  ConflictError,
  DomainError,
  echoValue,
  ForbiddenError,
  InternalServerError,
  NewLedgerErrorsError,
  NotFoundError,
  OperationNotAllowedError,
  PremiumRequiredError,
  RateLimitedError,
  ResourceLimitReachedError,
  ServiceUnavailableError,
  UnbalancedTransactionError,
  UnauthenticatedError,
  UnconfirmedWriteError,
} from "@/shared/errors";
import { FavaApiError } from "./api-client";

const LEDGER_NAME_ALREADY_EXISTS = "LEDGER_NAME_ALREADY_EXISTS";
const LEDGER_NAME_RESERVED = "LEDGER_NAME_RESERVED";
const DIRECTIVE_LIMIT_EXCEEDED = "DIRECTIVE_LIMIT_EXCEEDED";
/**
 * The ledger service's size refusal (w7/m10): a write that would leave the
 * ledger above its owner's `maxRepoSizeKb` and larger than before.
 */
const REPO_SIZE_LIMIT_EXCEEDED = "REPO_SIZE_LIMIT_EXCEEDED";
/** The resource a size refusal names; `limit` and `current` are KB. */
export const LEDGER_SIZE_RESOURCE = "ledgerSizeKb";

/** Each ledger-owner limit the ledger service refuses with, by its code. */
const LEDGER_OWNER_LIMITS: Readonly<Record<string, string>> = {
  [DIRECTIVE_LIMIT_EXCEEDED]: "directives",
  [REPO_SIZE_LIMIT_EXCEEDED]: LEDGER_SIZE_RESOURCE,
};
const UNBALANCED = "UNBALANCED";
/** The ledger service's `code` for a {@link LedgerMovedError}. */
const LEDGER_MOVED = "LEDGER_MOVED";
/**
 * The ledger service refused structured entries that would add bean-check
 * errors (w0/m2), the structured twin of the text-append refusal.
 */
const NEW_LEDGER_ERRORS = "NEW_LEDGER_ERRORS";
/**
 * The ledger service's two wordings for a file commit that another commit
 * overtook: Gitea found a `sha` stale, or the branch moved under it. Its file
 * routes say `Ledger file conflict: …`; its error middleware says only the
 * sentence after it (`conflictMessage`), pinned by this package's tests.
 */
const LEDGER_FILE_CONFLICT =
  /^(?:Ledger file conflict:|the ledger changed under a concurrent write\b)/i;
/**
 * The ledger service's refusal of an entry-source edit, delete or move that
 * another write overtook on every attempt (w31-routine/131). Each attempt re-reads
 * the ledger and checks the write against what landed, so the caller's
 * `entryHash` and `sha256sum` still name the entry; the fix is to send the
 * same call again, not to fetch a file `sha` these writes do not take.
 */
const LEDGER_SOURCE_WRITE_RACE =
  /^Ledger conflict: (concurrent writes changed the files this write touches .+)$/s;
const SOURCE_WRITE_RACE_HINT =
  "Another write changed a file this write touches each time it tried to commit, so nothing was written. Send the same call again: it re-reads the ledger, finds the entries again, and checks the write against what landed.";
/**
 * The ledger service's wording for a create over a path that exists (its
 * error middleware's `conflictMessage`), pinned by that package's tests.
 */
const LEDGER_FILE_EXISTS =
  /^(.+) already exists; update it with its sha, or choose another path$/s;
/**
 * The ledger service's `OperationNotAllowedError` wording. It travels as a
 * bare 403 with no machine code, so it read as FORBIDDEN, telling an agent it
 * lacked access when the ledger's own state refused the write: an edit, delete
 * or move of a managed price line (w1/m45).
 */
const LEDGER_OPERATION_NOT_ALLOWED = /^Operation '(.+?)' not allowed: (.+)$/s;
const RESOURCE_LIMIT_MESSAGE =
  /^(.*?) limit reached\. Maximum: (\d+), Current: (\d+)\./i;

/**
 * The ledger service's refusal of an entry edit dated `2026/08/25` or
 * `2026-8-25` (its `assertDashedEntryDate`, w31-routine/110), pinned by this
 * package's tests. Its envelope carries no field or hint, so MCP's category
 * fallback said only to fix the argument, with nothing about why the spelling
 * is refused or what the rewrite changes.
 */
const LEDGER_UNDASHED_ENTRY_DATE =
  /^(\S+) dates its entry (\S+); an entry edit takes YYYY-MM-DD: write \2 as (\d{4}-\d{2}-\d{2})$/;

/**
 * The hint for {@link LEDGER_UNDASHED_ENTRY_DATE}, the way w31-routine/109 words it
 * for appends. REST, GraphQL and MCP all edit entries, so it names each
 * surface's file update; it named MCP's only (w31-routine/410).
 */
function undashedEntryDateRefusal(match: RegExpExecArray): BadUserInputError {
  const [message, field, written, dashed] = match;
  return new BadUserInputError(
    message,
    field,
    `Beancount reads ${written} as ${dashed}, so the entry loads the same with its date rewritten; the rest of the file keeps its own spelling. To keep ${written} as written, edit the file with MCP \`updateLedgerFiles\`, GraphQL \`updateLedgerFile\`, or REST \`PUT\` on the file.`,
  );
}

/**
 * The ledger service's refusal of a structured entry's tag, link, flag,
 * currency, date, account or metadata key that states the rule the value
 * breaks after a colon (its `assertEntryTokens`), pinned by this package's
 * tests, such as `entry 0: tags[0] "#trip" is not a valid tag: drop the
 * leading #, …`, and of a number (its `decimalNumberRefusal`,
 * w31-routine/457). A metadata key stands in the field path as sent, so that
 * path may hold spaces (`meta.receipt id "receipt id"`, w31-routine/672). A
 * refusal that states no rule (a value that is no string) keeps the fallback.
 */
const LEDGER_TOKEN_RULE =
  /^entry \d+: (?:\S+ (?:"(?:[^"\\]|\\.)*"|\S+) is not a (?:valid [a-z]+(?: [a-z]+)?|decimal number)|(?:postings\[\d+\]\.)?meta\..* is not a valid metadata key): \S/s;

/**
 * What {@link LEDGER_TOKEN_RULE} is told. The input schemas carry no pattern
 * for these fields, to spare the MCP listing's bytes (w23-routine/033), so
 * MCP's fallback, which sends the caller to `tools/list`, pointed at nothing
 * that held the rule; REST and GraphQL said nothing at all (w31-routine/452).
 * The entry service's own refusals of a date and of a number, which it raises
 * before the ledger sees one, state the form and carry it too
 * (w31-routine/453, w31-routine/457).
 */
export const TOKEN_RULE_HINT =
  "The message states, after its colon, the rule the named value breaks. Rewrite that value to follow it and send the entries again; the input schema does not spell these rules out.";

/**
 * The ledger service's refusals that echo a caller's value unquoted, as
 * prefix, value and the rest: its time parser (`TimeFilterParseError`) and
 * its journal service's refusal of a move whose `toPath` or `includeFrom` the
 * ledger does not load. `boundEchoes` bounds a quoted value but cannot see
 * these, so the value is re-echoed bounded here; a 2,000-character `time` of
 * short words came back whole (w31-routine/284).
 *
 * Its `Unsupported interval "…": ` and `Unsupported conversion "…": `
 * refusals quote the value, but a value that holds `"` ends the quoted span
 * early and the rest reads as prose the backstop keeps whole (w31-routine/308). The
 * value runs to the last `": `, since the ledger's sentence after it has none.
 */
const LEDGER_VALUE_ECHOES = [
  /^(Failed to parse date: )(.*?)( — (?:time takes [^—]*|the range ends before it begins\. Put the earlier period first, such as \d{4}-\d{2} - \d{4}-\d{2}|day is out of range for month|month must be in 1\.\.12|Invalid week: \d{1,2}))?$/s,
  /^()(.+?)( is not included by the ledger \(.*)$/s,
  /^(includeFrom )(.+?)( is not a file the ledger loads; .*)$/s,
  /^(Unsupported interval ")(.*)(": .*)$/s,
  /^(Unsupported conversion ")(.*)(": .*)$/s,
];

function withValueBounded(message: string): string {
  for (const pattern of LEDGER_VALUE_ECHOES) {
    const match = pattern.exec(message);
    if (match) return `${match[1]}${echoValue(match[2])}${match[3] ?? ""}`;
  }
  return message;
}

/**
 * What a ledger-service 404 says is missing (w23-routine/047). It names the thing —
 * `Entry with ID 'h' not found` — and dropping that for a bare "Ledger resource
 * not found" told an agent holding a stale entry hash that its ledger was gone.
 * Gitea's generic wording names nothing and keeps the old message.
 */
/**
 * What a stale entry hash is told. REST, GraphQL and MCP all read and edit
 * entries by hash, so it names each surface's journal, whose rows carry the
 * hashes; it named MCP's `listLedgerEntries` only (w31-routine/410).
 */
export const ENTRY_NOT_FOUND_HINT =
  "Entry hashes change when an entry is edited or an identical twin is deleted. Read fresh ones from the ledger's journal: MCP `listLedgerEntries`, GraphQL `getLedgerJournal`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/journal`.";

/**
 * Tailored next steps for upstream misses that name their resource (w23-routine/047
 * established `Entry`; w23-routine/143 adds `Branch` and `Pull request`). Anything
 * else keeps the category fallback.
 */
const UPSTREAM_NOT_FOUND_HINTS: Record<string, string> = {
  Entry: ENTRY_NOT_FOUND_HINT,
  Branch: "Pass a branch that exists on this ledger; `main` is the default.",
  "Pull request": "Re-check the prNumber: pull request numbers are per-ledger.",
};

function notFoundFromUpstream(message: string): NotFoundError {
  const named = /^(.+?) with ID '(.*)' not found$/s.exec(message);
  if (named) {
    const [, resource, id] = named;
    return new NotFoundError(resource, id, UPSTREAM_NOT_FOUND_HINTS[resource]);
  }
  const informative =
    message.trim() !== "" &&
    !/^(not found|the target couldn't be found\.?)$/i.test(message.trim());
  const notFound = new NotFoundError("Ledger resource");
  // Set after construction, so bounded here rather than by DomainError.
  if (informative) notFound.message = boundEchoes(message);
  return notFound;
}

function upstreamMessage(error: FavaApiError, fallback: string): string {
  return error.body?.error || error.message || fallback;
}

function resourceLimitFromError(
  error: FavaApiError,
): ResourceLimitReachedError | undefined {
  const details = error.body?.details;
  const resource = LEDGER_OWNER_LIMITS[error.body?.code?.toUpperCase() ?? ""];
  if (
    resource &&
    typeof details?.limit === "number" &&
    typeof details?.current === "number"
  ) {
    return new ResourceLimitReachedError(
      resource,
      details.limit,
      details.current,
      error.body?.error || undefined,
      { limitOwner: "LEDGER_OWNER" },
    );
  }

  if (error.status !== 403) return undefined;
  const message = upstreamMessage(error, "");
  const match = RESOURCE_LIMIT_MESSAGE.exec(message);
  if (!match) return undefined;

  const limit = Number(match[2]);
  const current = Number(match[3]);
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(current)) {
    return undefined;
  }

  return new ResourceLimitReachedError(match[1], limit, current, message);
}

/**
 * What a create or rename onto a name another ledger holds is told. Without
 * one, MCP falls back to the CONFLICT category's hint, which is about
 * re-reading an entry's hash — nothing to do with a name (w5/042). REST,
 * GraphQL and MCP all raise it, so it names each surface's ledger list; it
 * named `listLedgers`, which REST has no operation called (w31-routine/410).
 */
export const LEDGER_NAME_TAKEN_HINT =
  "Choose a different ledger name. List your existing ledgers with MCP and GraphQL `listLedgers`, or REST `GET /api-gateway/v1/ledgers`.";

/**
 * The ledger service's refusal of a name another ledger holds. A rename
 * preview raises the same one before anything commits (w31-routine/006).
 */
export function ledgerNameExistsConflict(): ConflictError {
  return new ConflictError("Ledger", "Name already exists", {
    reasonCode: LEDGER_NAME_ALREADY_EXISTS,
    field: "name",
    hint: LEDGER_NAME_TAKEN_HINT,
  });
}

/**
 * What a create over an existing path tells the caller. REST, GraphQL and MCP
 * all reach it, so it names the overwrite on each surface in that surface's
 * own words; an MCP tool it quotes must exist (pinned in the service tests).
 */
export const FILE_EXISTS_HINT =
  "Creating is for a new file. To overwrite this one deliberately, update it: MCP `updateLedgerFiles` with `content`, GraphQL `updateLedgerFile`, or REST `PUT` with its `sha`. Or choose another path.";

/**
 * What a whole-file write or a delete is told when the file changed since the
 * caller read it, whether backend-v2's own `sha` check caught it or Gitea's at
 * commit time. Both take a file `sha`, never an entry `sha256sum`, so the
 * CONFLICT fallback about `getEntryContext` cannot help (w23-routine/178, w31-routine/405).
 * REST, GraphQL and MCP all reach it, so it names each surface's read.
 */
export const FILE_SHA_CONFLICT_HINT =
  "Re-read the file (MCP `readLedgerFiles`, GraphQL `getLedgerFile`, or REST `GET` on the file), then retry with its current `sha`. For a whole-file write, build the new `content` from what the file holds now, or the change that landed is lost.";

/**
 * A create over a path that already exists, the same refusal whether the
 * pre-check found the file or the commit did. A create that loses a race to
 * another create of the same path passes the pre-check and is refused by the
 * ledger at commit time; that refusal read the CONFLICT fallback about an
 * entry's `sha256sum` (w31-routine/008).
 */
export function fileExistsConflict(path: string): ConflictError {
  return new ConflictError("File", `${echoValue(path)} already exists`, {
    hint: FILE_EXISTS_HINT,
  });
}

/**
 * What a create or rename onto another ledger's former name is told, naming
 * each surface's ledger list as {@link LEDGER_NAME_TAKEN_HINT} does (w31-routine/410).
 */
export const LEDGER_NAME_RESERVED_HINT =
  "Choose a different ledger name. A renamed ledger's old name keeps redirecting to it, so the name stays taken; your ledger list shows that ledger under its new name: MCP and GraphQL `listLedgers`, or REST `GET /api-gateway/v1/ledgers`.";

/**
 * A renamed ledger's former name: no ledger has it, so the existing-name
 * conflict and its "existing ledgers" hint would be false (w23-routine/061).
 */
export function ledgerNameReservedConflict(message: string): ConflictError {
  return new ConflictError("Ledger", message, {
    reasonCode: LEDGER_NAME_RESERVED,
    field: "name",
    hint: LEDGER_NAME_RESERVED_HINT,
  });
}

/**
 * What an agent is told when the ledger did not answer a read in time
 * (w23-routine/m34). A timeout is not "down", so asking again is the remedy. A
 * write that timed out is an {@link UnconfirmedWriteError}; the sentence on
 * writes is for a tool that read on the way to one.
 */
const TIMEOUT_HINT =
  "The ledger did not answer before the deadline. A read is safe to retry. A write may already have committed: re-read the ledger before repeating it, or resend an entry write or a ledger creation with the same `requestId` so nothing is applied twice.";

/**
 * An upstream 429 is the ledger service shedding load (its engine queue is
 * full), never the caller's own budget, which `enforceRateLimit` refuses
 * before the ledger is called. The category hint told the agent to batch
 * writes it had never over-sent (w31-routine/661).
 */
function ledgerBusyHint(retryAfter: number | undefined): string {
  return `The ledger service is busy; this is not your rate limit. ${
    retryAfter === undefined
      ? "Wait briefly and retry with backoff."
      : "Wait `retryAfter` seconds and retry."
  }`;
}

/**
 * Another commit took the branch from this write's and left its files alone, so
 * nothing was written and the same write still applies (w31-routine/787).
 * `inLedgerWriteTurn` makes it again; a caller sees this once that is given up.
 */
export class LedgerMovedError extends ConflictError {
  constructor() {
    super("Ledger", "other writes reached it first; nothing was written", {
      hint: "Nothing this write depends on has changed. Send the same call again as it is.",
    });
  }
}

/**
 * Translate a non-2xx response from the ledger service into the backend's
 * transport-agnostic error vocabulary. The ledger service's legacy error
 * envelope exposes HTTP status plus prose for most failures, so status is the
 * fallback; known machine codes and stable legacy shapes take precedence.
 */
export function favaApiErrorToDomainError(
  error: FavaApiError,
  operation: string,
): DomainError {
  if (error.timedOut && !error.mayHaveLanded) {
    return new ServiceUnavailableError("Ledger API", undefined, TIMEOUT_HINT);
  }
  const code = error.body?.code?.toUpperCase();
  const message = upstreamMessage(error, `Failed to ${operation}`);

  if (
    code === LEDGER_NAME_ALREADY_EXISTS ||
    (error.status === 400 &&
      /ledger with the name .* already exists/i.test(message))
  ) {
    return ledgerNameExistsConflict();
  }

  if (code === LEDGER_NAME_RESERVED) {
    return ledgerNameReservedConflict(message);
  }

  const resourceLimit = resourceLimitFromError(error);
  if (resourceLimit) return resourceLimit;

  if (code === NEW_LEDGER_ERRORS) {
    const details = error.body?.details;
    const named =
      (typeof details?.detail === "string" && details.detail) || message;
    const count = typeof details?.count === "number" ? details.count : 1;
    // The ledger names the write: "add" for structured entries, "update",
    // "delete" or "move" for source-slice writes (w21/m1, w1/m45). Anything
    // else — an older ledger service sends none — reads as the structured add
    // it used to be.
    const action = details?.action;
    return new NewLedgerErrorsError(
      action === "update" || action === "delete" || action === "move"
        ? action
        : "entries",
      count,
      named,
      // The ledger joins the errors into one string without codes, so the
      // wording is all there is to read (w23-routine/093).
      {
        hasParseError: /parse error/i.test(named),
        ...(typeof details?.hint === "string" && { errorHint: details.hint }),
      },
    );
  }

  const notAllowed =
    error.status === 403 ? LEDGER_OPERATION_NOT_ALLOWED.exec(message) : null;
  if (notAllowed)
    return new OperationNotAllowedError(notAllowed[1], notAllowed[2]);

  if (code === UNBALANCED) {
    const details = error.body?.details;
    const residual =
      (typeof details?.residual === "string" && details.residual) || message;
    const entry =
      typeof details?.entry === "number" ? details.entry : undefined;
    return new UnbalancedTransactionError(message, residual, entry);
  }

  // No code above explained it, so nothing says that the write was refused.
  if (error.mayHaveLanded) return new UnconfirmedWriteError("Ledger API");

  switch (error.status) {
    case 400:
    case 422: {
      const undashed = LEDGER_UNDASHED_ENTRY_DATE.exec(message);
      if (undashed) return undashedEntryDateRefusal(undashed);
      if (LEDGER_TOKEN_RULE.test(message))
        return new BadUserInputError(message, undefined, TOKEN_RULE_HINT);
      return new BadUserInputError(withValueBounded(message));
    }
    case 401:
      return new UnauthenticatedError();
    case 402:
      return new PremiumRequiredError();
    case 403:
      return new ForbiddenError(message, "Ledger API");
    case 404:
      return notFoundFromUpstream(error.body?.error || "");
    case 409: {
      if (code === LEDGER_MOVED) return new LedgerMovedError();
      const taken = LEDGER_FILE_EXISTS.exec(message);
      if (taken) return fileExistsConflict(taken[1]);
      // A file commit another commit overtook, in either of the ledger's
      // wordings. Without a hint the category fallback names an entry
      // `sha256sum`, which cannot satisfy it (w23-routine/178, w31-routine/405). The writes
      // with a better answer rewrite it: entry writes and exact-text edits
      // retry, renames and reverts say to resend (w31-routine/406).
      if (LEDGER_FILE_CONFLICT.test(message)) {
        return new ConflictError("Ledger resource", message, {
          hint: FILE_SHA_CONFLICT_HINT,
        });
      }
      const raced = LEDGER_SOURCE_WRITE_RACE.exec(message);
      if (raced) {
        return new ConflictError("Ledger", raced[1]!, {
          hint: SOURCE_WRITE_RACE_HINT,
        });
      }
      return new ConflictError("Ledger resource", message);
    }
    // The ledger service refused the body: a batch inside this API's own caps
    // can outgrow it re-encoded. As a 5xx it read as "dependency down, retry"
    // to a caller that only had to split it (w23-routine/074).
    case 413:
      return new BadUserInputError(
        "the change is too large to validate in one request; split it into smaller batches",
      );
    // Node's 16 KiB maxHeaderSize answers 431 when an unbounded value
    // forwarded to a ledger GET grows the URL past it (w23-routine/104). The value
    // is the caller's to shorten, not a server fault to retry.
    case 431:
      return new BadUserInputError(
        "the request URL exceeded the ledger's length limit; shorten the value or split it into smaller requests",
      );
    case 429:
      // The ledger's own words ("capacity is full") say why, not the default.
      return new RateLimitedError(
        error.retryAfter,
        error.body?.error || undefined,
        { hint: ledgerBusyHint(error.retryAfter) },
      );
    case 502:
    case 503:
    case 504:
      return new ServiceUnavailableError("Ledger API");
    default:
      return error.status === undefined || error.status >= 500
        ? new ServiceUnavailableError(
            "Ledger API",
            undefined,
            undefined,
            error.notSent,
          )
        : new InternalServerError(`Failed to ${operation}`, error);
  }
}
