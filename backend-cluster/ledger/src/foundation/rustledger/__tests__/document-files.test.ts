import type { DirectiveJson } from "@rustledger/wasm";
import { entryDocumentFiles } from "../document-files";
import { buildEntryIdMap } from "../entry-hash";
import { seedDirectiveSourceIds } from "../plugins/provenance";
import type { WrittenMeta } from "../source-meta-quoting";

/**
 * w31-routine/389: the file each `document*` value names, as Fava 1.31's
 * `statement_path` finds the document its journal links the value to. Every
 * expected answer below is what `FavaLedger.statement_path` gave for the same
 * ledger on 2026-12-05 (a "names nothing" was its `StatementNotFoundError` or,
 * for a value that is not a string, `StatementMetadataInvalidError`).
 */

type Meta = Record<string, string>;

function doc(date: string, account: string, path: string): DirectiveJson {
  return { type: "document", date, account, path } as DirectiveJson;
}

function txn(
  date: string,
  narration: string,
  meta: Meta,
  postings: [account: string, meta?: Meta][],
): DirectiveJson {
  return {
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    meta,
    postings: postings.map(([account, postingMeta]) => ({
      account,
      units: { number: "1.00", currency: "USD" },
      ...(postingMeta ? { meta: postingMeta } : {}),
    })),
  } as DirectiveJson;
}

/** Give each directive the source file it is written in, as the parse does. */
function writtenIn(entries: [DirectiveJson, string][]): DirectiveJson[] {
  const directives = entries.map(([directive]) => directive);
  const ids = buildEntryIdMap(directives);
  seedDirectiveSourceIds(
    directives,
    new Map(
      entries.map(([directive, filename], index) => [
        ids.get(directive)!,
        { filename, lineno: index + 1 },
      ]),
    ),
  );
  return directives;
}

