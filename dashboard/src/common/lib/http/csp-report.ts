/**
 * Receives the violation reports browsers send for the page policy
 * (`content-security-policy.ts`) and writes one compact log line per
 * violation, for whoever runs the deployment to read in the dashboard's logs.
 *
 * Browsers post `application/csp-report` (the policy's `report-uri`); a
 * `report-to` batch (`application/reports+json`) is read too, should the
 * policy ever name one. Anyone can post here, so each address gets a small
 * budget, all of them together a ceiling on lines logged, a body has a size
 * limit, and only the fields that tell where a violation came from are
 * logged, without query strings or fragments (a page's URL can carry a
 * sign-in token).
 */

const ACCEPTED_TYPES = new Set([
  "application/csp-report",
  "application/reports+json",
  "application/json",
]);
const MAX_BODY_BYTES = 64 * 1024;
const MAX_LOGGED_PER_POST = 20;
const MAX_FIELD_LENGTH = 300;

interface ReceiverOptions {
  /** Posts one address may make per window; more are refused with 429. */
  postsPerWindow?: number;
  windowMs?: number;
  /** Addresses tracked at once; past this, new addresses wait a window. */
  maxAddresses?: number;
  /** Violations logged per window from all addresses together. */
  linesPerWindow?: number;
  now?: () => number;
  log?: (line: string) => void;
}

interface LoggedViolation {
  directive?: string;
  blocked?: string;
  document?: string;
  source?: string;
  line?: number;
  disposition?: string;
}

function status(code: number, headers?: Record<string, string>): Response {
  return new Response(null, { status: code, headers });
}

/**
 * The address the reverse proxy in front of this server saw: the right-most
 * X-Forwarded-For entry, which the proxy appends itself (see
 * `forwarded-for.ts`). Entries to its left are the client's own claim.
 */
function clientAddress(headers: Headers): string {
  const last = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return last && /^[0-9A-Fa-f:.]{1,45}$/.test(last)
    ? budgetKey(last)
    : "unknown";
}

/**
 * The key an address is budgeted under. One subscriber is usually handed a
 * whole IPv6 /64, so an IPv6 address counts as its /64, as backend-v2's
 * `rateLimitAddress` counts it; an IPv4-mapped one as its IPv4 address.
 * Parsed by hand: `node:net` cannot be imported under a route file.
 */
