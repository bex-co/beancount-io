/**
 * Patterns as Python 3.12's `re` reads them, for each package's copy of
 * `python-pattern.ts`: the ledger service's
 * (`backend-cluster/ledger/src/foundation/rustledger/`) and backend-v2's
 * (`backend-cluster/backend-v2/src/features/ledger/utils/`). The two copies of
 * this file are identical, and each package's `python-pattern.test.ts` fails
 * when they differ: a row added here belongs in both (w31-routine/280).
 */

/**
 * [pattern, text, Python's answer]: each answer is
 * `bool(re.compile(pattern, re.IGNORECASE).search(text))` on Python 3.12, as
 * Fava 1.31's `Match` and `bea report`'s `account_predicate` search.
 */
export const PYTHON_ANSWERS: [string, string, boolean][] = [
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
  // w31-routine/279: i, I, ı and İ are one letter to Python's ignore-case, however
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
  // w31-routine/280: an `account` value that is no account name, searched in the
  // names `bea report` selects with it.
  ["izmir", "Assets:Banka:İzmir", true],
  ["IZMIR", "Assets:Banka:İzmir", true],
  ["akaryakit", "Expenses:Akaryakıt", true],
  ["yatirim", "Assets:Yatırım:Hisse", true],
  ["\\bcafé\\b", "Expenses:Café", true],
  ["\\bcaf\\b", "Expenses:Café", false],
  ["\\AAssets:Bank:Checking", "Assets:Bank:Checking", true],
  ["\\AAssets:Bank", "Liabilities:Assets:Bank", false],
  ["Checking\\Z", "Assets:Bank:Checking", true],
  ["Checking\\Z", "Assets:Bank:Checking:Old", false],
  ["Che{,3}cking", "Assets:Bank:Checking", true],
  ["(?i)checking", "Assets:Bank:Checking", true],
  ["(?P<bank>Bank):(?P=bank)", "Assets:Bank:Bank", true],
  ["Food:\\w+$", "Expenses:Food:日本", true],
  ["Food:.$", "Expenses:Food:𠀋", true],
  ["ſtock", "Assets:Stock", true],
  ["Expenses:(Food|Rent)", "Expenses:Rent", true],
];

/**
 * [pattern, text, Python's answer] where case counts: each answer is
 * `bool(re.compile(pattern).search(text))` on Python 3.12, as Beancount's
 * `onecommodity` and `check_commodity` compile their patterns (w31-routine/317).
 */
export const PYTHON_CASE_ANSWERS: [string, string, boolean][] = [
  ["Assets:Qa:Multi\\Z", "Assets:Qa:Multi", true],
  ["Multi\\Z", "Assets:MultiZ", false],
  ["\\AAssets", "Assets:Cash", true],
  ["\\AAssets", "Equity:Assets", false],
  ["Expenses:\\w+$", "Expenses:Café", true],
  ["^[^\\W\\d]+$", "Café", true],
  ["assets", "Assets:Cash", false],
  ["(?i)assets", "Assets:Cash", true],
  ["(?i:ASSETS):Cash", "Assets:Cash", true],
  ["(?i:ASSETS):cash", "Assets:Cash", false],
  ["(?i)(?-i:A)ssets", "assets", false],
  ["(?i)(?-i:A)SSETS", "Assets", true],
  ["(?P<root>Assets):(?P=root)", "Assets:Assets", true],
  ["(?x) Assets : Multi", "Assets:Multi", true],
  ["(?s)Assets.*Multi", "Assets:\nMulti", true],
  ["(?i:(a))\\1", "Aa", false],
  ["(?i:(a))\\1", "AA", true],
  ["i", "I", false],
  ["I", "ı", false],
  ["İ", "i", false],
  ["(?i)i", "İ", true],
  ["(?i)I", "ı", true],
  ["(?i)ı", "I", true],
  ["(?i)k", "K", true],
  ["(?i)K", "k", true],
  ["(?i)s", "ſ", true],
  ["(?i)σ", "ς", true],
  ["(?i)Σ", "ς", true],
  ["(?i)ß", "ẞ", true],
  ["(?i)ǆ", "ǅ", true],
  ["(?i)^[a-z]+$", "KELVINK", true],
  ["(?i)[^k]", "K", false],
  ["(?i)[^k]", "K", false],
  ["(?i)[^\\Wk]", "K", false],
  ["(?i)[в]", "ᲀ", true],
  ["(?i)𐐀", "𐐨", true],
  ["(?i)\\x4b", "k", true],
  ["(?i)[\\u0100-\\u017f]", "i", true],
  ["[\\u0100-\\u017f]", "i", false],
  ["[h-j]", "ı", false],
  ["(?i)[h-j]", "ı", true],
  ["café", "CAFÉ", false],
  ["(?i)café", "CAFÉ", true],
];

/** Patterns Python's `re` refuses to compile. */
export const PYTHON_REFUSES: string[] = [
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
  "*Food*",
  "Fo)(od",
  "\\1",
];

/**
 * [pattern, what the refusal names]: Python compiles each, and JavaScript
 * cannot match it as Python does, so the port refuses it by name.
 */
export const UNSUPPORTED: [string, string][] = [
  ["(?a)\\w", "(?a)"],
  ["(?a:\\w)", "(?a)"],
  ["(?-i:Latte)", "(?-i:...)"],
  ["\\N{LATIN SMALL LETTER E WITH ACUTE}", "\\N{...}"],
  ["(L)?(?(1)atte|x)", "conditional group"],
  ["(?>Lat)te", "atomic group"],
  ["Lat++e", "possessive repeat"],
  ["a{4294967295}", "more times than Python's re can count"],
];

/**
 * [pattern, what the refusal names] where case counts: a reference inside a
 * part that ignores case, which Python compares ignoring case.
 */
export const CASE_UNSUPPORTED: [string, string][] = [
  ["(?i)(a)\\1", "where (?i) ignores case"],
  ["(a)(?i:\\1)", "where (?i) ignores case"],
  ["(?i)(?P<x>a)(?P=x)", "where (?i) ignores case"],
];

/**
 * A reference to a group that did not match: JavaScript reads it as empty
 * text and Python's re fails it, so `(a)?b\1` finds "b" in JavaScript only.
 * The port refuses each.
 */
export const UNSET_REFERENCES: string[] = [
  "(a)?b\\1",
  "(a)|\\1",
  "((a)|b)\\2",
  "(?:(a)|b)+\\1",
  "(?!(a))b\\1",
];
