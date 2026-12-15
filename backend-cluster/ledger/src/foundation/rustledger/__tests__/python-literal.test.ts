import {
  PythonSet,
  pythonEquals,
  pythonStr,
  readPythonLiteral,
  type PythonValue,
} from "../python-literal";

/**
 * Plugin configs are Python literals their plugins read with `eval`. Each
 * expected value is what Python 3.12 gives for the same text.
 */
const str = (value: string): PythonValue => ({ type: "str", value });
const int = (value: number): PythonValue => ({
  type: "int",
  value: BigInt(value),
});
const float = (value: number): PythonValue => ({ type: "float", value });
const decimal = (value: string): PythonValue => ({ type: "Decimal", value });
/** Python's `repr` of what `literal` reads as, inside a list. */
const repr = (literal: string) => {
  const read = readPythonLiteral(`[${literal}]`);
  return read === undefined ? undefined : pythonStr(read).slice(1, -1);
};

describe("readPythonLiteral", () => {
  it("reads a dict written one key per line, trailing commas and all (w31-routine/237)", () => {
    expect(
      readPythonLiteral(
        "{\n  'sector': ['Technology', 'Energy',],\n  'name': None, # who\n}",
      ),
    ).toEqual({
      type: "dict",
      entries: [
        [
          str("sector"),
          { type: "list", items: [str("Technology"), str("Energy")] },
        ],
        [str("name"), { type: "None" }],
      ],
    });
  });

  it("reads None, True, False and tuples, but not inside a string", () => {
    const literal =
      "{'listed': True, 'otc': False, 'pair': ('A', 'B'), 'one': ('A',), 'none': (), 'note': 'None (True),}'}";
    expect(repr(literal)).toBe(literal);
    // Parentheses around one value make no tuple.
    expect(readPythonLiteral("('A')")).toEqual(str("A"));
  });

  it("reprises a string as Python does: quote choice and escapes", () => {
    // An apostrophe with no double quote takes double quotes.
    expect(repr(`"lot's A"`)).toBe(`"lot's A"`);
    // Both quotes present: single quotes, the apostrophe escaped.
    expect(repr(`'a\\'b"c'`)).toBe(`'a\\'b"c'`);
    // A character Python calls non-printable takes a \x escape.
    expect(repr(String.raw`'\x07'`)).toBe(String.raw`'\x07'`);
    expect(repr(String.raw`'\u2028'`)).toBe(String.raw`'\u2028'`);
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
    ["r'VT\\d\\''", "VT\\d\\'"],
    ["u'\\t'", "\t"],
    ["'''one\n'two'''", "one\n'two"],
    ["'Oil, ' \"Gas\"", "Oil, Gas"],
  ])("reads the string %s with Python's escapes", (literal, value) => {
    expect(readPythonLiteral(literal)).toEqual(str(value));
  });

  // w31-routine/238: allowed values may be numbers.
  it.each([
    ["1", int(1)],
    ["-2", int(-2)],
    ["+ 3", int(3)],
    ["-True", int(-1)],
    ["1_000", int(1000)],
    ["0x1F", int(31)],
    ["0o17", int(15)],
    ["0b101", int(5)],
    ["00", int(0)],
    ["1.5", float(1.5)],
    [".5", float(0.5)],
    ["1.", float(1)],
    ["-1.5e3", float(-1500)],
    ["01.5", float(1.5)],
    ["1e999", float(Infinity)],
  ])("reads the number %s", (literal, value) => {
    expect(readPythonLiteral(literal)).toEqual(value);
  });

  // w31-routine/238: a set of allowed values read as an invalid configuration.
  it("reads sets and dicts, holding equal values once", () => {
    expect(readPythonLiteral("{'sector': {'Technology', 'Energy'}}")).toEqual({
      type: "dict",
      entries: [
        [
          str("sector"),
          { type: "set", items: [str("Technology"), str("Energy")] },
        ],
      ],
    });
    // 1, 1.0 and True are one value; the first is kept.
    expect(readPythonLiteral("{1, 1.0, True, 2,}")).toEqual({
      type: "set",
      items: [int(1), int(2)],
    });
    // A repeated key keeps its place and takes the later value.
    expect(repr("{1: 'a', 'b': 2, True: 'c', 1.0: 'd'}")).toBe(
      "{1: 'd', 'b': 2}",
    );
    expect(repr("{('a', 1): {}, 'x': [[]]}")).toBe("{('a', 1): {}, 'x': [[]]}");
  });

  it.each([
    "{'a': 'b'",
    "{'a': 'b}",
    "{'a': }",
    "'\\U00110000'",
    "",
    "'a\nb'",
    "{'a': 1} x",
    "{'a': 1,,}",
    "{'a': 1, 'b'}",
    "{'a', 'b': 1}",
    // Python's eval raises: a key or item it cannot hash.
    "{['a']: 1}",
    "{[1]}",
    "{('a', [1]): 1}",
    // A decimal int has no leading zero.
    "01",
    "1_",
    "-'a'",
    // Not literals, or not read here.
    "1 + 1",
    "1j",
    "b'x'",
    "f'x'",
    "nan",
    "set()",
  ])("does not read %j", (literal) => {
    expect(readPythonLiteral(literal)).toBeUndefined();
  });
});