function budgetKey(address: string): string {
  if (!address.includes(":")) return address;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return mapped[1] as string;
  const halves = address.split("::");
  if (halves.length > 2) return "unknown";
  const [left, right] = halves.map((half) => (half ? half.split(":") : []));
  // A dotted tail stands for the last two groups.
  const count = (groups: string[] = []) =>
    groups.length + (groups.at(-1)?.includes(".") ? 1 : 0);
  const missing = 8 - count(left) - count(right);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return "unknown";
  const network = [...(left ?? []), ...Array<string>(missing).fill("0")]
    .concat(right ?? [])
    .slice(0, 4);
  if (!network.every((group) => /^[0-9A-Fa-f]{1,4}$/.test(group))) {
    return "unknown";
  }
  return `${network.map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}

async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

// The line is JSON, which escapes control characters: a field cannot end the
// line or forge another. The cut is by code point, as every bounded text
// here is: a UTF-16 slice halved an astral character on the bound, leaving
// a lone surrogate in the log line.
function clip(value: string): string {
  return value.length <= MAX_FIELD_LENGTH
    ? value
    : [...value].slice(0, MAX_FIELD_LENGTH).join("");
}

/** A URL as origin and path; a keyword (`inline`, `eval`) or scheme as is. */
function loggedUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return clip(value);
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    return clip(url.origin + url.pathname);
  }
  // blob:, data:, an extension's scheme: what it is, not what it holds.
  return clip(url.protocol);
}

function loggedWord(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z-]{1,64}$/.test(value)
    ? value
    : undefined;
}

function violation(fields: {
  directive: unknown;
  blocked: unknown;
  document: unknown;
  source: unknown;
  line: unknown;
  disposition: unknown;
}): LoggedViolation {
  return {
    directive: loggedWord(fields.directive),
    blocked: loggedUrl(fields.blocked),
    document: loggedUrl(fields.document),
    source: loggedUrl(fields.source),
    line: Number.isSafeInteger(fields.line)
      ? (fields.line as number)
      : undefined,
    disposition: loggedWord(fields.disposition),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function violations(payload: unknown): LoggedViolation[] {
  // report-uri: one violation, `{ "csp-report": { "document-uri": … } }`.
  if (isRecord(payload) && isRecord(payload["csp-report"])) {
    const report = payload["csp-report"];
    return [
      violation({
        directive:
          report["effective-directive"] ?? report["violated-directive"],
        blocked: report["blocked-uri"],
        document: report["document-uri"],
        source: report["source-file"],
        line: report["line-number"],
        disposition: report["disposition"],
      }),
    ];
  }
  // report-to: a batch, `[{ "type": "csp-violation", "body": { … } }]`.
  if (Array.isArray(payload)) {
    return payload.flatMap((report: unknown) => {
      if (!isRecord(report) || report.type !== "csp-violation") return [];
      const body = report.body;
      if (!isRecord(body)) return [];
      return [
        violation({
          directive: body.effectiveDirective,
          blocked: body.blockedURL,
          document: body.documentURL,
          source: body.sourceFile,
          line: body.lineNumber,
          disposition: body.disposition,
        }),
      ];
    });
  }
  return [];
}

export function createCspReportReceiver({
  postsPerWindow = 30,
  windowMs = 60_000,
  maxAddresses = 10_000,
  linesPerWindow = 1_000,
  now = Date.now,
  log = (line) => console.warn(line),
}: ReceiverOptions = {}): (request: Request) => Promise<Response> {
  const windows = new Map<string, { start: number; posts: number }>();
  // Every address's lines together. A window that went over says so once,
  // when the next one opens.
  const logged = { start: -Infinity, lines: 0, suppressed: 0 };

  function writeLines(entries: LoggedViolation[]): void {
    const time = now();
    if (time - logged.start >= windowMs) {
      if (logged.suppressed > 0) {
        log(
          `csp-report suppressed ${JSON.stringify({ violations: logged.suppressed })}`,
        );
      }
      Object.assign(logged, { start: time, lines: 0, suppressed: 0 });
    }
    const room = Math.max(0, linesPerWindow - logged.lines);
    for (const entry of entries.slice(0, room)) {
      log(`csp-report ${JSON.stringify(entry)}`);
    }
    logged.lines += Math.min(room, entries.length);
    logged.suppressed += Math.max(0, entries.length - room);
  }

  function admit(address: string): boolean {
    const time = now();
    const current = windows.get(address);
    if (current && time - current.start < windowMs) {
      current.posts += 1;
      return current.posts <= postsPerWindow;
    }
    if (!current && windows.size >= maxAddresses) {
      for (const [key, entry] of windows) {
        if (time - entry.start >= windowMs) windows.delete(key);
      }
      if (windows.size >= maxAddresses) return false;
    }
    windows.set(address, { start: time, posts: 1 });
    return true;
  }

  return async (request) => {
    if (request.method !== "POST") return status(405, { Allow: "POST" });
    const type = request.headers
      .get("Content-Type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase();
    if (!type || !ACCEPTED_TYPES.has(type)) return status(415);
    if (!admit(clientAddress(request.headers))) return status(429);

    const body = await readBody(request);
    if (body === null) return status(413);
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return status(400);
    }
    writeLines(violations(payload).slice(0, MAX_LOGGED_PER_POST));
    return status(204);
  };
}

/** The receiver `/csp-report` serves. */
export const receiveCspReport = createCspReportReceiver();
