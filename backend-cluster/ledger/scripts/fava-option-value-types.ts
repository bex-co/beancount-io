/**
 * A `fava-option` value Fava 1.31 refuses, on the live engine through the
 * real service (w31-routine/427). The engine hands an unquoted number or date
 * over as text under its own tag (`{type: "int", value: "80"}`), so the
 * options read took `"currency-column" 80` as 80: the `fava-options` read on
 * MCP, REST and GraphQL answered 80, and every structured write aligned its
 * amounts there. Fava 1.31 refuses a value that is not a string
 * (`NotAStringOptionError`) and keeps the default, and drops a
 * `collapse-pattern` Python's `re` cannot compile. The options are Fava
 * 1.31's `parse_options` for the same text, and the posting lines its
 * `to_string(entry, 61, 2)` and `to_string(entry, 80, 4)`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import type { LedgerEntryInput } from "@/foundation/ledger-api-types/ledger-entry-input";
import { entryInputToText } from "@/foundation/rustledger";
import { singleFileRepoFactory } from "./single-file-repo";

const OPENS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Groceries USD",
];

const option = (name: string, value: string) =>
  `2026-01-01 custom "fava-option" "${name}" ${value}`;

/** The note's `addLedgerEntries` preview. */
const PROBE: LedgerEntryInput = {
  type: "transaction",
  entry: {
    date: "2026-09-03",
    flag: "*",
    payee: "qa-20261210 opts",
    narration: "probe",
    postings: [
      { account: "Assets:Cash", units: { number: "-1.25", currency: "USD" } },
      {
        account: "Expenses:Food:Groceries",
        units: { number: "1.25", currency: "USD" },
      },
    ],
  },
};

async function optionsOf(name: string, lines: string[]) {
  const data = new LedgerDataService(
    singleFileRepoFactory([...OPENS, ...lines, ""].join("\n")) as never,
    {} as never,
  );
  const options = await data.getFavaOptions({
    ledgerId: `synthetic/fava-option-values-${name}`,
    userId: undefined,
  });
  // What the bulk-entries route writes with the options it reads so.
  const written = entryInputToText(
    PROBE,
    options.currency_column,
    options.indent,
  );
  return {
    currency_column: options.currency_column,
    indent: options.indent,
    collapse_pattern: options.collapse_pattern,
    default_page: options.default_page,
    upcoming_events: options.upcoming_events,
    postings: written.split("\n").slice(1, 3),
  };
}

export async function verifyFavaOptionValueTypes(): Promise<void> {
  const fail = (message: string) =>
    `fava-option value types (w31-routine/427): ${message}`;

  deepStrictEqual(
    await optionsOf("unquoted", [
      option("currency-column", "80"),
      option("collapse-pattern", '"Assets:("'),
      option("indent", "4"),
      option("default-page", "12.5"),
      option("upcoming-events", "2026-01-09"),
    ]),
    {
      currency_column: 61,
      indent: 2,
      collapse_pattern: [],
      default_page: "income_statement/",
      upcoming_events: 7,
      postings: [
        "  Assets:Cash                                         -1.25 USD",
        "  Expenses:Food:Groceries                              1.25 USD",
      ],
    },
    fail("unquoted values and an invalid pattern keep Fava 1.31's defaults"),
  );

  deepStrictEqual(
    await optionsOf("quoted", [
      option("currency-column", '"80"'),
      option("collapse-pattern", '"(?P<root>Assets):Cash"'),
      option("indent", '"4"'),
      option("default-page", "Assets:Cash"),
      option("upcoming-events", '"14"'),
    ]),
    {
      currency_column: 80,
      indent: 4,
      collapse_pattern: ["(?P<root>Assets):Cash"],
      default_page: "Assets:Cash",
      upcoming_events: 14,
      postings: [
        "    Assets:Cash                                                          -1.25 USD",
        "    Expenses:Food:Groceries                                               1.25 USD",
      ],
    },
    fail("quoted values, an account and a Python pattern still apply"),
  );

  console.log(
    "✓ a fava-option whose value is not a string, or a collapse-pattern Python cannot compile, keeps Fava 1.31's default on the options read and the write (w31-routine/427)",
  );
}
