import {
  loadCachedFileMapForRepo,
  overlayProjectedManagedPrices,
} from "@/foundation/clients/load-cached-ledger-file-map";
import { hashEntry, parseLedgerFiles } from "@/foundation/rustledger";
import { discoverDocuments } from "@/foundation/rustledger/document-discovery";
import { reconcileDocumentErrors } from "@/foundation/rustledger/document-validation";
import { reportUrlIncludes } from "@/foundation/rustledger/url-include-errors";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { bookedLedger } from "@/features/ledger/utils/__tests__/booked-ledger";

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
  overlayProjectedManagedPrices: jest.fn(),
}));

jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

const loadMock = loadCachedFileMapForRepo as jest.Mock;
const overlayMock = overlayProjectedManagedPrices as jest.Mock;
const parseMock = parseLedgerFiles as jest.Mock;

const MAIN = [
  "2020-01-01 open Expenses:Food USD",
  "2020-01-01 open Assets:Cash USD",
  "",
].join("\n");

/** Repository blobs the projection may read, served at any ref. */
const repoGetContents = jest.fn();

function service() {
  const giteaClientFactory = {
    getPublicApiClient: jest.fn(async () => ({ repos: { repoGetContents } })),
  };
  return new LedgerDataService(giteaClientFactory as never, {} as never);
}

/** A committed repository whose `.bean` files the load read, and all its blobs. */
function committed(
  files: Record<string, string>,
  blobs: Record<string, string>,
) {
  loadMock.mockResolvedValue({
    files,
    entryPoint: "main.bean",
    repoPaths: Object.keys({ ...files, ...blobs }),
    managedPrices: [],
    managedPricePaths: [],
    ref: "c0ffee",
  });
  repoGetContents.mockImplementation(
    async (_owner: string, _repo: string, path: string) => {
      const text = blobs[decodeURIComponent(path)];
      if (text === undefined) throw { status: 404 };
      return { data: { encoding: "base64", content: b64(text) } };
    },
  );
}

