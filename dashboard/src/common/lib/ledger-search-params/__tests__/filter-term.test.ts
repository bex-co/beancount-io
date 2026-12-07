import { describe, expect, it } from "vitest";
import { addFilterTerm } from "../filter-term";

// w5/1266: a click on a Journal row's #tag or ^link adds it to the filter, as
// Fava's journal does.
describe("addFilterTerm", () => {
  it("is the term alone when there is no filter", () => {
    expect(addFilterTerm("", "#trip-boston-2017")).toBe("#trip-boston-2017");
    expect(addFilterTerm("   ", "^invoice-7")).toBe("^invoice-7");
  });

  it("adds the term after the filter, which reads as AND", () => {
    expect(addFilterTerm('payee:"Starbucks"', "#trip-boston-2017")).toBe(
      'payee:"Starbucks" #trip-boston-2017',
    );
    expect(addFilterTerm(" #a ", "^b")).toBe("#a ^b");
  });

  it("leaves a filter that already requires the term as it is", () => {
    expect(addFilterTerm('payee:"x" #a', "#a")).toBe('payee:"x" #a');
    expect(addFilterTerm("#a  ^b", "^b")).toBe("#a  ^b");
  });

  it("still adds a term that only appears inside quotes, a group or a negation", () => {
    expect(addFilterTerm('narration:"see #a"', "#a")).toBe(
      'narration:"see #a" #a',
    );
    expect(addFilterTerm("narration:'ask #a'", "#a")).toBe(
      "narration:'ask #a' #a",
    );
    expect(addFilterTerm("any(account:Cash #a)", "#a")).toBe(
      "any(account:Cash #a) #a",
    );
    expect(addFilterTerm("-#a", "#a")).toBe("-#a #a");
    expect(addFilterTerm("#ab", "#a")).toBe("#ab #a");
  });

  it("groups a filter with an OR, so the term narrows all of it", () => {
    expect(addFilterTerm("#a, #b", "#c")).toBe("(#a, #b) #c");
    expect(addFilterTerm("#a, #b", "#a")).toBe("(#a, #b) #a");
    // A comma inside quotes or a group is not an OR of the whole filter.
    expect(addFilterTerm('payee:"Smith, J"', "#c")).toBe('payee:"Smith, J" #c');
    expect(addFilterTerm("(#a, #b) #c", "#c")).toBe("(#a, #b) #c");
  });
});
