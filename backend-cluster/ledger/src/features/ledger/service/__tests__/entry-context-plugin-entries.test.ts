import type { DirectiveJson } from "@rustledger/wasm";
import { NotFoundError, OperationNotAllowedError } from "@/shared/errors";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { findEntrySliceAsync } from "@/foundation/rustledger/source-slice-worker";
import {
  buildEntryIdMap,
  parseLedgerFiles,
  seedDirectiveSourceIds,
  sliceSha256,
  type EntrySlice,
} from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";

/**
 * w31-routine/440: Beancount's own plugins run inside the engine, so the
 * entries they add (an `implicit_prices` price, an `auto_accounts` open, …)
 * carry no provenance. The journal listed each with a hash, and Entry Context
 * and every source write answered NOT_FOUND with a hint to read a fresh hash
 * from that same journal. Each now opens on the text of the entry it comes
 * from, named by `generated_from`, as Fava 1.31 opens a drawn price on its
 * transaction; an edit or delete of it is refused and never acts on that
 * entry. A hash the journal does not list is still NOT_FOUND.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

jest.mock("@/features/ledger/operations/commit-ledger-files", () => {
  const actual = jest.requireActual(
    "@/features/ledger/operations/commit-ledger-files",
  );
  return { ...actual, commitLedgerFiles: jest.fn() };
});

jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

jest.mock("@/foundation/rustledger/source-slice-worker", () => {
  const findEntrySliceAsync = jest.fn();
  return {
    findEntrySliceAsync,
    findEntrySlicesAsync: (
      files: unknown,
      entryPoint: unknown,
      hashes: string[],
    ) =>
      Promise.all(
        hashes.map((hash) => findEntrySliceAsync(files, entryPoint, hash)),
      ),
  };
});

const findMock = findEntrySliceAsync as jest.Mock;
const commitMock = commitLedgerFiles as jest.Mock;

const usd = (number: string) => ({ number, currency: "USD" });
const open = (date: string, account: string) =>
  ({ type: "open", date, account, currencies: [] }) as unknown as DirectiveJson;
const close = (date: string, account: string) =>
  ({ type: "close", date, account }) as unknown as DirectiveJson;
const zeroBalance = (date: string, account: string) =>
  ({
    type: "balance",
    date,
    account,
    amount: usd("0"),
  }) as unknown as DirectiveJson;
const transaction = (
  date: string,
  narration: string,
  postings: { account: string; units: object; price?: object }[],
) =>
  ({
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings,
  }) as unknown as DirectiveJson;

/**
 * A ledger whose written entries have text and whose plugin entry has none:
 * `written` maps each written entry to its source text.
 */
interface Fixture {
  written: Map<DirectiveJson, string>;
  added: DirectiveJson;
  source: DirectiveJson;
  /** `plugin` lines of the entry point. */
  header?: string;
}

const fx = transaction("2026-01-02", "fx", [
  {
    account: "Assets:Fx",
    units: { number: "10", currency: "QAIPR" },
    price: usd("1.10"),
  },
  { account: "Equity:Open", units: usd("-11.00") },
]);
const auto = transaction("2026-01-03", "auto", [
  { account: "Expenses:Auto", units: usd("1.00") },
  { account: "Equity:Open", units: usd("-1.00") },
]);
const drain = transaction("2026-01-03", "out", [
  { account: "Assets:Cash", units: usd("-5") },
  { account: "Equity:Open", units: usd("5") },
]);
const exchange = transaction("2026-01-02", "fx", [
  { account: "Assets:Usd", units: usd("-110") },
  { account: "Equity:FX:USD", units: usd("110") },
  { account: "Equity:FX:EUR", units: { number: "-99", currency: "EUR" } },
  { account: "Assets:Eur", units: { number: "99", currency: "EUR" } },
]);
const oldClose = close("2026-02-01", "Assets:Old");
const cashClose = close("2026-02-01", "Assets:Cash");

