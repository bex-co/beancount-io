import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QueryShellQuery } from "@/graphql/definitions";
import { QueryResultCard } from "../query-result-card";

/**
 * Copying Query results pastes into a spreadsheet as rows and columns
 * (w5/1444). The grid is `<div role="table">`, which a browser copied as one
 * value per line with empty cells dropped, so `6` slid into the total column.
 * jsdom has no clipboard: these dispatch the `copy` event a browser fires at
 * the selection's start and read what the page wrote to `clipboardData`.
 */
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

type Result = NonNullable<QueryShellQuery["queryShell"]>;
const result = {
  __typename: "QueryShellResult",
  resultType: "table",
  table: {
    __typename: "QueryResultTable",
    types: [
      { name: "account", dtype: "str" },
      { name: "total", dtype: "Inventory" },
      { name: "n", dtype: "int" },
    ],
    rows: [
      ["Income:US:ETrade:Dividends", { USD: "-479.46" }, 8],
      ["Income:US:ETrade:GLD", { USD: "-1.00", EUR: "2.00" }, 4],
      ["Liabilities:AccountsPayable", {}, 6],
      ["Liabilities:US:Chase:Slate", { USD: "-2703.29" }, 526],
    ],
  },
  text: null,
  chart: null,
} as unknown as Result;

function renderResult() {
  render(
    <QueryResultCard
      query="SELECT account, sum(position) AS total, count(*) AS n"
      result={result}
      onExecute={vi.fn()}
      onDelete={vi.fn()}
      isInitiallyOpen
    />,
  );
}

function textNodes(element: Element): Text[] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

function select(
  start: Element,
  startOffset: number,
  end: Element,
  endOffset: number | "end",
) {
  const startText = textNodes(start)[0];
  const endText = textNodes(end).at(-1)!;
  const range = document.createRange();
  range.setStart(startText, startOffset);
  range.setEnd(endText, endOffset === "end" ? endText.data.length : endOffset);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** A copy as a browser dispatches it, at the element the selection starts in. */
function copy() {
  const written = new Map<string, string>();
  const event = new Event("copy", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      setData: (type: string, value: string) => written.set(type, value),
    },
  });
  document.getSelection()!.anchorNode!.parentElement!.dispatchEvent(event);
  return { prevented: event.defaultPrevented, written };
}

function htmlRows(html: string) {
  const table = new DOMParser()
    .parseFromString(html, "text/html")
    .querySelector("table")!;
  return Array.from(table.rows, (row) =>
    Array.from(row.cells, (cell) => cell.textContent),
  );
}

const cell = (name: string) => screen.getByRole("cell", { name });

afterEach(() => {
  document.getSelection()?.removeAllRanges();
});

describe("copying Query results (w5/1444)", () => {
  it("copies a drag from above the result as a table with the empty cell kept", () => {
    renderResult();
    select(screen.getByText("bql.rowCount"), 0, cell("526"), "end");

    const { prevented, written } = copy();

    expect(prevented).toBe(true);
    expect(written.get("text/plain")!.split("\n")).toEqual([
      "account\ttotal\tn",
      "Income:US:ETrade:Dividends\t-479.46 USD\t8",
      "Income:US:ETrade:GLD\t-1.00 USD, 2.00 EUR\t4",
      "Liabilities:AccountsPayable\t\t6",
      "Liabilities:US:Chase:Slate\t-2703.29 USD\t526",
    ]);
    expect(htmlRows(written.get("text/html")!)).toEqual([
      ["account", "total", "n"],
      ["Income:US:ETrade:Dividends", "-479.46 USD", "8"],
      ["Income:US:ETrade:GLD", "-1.00 USD, 2.00 EUR", "4"],
      ["Liabilities:AccountsPayable", "", "6"],
      ["Liabilities:US:Chase:Slate", "-2703.29 USD", "526"],
    ]);
  });

  it("copies every cell of the two rows a selection crosses", () => {
    renderResult();
    // From inside one account name to inside the next row's count.
    select(cell("Income:US:ETrade:GLD"), 7, cell("6"), "end");

    const { prevented, written } = copy();

    expect(prevented).toBe(true);
    expect(written.get("text/plain")).toBe(
      "Income:US:ETrade:GLD\t-1.00 USD, 2.00 EUR\t4\nLiabilities:AccountsPayable\t\t6",
    );
    expect(htmlRows(written.get("text/html")!)).toEqual([
      ["Income:US:ETrade:GLD", "-1.00 USD, 2.00 EUR", "4"],
      ["Liabilities:AccountsPayable", "", "6"],
    ]);
  });

  it("leaves part of one value to the browser", () => {
    renderResult();
    const amount = cell("-2703.29 USD");
    select(amount, 1, amount, 8);
    expect(document.getSelection()!.toString()).toBe("2703.29");

    const { prevented, written } = copy();

    expect(prevented).toBe(false);
    expect(written.size).toBe(0);
  });

  it("leaves a selection outside the rows to the browser", () => {
    renderResult();
    const summary = screen.getByText(/^SELECT account/);
    select(summary, 0, summary, "end");

    const { prevented, written } = copy();

    expect(prevented).toBe(false);
    expect(written.size).toBe(0);
  });
});