describe("pythonEquals", () => {
  it("compares numbers by exact value across int, float, bool and Decimal (w31-routine/238)", () => {
    const one = [int(1), float(1), { type: "bool", value: true } as const];
    for (const a of [...one, decimal("1"), decimal("1.00")]) {
      for (const b of one)
        expect([a, b, pythonEquals(a, b)]).toEqual([a, b, true]);
    }
    expect(pythonEquals(decimal("0.5"), float(0.5))).toBe(true);
    // Decimal('0.1') is not the float nearest 0.1.
    expect(pythonEquals(decimal("0.1"), float(0.1))).toBe(false);
    expect(pythonEquals(float(Infinity), float(Infinity))).toBe(true);
    expect(pythonEquals(decimal("2"), int(3))).toBe(false);
  });

  it("never takes a string for a number, or None for 'None'", () => {
    expect(pythonEquals(str("1"), int(1))).toBe(false);
    expect(pythonEquals(decimal("1"), str("1"))).toBe(false);
    expect(pythonEquals(str("None"), { type: "None" })).toBe(false);
    expect(pythonEquals({ type: "None" }, { type: "None" })).toBe(true);
    const pair = (second: PythonValue): PythonValue => ({
      type: "tuple",
      items: [str("a"), second],
    });
    expect(pythonEquals(pair(int(1)), pair(float(1)))).toBe(true);
    expect(pythonEquals(pair(int(1)), pair(str("1")))).toBe(false);
  });
});

describe("PythonSet", () => {
  it("finds a value equal to one held, and holds nothing unhashable", () => {
    const set = PythonSet.of([int(1), float(2)])!;
    expect(set.indexOf(decimal("2.0"))).toBe(1);
    expect(set.indexOf(str("2"))).toBe(-1);
    expect(
      PythonSet.of([str("a"), { type: "list", items: [] }]),
    ).toBeUndefined();
  });
});

describe("pythonStr", () => {
  it.each([
    [decimal("5.10"), "5.10"],
    [float(1), "1.0"],
    [float(1e16), "1e+16"],
    [float(1.5e-5), "1.5e-05"],
    [float(-0), "-0.0"],
    [{ type: "bool", value: true } as const, "True"],
    [{ type: "None" } as const, "None"],
    [{ type: "set", items: [] } as const, "set()"],
    [
      { type: "list", items: [str("it's"), str("a\\b")] } as const,
      `["it's", 'a\\\\b']`,
    ],
  ])("writes %j as Python's str does", (value, text) => {
    expect(pythonStr(value)).toBe(text);
  });
});
