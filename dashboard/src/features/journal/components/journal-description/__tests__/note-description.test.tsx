import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DirectiveType, type JournalNote } from "@/common/types/journal";
import { JournalDescription } from "..";

// w31-routine/341: the ledger's Note row carries its tags and links, as a Document's
// does, and the Journal shows them beside the comment.
const tagged: JournalNote = {
  directive_type: DirectiveType.NOTE,
  entry_hash: "synthetic-note",
  date: "2026-08-30",
  account: "Assets:Cash",
  comment: "card dispute filed",
  tags: ["dispute"],
  links: ["case-42", "dok-2026-08-30"],
};

describe("JournalDescription of a note", () => {
  it("shows the comment with the note's tags and links", () => {
    render(<JournalDescription directive={tagged} />);
    expect(screen.getByText("card dispute filed")).toBeInTheDocument();
    expect(screen.getByText("#dispute")).toHaveClass("tag");
    expect(screen.getByText("^case-42")).toHaveClass("link");
    expect(screen.getByText("^dok-2026-08-30")).toHaveClass("link");
  });

  it("keeps them on one line in the compact layout", () => {
    const { container } = render(
      <JournalDescription directive={tagged} compact />,
    );
    expect(container.textContent).toBe(
      "card dispute filed · #dispute ^case-42 ^dok-2026-08-30",
    );
  });

  it("shows no marks when the note has none, or the row predates them", () => {
    const { container, rerender } = render(
      <JournalDescription directive={{ ...tagged, tags: [], links: [] }} />,
    );
    expect(container.textContent).toBe("Assets:Cash · card dispute filed");
    const { tags: _tags, links: _links, ...older } = tagged;
    rerender(<JournalDescription directive={older} compact />);
    expect(container.textContent).toBe("card dispute filed");
  });

  // w5/1248: every other account entry names its account; a note read only
  // its comment. The compact line gives the account its own column instead.
  it("names the note's account before the comment, which reads in its own direction", () => {
    const { container } = render(<JournalDescription directive={tagged} />);
    expect(container.textContent).toMatch(
      /^Assets:Cash · card dispute filed#dispute/,
    );
    expect(screen.getByText("card dispute filed")).toHaveAttribute(
      "dir",
      "auto",
    );
  });
});
