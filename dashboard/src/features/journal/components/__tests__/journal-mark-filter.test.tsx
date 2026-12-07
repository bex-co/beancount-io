import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import {
  DirectiveType,
  type JournalDirectiveType,
  type JournalTransaction,
} from "@/common/types/journal";
import {
  LedgerProviderContext,
  type LedgerProviderContextType,
} from "@/common/providers/ledger-provider/context";
import { JournalTable } from "../journal-table";

/**
 * w5/1266: a Journal row's #tag and ^link are controls, not labels. Each one
 * is a link to the page it is on with the term added to its filter, as a
 * click on one in Fava's journal does; the rest of the row still opens Entry
 * Context.
 */
const ledger = {
  ledgerData: { options: { renderCommas: true } },
} as unknown as LedgerProviderContextType;

const money = {
  primaryCurrency: "USD",
  incomeRoot: "Income",
  expensesRoot: "Expenses",
  accountFilter: "",
};

const posting = (account: string, number: string) => ({
  account,
  units: { number, currency: "USD" },
  cost: null,
  price: null,
  flag: null,
  meta: {},
});

const coffee: JournalTransaction = {
  entry_hash: "coffee",
  directive_type: DirectiveType.TRANSACTION,
  date: "2017-05-25",
  flag: "*",
  payee: "Starbucks",
  narration: "Coffee",
  postings: [
    posting("Expenses:Food:Coffee", "4.50"),
    posting("Liabilities:US:Chase:Slate", "-4.50"),
  ],
  tags: ["a"],
  links: ["inv-1"],
  meta: {},
};

const LAYOUTS = ["lines", "days"] as const;

async function renderRow(
  layout: (typeof LAYOUTS)[number],
  search: string,
  directive: JournalDirectiveType = coffee,
  source = "journal",
) {
  const onEntryClick = vi.fn();
  const rendered = await renderLedgerNavigation(
    <LedgerProviderContext.Provider value={ledger}>
      <JournalTable
        layout={layout}
        money={money}
        data={[{ directive }]}
        showMetadata={false}
        showPostings={false}
        ledgerOwner="alice"
        ledgerName="books"
        onEntryClick={onEntryClick}
      />
    </LedgerProviderContext.Provider>,
    source,
    search,
  );
  return { ...rendered, onEntryClick };
}

/** A destination's path and its filter, decoded. */
function destination(href: string | null) {
  const url = new URL(href ?? "", "https://beancount.test");
  return {
    pathname: url.pathname,
    filter: url.searchParams.get("filter"),
    offset: url.searchParams.get("offset"),
    time: url.searchParams.get("time"),
  };
}