describe("entryDocumentFiles", () => {
  // The note's fixture: `main.bean` includes `books/2024.bean`, and the file
  // `receipts/2024-01-05.pdf` is filed under Expenses:Food from `main.bean`.
  const receipt = doc("2024-01-05", "Expenses:Food", "receipts/2024-01-05.pdf");
  const mainPath = txn(
    "2024-01-06",
    "main path",
    { document: "receipts/2024-01-05.pdf" },
    [["Assets:Cash"], ["Expenses:Food"]],
  );
  const foodBasename = txn(
    "2024-01-07",
    "basename on food",
    { document: "2024-01-05.pdf" },
    [["Assets:Cash"], ["Expenses:Food"]],
  );
  const rentBasename = txn(
    "2024-01-08",
    "basename off food",
    { document: "2024-01-05.pdf" },
    [["Assets:Cash"], ["Expenses:Rent"]],
  );
  // The wire gives a bare `document: 2024-01-05` as text.
  const bareDate = txn("2024-01-09", "bare date", { document: "2024-01-05" }, [
    ["Assets:Cash"],
    ["Expenses:Food"],
  ]);
  const booksPath = txn(
    "2024-01-10",
    "books path",
    { document: "receipts/2024-01-05.pdf" },
    [["Assets:Cash"], ["Expenses:Food"]],
  );
  const directives = writtenIn([
    [receipt, "main.bean"],
    [mainPath, "main.bean"],
    [foodBasename, "main.bean"],
    [rentBasename, "main.bean"],
    [bareDate, "main.bean"],
    [booksPath, "books/2024.bean"],
  ]);
  const bare: WrittenMeta = (_directive, _key, account) =>
    account === undefined ? "2024-01-05" : undefined;

  it("names the document a path from the entry's file or a basename under its accounts names", () => {
    const files = entryDocumentFiles(directives, bare);
    expect(files.get(mainPath)).toEqual({
      entry: { document: "receipts/2024-01-05.pdf" },
    });
    expect(files.get(foodBasename)).toEqual({
      entry: { document: "receipts/2024-01-05.pdf" },
    });
  });

  it("names nothing for a path from another file, a basename off the document's account, or a bare date", () => {
    const files = entryDocumentFiles(directives, bare);
    // Fava resolves it to books/receipts/2024-01-05.pdf.
    expect(files.has(booksPath)).toBe(false);
    expect(files.has(rentBasename)).toBe(false);
    expect(files.has(bareDate)).toBe(false);
    expect(files.has(receipt)).toBe(false);
  });

  it("reads a number-shaped value as a string only where the source quotes it", () => {
    const scan = doc("2024-01-05", "Expenses:Food", "scans/1001");
    const entry = txn("2024-01-06", "number", { document: "1001" }, [
      ["Assets:Cash"],
      ["Expenses:Food"],
    ]);
    const stream = writtenIn([
      [scan, "main.bean"],
      [entry, "main.bean"],
    ]);
    expect(entryDocumentFiles(stream, () => "1001").has(entry)).toBe(false);
    expect(entryDocumentFiles(stream, () => '"1001"').get(entry)).toEqual({
      entry: { document: "scans/1001" },
    });
    // A value the source does not show is the string the wire gives.
    expect(entryDocumentFiles(stream).get(entry)).toEqual({
      entry: { document: "scans/1001" },
    });
  });

  describe("on a wider ledger", () => {
    const br = doc("2024-01-03", "Expenses:Food", "b/r.pdf");
    const ar = doc("2024-01-04", "Expenses:Rent", "a/r.pdf");
    const as = doc("2024-01-05", "Expenses:Food", "a/s.pdf");
    const at = doc("2024-01-19", "Expenses:Rent", "a/t.pdf");
    const ct = doc("2024-01-20", "Expenses:Food", "c/t.pdf");
    const onPosting = txn("2024-01-06", "posting food basename", {}, [
      ["Assets:Cash"],
      ["Expenses:Food", { document: "r.pdf" }],
    ]);
    const offPosting = txn("2024-01-07", "posting cash basename", {}, [
      ["Assets:Cash", { document: "r.pdf" }],
      ["Expenses:Food"],
    ]);
    const dotted = txn(
      "2024-01-09",
      "dot path",
      { document: "./a/s.pdf", document2: "sub/../a/s.pdf", receipt: "s.pdf" },
      [["Assets:Cash"], ["Expenses:Food"]],
    );
    const note = {
      type: "note",
      date: "2024-01-10",
      account: "Expenses:Food",
      comment: "note basename",
      meta: { document: "s.pdf" },
    } as DirectiveJson;
    const twoPostings = txn("2024-01-11", "two postings", {}, [
      ["Expenses:Food", { document: "r.pdf" }],
      ["Expenses:Rent", { document: "r.pdf" }],
      ["Assets:Cash"],
    ]);
    const bothAccounts = txn(
      "2024-01-13",
      "rent basename both",
      {
        document: "r.pdf",
      },
      [["Expenses:Rent"], ["Expenses:Food"], ["Assets:Cash"]],
    );
    const parentPath = txn(
      "2024-01-14",
      "parent path",
      {
        document: "../a/s.pdf",
      },
      [["Assets:Cash"], ["Expenses:Food"]],
    );
    const nameFirst = txn(
      "2024-01-21",
      "in a: basename earlier than exact",
      {
        document: "r.pdf",
      },
      [["Assets:Cash"], ["Expenses:Food"]],
    );
    const pathFirst = txn(
      "2024-01-22",
      "in a: exact earlier than basename",
      {
        document: "t.pdf",
      },
      [["Assets:Cash"], ["Expenses:Food"]],
    );
    const stream = writtenIn([
      [br, "main.bean"],
      [ar, "main.bean"],
      [as, "main.bean"],
      [onPosting, "main.bean"],
      [offPosting, "main.bean"],
      [dotted, "main.bean"],
      [note, "main.bean"],
      [twoPostings, "main.bean"],
      [bothAccounts, "main.bean"],
      [parentPath, "sub/more.bean"],
      [at, "main.bean"],
      [ct, "main.bean"],
      [nameFirst, "a/x.bean"],
      [pathFirst, "a/x.bean"],
    ]);
    const files = entryDocumentFiles(stream);

    it("files a posting's value under that posting's account alone", () => {
      expect(files.get(onPosting)).toEqual({
        postings: new Map([[1, { document: "b/r.pdf" }]]),
      });
      expect(files.has(offPosting)).toBe(false);
    });

    it("resolves `.` and `..` in a path, and keeps only document* keys", () => {
      expect(files.get(dotted)).toEqual({
        entry: { document: "a/s.pdf", document2: "a/s.pdf" },
      });
      expect(files.get(parentPath)).toEqual({
        entry: { document: "a/s.pdf" },
      });
    });

    it("names a note's document under the note's account", () => {
      expect(files.get(note)).toEqual({ entry: { document: "a/s.pdf" } });
    });

    it("takes the first document in ledger order that either way matches", () => {
      // Basename matches under Rent (a/r.pdf) and Food (b/r.pdf).
      expect(files.get(bothAccounts)).toEqual({
        entry: { document: "b/r.pdf" },
      });
      // From a/x.bean, r.pdf is a/r.pdf by path, after b/r.pdf by basename;
      // t.pdf is a/t.pdf by path, before c/t.pdf by basename.
      expect(files.get(nameFirst)).toEqual({ entry: { document: "b/r.pdf" } });
      expect(files.get(pathFirst)).toEqual({ entry: { document: "a/t.pdf" } });
    });

    it("resolves each posting's value on its own", () => {
      // Fava links both postings' `document` to b/r.pdf: its statement link
      // asks for the entry's key, and takes the first posting that has it.
      expect(files.get(twoPostings)).toEqual({
        postings: new Map([
          [0, { document: "b/r.pdf" }],
          [1, { document: "a/r.pdf" }],
        ]),
      });
    });
  });

  it("names nothing on a ledger with no document", () => {
    const entry = txn("2024-01-06", "x", { document: "r.pdf" }, [
      ["Expenses:Food"],
    ]);
    expect(entryDocumentFiles(writtenIn([[entry, "main.bean"]])).size).toBe(0);
  });
});
