import { describe, expect, it } from "vitest";
import { buildAgentLoginNextUrl } from "../agent-login-next-url";

describe("buildAgentLoginNextUrl", () => {
  it("carries a link's q and language when there is no new text", () => {
    expect(
      buildAgentLoginNextUrl("/ledger/alice/book/agent?q=hello&lang=fr"),
    ).toBe("/ledger/alice/book/agent?q=hello&lang=fr");
  });

  it("uses the typed question and preserves the other parameters and fragment", () => {
    const next = buildAgentLoginNextUrl(
      "/ledger/alice/book/agent?q=old&lang=fr&time=2025#composer",
      "Quel solde + intérêts? 20% & frais\nDeuxième ligne",
    );
    const url = new URL(next, "https://example.test");
    expect(url.pathname).toBe("/ledger/alice/book/agent");
    expect(url.hash).toBe("#composer");
    expect(url.searchParams.get("q")).toBe(
      "Quel solde + intérêts? 20% & frais\nDeuxième ligne",
    );
    expect(url.searchParams.get("lang")).toBe("fr");
    expect(url.searchParams.get("time")).toBe("2025");
  });

  it("returns to an empty composer after the linked question is erased", () => {
    expect(
      buildAgentLoginNextUrl("/ledger/alice/book/agent?q=hello", " "),
    ).toBe("/ledger/alice/book/agent");
  });
});
