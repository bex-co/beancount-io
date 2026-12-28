import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

/**
 * The ledger service owns `pattern-complexity.ts`. Packages import nothing from
 * each other, so the dashboard keeps a copy, compared here as backend-v2's
 * `python-pattern.test.ts` compares its own.
 */
describe("pattern-complexity.ts", () => {
  it("is the same file as the ledger service's", () => {
    const ledgerCopy = join(
      __dirname,
      "../../../../../../backend-cluster/ledger/src/foundation/rustledger/pattern-complexity.ts",
    );
    const dashboardCopy = join(__dirname, "../pattern-complexity.ts");
    expect(readFileSync(dashboardCopy, "utf8")).toBe(
      readFileSync(ledgerCopy, "utf8"),
    );
  });
});
