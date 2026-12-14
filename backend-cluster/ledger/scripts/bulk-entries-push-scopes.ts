/**
 * Live `@rustledger/wasm` verification for bulk-entry EOF push-scope isolation
 * (w31-routine/570). Exercises the exact `appendBlocks` + `LedgerDataService`
 * projection / `projectedEntryIds` path `POST /entries/:owner/:repo_name/bulk`
 * runs, verifying that entries added into files ending inside unpopped
 * `pushtag`/`pushmeta` scopes (trailing column-0, enclosing an existing entry,
 * indented, syntax-recovered, and BOM+CRLF) keep only their own tags/metadata,
 * preserve pre-existing `P0021`/`P0023` errors, resolve valid `entryHashes`
 * via `getContext`, and share one gap on repeated adds.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { appendBlocks } from "@/features/ledger/utils/line-ending";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import {
  entryInputToText,
  parseLedgerFiles,
  type ReplacedSourceRange,
} from "@/foundation/rustledger";
import type { LedgerEntryInput } from "@/foundation/ledger-api-types/ledger-entry-input";
import { committingRepo } from "./entry-move";

const BOM = String.fromCharCode(0xfeff);
const CRLF = "\r\n";

function fail(message: string): never {
  throw new Error(`bulk entries open push scopes: ${message}`);
}

type JournalRow = {
  entry_hash: string;
  payee?: string;
  narration?: string;
  tags?: string[];
  meta?: Record<string, unknown> | null;
};

function bulkCoffee(narration = "untagged bulk add"): LedgerEntryInput {
  return {
    type: "transaction",
    entry: {
      date: "2026-12-13",
      flag: "*",
      payee: "qa-20261214-bulk",
      narration,
      postings: [
        {
          account: "Expenses:Food:Coffee",
          units: { number: "5.00", currency: "USD" },
        },
        {
          account: "Assets:Bank:Checking",
          units: { number: "-5.00", currency: "USD" },
        },
      ],
    },
  };
}

/**
 * Run one bulk-append cycle (format -> appendBlocks -> checkProjectedErrors ->
 * projectNewLedgerErrors -> commit -> projectedEntryIds -> getJournal +
 * getContext) on `files["main.bean"]` against live `@rustledger/wasm`.
 */
async function runBulkAdd(
  files: Record<string, string>,
  ledgerId: string,
  entries: LedgerEntryInput[],
): Promise<{
  errorsBefore: number;
  errorsAfter: number;
  newErrorCount: number;
  hashes: string[];
  rows: JournalRow[];
  journal: LedgerJournalService;
}> {
  const { factory } = committingRepo(files);
  const data = new LedgerDataService(factory as never, {} as never);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId, userId: undefined };

  const texts = entries.map((entry) => entryInputToText(entry, 61, 2));
  const appended = appendBlocks(files["main.bean"]!, texts);
  const ranges: ReplacedSourceRange[] = appended.blocks.map((block) => ({
    file: "main.bean",
    ...block,
  }));
  const overlays = [
    {
      path: "main.bean",
      content: Buffer.from(appended.text, "utf8").toString("base64"),
    },
  ];
  const after = await data.checkProjectedErrors({
    ...params,
    overlays,
    enforceInputLimits: false,
  });
  const projection = await projectNewLedgerErrors(after, () =>
    data.getErrors(params),
  );
  const ids = await data.projectedEntryIds({
    ...params,
    overlays,
    ranges,
    enforceInputLimits: false,
  });
  if (!ids.every((id): id is string => id !== null)) {
    fail(
      `${ledgerId}: projectedEntryIds failed to resolve hashes: ${JSON.stringify(ids)}`,
    );
  }
  // Commit the appended content and verify post-commit journal + context.
  files["main.bean"] = appended.text;
  const listed = (
    await journal.getJournal({
      ...params,
      query: { includeSource: true },
    })
  ).data as unknown as JournalRow[];
  return {
    errorsBefore: projection.errorsBefore,
    errorsAfter: projection.errorsAfter,
    newErrorCount: projection.newErrors.length,
    hashes: ids,
    rows: listed,
    journal,
  };
}

const HEAD = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Bank:Checking USD",
  "2026-01-01 open Expenses:Food:Coffee USD",
].join("\n");