beforeEach(() => {
  loadMock.mockReset();
  parseMock.mockReset();
  repoGetContents.mockReset();
  loadMock.mockResolvedValue({
    files: { "main.bean": MAIN },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
  parseMock.mockResolvedValue({ errors: [] });
  overlayMock.mockReset();
  overlayMock.mockImplementation(async (files) => ({
    files,
    managedPrices: [],
  }));
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

describe("checkProjectedErrors", () => {
  it("overlays updated contents onto the repo file map", async () => {
    const extra =
      "2026-09-01 *\n  Expenses:Food 1.00 USD\n  Assets:Cash -1.00 USD\n";
    await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: b64(`${MAIN}\n${extra}`) }],
    });
    expect(parseMock).toHaveBeenCalledTimes(1);
    expect(parseMock.mock.calls[0]?.[0]).toEqual({
      "main.bean": `${MAIN}\n${extra}`,
    });
    expect(parseMock.mock.calls[0]?.[1]).toBe("main.bean");
  });

  it.each(["__proto__", "constructor"])(
    "projects a new file named %s",
    async (path) => {
      const main = `${MAIN}include "${path}"\n`;
      await service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [
          { path: "main.bean", content: b64(main) },
          { path, content: b64("; new\n") },
        ],
      });
      expect(Object.entries(parseMock.mock.calls[0]?.[0])).toEqual([
        ["main.bean", main],
        [path, "; new\n"],
      ]);
    },
  );

  it("projects a deletion by dropping the path", async () => {
    loadMock.mockResolvedValue({
      files: {
        "main.bean": `${MAIN}include "extra.bean"\n`,
        "extra.bean": "2020-01-01 open Assets:Other USD\n",
      },
      entryPoint: "main.bean",
      repoPaths: ["main.bean", "extra.bean"],
      managedPrices: [],
      managedPricePaths: [],
    });
    await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "extra.bean", content: null }],
    });
    expect(parseMock.mock.calls[0]?.[0]).toEqual({
      "main.bean": `${MAIN}include "extra.bean"\n`,
    });
  });

  // w31-routine/022: the load fetched only the non-`.bean` files the committed
  // includes reach, so a write that added an include of another one was
  // refused "Included file not found" although the commit loads it.
  describe("a committed file the load never reached", () => {
    const LIST = 'include "y.bean"\n';
    const Y =
      "2026-08-30 *\n  Expenses:Food 1.00 USD\n  Assets:Cash -1.00 USD\n";
    const LDG =
      "2026-08-31 *\n  Expenses:Food 2.00 USD\n  Assets:Cash -2.00 USD\n";
    const include = (target: string) =>
      service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [
          { path: "main.bean", content: b64(`${MAIN}include "${target}"\n`) },
        ],
      });
    const projected = () => parseMock.mock.calls[0]?.[0];

    beforeEach(() =>
      committed(
        { "main.bean": MAIN, "qa/y.bean": Y },
        {
          "qa/list.txt": LIST,
          "qa/extra.ldg": LDG,
          "qa/more.ldg": LDG,
          "qa/notes.md": "# not included\n",
        },
      ),
    );

    it("is read from the load's commit when a write includes it", async () => {
      await include("qa/list.txt");
      expect(projected()).toEqual({
        "main.bean": `${MAIN}include "qa/list.txt"\n`,
        "qa/y.bean": Y,
        "qa/list.txt": LIST,
      });
      expect(repoGetContents).toHaveBeenCalledTimes(1);
      expect(repoGetContents).toHaveBeenCalledWith(
        "alice",
        "main",
        "qa/list.txt",
        { ref: "c0ffee" },
      );
    });

    it("is read for every match of a glob include", async () => {
      await include("qa/*.ldg");
      expect(Object.keys(projected())).toEqual([
        "main.bean",
        "qa/y.bean",
        "qa/extra.ldg",
        "qa/more.ldg",
      ]);
    });

    it("is read through the includes of a file it reaches", async () => {
      committed(
        { "main.bean": MAIN },
        { "a.txt": 'include "sub/b.dat"\n', "sub/b.dat": LDG },
      );
      await include("a.txt");
      expect(projected()).toMatchObject({ "sub/b.dat": LDG });
    });

    it("stays missing when the repository has no such file", async () => {
      await include("qa/nope.txt");
      await include("qa/*.dat");
      expect(repoGetContents).not.toHaveBeenCalled();
      expect(Object.keys(parseMock.mock.calls[1]?.[0])).toEqual([
        "main.bean",
        "qa/y.bean",
      ]);
    });

    it("stays deleted when the write deletes it", async () => {
      await service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [
          { path: "qa/list.txt", content: null },
          { path: "main.bean", content: b64(`${MAIN}include "qa/*.txt"\n`) },
        ],
      });
      expect(repoGetContents).not.toHaveBeenCalled();
      expect(projected()).not.toHaveProperty("qa/list.txt");
    });

    it("counts toward the loaded files projectedSourceFiles lists", async () => {
      const sources = await service().projectedSourceFiles({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [
          {
            path: "main.bean",
            content: b64(`${MAIN}include "qa/list.txt"\n`),
          },
        ],
      });
      expect(sources).toEqual(["main.bean", "qa/list.txt", "qa/y.bean"]);
    });
  });

  // w31-routine/027: the projection checked `document` paths, documents roots and
  // discovery against the committed tree, so a write that deleted or moved a
  // document file previewed clean and its commit reported the errors.
  describe("a document file the write deletes, moves or adds", () => {
    const STATEMENT = "docs/Assets/Cash/2026-09-01.statement.txt";
    const DOCUMENTS = `${MAIN}option "documents" "docs"\n2026-10-05 document Assets:Cash "ref.txt"\n`;
    const write = (path: string, text: string) => ({
      path,
      content: b64(text),
    });
    const remove = (path: string) => ({ path, content: null });
    const preview = async (
      overlays: { path: string; content: string | null }[],
    ) =>
      (
        await service().checkProjectedErrors({
          ledgerId: "alice/main",
          userId: "user-1",
          overlays,
        })
      ).map(
        (error) =>
          `${error.source?.filename}:${error.source?.lineno} ${error.code} ${error.message}`,
      );

    beforeEach(() => {
      committed(
        { "main.bean": DOCUMENTS },
        { [STATEMENT]: "statement\n", "ref.txt": "reference\n" },
      );
      // The engine's half of the document checks, run on the paths the parse
      // is given: it reports every `document` line E8001, which the service
      // keeps only for a file missing from them, and the service's discovery
      // reports a documents root with nothing under it.
      parseMock.mockImplementation(
        async (
          files: Record<string, string>,
          entryPoint: string,
          options: { repoPaths?: string[] },
        ) => {
          const source = files[entryPoint] ?? "";
          const named = [
            ...source.matchAll(/^\S+ document \S+ "([^"]+)"$/gmu),
          ].map((match) => ({
            message: `Document file not found: ${match[1]}`,
            code: "E8001",
            phase: "validate",
            hint: null,
            file: entryPoint,
            line: source.slice(0, match.index).split("\n").length,
            column: null,
            end_line: null,
            end_column: null,
            severity: "error" as const,
          }));
          const opened = [
            {
              type: "open" as const,
              date: "2020-01-01",
              account: "Assets:Cash",
              currencies: ["USD"],
            },
          ];
          return {
            errors: [
              ...discoverDocuments(
                opened,
                source,
                entryPoint,
                options.repoPaths,
              ).errors,
              ...reconcileDocumentErrors(named, options.repoPaths),
            ],
          };
        },
      );
    });

    it("previews the committed files clean", async () => {
      expect(await preview([write("main.bean", DOCUMENTS)])).toEqual([]);
    });

    it("reports the root a deletion empties", async () => {
      expect(await preview([remove(STATEMENT)])).toEqual([
        "main.bean:3 E7006 Document root 'docs' does not exist",
      ]);
    });

    it("reports the file a deletion removes from under a `document`", async () => {
      expect(await preview([remove("ref.txt")])).toEqual([
        "main.bean:4 E8001 Document file not found: ref.txt",
      ]);
    });

    it("reports both when a rename moves each file away", async () => {
      expect(
        await preview([
          write("moved/2026-09-01.statement.txt", "statement\n"),
          remove(STATEMENT),
          write("elsewhere/ref.txt", "reference\n"),
          remove("ref.txt"),
        ]),
      ).toEqual([
        "main.bean:3 E7006 Document root 'docs' does not exist",
        "main.bean:4 E8001 Document file not found: ref.txt",
      ]);
      expect(parseMock.mock.calls[0]?.[2].repoPaths).toEqual([
        "main.bean",
        "moved/2026-09-01.statement.txt",
        "elsewhere/ref.txt",
      ]);
    });

    it("lets the last change to a path in the write decide whether it exists", async () => {
      expect(
        await preview([remove("ref.txt"), write("ref.txt", "reference\n")]),
      ).toEqual([]);
      expect(
        await preview([write("ref.txt", "reference\n"), remove("ref.txt")]),
      ).toEqual(["main.bean:4 E8001 Document file not found: ref.txt"]);
    });

    // w31-routine/393: a `document` naming a folder exists while a file is in it.
    it("reports a `document` folder once a deletion empties it", async () => {
      const folder = DOCUMENTS.replace('"ref.txt"', '"docs/Assets"');
      committed({ "main.bean": folder }, { [STATEMENT]: "statement\n" });
      expect(await preview([write("main.bean", folder)])).toEqual([]);
      expect(await preview([remove(STATEMENT)])).toEqual([
        "main.bean:3 E7006 Document root 'docs' does not exist",
        "main.bean:4 E8001 Document file not found: docs/Assets",
      ]);
    });

    it("finds the files a write adds with the root and the `document`", async () => {
      committed({ "main.bean": MAIN }, {});
      expect(
        await preview([
          write("main.bean", DOCUMENTS),
          write(STATEMENT, "statement\n"),
          write("ref.txt", "reference\n"),
        ]),
      ).toEqual([]);
      expect(await preview([write("main.bean", DOCUMENTS)])).toEqual([
        "main.bean:3 E7006 Document root 'docs' does not exist",
        "main.bean:4 E8001 Document file not found: ref.txt",
      ]);
    });

    // w31-routine/430: a receipt the entries' own commit creates is no ledger
    // text, so it is named by path alone, and its bytes are never parsed.
    it("finds a file the write adds without text, parsing none of it", async () => {
      committed({ "main.bean": MAIN }, { [STATEMENT]: "statement\n" });
      const errors = await service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [write("main.bean", DOCUMENTS)],
        addedFiles: ["ref.txt", "ref.txt"],
      });
      expect(errors).toEqual([]);
      expect(parseMock.mock.calls[0]?.[2].repoPaths).toEqual([
        "main.bean",
        STATEMENT,
        "ref.txt",
      ]);
      expect(Object.keys(parseMock.mock.calls[0]?.[0])).toEqual(["main.bean"]);
    });
  });

  // w1/221: the load overlaid feeds for committed includes only, so a write
  // that added one previewed it as "managed price source is unavailable".
  it("resolves the managed includes of the projection, not of the commit", async () => {
    const VIRTUAL = "https:/beancount.io/prices/BTC-USD";
    loadMock.mockResolvedValue({
      files: {
        "main.bean": `${MAIN}include "https://beancount.io/prices/BTC-USD"\n`,
        [VIRTUAL]: "2026-09-15 price BTC 76000 USD\n",
      },
      entryPoint: "main.bean",
      repoPaths: ["main.bean"],
      managedPrices: [],
      managedPricePaths: [VIRTUAL],
    });
    const added = `${MAIN}include "https://beancount.io/prices/ETH-USD"\n`;
    const feeds = { [VIRTUAL.replace("BTC", "ETH")]: "eth feed\n" };
    overlayMock.mockImplementation(async (files) => ({
      files: { ...files, ...feeds },
      managedPrices: [],
    }));
    await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: b64(added) }],
    });
    // The committed feed is dropped before the overlay resolves the new one.
    expect(overlayMock).toHaveBeenCalledWith(
      { "main.bean": added },
      "main.bean",
      expect.anything(),
    );
    expect(parseMock.mock.calls[0]?.[0]).toEqual({
      "main.bean": added,
      ...feeds,
    });
  });

  // w31-routine/670: the overlay's records were dropped, so a wrong pair read
  // as an outage and pointed at a status that does not list a refused write.
  it("names why a managed include has no prices, before the commit and after it", async () => {
    const url = (alias: string) => `https://beancount.io/prices/${alias}`;
    const written = ["VTI", "BTC-USD"]
      .map((alias) => `include "${url(alias)}"\n`)
      .join("");
    const source = (alias: string, refused: boolean, error: string) => ({
      includedFrom: [{ file: "main.bean", line: 3, target: url(alias) }],
      refused,
      error,
    });
    const managedPrices = [
      source("VTI", true, "no such price pair; choose one"),
      source("BTC-USD", false, "fetch failed (http): HTTP 503"),
    ];
    overlayMock.mockImplementation(async (files) => ({ files, managedPrices }));
    parseMock.mockImplementation(async (files: Record<string, string>) => ({
      directives: [],
      options: {},
      errors: reportUrlIncludes(
        ["VTI", "BTC-USD"].map((alias, index) => ({
          message: `failed to read included file https:/beancount.io/prices/${alias}: not found`,
          file: "main.bean",
          line: 3 + index,
        })) as never,
        files,
      ),
    }));
    const expected = [
      `include "${url("VTI")}": no such price pair; choose one`,
      `include "${url("BTC-USD")}": managed price source is unavailable; no validated price feed could be fetched yet: fetch failed (http): HTTP 503`,
    ];
    const ledger = { ledgerId: "alice/main", userId: "user-1" };

    const previewed = await service().checkProjectedErrors({
      ...ledger,
      overlays: [{ path: "main.bean", content: b64(`${MAIN}${written}`) }],
    });
    expect(previewed.map(({ message }) => message)).toEqual(expected);

    loadMock.mockResolvedValue({
      files: { "main.bean": `${MAIN}${written}` },
      entryPoint: "main.bean",
      repoPaths: ["main.bean"],
      managedPrices,
      managedPricePaths: [],
    });
    const committedErrors = await service().getErrors(ledger);
    expect(committedErrors.map(({ message }) => message)).toEqual(expected);
  });

  it("resolves no feeds for a projection without the entry point", async () => {
    await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: null }],
    });
    expect(overlayMock).not.toHaveBeenCalled();
  });

  // w23-routine/031: the engine threw on the missing entry point, so a preview of
  // deleting main.bean answered SERVICE_UNAVAILABLE.
  it("reports a projection without the entry point as an error, not a throw", async () => {
    const errors = await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: null }],
    });
    expect(errors).toEqual([
      expect.objectContaining({
        message: expect.stringContaining(
          "Entry point main.bean does not exist",
        ),
        severity: "error",
      }),
    ]);
    expect(parseMock).not.toHaveBeenCalled();
  });

  it("returns the mapped errors, code and engine hint included", async () => {
    // The code is what a consumer classifies on (w2/013) — dropping it here
    // is what forced backend-v2 to regex "does not balance" out of the prose.
    parseMock.mockResolvedValue({
      errors: [
        {
          message: "Transaction does not balance: residual 1.50 USD",
          code: "E3001",
          hint: "add the missing posting",
          file: "main.bean",
          line: 5,
        },
      ],
    });
    const errors = await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: b64(MAIN) }],
    });
    expect(errors).toEqual([
      {
        message: "Transaction does not balance: residual 1.50 USD",
        code: "E3001",
        hint: "add the missing posting",
        severity: "error",
        source: { filename: "main.bean", lineno: 5 },
      },
    ]);
  });

  it("reports a null code for an error the engine did not code", async () => {
    parseMock.mockResolvedValue({
      errors: [{ message: "something else", file: "main.bean", line: 1 }],
    });
    const [error] = await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: b64(MAIN) }],
    });
    expect(error.code).toBeNull();
    expect(error.hint).toBeNull();
  });

  // w31-routine/805: a transfer that is recorded late takes the lot of a sale
  // that the ledger has.
  it("holds the entries a write adds against the ledger it finds", async () => {
    const lot = "{100 USD, 2024-03-01}";
    const entry = (date: string, name: string, ...postings: string[]) =>
      `${[`${date} * "${name}"`, ...postings].join("\n  ")}\n`;
    const main = [
      entry(
        "2024-03-01",
        "buy",
        "Assets:Broker 10 ACME {100 USD}",
        "Assets:Cash -1000 USD",
      ),
      entry(
        "2026-08-24",
        "sell",
        `Assets:Broker -10 ACME ${lot} @ 120 USD`,
        "Assets:Cash 1200 USD",
        "Income:Gains -200 USD",
      ),
    ].join("");
    const late = entry(
      "2025-05-05",
      "transfer",
      `Assets:Broker -10 ACME ${lot}`,
      `Assets:Other 10 ACME ${lot}`,
    );
    committed({ "main.bean": main }, {});
    parseMock.mockImplementation(
      async (
        files: Record<string, string>,
        _entryPoint: string,
        { includeSourceDetails }: { includeSourceDetails?: boolean },
      ) => {
        const { directives } = bookedLedger(
          files["main.bean"]!,
          includeSourceDetails === true,
        );
        directives.sort((a, b) => a.date.localeCompare(b.date));
        return { directives, errors: [] };
      },
    );
    const check = (written?: object[]) =>
      service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [{ path: "main.bean", content: b64(main + late) }],
        ...(written && { written: written as never }),
      });
    const startLine = main.split("\n").length - 1;

    expect(
      await check([{ file: "main.bean", startLine, lineCount: 3 }]),
    ).toEqual([
      expect.objectContaining({
        code: "UNHELD_LOT",
        message: expect.stringContaining(
          'takes the lot from under the entry of 2026-08-24 "sell"',
        ),
        source: { filename: "main.bean", lineno: 5 },
      }),
    ]);
    // A file write and an import give no lines, and are not judged.
    expect(await check()).toEqual([]);
  });

  it("refuses unsafe paths and oversized projections", async () => {
    await expect(
      service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [{ path: "../escape.bean", content: b64("x") }],
      }),
    ).rejects.toThrow();
    expect(parseMock).not.toHaveBeenCalled();
    // The byte cap bounds the parse; the file count is not capped (w23-routine/206).
    await expect(
      service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [{ path: "big.bean", content: b64("x".repeat(5_000_001)) }],
      }),
    ).rejects.toThrow(/exceed/);
  });

  it("previews more than 50 files, as the commit accepts them", async () => {
    await expect(
      service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: Array.from({ length: 120 }, (_, i) => ({
          path: `many/f${i}.bean`,
          content: b64("; x\n"),
        })),
      }),
    ).resolves.toEqual([]);
    expect(Object.keys(parseMock.mock.calls[0][0])).toHaveLength(121);
  });

  it("refuses to project onto a managed price feed's virtual file", async () => {
    const virtual = "https:/beancount.io/prices/BTC-USD";
    loadMock.mockResolvedValue({
      files: { "main.bean": MAIN, [virtual]: "2026-09-15 price BTC 1 USD\n" },
      entryPoint: "main.bean",
      repoPaths: ["main.bean"],
      managedPrices: [],
      managedPricePaths: [virtual],
    });
    await expect(
      service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [
          { path: virtual, content: b64("2026-09-15 price BTC 2 USD\n") },
        ],
      }),
    ).rejects.toThrow(
      `Operation 'edit managed price source' not allowed: ${virtual} is a managed price feed resolved from a URL include and is read-only`,
    );
    expect(parseMock).not.toHaveBeenCalled();
  });
});

