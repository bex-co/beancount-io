import { boundEchoes, echoValue } from "./bound-echoes";
import { ErrorCategory } from "./error-category";

/**
 * Base class for all application errors.
 *
 * Transport-agnostic: it extends the plain `Error` and imports nothing from the
 * GraphQL or HTTP layers. Business logic (services, operations, shared infra)
 * throws these from any layer; the per-transport adapters
 * (`server/graphql/format-error.ts`, `server/rest/error-middleware.ts`) translate
 * a {@link ErrorCategory} into the appropriate wire format.
 *
 * @example
 * class NotFoundError extends DomainError {
 *   constructor(resource: string, id?: string) {
 *     super(ErrorCategory.NOT_FOUND, `${resource} not found`, { resource, id });
 *   }
 * }
 */
export abstract class DomainError extends Error {
  /**
   * @param category - Semantic, transport-agnostic error category (the canonical code)
   * @param message - Human-readable error message
   * @param metadata - Additional error context for debugging and client handling
   * @param httpStatusHint - Escape hatch for genuine status passthrough (e.g. the
   *   git proxy forwarding an upstream status). Consumed by the REST adapter only;
   *   when omitted the adapter derives the status from `category`.
   */
  constructor(
    public readonly category: ErrorCategory,
    message: string,
    /**
     * Error context clients branch on. A `hint` key here is the canonical
     * place to say what to do next: transports read it verbatim (the MCP
     * envelope does), so the throw site — which knows why it refused — names
     * the remedy instead of a transport guessing from the prose (w2/013).
     */
    public readonly metadata?: Record<string, unknown>,
    public readonly httpStatusHint?: number,
  ) {
    // Every surface reads the message, and REST and GraphQL the metadata, so
    // what they echo is bounded once, here (w1/225). A hint is ours.
    super(boundEchoes(message));
    this.name = this.constructor.name;
    if (metadata) {
      this.metadata = Object.fromEntries(
        Object.entries(metadata).map(([key, value]) => [
          key,
          typeof value === "string" && key !== "hint"
            ? boundEchoes(value)
            : value,
        ]),
      );
    }
  }
}

/**
 * Thrown when a request requires authentication but none was provided or the
 * provided credentials are invalid.
 *
 * Category: UNAUTHENTICATED (HTTP 401)
 *
 * @example
 * throw new UnauthenticatedError();
 * throw new UnauthenticatedError("Invalid JWT token");
 */
export class UnauthenticatedError extends DomainError {
  constructor(message = "Authentication required") {
    super(ErrorCategory.UNAUTHENTICATED, message);
  }
}

/**
 * Thrown when an authenticated user attempts to access a resource they don't have
 * permission for.
 *
 * Category: FORBIDDEN (HTTP 403)
 *
 * @example
 * throw new ForbiddenError();
 * throw new ForbiddenError("Only ledger owner can delete", "ledger");
 */
export class ForbiddenError extends DomainError {
  constructor(message = "Access denied", resource?: string, hint?: string) {
    super(ErrorCategory.FORBIDDEN, message, {
      ...(resource !== undefined && { resource }),
      ...(hint !== undefined && { hint }),
    });
  }
}

/**
 * Thrown when a requested resource does not exist.
 *
 * Category: NOT_FOUND (HTTP 404)
 *
 * @example
 * throw new NotFoundError("Ledger");
 * throw new NotFoundError("Ledger", "abc123");
 */
export class NotFoundError extends DomainError {
  constructor(resource: string, id?: string, hint?: string) {
    // The id is the caller's (a path, a hash, a name), so the message and
    // the metadata both carry it bounded, words and all (w31-routine/284).
    const echoed = id === undefined ? undefined : echoValue(id);
    const message = echoed
      ? `${resource} with ID '${echoed}' not found`
      : `${resource} not found`;
    super(ErrorCategory.NOT_FOUND, message, {
      resource,
      id: echoed,
      ...(hint !== undefined && { hint }),
    });
  }
}

/**
 * Thrown when the client provides invalid input data.
 *
 * Category: BAD_USER_INPUT (HTTP 400)
 *
 * @example
 * throw new BadUserInputError("Invalid email format");
 * throw new BadUserInputError("Name cannot be empty", "name");
 */
