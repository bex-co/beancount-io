/**
 * MCP conformance check — ADR 0007's checklist, run against a live deployment.
 *
 *   yarn mcp:conformance <base-url> [--token <bcio_…>] [--read-only-token <bcio_…>]
 *
 * The credentials can stay off argv: without a flag, `QA_MCP_TOKEN` (or
 * `BEANCOUNT_MCP_TOKEN`) and `QA_MCP_READ_ONLY_TOKEN` are read from the
 * repository root's `.env` first and the environment second, the way
 * `.agents/skills/qa-shared/scripts/qa-mcp.mjs` reads them (w1/188).
 *
 * Answers one question — "is this deployment's MCP endpoint actually
 * connectable?" — and, when it is not, names which check failed
 * rather than leaving an operator to infer it from a curl transcript. The
 * checks exist because each has been observed failing in a real deployment
 * while every unit test passed; see `docs/adrs/ADR007-backend-v2-mcp-surface.md`.
 *
 * Audience is any operator, not only beancount.io: a `deploy/docker/`
 * self-hoster runs the same command against their own base URL.
 *
 * Checks needing a credential SKIP rather than FAIL when none is supplied. A
 * skip is honest — it says the check did not run; a failure would claim
 * evidence that was never gathered.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const MCP_PATH = "/api-gateway/mcp";

/** The names `qa-mcp.mjs` reads a credential from, in preference order. */
const TOKEN_VARIABLES = ["QA_MCP_TOKEN", "BEANCOUNT_MCP_TOKEN"] as const;
const READ_ONLY_TOKEN_VARIABLES = ["QA_MCP_READ_ONLY_TOKEN"] as const;
const TOKEN_SOURCE = "--token or QA_MCP_TOKEN";
const READ_ONLY_TOKEN_SOURCE = "--read-only-token or QA_MCP_READ_ONLY_TOKEN";

/** The repository root's `.env`, wherever the command is run from. */
const REPO_ENV_FILE = path.resolve(__dirname, "../../../.env");
const VANITY_PATH = "/mcp";

/** Long enough to clear a cold start, short enough that a hang is a result. */
const TIMEOUT_MS = 15_000;

type Outcome = "pass" | "fail" | "skip";

interface CheckResult {
  readonly id: string;
  readonly title: string;
  readonly outcome: Outcome;
  readonly detail: string;
}

interface Options {
  readonly baseUrl: string;
  readonly token?: string;
  readonly readOnlyToken?: string;
  /** `owner/name`, for a credential that is not pinned to one ledger. */
  readonly ledger?: string;
}

/**
 * A fetch that reports a hang as a distinct outcome rather than an exception.
 *
 * Not a generic convenience: an MCP endpoint that answers `GET` by opening a
 * stream it never closes is one of the failures this script exists to catch,
 * and it presents as a request that never settles. Reading the body matters as
 * much as receiving the headers — the observed hang sent headers in 14ms and
 * then nothing at all.
 */
async function probe(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<
  | { ok: true; status: number; headers: Headers; body: string }
  | { ok: false; timedOut: boolean; error: string }
> {
  const { timeoutMs = TIMEOUT_MS, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...rest, signal: controller.signal });
    const body = await res.text();
    return { ok: true, status: res.status, headers: res.headers, body };
  } catch (err) {
    const timedOut = controller.signal.aborted;
    return {
      ok: false,
      timedOut,
      error: timedOut
        ? `no response within ${timeoutMs}ms — the request never completed`
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

const jsonRpcHeaders = (token?: string): Record<string, string> => ({
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

/** A tool's arguments, naming the ledger when the credential is not pinned. */
const withLedger = (o: Options, args: Record<string, unknown>) =>
  o.ledger ? { ...args, ledger: o.ledger } : args;

const rpc = (method: string, params: unknown = {}, id = 1) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params });

const INITIALIZE = rpc("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "mcp-conformance", version: "1.0.0" },
});

/**
 * The transport answers a POST as SSE, so a JSON-RPC result arrives as
 * `event: message\ndata: {…}`. Plain JSON is accepted too — a deployment that
 * enables `enableJsonResponse` is still conformant.
 */
function parseRpc(body: string): Record<string, unknown> | undefined {
  const payload = body.includes("data:")
    ? body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).trim())
        .join("")
    : body.trim();
  if (!payload) return undefined;
  try {
    return JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * One check's verdict, bound to its identity so each branch below reads as the
 * judgement it is rather than restating which check is speaking. There are
 * twenty-odd of these branches; the id and title are the same in every one.
 */
function verdict(id: string, title: string) {
  const at = (outcome: Outcome) => (detail: string) => ({ id, title, outcome, detail });
  return { pass: at("pass"), fail: at("fail"), skip: at("skip") };
}

/**
 * The metadata URL the endpoint tells an anonymous caller to go to.
 *
 * Checks 1 and 2 both need it — one to confirm it is offered, the other to
 * follow it — and they stay independent (each is separately runnable) rather
 * than one feeding the other, so the extraction lives here instead of being
 * written twice.
 *
 * Independence means every caller sends its own request, so `failure` is that
 * request's own outcome: an error, or a status other than the 401 a pointer is
 * read from. A follower must report it. Blaming check 1, whose earlier request
 * may have succeeded, would turn a transient 503 into a skip and the run into a
 * pass (w31-routine/030). Only a 401 without a pointer is check 1's own finding.
 */
async function discoverPointer(baseUrl: string): Promise<{
  pointer?: string;
  failure?: string;
  response: Awaited<ReturnType<typeof probe>>;
}> {
  const url = `${baseUrl}${MCP_PATH}`;
  const response = await probe(url, {
    method: "POST",
    headers: jsonRpcHeaders(),
    body: INITIALIZE,
  });
  if (!response.ok) {
    return { response, failure: `an anonymous POST to ${url} failed: ${response.error}` };
  }
  if (response.status !== 401) {
    return {
      response,
      failure: `an anonymous POST to ${url} returned ${response.status}, not 401, so there was no metadata URL to follow`,
    };
  }
  const pointer = response.headers
    .get("www-authenticate")
    ?.match(/resource_metadata="([^"]+)"/)?.[1];
  return { pointer, response };
}