// w31-routine/400: the load reads a committed file with `TextDecoder`, which drops a
// leading byte-order mark, so a marked file loads clean. The projection kept
// the mark in each written file, and the engine read line 1 as `Invalid
// token: '\uFEFF;'`: every write that kept the mark was refused.
const BOM = "\uFEFF";
const FIRST_LINES = [
  ["a comment", "; probe file\n"],
  ["an option", 'option "operating_currency" "USD"\n'],
  ["a pushtag", "pushtag #qa\n"],
  ["a dated entry", "2026-08-17 open Assets:Bank USD\n"],
  ["a wrong date", "2026-13-01 open Assets:Bank USD\n"],
] as const;

describe("a file that starts with a byte-order mark", () => {
  describe.each(FIRST_LINES)("whose first line is %s", (_first, line) => {
    const text = `${line}${MAIN}`;

    it("projects a write that keeps the mark as the load read the file", async () => {
      // What the load read of the committed, marked files.
      const main = `${line}${MAIN}include "qa/marked.bean"\n`;
      committed({ "main.bean": main, "qa/marked.bean": text }, {});
      const appended = `${text}2026-09-01 close Assets:Bank\n`;
      await service().checkProjectedErrors({
        ledgerId: "alice/main",
        userId: "user-1",
        overlays: [
          { path: "qa/marked.bean", content: b64(`${BOM}${appended}`) },
          { path: "main.bean", content: b64(`${BOM}${main}`) },
        ],
      });
      expect(parseMock.mock.calls[0]?.[0]).toEqual({
        "main.bean": main,
        "qa/marked.bean": appended,
      });
    });

    it("checks a guided setup's marked files without the mark", async () => {
      await service().checkLedgerFiles({
        files: [
          { path: "main.bean", content: b64(`${BOM}${text}`) },
          { path: "other.bean", content: b64(`${BOM}${text}`) },
        ],
      });
      expect(parseMock.mock.calls[0]?.[0]).toEqual({
        "main.bean": text,
        "other.bean": text,
      });
    });
  });

  it("drops only the one mark the file starts with, as the load does", async () => {
    const kept = `${BOM}${MAIN}; a mark mid-file ${BOM}stays\n`;
    await service().checkProjectedErrors({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: b64(`${BOM}${kept}`) }],
    });
    expect(parseMock.mock.calls[0]?.[0]).toEqual({ "main.bean": kept });
  });
});

