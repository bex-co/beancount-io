import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";

// w3-routine/691: a structured write aligns to the committed ledger's
// `currency-column`, read the way `GET .../fava-options` reads it: the last
// `fava-option` in the parsed stream, Fava's 61 without one.
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

const loadMock = loadCachedFileMapForRepo as jest.Mock;
const parseMock = parseLedgerFiles as jest.Mock;

const option = (date: string, name: string, value: string) => ({
  type: "custom",
  date,
  custom_type: "fava-option",
  values: [
    { type: "string", value: name },
    { type: "string", value },
  ],
  meta: {},
});

function service() {
  const giteaClientFactory = { getPublicApiClient: jest.fn(async () => ({})) };
  return new LedgerDataService(giteaClientFactory as never, {} as never);
}

beforeEach(() => {
  loadMock.mockReset();
  parseMock.mockReset();
  loadMock.mockResolvedValue({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
});

describe("getFavaOptions", () => {
  it("reads the ledger's currency-column, the last one winning", async () => {
    parseMock.mockResolvedValue({
      errors: [],
      options: {},
      directives: [
        option("2020-01-01", "currency-column", "70"),
        option("2021-01-01", "currency-column", "50"),
      ],
    });
    const options = await service().getFavaOptions({
      ledgerId: "alice/books",
      userId: undefined,
    });
    expect(options.currency_column).toBe(50);
    expect(loadMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "alice",
      "books",
      {},
    );
  });

  it("is Fava's 61 on a ledger that sets none", async () => {
    parseMock.mockResolvedValue({ errors: [], options: {}, directives: [] });
    const options = await service().getFavaOptions({
      ledgerId: "alice/books",
      userId: undefined,
    });
    expect(options.currency_column).toBe(61);
  });
});
