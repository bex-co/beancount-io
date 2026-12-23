import "reflect-metadata";
import { GraphQLError } from "graphql";
import { z } from "zod";
import type { RouterContext } from "@koa/router";
import {
  boundEchoes,
  echoValue,
  echoWithSuffix,
  NotFoundError,
  BadUserInputError,
} from "@/shared/errors";
import { cutChars, ECHO_MAX, firstChars } from "../bound-echoes";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { formatError } from "@/server/graphql/format-error";
import {
  envelopeFromThrown,
  splitToolFailure,
} from "@/features/ai-agent/api/mcp-errors";

/**
 * w1/225. A refusal interpolated the caller's value whole: a 5,000-character
 * path came back as a 5,021-character message, ESC and CRLF intact, on MCP,
 * REST and GraphQL.
 */
const LONG = "z".repeat(5000);
const bounded = `${"z".repeat(ECHO_MAX)}…`;
describe("firstChars and cutChars", () => {
  const emoji = "\u{1F600}";

  it("cut at whole characters, never splitting an astral one", () => {
    const text = "x".repeat(499) + emoji + "y".repeat(20);
    expect(firstChars(text, 500)).toBe("x".repeat(499) + emoji);
    expect(cutChars(text, 500)).toBe("x".repeat(499) + emoji + "…");
    expect(cutChars(text, 200, "...", 197)).toBe(`${"x".repeat(197)}...`);
  });

  it("leave a text within its character limit whole, however wide its UTF-16 length", () => {
    const text = emoji.repeat(300);
    expect(firstChars(text, 500)).toBe(text);
    expect(cutChars(text, 500)).toBe(text);
  });
});

/** A quoted echo keeps the limit inside its quotes, and both quotes. */
const quoted = (q: string) => `${q}${"z".repeat(ECHO_MAX)}…${q}`;

describe("boundEchoes", () => {
  it("keeps the first characters of a long run and an ellipsis", () => {
    expect(boundEchoes(`file not found: ${LONG}`)).toBe(
      `file not found: ${bounded}`,
    );
  });

  it("leaves ordinary text, and a run at the limit, as it is", () => {
    const atLimit = "a".repeat(ECHO_MAX);
    expect(boundEchoes(`Ledger ${atLimit} not found`)).toBe(
      `Ledger ${atLimit} not found`,
    );
  });

  it("escapes control characters but keeps tab and line feed", () => {
    expect(boundEchoes("a\u001b[31mb\r\nc\td\u007f")).toBe(
      "a\\u001b[31mb\\u000d\nc\td\\u007f",
    );
  });

  it("is idempotent", () => {
    const once = boundEchoes(`x ${LONG}\u001b`);
    expect(boundEchoes(once)).toBe(once);
  });

  it("keeps a run of astral characters that fits in code points", () => {
    const fits = `x'${"😀".repeat(ECHO_MAX - 3)}'`;
    expect(boundEchoes(fits)).toBe(fits);
  });

  it("never splits a character outside the BMP", () => {
    const out = boundEchoes("😀".repeat(500));
    expect([...out.replace("…", "")]).toHaveLength(ECHO_MAX);
    expect(out).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/u);
  });
});

/**
 * w31-routine/284. Only a run of more than 120 non-space characters was cut, so a
 * value of short words — a pasted CSV row, a paragraph, a file's text sent as
 * a path — formed no such run and came back whole: 1,889 characters in a
 * 1,914-character "File with ID", and the same on every surface.
 */
const WORDS = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
const WORDS_CUT = `${WORDS.slice(0, ECHO_MAX)}…`;

