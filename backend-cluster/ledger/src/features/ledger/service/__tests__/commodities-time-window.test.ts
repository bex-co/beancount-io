import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { BadUserInputError } from "@/shared/errors";

/**
 * The commodities read under a `time` filter keeps what Fava 1.31's
 * `api/commodities?time=…` keeps (w3-routine/m69): the pairs and their settled
 * points come from the whole ledger, each pair keeps the points dated inside
 * `[begin, end)`, and a pair with none left is omitted. Every expectation
 * below is Fava 1.31's answer for the same ledger.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

const loadMock = loadCachedFileMapForRepo as jest.Mock;
const parseMock = parseLedgerFiles as jest.Mock;

const price = (
  date: string,
  base: string,
  number: string,
  quote: string,
): DirectiveJson =>
  ({
    type: "price",
    date,
    currency: base,
    amount: { number, currency: quote },
  }) as DirectiveJson;

const DIRECTIVES = [
  price("2015-06-01", "OLD", "5.00", "USD"),
  price("2015-12-31", "GLD", "100.00", "USD"),
  price("2016-01-01", "GLD", "101.00", "USD"),
  price("2016-12-31", "GLD", "102.00", "USD"),
  price("2017-01-01", "GLD", "103.00", "USD"),
  // EUR is quoted against USD three times before 2016 and the other way once
  // in it, so the pair stays EUR/USD inside the year as well.
  price("2015-03-01", "EUR", "1.10", "USD"),
  price("2015-04-01", "EUR", "1.12", "USD"),
  price("2015-05-01", "EUR", "1.14", "USD"),
  price("2016-02-01", "USD", "0.80", "EUR"),
];

function commodities(time?: string) {
  const giteaClientFactory = { getPublicApiClient: jest.fn() };
  return new LedgerDataService(
    giteaClientFactory as never,
    {} as never,
  ).getCommodities({ ledgerId: "alice/main", userId: "user-1", time });
}

const points = (pairs: Awaited<ReturnType<typeof commodities>>) =>
  Object.fromEntries(
    pairs.map((pair) => [
      `${pair.base}/${pair.quote}`,
      pair.prices.map((point) => [point.date, point.value]),
    ]),
  );

beforeEach(() => {
  loadMock.mockReset();
  parseMock.mockReset();
  loadMock.mockResolvedValue({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    managedPrices: [],
  });
  parseMock.mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"] },
    directiveCount: DIRECTIVES.length,
    directives: DIRECTIVES,
  });
});

const EVERY_POINT = {
  "EUR/USD": [
    ["2015-03-01", "1.10"],
    ["2015-04-01", "1.12"],
    ["2015-05-01", "1.14"],
    ["2016-02-01", "1.25"],
  ],
  "GLD/USD": [
    ["2015-12-31", "100.00"],
    ["2016-01-01", "101.00"],
    ["2016-12-31", "102.00"],
    ["2017-01-01", "103.00"],
  ],
  "OLD/USD": [["2015-06-01", "5.00"]],
};

it.each([undefined, ""])("keeps every point with time %p", async (time) => {
  expect(points(await commodities(time))).toEqual(EVERY_POINT);
});

it("keeps a year's points, from the pairs the whole ledger settles", async () => {
  expect(points(await commodities("2016"))).toEqual({
    "EUR/USD": [["2016-02-01", "1.25"]],
    "GLD/USD": [
      ["2016-01-01", "101.00"],
      ["2016-12-31", "102.00"],
    ],
  });
});

it("includes a range's last day", async () => {
  expect(points(await commodities("2015-12-31 - 2016-01-01"))).toEqual({
    "GLD/USD": [
      ["2015-12-31", "100.00"],
      ["2016-01-01", "101.00"],
    ],
  });
});

it("returns no pairs for a window without prices", async () => {
  await expect(commodities("2030")).resolves.toEqual([]);
});

it("refuses a time it cannot read as bad input", async () => {
  await expect(commodities("nonsense")).rejects.toBeInstanceOf(
    BadUserInputError,
  );
});
