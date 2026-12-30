/**
 * What a log line may say about a failed call to another service (w2/m2/008).
 *
 * An axios error, which the Plaid SDK rejects with, carries the exchange it
 * failed in: `config` holds the request's headers (Plaid's client id and
 * secret) and its body (an Item's access token), `request` the raw request
 * with those headers, and `response` the reply with the config again. Inside a
 * log line's meta, winston's JSON format writes the config (through
 * `AxiosError.toJSON`); passed as the meta itself, it writes every field.
 * A storage error repeats what S3 answered, which for a refused signature is
 * the access key id and the request that was signed.
 *
 * The summary keeps what diagnoses a failure: the error's name and code, the
 * method and the URL without its query, the HTTP status, the provider's error
 * type, code and request id, and a bounded message with no URL query. It
 * reads fields by name, so any error can be summarised: one that is not an
 * HTTP error keeps its name, code, status and message, and its `cause` is
 * summarised the same way. A failed query keeps its statement without the
 * values bound to it, and a Postgres error the constraint, table and column it
 * names.
 */
import { cutChars } from "./errors/bound-echoes";
import {
  isPostgresError,
  isQueryError,
  postgresMessage,
  withoutBoundValues,
} from "./query-error";

export interface HttpErrorSummary {
  name: string;
  message: string;
  /** A library or system code (`ERR_BAD_REQUEST`, `ECONNREFUSED`), or a domain error's category. */
  code?: string;
  method?: string;
  /** The URL called, without its query string or fragment. */
  url?: string;
  status?: number;
  /** The provider's error type and code from its error body: Plaid's `error_type` and `error_code`. */
  errorType?: string;
  errorCode?: string;
  /** The provider's id for the request, for its support. */
  requestId?: string;
  /** What a Postgres error names. */
  constraint?: string;
  table?: string;
  column?: string;
  cause?: HttpErrorSummary;
}

const MESSAGE_MAX = 500;
/** How many `cause` links are followed. */
const MAX_DEPTH = 3;
/** How many call sites {@link stackFrames} keeps. */
const FRAMES_MAX = 15;
/** An identifier-shaped value: a code, a request id. */
const TOKEN = /^[\w.:-]{1,128}$/;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function token(value: unknown): string | undefined {
  return typeof value === "string" && TOKEN.test(value) ? value : undefined;
}

/**
 * A message with each URL's credentials, query and fragment and a failed
 * query's values removed, cut at {@link MESSAGE_MAX}.
 */
function safeMessage(message: string): string {
  const text = withoutBoundValues(message)
    .replace(/\b([a-z][a-z\d+.-]*:\/\/)[^\s/?#"'<>@]*@/gi, "$1")
    .replace(/\b([a-z][a-z\d+.-]*:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, "$1");
  return cutChars(text, MESSAGE_MAX);
}

/**
 * The origin and path of the URL a request config names, a relative `url`
 * joined to `baseURL` as axios joins them.
 */
function requestUrl(config: Record<string, unknown>): string | undefined {
  if (typeof config.url !== "string") return undefined;
  const joined =
    typeof config.baseURL === "string" &&
    !/^([a-z][a-z\d+.-]*:)?\/\//i.test(config.url)
      ? `${config.baseURL.replace(/\/?\/$/, "")}/${config.url.replace(/^\/+/, "")}`
      : config.url;
  try {
    const parsed = new URL(joined);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return safeMessage(joined.replace(/[?#][\s\S]*$/, ""));
  }
}

function summarize(error: unknown, depth: number): HttpErrorSummary {
  const fields = record(error);
  if (!fields) {
    return { name: typeof error, message: safeMessage(String(error)) };
  }

  const postgres = isPostgresError(fields);
  const message = typeof fields.message === "string" ? fields.message : "";
  const summary: HttpErrorSummary = {
    name: typeof fields.name === "string" ? fields.name : "Object",
    message: safeMessage(
      postgres ? postgresMessage(fields.code, message) : message,
    ),
  };
  const code = token(fields.code) ?? token(fields.category);
  if (code) summary.code = code;

  const config = record(fields.config);
  if (config) {
    const method = token(config.method);
    if (method) summary.method = method.toUpperCase();
    const url = requestUrl(config);
    if (url) summary.url = url;
  }

  const response = record(fields.response);
  // The AWS SDK keeps the answer's status and request id here.
  const metadata = record(fields.$metadata);
  const status = [
    fields.status,
    response?.status,
    fields.statusCode,
    metadata?.httpStatusCode,
  ].find((value) => typeof value === "number");
  if (typeof status === "number") summary.status = status;

  const body = record(response?.data);
  const errorType = token(body?.error_type);
  if (errorType) summary.errorType = errorType;
  const errorCode = token(body?.error_code);
  if (errorCode) summary.errorCode = errorCode;
  const requestId = token(body?.request_id) ?? token(metadata?.requestId);
  if (requestId) summary.requestId = requestId;

  if (postgres) {
    for (const key of ["constraint", "table", "column"] as const) {
      const name = token(fields[key]);
      if (name) summary[key] = name;
    }
  }

  if (depth < MAX_DEPTH && fields.cause !== undefined && fields.cause !== null)
    summary.cause = summarize(fields.cause, depth + 1);
  return summary;
}

/**
 * The loggable summary of a failed outbound HTTP call, or of any error that
 * may be one or wrap one in its `cause`. Log this, never the error itself.
 */
export function summarizeHttpError(error: unknown): HttpErrorSummary {
  return summarize(error, 0);
}

/**
 * The summary of `error`'s cause when a failed query is behind it, for a line
 * that already writes the error's own message: the database's error, or for an
 * error that wraps the query's, the statement and then the database's error.
 * Undefined for any other failure.
 */
export function queryFailureCause(
  error: unknown,
): HttpErrorSummary | undefined {
  let link = record(error);
  for (let depth = 0; link && depth <= MAX_DEPTH; depth++) {
    if (isQueryError(link) || isPostgresError(link))
      return summarizeHttpError(error).cause;
    link = record(link.cause);
  }
  return undefined;
}

/**
 * Where an error was thrown: its stack's call sites, without the first line,
 * which repeats the message unbounded.
 */
export function stackFrames(error: unknown): string | undefined {
  const stack = record(error)?.stack;
  if (typeof stack !== "string") return undefined;
  const frames = withoutBoundValues(stack)
    .split("\n")
    .filter((line) => /^\s+at /.test(line));
  return frames.length > 0 ? frames.slice(0, FRAMES_MAX).join("\n") : undefined;
}
