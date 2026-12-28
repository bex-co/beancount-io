// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Zod's test for whether it may compile schemas is `new Function("")`, which
// the page's Content-Security-Policy reports (and, enforced, blocks) on every
// page that builds an object schema.

describe("zod without compiled schemas", () => {
  it("builds and parses object schemas without making a function from text", async () => {
    const compile = vi.spyOn(globalThis, "Function");
    await import("../zod-jitless");
    const { z } = await import("zod");
    const schema = z.object({ next: z.string().optional() });
    expect(schema.parse({ next: "/ledger" })).toEqual({ next: "/ledger" });
    expect(compile).not.toHaveBeenCalled();
    compile.mockRestore();
  });

  it("is set before the router's imports build any schema", () => {
    const source = readFileSync(
      resolve(__dirname, "../../../router.tsx"),
      "utf8",
    );
    expect(/^import\s[^;]*;/m.exec(source)?.[0]).toBe(
      'import "./common/lib/zod-jitless";',
    );
  });
});