/** The skip for a 401 that names nothing to follow, which check 1 fails on. */
const NO_POINTER = "the 401 named no metadata URL to follow (check 1)";

// --- checks ---------------------------------------------------------------

/** 1 — the endpoint refuses an anonymous caller, and says how to fix that. */
async function checkUnauthenticated(o: Options): Promise<CheckResult> {
  const v = verdict(
    "1 endpoint-401",
    "POST refuses an anonymous caller with an RFC 9728 pointer",
  );
  const { pointer, response } = await discoverPointer(o.baseUrl);
  if (!response.ok) return v.fail(response.error);
  if (response.status !== 401) {
    return v.fail(
      `expected 401, got ${response.status}. ${
        response.status === 500 && response.body.includes("Only HTML")
          ? `${MCP_PATH} is not routed to the backend — it reached a web front end instead`
          : `body: ${response.body.slice(0, 200)}`
      }`,
    );
  }
  if (!pointer) {
    return v.fail(
      `401 carried no resource_metadata pointer (WWW-Authenticate: ${
        response.headers.get("www-authenticate") ?? "absent"
      }). A client cannot discover how to authenticate`,
    );
  }
  return v.pass(`points at ${pointer}`);
}

/** 2 — the pointer from check 1 resolves. A 401 naming a 503 is a dead end. */
async function checkDiscovery(o: Options): Promise<CheckResult> {
  const v = verdict(
    "2 discovery-resolves",
    "The metadata URL named by the 401 returns a usable document",
  );
  const { pointer, failure } = await discoverPointer(o.baseUrl);
  if (failure) return v.fail(failure);
  if (!pointer) return v.skip(NO_POINTER);

  // A local deployment advertising a production issuer is a real
  // misconfiguration and an easy one to misread — the check would report the
  // production failure while appearing to describe localhost.
  const origin = new URL(o.baseUrl).origin;
  const offHost = pointer.startsWith(`${origin}/`)
    ? ""
    : ` (note: the pointer leaves ${origin} — this deployment advertises another origin's issuer)`;

  const res = await probe(pointer);
  // Always name the URL that failed. "fetch failed" on its own tells an
  // operator nothing they can act on; the address is the actionable half.
  if (!res.ok) return v.fail(`${pointer} is unreachable: ${res.error}${offHost}`);
  if (res.status !== 200) {
    const parsed = parseRpc(res.body);
    const reason = typeof parsed?.error === "string" ? ` (${parsed.error})` : "";
    return v.fail(
      `${pointer} returned ${res.status}${reason}. The 401 points clients into a hole: they cannot discover the authorization server and cannot authenticate at all${offHost}`,
    );
  }
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    return v.fail("metadata is not valid JSON");
  }
  if (!doc.resource) {
    return v.fail("metadata has no `resource` — not a usable RFC 9728 document");
  }
  return v.pass(`resource: ${String(doc.resource)}${offHost}`);
}

/** 3 — GET and DELETE are refused, and the response actually completes. */
async function checkMethodRefusal(o: Options): Promise<CheckResult> {
  const v = verdict(
    "3 method-refusal",
    "GET, DELETE, OPTIONS and PUT return 405 + Allow: POST, and complete",
  );
  if (!o.token) {
    return v.skip(
      `needs ${TOKEN_SOURCE}: the method check runs after authentication, so an anonymous probe only reproduces check 1`,
    );
  }
  const failures: string[] = [];
  for (const method of ["GET", "DELETE", "OPTIONS", "PUT"]) {
    const res = await probe(`${o.baseUrl}${MCP_PATH}`, {
      method,
      headers: { Accept: "text/event-stream", Authorization: `Bearer ${o.token}` },
    });
    if (!res.ok) {
      failures.push(
        res.timedOut
          ? `${method}: ${res.error} — the endpoint is holding a stream open that will never carry anything`
          : `${method}: ${res.error}`,
      );
      continue;
    }
    if (res.status !== 405) {
      failures.push(`${method}: expected 405, got ${res.status}`);
      continue;
    }
    const allow = res.headers.get("allow");
    if (allow !== "POST") {
      failures.push(
        `${method}: 405 without \`Allow: POST\` (got ${allow ?? "no Allow header"})`,
      );
    }
  }
  return failures.length
    ? v.fail(failures.join("; "))
    : v.pass("all four refused and completed");
}

