import { readFileSync } from "fs";
import path from "path";

/**
 * The ledger service owns `pattern-complexity.ts`. Packages import nothing from
 * each other, so mobile keeps a copy, compared here as backend-v2's
 * `python-pattern.test.ts` compares its own.
 */
describe("pattern-complexity.ts", () => {
  it("is the same file as the ledger service's", () => {
    const ledgerCopy = path.resolve(
      __dirname,
      "../../../../backend-cluster/ledger/src/foundation/rustledger/pattern-complexity.ts",
    );
    const mobileCopy = path.resolve(__dirname, "../pattern-complexity.ts");
    expect(
      readFileSync(mobileCopy, "utf8") === readFileSync(ledgerCopy, "utf8"),
    ).toBe(true);
  });
});
