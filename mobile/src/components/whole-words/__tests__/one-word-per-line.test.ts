import { oneWordPerLine } from "../one-word-per-line";

// w23-routine/591: a label beside an amount is at least as wide as its longest
// word, which a copy with a word on each line measures. Cut where iOS does not
// break, a line is shorter than the word it stands for, and the word breaks.
const words = (text: string) => oneWordPerLine(text).split("\n");

describe("oneWordPerLine", () => {
  it("cuts an account after its colons", () => {
    expect(words("Entertainment:Streaming")).toEqual([
      "Entertainment:",
      "Streaming",
    ]);
    expect(words("Khane")).toEqual(["Khane"]);
    expect(words("خوراک:رستوران")).toEqual(["خوراک:", "رستوران"]);
    expect(words("食費:外食")).toEqual(["食費:", "外食"]);
  });

  it("cuts after a dash, but not between a dash and a digit", () => {
    expect(words("Food:Eating-Out")).toEqual(["Food:", "Eating-", "Out"]);
    expect(words("Qa-20261212-W0382:Travel")).toEqual([
      "Qa-20261212-",
      "W0382:",
      "Travel",
    ]);
  });

  it("cuts an interval's name at its spaces", () => {
    expect(words("Per fiscal quarter")).toEqual(["Per", "fiscal", "quarter"]);
    expect(words("بر اساس فصل مالی")).toEqual(["بر", "اساس", "فصل", "مالی"]);
    expect(words("Quarterly")).toEqual(["Quarterly"]);
  });

  it("keeps a text without a word as it is", () => {
    expect(oneWordPerLine("")).toBe("");
    expect(oneWordPerLine(":")).toBe(":");
  });
});
