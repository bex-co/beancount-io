import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Request context that is automatically propagated through async operations.
 * This context is available throughout the entire request lifecycle.
 */
export interface RequestContext {
  /**
   * Unique identifier for the request (correlation ID)
   * Used to trace logs across the entire request flow
   */
  requestId: string;

  /**
   * Authenticated user ID if the request is authenticated
   */
  userId?: string;

  /**
   * Stable transport operation ID for logs and audit events. This is
   * observability metadata, never an authorization input.
   */
  operationId?: string;

  /**
   * The caller's own credential, relayed to the ledger service so it can reach
   * beancount.io's login-gated price routes on their behalf (ADR 016 §7).
   * Set by `resolveIdentity` only once the credential has resolved to a caller,
   * so one that is expired, revoked or unknown is never relayed.
   *
   * A live secret. It is not in the logger's `LOGGABLE_CONTEXT_KEYS`, and must
   * not be added there.
   */
  sessionToken?: string;

  /**
   * Why the credential this request sent resolved no identity (w23-routine/070), for
   * a refusal raised below the transport: a public-capable read refusing its
   * anonymous principal on a private ledger (w31-routine/025). Set by the surface that
   * resolved the identity. Response text only, never an authorization input.
   */
  credentialRejection?: string;

  /**
   * Additional contextual data that can be added during request processing
   */
  [key: string]: unknown;
}

/**
 * AsyncLocalStorage instance for storing request context.
 * This allows context to be implicitly available throughout the async call chain
 * without explicitly passing it through function parameters.
 *
 * @example
 * ```typescript
 * // Set context (typically in middleware)
 * await asyncContext.run({ requestId: "abc-123" }, async () => {
 *   await handleRequest();
 * });
 *
 * // Get context anywhere in the call chain
 * const context = asyncContext.getStore();
 * console.log(context?.requestId); // "abc-123"
 * ```
 */
export const asyncContext = new AsyncLocalStorage<RequestContext>();

/**
 * Get the current request context from AsyncLocalStorage.
 * Returns undefined if called outside of an async context.
 *
 * @returns The current request context or undefined
 */
export function getRequestContext(): RequestContext | undefined {
  return asyncContext.getStore();
}

/**
 * Get the current request ID from the async context.
 * Returns undefined if no context is active.
 *
 * @returns The current request ID or undefined
 */
export function getRequestId(): string | undefined {
  return asyncContext.getStore()?.requestId;
}

/**
 * Get the current user ID from the async context.
 * Returns undefined if no user is authenticated or no context is active.
 *
 * @returns The current user ID or undefined
 */
export function getUserId(): string | undefined {
  return asyncContext.getStore()?.userId;
}

/** Get the operation currently executing within this request, if any. */
export function getOperationId(): string | undefined {
  return asyncContext.getStore()?.operationId;
}

/** Why this request's credential was refused, if it sent one that was. */
export function getCredentialRejection(): string | undefined {
  return asyncContext.getStore()?.credentialRejection;
}

/**
 * Run one transport operation in an isolated child context.
 *
 * GraphQL root fields and MCP batch entries may execute concurrently inside
 * one request. Cloning the parent store prevents one operation ID from
 * overwriting a sibling's. Outside a request context (for example, a direct
 * service call in a job or unit test), the callback runs unchanged and callers
 * can fall back to their canonical domain action.
 */
export function runWithOperationId<T>(
  operationId: string,
  callback: () => T,
): T {
  const current = asyncContext.getStore();
  if (!current) return callback();
  return asyncContext.run({ ...current, operationId }, callback);
}

/**
 * Update the current request context with additional data.
 * This merges the new data with the existing context.
 *
 * @param data - Additional data to merge into the context
 *
 * @example
 * ```typescript
 * // Add user ID after authentication
 * updateRequestContext({ userId: "user-123" });
 *
 * // Add custom tracking data
 * updateRequestContext({ operation: "graphql-query" });
 * ```
 */
export function updateRequestContext(data: Partial<RequestContext>): void {
  const current = asyncContext.getStore();
  if (current) {
    Object.assign(current, data);
  }
}