export class BadUserInputError extends DomainError {
  constructor(
    message: string,
    field?: string,
    hint?: string,
    details?: Record<string, unknown>,
  ) {
    super(ErrorCategory.BAD_USER_INPUT, message, {
      ...(field !== undefined && { field }),
      ...(hint !== undefined && { hint }),
      ...details,
    });
  }
}

/**
 * Thrown when input validation fails based on business rules or schema constraints.
 *
 * Category: VALIDATION_FAILED (HTTP 400)
 *
 * @example
 * throw new ValidationError("email", "Must be a valid email address");
 */
export class ValidationError extends DomainError {
  constructor(
    field: string,
    reason: string,
    hint?: string,
    details?: Record<string, unknown>,
  ) {
    super(
      ErrorCategory.VALIDATION_FAILED,
      `Validation failed for ${field}: ${reason}`,
      {
        field,
        reason,
        ...(hint !== undefined && { hint }),
        ...details,
      },
    );
  }
}

/**
 * Which write a {@link NewLedgerErrorsError} refused: Beancount text, structured
 * entries (w0/m2), a source-slice edit or delete (w21/m1), or a move of
 * entries into another file (w1/m45). The ledger service names the slice
 * writes in `details.action`.
 */
export type NewLedgerErrorsWrite =
  | "text"
  | "entries"
  | "update"
  | "delete"
  | "move"
  | "files";

const NEW_LEDGER_ERRORS_WORDING: Record<
  NewLedgerErrorsWrite,
  {
    field: string;
    subject: string;
    valid: string;
    invalid: string;
    fix: string;
  }
> = {
  text: {
    field: "text",
    subject: "appending it",
    valid: "text is valid Beancount",
    invalid: "text itself is not valid Beancount",
    fix: "Fix the directives, or pass `allowInvalid: true` to record them anyway.",
  },
  entries: {
    field: "entries",
    subject: "adding these entries",
    valid: "entries are valid",
    invalid: "entries are not valid Beancount",
    fix: "Fix the entries, or pass `allowInvalid: true` to record them anyway.",
  },
  update: {
    field: "entry",
    subject: "this edit",
    valid: "edit is valid Beancount",
    invalid: "edit is not valid Beancount",
    fix: "Change the edit, or pass `allowInvalid: true` to commit it anyway.",
  },
  files: {
    field: "files",
    subject: "this file change",
    valid: "change is valid Beancount",
    invalid: "change leaves text that is not valid Beancount",
    fix: "Fix the file contents, or pass `allow_invalid: true` (REST: `allowInvalid`) to commit them anyway.",
  },
  delete: {
    field: "entry",
    subject: "this deletion",
    valid: "entry can be deleted",
    invalid: "deletion leaves text that is not valid Beancount",
    fix: "Fix what depends on the entry first, or pass `allowInvalid: true` to delete it anyway.",
  },
  move: {
    field: "entries",
    subject: "moving these entries",
    valid: "entries can be moved",
    invalid: "move leaves text that is not valid Beancount",
    fix: "Fix what the move would break first, or pass `allowInvalid: true` to move them anyway.",
  },
};

/**
 * A write that would add bean-check errors the ledger did not have, on any
 * write path ({@link NewLedgerErrorsWrite}). Each new error is named in the
 * reason and, for clients, in `newLedgerErrors` (`message (file:line); …`), as
 * UNBALANCED carries its `residual` — so an app shows what the write would
 * break without parsing the message.
 *
 * Category: VALIDATION_FAILED (HTTP 400)
 */
export class NewLedgerErrorsError extends ValidationError {
  constructor(
    private readonly write: NewLedgerErrorsWrite,
    private readonly count: number,
    private readonly newLedgerErrors: string,
    private readonly opts?: {
      hasParseError?: boolean;
      /** False for a write with no `allowInvalid` to pass (w1/202). */
      offersAllowInvalid?: boolean;
      /** What the errors themselves say to do, which comes first (w31-routine/802). */
      errorHint?: string;
    },
  ) {
    const { field, subject, valid, invalid, fix } =
      NEW_LEDGER_ERRORS_WORDING[write];
    // Every fix reads "Do X, or pass `allowInvalid: true` to …"; a write that
    // takes no such flag keeps only the first half.
    const remedy =
      opts?.offersAllowInvalid === false
        ? `${fix.split(", or pass")[0]}.`
        : fix;
    // A semantic-only breakage keeps "valid but would break the ledger";
    // when the text itself does not parse, saying so points the agent at
    // the lines instead of the ledger (w23-routine/093).
    const own = opts?.errorHint ? `${opts.errorHint}. ` : "";
    const hint = opts?.hasParseError
      ? `${own}The ${invalid} — the message names each new error. ${remedy}`
      : `${own}The ${valid} but would break the ledger — the message names each new error. ${remedy}`;
    super(
      field,
      `${subject} would introduce ${count} new bean-check error${count === 1 ? "" : "s"}: ${newLedgerErrors}`,
      hint,
      { newLedgerErrors },
    );
  }

