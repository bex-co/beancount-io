import type { ILogger } from "@/shared/logger";
import { ZodError } from "zod";
import {
  DomainError,
  ErrorCategory,
  UnconfirmedWriteError,
} from "@/shared/errors";
import type { ToolError } from "../tools/types";

/**
 * Shared error-handling wrapper for AI-agent tool `execute` functions.
 *
 * `execute()` does one of two things: return the success **payload** `T`, or
 * **throw**. `runToolSafely` owns the encapsulation, guaranteeing the result is
 * always `{ ok: true, result }` on a returned value, or `{ ok: false, error }`
 * on a thrown one (logged at `level`, message run through `formatError`).
 *
 * A failure also carries the thrown error's category, hint, and retry-after
 * (w2/m28:t003). This boundary is the last place the error's *class* exists —
 * after it, the failure is a value — and the MCP surface needs a machine code
 * and a next step, not just prose. The fields are additive: the chat surfaces
 * that read `error` alone are unaffected.
 *
 * A `ZodError` is a tool's own strict parse refusing the arguments it was
 * called with, so it is the caller's to fix: it carries `BAD_USER_INPUT` and
 * names the argument, rather than travelling uncoded — which the MCP boundary
 * reads as a server fault — with the whole issue array as its message
 * (w5/024).
 */
export async function runToolSafely<T>({
  execute,
  logger,
  message,
  context,
  level = "warn",
  formatError,
}: {
  execute: () => Promise<T>;
  logger: ILogger;
  message: string;
  context?: Record<string, unknown>;
  level?: "warn" | "error";
  formatError?: (msg: string) => string;
}): Promise<{ ok: true; result: T } | ToolError> {
  try {
    return { ok: true, result: await execute() };
  } catch (err) {
    const invalidInput = err instanceof ZodError;
    const msg = invalidInput
      ? describeZodIssues(err)
      : err instanceof Error
        ? err.message
        : String(err);
    logger[level](message, { ...context, error: msg });
    const metadata = err instanceof DomainError ? err.metadata : undefined;
    // `formatError` says that the write failed, which nobody knows of this one.
    const plain = !formatError || err instanceof UnconfirmedWriteError;
    return {
      ok: false,
      error: plain ? msg : formatError(msg),
      ...(err instanceof DomainError && { errorCode: err.category }),
      ...(invalidInput && { errorCode: ErrorCategory.BAD_USER_INPUT }),
      ...(typeof metadata?.hint === "string" && { errorHint: metadata.hint }),
      ...carrierFields(metadata),
    };
  }
}

/**
 * The facts a refusal carries past its code, message and hint, whichever way
 * it reaches the client. An allowlist, because the rest of a domain error's
 * metadata, such as a plan's tier, stays off MCP (ADR 019). `reasonCode` and
 * `requestInProgress` tell one CONFLICT from another, as REST and GraphQL
 * already could (w31-routine/391). `possibleDuplicates` names the entries that
 * staged bank rows look like (w31-routine/779).
 */
export function carrierFields(source: Record<string, unknown> | undefined) {
  const {
    retryAfter,
    newLedgerErrors,
    limitOwner,
    reasonCode,
    requestInProgress,
    possibleDuplicates,
  } = source ?? {};
  return {
    ...(typeof retryAfter === "number" && { retryAfter }),
    ...(typeof newLedgerErrors === "string" && { newLedgerErrors }),
    ...(typeof limitOwner === "string" && { limitOwner }),
    ...(typeof reasonCode === "string" && { reasonCode }),
    ...(typeof requestInProgress === "boolean" && { requestInProgress }),
    ...(Array.isArray(possibleDuplicates) && { possibleDuplicates }),
  };
}

/** Which argument is wrong and why, without the issue array around it. */
function describeZodIssues(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");
}
