import { withRepeatedHeaderTagsBlank } from "../repeated-header-tags";

/**
 * w31-routine/417: Beancount 3.2.3 holds a transaction's tags and links as
 * frozensets, so a header that writes one twice (`#trip #trip`) reads it once;
 * rustledger 0.24.0 keeps the repeat. Each source below is written so the
 * engine reads the set stock reads, every line and column where it was; the
 * live check against stock is `verify:rustledger`
 * (`scripts/repeated-header-tags.ts`).
 */
const POSTINGS = "\n  Expenses:Food  5 USD\n  Assets:Cash\n";

describe("withRepeatedHeaderTagsBlank", () => {
  it.each([
    // The repeat is blank; the first of each stays.
    [
      '2026-09-05 * "Cafe" #trip #trip ^inv-1 ^inv-1',
      '2026-09-05 * "Cafe" #trip       ^inv-1       ',
    ],
    [
      '2026-09-05 * "Cafe" #b #a #b ^y ^x ^y #a',
      '2026-09-05 * "Cafe" #b #a    ^y ^x      ',
    ],
    // Written against each other, or against the string.
    ['2026-09-05 * "Cafe"#f#f^l^l', '2026-09-05 * "Cafe"#f  ^l  '],
    // No string, a payee and a narration, `txn`, another flag.
    ["2026-09-05 * #a #a", "2026-09-05 * #a   "],
    [
      '2026-09-05 txn "Shop" "Food" #a #a',
      '2026-09-05 txn "Shop" "Food" #a   ',
    ],
    ['2026-09-05 ! "Cafe" #a #a', '2026-09-05 ! "Cafe" #a   '],
    ['2026/09/05 * "Cafe" #a #a', '2026/09/05 * "Cafe" #a   '],
    // A comment after the header is the comment's text.
    ['2026-09-05 * "Cafe" #a #a ; #a #a', '2026-09-05 * "Cafe" #a    ; #a #a'],
    // A CRLF line ending stays.
    ['2026-09-05 * "Cafe" #a #a\r', '2026-09-05 * "Cafe" #a   \r'],
  ])("blanks the repeat on %j", (header, written) => {
    expect(withRepeatedHeaderTagsBlank(`${header}${POSTINGS}`)).toBe(
      `${written}${POSTINGS}`,
    );
  });

  it("reads the header on past a string that spans lines", () => {
    const source = `2026-09-05 * "Cafe" "two\nlines" #a #a ^l ^l${POSTINGS}`;
    expect(withRepeatedHeaderTagsBlank(source)).toBe(
      `2026-09-05 * "Cafe" "two\nlines" #a    ^l   ${POSTINGS}`,
    );
  });

  it("blanks a declaration written from its line's start, as parseableFiles hands it over", () => {
    // `#TODO 2026-09-05 * …` as `withDeclarationsRecovered` writes it.
    const source = `2026-09-05      * "Cafe" #a #a${POSTINGS}`;
    expect(withRepeatedHeaderTagsBlank(source)).toBe(
      `2026-09-05      * "Cafe" #a   ${POSTINGS}`,
    );
  });

  it.each([
    // Each once, a tag and a link of one name, two cases.
    ['2026-09-05 * "Cafe" #a ^a #b ^b'],
    ['2026-09-05 * "Cafe" #A #a'],
    ['2026-09-05 * "Cafe" #a #a.b #a-b'],
    // A tag in a string is the string's.
    ['2026-09-05 * "#a #a" #a'],
    // A note's or a document's header: their tags are read as a set already.
    ['2026-09-05 note Assets:Cash "Counted" #a #a'],
    ['2026-09-05 document Assets:Cash "r.pdf" #a #a'],
    // A tags line under the header, and the tags a `pushtag` gives, are
    // merged as a set by the engine.
    ['pushtag #a\n2026-09-05 * "Cafe" #a\n  #a #a'],
    // A line of a string that spans lines is the string's text.
    ['2026-09-05 note Assets:Cash "Counted\n2026-09-05 * #a #a\nall"'],
    // Metadata and a comment line.
    ['2026-09-05 * "Cafe" #a\n  k: #a\n; #a #a'],
    // A tag repeated after a token the header cannot take is no header's.
    ['2026-09-05 * "Cafe" #a "late" #a'],
  ])("leaves %j as it is", (source) => {
    const text = `${source}${POSTINGS}`;
    expect(withRepeatedHeaderTagsBlank(text)).toBe(text);
  });

  it("returns the source itself when no line repeats a tag", () => {
    const source = `2026-09-05 * "Cafe" #a ^l${POSTINGS}`;
    expect(withRepeatedHeaderTagsBlank(source)).toBe(source);
  });

  it("keeps every line's length", () => {
    const source = [
      '2026-09-05 * "Cafe" #a #a ^l ^l',
      "  Expenses:Food  5 USD",
      "  Assets:Cash",
      "",
      '2026-09-06 * "Shop" "two',
      'lines" #b #b',
      "  Expenses:Food  5 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
    const lengths = (text: string) =>
      text.split("\n").map((line) => line.length);
    const written = withRepeatedHeaderTagsBlank(source);
    expect(written).not.toBe(source);
    expect(lengths(written)).toEqual(lengths(source));
  });
});
