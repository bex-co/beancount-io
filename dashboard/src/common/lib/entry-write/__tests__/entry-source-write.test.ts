import { describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { createEntrySourceWrite } from "../entry-source-write";

/** Delete, no answer, Delete again took the twin too (w23-routine/549). */
type Variables = { ledgerId: string; input: Record<string, string> };

const refusal = (code: string, more: object = {}) =>
  new CombinedGraphQLErrors({
    errors: [{ message: code, extensions: { code, ...more } }],
  });
const lost = () => new TypeError("Failed to fetch");
const inProgress = () => refusal("CONFLICT", { requestInProgress: true });

const remove: Variables = {
  ledgerId: "alice/books",
  input: { entryHash: "coffee", sha256sum: "abc" },
};

function setup() {
  const send = vi.fn<(variables: Variables) => Promise<string>>();
  send.mockResolvedValue("done");
  return {
    send,
    write: createEntrySourceWrite(async () => {}),
    ids: () => send.mock.calls.map(([{ input }]) => input.requestId),
  };
}

describe("createEntrySourceWrite", () => {
  it.each([
    ["a lost answer", lost()],
    ["a rate limit", refusal("RATE_LIMITED")],
    ["an outage", refusal("SERVICE_UNAVAILABLE")],
    ["an ended session", refusal("UNAUTHENTICATED")],
  ])("sends the same write under the same id after %s", async (_, error) => {
    const { send, write, ids } = setup();
    send.mockRejectedValueOnce(lost()).mockRejectedValueOnce(error);
    await expect(write(remove, send)).rejects.toThrow();
    await expect(write(remove, send)).rejects.toThrow();
    await expect(write(remove, send)).resolves.toBe("done");
    expect(ids()[0]).toEqual(expect.any(String));
    expect(new Set(ids()).size).toBe(1);
  });

  it("keeps the id when the first is still being written, and says to try again", async () => {
    const { send, write, ids } = setup();
    for (let i = 0; i < 4; i += 1) send.mockRejectedValueOnce(inProgress());
    const error = await write(remove, send).catch((caught: unknown) => caught);
    expect(getErrorMessageKey(error)).toBe("common.errors.generic");
    await write(remove, send);
    expect(ids()).toHaveLength(5);
    expect(new Set(ids()).size).toBe(1);
  });

  it("names a delete asked for after the first one its own", async () => {
    const { send, write, ids } = setup();
    await write(remove, send);
    await write(remove, send);
    expect(new Set(ids()).size).toBe(2);
  });

  it("does so once the text, the entry or the ledger differs", async () => {
    const { send, write, ids } = setup();
    send.mockRejectedValue(lost());
    const { input } = remove;
    const all = [
      { ...remove, input: { ...input, newContent: "5.50" } },
      { ...remove, input: { ...input, newContent: "6.00" } },
      remove,
      { ...remove, input: { ...input, entryHash: "tea" } },
      { ...remove, ledgerId: "alice/other" },
    ];
    for (const variables of all) {
      await expect(write(variables, send)).rejects.toThrow();
    }
    expect(new Set(ids()).size).toBe(all.length);
  });

  it.each(["CONFLICT", "NOT_FOUND"])(
    "does so once the server answered %s",
    async (code) => {
      const { send, write, ids } = setup();
      send.mockRejectedValueOnce(refusal(code));
      await expect(write(remove, send)).rejects.toThrow();
      await write(remove, send);
      expect(new Set(ids()).size).toBe(2);
    },
  );
});