/** 4 — a real credential reaches the tools, and they publish their contract. */
async function checkToolsList(o: Options): Promise<CheckResult> {
  const v = verdict(
    "4 tools-list",
    "A ledger-scoped credential reaches initialize + tools/list",
  );
  if (!o.token) return v.skip(`needs ${TOKEN_SOURCE}`);

  const init = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(o.token),
    body: INITIALIZE,
  });
  if (!init.ok) return v.fail(init.error);
  if (init.status === 403) {
    return v.fail(
      "403 — the credential is not bound to a ledger. Mint it with a ledger scope (`owner/name`); MCP has no per-call ledger argument to fall back on",
    );
  }
  if (init.status !== 200) {
    return v.fail(
      `initialize returned ${init.status}: ${init.body.slice(0, 200)}`,
    );
  }

  const listed = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(o.token),
    body: rpc("tools/list", {}, 2),
  });
  if (!listed.ok) return v.fail(listed.error);

  const tools = (
    parseRpc(listed.body)?.result as
      | { tools?: { name: string; outputSchema?: unknown }[] }
      | undefined
  )?.tools;
  if (!Array.isArray(tools) || tools.length === 0) {
    return v.fail(`tools/list returned no tools: ${listed.body.slice(0, 200)}`);
  }
  const undeclared = tools.filter((t) => !t.outputSchema).map((t) => t.name);
  if (undeclared.length) {
    return v.fail(
      `${tools.length} tools, but these publish no outputSchema: ${undeclared.join(", ")}. Clients receive structured content they cannot validate`,
    );
  }
  return v.pass(`${tools.length} tools, all publishing an outputSchema`);
}

/** 5 — a refusal is an isError result, not a dead connection. */
async function checkScopeRefusal(o: Options): Promise<CheckResult> {
  const v = verdict(
    "5 refusal-dialect",
    "A refused write comes back as an isError result",
  );
  if (!o.readOnlyToken) {
    return v.skip(
      `needs ${READ_ONLY_TOKEN_SOURCE}: a credential holding ledger.read but not ledger.write`,
    );
  }
  const res = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(o.readOnlyToken),
    body: rpc(
      "tools/call",
      {
        name: "createLedgerFiles",
        arguments: withLedger(o, {
          description: "conformance probe — expected to be refused",
          // Creating main.bean reaches the service's write PEP without a
          // preparatory file read. If authorization regresses and lets the
          // call through, the existing root file makes the operation fail
          // without changing the ledger.
          files: [{ path: "main.bean", content: "" }],
        }),
      },
      3,
    ),
  });
  if (!res.ok) return v.fail(res.error);
  if (res.status !== 200) {
    return v.fail(
      `expected a 200 carrying an isError result, got ${res.status}. A transport error ends the agent's session instead of telling it what it lacked`,
    );
  }
  const result = parseRpc(res.body)?.result as
    | {
        isError?: boolean;
        content?: Array<{ text?: string }>;
        structuredContent?: {
          error?: { code?: string; message?: string; hint?: string };
        };
      }
    | undefined;
  if (result?.isError !== true) {
    return v.fail(
      "the refusal did not set isError — an agent branching on it reads this as success",
    );
  }
  // w2/m28:t003 — one envelope on every refusal. A message an agent has to
  // parse is what four dialects looked like before there was a code.
  const error = result.structuredContent?.error;
  if (!error?.code || !error.hint) {
    return v.fail(
      `the refusal carried no {code, hint} envelope: ${JSON.stringify(result.structuredContent ?? null).slice(0, 200)}. An agent has nothing to branch on`,
    );
  }
  const refusalText = [
    ...(result.content ?? []).map(({ text }) => text ?? ""),
    error.message ?? "",
  ].join(" ");
  // An unpinned credential that names no ledger is refused before write
  // authority is consulted. That is the documented answer to the call, so it
  // is neither a pass nor a failure: the check did not run (w31-routine/003).
  if (
    !o.ledger &&
    error.code === "BAD_USER_INPUT" &&
    /select a ledger/i.test(refusalText)
  ) {
    return v.skip(
      "the credential is not pinned to one ledger and the probe named none, so it was refused before write authority was consulted. Pass --ledger owner/name",
    );
  }
  if (!refusalText.includes("ledger.write")) {
    return v.fail(
      "the tool failed, but not because write authority was refused — an unrelated validation or repository error is not authorization evidence",
    );
  }
  return v.pass(`refused with isError: true and code ${error.code}`);
}

/** 10 — a result reads as text and parses as data (w2/m28:t001). */
async function checkResultShape(o: Options): Promise<CheckResult> {
  const v = verdict(
    "10 result-shape",
    "A BQL result leads with its row count and carries typed structured content",
  );
  const token = o.readOnlyToken ?? o.token;
  if (!token) {
    return v.skip(
      `needs ${TOKEN_SOURCE}, or ${READ_ONLY_TOKEN_SOURCE}, to run a query`,
    );
  }
  const res = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(token),
    body: rpc(
      "tools/call",
      {
        name: "runBqlQuery",
        arguments: withLedger(o, { query: "SELECT account LIMIT 1" }),
      },
      10,
    ),
  });
  if (!res.ok) return v.fail(res.error);
  const result = parseRpc(res.body)?.result as
    | {
        isError?: boolean;
        content?: Array<{ text?: string }>;
        structuredContent?: { ok?: boolean };
      }
    | undefined;
  if (result?.isError) {
    return v.skip(
      "the query was refused — the credential reaches no ledger, so result shape could not be observed",
    );
  }
  const text = result?.content?.[0]?.text ?? "";
  const firstLine = text.split("\n")[0];
  if (!/^\d+ rows?$|^0 rows —/.test(firstLine)) {
    return v.fail(
      `text content began with ${JSON.stringify(firstLine.slice(0, 120))} rather than a row count. An agent cannot tell an empty result from a wrong query`,
    );
  }
  if (text.trimStart().startsWith("{")) {
    return v.fail(
      "text content is JSON. The text block is what a person reads; the structured block is what a program parses",
    );
  }
  if (result?.structuredContent?.ok !== true) {
    return v.fail(
      "the call succeeded but published no structuredContent.ok — clients cannot validate what they received",
    );
  }
  return v.pass(`text leads with ${JSON.stringify(firstLine)}`);
}