describe.each(LAYOUTS)("a Journal row's tags and links (%s)", (layout) => {
  it("link to the list narrowed by the mark, and a click there does not open Entry Context", async () => {
    const user = userEvent.setup();
    const { router, onEntryClick } = await renderRow(
      layout,
      "?filter=payee%3A%22x%22&time=2017",
    );

    // The Compact layout draws the marks once per width; each copy links.
    const tags = screen.getAllByRole("link", { name: "Filter by #a" });
    const links = screen.getAllByRole("link", { name: "Filter by ^inv-1" });
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      expect(tag).toHaveTextContent("#a");
      expect(destination(tag.getAttribute("href"))).toEqual({
        pathname: "/ledger/alice/books/journal",
        filter: 'payee:"x" #a',
        offset: null,
        time: "2017",
      });
    }
    for (const link of links) {
      expect(destination(link.getAttribute("href")).filter).toBe(
        'payee:"x" ^inv-1',
      );
    }

    // ⌘/Ctrl- and middle-click are the browser's: the list stays.
    fireEvent.click(tags[0], { metaKey: true });
    fireEvent.click(tags[0], { button: 1 });
    expect(router.state.location.search).toMatchObject({ filter: 'payee:"x"' });

    await user.click(tags[0]);
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        filter: 'payee:"x" #a',
      }),
    );
    expect(router.state.location.pathname).toBe("/ledger/alice/books/journal");
    expect(onEntryClick).not.toHaveBeenCalled();
  });

  it("apply the mark alone when there is no filter", async () => {
    await renderRow(layout, "");
    for (const tag of screen.getAllByRole("link", { name: "Filter by #a" })) {
      expect(destination(tag.getAttribute("href")).filter).toBe("#a");
    }
  });

  it("leave the rest of the row opening Entry Context", async () => {
    const user = userEvent.setup();
    const { onEntryClick } = await renderRow(layout, "?filter=%23a");
    const [tag] = screen.getAllByRole("link", { name: "Filter by #a" });
    // Already filtered by it: the mark keeps the filter as it is.
    expect(destination(tag.getAttribute("href")).filter).toBe("#a");
    await user.click(tag.closest("tr")!);
    expect(onEntryClick).toHaveBeenCalledTimes(1);
    expect(onEntryClick).toHaveBeenCalledWith(coffee, tag.closest("tr"));
  });

  it("are reached with Tab and followed with Enter", async () => {
    const user = userEvent.setup();
    const { router, onEntryClick } = await renderRow(layout, "?time=2017");
    screen.getByRole("button", { name: /^Open entry / }).focus();
    await user.tab();
    const [tag] = screen.getAllByRole("link", { name: "Filter by #a" });
    expect(tag).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        filter: "#a",
        time: 2017,
      }),
    );
    expect(onEntryClick).not.toHaveBeenCalled();
  });

  it("narrow an account's journal in place and go back to its first page", async () => {
    const user = userEvent.setup();
    const { router, onEntryClick } = await renderRow(
      layout,
      "",
      coffee,
      "account/$accountName",
    );
    const account = "/ledger/alice/books/account/Liabilities:US:Chase:Slate";
    await act(() =>
      router.history.push(`${account}?filter=%23trip-boston-2017&offset=50`),
    );
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ offset: 50 }),
    );
    const [link] = screen.getAllByRole("link", { name: "Filter by ^inv-1" });
    await waitFor(() =>
      expect(destination(link.getAttribute("href"))).toMatchObject({
        filter: "#trip-boston-2017 ^inv-1",
        offset: null,
      }),
    );
    await user.click(link);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        filter: "#trip-boston-2017 ^inv-1",
      }),
    );
    expect(decodeURIComponent(router.state.location.pathname)).toBe(account);
    expect(onEntryClick).not.toHaveBeenCalled();
  });

  it("make a document's and a note's marks links too", async () => {
    await renderRow(layout, "?filter=payee%3A%22x%22", {
      directive_type: DirectiveType.DOCUMENT,
      entry_hash: "statement",
      date: "2017-05-31",
      account: "Liabilities:US:Chase:Slate",
      filename: "statement.pdf",
      tags: ["statement"],
      links: ["may"],
      meta: {},
    });
    expect(
      destination(
        screen
          .getByRole("link", { name: "Filter by #statement" })
          .getAttribute("href"),
      ).filter,
    ).toBe('payee:"x" #statement');
    expect(
      screen.getByRole("link", { name: "Filter by ^may" }),
    ).toBeInTheDocument();
  });
});

it.each(LAYOUTS)("links a note's marks in the %s layout", async (layout) => {
  await renderRow(layout, "", {
    directive_type: DirectiveType.NOTE,
    entry_hash: "note",
    date: "2017-05-31",
    account: "Assets:Cash",
    comment: "card dispute filed",
    tags: ["dispute"],
    links: ["case-42"],
  });
  expect(
    destination(
      screen
        .getByRole("link", { name: "Filter by #dispute" })
        .getAttribute("href"),
    ).filter,
  ).toBe("#dispute");
  expect(
    screen.getByRole("link", { name: "Filter by ^case-42" }),
  ).toBeInTheDocument();
});