const FX = '2026-01-02 * "fx"\n  Assets:Fx  10 QAIPR @ 1.10 USD\n  Equity:Open';
const AUTO = '2026-01-03 * "auto"\n  Expenses:Auto  1.00 USD\n  Equity:Open';
const DRAIN =
  '2026-01-03 * "out"\n  Assets:Cash  -5 USD\n    closing: TRUE\n  Equity:Open';
const EXCHANGE =
  '2026-01-02 * "fx"\n  Assets:Usd  -110 USD @ 0.9 EUR\n  Assets:Eur';
const OLD_CLOSE = "2026-02-01 close Assets:Old";
const CASH_CLOSE = "2026-02-01 close Assets:Cash";

const subClose = close("2026-02-01", "Assets:Old:Sub");

const fixtures: Record<string, Fixture> = {
  "an implicit_prices price, on the transaction that draws it": {
    written: new Map([[fx, FX]]),
    added: {
      type: "price",
      date: "2026-01-02",
      currency: "QAIPR",
      amount: usd("1.1"),
    } as unknown as DirectiveJson,
    source: fx,
  },
  "an auto_accounts open, on the first entry that names its account": {
    written: new Map([[auto, AUTO]]),
    added: open("2026-01-03", "Expenses:Auto"),
    source: auto,
  },
  "a currency_accounts open, on the transaction it books a leg of": {
    written: new Map([[exchange, EXCHANGE]]),
    added: open("2026-01-01", "Equity:FX:EUR"),
    source: exchange,
  },
  "a close_tree close, on its parent's close": {
    written: new Map([[oldClose, OLD_CLOSE]]),
    added: subClose,
    source: oldClose,
  },
  "a check_drained balance, on its account's close": {
    written: new Map([[cashClose, CASH_CLOSE]]),
    added: zeroBalance("2026-02-02", "Assets:Cash"),
    source: cashClose,
  },
  "a check_drained balance of a close close_tree added, on the parent's close":
    {
      written: new Map([[oldClose, OLD_CLOSE]]),
      added: zeroBalance("2026-02-02", "Assets:Old:Sub"),
      source: oldClose,
    },
  "a check_closing balance, on the transaction that marks it": {
    written: new Map([[drain, DRAIN]]),
    added: zeroBalance("2026-01-04", "Assets:Cash"),
    source: drain,
  },
};

function streamOf(fixture: Fixture): DirectiveJson[] {
  const stream = [...fixture.written.keys(), fixture.added];
  // close_tree's close, which the drained balance's source chain crosses.
  if (fixture.added.type === "balance" && fixture.source === oldClose) {
    stream.splice(1, 0, subClose);
  }
  return stream.sort((a, b) => a.date.localeCompare(b.date));
}