/** 6 — no internal error message reaches a caller. */
async function checkErrorMasking(o: Options): Promise<CheckResult> {
  const v = verdict(
    "6 error-masking",
    "An internal failure does not leak its message",
  );
  // A syntactically valid but unknown key. The point is the *shape* of whatever
  // comes back: a clean refusal, or a masked 500 — never an internal message.
  const res = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders("bcio_mcp_conformance_probe_not_a_real_key"),
    body: INITIALIZE,
  });
  if (!res.ok) return v.fail(res.error);

  const leaks = ["Failed query", 'select "', "params:", "at Object.", "node_modules"];
  const found = leaks.filter((needle) => res.body.includes(needle));
  if (found.length) {
    return v.fail(
      `the ${res.status} response body leaks internal detail (matched: ${found.join(", ")}) to an unauthenticated caller`,
    );
  }
  if (res.status >= 500) {
    return v.fail(
      `an unknown credential produced ${res.status} rather than a clean refusal — the message is masked, but the endpoint is erroring where it should be refusing`,
    );
  }
  return v.pass(`unknown credential refused with ${res.status}, nothing leaked`);
}

/** 7 — the address people are told to use is an address that works. */
async function checkAdvertisedPath(o: Options): Promise<CheckResult> {
  const v = verdict(
    "7 advertised-path",
    "The documented URL reaches the MCP handler",
  );
  const reach = async (path: string) => {
    const res = await probe(`${o.baseUrl}${path}`, {
      method: "POST",
      headers: jsonRpcHeaders(),
      body: INITIALIZE,
    });
    if (!res.ok) return `unreachable (${res.error})`;
    if (res.headers.get("www-authenticate")) return "reaches MCP";
    if (res.status === 500 && res.body.includes("Only HTML")) {
      return "reaches a web front end, not the backend";
    }
    return `${res.status}, not MCP`;
  };
  const canonical = await reach(MCP_PATH);
  const vanity = await reach(VANITY_PATH);
  const detail = `${MCP_PATH}: ${canonical} | ${VANITY_PATH}: ${vanity}`;
  return canonical === "reaches MCP" ? v.pass(detail) : v.fail(detail);
}

/**
 * 9 — the discovery workload an agent runs first actually works.
 * `initialize` carries per-credential instructions, the four discovery tools
 * are listed, `resources/list` is non-empty, and the retired compat names
 * stay retired: a deployment still serving `addLegacyEntries` or the three
 * folded key tools has not picked up the lean list.
 */
async function checkDiscoveryWorkload(o: Options): Promise<CheckResult> {
  const v = verdict(
    "9 discovery-workload",
    "Instructions, hero tools, and concrete resources list cleanly",
  );
  if (!o.token) return v.skip(`needs ${TOKEN_SOURCE}`);

  const init = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(o.token),
    body: rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcp-conformance", version: "1.0.0" },
    }, 9),
  });
  if (!init.ok) return v.fail(init.error);
  if (init.status !== 200) {
    return v.fail(`initialize returned ${init.status}: ${init.body.slice(0, 200)}`);
  }
  const instructions = (parseRpc(init.body)?.result as { instructions?: unknown } | undefined)
    ?.instructions;
  if (typeof instructions !== "string" || !instructions.includes("beancount://")) {
    return v.fail(
      "initialize carries no per-credential instructions — an agent starts with no pin, no URI grammar, and no validation rule",
    );
  }

  const listed = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(o.token),
    body: rpc("tools/list", {}, 10),
  });
  if (!listed.ok) return v.fail(listed.error);
  const names = (
    (parseRpc(listed.body)?.result as { tools?: { name: string }[] } | undefined)
      ?.tools ?? []
  ).map((t) => t.name);
  for (const hero of ["listLedgers", "checkLedger", "getLedgerContext", "getEntryContext"]) {
    if (!names.includes(hero)) {
      return v.fail(`tools/list is missing the discovery tool ${hero}`);
    }
  }
  const retired = ["addLegacyEntries", "listApiKeys", "createApiKey", "revokeApiKey"]
    .filter((name) => names.includes(name));
  if (retired.length) {
    return v.fail(
      `tools/list still serves retired names: ${retired.join(", ")} — the lean list did not deploy`,
    );
  }

  const resources = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(o.token),
    body: rpc("resources/list", {}, 11),
  });
  if (!resources.ok) return v.fail(resources.error);
  const entries = (
    parseRpc(resources.body)?.result as { resources?: unknown[] } | undefined
  )?.resources;
  if (!Array.isArray(entries) || entries.length === 0) {
    return v.fail(
      "resources/list is empty — clients that enumerate concrete resources see an empty server",
    );
  }
  return v.pass(
    `instructions + 4 discovery tools + ${entries.length} concrete resources, no retired names`,
  );
}

/**
 * 8 — the legacy compatibility argument stays optional where it is ignored.
 * The feature-flags resource documents `{?userId}` as a compatibility
 * argument; reading it bare must succeed, or every agent that drops the
 * ignored argument breaks against a clean-looking deployment.
 */
