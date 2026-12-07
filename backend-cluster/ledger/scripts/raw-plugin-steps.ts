/**
 * Beancount's own steps under `option "plugin_processing_mode" "raw"`, on the
 * live engine through the real services (w31-routine/371). Raw mode runs only the
 * plugins a ledger declares, and `beancount.ops.pad`, `beancount.ops.balance`
 * and `beancount.ops.documents` are plugins stock imports: naming them is how
 * a raw-mode ledger turns padding, balance checks and document discovery back
 * on, in the order it names them. Hosted refused all three as unknown plugins,
 * so the failing balance read as two plugin errors, the padding was gone, and
 * the documents step ran whether it was named or not.
 *
 * Every answer below is stock `bean-check` 3.2.3's on the same text, at the
 * same lines, in the engine's words for a failed balance.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";

const RAW = 'option "plugin_processing_mode" "raw"';
const named = (...steps: string[]) =>
  steps.map((step) => `plugin "beancount.ops.${step}"`);

const OPENS = [
  "2026-11-01 open Assets:Bank USD",
  "2026-11-01 open Equity:Opening USD",
  "2026-11-01 open Expenses:Food",
];
const BODY = [
  ...OPENS,
  "2026-11-02 pad Assets:Bank Equity:Opening",
  "2026-11-03 balance Assets:Bank 100.00 USD",
  '2026-11-04 * "lunch"',
  "  Expenses:Food  12.00 USD",
  "  Assets:Bank",
  "2026-11-05 balance Assets:Bank 90.00 USD",
];
/** Three header lines, so the balances are lines 8 and 12 in every ledger. */
const ledger = (header: string[], body = BODY) =>
  [...[...header, "", "", ""].slice(0, 3), ...body].join("\n") + "\n";

const failed = (line: number, expected: string, got: string) =>
  `E2001@${line} Balance failed for Assets:Bank: expected ${expected}, got ${got}`;

async function read(header: string[]) {
  const files = { "main.bean": ledger(header) };
  const { errors } = await parseLedgerFiles(files, "main.bean", {
    repoPaths: ["main.bean"],
  });
  const { rows } = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT sum(position) WHERE account = 'Assets:Bank'",
  );
  return {
    errors: errors
      .map((error) => `${error.code}@${error.line} ${error.message}`)
      .sort(),
    bank: JSON.stringify(rows),
  };
}

const bank = (number: string) =>
  JSON.stringify([
    [{ positions: [{ units: { number, currency: "USD" } }] }],
  ]);

async function verifyPadAndBalanceSteps(): Promise<void> {
  const padded = failed(12, "90.00 USD", "88.00 USD");
  const unpadded = [
    failed(8, "100.00 USD", "0 USD"),
    failed(12, "90.00 USD", "-12.00 USD"),
  ].sort();
  deepStrictEqual(
    await read([RAW]),
    { errors: [], bank: bank("-12.00") },
    "a raw-mode ledger that names no step pads nothing and checks no balance, as stock (w21/656)",
  );
  deepStrictEqual(
    await read([RAW, ...named("pad", "balance")]),
    { errors: [padded], bank: bank("88.00") },
    "a raw-mode ledger that names the pad and balance steps pads and fails the 2026-11-05 balance alone, as stock (w31-routine/371)",
  );
  deepStrictEqual(
    await read([RAW, ...named("pad")]),
    { errors: [], bank: bank("88.00") },
    "a raw-mode ledger that names the pad step alone pads and checks no balance, as stock (w31-routine/371)",
  );
  deepStrictEqual(
    await read([RAW, ...named("balance")]),
    { errors: unpadded, bank: bank("-12.00") },
    "a raw-mode ledger that names the balance step alone checks both balances with no padding, as stock (w31-routine/371)",
  );
  deepStrictEqual(
    await read([RAW, ...named("balance", "pad")]),
    { errors: unpadded, bank: bank("88.00") },
    "a raw-mode ledger that names the balance step above the pad step checks both balances before padding, as stock (w31-routine/371)",
  );
  // Stock runs a named step a second time in the default mode: an `Unused
  // Pad entry` and the failure again. The parse runs it once.
  for (const steps of [[], named("pad", "balance")]) {
    deepStrictEqual(
      await read(steps),
      { errors: [padded], bank: bank("88.00") },
      "a default-mode ledger reads a named step clean and runs it once (w31-routine/371)",
    );
  }

  // Every write preview (updateLedgerFiles' dry run on MCP and REST,
  // GraphQL's updateLedgerFile) diffs this error list against the ledger's.
  const header = [RAW, ...named("pad", "balance")];
  const { factory } = committingRepo({
    "main.bean": ledger(header, OPENS),
  });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/raw-plugin-steps", userId: undefined };
  const preview = await service.checkProjectedErrors({
    ...params,
    overlays: [
      {
        path: "main.bean",
        content: Buffer.from(ledger(header)).toString("base64"),
      },
    ],
  });
  deepStrictEqual(
    (
      await projectNewLedgerErrors(preview, () => service.getErrors(params))
    ).newErrors.map((error) => `${error.source?.lineno} ${error.message}`),
    [
      "12 Balance failed for Assets:Bank: expected 90.00 USD, got 88.00 USD (2.00 too little)",
    ],
    "a write to a raw-mode ledger that names the pad and balance steps previews stock's one balance failure (w31-routine/371)",
  );
}

