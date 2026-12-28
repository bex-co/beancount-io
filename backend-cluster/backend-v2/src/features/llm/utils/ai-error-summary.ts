/**
 * What a log line may say about a failed AI call (w2/m2/007).
 *
 * An AI SDK error carries the exchange it failed in: an `APICallError` holds
 * the request it sent (`requestBodyValues`, the whole prompt: statement text,
 * chat messages, the signed URLs of uploads), the provider's raw
 * `responseBody` and the URL it called; a `RetryError` holds every such error;
 * a `TypeValidationError` or `JSONParseError` quotes the model's output in its
 * message. Logged as an object, winston's JSON format writes all of it.
 *
 * The summary keeps what diagnoses a failure: the error's name, the HTTP
 * status, the provider's error code and request id, whether it is retryable,
 * the model, and a bounded message with no quoted payload and no URL query.
 * It reads fields by name rather than by class, so a wrapped or plain-object
 * error is summarised the same way.
 */
import { cutChars } from "@/shared/errors";

export interface AiErrorSummary {
  name: string;
  message: string;
  statusCode?: number;
  /** The provider's error code or type (`overloaded_error`), or a system code (`ECONNRESET`). */
  code?: string;
  isRetryable?: boolean;
  /** The URL called, without its query string or fragment. */
  url?: string;
  /** The model the failed request named. */
  model?: string;
  /** The provider's id for the request, for its support. */
  requestId?: string;
  finishReason?: string;
  /** A `RetryError`'s: why it stopped, after how many attempts, and the last failure. */
  reason?: string;
  attempts?: number;
  lastError?: AiErrorSummary;
  cause?: AiErrorSummary;
}

const MESSAGE_MAX = 500;
/** How many `cause`/`lastError` links are followed. */
const MAX_DEPTH = 3;
/** An identifier-shaped value: a code, a request id, a finish reason. */
const TOKEN = /^[\w.:-]{1,128}$/;

/**
 * A message without what it quotes from a request or response:
 * - an AI SDK message quoting a value (`…: Value: {…}`, `…: Text: …`,
 *   `Invalid response data: {…}`) ends before the value;
 * - `JSON.parse`'s quoted snippet of the text it rejected is dropped;
 * - a URL keeps its origin and path; its query (a presigned URL's signature)
 *   and fragment go, and a `data:` URL keeps only its scheme;
 * - the rest is cut at {@link MESSAGE_MAX} characters.
 */
function safeMessage(message: string): string {
  const text = message
    .replace(/:\s(?:Value|Text):\s[\s\S]*$/, "")
    .replace(/(Invalid response data):[\s\S]*$/, "$1")
    .replace(
      /(?:\.\.\.)?"[\s\S]*?"(?:\.\.\.)? is not valid JSON/g,
      '"…" is not valid JSON',
    )
    .replace(/\b([a-z][a-z\d+.-]*:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, "$1")
    .replace(/\bdata:[\w.+-]+\/[\w.+-]+[;,][^\s"'<>]*/gi, "data:…");
  return cutChars(text, MESSAGE_MAX);
}

function withoutQuery(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "data:"
      ? "data:…"
      : `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return safeMessage(url);
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function token(value: unknown): string | undefined {
  return typeof value === "string" && TOKEN.test(value) ? value : undefined;
}

/**
 * The provider's code from its parsed error body: OpenAI's `error.code` or
 * `error.type`, Anthropic's `error.type`; never the body's prose.
 */
function providerCode(data: unknown): string | undefined {
  const body = record(data);
  const nested = record(body?.error);
  return (
    token(nested?.code) ??
    token(nested?.type) ??
    token(body?.code) ??
    token(body?.type)
  );
}

function summarize(error: unknown, depth: number): AiErrorSummary {
  const fields = record(error);
  if (!fields) {
    return { name: typeof error, message: safeMessage(String(error)) };
  }

  const summary: AiErrorSummary = {
    name: typeof fields.name === "string" ? fields.name : "Object",
    message: safeMessage(
      typeof fields.message === "string" ? fields.message : "",
    ),
  };
  if (typeof fields.statusCode === "number")
    summary.statusCode = fields.statusCode;
  const code =
    token(fields.code) ?? providerCode(fields.data) ?? token(fields.type);
  if (code) summary.code = code;
  if (typeof fields.isRetryable === "boolean")
    summary.isRetryable = fields.isRetryable;
  if (typeof fields.url === "string") summary.url = withoutQuery(fields.url);
  const model = token(record(fields.requestBodyValues)?.model);
  if (model) summary.model = model;
  const headers = record(fields.responseHeaders);
  const requestId =
    token(headers?.["request-id"]) ?? token(headers?.["x-request-id"]);
  if (requestId) summary.requestId = requestId;
  const finishReason = token(fields.finishReason);
  if (finishReason) summary.finishReason = finishReason;
  const reason = token(fields.reason);
  if (reason) summary.reason = reason;
  if (Array.isArray(fields.errors)) summary.attempts = fields.errors.length;

  if (depth < MAX_DEPTH) {
    if (fields.lastError !== undefined)
      summary.lastError = summarize(fields.lastError, depth + 1);
    if (fields.cause !== undefined && fields.cause !== null)
      summary.cause = summarize(fields.cause, depth + 1);
  }
  return summary;
}

/**
 * The loggable summary of an AI SDK or provider error, or of any error that
 * may wrap one in its `cause`. Log this, never the error itself.
 */
export function summarizeAiError(error: unknown): AiErrorSummary {
  return summarize(error, 0);
}

/**
 * A model call's failure as it leaves the LLM layer: the AI SDK error reduced
 * to its summary. The SDK error is not kept, not even as `cause`, so whatever
 * logs or answers with this error (the REST, GraphQL and MCP boundaries, an
 * agent tool's result) reads only the summary's bounded message, which for a
 * provider outage is the SDK's own (`Failed after 3 attempts. Last error:
 * Overloaded`).
 */
export class ModelCallError extends Error {
  readonly summary: AiErrorSummary;

  constructor(summary: AiErrorSummary) {
    super(summary.message);
    this.name = "ModelCallError";
    this.summary = summary;
  }
}
