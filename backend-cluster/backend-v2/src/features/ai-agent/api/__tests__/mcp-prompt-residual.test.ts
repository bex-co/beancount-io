import type { Identity } from "@/server/api/identity";
import { MCP_PROMPTS, renderPrompt } from "../mcp-prompts";

/**
 * w31-routine/422. The prompt tells the agent to report a failing
 * assertion's residual and never to compute money itself, so it names where
 * the preview states it: the ledger service ends a failed balance's message
 * with the residual as bean-check words it, `(0.25 too little)`.
 */
const identity: Identity = {
  userId: "user-123",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_1",
};

describe("reconcile-account says where a failing assertion's residual is", () => {
  it("in the preview's new error, in bean-check's words", () => {
    const descriptor = MCP_PROMPTS.find(
      (prompt) => prompt.name === "reconcile-account",
    )!;
    const text = renderPrompt(descriptor, {}, identity).replace(/\s+/g, " ");
    expect(text).toContain(
      "A failing assertion shows in the preview's `validation.newErrors`, its message ending in the residual as bean-check words it (`… got 49.75 USD (0.25 too little)`)",
    );
    expect(text).toContain("report the residual its error states");
    expect(text).toContain("Do not compute money in your head");
  });
});
