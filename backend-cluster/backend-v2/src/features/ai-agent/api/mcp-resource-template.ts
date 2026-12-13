import {
  UriTemplate,
  type Variables,
} from "@modelcontextprotocol/sdk/shared/uriTemplate.js";
import { ZodError } from "zod";
import { BadUserInputError } from "@/shared/errors";
import { envelopeFromThrown, McpRequestFailure } from "./mcp-errors";

/**
 * A malformed URI, refused in the MCP envelope rather than as a domain error.
 *
 * The SDK matches a URI before any read callback of ours runs, so nothing
 * downstream can translate a throw from here: a plain `BadUserInputError`
 * carries no numeric code and the SDK serialized it as `-32603` with no
 * `data` (w1/036). The transport-shaped failure goes out as `-32602` with
 * `BAD_USER_INPUT` and the hint.
 */
function refuseUri(message: string, hint: string): never {
  throw new McpRequestFailure(
    envelopeFromThrown(new BadUserInputError(message, undefined, hint)),
  );
}

/**
 * Any control character (C0, DEL, C1). WHATWG `new URL()` silently strips
 * leading/trailing C0 controls and space, and strips ASCII tab/LF/CR anywhere
 * in the string before template matching or parameter validation ever sees it
 * (w31-routine/511).
 */
const URI_CONTROL_CHAR = /\p{Cc}/u;

/**
 * A path segment that WHATWG `new URL()` collapses across `/` boundaries:
 * `.`, `..`, and their case-insensitive percent-encoded spellings (`%2e`,
 * `%2e%2e`, `.%2e`, `%2e.`). Collapsing them lets `files/../../other/metadata`
 * escape `files/` and cross into another resource or ledger (w31-routine/511).
 */
const URI_DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** RFC 3986 scheme prefix (`scheme:`). */
const URI_SCHEME_PREFIX = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/**
 * The raw slash-separated path portion of `raw`, before `?` or `#`, or
 * `undefined` when `raw` has no hierarchical path (`scheme://authority/path`
 * or `scheme:/path`).
 */
