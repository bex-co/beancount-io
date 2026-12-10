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

const olderCard = (
  <QueryResultCard
    key="older"
    query="SELECT account, sum(position) AS total, count(*) AS n"
    result={result}
    onExecute={vi.fn()}
    onDelete={vi.fn()}
    isInitiallyOpen
  />
);

function renderResult() {
  render(olderCard);
}

function renderTwoResults() {
  const { rerender } = render(<>{olderCard}</>);
  // A new run is prepended while the earlier result stays mounted.
  const newer = {
    ...result,
    table: {
      __typename: "QueryResultTable",
      types: [
        { name: "date", dtype: "date" },
        { name: "payee", dtype: "str" },
      ],
      rows: [
        ["2026-01-01", ""],
        ["2026-01-02", "Nina"],
      ],
    },
  } as unknown as Result;
  rerender(
    <>
      <QueryResultCard
        key="newer"
        query="SELECT date, payee"
        result={newer}
        onExecute={vi.fn()}
        onDelete={vi.fn()}
        isInitiallyOpen
      />
      {olderCard}
    </>,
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

function htmlTables(html: string) {
  return Array.from(
    new DOMParser()
      .parseFromString(html, "text/html")
      .querySelectorAll("table"),
    (table) =>
      Array.from(table.rows, (row) =>
        Array.from(row.cells, (cell) => cell.textContent),
      ),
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
      "Income:US:ETrade:GLD\t2.00 EUR, -1.00 USD\t4",
      "Liabilities:AccountsPayable\t\t6",
      "Liabilities:US:Chase:Slate\t-2703.29 USD\t526",
    ]);
    expect(htmlTables(written.get("text/html")!)).toEqual([
      [
        ["account", "total", "n"],
        ["Income:US:ETrade:Dividends", "-479.46 USD", "8"],
        ["Income:US:ETrade:GLD", "2.00 EUR, -1.00 USD", "4"],
        ["Liabilities:AccountsPayable", "", "6"],
        ["Liabilities:US:Chase:Slate", "-2703.29 USD", "526"],
      ],
    ]);
  });

  it("copies every cell of the two rows a selection crosses", () => {
    renderResult();
    // From inside one account name to inside the next row's count.
    select(cell("Income:US:ETrade:GLD"), 7, cell("6"), "end");

    const { prevented, written } = copy();

    expect(prevented).toBe(true);
    expect(written.get("text/plain")).toBe(
      "Income:US:ETrade:GLD\t2.00 EUR, -1.00 USD\t4\nLiabilities:AccountsPayable\t\t6",
    );
    expect(htmlTables(written.get("text/html")!)).toEqual([
      [
        ["Income:US:ETrade:GLD", "2.00 EUR, -1.00 USD", "4"],
        ["Liabilities:AccountsPayable", "", "6"],
      ],
    ]);
  });

  it("copies both covered tables in page order after prepending a result (w5/1542)", () => {
    renderTwoResults();
    select(cell("2026-01-01"), 5, cell("4"), "end");

    const { prevented, written } = copy();

    expect(prevented).toBe(true);
    expect(written.get("text/plain")!.split("\n")).toEqual([
      "2026-01-01\t",
      "2026-01-02\tNina",
      "",
      "account\ttotal\tn",
      "Income:US:ETrade:Dividends\t-479.46 USD\t8",
      "Income:US:ETrade:GLD\t2.00 EUR, -1.00 USD\t4",
    ]);
    expect(htmlTables(written.get("text/html")!)).toEqual([
      [
        ["2026-01-01", ""],
        ["2026-01-02", "Nina"],
      ],
      [
        ["account", "total", "n"],
        ["Income:US:ETrade:Dividends", "-479.46 USD", "8"],
        ["Income:US:ETrade:GLD", "2.00 EUR, -1.00 USD", "4"],
      ],
    ]);
  });

  it("includes each result when the selection touches one cell in each", () => {
    renderTwoResults();
    select(
      cell("Nina"),
      1,
      screen.getByRole("columnheader", { name: "account" }),
      2,
    );

    const { prevented, written } = copy();

    expect(prevented).toBe(true);
    expect(written.get("text/plain")).toBe(
      "2026-01-02\tNina\n\naccount\ttotal\tn",
    );
    expect(htmlTables(written.get("text/html")!)).toEqual([
      [["2026-01-02", "Nina"]],
      [["account", "total", "n"]],
    ]);
  });

  it("does not copy collapsed results when the whole page is selected", () => {
    renderTwoResults();
    screen.getByText(/^SELECT account/).closest("details")!.open = false;
    const range = document.createRange();
    range.selectNodeContents(document.body);
    document.getSelection()!.addRange(range);

    const { prevented, written } = copy();

    expect(prevented).toBe(true);
    expect(htmlTables(written.get("text/html")!)).toEqual([
      [
        ["date", "payee"],
        ["2026-01-01", ""],
        ["2026-01-02", "Nina"],
      ],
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
