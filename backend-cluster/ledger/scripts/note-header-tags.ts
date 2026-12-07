/**
 * The tags and links on a note's or document's header, read as stock's lexer
 * reads them, on the live engine through the real services (w31-routine/296).
 * Beancount 3.2.3 reads a file saved with Windows (CRLF) line endings as its
 * LF twin, an account or a tag written against the string
 * (`note Assets:Cash"Counted" #audit`, `"Counted"#audit`), and the tags after
 * a string that spans lines. rustledger 0.24.0 drops a note's tags and links,
 * and the tags a `pushtag` gives a note or document (w21/655); the parse
 * restored them from the header's first line only, with a pattern a `\r`
 * failed, so a journal filter for the tag found nothing.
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
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
];
/** The note's repro: notes and a document under a `pushtag`, then a tagged note. */
const REPRO = [
  "pushtag #trip",
  '2026-02-01 * "Shop" "Food"',
  "  Expenses:Food   5.00 USD",
  "  Assets:Cash",
  '2026-02-08 note Assets:Cash "Counted the till"',
  '2026-02-09 document Assets:Cash "doc.pdf"',
  "poptag #trip",
  '2026-02-10 note Assets:Cash "Plain" #audit ^n-1',
];
const REPRO_SYNTAX = [
  ["2026-02-08", "note", ["trip"], []],
  ["2026-02-09", "document", ["trip"], []],
  ["2026-02-10", "note", ["audit"], ["n-1"]],
];

const text = (lines: string[], ending: string) =>
  [...OPENS, ...lines, ""].join("\n").replaceAll("\n", ending);

/** Each note's and document's date, type, tags and links in a load of `lines`, and the load. */
async function load(lines: string[], ending = "\n") {
  const snapshot = await parseLedgerFiles(
    { "main.bean": text(lines, ending), "doc.pdf": "" },
    "main.bean",
    { repoPaths: ["main.bean", "doc.pdf"], today: "2099-01-01" },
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

export async function verifyNoteHeaderTags(): Promise<void> {
  for (const ending of ["\n", "\r\n"]) {
    const name = JSON.stringify(ending);
    deepStrictEqual(
      (await load(REPRO, ending)).syntax,
      REPRO_SYNTAX,
      `${name}: notes and a document keep their own and pushed tags (w31-routine/296)`,
    );
    deepStrictEqual(
      (
        await load(
          [
            '2026-03-05 event "employer" "Acme"',
            '  2026-03-06 note Assets:Cash "Called" #t1 ^call-1',
          ],
          ending,
        )
      ).syntax,
      [["2026-03-06", "note", ["t1"], ["call-1"]]],
      `${name}: an indented note keeps its tags and links (w31-routine/295, w31-routine/296)`,
    );
    // No pushtag and no document: the note alone has to run the probe.
    for (const [spelling, lines, tags, links] of [
      [
        "an account written against the string",
        ['2026-02-08 note Assets:Cash"Counted the till" #audit ^n1'],
        ["audit"],
        ["n1"],
      ],
      [
        "a tag written against the string",
        ['2026-02-08 note Assets:Cash "Counted the till"#audit'],
        ["audit"],
        [],
      ],
      [
        "a string that spans lines",
        ['2026-02-08 note Assets:Cash "Counted', 'the till" #audit ^n1'],
        ["audit"],
        ["n1"],
      ],
    ] as const) {
      deepStrictEqual(
        (await load([...lines], ending)).syntax,
        [["2026-02-08", "note", tags, links]],
        `${name}: a note keeps its tags and links after ${spelling} (w31-routine/296)`,
      );
    }
    deepStrictEqual(
      (
        await load(
          [
            "pushtag #trip",
            '2026-02-10 note Assets:Cash "Counted',
            'the till"#audit ^n2',
            '2026-02-11 document Assets:Cash"doc.pdf"#d',
            "poptag #trip",
          ],
          ending,
        )
      ).syntax,
      [
        ["2026-02-10", "note", ["audit", "trip"], ["n2"]],
        ["2026-02-11", "document", ["d", "trip"], []],
      ],
      `${name}: the pushed tag on a note whose string spans lines (w31-routine/296)`,
    );
  }

  // The journal's filters list the CRLF note, as Fava's filter and BQL do.
  const crlf = (await load(REPRO, "\r\n")).snapshot.directives;
  const kept = (filter: string) =>
    filterDirectives(crlf, { filter }).map((directive) => [
      directive.date,
      directive.type,
    ]);
  deepStrictEqual(
    kept("#audit"),
    [["2026-02-10", "note"]],
    "the journal's #audit filter lists the CRLF note (w31-routine/296)",
  );
  deepStrictEqual(
    kept("^n-1"),
    [["2026-02-10", "note"]],
    "the journal's ^n-1 filter lists the CRLF note (w31-routine/296)",
  );
  deepStrictEqual(
    kept("#trip"),
    [
      ["2026-02-01", "transaction"],
      ["2026-02-08", "note"],
      ["2026-02-09", "document"],
    ],
    "the journal's #trip filter lists the CRLF note and document (w31-routine/296)",
  );
  // Fava 1.31's `tags:`/`links:` read the Note's attributes, pushed tags
  // included, on this text (w31-routine/416).
  deepStrictEqual(
    kept("tags:trip"),
    [
      ["2026-02-01", "transaction"],
      ["2026-02-08", "note"],
      ["2026-02-09", "document"],
    ],
    "the journal's tags:trip filter lists the pushed note and document (w31-routine/416)",
  );
  deepStrictEqual(
    kept("links:n-1"),
    [["2026-02-10", "note"]],
    "the journal's links:n-1 filter lists the note (w31-routine/416)",
  );
  deepStrictEqual(
    kept("-tags:trip"),
    [
      ["2026-01-01", "open"],
      ["2026-01-01", "open"],
      ["2026-02-10", "note"],
    ],
    "the journal's -tags:trip filter drops the pushed note (w31-routine/416)",
  );
  const bql = async (lines: string[], ending: string) =>
    (
      await queryLedgerFilesResult(
        { "main.bean": text(lines, ending), "doc.pdf": "" },
        "main.bean",
        "SELECT date, type, tags, links FROM #entries WHERE type = 'note' OR type = 'document'",
      )
    ).rows.map(([date, type, tags, links]) => [
      date,
      type,
      [...(tags as string[])].sort(),
      [...(links as string[])].sort(),
    ]);
  deepStrictEqual(
    await bql(REPRO, "\r\n"),
    REPRO_SYNTAX,
    "BQL gives the CRLF notes and document their tags (w31-routine/296)",
  );
  console.log(
    "✓ a note's or document's header tags and links read as stock's lexer reads them: CRLF, written against the string, after a string that spans lines (w31-routine/296)",
  );
}