// w23-routine/048: a guided setup's files have no repository to project onto yet.
describe("checkLedgerFiles", () => {
  it("parses exactly the given files from main.bean", async () => {
    parseMock.mockResolvedValue({
      errors: [{ message: "Duplicate open", file: "main.bean", line: 4 }],
    });
    const errors = await service().checkLedgerFiles({
      files: [{ path: "main.bean", content: b64(MAIN) }],
    });
    expect(parseMock.mock.calls[0]?.[0]).toEqual({ "main.bean": MAIN });
    expect(parseMock.mock.calls[0]?.[1]).toBe("main.bean");
    expect(loadMock).not.toHaveBeenCalled();
    expect(errors).toEqual([
      expect.objectContaining({
        message: "Duplicate open",
        source: { filename: "main.bean", lineno: 4 },
      }),
    ]);
  });

  it("parses a file named __proto__ with the rest", async () => {
    await service().checkLedgerFiles({
      files: [
        { path: "main.bean", content: b64(MAIN) },
        { path: "__proto__", content: b64("; new\n") },
      ],
    });
    expect(Object.entries(parseMock.mock.calls[0]?.[0])).toEqual([
      ["main.bean", MAIN],
      ["__proto__", "; new\n"],
    ]);
  });

  it.each([
    [[{ path: "other.bean", content: b64(MAIN) }], "entry point main.bean"],
    [[{ path: "../x.bean", content: b64(MAIN) }], "Invalid file path"],
    [[{ path: "main.bean", content: null }], "must carry text content"],
  ])("refuses %j", async (files, message) => {
    await expect(
      service().checkLedgerFiles({ files: files as never }),
    ).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      message: expect.stringContaining(message),
    });
    expect(parseMock).not.toHaveBeenCalled();
  });
});

