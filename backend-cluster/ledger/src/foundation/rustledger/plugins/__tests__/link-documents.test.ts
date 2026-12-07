import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";
import { buildEntryIdMap } from "../../entry-hash";
import { linkDocuments } from "../link-documents";
import { seedDirectiveSourceIds } from "../provenance";

const OPTS = {} as LedgerOptions;
const CTX = { today: "2020-01-01" };

function doc(account: string, path: string): DirectiveJson {
  return {
    type: "document",
    date: "2020-01-05",
    account,
    path,
  } as DirectiveJson;
}

function txn(meta: Record<string, string>, accounts: string[]): DirectiveJson {
  return {
    type: "transaction",
    date: "2020-01-10",
    flag: "*",
    narration: "payment",
    tags: [],
    links: [],
    meta,
    postings: accounts.map((account) => ({
      account,
      units: { number: "1.00", currency: "USD" },
    })),
  } as DirectiveJson;
}

describe("linkDocuments", () => {
  it("links a document to an entry by basename + account overlap", () => {
    const d = doc("Assets:Bank", "documents/Assets/Bank/receipt.pdf");
    const t = txn({ document: "receipt.pdf" }, [
      "Assets:Bank",
      "Expenses:Food",
    ]);
    const { directives, errors } = linkDocuments([d, t], OPTS, CTX);

    expect(errors).toEqual([]);
    const linkedDoc = directives[0] as Extract<
      DirectiveJson,
      { type: "document" }
    >;
    expect(linkedDoc.links).toEqual(["dok-2020-01-10"]);
    expect(linkedDoc.tags).toEqual(["linked"]);
    const linkedTxn = directives[1] as Extract<
      DirectiveJson,
      { type: "transaction" }
    >;
    expect(linkedTxn.links).toEqual(["dok-2020-01-10"]);
  });

  it("reports a referenced document that is not found as an error at the entry", () => {
    // Fava raises a DocumentError at the entry; stock bean-check exits 1.
    const t = txn({ document: "missing.pdf" }, ["Assets:Bank"]);
    const ids = buildEntryIdMap([t]);
    seedDirectiveSourceIds(
      [t],
      new Map([[ids.get(t)!, { filename: "main.bean", lineno: 7 }]]),
    );
    const { directives, errors } = linkDocuments([t], OPTS, CTX);
    expect(directives).toEqual([t]);
    expect(errors).toEqual([
      expect.objectContaining({
        message: "Document not found: 'missing.pdf'",
        severity: "error",
        phase: "plugin",
        file: "main.bean",
        line: 7,
      }),
    ]);
  });

  it("still reports a missing document as an error when the entry has no source", () => {
    const t = txn({ document: "missing.pdf" }, ["Assets:Bank"]);
    const { errors } = linkDocuments([t], OPTS, CTX);
    expect(errors).toMatchObject([
      { severity: "error", file: null, line: null },
    ]);
  });

  it("does not match a document whose account is not one of the entry's accounts", () => {
    const d = doc("Assets:Other", "receipt.pdf");
    const t = txn({ document: "receipt.pdf" }, [
      "Assets:Bank",
      "Expenses:Food",
    ]);
    const ids = buildEntryIdMap([d, t]);
    seedDirectiveSourceIds(
      [d, t],
      new Map([
        [ids.get(d)!, { filename: "documents/docs.bean", lineno: 1 }],
        [ids.get(t)!, { filename: "transactions.bean", lineno: 1 }],
      ]),
    );
    const { errors } = linkDocuments([d, t], OPTS, CTX);
    expect(errors[0].message).toMatch(/Document not found/);
  });

  it("links multiple document* metadata keys", () => {
    const a = doc("Assets:Bank", "a.pdf");
    const b = doc("Assets:Bank", "b.pdf");
    const t = txn({ document: "a.pdf", "document-2": "b.pdf" }, [
      "Assets:Bank",
    ]);
    const { directives, errors } = linkDocuments([a, b, t], OPTS, CTX);
    expect(errors).toEqual([]);
    expect(
      (directives[0] as Extract<DirectiveJson, { type: "document" }>).tags,
    ).toEqual(["linked"]);
    expect(
      (directives[1] as Extract<DirectiveJson, { type: "document" }>).tags,
    ).toEqual(["linked"]);
  });

  it("adds the reverse link to a document directive that references a document", () => {
    const receipt = doc("Assets:Bank", "receipt.pdf");
    const statement = {
      ...doc("Assets:Bank", "statement.pdf"),
      meta: { document: "receipt.pdf" },
    } as DirectiveJson;
    const { directives, errors } = linkDocuments(
      [receipt, statement],
      OPTS,
      CTX,
    );

    expect(errors).toEqual([]);
    expect(
      (directives[0] as Extract<DirectiveJson, { type: "document" }>).links,
    ).toEqual(["dok-2020-01-05"]);
    expect(
      (directives[1] as Extract<DirectiveJson, { type: "document" }>).links,
    ).toEqual(["dok-2020-01-05"]);
  });

  it("de-duplicates links/tags (addToSet) when a document is linked twice", () => {
    const d = doc("Assets:Bank", "receipt.pdf");
    const t1 = txn({ document: "receipt.pdf" }, ["Assets:Bank"]);
    const t2 = {
      ...(txn({ document: "receipt.pdf" }, ["Assets:Bank"]) as Extract<
        DirectiveJson,
        { type: "transaction" }
      >),
      date: "2020-01-10", // same date -> same link -> deduped on the doc
    } as DirectiveJson;
    const { directives } = linkDocuments([d, t1, t2], OPTS, CTX);
    const linkedDoc = directives[0] as Extract<
      DirectiveJson,
      { type: "document" }
    >;
    expect(linkedDoc.links).toEqual(["dok-2020-01-10"]); // single, not duplicated
  });

  it("ignores entries without document* metadata", () => {
    const d = doc("Assets:Bank", "receipt.pdf");
    const t = txn({ note: "no docs here" }, ["Assets:Bank"]);
    const { directives, errors } = linkDocuments([d, t], OPTS, CTX);
    expect(errors).toEqual([]);
    expect(
      (directives[0] as Extract<DirectiveJson, { type: "document" }>).links,
    ).toBeUndefined();
  });

  it("uses source-relative paths instead of broadening them to a basename", () => {
    const first = doc("Assets:Bank", "receipts/receipt.pdf");
    const second = doc("Assets:Bank", "receipts/receipt.pdf");
    const t = txn({ document: "receipts/receipt.pdf" }, ["Assets:Bank"]);
    const input = [first, second, t];
    const ids = buildEntryIdMap(input);
    seedDirectiveSourceIds(
      input,
      new Map([
        [ids.get(first)!, { filename: "a/documents.bean", lineno: 1 }],
        [ids.get(second)!, { filename: "b/documents.bean", lineno: 1 }],
        [ids.get(t)!, { filename: "a/transactions.bean", lineno: 1 }],
      ]),
    );

    const { directives, errors } = linkDocuments(input, OPTS, CTX);

    expect(errors).toEqual([]);
    expect(
      (directives[0] as Extract<DirectiveJson, { type: "document" }>).links,
    ).toEqual(["dok-2020-01-10"]);
    expect(
      (directives[1] as Extract<DirectiveJson, { type: "document" }>).links,
    ).toBeUndefined();
  });

  // Fava's `get_entry_accounts` decides which accounts an entry-level
  // reference may be filed under (w31-routine/226). Stock bean-check with Fava 1.31
  // accepts both ledgers below and links each document.
  it("files a pad's reference under its source account too", () => {
    const d = {
      ...doc(
        "Equity:Opening-Balances",
        "documents/Equity/Opening-Balances/2026-01-02.open.pdf",
      ),
      date: "2026-01-02",
    } as DirectiveJson;
    const pad = {
      type: "pad",
      date: "2026-01-03",
      account: "Assets:Cash",
      source_account: "Equity:Opening-Balances",
      meta: { document: "2026-01-02.open.pdf" },
    } as DirectiveJson;

    const { directives, errors } = linkDocuments([d, pad], OPTS, CTX);

    expect(errors).toEqual([]);
    expect(directives[0]).toMatchObject({
      links: ["dok-2026-01-03"],
      tags: ["linked"],
    });
    expect(directives[1]).toEqual(pad);
  });

  it("files a custom entry's reference under its account values", () => {
    const d = {
      ...doc("Assets:Cash", "documents/Assets/Cash/2026-09-05.cash.pdf"),
      date: "2026-09-05",
    } as DirectiveJson;
    const custom = {
      type: "custom",
      date: "2026-09-06",
      custom_type: "qa-receipt",
      values: [
        { type: "account", value: "Assets:Cash" },
        { type: "string", value: "x" },
      ],
      meta: { document: "2026-09-05.cash.pdf" },
    } as DirectiveJson;
    const note = {
      type: "note",
      date: "2026-09-07",
      account: "Assets:Cash",
      comment: "note with doc",
      meta: { document: "2026-09-05.cash.pdf" },
    } as DirectiveJson;

    const { directives, errors } = linkDocuments([d, custom, note], OPTS, CTX);

    expect(errors).toEqual([]);
    expect(directives[0]).toMatchObject({
      links: ["dok-2026-09-06", "dok-2026-09-07"],
      tags: ["linked"],
    });
  });

  // Fava 1.31 adds the link to every entry that has `links`, and a Beancount
  // 3 note does. The engine's note has none; the parse restores a written
  // one's onto `tags`/`links`, which the link joins (w31-routine/341).
  it("links a note that references a document, keeping its own tags and links", () => {
    const d = {
      ...doc("Assets:Cash", "qa-20261204-r21/docs/receipt.pdf"),
      date: "2026-08-30",
    } as DirectiveJson;
    const tagged = {
      type: "note",
      date: "2026-08-30",
      account: "Assets:Cash",
      comment: "receipt attached",
      tags: ["dispute"],
      links: ["case-42"],
      meta: { document: "receipt.pdf" },
    } as DirectiveJson;
    const plain = {
      type: "note",
      date: "2026-08-31",
      account: "Assets:Cash",
      comment: "same receipt",
      meta: { document: "receipt.pdf" },
    } as DirectiveJson;
    const unrelated = {
      type: "note",
      date: "2026-09-01",
      account: "Assets:Cash",
      comment: "no document",
    } as DirectiveJson;

    const { directives, errors } = linkDocuments(
      [d, tagged, plain, unrelated],
      OPTS,
      CTX,
    );

    expect(errors).toEqual([]);
    expect(directives[0]).toMatchObject({
      links: ["dok-2026-08-30", "dok-2026-08-31"],
      tags: ["linked"],
    });
    expect(directives[1]).toEqual({
      ...tagged,
      links: ["case-42", "dok-2026-08-30"],
    });
    expect(directives[2]).toEqual({ ...plain, links: ["dok-2026-08-31"] });
    expect(directives[3]).toEqual(unrelated);
  });

  it("still refuses a custom reference that names no account the document is under", () => {
    const d = doc("Assets:Cash", "documents/Assets/Cash/receipt.pdf");
    const custom = {
      type: "custom",
      date: "2026-09-06",
      custom_type: "qa-receipt",
      values: [{ type: "string", value: "Assets:Cash" }],
      meta: { document: "receipt.pdf" },
    } as DirectiveJson;

    const { errors } = linkDocuments([d, custom], OPTS, CTX);

    expect(errors.map((error) => error.message)).toEqual([
      "Document not found: 'receipt.pdf'",
    ]);
  });

  // Fava 1.31 also reads each posting's `document*` metadata and files it
  // under that posting's account only (w31-routine/226).
  it("links a posting's reference under the posting's account", () => {
    const d = {
      ...doc("Expenses:Food", "documents/Expenses/Food/2026-08-31.found.pdf"),
      date: "2026-08-31",
    } as DirectiveJson;
    const t = {
      ...txn({}, ["Assets:Cash", "Expenses:Food"]),
      date: "2026-08-31",
    } as Extract<DirectiveJson, { type: "transaction" }>;
    t.postings[1].meta = { document: "2026-08-31.found.pdf" };

    const { directives, errors } = linkDocuments([d, t], OPTS, CTX);

    expect(errors).toEqual([]);
    expect(directives[0]).toMatchObject({
      links: ["dok-2026-08-31"],
      tags: ["linked"],
    });
    expect(
      (directives[1] as Extract<DirectiveJson, { type: "transaction" }>).links,
    ).toEqual(["dok-2026-08-31"]);
  });

  it("refuses a posting's reference at the entry when only another posting's account matches", () => {
    const d = {
      ...doc("Expenses:Food", "documents/Expenses/Food/2026-08-31.found.pdf"),
      date: "2026-08-31",
    } as DirectiveJson;
    const missing = {
      ...txn({}, ["Assets:Cash", "Expenses:Food"]),
      date: "2026-08-30",
    } as Extract<DirectiveJson, { type: "transaction" }>;
    missing.postings[1].meta = { document: "qa-missing.pdf" };
    const elsewhere = {
      ...txn({}, ["Assets:Cash", "Expenses:Food"]),
      date: "2026-09-01",
    } as Extract<DirectiveJson, { type: "transaction" }>;
    elsewhere.postings[0].meta = { document: "2026-08-31.found.pdf" };
    const input = [d, missing, elsewhere];
    const ids = buildEntryIdMap(input);
    seedDirectiveSourceIds(
      input,
      new Map([
        [ids.get(missing)!, { filename: "main.bean", lineno: 8 }],
        [ids.get(elsewhere)!, { filename: "main.bean", lineno: 18 }],
      ]),
    );

    const { directives, errors } = linkDocuments(input, OPTS, CTX);

    expect(
      errors.map((error) => `${error.file}:${error.line} ${error.message}`),
    ).toEqual([
      "main.bean:8 Document not found: 'qa-missing.pdf'",
      "main.bean:18 Document not found: '2026-08-31.found.pdf'",
    ]);
    expect(directives[0]).toEqual(d);
    expect(directives[2]).toEqual(elsewhere);
  });

  it("resolves a posting's path-valued reference from the entry's source file", () => {
    const d = doc("Expenses:Food", "receipts/receipt.pdf");
    const t = txn({}, ["Assets:Cash", "Expenses:Food"]) as Extract<
      DirectiveJson,
      { type: "transaction" }
    >;
    t.postings[0].meta = { document: "receipts/receipt.pdf" };
    const input = [d, t];
    const ids = buildEntryIdMap(input);
    seedDirectiveSourceIds(
      input,
      new Map([
        [ids.get(d)!, { filename: "a/documents.bean", lineno: 1 }],
        [ids.get(t)!, { filename: "a/transactions.bean", lineno: 1 }],
      ]),
    );

    const { directives, errors } = linkDocuments(input, OPTS, CTX);

    expect(errors).toEqual([]);
    expect(directives[0]).toMatchObject({ links: ["dok-2020-01-10"] });
  });

  // Python keeps a `document*` value only when it is a `str`; the wire gives
  // a bare `1001` or `2026-01-04` as text too (w31-routine/345).
  it("reads a number or a date written bare as no reference, as Fava 1.31 does", () => {
    const d = doc("Assets:Bank", "docs/1001");
    const t = txn(
      {
        document_number: "1001",
        document_date: "2026-01-04",
        document_sum: "5",
        document_tag: "1001",
      },
      ["Assets:Bank", "Expenses:Food"],
    ) as Extract<DirectiveJson, { type: "transaction" }>;
    t.postings[1].meta = { document_number: "77", document_ref: "77" };
    const written: Record<string, string> = {
      document_number: "1001",
      document_date: "2026-01-04",
      document_sum: "2 + 3",
      document_tag: "#1001",
      "Expenses:Food document_number": "77 ; a number",
      "Expenses:Food document_ref": '"77"',
    };
    const asked: Array<string | undefined> = [];
    const writtenMeta = (
      entry: DirectiveJson,
      key: string,
      account?: string,
    ) => {
      expect(entry).toBe(t);
      asked.push(account);
      return written[account === undefined ? key : `${account} ${key}`];
    };

    const { directives, errors } = linkDocuments([d, t], OPTS, {
      ...CTX,
      writtenMeta,
    });

    // The tag `#1001` is a string: it names the document. The quoted `"77"`
    // under the posting names none.
    expect(errors.map((error) => error.message)).toEqual([
      "Document not found: '77'",
    ]);
    expect(directives[0]).toMatchObject({ links: ["dok-2020-01-10"] });
    expect(asked).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      "Expenses:Food",
      "Expenses:Food",
    ]);
  });

  it("reads text the source does not show, or that is no number or date, as a string", () => {
    const d = doc("Assets:Bank", "docs/1001");
    const t = txn({ document: "1001", document_account: "Assets:Bank" }, [
      "Assets:Bank",
    ]);
    const asked: string[] = [];

    const { directives, errors } = linkDocuments([d, t], OPTS, {
      ...CTX,
      writtenMeta: (_entry, key) => {
        asked.push(key);
        return undefined;
      },
    });

    expect(asked).toEqual(["document"]);
    expect(errors.map((error) => error.message)).toEqual([
      "Document not found: 'Assets:Bank'",
    ]);
    expect(directives[0]).toMatchObject({ links: ["dok-2020-01-10"] });
  });

  it("does not match a path-valued reference by basename without provenance", () => {
    const d = doc("Assets:Bank", "elsewhere/receipt.pdf");
    const t = txn({ document: "receipts/receipt.pdf" }, ["Assets:Bank"]);

    const { directives, errors } = linkDocuments([d, t], OPTS, CTX);

    expect(errors).toHaveLength(1);
    expect(
      (directives[0] as Extract<DirectiveJson, { type: "document" }>).links,
    ).toBeUndefined();
  });
});
