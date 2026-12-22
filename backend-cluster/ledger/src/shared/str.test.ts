import { createLedgerId, parseLedgerId } from "./str";

describe("str utilities", () => {
  describe("createLedgerId and parseLedgerId", () => {
    it("should create a ledger ID as owner/name", () => {
      expect(createLedgerId("john", "my-ledger")).toBe("john/my-ledger");
    });

    it("should create and parse a ledger ID", () => {
      const owner = "john";
      const name = "my-ledger";

      const ledgerId = createLedgerId(owner, name);
      const parsed = parseLedgerId(ledgerId);

      expect(parsed.ledgerOwner).toBe(owner);
      expect(parsed.ledgerName).toBe(name);
    });

    it("should handle owner and name with special characters", () => {
      const owner = "user_123";
      const name = "ledger-2024";

      const ledgerId = createLedgerId(owner, name);
      const parsed = parseLedgerId(ledgerId);

      expect(parsed.ledgerOwner).toBe(owner);
      expect(parsed.ledgerName).toBe(name);
    });

    it("should reject additional path separators", () => {
      expect(() => parseLedgerId("owner/my/ledger")).toThrow(
        "exactly one separator",
      );
    });

    it.each([
      "../owner/ledger",
      "owner/../ledger",
      "./ledger",
      "owner/.",
      "owner/..",
      "owner/%2e%2e",
      "owner\\admin/ledger",
      "owner/ledger%2Fother",
      "owner/ledger?ref=main",
    ])("should reject unsafe owner/repo path input %s", (value) => {
      expect(() => parseLedgerId(value)).toThrow("Invalid ledger ID");
    });

    it("should throw error when parsing empty ID", () => {
      expect(() => parseLedgerId("")).toThrow("Ledger ID cannot be empty");
    });

    it("should throw error when parsing ID without separator", () => {
      expect(() => parseLedgerId("no-separator-here")).toThrow(
        "Invalid ledger ID: must contain '/' separator",
      );
    });

    it("should throw error when owner is empty", () => {
      expect(() => parseLedgerId("/ledger-name")).toThrow(
        "Invalid ledger ID: owner and name cannot be empty",
      );
    });

    it("should throw error when name is empty", () => {
      expect(() => parseLedgerId("owner/")).toThrow(
        "Invalid ledger ID: owner and name cannot be empty",
      );
    });
  });
});