// w23-routine/060: a write locates the entries it committed in the projected ledger.
describe("projectedEntryIds", () => {
  const extra =
    '2026-09-01 * "lunch"\n  Expenses:Food 1.00 USD\n  Assets:Cash -1.00 USD\n';
  const lunch = {
    type: "transaction",
    date: "2026-09-01",
    flag: "*",
    narration: "lunch",
    tags: [],
    links: [],
    postings: [],
  };

  it("parses the projection with source details and resolves each range", async () => {
    parseMock.mockResolvedValue({
      errors: [],
      directives: [lunch],
      sourceDetails: {
        [hashEntry(lunch as never)]: { filename: "main.bean", lineno: 4 },
      },
    });
    const ids = await service().projectedEntryIds({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: b64(`${MAIN}\n${extra}`) }],
      ranges: [
        { file: "main.bean", startLine: 3, lineCount: 3 },
        { file: "main.bean", startLine: 0, lineCount: 1 },
      ],
    });
    expect(parseMock.mock.calls[0]?.[0]).toEqual({
      "main.bean": `${MAIN}\n${extra}`,
    });
    expect(parseMock.mock.calls[0]?.[2]).toMatchObject({
      includeSourceDetails: true,
    });
    expect(ids).toEqual([hashEntry(lunch as never), null]);
  });

  it("answers nothing for a projection without its entry point", async () => {
    const ids = await service().projectedEntryIds({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "main.bean", content: null }],
      ranges: [{ file: "main.bean", startLine: 0, lineCount: 1 }],
    });
    expect(ids).toEqual([null]);
    expect(parseMock).not.toHaveBeenCalled();
  });
});

