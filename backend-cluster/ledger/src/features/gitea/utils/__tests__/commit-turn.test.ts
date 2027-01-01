import AsyncLock from "async-lock";
import { inCommitTurn } from "@/features/gitea/utils/commit-turn";
import { RateLimitedError, ServiceUnavailableError } from "@/shared/errors";
import { asyncContext, getRequestContext } from "@/shared/async-context";

// The shared lock's settings, with a wait a test can sit out.
jest.mock("@/shared/lock", () => ({
  lock: new (jest.requireActual<typeof AsyncLock>("async-lock"))({
    timeout: 40,
    maxPending: 1000,
  }),
}));

describe("inCommitTurn (w31-routine/787)", () => {
  const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  it("commits to one ledger in the order of arrival, whatever its letter case", async () => {
    const steps: string[] = [];
    const write = (repo: string, name: string) =>
      inCommitTurn("Alice", repo, async () => {
        steps.push(`${name} starts`);
        await pause(5);
        steps.push(`${name} ends`);
      });
    await Promise.all([write("books", "1"), write("Books", "2")]);
    expect(steps).toEqual(["1 starts", "1 ends", "2 starts", "2 ends"]);
  });

  it("does not hold up another ledger", async () => {
    let release!: () => void;
    const held = inCommitTurn(
      "alice",
      "books",
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    await expect(inCommitTurn("alice", "other", async () => 1)).resolves.toBe(
      1,
    );
    release();
    await held;
  });

  it("refuses a write that waited too long, with nothing sent", async () => {
    let release!: () => void;
    const held = inCommitTurn(
      "alice",
      "books",
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const commit = jest.fn();
    const refusal = await inCommitTurn("alice", "books", commit).catch(
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(RateLimitedError);
    expect(refusal).toMatchObject({
      message: expect.stringContaining("nothing was written"),
      metadata: { retryAfter: 5 },
    });
    release();
    await held;
    expect(commit).not.toHaveBeenCalled();
    await expect(inCommitTurn("alice", "books", async () => 2)).resolves.toBe(
      2,
    );
  });

  it("gives the turn on, to one write, when a commit is not answered in time", async () => {
    jest.useFakeTimers();
    try {
      let answer!: () => void;
      const hung = inCommitTurn(
        "alice",
        "books",
        () => new Promise<void>((resolve) => (answer = resolve)),
      );
      const outcome = expect(hung).rejects.toBeInstanceOf(
        ServiceUnavailableError,
      );
      await jest.advanceTimersByTimeAsync(90_000);
      await outcome;

      const steps: string[] = [];
      const write = (name: string) =>
        inCommitTurn("alice", "books", async () => {
          steps.push(`${name} starts`);
          await pause(5);
          steps.push(`${name} ends`);
        });
      const writes = Promise.all([write("1"), write("2")]);
      // The answer comes after all, in the next write's turn.
      answer();
      await jest.advanceTimersByTimeAsync(20);
      await writes;
      expect(steps).toEqual(["1 starts", "1 ends", "2 starts", "2 ends"]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("passes the turn on after a failure, and the failure as it is", async () => {
    const failure = new Error("refused");
    const failing = inCommitTurn("alice", "books", async () => {
      throw failure;
    });
    const next = inCommitTurn("alice", "books", async () => 4);
    await expect(failing).rejects.toBe(failure);
    await expect(next).resolves.toBe(4);
  });

  // The lock runs a waiting function from the one it waited for.
  it("keeps each waiting request's own context", async () => {
    const seen = (requestId: string) =>
      asyncContext.run({ requestId }, () =>
        inCommitTurn("alice", "books", async () => {
          await pause(2);
          return getRequestContext()?.requestId;
        }),
      );
    expect(await Promise.all([seen("a"), seen("b"), seen("c")])).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});
