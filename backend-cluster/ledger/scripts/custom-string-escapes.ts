/**
 * A `custom` directive's string values, on the live engine through the real
 * services (w31-routine/262). Stock's lexer reads a string's escapes in a custom value
 * as it does everywhere else, so `"say \"hi\""` is `say "hi"` and `"C:\\tmp"`
 * is `C:\tmp`. rustledger 0.24.0 handed a custom value over as written, so the
 * journal (MCP, REST and GraphQL) read `say \"hi\"` and `C:\\tmp`, and the
 * plaintext export escaped them again on every render. The values below are
 * stock 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import {
  createBookedBlockParser,
  directiveToText,
  entryInputToText,
  findEntrySlice,
  parseFavaOptions,
  parseLedgerFiles,
} from "@/foundation/rustledger";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { singleFileRepoFactory } from "./single-file-repo";

const REMINDER = String.raw`2026-08-30 custom "qa-reminder" "say \"hi\"" "C:\\tmp"`;
const SOURCE = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  REMINDER,
  String.raw`2026-08-30 custom "qa-controls" "x\ty\nz" "plain" Assets:Cash 10 USD`,
  String.raw`2026-08-30 custom "fava-option" "collapse-pattern" "^Assets:\\d+$"`,
  String.raw`2026-08-30 note Assets:Cash "note \"q\""`,
  String.raw`2026-08-30 event "location" "C:\\tmp"`,
  "",
].join("\n");

/** Stock's values for each custom entry, in the journal's shape. */
const STOCK_VALUES = {
  "qa-reminder": ['say "hi"', "C:\\tmp"],
  "qa-controls": [
    "x\ty\nz",
    "plain",
    "Assets:Cash",
    { number: "10", currency: "USD" },
  ],
  "fava-option": ["collapse-pattern", "^Assets:\\d+$"],
};

const customValues = (directives: readonly DirectiveJson[]) =>
  Object.fromEntries(
    directives.flatMap((directive) =>
      directive.type === "custom"
        ? [
            [
              directive.custom_type,
              (directive.values ?? []).map((value) => value.value),
            ],
          ]
        : [],
    ),
  );

type JournalRow = {
  entry_hash: string;
  directive_type: string;
  type?: string;
  values?: unknown[];
  comment?: string;
  description?: string;
};

export async function verifyCustomStringEscapes(): Promise<void> {
  // The raw engine still hands a custom value over as written. Once it reads
  // the escapes itself, delete custom-strings.ts and its two callers
  // (readAsWritten and the booked block parser).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": SOURCE }, "main.bean");
  const rawValues = customValues(raw.getDirectives())["qa-reminder"];
  raw.free();
  deepStrictEqual(
    rawValues,
    [String.raw`say \"hi\"`, String.raw`C:\\tmp`],
    "the raw engine reads a custom value's escapes now; drop the w31-routine/262 workaround (custom-strings.ts)",
  );

  const repo = singleFileRepoFactory(SOURCE) as never;
  const params = { ledgerId: "synthetic/custom-escapes", userId: undefined };
  const journal = new LedgerJournalService(repo, {} as never);
  const rows = (await journal.getJournal(params))
    .data as unknown as JournalRow[];
  deepStrictEqual(
    Object.fromEntries(
      rows.flatMap((row) =>
        row.directive_type === "Custom" ? [[row.type, row.values]] : [],
      ),
    ),
    STOCK_VALUES,
    "the journal reads each custom string value as stock does (w31-routine/262)",
  );
  deepStrictEqual(
    [
      rows.find((row) => row.directive_type === "Note")?.comment,
      rows.find((row) => row.directive_type === "Event")?.description,
    ],
    ['note "q"', "C:\\tmp"],
    "a note's and an event's strings still read as stock reads them (w31-routine/262 control)",
  );

  const reminder = rows.find((row) => row.type === "qa-reminder")!;
  const context = await journal.getContext({
    ...params,
    entryHash: reminder.entry_hash,
  });
  deepStrictEqual(
    [context.entry.values, context.slice.split("\n")[0]],
    [STOCK_VALUES["qa-reminder"], REMINDER],
    "the custom entry's ID opens it in the Entry Context (w31-routine/262)",
  );
  const fallback = findEntrySlice(
    { "main.bean": SOURCE },
    "main.bean",
    reminder.entry_hash,
    await createBookedBlockParser(),
  );
  deepStrictEqual(
    fallback?.slice.split("\n")[0],
    REMINDER,
    "the block-by-block lookup finds the custom entry by the same ID (w31-routine/262)",
  );

  // What an agent edits from: the journal's values written back through the
  // typed entry path, and the text the engine is handed again when a plugin
  // or pad stream is rendered. Each escapes a value once, as written.
  const written = entryInputToText({
    type: "custom",
    entry: {
      date: "2026-08-30",
      type: "qa-reminder",
      values: (reminder.values as string[]).map((value) => ({
        kind: "text",
        value,
      })),
    },
  });
  const snapshot = await parseLedgerFiles({ "main.bean": SOURCE }, "main.bean");
  const rendered = snapshot.directives.flatMap((directive) =>
    directive.type === "custom" ? [directiveToText(directive)] : [],
  );
  deepStrictEqual(
    [written.split("\n")[0], rendered[0]?.split("\n")[0]],
    [REMINDER, REMINDER],
    "the journal's custom values write back as the ledger wrote them (w31-routine/262)",
  );
  const reloaded = await parseLedgerFiles(
    { "main.bean": rendered.join("\n") },
    "main.bean",
  );
  deepStrictEqual(
    customValues(reloaded.directives),
    STOCK_VALUES,
    "custom values rendered and read again stay stock's (w31-routine/262)",
  );

  deepStrictEqual(
    parseFavaOptions(snapshot.directives as DirectiveJson[]).collapse_pattern,
    ["^Assets:\\d+$"],
    "a fava-option pattern reads as Fava reads it (w31-routine/262)",
  );
  console.log(
    "✓ a custom directive's string values read their escapes as stock does, on the journal, the Entry Context, a write back and Fava options (w31-routine/262)",
  );
}