function serviceFor(
  directives: DirectiveJson[],
  written: ReadonlyMap<DirectiveJson, string>,
  main = "2026-01-01 open Equity:Open\n",
) {
  seedDirectiveSourceIds(directives);
  const ids = buildEntryIdMap(directives);
  const slices = new Map<string, EntrySlice>();
  let line = 0;
  for (const [directive, text] of written) {
    const id = ids.get(directive)!;
    slices.set(id, {
      file: "main.bean",
      slice: text,
      sha256: sliceSha256(text),
      startLine: line,
      endLine: line + text.split("\n").length,
      localOccurrence: 0,
    });
    line += text.split("\n").length + 1;
  }
  (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
    files: { "main.bean": main },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
  (parseLedgerFiles as jest.Mock).mockResolvedValue({ directives, errors: [] });
  findMock.mockReset();
  findMock.mockImplementation(
    async (_files: unknown, _entryPoint: unknown, id: string) =>
      slices.get(id) ?? null,
  );
  commitMock.mockReset();
  return {
    ids,
    service: new LedgerJournalService(
      { getPublicApiClient: jest.fn() } as never,
      {} as never,
    ),
  };
}

const ledgerId = "alice/main";
const REFUSAL =
  "Operation 'edit generated entry' not allowed: a plugin adds this entry to the ledger, so it has no text of its own in any ledger file; edit or delete the entry it comes from, which its entry context names as generated_from";

/** Every source write of `entryHash`, each started when called. */
function writes(
  service: LedgerJournalService,
  entryHash: string,
  sha256sum: string,
): (() => Promise<unknown>)[] {
  const write = { ledgerId, userId: "user-1", entryHash, sha256sum };
  const entries = [{ entryHash, sha256sum }];
  return [
    () =>
      service.updateSourceSlice({
        ...write,
        newContent: "2026-01-09 open Assets:Other",
      }),
    () => service.deleteSourceSlice({ ...write, dryRun: true }),
    () =>
      service.deleteMultiSourceSlices({ ledgerId, userId: "user-1", entries }),
    () =>
      service.moveSourceSlices({
        ledgerId,
        userId: "user-1",
        entries,
        toPath: "other.bean",
        includeFrom: "main.bean",
      }),
  ];
}

describe.each(Object.entries(fixtures))("%s", (_label, fixture) => {
  it("opens with generated_from and the text of the entry it comes from", async () => {
    const directives = streamOf(fixture);
    const { ids, service } = serviceFor(directives, fixture.written);
    const text = fixture.written.get(fixture.source)!;
    const context = await service.getContext({
      ledgerId,
      userId: undefined,
      entryHash: ids.get(fixture.added)!,
    });
    expect(context).toMatchObject({
      entry: { date: fixture.added.date, meta: { filename: "main.bean" } },
      generated_from: ids.get(fixture.source),
      slice: text,
      sha256sum: sliceSha256(text),
      document_file: null,
    });
  });

  it("refuses an edit or delete of it, even with its source's checksum, and acts on nothing", async () => {
    const directives = streamOf(fixture);
    const { ids, service } = serviceFor(directives, fixture.written);
    const sha256sum = sliceSha256(fixture.written.get(fixture.source)!);
    for (const write of writes(service, ids.get(fixture.added)!, sha256sum)) {
      const attempt = write();
      await expect(attempt).rejects.toBeInstanceOf(OperationNotAllowedError);
      await expect(attempt).rejects.toThrow(REFUSAL);
    }
    // No write so much as looked for the source's text.
    expect(findMock.mock.calls.map((call) => call[2])).not.toContain(
      ids.get(fixture.source),
    );
    expect(commitMock).not.toHaveBeenCalled();
  });
});

describe("a hash the journal does not list", () => {
  it.each([
    ["no plugin", "2026-01-01 open Equity:Open\n"],
    [
      "a fava plugin declared",
      'plugin "fava.plugins.amortize_over"\n2026-01-01 open Equity:Open\n',
    ],
  ])("stays NOT_FOUND, with %s", async (_label, main) => {
    const { service } = serviceFor([fx], new Map([[fx, FX]]), main);
    const stale = "0123456789abcdef0123456789abcdef";
    await expect(
      service.getContext({ ledgerId, userId: undefined, entryHash: stale }),
    ).rejects.toBeInstanceOf(NotFoundError);
    for (const write of writes(service, stale, sliceSha256(FX))) {
      await expect(write()).rejects.toBeInstanceOf(NotFoundError);
    }
  });
});

describe("a listed entry with no text and no source to name", () => {
  it("opens with no text, and an edit or delete of it is refused", async () => {
    // A price no transaction draws: no source to open it on.
    const orphan = {
      type: "price",
      date: "2026-01-05",
      currency: "QAIPR",
      amount: usd("2"),
    } as unknown as DirectiveJson;
    const directives = [fx, orphan];
    const { ids, service } = serviceFor(directives, new Map([[fx, FX]]));
    const entryHash = ids.get(orphan)!;
    const context = await service.getContext({
      ledgerId,
      userId: undefined,
      entryHash,
    });
    expect(context).toMatchObject({
      entry: { date: "2026-01-05" },
      slice: "",
      sha256sum: "",
      generated_from: null,
      document_file: null,
    });
    for (const write of writes(service, entryHash, sliceSha256(FX))) {
      await expect(write()).rejects.toThrow(
        "Operation 'edit' not allowed: this entry has no text of its own",
      );
    }
    expect(commitMock).not.toHaveBeenCalled();
  });
});
