/**
 * w31-routine/462: every way a ledger's files reach the engine refuses
 * includes nested past MAX_INCLUDE_DEPTH before the engine runs, as a 400 the
 * error middleware answers and backend-v2 reads as BAD_USER_INPUT on MCP,
 * REST and GraphQL. The engine is stubbed to say that it was reached; the
 * live check is `scripts/include-depth.ts` in `verify:rustledger`.
 */
const ENGINE_REACHED = "the engine was handed the files";

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => {
        throw new Error(ENGINE_REACHED);
      },
    },
  }),
}));

jest.mock("@/foundation/rustledger/rustledger-worker-pool", () => ({
  getRustledgerWorkerPool: () => ({
    findEntrySlices: async () => {
      throw new Error(ENGINE_REACHED);
    },
  }),
}));

import { BadUserInputError } from "@/shared/errors";
import { toErrorResponse } from "@/server/error-middleware";
import {
  countLedgerDirectives,
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "../engine";
import { MAX_INCLUDE_DEPTH } from "../include-depth";
import { findEntrySlicesAsync } from "../source-slice-worker";

/** `main.bean` and a chain of `depth` `.txt` files below it, each including the next. */
function chain(depth: number) {
  const files: Record<string, string> = {
    "main.bean": '2026-01-01 open Assets:Cash\ninclude "c/f0.txt"\n',
  };
  for (let n = 0; n < depth; n += 1) {
    files[`c/f${n}.txt`] = n + 1 < depth ? `include "f${n + 1}.txt"\n` : "";
  }
  return files;
}

const READS: Array<
  [string, (files: Record<string, string>) => Promise<unknown>]
> = [
  ["parseLedgerFiles", (files) => parseLedgerFiles(files, "main.bean")],
  [
    "queryLedgerFilesResult",
    (files) => queryLedgerFilesResult(files, "main.bean", "SELECT date"),
  ],
  [
    "countLedgerDirectives",
    (files) => countLedgerDirectives(files, "main.bean"),
  ],
  [
    "findEntrySlicesAsync",
    (files) => findEntrySlicesAsync(files, "main.bean", ["h"]),
  ],
];

describe("includes nested past the limit", () => {
  it.each(READS)(
    "%s refuses them before the engine runs",
    async (_name, read) => {
      const refused = await read(chain(MAX_INCLUDE_DEPTH + 1)).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(BadUserInputError);
      expect(toErrorResponse(refused)).toEqual({
        status: 400,
        body: {
          success: false,
          error: `Includes nest too deep: include "f${MAX_INCLUDE_DEPTH}.txt" at c/f${MAX_INCLUDE_DEPTH - 1}.txt:1 opens c/f${MAX_INCLUDE_DEPTH}.txt ${MAX_INCLUDE_DEPTH + 1} levels below main.bean, past the limit of ${MAX_INCLUDE_DEPTH}. Include the deeper files from a file nearer main.bean.`,
          code: null,
          details: null,
        },
      });
    },
  );

  it.each(READS)(
    "%s hands the engine a chain at the limit",
    async (_name, read) => {
      await expect(read(chain(MAX_INCLUDE_DEPTH))).rejects.toThrow(
        ENGINE_REACHED,
      );
    },
  );
});
