import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DirectiveType, type JournalNote } from "@/common/types/journal";
import { JournalDescription } from "..";

vi.mock(
  "@tanstack/react-router",
  async () => (await import("@/test/mocks/router")).routerMock,
);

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
    // Each one narrows the list to what carries it (w5/1266).
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["#dispute", "^case-42", "^dok-2026-08-30"],
    );
    expect(
      screen.getByRole("link", { name: "Filter by #dispute" }),
    ).toBeInTheDocument();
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
