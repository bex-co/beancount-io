import type { DirectiveJson } from "@rustledger/wasm";
import { undateInterpolatedLots } from "@/foundation/rustledger/interpolated-lot-dates";

/**
 * w6/m14: stock fills a posting's units after booking, with a cost that has
 * no date; 0.25 dates it. The live check is `scripts/units-currency-inference.ts`.
 */
const SOURCE = [
  '2026-08-21 * "buy"',
  "  Assets:Broker  5 QAV {100.00 USD}",
  "  Assets:Cash",
  "",
  '2026-08-24 * "cover"',
  "  Assets:Broker  {110.00 USD}",
  "  Assets:Cash  -550.00 USD",
  "",
  '2026-08-25 * "dated"',
  "  Assets:Broker  {110.00 USD, 2026-08-01}",
  "  Assets:Cash  -550.00 USD",
  "",
].join("\n");

const transaction = (date: string, narration: string, costDate: string) =>
  ({
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Broker",
        units: { number: "5", currency: "QAV" },
        cost: {
          number: { kind: "per_unit", value: "110.00" },
          currency: "USD",
          date: costDate,
        },
      },
      { account: "Assets:Cash", units: { number: "-550.00", currency: "USD" } },
    ],
  }) as unknown as DirectiveJson;

describe("undateInterpolatedLots", () => {
  it("takes the date off a lot whose units the source leaves out, and only that", () => {
    const directives = [
      transaction("2026-08-21", "buy", "2026-08-21"),
      transaction("2026-08-24", "cover", "2026-08-24"),
      transaction("2026-08-25", "dated", "2026-08-01"),
    ];
    undateInterpolatedLots(directives, { "main.bean": SOURCE }, "main.bean");
    const dates = directives.map((directive) =>
      directive.type === "transaction"
        ? directive.postings[0]?.cost?.date
        : undefined,
    );
    expect(dates).toEqual(["2026-08-21", undefined, "2026-08-01"]);
  });

  it.each([
    ["a flagged posting", "  ! Assets:Broker  {110.00 USD}"],
    ["a posting with its currency alone", "  Assets:Broker  QAV {110.00 USD}"],
    ["a futures currency", "  Assets:Broker  /6E {110.00 USD}"],
  ])("takes the date off %s whose units are left out", (_label, posting) => {
    const source = [
      '2026-08-24 * "cover"',
      posting,
      "  Assets:Cash  -550.00 USD",
      "",
    ].join("\n");
    const directives = [transaction("2026-08-24", "cover", "2026-08-24")];
    undateInterpolatedLots(directives, { "main.bean": source }, "main.bean");
    expect(
      directives[0]?.type === "transaction"
        ? directives[0].postings[0]?.cost?.date
        : "",
    ).toBeUndefined();
  });

  it("leaves two transactions written alike as the engine booked them", () => {
    const twice = `${SOURCE}${SOURCE.split("\n").slice(4, 8).join("\n")}\n`;
    const directives = [transaction("2026-08-24", "cover", "2026-08-24")];
    undateInterpolatedLots(directives, { "main.bean": twice }, "main.bean");
    expect(
      directives[0]?.type === "transaction"
        ? directives[0].postings[0]?.cost?.date
        : undefined,
    ).toBe("2026-08-24");
  });
});
