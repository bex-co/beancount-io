/**
 * A lot that a write takes from under an entry it does not touch
 * (w31-routine/803), on the live engine, through the real journal service over an
 * in-memory repository that commits. Beancount books the sale left behind as a
 * short and calls the ledger valid, so the error is this service's own.
 *
 * Each write is refused with nothing committed, previewed with the same error at
 * the sale's line, and recorded with `allowInvalid`. Doing then what the message
 * says has to leave no account short, and so has deleting the sale first, with
 * which the write is taken as sent.
 *
 * An entry that is added with an earlier date answers the same through the real
 * data service, which checks an add (w31-routine/805).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, match, rejects } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { UNHELD_LOT_CODE } from "@/features/ledger/utils/unheld-lots";
import { bookedCostPerUnit, parseLedgerFiles } from "@/foundation/rustledger";
import { NewLedgerErrorsError } from "@/shared/errors";
import { committingRepo } from "./entry-move";

const OPENS = `2024-01-01 open Assets:Broker
2024-01-01 open Assets:Broker2
2024-01-01 open Assets:Cash
2024-01-01 open Income:Gains
include "later.bean"
`;
const LATER = "; a file whose lines are further down\n".repeat(99);

const entry = (date: string, name: string, ...postings: string[]) =>
  [`${date} * "${name}"`, ...postings.map((line) => `  ${line}`)].join("\n");
const buy = (at = "Assets:Broker", date = "2024-03-01", ticker = "ACME") =>
  entry(date, "buy", `${at}  10 ${ticker} {100 USD}`, "Assets:Cash");
const sell = (posting: string, name = "sell") =>
  entry("2026-08-24", name, posting, "Assets:Cash  1200 USD", "Income:Gains");
const LOT = "{100 USD, 2024-03-01}";
const SALE = sell(`Assets:Broker  -10 ACME ${LOT} @ 120 USD`);

/** What becomes of the purchase, and the posting that the message gives the sale. */
const TAKEN: [name: string, written: string | undefined, told?: string][] = [
  [
    "moved to another broker",
    buy("Assets:Broker2"),
    `Assets:Broker2 -10 ACME ${LOT} @ 120 USD`,
  ],
  [
    "given another ticker",
    buy("Assets:Broker", "2024-03-01", "ACMF"),
    `Assets:Broker -10 ACMF ${LOT} @ 120 USD`,
  ],
  ["dated after the sale", buy("Assets:Broker", "2026-09-01")],
  ["deleted", undefined],
];

/** Entries added with an earlier date, and the posting that the message gives the sale. */
const ADDED: [name: string, added: string, told?: string][] = [
  [
    "a transfer that is recorded late",
    entry("2025-05-05", "transfer", `Assets:Broker  -10 ACME ${LOT}`, `Assets:Broker2  10 ACME ${LOT}`),
    `Assets:Broker2 -10 ACME ${LOT} @ 120 USD`,
  ],
  [
    "a sale of the same units",
    entry("2025-05-05", "sold", `Assets:Broker  -10 ACME ${LOT} @ 110 USD`, "Assets:Cash  1100 USD", "Income:Gains"),
  ],
];

/** A ledger of `entries`, and the writes to them by their narration. */
async function ledgerOf(...entries: string[]) {
  const files: Record<string, string> = {
    "main.bean": [OPENS, ...entries].join("\n") + "\n",
    "later.bean": LATER,
  };
  const { factory, commits } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const data = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/stranded-lots", userId: "usr_1" };
  const named = async (name: string) => {
    const { data } = await journal.getJournal({
      ...params,
      userId: undefined,
      query: { includeSource: true },
    });
    const row = (
      data as unknown as {
        entry_hash: string;
        narration?: string;
        source: { sha256sum: string };
      }[]
    ).find(({ narration }) => narration === name)!;
    return { entryHash: row.entry_hash, sha256sum: row.source.sha256sum };
  };
  const all = (names: string[]) => Promise.all(names.map(named));
  return {
    files,
    commits,
    write: async (name: string, written: string | undefined, how = {}) => {
      const slice = { ...params, ...(await named(name)), ...how };
      return written === undefined
        ? journal.deleteSourceSlice(slice)
        : journal.updateSourceSlice({ ...slice, newContent: written });
    },
    remove: async (...names: string[]) =>
      journal.deleteMultiSourceSlices({ ...params, entries: await all(names) }),
    move: async (...names: string[]) =>
      journal.moveSourceSlices({
        ...params,
        entries: await all(names),
        toPath: "later.bean",
      }),
    /** The errors with `added` at the end, which an import does not ask about. */
    errorsWith: async (added: string, isImport = false) => {
      const main = files["main.bean"]!;
      return data.checkProjectedErrors({
        ...params,
        userId: undefined,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(`${main}\n${added}\n`).toString("base64"),
          },
        ],
        ...(!isImport && {
          written: [
            {
              file: "main.bean",
              startLine: main.split("\n").length,
              lineCount: added.split("\n").length,
            },
          ],
        }),
      });
    },
  };
}

