import type { DirectiveJson } from "@rustledger/wasm";
import {
  AdvancedFilterParseError,
  filterDirectives,
  filterDirectivesAsync,
  MAX_FILTER_DEPTH,
} from "../directive-filter";
import directivesFixture from "./directive-filter.directives.json";

/**
 * w31-routine/380: a `filter` nested a few thousand levels deep, `((((…a…))))` or
 * `(-(-(-…a…)))`, overflowed the recursive-descent parser's stack, and a
 * long run of negations overflowed the predicate it built. The RangeError
 * reached the HTTP layer as a 500, which backend-v2 answers on MCP, REST and
 * GraphQL as SERVICE_UNAVAILABLE "a dependency is down, retry". Past
 * MAX_FILTER_DEPTH levels the filter is now refused by name, and a run of
 * terms joined by `,` or juxtaposition, at one level, is checked in a loop.
 */
const DIRECTIVES = directivesFixture as unknown as DirectiveJson[];
const dates = (filter: string) =>
  filterDirectives(DIRECTIVES, { filter }).map(
    (directive) => `${directive.type}|${directive.date}`,
  );

const parens = (n: number, inner: string) =>
  `${"(".repeat(n)}${inner}${")".repeat(n)}`;
const negatedParens = (n: number, inner: string) =>
  `${"(-".repeat(n)}${inner}${")".repeat(n)}`;
const TOO_DEEP = new RegExp(
  `^Unexpected token (\\(|-|any\\(|all\\() in filter — the filter nests more than ${MAX_FILTER_DEPTH} levels deep`,
);

/** The error `run` throws, or a failure when it returns. */
function thrown(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a refusal");
}

describe("a filter nested past MAX_FILTER_DEPTH (w31-routine/380)", () => {
  it.each([
    ["3,000 (", parens(3000, "#food"), "("],
    ["8,000 (", parens(8000, "#food"), "("],
    ["3,000 (-", negatedParens(3000, "#food"), "("],
    ["8,000 (-", negatedParens(8000, "#food"), "("],
    ["8,000 -", `${"-".repeat(8000)}#food`, "-"],
    ["100,000 (", parens(100_000, "#food"), "("],
  ])("refuses %s by name, not with a stack overflow", (_, filter, token) => {
    const error = thrown(() => filterDirectives(DIRECTIVES, { filter }));
    expect(error).toBeInstanceOf(AdvancedFilterParseError);
    expect(error.message).toMatch(TOO_DEEP);
    expect(error.message).toContain(`Unexpected token ${token} in filter`);
    // The empty walk the request path validates with refuses it too.
    expect(() => filterDirectives([], { filter })).toThrow(TOO_DEEP);
  });

  it("refuses on the request thread, before a worker is taken", async () => {
    await expect(
      filterDirectivesAsync(DIRECTIVES, { filter: parens(3000, "#food") }),
    ).rejects.toThrow(TOO_DEEP);
  });

  it("filters as before at the limit, and refuses one level past it", () => {
    expect(dates(parens(MAX_FILTER_DEPTH, "#food"))).toEqual(dates("#food"));
    expect(dates(parens(MAX_FILTER_DEPTH - 1, "#food, #income"))).toEqual(
      dates("#food, #income"),
    );
    expect(() => dates(parens(MAX_FILTER_DEPTH + 1, "#food"))).toThrow(
      TOO_DEEP,
    );

    // An even run of `-` reads as the term itself, an odd one as its negation.
    expect(dates(`${"-".repeat(MAX_FILTER_DEPTH)}#food`)).toEqual(
      dates("#food"),
    );
    expect(dates(`${"-".repeat(MAX_FILTER_DEPTH - 1)}#food`)).toEqual(
      dates("-#food"),
    );
    expect(() => dates(`${"-".repeat(MAX_FILTER_DEPTH + 1)}#food`)).toThrow(
      TOO_DEEP,
    );

    // `(-` opens two levels: half the limit of pairs is the deepest read.
    const pairs = MAX_FILTER_DEPTH / 2;
    expect(dates(negatedParens(pairs, "#food"))).toEqual(
      dates(pairs % 2 === 0 ? "#food" : "-#food"),
    );
    expect(() => dates(negatedParens(pairs + 1, "#food"))).toThrow(TOO_DEEP);
  });

  it("counts any( and all( as a level", () => {
    const inner = "any(account:Expenses)";
    expect(dates(parens(MAX_FILTER_DEPTH - 1, inner))).toEqual(dates(inner));
    const error = thrown(() => dates(parens(MAX_FILTER_DEPTH, inner)));
    expect(error.message).toMatch(TOO_DEEP);
    expect(error.message).toContain("Unexpected token any( in filter");
    expect(() =>
      dates(parens(MAX_FILTER_DEPTH, "all(account:Assets)")),
    ).toThrow(/Unexpected token all\( in filter/);
  });

  it("closes a level when its term is read, so side-by-side terms stay shallow", () => {
    // Each `-` and `(` here closes before the next opens: one level deep.
    const negations = Array.from({ length: 5000 }, () => "-#none").join(" ");
    expect(dates(negations)).toEqual(dates("-#none"));
    const groups = Array.from({ length: 5000 }, () => "(#food)").join(" ");
    expect(dates(groups)).toEqual(dates("#food"));
    const alternatives = Array.from({ length: 5000 }, () => "(-#food)").join(
      ", ",
    );
    expect(dates(alternatives)).toEqual(dates("-#food"));
  });

  it("checks a run of 100,000 terms in a loop, not one stack frame per term", () => {
    // Each term once nested one more closure around the run before it, so
    // 10,000 juxtaposed or comma-joined terms overflowed the stack.
    const and = Array.from({ length: 100_000 }, () => "#food").join(" ");
    expect(dates(and)).toEqual(dates("#food"));
    const or = [
      ...Array.from({ length: 100_000 }, () => "#none"),
      "#income",
    ].join(",");
    expect(dates(or)).toEqual(dates("#income"));
    // The run still combines with the terms around it.
    expect(dates(`#food ${and} #income`)).toEqual(dates("#food #income"));
    expect(dates(`#food, ${or}`)).toEqual(dates("#food, #income"));
  });
});