// w23-routine/062: whether a file a write routes to would be loaded at all.
describe("projectedSourceFiles", () => {
  const withMain = (main: string) =>
    loadMock.mockResolvedValue({
      files: { "main.bean": main, "txns/2026.bean": "" },
      entryPoint: "main.bean",
      repoPaths: ["main.bean", "txns/2026.bean"],
      managedPrices: [],
      managedPricePaths: [],
    });
  const project = () =>
    service().projectedSourceFiles({
      ledgerId: "alice/main",
      userId: "user-1",
      overlays: [{ path: "txns/2027.bean", content: b64("") }],
    });

  it("leaves a new file out under per-year includes", async () => {
    withMain('include "txns/2026.bean"\n');
    expect(await project()).toEqual(["main.bean", "txns/2026.bean"]);
  });

  it("loads a new file a glob include covers", async () => {
    withMain('include "txns/*.bean"\n');
    expect(await project()).toEqual([
      "main.bean",
      "txns/2026.bean",
      "txns/2027.bean",
    ]);
  });

  it("loads a new file an include already names", async () => {
    withMain('include "txns/2026.bean"\ninclude "txns/2027.bean"\n');
    expect(await project()).toContain("txns/2027.bean");
  });

  // w31-routine/553: tight-spaced `include"..."` directives and globs load too.
  it('loads a new file reached via tight-spaced `include"..."` or glob', async () => {
    withMain('include"txns/2026.bean"\ninclude"txns/2027.bean"\n');
    expect(await project()).toEqual([
      "main.bean",
      "txns/2026.bean",
      "txns/2027.bean",
    ]);

    withMain('include"txns/*.bean"\n');
    expect(await project()).toEqual([
      "main.bean",
      "txns/2026.bean",
      "txns/2027.bean",
    ]);
  });
});

// w23-routine/548: a write sent on a `base` is worked out on that commit alone,
// or a repeat would not come to the same bytes.
it("reads the ledger at the commit a caller names, in every read a write makes", async () => {
  const data = service();
  parseMock.mockResolvedValue({ errors: [], directives: [], options: {} });
  const at = { ledgerId: "alice/books", userId: undefined, ref: "c0" };
  await Promise.allSettled([
    data.getErrors(at),
    data.getFavaOptions(at),
    data.checkProjectedErrors({ ...at, overlays: [] }),
    data.projectedEntryIds({ ...at, overlays: [], ranges: [] }),
    data.projectedSourceFiles({ ...at, overlays: [] }),
  ]);
  expect(loadMock.mock.calls.map(([, , , , options]) => options)).toEqual(
    Array(5).fill({ ref: "c0" }),
  );
});
