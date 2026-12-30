import { GraphQLError } from "graphql";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { dropQueryValues, withoutBoundValues } from "../query-error";

const VALUE = "ada@example.com";
const STATEMENT = 'select "id" from "users" where "email" = $1';
const failure = (...params: unknown[]) =>
  new DrizzleQueryError(STATEMENT, params, new Error("timeout"));

describe("withoutBoundValues", () => {
  it("keeps the statement of a message and the call sites of a stack", () => {
    const { message, stack } = failure(VALUE);
    const sites = stack!.slice(stack!.indexOf("\n    at "));

    expect(withoutBoundValues(message)).toBe(`Failed query: ${STATEMENT}`);
    expect(withoutBoundValues(stack!)).toBe(
      `Error: Failed query: ${STATEMENT}${sites}`,
    );
    expect(sites).toContain(__filename);
  });

  it("takes a value of several lines whole, whatever they look like", () => {
    const note = `first\nparams: \n    at the shop\n${VALUE}\n    at noon`;

    expect(withoutBoundValues(failure(note).message)).toBe(
      `Failed query: ${STATEMENT}`,
    );
    expect(withoutBoundValues(failure(note).stack!)).not.toMatch(
      /first|shop|noon|@example/,
    );
  });

  it.each([
    ["inside another message", `Sign-up failed: ${failure(VALUE).message}`],
    ["on one line", failure(VALUE).message.replace(/\s+/g, " ")],
    ["inside JSON", JSON.stringify({ message: failure(VALUE).message })],
  ])("finds the values %s", (_where, text) => {
    expect(withoutBoundValues(text)).not.toContain(VALUE);
    expect(withoutBoundValues(text)).toContain("Failed query: ");
  });

  it("returns any other text as it is", () => {
    for (const text of [
      "",
      "Invalid params: limit must be positive",
      `Failed query: ${STATEMENT}`,
      "Error: boom\n    at run (/app/x.js:1:2)",
    ])
      expect(withoutBoundValues(text)).toBe(text);
  });
});

describe("dropQueryValues", () => {
  it("keeps every object of a line that reports no failed query", () => {
    const meta = {
      at: new Date(0),
      bytes: Buffer.from("x"),
      query: "select 1",
      violation: { severity: "error", detail: "unbalanced" },
      list: [{ params: ["limit"] }],
    };
    const line: Record<string, unknown> = { message: "ok", ...meta };

    dropQueryValues(line);

    expect(line).toEqual({ message: "ok", ...meta });
    expect(line.violation).toBe(meta.violation);
    expect(line.list).toBe(meta.list);
  });

  it("reads an error as JSON writes it", () => {
    const { message } = failure(VALUE);
    const line = { errors: [new GraphQLError(message)] };

    dropQueryValues(line);

    expect(JSON.stringify(line)).toBe(
      JSON.stringify({
        errors: [{ message: `Failed query: ${STATEMENT}` }],
      }),
    );
  });

  it("follows a cycle once, and keeps it", () => {
    const error = failure(VALUE) as DrizzleQueryError & { self?: unknown };
    error.self = error;
    const line: Record<string, unknown> = { error };

    dropQueryValues(line);

    const copy = line.error as Record<string, unknown>;
    expect(copy.self).toBe(copy);
    expect(copy).toMatchObject({ query: STATEMENT });
    expect(copy).not.toHaveProperty("params");
    expect(error.params).toEqual([VALUE]);
  });

  it("replaces a field it cannot read, and keeps the rest of the line", () => {
    const line: Record<string, unknown> = {
      message: "Update failed",
      meta: {
        get broken() {
          throw new Error("unreadable");
        },
      },
      error: failure(VALUE),
    };

    expect(() => dropQueryValues(line)).not.toThrow();

    expect(line).toMatchObject({
      message: "Update failed",
      meta: "[unreadable]",
      error: { query: STATEMENT },
    });
    expect(JSON.stringify(line)).not.toContain(VALUE);
  });
});
