import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import AsyncLock from "async-lock";
import {
  inLedgerWriteTurn,
  ledgerWriteTurnTaken,
} from "@/features/ledger/utils/ledger-write-turn";
import { runIdempotentSliceWrite } from "@/features/ledger/utils/source-slice-idempotency";
import { favaApiErrorToDomainError, FavaApiError } from "@/foundation/fava";
import { asyncContext, getRequestContext } from "@/shared/async-context";
import { ConflictError } from "@/shared/errors";

// The shared lock's settings, with a wait that a test can sit out, and that no
// turn of a few milliseconds outlasts on a busy machine.
jest.mock("@/shared/lock", () => ({
  ...jest.requireActual("@/shared/lock"),
  lock: new (jest.requireActual<typeof AsyncLock>("async-lock"))({
    timeout: 600,
    maxPending: 1000,
  }),
}));

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** A turn that lasts until it is released. */
function holdTurn(ledgerId: string) {
  let release!: () => void;
  const held = inLedgerWriteTurn(
    ledgerId,
    () => new Promise<void>((done) => (release = done)),
  );
  return async () => {
    release();
    await held;
  };
}

describe("inLedgerWriteTurn (w31-routine/787)", () => {
  it("makes the writes to one ledger one after the other, in the order they came", async () => {
    const steps: string[] = [];
    const write = (ledgerId: string, name: string) =>
      inLedgerWriteTurn(ledgerId, async () => {
        steps.push(`${name} starts`);
        await pause(3);
        steps.push(`${name} ends`);
      });
    await Promise.all([
      write("alice/main", "1"),
      write("Alice/Main", "2"),
      write("alice/main", "3"),
    ]);
    expect(steps).toEqual(
      ["1", "2", "3"].flatMap((name) => [`${name} starts`, `${name} ends`]),
    );
    expect(ledgerWriteTurnTaken("alice/main")).toBe(false);
  });

  it("does not hold up another ledger", async () => {
    const release = holdTurn("alice/main");
    await expect(inLedgerWriteTurn("alice/other", async () => 1)).resolves.toBe(
      1,
    );
    await release();
  });

  it("goes ahead without its turn rather than wait for ever, and only once", async () => {
    const release = holdTurn("alice/main");
    const write = jest.fn(async () => "written");
    await expect(inLedgerWriteTurn("alice/main", write)).resolves.toBe(
      "written",
    );
    await release();
    await pause(5);
    expect(write).toHaveBeenCalledTimes(1);
  });

  // The lock runs a waiting function from the request it waited for, whose
  // credential would then go out with this one's reads.
  it("keeps each waiting request's own context", async () => {
    const seen = (requestId: string) =>
      asyncContext.run({ requestId, sessionToken: requestId }, () =>
        inLedgerWriteTurn("alice/main", async () => {
          await pause(2);
          return getRequestContext()?.sessionToken;
        }),
      );
    expect(await Promise.all([seen("a"), seen("b"), seen("c")])).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  describe("when another commit took the branch", () => {
    const refusal = (code: string | null) => {
      const error =
        "Ledger file conflict: the ledger changed under a concurrent write; re-read it and retry";
      return favaApiErrorToDomainError(
        new FavaApiError(error, 409, { error, code } as never),
        "commit",
      );
    };

    it("knows the ledger service's code for it", () => {
      const source = resolve(
        __dirname,
        "../../../../../../ledger/src/api/files.ts",
      );
      expect(readFileSync(source, "utf8")).toContain(
        'const LEDGER_MOVED = "LEDGER_MOVED";',
      );
    });

    it("makes a write again whose files are as they were", async () => {
      const write = jest
        .fn()
        .mockRejectedValueOnce(refusal("LEDGER_MOVED"))
        .mockRejectedValueOnce(refusal("LEDGER_MOVED"))
        .mockResolvedValue("written");
      await expect(inLedgerWriteTurn("alice/main", write)).resolves.toBe(
        "written",
      );
    });

    it("gives up after three, saying that nothing was written and what to do", async () => {
      const write = jest.fn().mockRejectedValue(refusal("LEDGER_MOVED"));
      await expect(inLedgerWriteTurn("alice/main", write)).rejects.toEqual(
        expect.objectContaining({
          category: "CONFLICT",
          message: expect.stringContaining("nothing was written"),
          metadata: expect.objectContaining({
            hint: expect.stringMatching(/^Nothing .* Send the same call again/),
          }),
        }),
      );
      expect(write).toHaveBeenCalledTimes(3);
    });

    it("never makes a write again whose files changed", async () => {
      const conflict = refusal(null);
      expect(conflict).toBeInstanceOf(ConflictError);
      const write = jest.fn().mockRejectedValue(conflict);
      await expect(inLedgerWriteTurn("alice/main", write)).rejects.toBe(
        conflict,
      );
      expect(write).toHaveBeenCalledTimes(1);
    });
  });
});

describe("a delete or an edit of an entry that waits for its turn", () => {
  const HEAD = "c".repeat(40);
  const run = (send: jest.Mock, dryRun = false) =>
    runIdempotentSliceWrite({
      client: {
        repo: {
          repoGetAllCommits: async () => ({
            data: { success: true, data: [{ sha: HEAD }] },
          }),
        },
      } as never,
      ledgerOwner: "alice",
      ledgerName: "main",
      userId: "usr_alice",
      operation: "deleteEntry",
      requestId: undefined,
      request: {},
      dryRun,
      send: send as never,
    });

  // The one ahead may be the delete that hands this one's hash to the twin.
  it("names its entry on the ledger as the call found it", async () => {
    const send = jest.fn(async (_how: object) => ({ message: "done" }));
    const release = holdTurn("alice/main");
    const waiting = run(send);
    await pause(5);
    expect(send).not.toHaveBeenCalled();
    await release();
    await waiting;
    expect(send.mock.calls).toEqual([[{ base: HEAD }]]);
  });

  it("costs no extra read when there is no one ahead", async () => {
    const send = jest.fn(async (_how: object) => ({ message: "done" }));
    await run(send);
    expect(send.mock.calls).toEqual([[{}]]);
  });

  it("does not wait to preview", async () => {
    const release = holdTurn("alice/main");
    const send = jest.fn(async (_how: object) => ({ message: "would" }));
    await run(send, true);
    expect(send.mock.calls).toEqual([[{}]]);
    await release();
  });
});