  /** The same refusal for a write that offers no `allowInvalid` (w1/202). */
  withoutAllowInvalid(): NewLedgerErrorsError {
    return new NewLedgerErrorsError(
      this.write,
      this.count,
      this.newLedgerErrors,
      { ...this.opts, offersAllowInvalid: false },
    );
  }
}

/**
 * Thrown when an operation conflicts with the current state of the resource.
 *
 * Category: CONFLICT (HTTP 409)
 *
 * @example
 * throw new ConflictError("User", "Email already exists");
 */
export class ConflictError extends DomainError {
  constructor(
    resource: string,
    reason: string,
    metadata?: Record<string, unknown>,
  ) {
    super(ErrorCategory.CONFLICT, `${resource} conflict: ${reason}`, {
      ...metadata,
      resource,
      reason,
    });
  }
}

/**
 * Thrown when a client exceeds the rate limit for a particular operation.
 *
 * Category: RATE_LIMITED (HTTP 429)
 *
 * @example
 * throw new RateLimitedError(60);
 * throw new RateLimitedError(120, "Too many login attempts");
 * throw new RateLimitedError(undefined, "Monthly quota reached", { tier });
 */
export class RateLimitedError extends DomainError {
  constructor(
    retryAfter?: number,
    message = "Too many requests. Please try again later.",
    metadata?: Record<string, unknown>,
  ) {
    super(ErrorCategory.RATE_LIMITED, message, {
      ...(retryAfter !== undefined && { retryAfter }),
      ...metadata,
    });
  }
}

/**
 * Thrown when an unexpected internal server error occurs.
 *
 * Category: INTERNAL_SERVER_ERROR (HTTP 500)
 *
 * @example
 * throw new InternalServerError();
 * throw new InternalServerError("Database connection failed");
 */
export class InternalServerError extends DomainError {
  constructor(
    message = "Internal server error",
    originalError?: Error,
    httpStatusHint?: number,
  ) {
    super(
      ErrorCategory.INTERNAL_SERVER_ERROR,
      message,
      originalError ? { originalMessage: originalError.message } : undefined,
      httpStatusHint,
    );
  }
}

/**
 * Thrown when a required external service is temporarily unavailable.
 *
 * Category: SERVICE_UNAVAILABLE (HTTP 503)
 *
 * @example
 * throw new ServiceUnavailableError("Database");
 * throw new ServiceUnavailableError("Ledger API", 30);
 * throw new ServiceUnavailableError("Ledger API", undefined, "…what to do next");
 */
export class ServiceUnavailableError extends DomainError {
  constructor(
    service: string,
    retryAfter?: number,
    hint?: string,
    /** The service never saw the request, so a write sent to it did nothing. */
    readonly notSent = false,
    details?: Record<string, unknown>,
  ) {
    super(
      ErrorCategory.SERVICE_UNAVAILABLE,
      `${service} is temporarily unavailable`,
      {
        service,
        ...(retryAfter ? { retryAfter } : {}),
        ...(hint ? { hint } : {}),
        ...details,
      },
    );
  }
}

/**
 * A write that was sent and got no answer: it may have been made, or may be
 * yet (w31-routine/791).
 *
 * It stays a SERVICE_UNAVAILABLE, which the dashboard and the app read as "may
 * have been saved". `reasonCode` is what tells it from an outage that wrote
 * nothing, on every surface, and a client that does not know it loses nothing.
 * Only the operation knows whether sending it again is safe, so each says so
 * with {@link withHint}.
 *
 * Category: SERVICE_UNAVAILABLE (HTTP 503), with `reasonCode: "WRITE_UNCONFIRMED"`.
 */