async function checkOptionalUserId(o: Options): Promise<CheckResult> {
  const v = verdict(
    "8 optional-userid",
    "The feature-flags resource reads without userId",
  );
  if (!o.token) return v.skip(`needs ${TOKEN_SOURCE}`);

  const res = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: jsonRpcHeaders(o.token),
    body: rpc(
      "resources/read",
      { uri: "beancount://configuration/feature-flags" },
      8,
    ),
  });
  if (!res.ok) return v.fail(res.error);
  if (res.status !== 200) {
    return v.fail(
      `expected a 200 carrying the flags, got ${res.status}: ${res.body.slice(0, 200)}`,
    );
  }
  const contents = (
    parseRpc(res.body)?.result as
      | { contents?: Array<{ text?: string }> }
      | undefined
  )?.contents;
  const text = contents?.map(({ text }) => text ?? "").join(" ") ?? "";
  if (!text.includes("spendingReportSubscription")) {
    return v.fail(
      `the resource read did not return the flags: ${text.slice(0, 200)}`,
    );
  }
  return v.pass("feature-flags read without userId");
}

// --- what hosts gate on (ADR 019 D8) ----------------------------------------

/**
 * The protected-resource document and the authorization-server metadata, found
 * the way a host finds them: the 401's pointer, then the first authorization
 * server it names, at its RFC 8414 address (path inserted after
 * `/.well-known/…` for a path-prefixed issuer), falling back to OIDC discovery.
 *
 * Hosts refuse to start a sign-in when a field below is missing, and they do it
 * before any request reaches the MCP endpoint — so no other check sees it.
 *
 * Each step sends its own request, and a request that fails is a failure here,
 * named with its address and error or status. Only a response that arrived and
 * is unusable in a way check 1 or check 2 fails on is a skip that names that
 * check (see `discoverPointer`).
 */
async function hostMetadata(baseUrl: string): Promise<
  | { ok: true; resource: Record<string, unknown>; server: Record<string, unknown> }
  | { ok: false; outcome: Exclude<Outcome, "pass">; reason: string }
> {
  const fail = (reason: string) => ({ ok: false, outcome: "fail", reason }) as const;
  const skip = (reason: string) => ({ ok: false, outcome: "skip", reason }) as const;

  const { pointer, failure } = await discoverPointer(baseUrl);
  if (failure) return fail(failure);
  if (!pointer) return skip(NO_POINTER);
  const res = await probe(pointer);
  if (!res.ok) return fail(`${pointer} is unreachable: ${res.error}`);
  if (res.status !== 200) return fail(`${pointer} returned ${res.status}`);
  let resource: Record<string, unknown>;
  try {
    resource = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    return skip(`${pointer} is not valid JSON (check 2)`);
  }
  const issuer = (resource.authorization_servers as unknown[] | undefined)?.[0];
  if (typeof issuer !== "string") {
    return skip(`${pointer} names no authorization_servers`);
  }
  const { origin, pathname } = new URL(issuer);
  const suffix = pathname === "/" ? "" : pathname.replace(/\/+$/, "");
  const candidates = [
    `${origin}/.well-known/oauth-authorization-server${suffix}`,
    `${origin}${suffix}/.well-known/openid-configuration`,
  ];
  const misses: string[] = [];
  for (const url of candidates) {
    const meta = await probe(url);
    if (!meta.ok) {
      misses.push(`${url} is unreachable: ${meta.error}`);
      continue;
    }
    if (meta.status !== 200) {
      misses.push(`${url} returned ${meta.status}`);
      continue;
    }
    try {
      return {
        ok: true,
        resource,
        server: JSON.parse(meta.body) as Record<string, unknown>,
      };
    } catch {
      misses.push(`${url} is not valid JSON`);
    }
  }
  return fail(`no authorization-server metadata for ${issuer}: ${misses.join("; ")}`);
}

/**
 * `hostMetadata` once per run: `main` hands every check the same options, so
 * checks 11–16 judge one snapshot of the metadata — not six, possibly from
 * both sides of a rollout — and the run fetches it once instead of six times.
 */
const hostMetadataByRun = new WeakMap<
  Options,
  ReturnType<typeof hostMetadata>
>();

function hostMetadataFor(o: Options): ReturnType<typeof hostMetadata> {
  let metadata = hostMetadataByRun.get(o);
  if (!metadata) {
    metadata = hostMetadata(o.baseUrl);
    hostMetadataByRun.set(o, metadata);
  }
  return metadata;
}

/**
 * One metadata field a host gates on. `impact` says who is affected and how
 * when it fails, so the operator knows the blast radius from the line.
 */
function metadataCheck(
  id: string,
  title: string,
  impact: string,
  judge: (
    m: { resource: Record<string, unknown>; server: Record<string, unknown> },
    o: Options,
  ) => string | undefined,
  passDetail: string,
) {
  return async (o: Options): Promise<CheckResult> => {
    const v = verdict(id, title);
    const m = await hostMetadataFor(o);
    if (!m.ok) return v[m.outcome](m.reason);
    const problem = judge(m, o);
    return problem ? v.fail(`${problem} — ${impact}`) : v.pass(passDetail);
  };
}

const listed = (value: unknown, item: string) =>
  Array.isArray(value) && value.includes(item);

/** 11 — PKCE with S256, which every OAuth host requires. */
const checkPkceS256 = metadataCheck(
  "11 pkce-s256",
  "The authorization server advertises PKCE S256",
  "every OAuth host refuses to start a sign-in",
  ({ server }) =>
    listed(server.code_challenge_methods_supported, "S256")
      ? undefined
      : `code_challenge_methods_supported is ${JSON.stringify(server.code_challenge_methods_supported ?? null)}, not including S256`,
  "S256 is advertised",
);

