export type BqlSnippetRange = {
  startLineNumber: number;
  endLineNumber: number;
  startColumn: number;
  endColumn: number;
};

export type BqlSnippetWord = {
  word: string;
  startColumn: number;
  endColumn: number;
};

export const BQL_QUERY_SNIPPETS = [
  {
    label: "select * from accounts",
    insertText: "select * from accounts",
    documentation: "Select all accounts",
  },
  {
    label: "select * from entries",
    insertText: "select * from entries",
    documentation: "Select all entries",
  },
  {
    label: "select * from transactions",
    insertText: "select * from transactions",
    documentation: "Select all transactions",
  },
  {
    label: "select * from balances",
    insertText: "select * from balances",
    documentation: "Select all balances",
  },
] as const;

/**
 * Whole-query snippets stand in for the whole query, so they are offered only
 * while the word being typed is all the editor holds. Any other text, on this
 * line or another, is a query under way: `FROM` alone on line 2 continues the
 * SELECT above it and must not become a second query (w5/1324). A word holds
 * no whitespace, so this is the trimmed text being that word.
 */
export function shouldOfferBqlQuerySnippets(
  query: string,
  word: string,
): boolean {
  return query.trim() === word;
}

/**
 * What the suggestion list matches the typed text against. Monaco keeps an
 * open list's items when the reader starts a new word and matches them against
 * everything typed since the snippet's range began, so `SELECT account` still
 * matched `select * from accounts`, and choosing it replaced both words. With
 * no space to match, the list closes at the first space and the next word asks
 * the provider again; underscores keep each word's start, so `bal` still finds
 * `select * from balances`.
 */
export function bqlQuerySnippetFilterText(label: string): string {
  return label.replace(/[\s*]+/g, "_");
}

export function bqlQuerySnippetRange(
  lineNumber: number,
  word: BqlSnippetWord,
): BqlSnippetRange {
  return {
    startLineNumber: lineNumber,
    endLineNumber: lineNumber,
    startColumn: word.startColumn,
    endColumn: word.endColumn,
  };
}
