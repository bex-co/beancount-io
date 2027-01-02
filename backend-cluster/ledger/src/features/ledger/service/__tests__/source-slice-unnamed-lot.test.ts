import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { findEntrySliceAsync } from "@/foundation/rustledger/source-slice-worker";
import { parseLedgerFiles, sliceSha256 } from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { paddedLedger } from "@/features/ledger/utils/__tests__/padded-ledger";
import { NewLedgerErrorsError } from "@/shared/errors";

// w31-routine/797: an edit that takes the lot off a sale committed as clean.
// The engine cannot boot under jest, so the parse is a stub.
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/features/ledger/operations/commit-ledger-files", () => ({
  ...jest.requireActual("@/features/ledger/operations/commit-ledger-files"),
  commitLedgerFiles: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));
jest.mock("@/foundation/rustledger/source-slice-worker", () => {
  const findEntrySliceAsync = jest.fn();
  return {
    findEntrySliceAsync,
    findEntrySlicesAsync: (files: unknown, entry: unknown, ids: string[]) =>
      Promise.all(ids.map((id) => findEntrySliceAsync(files, entry, id))),
  };
});

const loadMock = loadCachedFileMapForRepo as jest.Mock;
const commitMock = commitLedgerFiles as jest.Mock;
const parseMock = parseLedgerFiles as jest.Mock;
const findMock = findEntrySliceAsync as jest.Mock;

const SALE = [
  '2026-08-20 * "sell"',
  "  Assets:Broker -5 ACME {100 USD, 2026-08-03} @ 120 USD",
  "  Assets:Cash 600 USD",
  "  Income:Gains -100 USD",
].join("\n");
const NO_LOT = [
  '2026-08-21 * "old"',
  "  Assets:Broker -1 ACME @ 120 USD",
  "  Assets:Cash 120 USD",
].join("\n");
const MOVE = [
  '2026-08-22 * "transfer"',
  "  Assets:Broker -3 ACME {100 USD, 2026-08-03}",
  "  Assets:Other 3 ACME {100 USD, 2026-08-03}",
].join("\n");
const BALANCE = "2026-08-24 balance Assets:Bank 100.00 USD";
const BUY = [
  '2026-08-03 * "buy"',
  "  Assets:Broker 10 ACME {100 USD, 2026-08-03}",
  "  Assets:Cash -1000 USD",
].join("\n");
const MAIN = `${BUY}

${SALE}

${NO_LOT}

${MOVE}

2026-08-02 * "in"
  Assets:Bank 100.00 USD
  Equity:Opening

2026-08-24 * "out"
  Assets:Bank -5.00 USD
  Expenses:Food

2026-08-23 pad Assets:Bank Equity:Opening

${BALANCE}
`;