function rawPathOf(raw: string): string | undefined {
  const beforeQueryOrHash = raw.split(/[?#]/, 1)[0];
  const schemeMatch = URI_SCHEME_PREFIX.exec(beforeQueryOrHash);
  if (!schemeMatch) return undefined;
  const afterScheme = schemeMatch[0].length;
  if (beforeQueryOrHash.startsWith("//", afterScheme)) {
    const pathStart = beforeQueryOrHash.indexOf("/", afterScheme + 2);
    return pathStart === -1
      ? undefined
      : beforeQueryOrHash.slice(pathStart + 1);
  }
  if (beforeQueryOrHash[afterScheme] === "/") {
    return beforeQueryOrHash.slice(afterScheme + 1);
  }
  return undefined;
}

/**
 * Validate and parse a raw MCP resource URI before WHATWG `new URL()` can
 * silently rewrite it (w31-routine/511).
 *
 * Refuses control characters anywhere in `raw`, leading/trailing whitespace
 * (preserving interior spaces such as `payee-transactions/Acme, Inc.` and
 * `journal?filter=a b`), dot-segments in the raw path before `?` or `#`, and
 * unparseable URIs, throwing a `BadUserInputError` on field `"uri"`.
 */
export function parseResourceUri(raw: string, scheme = "beancount"): URL {
  if (URI_CONTROL_CHAR.test(raw)) {
    throw new BadUserInputError(
      "Resource URI must not contain control characters",
      "uri",
      "Remove control characters from `params.uri` (percent-encode literal bytes inside a parameter value if intended); `resources/templates/list` publishes every template.",
    );
  }
  if (raw.trim() !== raw) {
    throw new BadUserInputError(
      "Resource URI must not have leading or trailing whitespace",
      "uri",
      "Trim whitespace around `params.uri` (percent-encode a trailing space in a path or query value as `%20`); `resources/templates/list` publishes every template.",
    );
  }
  const rawPath = rawPathOf(raw);
  if (
    rawPath !== undefined &&
    rawPath.split("/").some((segment) => URI_DOT_SEGMENT.test(segment))
  ) {
    throw new BadUserInputError(
      'Resource URI path must not contain "." or ".." segments',
      "uri",
      'Write the canonical resource URI without "." or ".." path segments; `resources/templates/list` publishes every template.',
    );
  }
  try {
    return new URL(raw);
  } catch {
    throw new BadUserInputError(
      `Not a resource URI: ${raw.length > 120 ? `${raw.slice(0, 120)}…` : raw}`,
      "uri",
      `A resource URI looks like \`${scheme}://{owner}/{name}/<segment>\`. Call \`resources/templates/list\` for the inventory.`,
    );
  }
}

/**
 * The SDK expands RFC 6570 query expressions but cannot match them. Keep its
 * path matching and expansion, and match the advertised query parameters here.
 * A query can never overwrite a ledger or required path argument.
 */
export class QueryResourceTemplate extends UriTemplate {
  private readonly pathTemplates: readonly UriTemplate[];

  constructor(
    path: string,
    private readonly queryNames: readonly string[],
    pathAliases: readonly string[] = [],
  ) {
    super(`${path}${queryNames.length ? `{?${queryNames.join(",")}}` : ""}`);
    this.pathTemplates = [path, ...pathAliases].map(
      (template) => new UriTemplate(template),
    );
  }

  override match(uri: string): Variables | null {
    let url: URL;
    try {
      url = parseResourceUri(uri);
    } catch (error) {
      if (error instanceof BadUserInputError) {
        throw new McpRequestFailure(
          envelopeFromThrown(error, { surface: "resource" }),
        );
      }
      throw error;
    }
    // The SDK matches a simple `{var}` as `([^/,]+)`, because RFC 6570
    // separates list values with commas. No template here takes a list, so a
    // raw comma (`payee-transactions/Acme, Inc.`) is part of the value, as it
    // is in REST's query; encoded here, the decode below turns it back into
    // `,` (w31-routine/142).
    const path = uri.split("?")[0].split("#")[0].replace(/,/g, "%2C");
    let variables: Variables | null = null;
    for (const template of this.pathTemplates) {
      variables = template.match(path);
      if (variables) break;
    }
    if (!variables) return null;
    try {
      for (const [name, value] of Object.entries(variables)) {
        variables[name] = Array.isArray(value)
          ? value.map(decodeURIComponent)
          : decodeURIComponent(value);
      }
    } catch {
      refuseUri(
        "Invalid URI encoding in resource path",
        "Percent-encode each path segment as UTF-8 (`encodeURIComponent`) and read it again.",
      );
    }
    // Per RFC 3986 a literal `#` only begins a fragment, and no resource takes
    // one; an encoded `%23` stays valid in paths and query values. WHATWG
    // `new URL(uri).hash` is `""` for a bare trailing `#`, so read the raw URI
    // (w31-routine/063). After the `?`, a `#` is nearly always a tag the caller meant
    // to filter by, and dropping it reads the unfiltered report as the
    // filtered one, so that hint says how to write it instead (w31-routine/349).
    const fragmentAt = uri.indexOf("#");
    if (fragmentAt !== -1) {
      const queryAt = uri.indexOf("?");
      refuseUri(
        "Resource fragments are not supported",
        queryAt !== -1 && queryAt < fragmentAt
          ? "Write a `#` inside a query value as `%23`, as in `filter=%23trip` for the tag `trip`; a raw `#` starts a fragment, which a resource URI does not take."
          : "Drop the `#` fragment; a resource URI takes a path and an optional query only.",
      );
    }
    // Query names and values are percent-decoded as RFC 3986 reads them, the
    // way the path is: `+` is a plus and only `%20` (or a raw space) is a
    // space. The templates are RFC 6570 `{?…}` expressions, whose expansion
    // writes a plus as `%2B` and a space as `%20`. `URLSearchParams` parses
    // form encoding instead, so `time=month+1` read `month 1` and a filter
    // regex `.+` matched nothing (w31-routine/349). It also kept an invalid `%XX`
    // literally and mapped invalid UTF-8 to U+FFFD, so a truncated or
    // double-encoded filter answered an empty success; the path refuses the
    // same input above (w1/201, w23-routine/231).
    const query: [string, string][] = [];
    for (const pair of url.search.slice(1).split("&")) {
      // `URLSearchParams` skipped an empty pair (`?a=1&&b=2`, a trailing `&`).
      if (!pair) continue;
      const [rawName, ...rest] = pair.split("=");
      try {
        query.push([
          decodeURIComponent(rawName),
          decodeURIComponent(rest.join("=")),
        ]);
      } catch {
        refuseUri(
          `Invalid URI encoding in resource parameter ${rawName}`,
          "Percent-encode each query value as UTF-8 (`encodeURIComponent`) and read it again.",
        );
      }
    }
    for (const [name, value] of query) {
      if (!this.queryNames.includes(name) || name in variables) {
        refuseUri(
          `Unknown or repeated resource parameter: ${name}`,
          this.queryNames.length
            ? `This resource accepts ${this.queryNames.map((q) => `\`${q}\``).join(", ")}, each at most once; \`resources/templates/list\` publishes every template.`
            : "This resource takes no query parameters; `resources/templates/list` publishes every template.",
        );
      }
      variables[name] = value;
    }
    return variables;
  }
}

/**
 * A read that left off a query name its template requires, refused as such
 * (w1/187). Zod's own words for an absent name are "expected string, received
 * undefined", or "expected number, received NaN" once a coerced number has
 * read nothing, so a refusal of a top-level name the URI did not carry
 * becomes "`<name>` is required". Any other failure passes through unchanged.
 */
export function withRequiredQueryNames(
  error: unknown,
  queryNames: readonly string[],
  variables: Variables,
): unknown {
  if (!(error instanceof ZodError)) return error;
  const missing = [
    ...new Set(
      error.issues
        .map((issue) => issue.path)
        .filter((path) => path.length === 1)
        .map(([name]) => name)
        .filter(
          (name): name is string =>
            typeof name === "string" &&
            queryNames.includes(name) &&
            !(name in variables),
        ),
    ),
  ];
  if (missing.length === 0) return error;
  return new BadUserInputError(
    `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} required`,
    missing[0],
  );
}

export function queryTemplate(
  path: string,
  queryNames: readonly string[],
  pathAliases?: readonly string[],
): QueryResourceTemplate {
  return new QueryResourceTemplate(path, queryNames, pathAliases);
}
