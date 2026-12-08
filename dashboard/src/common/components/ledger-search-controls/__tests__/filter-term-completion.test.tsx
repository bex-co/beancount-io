import { MockedProvider } from "@apollo/client/testing/react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { GetLedgerAttributesDocument } from "@/graphql/definitions";
import {
  LedgerSearchParamsContext,
  type LedgerSearchParams,
} from "@/common/providers/ledger-search-params-provider";
import { LedgerSearchControls } from "../index";

const LEDGER = "alice/books";
const FILTER_PLACEHOLDER = "Filter by tag, payee, ...";

const attributesMock = {
  request: {
    query: GetLedgerAttributesDocument,
    variables: { ledgerId: LEDGER },
  },
  result: {
    data: {
      getLedgerAttributes: {
        __typename: "LedgerAttributes",
        accounts: ["Assets:Bank", "Expenses:Food"],
        years: ["2016", "2017"],
        tags: ["a", "trip-boston-2017", "trip-chicago-2016"],
        links: [],
        payees: ["Starbucks", "Giacomo"],
        currencies: ["USD"],
      },
    },
  },
};

async function renderControls(searchParams: Partial<LedgerSearchParams>) {
  const setSearchParams = vi.fn();
  render(
    <MockedProvider mocks={[attributesMock]}>
      <LedgerSearchParamsContext.Provider
        value={{
          searchParams: { time: "", account: "", filter: "", ...searchParams },
          setSearchParams,
        }}
      >
        <LedgerSearchControls ledgerId={LEDGER} />
      </LedgerSearchParamsContext.Provider>
    </MockedProvider>,
  );
  const filter = await screen.findByPlaceholderText(FILTER_PLACEHOLDER);
  return { setSearchParams, filter: filter as HTMLInputElement };
}

const shownOptions = () =>
  within(screen.getByRole("listbox"))
    .queryAllByRole("option")
    .map((option) => option.textContent);

/**
 * Filter terms compose (`#trip payee:"Starbucks"` ANDs the two), so the
 * filter field completes the term at the caret, as Fava's does (w5/1265).
 * With one term applied, a second one used to get no suggestions at all, and
 * a pick replaced the term the reader meant to keep.
 */
describe("the filter field completes the term at the caret", () => {
  it("offers payee suggestions for a second term and keeps the first", async () => {
    const user = userEvent.setup();
    const { filter, setSearchParams } = await renderControls({ filter: "#a" });

    await user.click(filter);
    await user.keyboard("{End} St");

    expect(shownOptions()).toEqual(["#trip-boston-2017", 'payee:"Starbucks"']);

    await user.click(screen.getByRole("option", { name: 'payee:"Starbucks"' }));

    expect(filter).toHaveValue('#a payee:"Starbucks"');
    expect(setSearchParams).toHaveBeenLastCalledWith({
      filter: '#a payee:"Starbucks"',
    });
  });

  it("lists every suggestion after a space and completes a tag with Enter", async () => {
    const user = userEvent.setup();
    const { filter, setSearchParams } = await renderControls({ filter: "#a" });

    await user.click(filter);
    await user.keyboard("{End} ");
    expect(shownOptions()).toHaveLength(5);

    await user.keyboard("#trip");
    expect(shownOptions()).toEqual(["#trip-boston-2017", "#trip-chicago-2016"]);

    await user.keyboard("{ArrowDown}{Enter}");
    expect(filter).toHaveValue("#a #trip-boston-2017");
    expect(setSearchParams).toHaveBeenLastCalledWith({
      filter: "#a #trip-boston-2017",
    });
  });

  it("completes the word that ends at a caret inside the text", async () => {
    const user = userEvent.setup();
    const { filter, setSearchParams } = await renderControls({
      filter: '#tr payee:"Starbucks"',
    });

    await user.click(filter);
    await user.keyboard("{Home}{ArrowRight}{ArrowRight}{ArrowRight}");
    expect(shownOptions()).toEqual(["#trip-boston-2017", "#trip-chicago-2016"]);

    await user.click(
      screen.getByRole("option", { name: "#trip-chicago-2016" }),
    );

    expect(filter).toHaveValue('#trip-chicago-2016 payee:"Starbucks"');
    expect(setSearchParams).toHaveBeenLastCalledWith({
      filter: '#trip-chicago-2016 payee:"Starbucks"',
    });
    // The caret follows the inserted term, ready for the next keystroke.
    expect(filter.selectionStart).toBe("#trip-chicago-2016".length);
    expect(filter.selectionEnd).toBe("#trip-chicago-2016".length);
  });

  it("still applies the whole text on Enter without a highlighted option", async () => {
    const user = userEvent.setup();
    const { filter, setSearchParams } = await renderControls({ filter: "#a" });

    await user.click(filter);
    await user.keyboard('{End} payee:"Nowhere"{Enter}');

    expect(setSearchParams).toHaveBeenLastCalledWith({
      filter: '#a payee:"Nowhere"',
    });
  });

  it("leaves the Time and Account fields matching their whole value", async () => {
    const user = userEvent.setup();
    await renderControls({ time: "2016", account: "Assets:Bank" });

    await user.click(screen.getByPlaceholderText("Account"));
    await user.keyboard("{End} Exp");
    expect(screen.getByRole("dialog", { name: "Account" })).toBeVisible();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.click(screen.getByPlaceholderText("Time"));
    await user.keyboard("{End} 2017");
    expect(screen.getByRole("dialog", { name: "Time" })).toBeVisible();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
