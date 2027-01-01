import {
  findLookalikes,
  type BookedPosting,
  type StagedPosting,
} from "../lookalike-entries";

const row = (
  transactionId: string,
  over: Partial<StagedPosting> = {},
): StagedPosting => ({
  transactionId,
  date: "2026-12-20",
  description: "MTA*NYCT PAYGO",
  account: "Assets:Bank",
  number: "-2.90",
  currency: "USD",
  allowDuplicate: false,
  isBeside: () => false,
  ...over,
});
const entry = (
  entryId: string,
  over: Partial<BookedPosting> = {},
): BookedPosting => ({
  entryId,
  date: "2026-12-20",
  payee: null,
  narration: "MTA*NYCT PAYGO",
  account: "Assets:Bank",
  number: "-2.90",
  currency: "USD",
  importIds: [],
  ...over,
});
const pairs = (rows: StagedPosting[], postings: BookedPosting[]) =>
  Object.fromEntries(
    [...findLookalikes(rows, postings)].map(([id, { entryId }]) => [
      id,
      entryId,
    ]),
  );
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;

describe("findLookalikes (w31-routine/779)", () => {
  it("pairs as many equal rows as there are entries, each on its own day", () => {
    const days = [1, 2, 3, 4, 5];
    const rows = days.map((n) => row(`row${n}`, { date: day(n) }));
    const entries = days.map((n) => entry(`entry${n}`, { date: day(n) }));
    expect(pairs(rows, entries)).toEqual(
      Object.fromEntries(days.map((n) => [`row${n}`, `entry${n}`])),
    );
    // The fare of the fifth is not that of the fourth, which has its own row.
    expect(pairs(rows, entries.slice(0, 4))).not.toHaveProperty("row5");
  });

  it("counts an entry once, also one that posts the amount twice", () => {
    expect(pairs([row("a"), row("b")], [entry("one"), entry("one")])).toEqual({
      a: "one",
    });
  });

  it("is quiet about what the bank sends beside the row", () => {
    const sent = new Set(["plaid:1", "plaid:2"]);
    const isBeside = ({ importIds }: BookedPosting) =>
      importIds.some((id) => sent.has(id));
    const entries = [
      entry("first", { importIds: ["plaid:1"] }),
      entry("transfer", { importIds: ["csv:sha256:1f", "plaid:2"] }),
    ];
    expect(pairs([row("a", { isBeside })], entries)).toEqual({});
    const unknown = entry("before", { importIds: ["plaid:0"] });
    expect(pairs([row("a", { isBeside })], [...entries, unknown])).toEqual({
      a: "before",
    });
  });

  it("prefers the nearest day, then shared words, then the row that has an answer", () => {
    const near = row("near", { date: day(21), description: "OTHER" });
    const far = row("far", { date: day(22) });
    expect(pairs([far, near], [entry("one")])).toEqual({ near: "one" });

    const other = row("other", { description: "BAKERY", allowDuplicate: true });
    expect(pairs([other, row("same")], [entry("one")])).toEqual({
      same: "one",
    });
    // So that the second of two equal charges is not asked about as well.
    expect(
      pairs([row("a"), row("b", { allowDuplicate: true })], [entry("one")]),
    ).toEqual({ b: "one" });
  });

  it("reads an amount by its value", () => {
    const written = ["-2.9", "-2.900", "-02.90"].map((number) =>
      entry(number, { number }),
    );
    for (const one of written)
      expect(pairs([row("a")], [one])).toHaveProperty("a");
    expect(pairs([row("a")], [entry("more", { number: "-2.901" })])).toEqual(
      {},
    );
  });

  it("takes texts in any script, and none at all", () => {
    const rows = [
      row("a", { description: "ACME" }),
      row("b", { description: "寿司之神 12" }),
    ];
    expect(
      pairs(rows, [entry("one", { payee: "寿司之神", narration: null })]),
    ).toEqual({ b: "one" });
    expect(
      pairs(
        [row("a", { description: "" })],
        [entry("one", { narration: null })],
      ),
    ).toEqual({ a: "one" });
  });
});
