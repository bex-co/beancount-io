import { pythonStrip } from "../python-whitespace";

/** Python 3.12: `[c for c in range(0x110000) if chr(c).isspace()]`. */
const PYTHON_312_WHITESPACE = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0,
  0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007,
  0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
];

describe("pythonStrip", () => {
  it("strips exactly the characters Python's str.isspace() counts", () => {
    const stripped: number[] = [];
    for (let code = 0; code <= 0xffff; code += 1) {
      if (pythonStrip(`${String.fromCharCode(code)}x`) === "x") {
        stripped.push(code);
      }
    }
    expect(stripped).toEqual(PYTHON_312_WHITESPACE);
  });

  it("strips both ends and keeps inner whitespace and U+FEFF", () => {
    expect(pythonStrip("\x1c\t a b \x85\u3000")).toBe("a b");
    expect(pythonStrip("\ufeff 3 \ufeff")).toBe("\ufeff 3 \ufeff");
    expect(pythonStrip(" \n ")).toBe("");
    expect(pythonStrip("")).toBe("");
  });

  it("stays linear on a long run of inner whitespace", () => {
    const text = `a${" ".repeat(200_000)}b`;
    expect(pythonStrip(` ${text} `)).toBe(text);
  });
});
