import { lineEndingOf, withLineEnding } from "../line-ending";

// w21/673: the add path wrote LF lines onto a CRLF file.
describe("lineEndingOf", () => {
  it("reads the first line's ending", () => {
    expect(lineEndingOf("a\r\nb\r\n")).toBe("\r\n");
    expect(lineEndingOf("a\nb\n")).toBe("\n");
    expect(lineEndingOf("")).toBe("\n");
    expect(lineEndingOf("no newline")).toBe("\n");
  });
});

it("does not double a block that already has CRLF", () => {
  expect(withLineEnding("a\r\nb\n", "\r\n")).toBe("a\r\nb\r\n");
});