/** 12 — RFC 9207 `iss`, on which ChatGPT's stable redirect URI depends. */
const checkIssParameter = metadataCheck(
  "12 iss-parameter",
  "The authorization server returns `iss` in authorization responses (RFC 9207)",
  "ChatGPT cannot use its stable redirect URI",
  ({ server }) =>
    server.authorization_response_iss_parameter_supported === true
      ? undefined
      : "authorization_response_iss_parameter_supported is not true",
  "iss is returned with authorization responses",
);

/** 13 — a registration endpoint, the only way DCR hosts get a client. */
const checkRegistrationEndpoint = metadataCheck(
  "13 registration-endpoint",
  "The authorization server offers dynamic client registration",
  "Cursor, VS Code, and every other DCR host cannot get a client",
  ({ server }) =>
    typeof server.registration_endpoint === "string"
      ? undefined
      : "no registration_endpoint is advertised",
  "registration_endpoint is advertised",
);

/** 14 — `none` at the token endpoint, for public (native and CIMD) clients. */
const checkPublicClientAuth = metadataCheck(
  "14 public-client-auth",
  "The token endpoint accepts public clients (`none`)",
  "Claude (its CIMD condition) and every native host cannot sign in",
  ({ server }) =>
    listed(server.token_endpoint_auth_methods_supported, "none")
      ? undefined
      : `token_endpoint_auth_methods_supported is ${JSON.stringify(server.token_endpoint_auth_methods_supported ?? null)}, without none`,
  "none is accepted",
);

/** 15 — the protected resource names the URL a host actually connects to. */
const checkResourceMatches = metadataCheck(
  "15 resource-matches",
  "The protected-resource `resource` is the probed MCP URL",
  "every host gets tokens minted for the wrong audience",
  ({ resource }, o) =>
    resource.resource === `${o.baseUrl}${MCP_PATH}`
      ? undefined
      : `resource is ${JSON.stringify(resource.resource ?? null)}, expected "${o.baseUrl}${MCP_PATH}"`,
  "resource matches the probed URL",
);

/** 16 — CIMD, which Claude, ChatGPT, and VS Code choose when it is advertised. */
const checkCimd = metadataCheck(
  "16 cimd",
  "The authorization server accepts client ID metadata documents",
  "Claude, ChatGPT, and VS Code fall back to registering a client per connection",
  ({ server }) =>
    server.client_id_metadata_document_supported === true
      ? undefined
      : "client_id_metadata_document_supported is not true",
  "client ID metadata documents are accepted",
);

/**
 * 17 — real results validate against the schema `tools/list` published.
 *
 * A client that validates `structuredContent` (the MCP TypeScript SDK does)
 * rejects any result with a key the published schema forbids, so the schema
 * and the handler can each look right while the pair is unusable (w23-routine/230: a
 * write preview's `newErrors[].code`). The check therefore uses that SDK's own
 * client, which compiles each tool's `outputSchema` when it lists tools and
 * validates every successful call against it.
 *
 * Only a read and one `dry_run` preview run, so nothing is written: the
 * preview adds a balance assertion on an account that cannot exist, which
 * makes bean-check report a new error and fills the one field this check was
 * written for. A refused call is an error result and the SDK skips validation
 * for it, so a refusal is reported as not compared rather than as a pass.
 */
async function checkOutputSchemaConformance(o: Options): Promise<CheckResult> {
  const v = verdict(
    "17 output-schema-conformance",
    "Live tool results validate against their published outputSchema",
  );
  // The read prefers the least-privileged credential supplied.
  const readToken = o.readOnlyToken ?? o.token;
  const calls = [
    ...(readToken
      ? [
          {
            name: "runBqlQuery",
            arguments: withLedger(o, { query: "SELECT account LIMIT 1" }),
            token: readToken,
          },
        ]
      : []),
    ...(o.token
      ? [
          {
            name: "appendLedgerText",
            arguments: withLedger(o, {
              text: "2000-01-01 balance Assets:ConformanceProbe:Nowhere 1 USD\n",
              dry_run: true,
            }),
            token: o.token,
          },
        ]
      : []),
  ];
  if (calls.length === 0) {
    return v.skip(
      `needs ${TOKEN_SOURCE} (or ${READ_ONLY_TOKEN_SOURCE}) to call tools`,
    );
  }

  const checked: string[] = [];
  const notCompared: string[] = [];
  for (const call of calls) {
    const outcome = await callAsSdkClient(o, call.token, call.name, call.arguments);
    if ("failure" in outcome) return v.fail(outcome.failure);
    const { result } = outcome;
    if (result.isError || result.structuredContent === undefined) {
      notCompared.push(`${call.name} was refused or returned no structuredContent`);
    } else {
      checked.push(call.name);
    }
  }
  if (checked.length === 0) {
    return v.skip(`no result could be compared: ${notCompared.join("; ")}`);
  }
  return v.pass(
    `${checked.join(", ")} validate${notCompared.length ? `; not compared: ${notCompared.join("; ")}` : ""}`,
  );
}

/**
 * One tool call through the MCP TypeScript SDK's own client, which compiles
 * each tool's `outputSchema` when it lists tools and validates every
 * successful result against it, as a schema-validating host does. A call the
 * client rejects, or that cannot be made at all, comes back as the failure
 * text a check reports.
 */
