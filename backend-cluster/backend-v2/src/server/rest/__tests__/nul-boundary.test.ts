import { z } from "zod";
import { validateRequest } from "../validation-middleware";
import { restErrorMiddleware } from "../error-middleware";
import { BadUserInputError } from "@/shared/errors";
import { graphqlNulMiddleware } from "@/server/graphql/nul-middleware";
import { ARGUMENT_LIMITS } from "@/shared/argument-limits";
import {
  JOURNAL_READS,
  jsonQuery,
} from "@/features/ledger/api/rest/v1/journal-reads";

/**
 * w23-routine/m22 — REST and GraphQL refuse U+0000 in any caller-supplied string
 * before a schema, a resolver or a store sees it, and let file content
 * through verbatim. The MCP half is `mcp-nul-contract.test.ts`.
 */
const NUL = "a\u0000b";

async function runRest(parts: {
  params?: unknown;
  query?: unknown;
  body?: unknown;
}) {
  const ctx = {
    // A real Koa context always carries the raw path and query string.
    path: "/",
    querystring: "",
    params: parts.params ?? {},
    query: parts.query ?? {},
    request: { body: parts.body ?? {} },
    state: {} as Record<string, unknown>,
  };
  const next = jest.fn(async () => undefined);
  await validateRequest({})(ctx as never, next);
  return { ctx, next };
}

describe("REST validateRequest", () => {
  it.each([
    ["a path segment", { params: { path: NUL } }],
    ["a query value", { query: { accountId: NUL } }],
    ["a query array member", { query: { transactionIds: ["ok", NUL] } }],
    ["a body string", { body: { collaborator: NUL } }],
    ["a nested body string", { body: { files: [{ path: NUL }] } }],
    ["a body key", { body: { ["k\u0000"]: "v" } }],
  ])(
    "refuses a NUL in %s as BAD_USER_INPUT before the handler",
    async (_name, parts) => {
      const next = jest.fn();
      const ctx = {
        path: "/",
        querystring: "",
        params: (parts as { params?: unknown }).params ?? {},
        query: (parts as { query?: unknown }).query ?? {},
        request: { body: (parts as { body?: unknown }).body ?? {} },
        state: {},
      };
      await expect(
        validateRequest({})(ctx as never, next),
      ).rejects.toBeInstanceOf(BadUserInputError);
      expect(next).not.toHaveBeenCalled();
    },
  );

  it("lets file content keep a NUL, as it commits and reads back (w23-routine/220)", async () => {
    const { next } = await runRest({
      body: { content: NUL, files: [{ path: "a.bean", content: NUL }] },
    });
    expect(next).toHaveBeenCalled();
  });

  it("does not exempt a content-named query parameter", async () => {
    await expect(runRest({ query: { content: NUL } })).rejects.toBeInstanceOf(
      BadUserInputError,
    );
  });

  it("still parses clean requests through the route schemas", async () => {
    const ctx = {
      path: "/",
      querystring: "",
      params: { owner: "alice" },
      query: {},
      request: { body: {} },
      state: {} as { validated?: unknown },
    };
    await validateRequest({ params: z.object({ owner: z.string() }) })(
      ctx as never,
      async () => undefined,
    );
    expect(ctx.state.validated).toMatchObject({ params: { owner: "alice" } });
  });
});

describe("GraphQL graphqlNulMiddleware", () => {
  const run = (args: unknown, root = true) => {
    const next = jest.fn(async () => "resolved");
    const info = { path: { prev: root ? undefined : { key: "parent" } } };
    return {
      next,
      result: (async () =>
        graphqlNulMiddleware()({ args, info } as never, next))(),
    };
  };

  it("refuses a NUL in a root-field argument before the resolver", async () => {
    const { next, result } = run({ accountId: NUL });
    await expect(result).rejects.toBeInstanceOf(BadUserInputError);
    expect(next).not.toHaveBeenCalled();
  });

  it("refuses a NUL inside a nested input object", async () => {
    const { result } = run({ input: { entries: [{ entry: { payee: NUL } }] } });
    await expect(result).rejects.toBeInstanceOf(BadUserInputError);
  });

  it("lets a file-content argument keep a NUL", async () => {
    const { next, result } = run({ ledgerId: "a/b", content: NUL });
    await expect(result).resolves.toBe("resolved");
    expect(next).toHaveBeenCalled();
  });

  it("does not inspect nested field resolution", async () => {
    const { result } = run({ x: NUL }, false);
    await expect(result).resolves.toBe("resolved");
  });
});

