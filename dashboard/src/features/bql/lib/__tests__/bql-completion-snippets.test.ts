import { describe, expect, it } from "vitest";
import {
  BQL_QUERY_SNIPPETS,
  bqlQuerySnippetFilterText,
  bqlQuerySnippetRange,
  shouldOfferBqlQuerySnippets,
} from "../bql-completion-snippets";

describe("bql query completion snippets", () => {
  it("replaces the typed prefix instead of inserting at the cursor", () => {
    expect(
      bqlQuerySnippetRange(1, {
        word: "sel",
        startColumn: 1,
        endColumn: 4,
      }),
    ).toEqual({
      startLineNumber: 1,
      endLineNumber: 1,
      startColumn: 1,
      endColumn: 4,
    });
  });

  /** Whether to offer them with the cursor at `|`, as Monaco reads the word. */
  function offer(queryWithCursor: string) {
    const cursor = queryWithCursor.indexOf("|");
    const query = queryWithCursor.replace("|", "");
    const word = /\w*$/.exec(query.slice(0, cursor))![0];
    return shouldOfferBqlQuerySnippets(query, word);
  }

  it("offers snippets for an empty editor or a lone prefix", () => {
    expect(offer("|")).toBe(true);
    expect(offer("sel|")).toBe(true);
    expect(offer("  select|  ")).toBe(true);
    expect(offer("\n\n  bal|\n")).toBe(true);
  });

  it("suppresses whole-query snippets inside an existing statement", () => {
    expect(offer("select * from accounts where sel|")).toBe(false);
    expect(offer("sel| * from accounts")).toBe(false);
    expect(offer("sel|ect")).toBe(false);
  });

  it("judges the whole query, not the line, so a later line continues it (w5/1324)", () => {
    expect(offer("SELECT account, sum(position)\nFROM|")).toBe(false);
    expect(offer("SELECT account, sum(position)\naccount|")).toBe(false);
    expect(offer("SELECT account, sum(position)\n|")).toBe(false);
    expect(offer("sel|\nWHERE year = 2016")).toBe(false);
  });

  it("filters on text with no space, so the list closes when a second word starts", () => {
    expect(
      BQL_QUERY_SNIPPETS.map((snippet) =>
        bqlQuerySnippetFilterText(snippet.label),
      ),
    ).toEqual([
      "select_from_accounts",
      "select_from_entries",
      "select_from_transactions",
      "select_from_balances",
    ]);
  });

  it("keeps the four starter snippets", () => {
    expect(BQL_QUERY_SNIPPETS.map((snippet) => snippet.insertText)).toEqual([
      "select * from accounts",
      "select * from entries",
      "select * from transactions",
      "select * from balances",
    ]);
  });
});
