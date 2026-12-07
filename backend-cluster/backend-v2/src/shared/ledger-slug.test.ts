import {
  LEDGER_NAME_MAX,
  LEDGER_NAME_PATTERN,
  NEW_LEDGER_NAME_PATTERN,
  newLedgerNameRule,
} from "./ledger-slug";

const RULE =
  "A ledger name is lowercase letters, numbers, and underscores joined by single hyphens, with at least one letter or number";

/** The name a refusal tells the caller to use, read as an agent reads it. */
function offered(name: string): string | undefined {
  const message = newLedgerNameRule(name);
  expect(message.startsWith(RULE)).toBe(true);
  return /^; use '([^']*)'$/.exec(message.slice(RULE.length))?.[1];
}

/** The checks `createLedger` and `updateLedger` apply to a new name. */
function accepted(name: string): boolean {
  return name.length <= LEDGER_NAME_MAX && NEW_LEDGER_NAME_PATTERN.test(name);
}

/** mulberry32: a seeded generator, so a failure names a reproducible input. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Weighted toward what slugifying changes: case, spaces, hyphen runs, and
// characters it drops (dots and the service's dangerous `~` and `\`).
const ALPHABET = [
  ..."abcxyz019_",
  ..."ABCXYZ",
  ..."  --",
  ..."..~\\/#é€\t",
  "😀",
];

describe("newLedgerNameRule", () => {
  it.each([
    // w31-routine/397's names: over the limit, the whole slug was offered and then
    // refused for its length.
    ["Qa 20261206 " + "x".repeat(95), "qa-20261206-" + "x".repeat(88)],
    ["Qa-20261206--" + "y".repeat(90) + "--", "qa-20261206-" + "y".repeat(88)],
    // The cut lands on a hyphen, which no name ends with.
    ["A".repeat(99) + " Ledger", "a".repeat(99)],
    // Over the limit only before slugifying drops characters: kept whole.
    ["Ledger." + "!".repeat(100), "ledger"],
    // At the limit and under it, the whole slug, as before.
    ["Qa " + "z".repeat(97), "qa-" + "z".repeat(97)],
    ["My Ledger", "my-ledger"],
    ["a--b", "a-b"],
  ])("offers a name the same rules accept for %j", (name, use) => {
    expect(offered(name)).toBe(use);
    expect(accepted(use)).toBe(true);
  });

  it.each([
    // Cut to the limit, nothing but underscores is left.
    "_".repeat(LEDGER_NAME_MAX) + " A",
    "-",
    "_",
    "...",
  ])("offers no name when no valid one is left for %j", (name) => {
    expect(offered(name)).toBeUndefined();
  });

  it("offers only names that the create and update checks accept", () => {
    const random = generator(397);
    let offers = 0;
    for (let run = 0; run < 5000; run++) {
      const length = Math.floor(random() * 160);
      let name = "";
      for (let i = 0; i < length; i++) {
        name += ALPHABET[Math.floor(random() * ALPHABET.length)];
      }
      const use = offered(name);
      if (use === undefined) continue;
      offers++;
      const context = { name, use };
      expect({ ...context, accepted: accepted(use) }).toEqual({
        ...context,
        accepted: true,
      });
      expect(use).not.toBe(name);
      // The name it offers is one an existing ledger can be addressed by, and
      // the service stores it as sent: sent back, it gets no other offer.
      expect(LEDGER_NAME_PATTERN.test(use)).toBe(true);
      expect(offered(use)).toBeUndefined();
    }
    // Guard against a generator that never reaches the offer at all.
    expect(offers).toBeGreaterThan(1000);
  });
});
