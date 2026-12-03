import {
  PATTERN_FLAGS,
  PythonPatternError,
  translatePythonPattern,
  UnsupportedPatternError,
} from "../python-pattern";

/**
 * w31/278: a filter pattern is read as Python 3.12's `re` reads a `str`
 * pattern, as Fava 1.31's `Match` compiles it (`re.IGNORECASE`). Each row's
 * answer is `bool(re.compile(pattern, re.IGNORECASE).search(text))` on
 * Python 3.12.
 */
const search = (pattern: string, text: string): boolean =>
  new RegExp(translatePythonPattern(pattern), PATTERN_FLAGS).test(text);

/** [pattern, text, Python's answer] */
const PYTHON_ANSWERS: [string, string, boolean][] = [
  ["\\bcafé\\b", "Café Ünïcode", true],
  ["\\bcaf\\b", "Café Ünïcode", false],
  ["\\b星巴克\\b", "星巴克", true],
  ["\\b星巴克\\b", "在星巴克", false],
  ["^\\w+$", "Crêpe", true],
  ["^\\w+$", "拿铁", true],
  ["^\\w+$", "Ⅻ", true],
  ["^\\W$", "-", true],
  ["^\\W$", "é", false],
  ["^\\d+$", "१२३", true],
  ["^\\d$", "½", false],
  ["^\\D$", "½", true],
  ["^\\s$", "\u001c", true],
  ["^\\s$", "\ufeff", false],
  ["^\\S$", "\ufeff", true],
  ["\\ASalary", "Salary December", true],
  ["\\ASalary", "ASalary", false],
  ["croissant\\Z", "almond croissant", true],
  ["croissant\\Z", "croissantZ", false],
  ["croissant$", "croissant\n", true],
  ["croissant\\Z", "croissant\n", false],
  ["(?m)^bar$", "foo\nbar\nbaz", true],
  ["^bar", "foo\nbar", false],
  ["a.b", "a\rb", true],
  ["a.b", "a\nb", false],
  ["(?s)a.b", "a\nb", true],
  ["(?s:a.b)", "a\nb", true],
  ["\\B", "", false],
  ["\\b", "", false],
  ["x\\B", "xy", true],
  ["x\\B", "x y", false],
  ["(?#note)Latte", "Latte", true],
  ["(?x) L a t t e # the drink", "Latte", true],
  ["(?x)L\\ a", "L a", true],
  ["(?x)[ ]", " ", true],
  ["n{,3}x", "nnx", true],
  ["^n{,3}$", "nnnn", false],
  ["x{}", "x{}", true],
  ["a{1,b}", "a{1,b}", true],
  ["(?P<n>ab)(?P=n)", "abab", true],
  ["(a)\\1", "AA", true],
  ["(?u)\\w", "é", true],
  ["AT\\&T", "AT&T", true],
  ["SQ \\*COFFEE", "SQ *COFFEE", true],
  ["a\\-b", "a-b", true],
  ["\\é", "é", true],
  ["[\\w-]+$", "naïve-café", true],
  ["^[^\\W\\d_]+$", "Crêpe", true],
  ["^[^\\W\\d_]+$", "Crêpe1", false],
  ["^[\\W_]+$", "_-_", true],
  ["^[\\s\\S]$", "\n", true],
  ["[\\d-]", "٣", true],
  ["\\u00e9", "É", true],
  ["\\x41", "a", true],
  ["\\101", "a", true],
  ["\\0", "\u0000", true],
  ["\\U0001F600", "😀", true],
  ["(?<=a)b", "ab", true],
  ["(?<!a)b", "ab", false],
  ["(?=a)?b", "b", true],
  ["ſ", "S", true],
  ["k", "K", true],
  // w31/279: i, I, ı and İ are one letter to Python's ignore-case, however
  // the pattern writes it.
  ["yapi", "Yapı Kredi", true],
  ["ısparta", "ISPARTA GIDA", true],
  ["İzmir", "IZMIR", true],
  ["ı", "İ", true],
  ["[ı]", "i", true],
  ["[^i]", "ı", false],
  ["[^ı]", "İ", false],
  ["[h-j]", "ı", true],
  ["[H-J]", "İ", true],
  ["\\u0131", "I", true],
  ["\\x49", "ı", true],
  ["[\\u0100-\\u017f]", "i", true],
  ["[^\\x00-\\x7f]", "ı", false],
  ["[^\\x00-\\x7f]", "ş", true],
  ["[\\u0131\\W]", "I", true],
  ["[^\\u0131\\W]", "i", false],
];

describe("translatePythonPattern", () => {
  it.each(PYTHON_ANSWERS)(
    "searches %j in %j as Python's re does",
    (pattern, text, expected) => {
      expect(search(pattern, text)).toBe(expected);
    },
  );

  it.each([
    "(?L)abc",
    "(?<=a+)b",
    "(?<=a|bc)d",
    "a**",
    "^*",
    "\\b+",
    "(?#c)*",
    "a|(?i)b",
    "[\\A]",
    "\\z",
    "\\e",
    "(?(1)a|b)",
    "a{3,2}",
    "\\8",
    "[\\8]",
    "\\x4",
    "\\U00110000",
    "\\400",
    "[z-a]",
    "[\\w-a]",
    "(?<a>x)",
    "(?P<1a>a)",
    "(?P=a)",
    "(?P<a>(?P=a))",
    "(",
    ")",
    "[",
    "\\",
    "(?t)a*",
    "(?i-i:a)",
    "(?au)",
    "(?-u:a)",
    "(?<=(?P<a>x)(?P=a))",
    "(?P<a>x)(?P<a>y)",
  ])("reports %j as a pattern Python's re refuses", (pattern) => {
    // Fava then compares the value as plain text.
    expect(() => translatePythonPattern(pattern)).toThrow(PythonPatternError);
  });

  it.each([
    ["(?a)\\w", "(?a)"],
    ["(?a:\\w)", "(?a)"],
    ["(?-i:Latte)", "(?-i:...)"],
    ["\\N{LATIN SMALL LETTER E WITH ACUTE}", "\\N{...}"],
    ["(L)?(?(1)atte|x)", "conditional group"],
    ["(?>Lat)te", "atomic group"],
    ["Lat++e", "possessive repeat"],
    ["a{4294967295}", "more times than Python's re can count"],
  ])("refuses %j, naming %j", (pattern, name) => {
    expect(() => translatePythonPattern(pattern)).toThrow(
      UnsupportedPatternError,
    );
    expect(() => translatePythonPattern(pattern)).toThrow(name);
  });

  // JavaScript reads a reference to a group that did not match as empty
  // text; Python's re fails it. `(a)?b\1` finds "b" in JavaScript, not Python.
  it.each([
    "(a)?b\\1",
    "(a)|\\1",
    "((a)|b)\\2",
    "(?:(a)|b)+\\1",
    "(?!(a))b\\1",
  ])("refuses %j, whose group may not have matched", (pattern) => {
    expect(() => translatePythonPattern(pattern)).toThrow("refers back");
  });

  it("still reads a reference to a group that always matched first", () => {
    expect(search("(a)\\1|b", "aa")).toBe(true);
    expect(search("(?:(a)\\1)+", "aa")).toBe(true);
    expect(search("(?P<x>ab)c(?P=x)", "abcab")).toBe(true);
    expect(search("(?=(a))\\1", "a")).toBe(true);
  });

  it("refuses the first unsupported construct unless Python refuses the pattern", () => {
    expect(() => translatePythonPattern("(?a)\\w(")).toThrow(
      PythonPatternError,
    );
  });
});
