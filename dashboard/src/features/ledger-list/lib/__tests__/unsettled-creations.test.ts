import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { createUnderId, unsettledCreations } from "../unsettled-creations";

/** Create, no answer, Create again was refused (w23-routine/568). */
const refusal = (code: string, more: object = {}) =>
  new CombinedGraphQLErrors({
    errors: [{ message: code, extensions: { code, ...more } }],
  });
const lost = () => new TypeError("Failed to fetch");
const badGateway = () =>
  new ServerError("Bad gateway", {
    response: new Response("", { status: 502 }),
    bodyText: "",
  });
const inProgress = () => refusal("CONFLICT", { requestInProgress: true });

const book = { name: "book", private: true };

function setup() {
  const send = vi.fn<(requestId: string) => Promise<string>>();
  send.mockResolvedValue("book");
  const readLists = vi.fn();
  return {
    send,
    readLists,
    create: (creation: object = book) =>
      createUnderId(creation, send, readLists),
    ids: () => send.mock.calls.map(([id]) => id),
  };
}

describe("createUnderId", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    unsettledCreations(new Map());
  });
  afterEach(() => void vi.useRealTimers());

  it.each([
    ["a dropped connection", lost()],
    ["a 502", badGateway()],
  ])(
    "says that trying again is safe after %s, and keeps the id",
    async (_, error) => {
      const { send, create, ids } = setup();
      send.mockRejectedValueOnce(error);
      const caught = await create().catch((thrown: unknown) => thrown);
      expect(getErrorMessageKey(caught)).toBe(
        "common.errors.ledgerCreateUnconfirmed",
      );
      await expect(create()).resolves.toBe("book");
      expect(ids()[0]).toEqual(expect.any(String));
      expect(ids()[1]).toBe(ids()[0]);
    },
  );

  it("asks for another ledger under a new id once one is made", async () => {
    const { create, ids } = setup();
    await create();
    await create();
    expect(ids()[1]).not.toBe(ids()[0]);
    expect(unsettledCreations().size).toBe(0);
  });

  it.each([
    ["name", { name: "other" }],
    ["description", { description: "mine" }],
    ["visibility", { private: false }],
    ["template", { template: "SAMPLE" }],
    ["currency", { currency: "EUR" }],
  ])(
    "takes a new id for a changed %s, and the first one back",
    async (_, changed) => {
      const { send, create, ids } = setup();
      send.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
      await create().catch(() => {});
      await create({ ...book, ...changed }).catch(() => {});
      await create();
      const [first, second, third] = ids();
      expect(second).not.toBe(first);
      expect(third).toBe(first);
    },
  );

  it.each(["CONFLICT", "RESOURCE_LIMIT_REACHED", "BAD_USER_INPUT"])(
    "passes on %s, which settles the attempt",
    async (code) => {
      const { send, readLists, create, ids } = setup();
      const error = refusal(code);
      send.mockRejectedValueOnce(lost()).mockRejectedValueOnce(error);
      await create().catch(() => {});
      await expect(create()).rejects.toBe(error);
      await create();
      expect(ids()[1]).toBe(ids()[0]);
      expect(ids()[2]).not.toBe(ids()[0]);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(readLists).not.toHaveBeenCalled();
    },
  );

  it.each(["RATE_LIMITED", "UNAUTHENTICATED"])(
    "keeps the id through %s, which can come before the look",
    async (code) => {
      const { send, create, ids } = setup();
      const error = refusal(code);
      send.mockRejectedValueOnce(lost()).mockRejectedValueOnce(error);
      await create().catch(() => {});
      await expect(create()).rejects.toBe(error);
      await create();
      expect(new Set(ids()).size).toBe(1);
    },
  );

  it("waits for a first attempt that is still at work", async () => {
    const { send, create, ids } = setup();
    send
      .mockRejectedValueOnce(inProgress())
      .mockRejectedValueOnce(inProgress());
    const made = create();
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(made).resolves.toBe("book");
    expect(ids()).toHaveLength(3);
    expect(new Set(ids()).size).toBe(1);
  });

  it("keeps the id when the first attempt outlasts the wait", async () => {
    const { send, create, ids } = setup();
    for (let i = 0; i < 4; i += 1) send.mockRejectedValueOnce(inProgress());
    const caught = create().catch((thrown: unknown) => thrown);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(getErrorMessageKey(await caught)).toBe(
      "common.errors.ledgerCreateUnconfirmed",
    );
    await create();
    expect(new Set(ids()).size).toBe(1);
  });

  it("reads the lists again until the ledger can no longer land", async () => {
    const { send, readLists, create } = setup();
    send.mockRejectedValueOnce(lost());
    await create().catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(readLists).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(readLists).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(readLists).toHaveBeenCalledTimes(6);
  });
});
