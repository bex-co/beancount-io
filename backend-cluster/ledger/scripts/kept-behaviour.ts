import { deepStrictEqual } from "node:assert";
import {
  countLedgerDirectives,
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger";

const OPENS = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Expenses:Food",
].join("\n");

const spend = (narration: string, amount: number) =>
  `2026-01-02 * "${narration}"\n  Assets:Cash  -${amount} USD\n  Expenses:Food\n`;

/**
 * What this service adds to the engine on purpose: Beancount's order for one
 * day's entries, documents of the repository, account open dates in BQL, one
 * set of files for every read, and strings read whole.
 */
export async function verifyKeptBehaviour(): Promise<void> {
  // One day reads by line, whichever file an entry is in.
  const sameDay = {
    "main.bean": `${OPENS}\ninclude "a.bean"\n\n\n${spend("main, line 6", 1)}`,
    "a.bean": spend("a, line 1", 2),
  };
  deepStrictEqual(
    (await parseLedgerFiles(sameDay, "main.bean")).directives.flatMap((d) =>
      d.type === "transaction" ? [d.narration] : [],
    ),
    ["a, line 1", "main, line 6"],
  );

  // A pattern's `*` stays in its folder for the parse, the count and BQL.
  const nested = {
    "main.bean": `${OPENS}\ninclude "2026/*.bean"\n`,
    "2026/a.bean": spend("top", 1),
    "2026/drafts/b.bean": spend("draft", 5),
  };
  deepStrictEqual(
    [
      (await parseLedgerFiles(nested, "main.bean")).directiveCount,
      await countLedgerDirectives(nested, "main.bean"),
      (await queryLedgerFilesResult(nested, "main.bean", "SELECT narration"))
        .rows.length,
    ],
    [3, 3, 2],
  );

  // A document is looked up from the file that names it, and a folder of
  // `option "documents"` is listed, for the reports and BQL alike.
  const documents = {
    "main.bean": `option "documents" "docs"\n${OPENS}\ninclude "b/notes.bean"\n`,
    "b/notes.bean":
      '2026-01-02 document Assets:Cash "here.pdf"\n2026-01-03 document Assets:Cash "gone.pdf"\n',
  };
  const repoPaths = [
    "main.bean",
    "b/notes.bean",
    "b/here.pdf",
    "docs/Assets/Cash/2026-01-04.statement.pdf",
  ];
  const parsed = await parseLedgerFiles(documents, "main.bean", { repoPaths });
  deepStrictEqual(
    parsed.errors.map(({ file, line, message }) => [
      file,
      line,
      message.includes("gone.pdf"),
    ]),
    [["b/notes.bean", 2, true]],
  );
  deepStrictEqual(
    (
      await queryLedgerFilesResult(
        documents,
        "main.bean",
        "SELECT date, filename FROM #documents",
        { repoPaths },
      )
    ).rows.map(([date]) => date),
    ["2026-01-02", "2026-01-03", "2026-01-04"],
  );

  // An account's open date is a date.
  deepStrictEqual(
    (
      await queryLedgerFilesResult(
        sameDay,
        "main.bean",
        "SELECT account, open FROM #accounts ORDER BY account",
      )
    ).rows,
    [
      ["Assets:Cash", "2026-01-01"],
      ["Expenses:Food", "2026-01-01"],
    ],
  );

  // A custom entry's strings lose their escapes, as every other string does.
  const custom = (
    await parseLedgerFiles(
      { "main.bean": String.raw`2026-01-01 custom "x" "say \"hi\""` },
      "main.bean",
    )
  ).directives[0];
  deepStrictEqual(custom?.type === "custom" && custom.values, [
    { type: "string", value: 'say "hi"' },
  ]);

  // A query answers on the entries that read, beside one that does not.
  deepStrictEqual(
    (
      await queryLedgerFilesResult(
        { "main.bean": `${OPENS}\n${spend("ok", 1)}\n2026-01-03 * "bad\n` },
        "main.bean",
        "SELECT narration",
      )
    ).rows.length,
    2,
  );
  // A price feed that is down is named as one, not as a missing file.
  const down = (
    await parseLedgerFiles(
      { "main.bean": 'include "https://beancount.io/prices/BTC-USD"\n' },
      "main.bean",
    )
  ).errors;
  deepStrictEqual(
    down.map(({ message, line }) => [message.split(";")[0], line]),
    [
      [
        'include "https://beancount.io/prices/BTC-USD": managed price source is unavailable',
        1,
      ],
    ],
  );
  console.log("✓ the behaviour this service adds to the engine holds");
}
