import { MAX_BATCH_SIZE } from "@modelcontextprotocol/sdk/server/requestBody.js";
import {
  MCP_HANDSHAKE_OP_ID,
  MCP_TRANSPORT_OP_ID,
  type RouteCharge,
} from "@/server/api/rate-limit";

/**
 * How this mount wants its requests charged (w2/014).
 *
 * The limiter used to know that one route string was MCP, that MCP bodies are
 * JSON-RPC, and which methods are ceremony — three facts about this feature
 * living in `server/rest/rate-limit-middleware.ts`. They live here now, where
 * JSON-RPC is already understood, and the limiter is back to "look up the op,
 * charge its budget".
 */

/**
 * JSON-RPC methods that are handshake traffic, not work.
 *
 * A client must `initialize`, acknowledge, and list what is available before
 * it can call anything — that is protocol overhead the caller did not choose,
 * and charging a session's budget for it means a client that merely connects
 * has already spent part of its allowance (w2/m28). Everything these methods
 * can lead to is metered where it happens: `tools/call` and `resources/read`
 * each charge their own op. `resources/list` is deliberately absent — it
 * enumerates ledgers and source files, which is real work, and its list
 * callbacks charge the matching resource op.
 */
const MCP_HANDSHAKE_METHODS: ReadonlySet<string> = new Set([
  "initialize",
  "notifications/initialized",
  "tools/list",
  "resources/templates/list",
  // Prompt discovery is the same shape as `tools/list`: a static enumeration
  // that reaches no service (w2/008). `prompts/get` is deliberately absent —
  // it is the caller choosing to do something, even if the something it
  // returns is text.
  "prompts/list",
  "ping",
]);

/**
 * Whether one JSON-RPC message is handshake traffic. Anything that is not a
 * message naming a handshake method — work, a response, a malformed member —
 * is charged as work.
 */
export function isMcpHandshakeMessage(message: unknown): boolean {
  return (
    typeof message === "object" &&
    message !== null &&
    MCP_HANDSHAKE_METHODS.has(
      (message as { method?: unknown }).method as string,
    )
  );
}

/**
 * What a given MCP request spends: one unit per JSON-RPC message, of the
 * handshake bucket for a handshake message and of the transport budget for
 * anything else (w31-routine/477).
 *
 * Handshake traffic moves to its own generous bucket rather than being waved
 * through: the previous exemption was total, so an unlimited stream of
 * `{"method":"ping"}` cost a credential nothing at the one limiter that is
 * meant to be unbypassable (w2/014). Charging per message is what keeps a
 * batch from being a discount: one POST used to cost one unit however many
 * messages it carried, so a batch of 100 `tools/list` cost what one did. A
 * batch now costs exactly what its messages cost as separate POSTs.
 *
 * A body the route refuses before any message runs — an empty batch, one over
 * {@link MAX_BATCH_SIZE} messages, or no JSON-RPC at all — costs one transport
 * unit, like any other refused request. Counting the members of a batch that
 * will never run would only let a 2 MiB body of tiny messages spend a whole
 * minute's budget, and refuse with `429` the request the route would have
 * told how to fix.
 */
export function mcpRateLimitPolicy(body: unknown): RouteCharge[] {
  const messages = Array.isArray(body) ? body : [body];
  if (messages.length === 0 || messages.length > MAX_BATCH_SIZE) {
    return [{ opId: MCP_TRANSPORT_OP_ID, units: 1 }];
  }
  const handshake = messages.filter(isMcpHandshakeMessage).length;
  const work = messages.length - handshake;
  return [
    ...(handshake > 0 ? [{ opId: MCP_HANDSHAKE_OP_ID, units: handshake }] : []),
    ...(work > 0 ? [{ opId: MCP_TRANSPORT_OP_ID, units: work }] : []),
  ];
}