async function callAsSdkClient(
  o: Options,
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<
  | { result: Awaited<ReturnType<Client["callTool"]>> }
  | { failure: string }
> {
  const client = new Client({ name: "mcp-conformance", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(
    new URL(`${o.baseUrl}${MCP_PATH}`),
    { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
  );
  try {
    await client.connect(transport);
    // Listing is what makes the client compile the output validators.
    await client.listTools();
    return {
      result: await client.callTool({ name, arguments: args }, undefined, {
        timeout: TIMEOUT_MS,
      }),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      failure: /output schema/i.test(message)
        ? `${name}'s result does not match its published outputSchema (${message}). A schema-validating client rejects it`
        : `${name} could not be called: ${message}`,
    };
  } finally {
    await client.close().catch(() => undefined);
  }
}

/**
 * The refusals that answer the request rather than report a broken
 * deployment: the credential cannot write (`FORBIDDEN`), no ledger was named or
 * the newest commit is a merge or root commit (`BAD_USER_INPUT`), the ledger
 * has no `main` (`NOT_FOUND`), or the run was throttled (`RATE_LIMITED`).
 */
const REVERT_REFUSALS = new Set([
  "FORBIDDEN",
  "BAD_USER_INPUT",
  "NOT_FOUND",
  "RATE_LIMITED",
]);

/**
 * 19 — undo previews the newest commit (w23-routine/242).
 *
 * A deployment answered every other check while `revertCommit` failed with
 * `INTERNAL_SERVER_ERROR` for every commit that existed: the undo is the only
 * operation that reads each touched file at a commit and at its parent, and
 * no other check reaches those reads. So this previews undoing `main`, the
 * newest commit, which no later commit can conflict with, and expects the
 * files that commit touched. `dry_run` writes nothing. A refusal that answers
 * the request (see `REVERT_REFUSALS`) means the preview did not run; any other
 * error is a deployment on which no commit can be undone.
 */
async function checkRevertPreview(o: Options): Promise<CheckResult> {
  const v = verdict("19 revert-preview", "Undo previews the newest commit's files");
  if (!o.token) {
    return v.skip(
      `needs ${TOKEN_SOURCE}: revertCommit requires ledger.write, even to preview`,
    );
  }
  const outcome = await callAsSdkClient(
    o,
    o.token,
    "revertCommit",
    withLedger(o, { sha: "main", dry_run: true }),
  );
  if ("failure" in outcome) return v.fail(outcome.failure);
  const structured = outcome.result.structuredContent as
    | {
        error?: { code?: string; message?: string };
        result?: {
          sha?: string;
          dry_run?: boolean;
          commit?: string;
          files?: { path: string; change: string }[];
        };
      }
    | undefined;
  if (outcome.result.isError) {
    const error = structured?.error;
    if (!error?.code || !REVERT_REFUSALS.has(error.code)) {
      return v.fail(
        `previewing the undo of main answered ${error?.code ?? "an error with no code"}${error?.message ? ` (${error.message})` : ""}: no commit can be undone on this deployment. The server's log for this request names the step that failed`,
      );
    }
    const why = `${error.code}${error.message ? ` (${error.message})` : ""}`;
    return v.skip(
      !o.ledger && /select a ledger/i.test(error.message ?? "")
        ? `the credential is not pinned to one ledger and the preview named none (${why}). Pass --ledger owner/name`
        : `the preview was refused with ${why}, so the undo could not be observed`,
    );
  }
  const preview = structured?.result;
  if (preview?.dry_run !== true || preview.commit !== undefined) {
    return v.fail(
      `a dry_run answered dry_run: ${String(preview?.dry_run)}${preview?.commit ? ` and commit ${preview.commit}` : ""}. A preview must write nothing`,
    );
  }
  const files = preview.files ?? [];
  if (files.length === 0) {
    return v.fail(
      "the preview named no files, so an agent cannot see what the undo would change",
    );
  }
  return v.pass(
    `undoing ${(preview.sha ?? "main").slice(0, 12)} previews ${files.map(({ change, path }) => `${change} ${path}`).join(", ")}`,
  );
}

/**
 * 18 — a browser-hosted client can read where to sign in.
 *
 * The 401 names the OAuth metadata in `WWW-Authenticate`. Cross-origin
 * JavaScript sees only the response headers listed in
 * `Access-Control-Expose-Headers`, so an endpoint that sets the header without
 * exposing it works for every server-side client and fails every browser one
 * (w23-routine/m32). Needs no credential: the probe is the anonymous 401, sent from a
 * `localhost` origin, which every deployment trusts.
 */
async function checkBrowserDiscovery(o: Options): Promise<CheckResult> {
  const v = verdict(
    "18 browser-discovery",
    "A cross-origin 401 exposes WWW-Authenticate to browser clients",
  );
  const res = await probe(`${o.baseUrl}${MCP_PATH}`, {
    method: "POST",
    headers: { ...jsonRpcHeaders(), Origin: "http://localhost" },
    body: INITIALIZE,
  });
  if (!res.ok) return v.fail(res.error);
  if (res.status !== 401) {
    return v.fail(
      `an anonymous POST returned ${res.status}, not 401, so the sign-in pointer could not be observed`,
    );
  }
  const exposed = (res.headers.get("access-control-expose-headers") ?? "")
    .split(",")
    .map((header) => header.trim().toLowerCase());
  if (!exposed.includes("www-authenticate")) {
    return v.fail(
      `Access-Control-Expose-Headers is ${JSON.stringify(res.headers.get("access-control-expose-headers"))}: a browser-hosted client cannot read WWW-Authenticate, so it cannot find the OAuth metadata`,
    );
  }
  return v.pass("WWW-Authenticate is exposed to a trusted cross-origin caller");
}

// --- runner ---------------------------------------------------------------

function readEnvFile(envFile: string): NodeJS.Dict<string> {
  return existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
}

/**
 * One line when a worker's credential variable is a near miss (w23-routine/235).
 *
 * The read-only credential has exactly one name, `QA_MCP_READ_ONLY_TOKEN`. A
 * `.env` that spells it `QA_MCP_TOKEN_READONLY` or `QA_MCP_READONLY_TOKEN` is
 * read as "no read-only credential", so check 5 skips and a skip looks like an
 * ordinary "none supplied". This names the variable the checklist reads next to
 * the one it found. It prints names only, never a value.
 */
export function readOnlyTokenHint(
  flags: { readonly readOnlyToken?: string },
  env: NodeJS.ProcessEnv,
  envFile = REPO_ENV_FILE,
): string | undefined {
  if (flags.readOnlyToken) return undefined;
  const fromFile = readEnvFile(envFile);
  const [canonical] = READ_ONLY_TOKEN_VARIABLES;
  if (fromFile[canonical] || env[canonical]) return undefined;
  const nearMiss = (name: string) => {
    const squashed = name.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return squashed.includes("MCP") && squashed.includes("READONLY");
  };
  const found = [
    ...Object.keys(fromFile).filter(nearMiss),
    ...Object.keys(env).filter(nearMiss),
  ];
  if (found.length === 0) return undefined;
  const names = [...new Set(found)].map((name) => `\`${name}\``).join(", ");
  return `note: ${names} is set, but the read-only credential is read only from \`${canonical}\`; the checks that need it will skip until it is set under that name.`;
}

/**
 * The credentials, kept off argv when the caller wants them off (w1/188).
 *
 * A token on the command line reaches shell history and process listings, so
 * QA could only run the checklist anonymously and skipped every authenticated
 * check. A flag still wins; otherwise each credential comes from the repository
 * root's `.env` when it names one, and from the environment when it does not.
 */
export function resolveTokens(
  flags: { readonly token?: string; readonly readOnlyToken?: string },
  env: NodeJS.ProcessEnv,
  envFile = REPO_ENV_FILE,
): { token?: string; readOnlyToken?: string } {
  const fromFile = readEnvFile(envFile);
  const first = (names: readonly string[]) => {
    for (const source of [fromFile, env]) {
      const name = names.find((candidate) => source[candidate]);
      if (name) return source[name];
    }
    return undefined;
  };
  return {
    token: flags.token ?? first(TOKEN_VARIABLES),
    readOnlyToken: flags.readOnlyToken ?? first(READ_ONLY_TOKEN_VARIABLES),
  };
}

function parseArgs(argv: string[]): Options {
  const positional = argv.filter((a) => !a.startsWith("--"));
  const flag = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const baseUrl = positional[0];
  if (!baseUrl) {
    console.error(
      "usage: yarn mcp:conformance <base-url> [--token <bcio_…>] [--read-only-token <bcio_…>] [--ledger <owner/name>]\n" +
        "  Without the flags, QA_MCP_TOKEN (or BEANCOUNT_MCP_TOKEN) and QA_MCP_READ_ONLY_TOKEN are read\n" +
        "  from the repository root's .env, then the environment, so no credential has to be on argv.\n" +
        "  e.g. yarn mcp:conformance http://localhost:4104",
    );
    process.exit(2);
  }
  const flags = { token: flag("token"), readOnlyToken: flag("read-only-token") };
  const hint = readOnlyTokenHint(flags, process.env);
  if (hint) console.error(hint);
  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    ...resolveTokens(flags, process.env),
    ledger: flag("ledger"),
  };
}

const MARK: Record<Outcome, string> = { pass: "PASS", fail: "FAIL", skip: "SKIP" };

/**
 * The checklist, in order. Exported so tests can drive an individual check
 * against a server they stand up themselves — the pass paths for checks 3–5
 * need a credential, which is exactly what a test can fabricate and an operator
 * running this by hand often cannot.
 */
export const CHECKS = [
  checkUnauthenticated,
  checkDiscovery,
  checkMethodRefusal,
  checkToolsList,
  checkScopeRefusal,
  checkErrorMasking,
  checkAdvertisedPath,
  checkOptionalUserId,
  checkDiscoveryWorkload,
  checkResultShape,
  checkPkceS256,
  checkIssParameter,
  checkRegistrationEndpoint,
  checkPublicClientAuth,
  checkResourceMatches,
  checkCimd,
  checkOutputSchemaConformance,
  checkBrowserDiscovery,
  checkRevertPreview,
] as const;

export type { CheckResult, Options, Outcome };

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  console.log(`MCP conformance — ${options.baseUrl}\n`);

  const results: CheckResult[] = [];
  // Sequential on purpose: several checks re-probe the endpoint, and a readable
  // transcript beats saving a few seconds on a ten-request run.
  for (const check of CHECKS) {
    const result = await check(options);
    results.push(result);
    console.log(`${MARK[result.outcome]}  ${result.id} — ${result.title}`);
    console.log(`        ${result.detail}\n`);
  }

  const failed = results.filter((r) => r.outcome === "fail");
  const skipped = results.filter((r) => r.outcome === "skip");
  console.log(
    `${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped`,
  );
  if (skipped.length) {
    console.log(
      `Skipped checks did not run — supply the credentials or flags named above to cover them.`,
    );
  }
  if (failed.length) {
    console.log(`\nFailed: ${failed.map((f) => f.id).join(", ")}`);
    process.exit(1);
  }
}

// Only when invoked as a command — importing this module (from a test, or to
// reuse one check) must not fire ten HTTP probes and call process.exit.
if (require.main === module) {
  void main();
}