export class UnconfirmedWriteError extends ServiceUnavailableError {
  constructor(
    private readonly service: string,
    hint = "No answer came back, so this write may have been made, or may still be made. Read what it changes before sending it again.",
  ) {
    super(service, undefined, hint, false, { reasonCode: "WRITE_UNCONFIRMED" });
    this.message = `${service} did not confirm this write; it may have been made`;
  }

  /** The same, with what to do about this write. */
  withHint(hint: string): UnconfirmedWriteError {
    return new UnconfirmedWriteError(this.service, hint);
  }
}

/**
 * Whose plan set a limit (ADR 001 D13), so a client offers a purchase only to
 * someone it would help: the requester's own plan, or that of the ledger's
 * owner, which a collaborator cannot raise. The ledger service cannot tell who
 * asked, so a client compares the ledger's owner with the signed-in user.
 *
 * A limit without one is not a plan limit, such as a repository's size, and
 * no purchase lifts it.
 */
export type LimitOwner = "REQUESTER" | "LEDGER_OWNER";

/**
 * Which AI quota refused a model request (w3-routine/m52): the account's own monthly
 * entitlement, or the hosted service's shared provider capacity, which is not
 * the account's quota and which a refused request does not consume.
 */
export type QuotaScope = "account_monthly" | "shared_service";

/**
 * Thrown when a user reaches a resource limit.
 *
 * Category: RESOURCE_LIMIT_REACHED (HTTP 403)
 *
 * @example
 * throw new ResourceLimitReachedError("Ledger", 5, 5, undefined, {
 *   limitOwner: "REQUESTER",
 * });
 */
export class ResourceLimitReachedError extends DomainError {
  constructor(
    resource: string,
    limit: number,
    current: number,
    /**
     * Replaces the generic sentence when the service that refused already said
     * something better. The directive limit does: its message names deleting
     * entries as the way back under, which is what the git proxy's refusal
     * sends people here to do (ADR 0005 / w1/m17 t007). Rebuilding the text
     * from the numbers would drop that and leave upgrading as the only visible
     * option.
     */
    message?: string,
    /** For a plan limit: whose plan set it, and its tier when known here. */
    plan?: { limitOwner: LimitOwner; tier?: string },
  ) {
    super(
      ErrorCategory.RESOURCE_LIMIT_REACHED,
      message ??
        `${resource} limit reached. Maximum: ${limit}, Current: ${current}.`,
      { resource, limit, current, ...plan },
    );
  }
}

/**
 * Thrown when an operation is not allowed due to business rules or current state.
 *
 * Category: OPERATION_NOT_ALLOWED (HTTP 403)
 *
 * @example
 * throw new OperationNotAllowedError("delete", "Cannot delete default ledger");
 */
export class OperationNotAllowedError extends DomainError {
  constructor(operation: string, reason: string, hint?: string) {
    super(
      ErrorCategory.OPERATION_NOT_ALLOWED,
      `Operation '${operation}' not allowed: ${reason}`,
      { operation, reason, ...(hint !== undefined && { hint }) },
    );
  }
}

/**
 * Thrown when a feature requires a premium subscription but user is on free tier.
 *
 * Category: PREMIUM_REQUIRED (HTTP 402)
 *
 * @example
 * throw new PremiumRequiredError();
 * throw new PremiumRequiredError("AI categorization");
 */
export class PremiumRequiredError extends DomainError {
  constructor(feature?: string, customMessage?: string) {
    const message =
      customMessage ||
      (feature
        ? `Premium subscription required to access ${feature}`
        : "Premium subscription required");
    super(
      ErrorCategory.PREMIUM_REQUIRED,
      message,
      feature ? { feature } : undefined,
    );
  }
}

/**
 * Thrown when a Stripe plan action is refused because a store subscription
 * will renew: an account has one renewing source (ADR 001 D5).
 *
 * Category: BILLED_BY_STORE (HTTP 409). `provider` lets a client name the
 * store and say where the plan is managed.
 *
 * @example
 * throw new BilledByStoreError("APP_STORE", "the App Store");
 */