/** The ledger's errors, and the accounts that it leaves short of a commodity. */
async function wrongIn(files: Record<string, string>): Promise<string[]> {
  const { directives, errors } = await parseLedgerFiles(files, "main.bean");
  const units = new Map<string, number>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      if (!bookedCostPerUnit(posting)) continue;
      const held = `${posting.account} ${posting.units!.currency}`;
      const number = Number(posting.units!.number);
      units.set(held, (units.get(held) ?? 0) + number);
    }
  }
  return [
    ...errors.map(({ message }) => message),
    ...[...units].filter(([, held]) => held < 0).map(([held]) => held),
  ];
}

export async function verifyStrandedLots(): Promise<void> {
  const preview = { dryRun: true, allowInvalid: true };
  for (const [name, written, told] of TAKEN) {
    const ledger = await ledgerOf(buy(), SALE);
    const text = ledger.files["main.bean"]!;
    await rejects(ledger.write("buy", written), (error) => {
      match(String(error), /takes the lot from under .* 2026-08-24 "sell"/);
      return error instanceof NewLedgerErrorsError;
    });
    const { validation } = await ledger.write("buy", written, preview);
    deepStrictEqual(ledger.files["main.bean"], text, `not committed: ${name}`);
    deepStrictEqual(
      validation.newErrors.map(({ code, source }) => [code, source?.lineno]),
      [[UNHELD_LOT_CODE, text.split(SALE)[0]!.split("\n").length + 1]],
      `the error and its line: ${name}`,
    );
    const { message } = validation.newErrors[0]!;
    deepStrictEqual(
      [...message.matchAll(/`([^`]*)`/gu)].map(([, quoted]) => quoted),
      told ? [told] : [],
      `what to send: ${name}`,
    );

    // The sale goes first: nothing is left to take a lot from.
    await ledger.remove("sell");
    await ledger.write("buy", written);
    deepStrictEqual(await wrongIn(ledger.files), [], `sale first: ${name}`);

    const recorded = await ledgerOf(buy(), SALE);
    await recorded.write("buy", written, { allowInvalid: true });
    deepStrictEqual(
      await wrongIn(recorded.files),
      ["Assets:Broker ACME"].filter(() => name !== "dated after the sale"),
      `bean-check: ${name}`,
    );
    if (!told) continue;
    await recorded.write("sell", sell(told));
    deepStrictEqual(await wrongIn(recorded.files), [], `as told: ${name}`);
  }

  // What keeps every lot is written, and so is what finds a sale without one.
  const both = await ledgerOf(buy(), SALE);
  await both.write("buy", `${buy()}\n  note: "kept"`);
  await both.remove("buy", "sell");
  const old = await ledgerOf(buy("Assets:Broker2"), SALE);
  await old.write("buy", buy("Assets:Broker2", "2024-02-01"));
  await old.write("buy", undefined);

  // A day books in the order of its lines, whatever the file.
  const day = [buy("Assets:Broker", "2026-08-24"), sell("Assets:Broker  -10 ACME {100 USD} @ 120 USD")];
  const moved = await ledgerOf(...day);
  await rejects(moved.move("buy"), /on the same day, but further down/);
  await moved.move("buy", "sell");
  deepStrictEqual(moved.commits, [["main.bean", "later.bean"]]);
  const earlier = await ledgerOf(buy(), SALE);
  await earlier.move("buy");
  deepStrictEqual(await wrongIn(earlier.files), []);
  console.log("✓ a write that takes the lot from under a sale names that sale (w31-routine/803)");
  await verifyAdded();
}

async function verifyAdded(): Promise<void> {
  for (const [name, added, told] of ADDED) {
    const ledger = await ledgerOf(buy(), SALE);
    const line = ledger.files["main.bean"]!.split(SALE)[0]!.split("\n").length + 1;
    const errors = await ledger.errorsWith(added);
    deepStrictEqual(
      errors.map(({ code, source }) => [code, source?.lineno]),
      [[UNHELD_LOT_CODE, line]],
      `the error and its line: ${name}`,
    );
    const { message } = errors[0]!;
    match(message, /takes the lot from under .* 2026-08-24 "sell"/);
    deepStrictEqual(
      [...message.matchAll(/`([^`]*)`/gu)].map(([, quoted]) => quoted),
      told ? [told] : [],
      `what to send: ${name}`,
    );
    deepStrictEqual(await ledger.errorsWith(added, true), [], `imported: ${name}`);
    await ledger.remove("sell");
    deepStrictEqual(await ledger.errorsWith(added), [], `sale first: ${name}`);

    const recorded = await ledgerOf(buy(), SALE);
    recorded.files["main.bean"] += `\n${added}\n`;
    deepStrictEqual(await wrongIn(recorded.files), ["Assets:Broker ACME"], `bean-check: ${name}`);
    if (!told) continue;
    await recorded.write("sell", sell(told));
    deepStrictEqual(await wrongIn(recorded.files), [], `as told: ${name}`);
  }

  // One that leaves the sale a part of its units was an error before, by booking.
  const ledger = await ledgerOf(buy(), SALE);
  const [, sold] = ADDED[1]!;
  const part = await ledger.errorsWith(sold.replace("-10", "-5").replace("1100", "550"));
  deepStrictEqual(part.map(({ code }) => code), ["E4002"]);
  // And one that leaves it all of them is written.
  const more = await ledgerOf(buy(), buy().replace('"buy"', '"more"'), SALE);
  deepStrictEqual(await more.errorsWith(sold), []);
  console.log("✓ so does an entry that is added with an earlier date (w31-routine/805)");
}
