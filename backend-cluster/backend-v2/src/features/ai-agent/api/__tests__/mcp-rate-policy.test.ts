import Router from "@koa/router";
import { MAX_BATCH_SIZE } from "@modelcontextprotocol/sdk/server/requestBody.js";
import { isMcpHandshakeMessage, mcpRateLimitPolicy } from "../mcp-rate-policy";
import { MCP_ENDPOINT_PATH, setMcpRoute } from "../mcp-route";
import {
  MCP_HANDSHAKE_OP_ID,
  MCP_TRANSPORT_OP_ID,
  clearRouteRateLimitPolicies,
  rateLimitChargesFor,
} from "@/server/api/rate-limit";
import { requestOpId } from "@/server/api/rest-op-id";

/**
 * w2/014 — the mount owns the policy, and the op id is tied to the route.
 *
 * The limiter used to know that one hand-copied route string was MCP, that
 * MCP bodies are JSON-RPC, and which methods are ceremony. Renaming the route
 * would have re-charged the handshake with no test failing; this is that test.
 */

const handshake = (units: number) => ({ opId: MCP_HANDSHAKE_OP_ID, units });
const work = (units: number) => ({ opId: MCP_TRANSPORT_OP_ID, units });
const messages = (n: number, method: string) =>
  Array.from({ length: n }, (_, i) => ({ jsonrpc: "2.0", id: i, method }));

describe("the MCP mount's rate-limit policy", () => {
  afterEach(() => clearRouteRateLimitPolicies());

  it("charges handshake traffic to the handshake op and work to the transport op", () => {
    expect(
      mcpRateLimitPolicy({ jsonrpc: "2.0", method: "initialize", id: 1 }),
    ).toEqual([handshake(1)]);
    expect(
      mcpRateLimitPolicy({ jsonrpc: "2.0", method: "tools/call", id: 1 }),
    ).toEqual([work(1)]);
  });

  it("registers itself under the op id of the path it actually mounts", () => {
    // The tie the note asked for: if the route moves and the budget key does
    // not, this fails rather than the handshake quietly re-joining the
    // session's budget.
    const router = new Router();
    setMcpRoute(
      router,
      {} as never,
      {} as never,
      (() => {
        throw new Error("not built in this test");
      }) as never,
    );

    expect(requestOpId(["POST"], MCP_ENDPOINT_PATH, "POST")).toBe(
      MCP_TRANSPORT_OP_ID,
    );
    expect(
      rateLimitChargesFor(MCP_TRANSPORT_OP_ID, { method: "initialize" }),
    ).toEqual([handshake(1)]);
    expect(
      rateLimitChargesFor(MCP_TRANSPORT_OP_ID, { method: "tools/call" }),
    ).toEqual([work(1)]);
  });

  it.each([
    "initialize",
    "notifications/initialized",
    "tools/list",
    "resources/templates/list",
    "prompts/list",
    "ping",
  ])("treats %s as handshake traffic", (method) => {
    expect(isMcpHandshakeMessage({ jsonrpc: "2.0", method, id: 1 })).toBe(true);
  });

  it.each([
    "tools/call",
    "resources/read",
    // Enumerating ledgers and source files is real work; its handler charges
    // each listed template's resource op.
    "resources/list",
    "prompts/get",
  ])("charges %s, which is work rather than handshake", (method) => {
    expect(isMcpHandshakeMessage({ jsonrpc: "2.0", method, id: 1 })).toBe(
      false,
    );
  });

  // w31-routine/477: one unit per POST let a batch of 100 `tools/list` cost
  // what one did.
  it("charges every message of a batch, each to its own bucket", () => {
    expect(mcpRateLimitPolicy(messages(100, "tools/list"))).toEqual([
      handshake(100),
    ]);
    expect(mcpRateLimitPolicy(messages(100, "prompts/get"))).toEqual([
      work(100),
    ]);
    // A real call must not ride along inside a batch at the cheaper rate, and
    // the handshake beside it is not waived either.
    expect(
      mcpRateLimitPolicy([
        { method: "initialize" },
        { method: "tools/list" },
        { method: "tools/call" },
      ]),
    ).toEqual([handshake(2), work(1)]);
  });

  it("charges a response, or a member it cannot read, as work", () => {
    expect(
      mcpRateLimitPolicy([
        { method: "ping" },
        { jsonrpc: "2.0", id: 1, result: {} },
        "not json-rpc",
        null,
      ]),
    ).toEqual([handshake(1), work(3)]);
  });

  it("charges one unit for a body the route refuses before any message runs", () => {
    expect(mcpRateLimitPolicy(undefined)).toEqual([work(1)]);
    expect(mcpRateLimitPolicy("not json-rpc")).toEqual([work(1)]);
    expect(mcpRateLimitPolicy([])).toEqual([work(1)]);
    expect(mcpRateLimitPolicy(messages(MAX_BATCH_SIZE + 1, "ping"))).toEqual([
      work(1),
    ]);
    expect(mcpRateLimitPolicy(messages(45_000, "ping"))).toEqual([work(1)]);
  });
});
