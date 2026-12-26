import type { DirectiveJson } from "@rustledger/wasm";
import {
  captureGeneratedDirectives,
  inheritDirectiveSourceId,
  isDroppedDirective,
  isGeneratedDirective,
  isUnbookedDirective,
  markDroppedDirective,
  markGeneratedDirective,
  markUnbookedDirective,
  restoreGeneratedDirectives,
} from "../plugins/provenance";

const directive = (narration: string) =>
  ({ type: "transaction", narration }) as unknown as DirectiveJson;

// w21/443: the mark survives a rewrite of a copy and the worker's structured clone.
describe("generated directive marks", () => {
  it("follows a rewrite of the copy, not a rewrite of its source", () => {
    const source = directive("source");
    const copy = directive("copy");
    markGeneratedDirective(copy);

    const rewrittenSource = directive("source+link");
    inheritDirectiveSourceId(source, rewrittenSource);
    expect(isGeneratedDirective(rewrittenSource)).toBe(false);

    const rewrittenCopy = directive("copy+link");
    inheritDirectiveSourceId(copy, rewrittenCopy);
    expect(isGeneratedDirective(rewrittenCopy)).toBe(true);
  });

  // A plugin that copied every entry (`link_documents`) had a refused sale
  // counted again in each report.
  it("leaves a rewrite of a transaction that is not booked not booked", () => {
    const refused = directive("refused");
    markUnbookedDirective(refused);
    const rewritten = directive("refused+link");
    inheritDirectiveSourceId(refused, rewritten);
    expect(isUnbookedDirective(rewritten)).toBe(true);
    expect(isDroppedDirective(rewritten)).toBe(false);

    markDroppedDirective(refused);
    const dropped = directive("refused+tag");
    inheritDirectiveSourceId(refused, dropped);
    expect(isDroppedDirective(dropped)).toBe(true);

    const booked = directive("booked+link");
    inheritDirectiveSourceId(directive("booked"), booked);
    expect(isUnbookedDirective(booked)).toBe(false);
  });

  it("is captured in order and restored onto the cloned objects", () => {
    const copy = directive("copy");
    markGeneratedDirective(copy);
    const stream = [directive("a"), copy, directive("b")];
    const captured = captureGeneratedDirectives(stream);
    expect(captured).toEqual([false, true, false]);

    const cloned = JSON.parse(JSON.stringify(stream)) as DirectiveJson[];
    expect(cloned.map(isGeneratedDirective)).toEqual([false, false, false]);
    restoreGeneratedDirectives(cloned, captured);
    expect(cloned.map(isGeneratedDirective)).toEqual([false, true, false]);
  });
});