/**
 * w23-routine/m23 — the same boundary refuses the other hostile shapes: a lone
 * surrogate, an oversize string, deep nesting and a huge array. The MCP half
 * derives its cases from the tool schemas (`mcp-hostile-values.test.ts`).
 */
const deepObject = (levels: number) => {
  let node: unknown = "x";
  for (let i = 0; i < levels; i += 1) node = { k: node };
  return node;
};
const HOSTILE: [string, unknown][] = [
  ["a lone surrogate", "a\ud800b"],
  [
    "a string past the ceiling",
    "a".repeat(ARGUMENT_LIMITS.maxStringLength + 1),
  ],
  ["nesting past the ceiling", deepObject(ARGUMENT_LIMITS.maxDepth + 1)],
  [
    "an array past the ceiling",
    new Array(ARGUMENT_LIMITS.maxArrayLength + 1).fill("x"),
  ],
  [
    "an object key past the ceiling",
    { ["k".repeat(ARGUMENT_LIMITS.maxStringLength + 1)]: "x" },
  ],
];

describe.each(HOSTILE)("hostile value: %s", (_name, value) => {
  it("is BAD_USER_INPUT on REST, in a body and in a query, before the handler", async () => {
    await expect(runRest({ body: { memo: value } })).rejects.toBeInstanceOf(
      BadUserInputError,
    );
    await expect(runRest({ query: { memo: value } })).rejects.toBeInstanceOf(
      BadUserInputError,
    );
  });

  it("is BAD_USER_INPUT on a GraphQL root-field argument", async () => {
    const next = jest.fn(async () => "resolved");
    await expect(
      (async () =>
        graphqlNulMiddleware()(
          { args: { input: { memo: value } }, info: { path: {} } } as never,
          next,
        ))(),
    ).rejects.toBeInstanceOf(BadUserInputError);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("the argument ceilings", () => {
  it("accept a value exactly at each ceiling", async () => {
    const { next } = await runRest({
      body: {
        memo: "a".repeat(ARGUMENT_LIMITS.maxStringLength),
        list: new Array(ARGUMENT_LIMITS.maxArrayLength).fill("x"),
        tree: deepObject(ARGUMENT_LIMITS.maxDepth - 2),
        meta: { ["k".repeat(ARGUMENT_LIMITS.maxStringLength)]: "x" },
      },
    });
    expect(next).toHaveBeenCalled();
  });

  it("give file text a longer string bound but never a lone surrogate", async () => {
    const long = "a".repeat(ARGUMENT_LIMITS.maxStringLength + 1);
    const { next } = await runRest({ body: { content: long } });
    expect(next).toHaveBeenCalled();
    await expect(
      runRest({ body: { content: "a\ud800" } }),
    ).rejects.toBeInstanceOf(BadUserInputError);
    await expect(
      runRest({
        body: { content: "a".repeat(ARGUMENT_LIMITS.maxFileTextLength + 1) },
      }),
    ).rejects.toBeInstanceOf(BadUserInputError);
  });

  it("name the parameter in the refusal", async () => {
    await expect(
      runRest({ body: { files: [{ path: "a\ud800" }] } }),
    ).rejects.toThrow(/files\.0\.path/);
  });
});

/**
 * w31-routine/420 — a refusal inside an array names the member by its index,
 * in the dotted form a schema refusal uses (`entries.2.entry.content`), so a
 * batch writer fixes the one entry instead of bisecting the batch. Only the
 * message and `field` change: the code stays BAD_USER_INPUT, and file text
 * stays exempt by its schema path (`files[].content`).
 */
const NUL_CHAR = String.fromCharCode(0);
const LONE = `a${String.fromCharCode(0xd800)}b`;
const note = (content: unknown) => ({
  type: "note",
  entry: { date: "2026-10-05", account: "Assets:Cash", content },
});
const batchWith = (hostile: unknown) => ({
  entries: [note("ok"), note("ok"), note(hostile), note("ok")],
});
const filesWith = (field: "path" | "content", hostile: string) => ({
  files: [
    { path: "a.beancount", content: "ok" },
    { path: "b.beancount", content: "ok", [field]: hostile },
  ],
});
const { maxStringLength, maxFileTextLength, maxArrayLength, maxDepth } =
  ARGUMENT_LIMITS;
const MEMBER_CASES: [string, Record<string, unknown>, string, RegExp][] = [
  [
    "a NUL",
    batchWith(`a${NUL_CHAR}b`),
    "entries.2.entry.content",
    /^entries\.2\.entry\.content must not contain a NUL/,
  ],
  [
    "a lone surrogate",
    batchWith(LONE),
    "entries.2.entry.content",
    /^entries\.2\.entry\.content must be well-formed Unicode text/,
  ],
  [
    "an over-long string",
    batchWith("a".repeat(maxStringLength + 1)),
    "entries.2.entry.content",
    new RegExp(
      `^entries\\.2\\.entry\\.content must be at most ${maxStringLength} characters`,
    ),
  ],
  [
    "an over-long array",
    batchWith(new Array(maxArrayLength + 1).fill("x")),
    "entries.2.entry.content",
    new RegExp(
      `^entries\\.2\\.entry\\.content must have at most ${maxArrayLength} members`,
    ),
  ],
  [
    "nesting past the ceiling",
    batchWith(deepObject(maxDepth)),
    // `content` sits four levels down; the walk refuses the object at the
    // ceiling, so the path runs on below the member.
    `entries.2.entry.content${".k".repeat(maxDepth - 4)}`,
    new RegExp(
      `^entries\\.2\\.entry\\.content(\\.k)+ is nested more than ${maxDepth} levels deep`,
    ),
  ],
  [
    "a NUL in a key",
    {
      entries: [
        note("ok"),
        note("ok"),
        { type: "note", entry: { [`k${NUL_CHAR}`]: "v" } },
      ],
    },
    "entries.2.entry",
    /^entries\.2\.entry must not contain a NUL/,
  ],
  [
    "an over-long key",
    {
      entries: [
        note("ok"),
        note("ok"),
        {
          type: "note",
          entry: { meta: { ["k".repeat(maxStringLength + 1)]: "v" } },
        },
      ],
    },
    "entries.2.entry.meta",
    new RegExp(
      `^entries\\.2\\.entry\\.meta must be at most ${maxStringLength} characters`,
    ),
  ],
  [
    "a NUL in a file path",
    filesWith("path", `a${NUL_CHAR}b`),
    "files.1.path",
    /^files\.1\.path must not contain a NUL/,
  ],
  [
    "a lone surrogate in file text",
    filesWith("content", LONE),
    "files.1.content",
    /^files\.1\.content must be well-formed Unicode text/,
  ],
  [
    "file text past its own ceiling",
    filesWith("content", "a".repeat(maxFileTextLength + 1)),
    "files.1.content",
    new RegExp(
      `^files\\.1\\.content must be at most ${maxFileTextLength} characters`,
    ),
  ],
];

describe("a refusal inside an array names the member (w31-routine/420)", () => {
  const runRestBody = async (body: unknown) => {
    const ctx = {
      path: "/",
      querystring: "",
      params: {},
      query: {},
      request: { body },
      state: {} as Record<string, unknown>,
      status: 200,
      body: undefined as unknown,
      get: () => "",
      set: () => undefined,
    };
    const next = jest.fn(async () => undefined);
    await restErrorMiddleware()(ctx as never, async () => {
      await validateRequest({})(ctx as never, next);
    });
    return { ctx, next };
  };

  const runGraphql = async (args: unknown) => {
    const next = jest.fn(async () => "resolved");
    const result = await (async () =>
      graphqlNulMiddleware()({ args, info: { path: {} } } as never, next))()
      .then(() => undefined)
      .catch((error: unknown) => error);
    return { error: result, next };
  };

  it.each(MEMBER_CASES)(
    "REST: %s answers 400 BAD_USER_INPUT naming the member",
    async (_name, body, field, message) => {
      const { ctx, next } = await runRestBody(body);
      expect(next).not.toHaveBeenCalled();
      expect(ctx.status).toBe(400);
      expect(ctx.body).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringMatching(message),
          metadata: { field },
        },
      });
    },
  );

  it.each(MEMBER_CASES)(
    "GraphQL: %s is BAD_USER_INPUT naming the member",
    async (_name, args, field, message) => {
      const { error, next } = await runGraphql(args);
      expect(next).not.toHaveBeenCalled();
      expect(error).toBeInstanceOf(BadUserInputError);
      expect((error as BadUserInputError).message).toMatch(message);
      expect((error as BadUserInputError).metadata).toMatchObject({ field });
    },
  );

  it("still lets files[1].content keep a NUL on REST and GraphQL", async () => {
    const args = filesWith("content", `a${NUL_CHAR}b`);
    const rest = await runRestBody(args);
    expect(rest.next).toHaveBeenCalled();
    expect(rest.ctx.status).toBe(200);
    const graphql = await runGraphql(args);
    expect(graphql.error).toBeUndefined();
    expect(graphql.next).toHaveBeenCalled();
  });
});

describe("jsonQuery argument limits on REST (w31-routine/065)", () => {
  const journalQuery = JOURNAL_READS[0].query;

  const runJournalRest = async (directiveTypes: string) => {
    const ctx = {
      method: "GET",
      path: "/api-gateway/v1/ledgers/alice/main/journal",
      querystring: `directiveTypes=${encodeURIComponent(directiveTypes)}`,
      params: {},
      query: { directiveTypes },
      request: { body: {} },
      state: {} as Record<string, unknown>,
      status: 200,
      body: undefined as unknown,
      get: () => "",
      set: () => undefined,
    };
    const next = jest.fn(async () => undefined);
    await restErrorMiddleware()(ctx as never, async () => {
      await validateRequest({ query: journalQuery })(ctx as never, next);
    });
    return { ctx, next };
  };

  it.each([
    ["JSON-escaped NUL", '["Trans\\u0000action"]', /directiveTypes\.0 .*NUL/],
    [
      "JSON-escaped unpaired surrogate",
      '["Trans\\ud800action"]',
      /directiveTypes\.0 .*unpaired surrogate/,
    ],
    [
      "array past the ceiling",
      JSON.stringify(new Array(ARGUMENT_LIMITS.maxArrayLength + 1).fill("a")),
      new RegExp(`directiveTypes.*${ARGUMENT_LIMITS.maxArrayLength}`),
    ],
    [
      "nesting past the ceiling",
      `${"[".repeat(ARGUMENT_LIMITS.maxDepth + 1)}"x"${"]".repeat(ARGUMENT_LIMITS.maxDepth + 1)}`,
      new RegExp(`${ARGUMENT_LIMITS.maxDepth} levels deep`),
    ],
  ])(
    "refuses %s inside journal directiveTypes with HTTP 400 BAD_USER_INPUT",
    async (_label, raw, pattern) => {
      const { ctx, next } = await runJournalRest(raw);
      expect(next).not.toHaveBeenCalled();
      expect(ctx.status).toBe(400);
      expect(ctx.body).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringMatching(pattern),
        },
      });
    },
  );

  it("refuses an over-length decoded string directly in jsonQuery", () => {
    const schema = jsonQuery(z.string(), "test", "payload");
    const over = JSON.stringify(
      "a".repeat(ARGUMENT_LIMITS.maxStringLength + 1),
    );
    expect(() => schema.parse(over)).toThrow(BadUserInputError);
  });

  it("still accepts valid UTF-8 and paired surrogate emoji in jsonQuery", async () => {
    const { ctx, next } = await runJournalRest(JSON.stringify(["Café ☕ 😀"]));
    expect(next).toHaveBeenCalled();
    expect(ctx.status).toBe(200);
    expect(ctx.state.validated).toMatchObject({
      query: { directiveTypes: ["Café ☕ 😀"] },
    });
  });
});
