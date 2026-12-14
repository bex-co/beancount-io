import { callArgSpans, callSpans } from "../bql-call-args";

describe("callSpans", () => {
  const argsText = (query: string, name: string) =>
    callSpans(query, name).map(({ start, args }) => ({
      start,
      args: args.map(({ start: s, end }) => query.slice(s, end)),
    }));

  it("reads argument spans across whitespace, case, commas, and empty calls", () => {
    const query = "SELECT F  ( a , (b, c) ), f()";
    expect(argsText(query, "f")).toEqual([
      { start: 7, args: [" a ", " (b, c) "] },
      { start: 26, args: [""] },
    ]);
  });

  it("ignores calls and punctuation inside string literals and after word/member prefixes", () => {
    const query = `SELECT 'f(a, b)', "f(c)", xf(1), t.f(2), $f(3), f('x, )', "y(")`;
    expect(argsText(query, "f")).toEqual([
      { start: 48, args: ["'x, )'", ' "y("'] },
    ]);
  });

  it("resolves nested calls to the same function in source order", () => {
    const query = "SELECT f(a, f(b, c), d)";
    expect(argsText(query, "f")).toEqual([
      { start: 7, args: ["a", " f(b, c)", " d"] },
      { start: 12, args: ["b", " c"] },
    ]);
  });

  it("skips unclosed outer calls while keeping closed inner calls", () => {
    expect(argsText("SELECT f(a, f(b)", "f")).toEqual([
      { start: 12, args: ["b"] },
    ]);
    expect(argsText("SELECT f(a, (f(b))", "f")).toEqual([
      { start: 13, args: ["b"] },
    ]);
  });

  it("ignores stray closing parens and outer parens before or between calls", () => {
    expect(argsText(")) f(a) ))) f(b, c)", "f")).toEqual([
      { start: 3, args: ["a"] },
      { start: 12, args: ["b", " c"] },
    ]);
    expect(argsText("(f(a)), f(b))", "f")).toEqual([
      { start: 1, args: ["a"] },
      { start: 8, args: ["b"] },
    ]);
  });

  it("keeps exact offsets inside deep non-call grouping parentheses", () => {
    const depth = 1_000;
    const prefix = `SELECT ${"(".repeat(depth)}`;
    const query = `${prefix}f(a, (b, c))${")".repeat(depth)}`;
    expect(callArgSpans(query, "f")).toEqual([
      [
        { start: prefix.length + 2, end: prefix.length + 3 },
        { start: prefix.length + 4, end: prefix.length + 11 },
      ],
    ]);
  });
});
