/**
 * The tags and links of a note or document stock reads from an indented line,
 * or past an error on its line, on the live engine through the real services
 * (w31-routine/295). Beancount 3.2.3's parser reads `  2026-03-06 note
 * Liabilities:Card "Called" #t1 ^call-1` under an `event` (or any directive),
 * a note run onto a posting's line, or one after a second date, with its own
 * tags and links and the tags a `pushtag` holds there. rustledger 0.24.0
 * drops all of them on a note, and pushed ones on a document (w21/655); the
 * parse restored them only for a declaration at the start of a line, so a
 * tag or link filter, and BQL, missed the note.
 *
 * The tags and links below are stock `bean-check` and `bean-query`'s on the
 * same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { filterDirectives } from "@/foundation/rustledger/directive-filter";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";

const OPENS = [
  "2026-01-01 open Liabilities:Card USD",
  "2026-01-01 open Expenses:Food USD",
  "2026-01-01 open Assets:Cash USD",
  "",
];
const NOTE = '  2026-03-06 note Liabilities:Card "Called" #t1 ^call-1';
const DOCUMENT = '  2026-03-06 document Liabilities:Card "x.pdf" #t1 ^d1';
/** The directives the note's table indents a note under. */
const PARENTS: ReadonlyArray<[string, string[]]> = [
  ["an event", ['2026-03-05 event "employer" "Acme"']],
  ["a note", ['2026-03-05 note Liabilities:Card "prior"']],
  ["an open", ["2026-03-05 open Expenses:Misc"]],
  ["a price", ["2026-03-05 price EUR 1.10 USD"]],
  [
    "a transaction",
    ['2026-03-05 * "Cafe" "Latte"', "  Expenses:Food  4.50 USD", "  Assets:Cash"],
  ],
];
const pushed = (lines: string[]) => ["pushtag #p", ...lines, "poptag #p"];

/** Each note's and document's date, type, tags and links in a load of `lines`, and the load. */
async function load(lines: string[]) {
  const snapshot = await parseLedgerFiles(
    { "main.bean": [...OPENS, ...lines, ""].join("\n"), "x.pdf": "" },
    "main.bean",
    { repoPaths: ["main.bean", "x.pdf"], today: "2099-01-01" },
  );
  const syntax = snapshot.directives.flatMap((directive) => {
    if (directive.type !== "note" && directive.type !== "document") return [];
    const { tags, links } = directive as { tags?: string[]; links?: string[] };
    return [
      [
        directive.date,
        directive.type,
        [...(tags ?? [])].sort(),
        [...(links ?? [])].sort(),
      ],
    ];
  });
  return { snapshot, syntax };
}

export async function verifyRecoveredNoteTags(): Promise<void> {
  const called = (tags: string[], links = ["call-1"]) => [
    ["2026-03-06", "note", tags, links],
  ];
  for (const [name, parent] of PARENTS) {
    deepStrictEqual(
      (await load([...parent, NOTE])).syntax,
      called(["t1"]),
      `a note indented under ${name} keeps its tags and links (w31-routine/295)`,
    );
    deepStrictEqual(
      (await load(pushed([...parent, NOTE]))).syntax,
      called(["p", "t1"]),
      `a note indented under ${name} keeps the pushed tag too (w31-routine/295)`,
    );
    deepStrictEqual(
      (await load(pushed([...parent, DOCUMENT]))).syntax,
      [["2026-03-06", "document", ["p", "t1"], ["d1"]]],
      `a document indented under ${name} keeps the pushed tag (w31-routine/295)`,
    );
  }
  // A note run onto a posting's line (w31-routine/289), or after a second date (w31-routine/287).
  deepStrictEqual(
    (
      await load(
        pushed([
          '2026-03-05 * "Cafe" "Latte"',
          "  Expenses:Food  1 USD",
          '  Liabilities:Card -1 USD 2026-03-06 note Liabilities:Card "Called" #t1 ^l1',
        ]),
      )
    ).syntax,
    called(["p", "t1"], ["l1"]),
    "a note run onto a posting's line keeps its tags and links (w31-routine/295)",
  );
  deepStrictEqual(
    (
      await load(
        pushed([
          '2026-03-05 2026-03-06 note Liabilities:Card "Called" #t1 ^l1',
        ]),
      )
    ).syntax,
    called(["p", "t1"], ["l1"]),
    "a note after a second date keeps its tags and links (w31-routine/295)",
  );
  // A `pushtag` stock reads past an error (w31-routine/294's last gap), and one on an
  // indented line no dated directive holds, which the engine reads itself.
  deepStrictEqual(
    (
      await load([
        "#TODO pushtag #trip",
        '2026-03-06 note Liabilities:Card "Called"',
        "poptag #trip",
      ])
    ).syntax,
    called(["trip"], []),
    "a pushtag stock reads past a tag tags the note below (w31-routine/295)",
  );
  deepStrictEqual(
    (
      await load([
        "  pushtag #p",
        "pushtag #q",
        NOTE,
        "poptag #q",
        "poptag #p",
      ])
    ).syntax,
    called(["p", "q", "t1"]),
    "an indented pushtag, and a note indented under a statement, read as stock reads them (w31-routine/295)",
  );
  // Controls: a note at the start of its line, and an indented transaction.
  deepStrictEqual(
    (
      await load(
        pushed([
          '2026-03-05 event "employer" "Acme"',
          NOTE.trimStart(),
        ]),
      )
    ).syntax,
    called(["p", "t1"]),
    "control: a note at the start of its line",
  );
  const indentedTransaction = (
    await load(
      pushed([
        '2026-03-05 event "employer" "Acme"',
        '  2026-03-06 * "C" "D" #t1 ^l1',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
      ]),
    )
  ).snapshot.directives.find((directive) => directive.type === "transaction");
  deepStrictEqual(
    indentedTransaction?.type === "transaction"
      ? [[...indentedTransaction.tags].sort(), indentedTransaction.links]
      : undefined,
    [["p", "t1"], ["l1"]],
    "control: an indented transaction keeps its tags and links",
  );

  // The journal's `#t1` filter and BQL list the recovered note, with the
  // pushed tag, as bean-query 3.2.3 does; so does BQL for a note at the start
  // of its line under a pushtag.
  const repro = pushed(['2026-03-05 event "employer" "Acme"', NOTE]);
  deepStrictEqual(
    filterDirectives((await load(repro)).snapshot.directives, {
      filter: "#t1",
    }).map((directive) => [directive.date, directive.type]),
    [["2026-03-06", "note"]],
    "the journal's #t1 filter lists the recovered note (w31-routine/295)",
  );
  const bql = async (lines: string[], tag: string) =>
    (
      await queryLedgerFilesResult(
        { "main.bean": [...OPENS, ...lines, ""].join("\n") },
        "main.bean",
        `SELECT date, type, tags, links FROM #entries WHERE '${tag}' IN tags`,
      )
    ).rows.map(([date, type, tags, links]) => [
      date,
      type,
      [...(tags as string[])].sort(),
      [...(links as string[])].sort(),
    ]);
  deepStrictEqual(
    await bql(repro, "t1"),
    called(["p", "t1"]),
    "BQL lists the recovered note with the pushed tag (w31-routine/295)",
  );
  deepStrictEqual(
    await bql(
      pushed(['2026-03-06 note Liabilities:Card "Called" #t1 ^call-1']),
      "p",
    ),
    called(["p", "t1"]),
    "BQL gives a note at the start of its line its pushed tag (w31-routine/295)",
  );
  console.log(
    "✓ a note or document read from an indented line, or past an error on it, keeps its tags and links and the pushed ones (w31-routine/295)",
  );
}
