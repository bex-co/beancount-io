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

const HTTP_MONTHS: Readonly<Record<string, number>> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

// RFC 9110 §5.6.7 HTTP-date formats (IMF-fixdate, obsolete RFC 850, asctime).
const IMF_FIXDATE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const RFC850_DATE =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const ASCTIME_DATE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) ( \d|\d{2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;

function parseHttpDateMs(value: string, nowMs: number): number | undefined {
  let dayStr: string;
  let monStr: string;
  let year: number;
  let hourStr: string;
  let minStr: string;
  let secStr: string;

  const imf = IMF_FIXDATE.exec(value);
  if (imf) {
    [, dayStr, monStr, , hourStr, minStr, secStr] = imf;
    year = Number(imf[3]);
  } else {
    const rfc850 = RFC850_DATE.exec(value);
    if (rfc850) {
      [, dayStr, monStr, , hourStr, minStr, secStr] = rfc850;
      const twoDigit = Number(rfc850[3]);
      const currentYear = new Date(nowMs).getUTCFullYear();
      const century = Math.floor(currentYear / 100) * 100;
      year = century + twoDigit;
      if (year - currentYear > 50) year -= 100;
      else if (currentYear - year > 50) year += 100;
    } else {
      const asctime = ASCTIME_DATE.exec(value);
      if (!asctime) return undefined;
      [, monStr, dayStr, hourStr, minStr, secStr] = asctime;
      year = Number(asctime[6]);
    }
  }

  const month = HTTP_MONTHS[monStr];
  if (month === undefined) return undefined;
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minStr);
  const second = Number(secStr);
  if (hour > 23 || minute > 59 || second > 59) return undefined;

  const ms = Date.UTC(year, month, day, hour, minute, second);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return ms;
}

/**
 * Parse an RFC 9110 §10.2.3 `Retry-After` header (positive delta-seconds or a
 * future HTTP-date) into positive integer seconds; returns `undefined` for
 * absent, non-positive, elapsed, or malformed values.
 */
function parseRetryAfter(
  header: string | null | undefined,
  nowMs = Date.now(),
): number | undefined {
  if (typeof header !== "string") return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
  }

  const targetMs = parseHttpDateMs(trimmed, nowMs);
  if (targetMs === undefined || targetMs <= nowMs) return undefined;
  const seconds = Math.ceil((targetMs - nowMs) / 1000);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
}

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
    /** Positive integer seconds from the upstream `Retry-After` header, when valid. */
    public readonly retryAfter?: number,
    /** No connection was made, so the ledger never saw the request. */
    public readonly notSent = false,
    /** The request asked for a change ({@link asksForChange}). */
    public readonly write = false,
  ) {
    super(message);
    this.name = "FavaApiError";
  }

  /**
   * Whether the change it asked for may have been made, or may be yet: the
   * request went out, and nothing came back that says otherwise. A 5xx says
   * nothing, whether the ledger service or a proxy before it answered: the
   * service sends one for a commit whose outcome it does not know, and its
   * other ones look the same (w31-routine/791).
   */
  get mayHaveLanded(): boolean {
    return (
      this.write &&
      !this.notSent &&
      (this.status === undefined || this.status >= 500)
    );
  }
}

/**
 * The ledger service's routes that take a body and change no ledger: reports,
 * with the refresh of prices, which fills a cache, BQL, and a read of several
 * files.
 */
const ASKS_WITH_BODY = /^\/(?:reports|shell)\/|\/files-content$/;

/** Whether a request changes something when it succeeds. A preview does not. */
function asksForChange({
  method = "GET",
  path,
  body,
}: FullRequestParams): boolean {
  if (method === "GET" || method === "HEAD") return false;
  if (ASKS_WITH_BODY.test(path)) return false;
  return (body as { dryRun?: unknown } | null | undefined)?.dryRun !== true;
}

/**
 * Whether `fetch` failed while it was still connecting. Every other failure
 * without a response leaves open what the ledger did with the request. A host
 * with several addresses fails with one error for each.
 */
function connectionNeverMade(error: unknown): boolean {
  const cause = (error as { cause?: unknown } | null | undefined)?.cause as
    | { errors?: unknown[] }
    | undefined;
  const failures = cause?.errors?.length ? cause.errors : [cause];
  return failures.every((failure) => {
    const { code, syscall } = (failure ?? {}) as {
      code?: unknown;
      syscall?: unknown;
    };
    return (
      code === "UND_ERR_CONNECT_TIMEOUT" ||
      syscall === "connect" ||
      syscall === "getaddrinfo"
    );
  });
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
      const write = asksForChange(params);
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
        // The answer broke off after its status, so nobody can say what it
        // was. Left alone it read as a success without data.
        if (response.error) throw response.error;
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
            undefined,
            false,
            write,
          );
        }

        const response = e as HttpResponse<unknown, ErrorResponse>;
        const err = response.error as ErrorResponse;
        const retryAfter = parseRetryAfter(
          typeof response?.headers?.get === "function"
            ? response.headers.get("retry-after")
            : null,
        );
        favaLogger.error("[Fava API] failed", {
          method,
          path,
          error: err?.error,
        });
        throw new FavaApiError(
          err?.error ?? "Unknown API error",
          response.status,
          err,
          false,
          retryAfter,
          connectionNeverMade(e),
          write,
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
