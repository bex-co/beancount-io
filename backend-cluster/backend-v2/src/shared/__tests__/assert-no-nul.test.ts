import { ARGUMENT_LIMITS } from "@/shared/argument-limits";
import { assertNoNulDeep } from "@/shared/assert-no-nul";
import { BadUserInputError, ErrorCategory } from "@/shared/errors";
import { ECHO_MAX } from "@/shared/errors/bound-echoes";
import { NUL_EXEMPT_PATHS } from "@/shared/nul-exempt-paths";

const { maxStringLength } = ARGUMENT_LIMITS;
const AT_LIMIT_KEY = "k".repeat(maxStringLength);
const OVER_LIMIT_KEY = "k".repeat(maxStringLength + 1);

function catchThrown(fn: () => void): unknown {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("assertNoNulDeep object-key string-length ceiling (w31-routine/596)", () => {
  it("refuses a 1,048,577-char top-level object key as BAD_USER_INPUT without echoing it", () => {
    const error = catchThrown(() =>
      assertNoNulDeep({ [OVER_LIMIT_KEY]: "ok" }),
    );
    expect(error).toBeInstanceOf(BadUserInputError);
    const bad = error as BadUserInputError;
    expect(bad.category).toBe(ErrorCategory.BAD_USER_INPUT);
    expect(bad.metadata).toMatchObject({ field: "arguments" });
    expect(bad.message).toBe(
      `arguments must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
    );
    expect(bad.message.length).toBeLessThan(200);
    expect(bad.message).not.toContain("kkkkk");
  });

  it.each([
    [
      "entries[].entry.meta",
      {
        entries: [
          {
            type: "open",
            entry: {
              date: "2026-01-01",
              account: "Assets:QA:BigKey",
              meta: { [OVER_LIMIT_KEY]: "ok" },
            },
          },
        ],
      },
      undefined,
      "",
      "entries.0.entry.meta",
    ],
    [
      "MCP params._meta",
      { _meta: { [OVER_LIMIT_KEY]: 1 } },
      undefined,
      "params",
      "params._meta",
    ],
    [
      "initialize params.capabilities.experimental",
      { capabilities: { experimental: { [OVER_LIMIT_KEY]: true } } },
      undefined,
      "params",
      "params.capabilities.experimental",
    ],
    [
      "setup.capabilities",
      { setup: { capabilities: { [OVER_LIMIT_KEY]: "enabled" } } },
      undefined,
      "",
      "setup.capabilities",
    ],
  ])(
    "refuses a 1,048,577-char nested object key in %s naming the parent path with a bounded message",
    (_label, payload, exempt, initialPath, expectedField) => {
      const error = catchThrown(() =>
        assertNoNulDeep(payload, exempt, initialPath),
      );
      expect(error).toBeInstanceOf(BadUserInputError);
      const bad = error as BadUserInputError;
      expect(bad.category).toBe(ErrorCategory.BAD_USER_INPUT);
      expect(bad.metadata).toMatchObject({ field: expectedField });
      expect(bad.message).toBe(
        `${expectedField} must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
      );
      expect(bad.message.length).toBeLessThan(200);
      expect(String(bad.metadata?.field).length).toBeLessThan(200);
      expect(bad.message).not.toContain("kkkkk");
    },
  );

  it("accepts a 1,048,576-char object key control at root and inside entries[].entry.meta", () => {
    expect(() => assertNoNulDeep({ [AT_LIMIT_KEY]: "ok" })).not.toThrow();
    expect(() =>
      assertNoNulDeep({
        entries: [
          {
            type: "open",
            entry: {
              date: "2026-01-01",
              account: "Assets:QA:BigKey",
              meta: { [AT_LIMIT_KEY]: "ok" },
            },
          },
        ],
      }),
    ).not.toThrow();
  });

  it("never exempts an object key under NUL_EXEMPT_PATHS", () => {
    const error = catchThrown(() =>
      assertNoNulDeep(
        { content: { [OVER_LIMIT_KEY]: "ok" } },
        NUL_EXEMPT_PATHS,
      ),
    );
    expect(error).toBeInstanceOf(BadUserInputError);
    const bad = error as BadUserInputError;
    expect(bad.category).toBe(ErrorCategory.BAD_USER_INPUT);
    expect(bad.metadata).toMatchObject({ field: "content" });
    expect(bad.message).toBe(
      `content must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
    );
  });

  it("enforces length before NUL/surrogate checks on oversized keys while keeping NUL and surrogate checks on normal keys", () => {
    const overWithNul = catchThrown(() =>
      assertNoNulDeep({ [`${OVER_LIMIT_KEY}\u0000`]: "ok" }),
    );
    expect(overWithNul).toBeInstanceOf(BadUserInputError);
    expect((overWithNul as BadUserInputError).message).toBe(
      `arguments must be at most ${maxStringLength} characters (received ${maxStringLength + 2})`,
    );

    const nulKey = catchThrown(() => assertNoNulDeep({ ["k\u0000"]: "ok" }));
    expect(nulKey).toBeInstanceOf(BadUserInputError);
    expect((nulKey as BadUserInputError).message).toContain(
      "must not contain a NUL",
    );

    const loneKey = catchThrown(() => assertNoNulDeep({ ["k\ud800"]: "ok" }));
    expect(loneKey).toBeInstanceOf(BadUserInputError);
    expect((loneKey as BadUserInputError).message).toContain(
      "must be well-formed Unicode text",
    );
  });

  it("bounds a valid long parent key (including space-separated words) in child refusal messages and metadata.field", () => {
    const spacedKey = "word ".repeat(2_000);
    const spacedChildError = catchThrown(() =>
      assertNoNulDeep({ meta: { [spacedKey]: { [OVER_LIMIT_KEY]: "ok" } } }),
    );
    expect(spacedChildError).toBeInstanceOf(BadUserInputError);
    const badSpaced = spacedChildError as BadUserInputError;
    expect(badSpaced.category).toBe(ErrorCategory.BAD_USER_INPUT);
    expect(badSpaced.message.length).toBeLessThanOrEqual(ECHO_MAX + 100);
    expect(String(badSpaced.metadata?.field).length).toBeLessThanOrEqual(
      ECHO_MAX + 20,
    );
    expect(badSpaced.message).not.toContain(spacedKey);

    const runKey = "k".repeat(5_000);
    const runChildError = catchThrown(() =>
      assertNoNulDeep({ meta: { [runKey]: "a\u0000b" } }),
    );
    expect(runChildError).toBeInstanceOf(BadUserInputError);
    const badRun = runChildError as BadUserInputError;
    expect(badRun.message.length).toBeLessThanOrEqual(ECHO_MAX + 100);
    expect(String(badRun.metadata?.field).length).toBeLessThanOrEqual(
      ECHO_MAX + 20,
    );
  });
});

describe("assertNoNulDeep string-length ceiling counts characters", () => {
  const AT_LIMIT_ASTRAL = "💰".repeat(maxStringLength);
  const OVER_LIMIT_ASTRAL = "💰".repeat(maxStringLength + 1);

  it("accepts a string and an object key of exactly the limit in astral characters", () => {
    expect(() => assertNoNulDeep({ note: AT_LIMIT_ASTRAL })).not.toThrow();
    expect(() => assertNoNulDeep({ [AT_LIMIT_ASTRAL]: "ok" })).not.toThrow();
  });

  it("refuses a string one astral character past the limit, counting characters in the refusal", () => {
    const error = catchThrown(() =>
      assertNoNulDeep({ note: OVER_LIMIT_ASTRAL }),
    );
    expect(error).toBeInstanceOf(BadUserInputError);
    expect((error as BadUserInputError).message).toBe(
      `note must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
    );
  });
});