describe("boundEchoes on a quoted value of short words", () => {
  it.each(["'", '"', "`"])("cuts one inside its %s quotes", (q) => {
    expect(boundEchoes(`Unknown value ${q}${WORDS}${q}, use another`)).toBe(
      `Unknown value ${q}${WORDS_CUT}${q}, use another`,
    );
  });

  it("cuts each quoted value apart and keeps the prose between them", () => {
    expect(boundEchoes(`from "${WORDS}" to '${WORDS}': refused`)).toBe(
      `from "${WORDS_CUT}" to '${WORDS_CUT}': refused`,
    );
  });

  it("keeps a server-written message of the same length with no quotes", () => {
    const prose = `Validation failed: ${WORDS}`;
    expect(boundEchoes(prose)).toBe(prose);
  });

  it("keeps a quoted span at the limit, and apostrophes in prose", () => {
    const atLimit = "a ".repeat(ECHO_MAX / 2);
    const message = `isn't the ledgers' file, it's '${atLimit}' or 'b'`;
    expect(boundEchoes(message)).toBe(message);
  });

  it("does not close a quote at an escaped one inside it", () => {
    const value = `say \\" ${WORDS}`;
    expect(boundEchoes(`from "${value}" is refused`)).toBe(
      `from "${value.slice(0, ECHO_MAX)}…" is refused`,
    );
  });

  it("is idempotent where a cut lands on a quote", () => {
    const value = `${"a ".repeat(59)}x'${WORDS}`;
    const once = boundEchoes(`ID '${value}' not found`);
    expect(once).toBe(`ID '${value.slice(0, ECHO_MAX)}…' not found`);
    expect(boundEchoes(once)).toBe(once);
  });

  it("stays linear on many quotes that never close", () => {
    const hostile = " 'a".repeat(150_000);
    const started = performance.now();
    expect(boundEchoes(hostile)).toBe(hostile);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("echoValue", () => {
  it("keeps the first characters of a value of any shape and an ellipsis", () => {
    expect(echoValue(WORDS)).toBe(WORDS_CUT);
    expect(echoValue(LONG)).toBe(bounded);
  });

  it("escapes controls and leaves a short value as it is", () => {
    expect(echoValue("a\u001bb")).toBe("a\\u001bb");
    expect(echoValue("main.bean")).toBe("main.bean");
  });
});

// w31-routine/438: `path:line:` is one run, so the backstop cut a long path's
// line away with its tail; the value leaves room for what follows it.
describe("echoWithSuffix", () => {
  it("keeps the suffix of a long value through the backstop", () => {
    const echoed = echoWithSuffix(LONG, ":12:");
    expect(echoed).toBe(`${"z".repeat(ECHO_MAX - 5)}…:12:`);
    expect([...echoed]).toHaveLength(ECHO_MAX);
    expect(boundEchoes(`${echoed} amount`)).toBe(`${echoed} amount`);
  });

  it("leaves a short value whole and escapes controls", () => {
    expect(echoWithSuffix("a\u001bb.bean", ":")).toBe("a\\u001bb.bean:");
  });
});

describe("a DomainError", () => {
  it("bounds what its message and metadata echo, never its hint", () => {
    const error = new NotFoundError("File", LONG, `hint ${LONG}`);
    expect(error.message).toBe(`File with ID ${quoted("'")} not found`);
    expect(error.metadata).toMatchObject({
      id: bounded,
      hint: `hint ${LONG}`,
    });
  });

  it("bounds an id of short words in its message and metadata (w31-routine/284)", () => {
    const error = new NotFoundError("File", WORDS);
    expect(error.message).toBe(`File with ID '${WORDS_CUT}' not found`);
    expect(error.metadata).toMatchObject({ id: WORDS_CUT });
  });
});

describe("on each surface", () => {
  it("REST answers the bounded message and metadata", async () => {
    const ctx = {
      method: "GET",
      path: "/api-gateway/v1/x",
      get: () => "",
      set: () => undefined,
    } as unknown as RouterContext;
    await restErrorMiddleware()(ctx, async () => {
      throw new NotFoundError("File", `${LONG}\u001b[31m`);
    });
    const body = ctx.body as {
      error: { message: string; metadata: { id: string } };
    };
    expect(body.error.message).toBe(`File with ID ${quoted("'")} not found`);
    expect(body.error.metadata.id).toBe(bounded);
  });

  it("GraphQL bounds its own validation messages as well", () => {
    const formatted = formatError(
      { message: `Variable "$x" got invalid value "${LONG}".` },
      new GraphQLError(`Variable "$x" got invalid value "${LONG}".`),
    );
    expect(formatted.message).toBe(
      `Variable "$x" got invalid value ${quoted('"')}.`,
    );
  });

  it("MCP bounds a thrown refusal and a returned tool failure", () => {
    expect(
      envelopeFromThrown(new BadUserInputError(`no such type ${LONG}`)).message,
    ).toBe(`no such type ${bounded}`);
    const { envelope } = splitToolFailure({
      ok: false,
      error: `preview refused: ${LONG}`,
      errorCode: "BAD_USER_INPUT",
    });
    expect(envelope.message).toBe(`preview refused: ${bounded}`);
  });
});

/**
 * w31-routine/135. MCP bounded a Zod refusal's JSON text and then parsed it. A cut
 * inside an escape (`\u00…`, `\…`) left JSON that no longer parsed, so a
 * misspelt key became an INTERNAL_SERVER_ERROR carrying the issue dump; and
 * the bound saw the JSON's own `\u001b`, which parsing turned back into ESC.
 */
describe("an MCP Zod refusal", () => {
  const refusal = (key: string): z.ZodError => {
    const parsed = z
      .object({})
      .strict()
      .safeParse({ [key]: 1 });
    if (parsed.success) throw new Error("expected a refusal");
    return parsed.error;
  };
  const Z = (n: number) => "Z".repeat(n);

  it.each([
    ["ESC", "\u001b[31mred", 'Unrecognized key: "\\u001b[31mred"'],
    ["CR", "a\rb", 'Unrecognized key: "a\\u000db"'],
    [
      "30 × BEL",
      `a${"\u0007".repeat(30)}`,
      `Unrecognized key: "a${"\\u0007".repeat(19)}\\u000…"`,
    ],
    [
      "a backslash at the cut",
      `${Z(119)}\\x`,
      `Unrecognized key: "${Z(119)}\\…"`,
    ],
    ["no escape near the cut", Z(300), `Unrecognized key: "${Z(120)}…"`],
  ])(
    "names a key holding %s, escaped and cut, as BAD_USER_INPUT",
    (_label, key, message) => {
      const error = refusal(key);
      // The ZodError itself, and its issue array arriving as plain text.
      for (const thrown of [error, new Error(error.message)]) {
        expect(envelopeFromThrown(thrown)).toMatchObject({
          code: "BAD_USER_INPUT",
          message,
        });
      }
    },
  );
});
