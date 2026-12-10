import {
  Api,
  FullRequestParams,
  HttpResponse,
  ErrorResponse,
  QueryParamsType,
} from "./Api";
import { logger } from "@/shared/logger";
import { forwardedContextHeaders } from "./forwarded-context";

const favaLogger = logger.child({ module: "fava-api-client" });

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Thrown when a Fava API request fails with a non-2xx response. Carries the
 * full parsed error body (`status`/`body`) so callers can recognize
 * structured error codes (e.g. ledger-service's `directive_limit_exceeded`)
 * instead of only having the flattened message string.
 */
export class FavaApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly body?: ErrorResponse,
    /** The request outlived its deadline; the ledger may still have acted on it. */
    public readonly timedOut = false,
  ) {
    super(message);
    this.name = "FavaApiError";
  }
}

/**
 * Add the forwarded-context envelope to one request's headers.
 *
 * Applied per request rather than in `baseApiParams`, because a client may
 * outlive the request that built it (the anonymous client is process-wide) and
 * the envelope describes the request in flight, not the client. A caller's own
 * header of the same name wins, and header shapes this codebase never produces
 * (`Headers`, `[key, value][]`) are passed through untouched rather than
 * normalized, so no existing call site changes.
 */
function withForwardedContext(headers: HeadersInit | undefined): HeadersInit {
  if (headers instanceof Headers || Array.isArray(headers)) return headers;
  return { ...forwardedContextHeaders(), ...(headers ?? {}) };
}

export class ApiClient extends Api<unknown> {
  private readonly timeoutMs: number;
  private readonly originalRequest: <T = unknown, E = unknown>(
    params: FullRequestParams,
  ) => Promise<HttpResponse<T, E>>;

  constructor(
    options?: ConstructorParameters<typeof Api<unknown>>[0] & {
      timeoutMs?: number;
      /**
       * Called after a request that is not a read succeeds. The ledger service
       * commits to Gitea for every such call, so this is where a write is seen
       * without the caller having to announce it.
       */
      onWrite?: () => void;
    },
  ) {
    const {
      timeoutMs = DEFAULT_TIMEOUT_MS,
      onWrite,
      ...config
    } = options ?? {};
    super(config);
    this.timeoutMs = timeoutMs;
    this.originalRequest = this.request.bind(this);

    this.request = async <T = unknown, E = unknown>(
      params: FullRequestParams,
    ): Promise<HttpResponse<T, E>> => {
      const { path, method = "GET", signal: callerSignal } = params;
      const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
      const signal = callerSignal
        ? AbortSignal.any([callerSignal, timeoutSignal])
        : timeoutSignal;

      try {
        const response = await this.originalRequest<T, E>({
          ...params,
          headers: withForwardedContext(params.headers),
          signal,
        });
        if (onWrite && method !== "GET" && method !== "HEAD") {
          try {
            onWrite();
          } catch (err) {
            favaLogger.warn("onWrite hook failed", { err: String(err) });
          }
        }
        return response;
      } catch (e: unknown) {
        // By name, not `instanceof Error`: the abort reason is a DOMException,
        // which is not an `Error` of every realm that can throw it.
        if ((e as { name?: unknown } | null)?.name === "TimeoutError") {
          favaLogger.warn("Request timed out", {
            method,
            path,
            timeoutMs: this.timeoutMs,
          });
          throw new FavaApiError(
            "Fava API request timed out",
            504,
            undefined,
            true,
          );
        }

        const response = e as HttpResponse<unknown, ErrorResponse>;
        const err = response.error as ErrorResponse;
        favaLogger.error("[Fava API] failed", {
          method,
          path,
          error: err?.error,
        });
        throw new FavaApiError(
          err?.error ?? "Unknown API error",
          response.status,
          err,
        );
      }
    };
  }

  /**
   * Leave a `null` query value out, as the generated client already leaves out
   * an `undefined` one. GraphQL hands an explicit `null` argument through as
   * `null`, and the generated `toQueryString` would send it as the string
   * `"null"`: the ledger service read `?after=null` as a cursor named "null",
   * and any stricter integer parser there would refuse a value no caller sent.
   */
  protected override toQueryString(rawQuery?: QueryParamsType): string {
    if (!rawQuery) return super.toQueryString(rawQuery);
    return super.toQueryString(
      Object.fromEntries(
        Object.entries(rawQuery).filter(([, value]) => value !== null),
      ),
    );
  }
}