const DOCUMENTS = [
  "2026-11-01 open Assets:Bank USD",
  '2026-11-06 document Assets:Bank "missing.pdf"',
];
const STATEMENT = "docs/Assets/Bank/2026-11-10.stmt.pdf";

async function documentsOf(header: string[], repoPaths: string[]) {
  const { errors, directives } = await parseLedgerFiles(
    { "main.bean": ledger(header, DOCUMENTS) },
    "main.bean",
    { repoPaths },
  );
  return {
    errors: errors.map((error) => `${error.code}@${error.line} ${error.message}`),
    documents: directives.flatMap((directive) =>
      directive.type === "document" ? [directive.date] : [],
    ),
  };
}

async function verifyDocumentsStep(): Promise<void> {
  const missing = [
    "E8001@5 Document file not found: missing.pdf",
    "E7006@2 Document root 'nofolder' does not exist",
  ];
  const nofolder = 'option "documents" "nofolder"';
  deepStrictEqual(
    await documentsOf([RAW, nofolder], ["main.bean"]),
    { errors: [], documents: ["2026-11-06"] },
    "a raw-mode ledger that does not name the documents step checks no document root or file, as stock (w31-routine/371)",
  );
  deepStrictEqual(
    await documentsOf([RAW, nofolder, ...named("documents")], ["main.bean"]),
    { errors: missing, documents: ["2026-11-06"] },
    "a raw-mode ledger that names the documents step reports the missing root and file, as stock (w31-routine/371)",
  );
  deepStrictEqual(
    await documentsOf(["", nofolder], ["main.bean"]),
    { errors: missing, documents: ["2026-11-06"] },
    "a default-mode ledger reports the missing root and file, as stock (w31-routine/021)",
  );

  const docs = 'option "documents" "docs"';
  const withStatement = ["main.bean", "missing.pdf", STATEMENT];
  deepStrictEqual(
    (await documentsOf([RAW, docs], withStatement)).documents,
    ["2026-11-06"],
    "a raw-mode ledger that does not name the documents step finds no statement, as stock (w31-routine/371)",
  );
  for (const header of [[RAW, docs, ...named("documents")], ["", docs]]) {
    deepStrictEqual(
      await documentsOf(header, withStatement),
      { errors: [], documents: ["2026-11-06", "2026-11-10"] },
      "the documents step finds the statement under its root, as stock (w21/738, w31-routine/371)",
    );
  }
}

export async function verifyRawPluginSteps(): Promise<void> {
  await verifyPadAndBalanceSteps();
  await verifyDocumentsStep();
  console.log(
    "✓ raw plugin processing runs Beancount's pad, balance and documents steps only where the ledger names them, in its order, as stock (w31-routine/371)",
  );
}
