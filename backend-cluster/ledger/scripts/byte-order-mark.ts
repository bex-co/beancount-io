/**
 * A file that starts with a UTF-8 byte-order mark, through the real
 * projection on the live engine (w31-routine/400). The load reads a committed file
 * with `TextDecoder`, which drops a leading mark, so the hosted ledger reads a
 * marked file clean; stock 3.2.3 reports `Invalid token` there instead, a
 * difference the README records. The projection every bean-check-gated write
 * runs read each written file with the mark kept, so an append, an entry add,
 * a rename or a whole-file write to a marked file previewed `Invalid token:
 * '\uFEFF;'` at line 1 and was refused, though `checkLedger` read the same
 * file clean.
 *
 * Now a write that keeps the mark previews what the load reads after its
 * commit: no new error over a marked `main.bean` or included file whose first
 * line is a comment, an option, a pushtag or a dated entry, and the same
 * errors as the unmarked text for a first line that is wrong. The
 * guided-setup check (`checkLedgerFiles`) reads the same way.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import { committingRepo } from "./entry-move";

const BOM = "\uFEFF";

const OPENS =
  "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\n";
const entry = (day: number, amount: string) =>
  `2026-08-${day} * "Probe"\n  Assets:Cash  -${amount} USD\n  Expenses:Food  ${amount} USD\n`;

/** Each first line, and what closes it at the file's end. */
const FIRST_LINES = [
  ["a comment", "; probe file\n", ""],
  ["an option", 'option "operating_currency" "USD"\n', ""],
  ["a pushtag", "pushtag #qa\n", "poptag #qa\n"],
  ["a dated entry", entry(16, "0.50"), ""],
] as const;

const show = (errors: readonly BeancountErrorPublic[]) =>
  errors.map(
    (error) =>
      `${error.source?.filename}:${error.source?.lineno} ${error.message}`,
  );

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

function fail(message: string): never {
  throw new Error(`byte-order mark: ${message}`);
}

export async function verifyByteOrderMark(): Promise<void> {
  for (const [first, line, trailer] of FIRST_LINES) {
    for (const marked of ["main.bean", "qa/marked.bean"] as const) {
      const body = `${entry(17, "1.00")}${trailer}`;
      const committed: Record<string, string> =
        marked === "main.bean"
          ? { "main.bean": `${BOM}${line}${OPENS}${body}` }
          : {
              "main.bean": `${OPENS}include "qa/marked.bean"\n`,
              "qa/marked.bean": `${BOM}${line}${body}`,
            };
      const { factory } = committingRepo(committed);
      const service = new LedgerDataService(factory as never, {} as never);
      const params = { ledgerId: "synthetic/bom", userId: undefined };
      const where = `a marked ${marked} whose first line is ${first}`;
      deepStrictEqual(
        show(await service.getErrors(params)),
        [],
        `${where} loads clean (w31-routine/400)`,
      );

      // An append keeps the mark; so does writing the file's own bytes back.
      for (const [write, content] of [
        ["an append", `${committed[marked]}${entry(19, "4.00")}`],
        ["a whole-file write of its own bytes", committed[marked]],
      ] as const) {
        const overlays = [{ path: marked, content: b64(content) }];
        const projected = await projectNewLedgerErrors(
          await service.checkProjectedErrors({ ...params, overlays }),
          () => service.getErrors(params),
        );
        deepStrictEqual(
          [projected.errorsAfter, show(projected.newErrors)],
          [0, []],
          `${write} to ${where} previews clean, as the load reads it after the commit (w31-routine/400)`,
        );
        // A first-line entry is read, not dropped as stock drops it.
        if (first !== "a dated entry") continue;
        const [id] = await service.projectedEntryIds({
          ...params,
          overlays,
          ranges: [{ file: marked, startLine: 0, lineCount: 3 }],
        });
        if (id === null) fail(`${write} to ${where} drops its first entry`);
      }

      const setup = await service.checkLedgerFiles({
        files: Object.entries(committed).map(([path, content]) => ({
          path,
          content: b64(content),
        })),
      });
      deepStrictEqual(
        show(setup),
        [],
        `the guided-setup check of ${where} reads clean (w31-routine/400)`,
      );
    }
  }
  console.log(
    "✓ a write that keeps a file's leading byte-order mark previews what the load reads: no new error for a first-line comment, option, pushtag or dated entry, in main.bean or an included file (w31-routine/400)",
  );

  // Adding the mark to `main.bean`: the preview and the load after the commit
  // agree, and an include on its first line still reaches its file.
  const files: Record<string, string> = {
    "main.bean": `include "qa/marked.bean"\n${OPENS}`,
    "qa/marked.bean": entry(17, "1.00"),
  };
  const { factory } = committingRepo(files);
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/bom-added", userId: undefined };
  const withMark = `${BOM}${files["main.bean"]}`;
  const overlays = [{ path: "main.bean", content: b64(withMark) }];
  deepStrictEqual(
    show(await service.checkProjectedErrors({ ...params, overlays })),
    [],
    "adding a mark to main.bean previews clean (w31-routine/400)",
  );
  deepStrictEqual(
    await service.projectedSourceFiles({ ...params, overlays }),
    ["main.bean", "qa/marked.bean"],
    "an include on a marked main.bean's first line still loads its file (w31-routine/400)",
  );
  files["main.bean"] = withMark;
  deepStrictEqual(
    show(await service.getErrors(params)),
    [],
    "and the ledger the commit leaves loads clean, the verdict the preview gave (w31-routine/400)",
  );
  console.log(
    "✓ adding a mark to main.bean previews the verdict its commit loads, and a first-line include still reaches its file (w31-routine/400)",
  );

  // A first line that is wrong after the mark reports its own error, the one
  // the same text without the mark reports.
  for (const wrong of [
    `2026-13-01 open Assets:Other USD\n${OPENS}`,
    `2026-01-01 opne Assets:Other USD\n${OPENS}`,
  ]) {
    const projected = async (text: string) =>
      show(
        await service.checkProjectedErrors({
          ...params,
          overlays: [{ path: "main.bean", content: b64(text) }],
        }),
      );
    const unmarked = await projected(wrong);
    if (unmarked.length === 0) {
      fail(
        `${JSON.stringify(wrong.split("\n")[0])} is no longer an error; pick another wrong first line`,
      );
    }
    deepStrictEqual(
      await projected(`${BOM}${wrong}`),
      unmarked,
      "a wrong first line after the mark reports its own error (w31-routine/400)",
    );
  }
  console.log(
    "✓ a first line that is wrong after the mark still reports its own error, not the mark (w31-routine/400)",
  );
}
