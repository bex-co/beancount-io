import fs from "fs";
import path from "path";
import { editorWording } from "../editor-wording";
import { en } from "../../../translations/en";

const PAD =
  "2026-09-08 pad Assets:QA20261210M1617:Wallet Equity:QA20261210M1617:Opening";
const TRANSACTION = [
  '2026-09-06 * "qa-20261210-mqa1617 FX" "Buy euros"',
  "  Assets:QA20261210M1617:Wallet   100.00 EUR @@ 110.00 USD",
  "  Assets:Bank:Checking           -110.00 USD",
].join("\n");

const say = (slice: string | null, openedAs?: string) => {
  const wording = editorWording(slice, openedAs);
  const t = (key: string) => (en as Record<string, unknown>)[key] as string;
  return {
    title: t(wording.title),
    saved: t(wording.saved),
    saveFailed: t(wording.saveFailed),
    empty: t(wording.empty),
    loadFailed: t(wording.loadFailed),
    conflict: t(wording.conflict),
    removed: t(wording.removed),
  };
};

// w23-routine/343: a pad's Edit entry opened an editor titled "Edit
// Transaction", whose empty save pointed to a Delete the pad's screen lacks.
describe("the editor's wording", () => {
  it("calls a pad an entry, and sends an empty one to the file editor", () => {
    const pad = say(PAD);
    expect(pad.title).toBe("Edit entry");
    expect(pad.saved).toBe("Entry saved");
    expect(pad.saveFailed).toBe("Failed to save entry");
    expect(pad.loadFailed).toBe("Failed to load entry");
    expect(pad.conflict).toBe(
      "Entry was modified elsewhere. Reload and try again.",
    );
    expect(pad.removed.startsWith("This entry was changed or removed.")).toBe(
      true,
    );
    expect(pad.empty.includes("Delete")).toBe(false);
    expect(pad.empty.includes("ledger file editor")).toBe(true);
    for (const text of Object.values(pad)) {
      expect([text, /transaction/i.test(text)]).toEqual([text, false]);
    }
  });

  it("keeps a transaction's wording", () => {
    const txn = say(TRANSACTION);
    expect(txn.title).toBe("Edit Transaction");
    expect(txn.saved).toBe("Transaction saved");
    expect(txn.saveFailed).toBe("Failed to save transaction");
    expect(txn.loadFailed).toBe("Failed to load transaction");
    expect(txn.empty.includes("Delete")).toBe(true);
    expect(txn.conflict.startsWith("Transaction was modified")).toBe(true);
    expect(txn.removed.startsWith("This transaction was changed")).toBe(true);
  });

  it("names every other directive the source screen can show an entry", () => {
    for (const line of [
      "2026-09-01 open Assets:Cash EUR",
      "2026-09-01 close Assets:Cash",
      "2026-09-09 balance Assets:Cash 120.00 EUR",
      '2026-09-01 note Assets:Cash "called the bank"',
      '2026-09-01 document Assets:Cash "statement.pdf"',
      "2026-09-01 price EUR 1.10 USD",
      '2026-09-01 custom "budget" Expenses:Food "monthly" 300 USD',
      '2026-09-01 event "location" "Paris"',
      '2026-09-01 query "cash" "SELECT account"',
      "2026-09-01 commodity VTI",
    ]) {
      expect([line, say(line).title]).toEqual([line, "Edit entry"]);
    }
    expect(say('2026-09-01 txn "Shop"\n  Assets:Cash -1 USD').title).toBe(
      "Edit Transaction",
    );
  });

  it("goes by what the detail screen opened until the entry loads", () => {
    expect(say(null, "pad").title).toBe("Edit entry");
    expect(say(null).title).toBe("Edit Transaction");
    expect(say(null, "transaction").title).toBe("Edit Transaction");
    // The loaded text decides once it is there.
    expect(say(TRANSACTION, "pad").title).toBe("Edit Transaction");
    expect(say(PAD, "transaction").title).toBe("Edit entry");
    // Text it cannot place keeps the hint, or a transaction's words.
    expect(say("; a comment", "pad").title).toBe("Edit entry");
    expect(say("; a comment").title).toBe("Edit Transaction");
  });
});

/**
 * Static guardrail over the screen, which the unit runner cannot render: every
 * title and message comes from the loaded entry's wording, none is fixed to a
 * transaction.
 */
describe("Edit Transaction screen wording wiring", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "edit-transaction-screen.tsx"),
    "utf8",
  );

  it("reads its wording from the slice it loads and the kind it was opened as", () => {
    expect(
      source.includes(
        "const wording = editorWording(data?.getLedgerEntryContext?.slice, openedAs);",
      ),
    ).toBe(true);
    expect(source.includes("kind: openedAs,")).toBe(true);
  });

  it("names no transaction string directly", () => {
    for (const key of [
      "editTransaction",
      "editSuccess",
      "editFailed",
      "editTransactionEmpty",
      "editTransactionLoadFailed",
      "editConflict",
      "transactionDetailRemoved",
    ]) {
      expect([key, source.includes(`t("${key}")`)]).toEqual([key, false]);
    }
    expect(source.includes("title: t(wording.title),")).toBe(true);
    expect(source.includes("emptyKey: wording.empty,")).toBe(true);
  });
});

describe("the detail screen's Edit entry", () => {
  const source = fs
    .readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "transaction-detail-screen",
        "transaction-detail-screen.tsx",
      ),
      "utf8",
    )
    .replace(/\s+/g, "");

  it("opens the editor as the kind of source it showed", () => {
    expect(source.includes("onPress={()=>handleEdit(kind??undefined)}")).toBe(
      true,
    );
    // The header pencil is a transaction's: no press event passes as a kind.
    expect(source.includes("onPress={handleEdit}")).toBe(false);
  });
});
