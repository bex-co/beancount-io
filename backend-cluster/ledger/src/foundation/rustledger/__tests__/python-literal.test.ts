import { isDict, readPythonLiteral } from "../python-literal";

/**
 * Plugin configs are Python literals their plugins read with `eval`. Each
 * expected value is what Python 3.12 gives for the same text.
 */
describe("readPythonLiteral", () => {
  it("reads a dict written one key per line, trailing commas and all (w31/237)", () => {
    expect(
      readPythonLiteral(
        "{\n  'sector': ['Technology', 'Energy',],\n  'name': None,\n}",
      ),
    ).toEqual({ sector: ["Technology", "Energy"], name: null });
  });

  it("reads None, True, False and tuples, but not inside a string", () => {
    expect(
      readPythonLiteral(
        "{'listed': True, 'otc': False, 'pair': ('A', 'B'), 'note': 'None (True),}'}",
      ),
    ).toEqual({
      listed: true,
      otc: false,
      pair: ["A", "B"],
      note: "None (True),}",
    });
  });

  it.each([
    ["'it\\'s'", "it's"],
    ['"say \\"hi\\""', 'say "hi"'],
    ["'a\\\\b'", "a\\b"],
    ["'tab\\tnew\\nline'", "tab\tnew\nline"],
    ["'\\x41\\u0042\\U00000043\\104'", "ABCD"],
    // An escape Python does not know keeps its backslash: a regex's `\d`.
    ["'VT\\d+\\.X'", "VT\\d+\\.X"],
    ["'one \\\nline'", "one line"],
  ])("reads the string %s with Python's escapes", (literal, value) => {
    expect(readPythonLiteral(literal)).toBe(value);
  });

  it.each(["{'a': 'b'", "{'a': 'b}", "{'a': }", "'\\U00110000'", ""])(
    "does not read %j",
    (literal) => {
      expect(readPythonLiteral(literal)).toBeUndefined();
    },
  );

  it("tells a dict from other values", () => {
    expect(isDict(readPythonLiteral("{}"))).toBe(true);
    expect(isDict(readPythonLiteral("[1, 2]"))).toBe(false);
    expect(isDict(readPythonLiteral("None"))).toBe(false);
    expect(isDict(readPythonLiteral("'abc'"))).toBe(false);
    expect(isDict(undefined)).toBe(false);
  });
});