export async function verifyBulkEntriesOpenPushScopes(): Promise<void> {
  // 1. Exact w31-routine/570 Repro: trailing column-0 unpopped pushtag + pushmeta.
  {
    const files: Record<string, string> = {
      "main.bean": [
        HEAD,
        "",
        "pushtag #qa-20261214-work",
        'pushmeta qa_project: "alpha"',
        "",
      ].join("\n"),
    };
    const beforeCodes = (await parseLedgerFiles({ ...files }, "main.bean"))
      .errors.map((error) => error.code)
      .sort();
    if (JSON.stringify(beforeCodes) !== JSON.stringify(["P0021", "P0023"])) {
      fail(`repro fixture expected P0021+P0023, got ${JSON.stringify(beforeCodes)}`);
    }

    const first = await runBulkAdd(files, "synthetic/bulk-trailing-push", [
      bulkCoffee("untagged bulk add"),
    ]);
    if (
      first.errorsBefore !== 2 ||
      first.errorsAfter !== 2 ||
      first.newErrorCount !== 0
    ) {
      fail(`trailing push projection changed: ${JSON.stringify(first)}`);
    }
    const added = first.rows.find(
      (row) => row.narration === "untagged bulk add",
    );
    if (
      !added ||
      (added.tags?.length ?? 0) !== 0 ||
      added.meta !== null ||
      added.entry_hash !== first.hashes[0]
    ) {
      fail(`trailing push mutated added entry: ${JSON.stringify({ added, hashes: first.hashes })}`);
    }
    const ctx = await first.journal.getContext({
      ledgerId: "synthetic/bulk-trailing-push",
      userId: undefined,
      entryHash: first.hashes[0]!,
    });
    if (!ctx.slice.includes('"untagged bulk add"')) {
      fail(`trailing push hash resolved to wrong slice: ${ctx.slice}`);
    }

    // Repeated add shares the gap with zero poptag/popmeta lines.
    const second = await runBulkAdd(files, "synthetic/bulk-trailing-push-2", [
      bulkCoffee("second bulk add"),
    ]);
    const added2 = second.rows.find(
      (row) => row.narration === "second bulk add",
    );
    if (
      second.newErrorCount !== 0 ||
      second.errorsAfter !== 2 ||
      !added2 ||
      (added2.tags?.length ?? 0) !== 0 ||
      added2.meta !== null ||
      files["main.bean"].includes("poptag") ||
      files["main.bean"].includes("popmeta")
    ) {
      fail(`repeated trailing push add failed:\n${files["main.bean"]}`);
    }
  }

  // 2. Open column-0 pushtag/pushmeta enclosing an existing scoped entry (pop + re-push).
  {
    const files: Record<string, string> = {
      "main.bean": [
        HEAD,
        "",
        "pushtag #qa-20261214-work",
        'pushmeta qa_project: "alpha"',
        "",
        '2026-12-12 * "scoped-existing"',
        "  Expenses:Food:Coffee  3.00 USD",
        "  Assets:Bank:Checking -3.00 USD",
        "",
      ].join("\n"),
    };
    const first = await runBulkAdd(files, "synthetic/bulk-open-scope", [
      bulkCoffee("isolated bulk add"),
    ]);
    if (
      first.errorsBefore !== 2 ||
      first.errorsAfter !== 2 ||
      first.newErrorCount !== 0
    ) {
      fail(`open scope projection changed: ${JSON.stringify(first)}`);
    }
    const added = first.rows.find(
      (row) => row.narration === "isolated bulk add",
    );
    const existing = first.rows.find(
      (row) => row.narration === "scoped-existing",
    );
    if (
      !added ||
      (added.tags?.length ?? 0) !== 0 ||
      added.meta !== null ||
      added.entry_hash !== first.hashes[0]
    ) {
      fail(`open scope mutated added entry: ${JSON.stringify({ added, hashes: first.hashes })}`);
    }
    if (
      !existing ||
      JSON.stringify(existing.tags) !== JSON.stringify(["qa-20261214-work"]) ||
      existing.meta?.qa_project !== "alpha"
    ) {
      fail(`open scope altered existing scoped entry: ${JSON.stringify(existing)}`);
    }
    const ctx = await first.journal.getContext({
      ledgerId: "synthetic/bulk-open-scope",
      userId: undefined,
      entryHash: first.hashes[0]!,
    });
    if (!ctx.slice.includes('"isolated bulk add"')) {
      fail(`open scope hash resolved to wrong slice: ${ctx.slice}`);
    }

    // Second add shares the gap: still only one poptag and one popmeta.
    const second = await runBulkAdd(files, "synthetic/bulk-open-scope-2", [
      bulkCoffee("isolated second"),
    ]);
    const added2 = second.rows.find(
      (row) => row.narration === "isolated second",
    );
    const popTagCount = (
      files["main.bean"].match(/^poptag #qa-20261214-work$/gmu) ?? []
    ).length;
    const popMetaCount = (
      files["main.bean"].match(/^popmeta qa_project:$/gmu) ?? []
    ).length;
    if (
      second.newErrorCount !== 0 ||
      second.errorsAfter !== 2 ||
      !added2 ||
      (added2.tags?.length ?? 0) !== 0 ||
      added2.meta !== null ||
      popTagCount !== 1 ||
      popMetaCount !== 1
    ) {
      fail(`second add into open scope stacked pops or mutated entry:\n${files["main.bean"]}`);
    }
  }

  // 3. Indented and syntax-recovered open pushtag/pushmeta at EOF.
  for (const [label, lines] of [
    [
      "indented",
      ["  pushtag #qa-indented", '  pushmeta qa_ind: "yes"'],
    ],
    [
      "recovered",
      ["#TODO pushtag #qa-recovered", '#TODO pushmeta qa_rec: "val"'],
    ],
  ] as const) {
    const files: Record<string, string> = {
      "main.bean": [HEAD, "", ...lines, ""].join("\n"),
    };
    const result = await runBulkAdd(files, `synthetic/bulk-${label}-push`, [
      bulkCoffee(`isolated ${label}`),
    ]);
    const added = result.rows.find(
      (row) => row.narration === `isolated ${label}`,
    );
    if (
      result.newErrorCount !== 0 ||
      result.errorsAfter !== result.errorsBefore ||
      !added ||
      (added.tags?.length ?? 0) !== 0 ||
      added.meta !== null ||
      added.entry_hash !== result.hashes[0]
    ) {
      fail(
        `${label} push isolation failed: ${JSON.stringify({
          errorsBefore: result.errorsBefore,
          errorsAfter: result.errorsAfter,
          newErrorCount: result.newErrorCount,
          added,
          hashes: result.hashes,
        })}\n${files["main.bean"]}`,
      );
    }
  }

  // 4. Leading UTF-8 BOM + CRLF file with open push scope.
  {
    const files: Record<string, string> = {
      "main.bean": [
        `${BOM}${HEAD.replace(/\n/g, CRLF)}`,
        "",
        "pushtag #qa-bom",
        'pushmeta qa_bom: "crlf"',
        "",
        '2026-12-12 * "bom-scoped"',
        "  Expenses:Food:Coffee  3.00 USD",
        "  Assets:Bank:Checking -3.00 USD",
        "",
      ].join(CRLF),
    };
    const result = await runBulkAdd(files, "synthetic/bulk-bom-crlf", [
      bulkCoffee("isolated bom crlf"),
    ]);
    const added = result.rows.find(
      (row) => row.narration === "isolated bom crlf",
    );
    if (
      !files["main.bean"].startsWith(BOM) ||
      files["main.bean"].slice(1).includes(BOM) ||
      /(?<!\r)\n/u.test(files["main.bean"]) ||
      result.newErrorCount !== 0 ||
      result.errorsBefore !== 2 ||
      result.errorsAfter !== 2 ||
      !added ||
      (added.tags?.length ?? 0) !== 0 ||
      added.meta !== null ||
      added.entry_hash !== result.hashes[0]
    ) {
      fail(`BOM+CRLF push isolation failed:\n${JSON.stringify(files["main.bean"])}`);
    }
  }

  // 5. Control: balanced pushtag/poptag appends cleanly at EOF with 0 errors.
  {
    const files: Record<string, string> = {
      "main.bean": [
        HEAD,
        "",
        "pushtag #qa-closed",
        '2026-12-12 * "closed-scoped"',
        "  Expenses:Food:Coffee  3.00 USD",
        "  Assets:Bank:Checking -3.00 USD",
        "poptag #qa-closed",
        "",
      ].join("\n"),
    };
    const result = await runBulkAdd(files, "synthetic/bulk-balanced-control", [
      bulkCoffee("balanced control"),
    ]);
    const added = result.rows.find(
      (row) => row.narration === "balanced control",
    );
    const popCount = (files["main.bean"].match(/^poptag #qa-closed$/gmu) ?? [])
      .length;
    if (
      result.errorsBefore !== 0 ||
      result.errorsAfter !== 0 ||
      result.newErrorCount !== 0 ||
      popCount !== 1 ||
      !added ||
      (added.tags?.length ?? 0) !== 0 ||
      added.meta !== null ||
      added.entry_hash !== result.hashes[0]
    ) {
      fail(`balanced control failed:\n${files["main.bean"]}`);
    }
  }

  console.log(
    "✓ bulk entry appends isolate column-0, indented, recovered, and BOM+CRLF open pushtag/pushmeta scopes while keeping hashes and pre-existing errors intact (w31-routine/570)",
  );
}
