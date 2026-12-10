import { MockedProvider } from "@apollo/client/testing/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { GetLedgerAttributesDocument } from "@/graphql/definitions";
import {
  LedgerSearchParamsContext,
  type LedgerSearchParams,
} from "@/common/providers/ledger-search-params-provider";
import type { LedgerFilterField } from "@/common/providers/ledger-search-params-provider/context";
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
        accounts: ["Assets:Bank:Checking", "Expenses:Food:Restaurant"],
        years: ["2016", "2017"],
        tags: ["trip"],
        links: [],
        payees: [],
        currencies: ["USD"],
      },
    },
  },
};

function renderControls(
  searchParams: LedgerSearchParams,
  fields?: readonly LedgerFilterField[],
) {
  const setSearchParams = vi.fn();
  render(
    <MockedProvider mocks={[attributesMock]}>
      <LedgerSearchParamsContext.Provider
        value={{ searchParams, setSearchParams }}
      >
        <LedgerSearchControls ledgerId={LEDGER} fields={fields} />
      </LedgerSearchParamsContext.Provider>
    </MockedProvider>,
  );
  return { setSearchParams };
}

/**
 * A page offers the filters that change it (w3-routine/m69): Commodities
 * takes only Time, so its header must not offer an account or advanced filter
 * that would leave the prices unchanged.
 */
describe("LedgerSearchControls offered fields", () => {
  it("renders all three filters by default", async () => {
    renderControls({ time: "", account: "", filter: "" });
    expect(await screen.findByPlaceholderText("Time")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Account")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(FILTER_PLACEHOLDER)).toBeInTheDocument();
  });

  it.each(["Enter", "Tab", "blur"])(
    "applies the shown account suggestion on %s",
    async (method) => {
      const user = userEvent.setup();
      const { setSearchParams } = renderControls({
        time: "",
        account: "",
        filter: "",
      });
      const input = await screen.findByPlaceholderText("Account");
      await user.type(input, "Restaur");
      const account = "Expenses:Food:Restaurant";
      const option = await screen.findByRole("option", {
        name: account,
        exact: true,
      });
      const highlighted = input.getAttribute("aria-activedescendant");
      expect(setSearchParams).not.toHaveBeenCalled();

      if (method === "blur")
        await user.click(screen.getByPlaceholderText("Time"));
      else await user.keyboard(`{${method}}`);

      expect(setSearchParams).toHaveBeenCalledExactlyOnceWith({ account });
      expect(highlighted).toBe(option.id);
    },
  );

  it("keeps a whole account component without highlighting a suggestion", async () => {
    const user = userEvent.setup();
    const { setSearchParams } = renderControls({
      time: "",
      account: "",
      filter: "",
    });
    const input = await screen.findByPlaceholderText("Account");
    await user.type(input, "Checking");
    await screen.findByRole("option", {
      name: "Assets:Bank:Checking",
      exact: true,
    });
    expect(input).not.toHaveAttribute("aria-activedescendant");

    await user.keyboard("{Enter}");
    expect(setSearchParams).toHaveBeenCalledExactlyOnceWith({
      account: "Checking",
    });
  });

  it("commits the parent even when the draft has a trailing account separator", async () => {
    const user = userEvent.setup();
    const { setSearchParams } = renderControls({
      time: "",
      account: "",
      filter: "",
    });
    const input = await screen.findByPlaceholderText("Account");
    await user.type(input, "Expenses:Food:");
    expect(input).not.toHaveAttribute("aria-activedescendant");

    await user.keyboard("{Tab}");
    expect(setSearchParams).toHaveBeenCalledExactlyOnceWith({
      account: "Expenses:Food",
    });
    expect(input).toHaveValue("Expenses:Food");
  });

  it("wraps an RTL option at the row's reading edge and picks the plain account", async () => {
    const root = document.documentElement;
    const direction = root.getAttribute("dir");
    root.dir = "rtl";
    try {
      const user = userEvent.setup();
      const { setSearchParams } = renderControls({
        time: "",
        account: "",
        filter: "",
      });
      await user.type(
        await screen.findByPlaceholderText("Account"),
        "Checking",
      );

      const account = "Assets:Bank:Checking";
      const option = await screen.findByRole("option", {
        name: account,
        exact: true,
      });
      const label = option.querySelector('span[dir="ltr"]');
      expect(label).toBeInTheDocument();
      expect(label?.parentElement).not.toBe(option);
      expect(label?.parentElement).not.toHaveAttribute("dir");
      expect(option.textContent).toBe(account);
      expect(option.querySelectorAll("wbr")).toHaveLength(2);
      await user.click(option);
      expect(setSearchParams).toHaveBeenCalledWith({ account });
    } finally {
      if (direction === null) root.removeAttribute("dir");
      else root.dir = direction;
    }
  });

  it("renders only the offered filter", async () => {
    renderControls({ time: "", account: "", filter: "" }, ["time"]);
    expect(await screen.findByPlaceholderText("Time")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Account")).not.toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText(FILTER_PLACEHOLDER),
    ).not.toBeInTheDocument();
  });

  it("does not offer Clear all for filters the page does not take", async () => {
    renderControls({ time: "", account: "Assets:Bank", filter: "#trip" }, [
      "time",
    ]);
    await screen.findByPlaceholderText("Time");
    expect(
      screen.queryByRole("button", {
        name: "Clear all",
      }),
    ).not.toBeInTheDocument();
  });

  it("clears only the offered filters", async () => {
    const { setSearchParams } = renderControls(
      { time: "2016", account: "Assets:Bank", filter: "#trip" },
      ["time"],
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Clear all",
      }),
    );
    expect(setSearchParams).toHaveBeenCalledWith({ time: "" });
  });
});
