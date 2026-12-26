import { addToRollingWindow, incrementInWindow } from "../redis-counter";
import { getRedisClient } from "../redis-utils";
import { logger } from "@/shared/logger";

jest.mock("../redis-utils", () => ({ getRedisClient: jest.fn() }));
jest.mock("@/shared/logger", () => {
  const logs = { error: jest.fn() };
  return { logger: { child: () => logs } };
});

const clientMock = getRedisClient as jest.Mock;

function fakeRedis() {
  return { eval: jest.fn().mockResolvedValue([1, 60_000]) };
}

describe("incrementInWindow", () => {
  it("reports an unavailable counter when Redis is not initialized", async () => {
    clientMock.mockReturnValue(null);
    await expect(incrementInWindow("k", 60_000)).resolves.toBeUndefined();
  });

  it("increments and assigns expiry in one atomic command instead of separate writes", async () => {
    const redis = fakeRedis();
    clientMock.mockReturnValue(redis);

    await expect(incrementInWindow("k", 60_000)).resolves.toEqual({
      count: 1,
      resetInMs: 60_000,
    });
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), {
      keys: ["k"],
      arguments: ["60000", "1"],
    });
    expect(redis.eval).toHaveBeenCalledTimes(1);
  });

  it("adds several units in the same one command", async () => {
    const redis = fakeRedis();
    clientMock.mockReturnValue(redis);

    await incrementInWindow("k", 60_000, 7);
    expect(redis.eval).toHaveBeenCalledWith(expect.stringContaining("INCRBY"), {
      keys: ["k"],
      arguments: ["60000", "7"],
    });
  });

  it.each([0, -1, NaN, 1.5])(
    "charges no counter for an invalid unit count: %s",
    async (by) => {
      const redis = fakeRedis();
      clientMock.mockReturnValue(redis);
      await expect(incrementInWindow("k", 60_000, by)).resolves.toBeUndefined();
      expect(redis.eval).not.toHaveBeenCalled();
    },
  );

  it("does not log Redis errors containing command keys or credentials", async () => {
    const redis = fakeRedis();
    redis.eval.mockRejectedValue(
      new Error("EVAL synthetic-private-key secret-command-value"),
    );
    clientMock.mockReturnValue(redis);

    await expect(
      incrementInWindow("synthetic-private-key", 60_000),
    ).resolves.toBeUndefined();
    const calls = jest.mocked(logger.child({ module: "test" }).error).mock
      .calls;
    expect(calls.at(-1)).toEqual(["Redis counter unavailable"]);
    expect(JSON.stringify(calls)).not.toContain("secret-command-value");
    expect(JSON.stringify(calls)).not.toContain("synthetic-private-key");
  });

  it.each([0, -1, NaN, Infinity, 1.5])(
    "rejects an invalid expiry before a command can leave an immortal counter: %s",
    async (windowMs) => {
      const redis = fakeRedis();
      clientMock.mockReturnValue(redis);
      await expect(
        incrementInWindow("invalid-window", windowMs),
      ).resolves.toBeUndefined();
      expect(redis.eval).not.toHaveBeenCalled();
    },
  );
});

describe("addToRollingWindow", () => {
  it("reports an unavailable window when Redis is not initialized", async () => {
    clientMock.mockReturnValue(null);
    await expect(
      addToRollingWindow("k", 5, 60_000, 1_000),
    ).resolves.toBeUndefined();
  });

  it("adds and sums in one command, at the current slot unless one is given", async () => {
    const redis = { eval: jest.fn().mockResolvedValue([12, 494]) };
    clientMock.mockReturnValue(redis);

    await expect(addToRollingWindow("k", 5, 60_000, 1_000)).resolves.toEqual({
      total: 12,
      slot: 494,
    });
    expect(redis.eval).toHaveBeenLastCalledWith(
      expect.stringContaining("HINCRBY"),
      { keys: ["k"], arguments: ["5", "60000", "1000", ""] },
    );

    await addToRollingWindow("k", -5, 60_000, 1_000, 494);
    expect(redis.eval).toHaveBeenLastCalledWith(expect.any(String), {
      keys: ["k"],
      arguments: ["-5", "60000", "1000", "494"],
    });
    expect(redis.eval).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a fractional amount", 1.5, 60_000, 1_000, undefined],
    ["a slot longer than the window", 1, 1_000, 60_000, undefined],
    ["no slot length", 1, 60_000, 0, undefined],
    ["a fractional slot", 1, 60_000, 1_000, 2.5],
  ])("sends nothing for %s", async (_case, by, windowMs, slotMs, slot) => {
    const redis = { eval: jest.fn() };
    clientMock.mockReturnValue(redis);
    await expect(
      addToRollingWindow("k", by, windowMs, slotMs, slot),
    ).resolves.toBeUndefined();
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it("reports an unavailable window without logging what Redis said", async () => {
    const redis = {
      eval: jest.fn().mockRejectedValue(new Error("EVAL secret-owner-key")),
    };
    clientMock.mockReturnValue(redis);
    await expect(
      addToRollingWindow("secret-owner-key", 1, 60_000, 1_000),
    ).resolves.toBeUndefined();
    const calls = jest.mocked(logger.child({ module: "test" }).error).mock
      .calls;
    expect(calls.at(-1)).toEqual(["Redis counter unavailable"]);
    expect(JSON.stringify(calls)).not.toContain("secret-owner-key");
  });
});