export class BilledByStoreError extends DomainError {
  constructor(provider: string, storeName: string) {
    super(
      ErrorCategory.BILLED_BY_STORE,
      `This plan is billed through ${storeName}, so it is managed there.`,
      { provider },
    );
  }
}

/**
 * Thrown when a store purchase belongs to another Beancount account (ADR 001
 * D9). A purchase never moves between accounts; `ownerEmail` is the owning
 * account's masked email, so the person can tell which of their accounts
 * holds the plan.
 *
 * Category: CONFLICT (HTTP 409), with `reason: "PURCHASE_OWNED_ELSEWHERE"`.
 *
 * @example
 * throw new StorePurchaseOwnedElsewhereError("APP_STORE", "a***@e***.com");
 */
export class StorePurchaseOwnedElsewhereError extends DomainError {
  constructor(provider: string, ownerEmail: string | null) {
    super(
      ErrorCategory.CONFLICT,
      ownerEmail
        ? `This purchase belongs to another Beancount account, ${ownerEmail}.`
        : "This purchase belongs to another Beancount account.",
      {
        reason: "PURCHASE_OWNED_ELSEWHERE",
        provider,
        ownerEmail,
        hint: "Sign in to the account that owns the purchase to use its plan, or write to support@beancount.io.",
      },
    );
  }
}

/**
 * A transaction whose residual is outside the ledger's tolerance (w2/m26).
 *
 * Category: UNBALANCED (HTTP 400). The residual names the offending amounts
 * (`"5 USD"`, `"0.003 EUR, 1 JPY"`) and the hint tells the agent the two ways
 * forward — fix the postings or record the imbalance deliberately.
 *
 * @example
 * throw new UnbalancedTransactionError("entry 0: Transaction does not balance: residual 5 USD", "5 USD");
 */
export class UnbalancedTransactionError extends DomainError {
  constructor(
    message: string,
    private readonly residual: string,
    private readonly entry?: number,
    /** False for a write with no `allowInvalid` to pass (w1/202). */
    offersAllowInvalid = true,
  ) {
    super(ErrorCategory.UNBALANCED, message, {
      residual,
      ...(entry !== undefined && { entry }),
      hint: offersAllowInvalid
        ? `residual ${residual}; add a posting or pass allowInvalid: true`
        : `residual ${residual}; add the missing posting or elide one amount`,
    });
  }

  /** The same refusal for a write that offers no `allowInvalid` (w1/202). */
  withoutAllowInvalid(): UnbalancedTransactionError {
    return new UnbalancedTransactionError(
      this.message,
      this.residual,
      this.entry,
      false,
    );
  }
}

/**
 * A refusal as a write with no `allowInvalid` flag must word it (w1/202).
 *
 * The ledger's UNBALANCED and new-error refusals tell the caller to pass
 * `allowInvalid: true`, which the receipt insert, the bank import and the
 * legacy `addEntries` do not accept: following the hint was refused as an
 * unknown key. Those writes rethrow through here; anything else passes
 * through unchanged.
 */
export function withoutAllowInvalidOffer(error: unknown): unknown {
  return error instanceof UnbalancedTransactionError ||
    error instanceof NewLedgerErrorsError
    ? error.withoutAllowInvalid()
    : error;
}

/**
 * The deployment is missing configuration an operation needs (w2/m26) —
 * object storage for asset uploads, downloads, and receipt parsing when no
 * bucket or credentials are set, or an LLM provider key for AI features.
 *
 * Category: CONFIGURATION_ERROR (HTTP 503, never retried: nothing about the
 * request or a later attempt fixes it). The message names the missing
 * capability; the hint names the env variables that provide it, so an agent
 * can tell the operator exactly what to set instead of pasting SDK internals.
 *
 * @example
 * throw new ConfigurationError(
 *   "Object storage is not configured on this deployment",
 *   "Set TEMP_ASSETS_AWS_S3_BUCKET, TEMP_ASSETS_AWS_S3_ACCESS_KEY_ID, and TEMP_ASSETS_AWS_S3_SECRET_ACCESS_KEY (see .env.example)",
 * );
 */
export class ConfigurationError extends DomainError {
  constructor(message: string, hint?: string) {
    super(
      ErrorCategory.CONFIGURATION_ERROR,
      message,
      hint ? { hint } : undefined,
    );
  }
}