beforeEach(() => {
  commitMock.mockReset().mockResolvedValue({ commit: "c1" });
  loadMock.mockResolvedValue({
    files: { "main.bean": MAIN },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
  findMock.mockImplementation(
    async (files: Record<string, string>, _entry: string, block: string) => {
      const before = files["main.bean"]!.split(block)[0]!;
      const startLine = before.split("\n").length - 1;
      return {
        file: "main.bean",
        slice: block,
        sha256: sliceSha256(block),
        startLine,
        endLine: startLine + block.split("\n").length,
        localOccurrence: 0,
      };
    },
  );
  parseMock.mockImplementation(async (files: Record<string, string>) => ({
    ...paddedLedger(files["main.bean"]!),
    sourceDetails: {},
  }));
});

const service = () =>
  new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  );
const LEDGER = { ledgerId: "alice/main", userId: "user-1" };
const named = (block: string) => ({
  entryHash: block,
  sha256sum: sliceSha256(block),
});
const PREVIEW = { dryRun: true, allowInvalid: true };
const edit = (block: string, newContent: string, preview = false) =>
  service().updateSourceSlice({
    ...LEDGER,
    ...named(block),
    newContent,
    ...(preview && PREVIEW),
  });
const UNNAMED = "Assets:Broker -5 ACME @ 120 USD names no lot";
const withoutLot = SALE.replace(" {100 USD, 2026-08-03}", "");

describe("an edit that takes the lot off a sale", () => {
  it("is refused, naming the posting and where it is", async () => {
    await expect(edit(SALE, withoutLot)).rejects.toMatchObject({
      constructor: NewLedgerErrorsError,
      message: expect.stringMatching(
        new RegExp(`this edit would .*${UNNAMED}.*\\(main\\.bean:6\\)$`),
      ),
    });
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("previews as one new error", async () => {
    const { validation } = await edit(SALE, withoutLot, true);
    expect(validation).toMatchObject({
      errorsBefore: 0,
      errorsAfter: 1,
      newErrors: [{ message: expect.stringContaining(UNNAMED) }],
    });
  });

  it("is not what an edit of an entry that never named one does", async () => {
    await edit(NO_LOT, NO_LOT.replace('"old"', '"sold at last"'));
    expect(commitMock).toHaveBeenCalledTimes(1);
  });
});

// w31-routine/799: a transfer keeps the day its units were bought.
it("refuses an edit that takes the date off a lot the entry moves", async () => {
  const undated = MOVE.replace(/(Other .*), 2026-08-03/, "$1");
  await expect(edit(MOVE, undated)).rejects.toMatchObject({
    constructor: NewLedgerErrorsError,
    message: expect.stringContaining(
      "`Assets:Other 3 ACME {100 USD, 2026-08-03}`",
    ),
  });
  expect(commitMock).not.toHaveBeenCalled();
});

// w1/549 (hosted): a lot dated after the entry that buys it cannot happen.
it("refuses an edit that dates a lot after its entry", async () => {
  // Only the arrival's date moves: the lot it leaves keeps its own.
  const arrived = MOVE.replace(
    "Assets:Other 3 ACME {100 USD, 2026-08-03}",
    "Assets:Other 3 ACME {100 USD, 2027-08-03}",
  );
  await expect(edit(MOVE, arrived)).rejects.toMatchObject({
    constructor: NewLedgerErrorsError,
    message: expect.stringMatching(
      /opens a lot dated 2027-08-03.*`Assets:Other 3 ACME \{100 USD, 2026-08-03\}`/u,
    ),
  });
  expect(commitMock).not.toHaveBeenCalled();
});

// w31-routine/800: with the cash left to fill, it gets the cost of the lot.
it("refuses an edit that leaves the gain of a sale to no posting", async () => {
  const untaken = SALE.replace(" 600 USD\n  Income:Gains -100 USD", "");
  await expect(edit(SALE, untaken)).rejects.toMatchObject({
    constructor: NewLedgerErrorsError,
    message: expect.stringContaining("`Assets:Cash 600 USD`"),
  });
  expect(commitMock).not.toHaveBeenCalled();
});

// w31-routine/809: the amount with the fewest decimals rounds the open one.
it("refuses an edit that leaves a posting with no amount cents off", async () => {
  const rounded = `${BUY.replace("-1000 USD", "-1000.25 USD")}\n  Expenses:Fees 2.5 USD\n  Assets:Bank`;
  await expect(edit(BUY, rounded)).rejects.toMatchObject({
    constructor: NewLedgerErrorsError,
    message: expect.stringMatching(
      /would book -2\.2 USD to it, not the -2\.25 USD .*\(main\.bean:5\)$/,
    ),
  });
  expect(commitMock).not.toHaveBeenCalled();
});

// w31-routine/810: the card pays the weight, and the account gets the units.
it("refuses an edit that prices an amount in its own currency", async () => {
  const priced = BUY.replace(
    "-1000 USD",
    "-900 USD\n  Assets:Bank -100.00 USD @ 1 USD",
  );
  await expect(edit(BUY, priced)).rejects.toMatchObject({
    constructor: NewLedgerErrorsError,
    message: expect.stringMatching(
      /with no price: `Assets:Bank -100\.00 USD`.*\(main\.bean:4\)$/,
    ),
  });
  expect(commitMock).not.toHaveBeenCalled();
});

// w31-routine/801: the lot stays where it is, and a short opens at the other.
it("refuses an edit that sells a lot from an account that does not hold it", async () => {
  const elsewhere = SALE.replace("Assets:Broker", "Assets:Other");
  await expect(edit(SALE, elsewhere)).rejects.toMatchObject({
    constructor: NewLedgerErrorsError,
    message: expect.stringContaining(
      "`Assets:Broker -5 ACME {100 USD, 2026-08-03} @ 120 USD`",
    ),
  });
  expect(commitMock).not.toHaveBeenCalled();
});

// w31-routine/803: the sale and the transfer below it keep naming the lot.
describe("a write that takes a purchase from under a later entry", () => {
  const elsewhere = BUY.replace("Assets:Broker", "Assets:Other");
  const writes = {
    "an edit": (how = {}) =>
      service().updateSourceSlice({
        ...LEDGER,
        ...named(BUY),
        newContent: elsewhere,
        ...how,
      }),
    "a deletion": (how = {}) =>
      service().deleteSourceSlice({ ...LEDGER, ...named(BUY), ...how }),
    "a deletion of several": (how = {}) =>
      service().deleteMultiSourceSlices({
        ...LEDGER,
        entries: [named(BUY)],
        ...how,
      }),
  };

  it.each(Object.entries(writes))(
    "refuses %s, and names each at its line as the file stands",
    async (_, write) => {
      await expect(write()).rejects.toMatchObject({
        constructor: NewLedgerErrorsError,
        message: expect.stringMatching(
          /^this (?:edit|deletion) would introduce 2 .* the entry of 2026-08-20 "sell": .*\(main\.bean:6\); .* the entry of 2026-08-22 "transfer": .*\(main\.bean:15\)$/u,
        ),
      });
      expect(commitMock).not.toHaveBeenCalled();
      const { validation } = await write(PREVIEW);
      expect(validation.newErrors.map(({ code }) => code)).toEqual([
        "UNHELD_LOT",
        "UNHELD_LOT",
      ]);
      await write({ allowInvalid: true });
      expect(commitMock).toHaveBeenCalledTimes(1);
    },
  );

  it("takes a deletion of them all", async () => {
    await service().deleteMultiSourceSlices({
      ...LEDGER,
      entries: [BUY, SALE, MOVE].map(named),
    });
    expect(commitMock).toHaveBeenCalledTimes(1);
  });
});

// w31-routine/802: the pad makes it hold, and the day's posting counts twice.
it("refuses an edit that asserts a day's closing balance with a pad", async () => {
  await expect(
    edit(BALANCE, BALANCE.replace("100.00", "95.00")),
  ).rejects.toMatchObject({
    constructor: NewLedgerErrorsError,
    message: expect.stringContaining(
      "`2026-08-25 balance Assets:Bank 95.00 USD`",
    ),
  });
  const { validation } = await edit(
    BALANCE,
    `${BALANCE}\n  note: "kept"`,
    true,
  );
  expect(validation.newErrors).toEqual([]);
  expect(commitMock).not.toHaveBeenCalled();
});

// w31-routine/804: the pad puts back what the write takes out of the books.
describe("a write that leaves a balance to its pad", () => {
  const food = (date: string) =>
    `${date} * "food"\n  Assets:Bank -5.00 USD\n  Expenses:Food`;
  const TWICE = food("2026-08-19");
  const entries = [
    '2026-08-01 * "in"\n  Assets:Bank 100.00 USD\n  Equity:Opening',
    TWICE,
    food("2026-08-20"),
    "2026-08-19 pad Assets:Bank Equity:Opening",
    "2026-08-20 balance Assets:Bank 95.00 USD",
  ];
  beforeEach(() => {
    loadMock.mockResolvedValue({
      files: { "main.bean": entries.join("\n\n") },
      entryPoint: "main.bean",
      repoPaths: ["main.bean"],
      managedPrices: [],
      managedPricePaths: [],
    });
  });

  it.each<[string, (how?: object) => Promise<{ validation: object }>]>([
    [
      "an edit",
      (how = {}) =>
        service().updateSourceSlice({
          ...LEDGER,
          ...named(TWICE),
          newContent: `${TWICE.replace("Bank", "Cash")}\n  note: "a line more"`,
          ...how,
        }),
    ],
    [
      "a deletion",
      (how = {}) =>
        service().deleteSourceSlice({ ...LEDGER, ...named(TWICE), ...how }),
    ],
    [
      "a deletion of several",
      (how = {}) =>
        service().deleteMultiSourceSlices({
          ...LEDGER,
          entries: [named(TWICE)],
          ...how,
        }),
    ],
  ])("refuses %s, at the balance's line as it stands", async (_, write) => {
    await expect(write()).rejects.toMatchObject({
      constructor: NewLedgerErrorsError,
      message: expect.stringMatching(
        /^this (?:edit|deletion) would introduce 1 .*This write leaves only a pad to make the balance of 2026-08-20 hold: .*`2026-08-21 balance Assets:Bank 95\.00 USD`.*\(main\.bean:15\)$/u,
      ),
    });
    expect(commitMock).not.toHaveBeenCalled();
    expect(await write(PREVIEW)).toMatchObject({
      validation: {
        newErrors: [{ code: "CLOSING_DAY_BALANCE", source: { lineno: 15 } }],
      },
    });
    await write({ allowInvalid: true });
    expect(commitMock).toHaveBeenCalledTimes(1);
  });

  it("takes a deletion with the balance and its pad", async () => {
    await service().deleteMultiSourceSlices({
      ...LEDGER,
      entries: [TWICE, entries[3]!, entries[4]!].map(named),
    });
    expect(commitMock).toHaveBeenCalledTimes(1);
  });
});

it("refuses an edit to a balance that fails, with the reason as its hint", async () => {
  await expect(
    edit(BALANCE, "2026-08-20 balance Assets:Cash -400 USD"),
  ).rejects.toMatchObject({
    message: expect.stringContaining("Balance failed for Assets:Cash"),
    metadata: {
      details: {
        hint: expect.stringContaining(
          "`2026-08-21 balance Assets:Cash -400 USD`",
        ),
      },
    },
  });
});
