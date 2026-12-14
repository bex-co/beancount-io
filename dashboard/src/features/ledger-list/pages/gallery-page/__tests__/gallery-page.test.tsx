import { useCallback, useState, type ComponentProps } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import GalleryPage from "../index";
import * as apolloClient from "@apollo/client/react";
import {
  createMockLazyQueryTuple,
  type MockLazyQueryTuple,
} from "@/test/apollo-test-utils";
import type {
  SearchLedgersQuery,
  SearchLedgersQueryVariables,
} from "@/graphql/definitions";

// Type aliases
type SearchLedgersQueryTuple = MockLazyQueryTuple<SearchLedgersQuery>;

// Mock dependencies
const mockNavigate = vi
  .fn<
    (options: {
      to?: string;
      params?: { ledgerOwner: string; ledgerName: string };
    }) => Promise<void>
  >()
  .mockResolvedValue(undefined);
const mockLocation = {
  href: "/ledger-gallery",
  pathname: "/ledger-gallery",
  search: {},
  searchStr: "",
  hash: "",
  state: { __TSR_key: "gallery" },
};
const mockRouter = { latestLocation: mockLocation };
const ledgerNavigations = () =>
  mockNavigate.mock.calls
    .map(([options]) => options)
    .filter((options) => options.to?.startsWith("/ledger/"));

vi.mock("@tanstack/react-router", async () => {
  const { useHydrated } = await vi.importActual<
    typeof import("@tanstack/react-router")
  >("@tanstack/react-router");
  return {
    Link: ({
      to: _to,
      params,
      preload: _preload,
      ...props
    }: ComponentProps<"a"> & {
      to: string;
      params: { ledgerOwner: string; ledgerName: string };
      preload: false;
    }) => (
      <a
        href={`/ledger/${params.ledgerOwner}/${params.ledgerName}`}
        {...props}
      />
    ),
    useHydrated,
    useNavigate: () => mockNavigate,
    useLocation: () => mockLocation,
    useRouter: () => mockRouter,
  };
});

vi.mock("@apollo/client/react", () => ({
  useLazyQuery: vi.fn(),
}));

// Mock SEO components (they use useLocation which requires router context)
vi.mock("@/common/components/seo/page-seo", () => ({
  PageSEO: () => null,
}));
vi.mock("@/common/components/dashboard-back-link", () => ({
  DashboardBackLink: () => null,
}));

function mockQuery(tuple: SearchLedgersQueryTuple) {
  vi.mocked(apolloClient.useLazyQuery).mockImplementation(
    function useGalleryLazyQuery() {
      const [variables, setVariables] = useState<SearchLedgersQueryVariables>();
      const execute = useCallback((options?: unknown) => {
        setVariables(
          (options as { variables?: SearchLedgersQueryVariables })?.variables,
        );
        return tuple[0](options);
      }, []);
      return [execute, { ...tuple[1], variables }];
    },
  );
}

describe("GalleryPage", () => {
  const mockSearchLedgers = vi.fn();
  const mixedResults: SearchLedgersQuery = {
    searchLedgers: Array.from({ length: 15 }, (_, index) => ({
      id: `synthetic/gallery-${index}`,
      name: `gallery-${index}`,
      fullName: index % 2 === 0 ? `synthetic/gallery-${index}` : null,
      description: index % 3 === 0 ? `Description for gallery ${index}` : null,
      __typename: "Ledger",
    })),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockNavigate.mockResolvedValue(undefined);
    mockLocation.href = "/ledger-gallery";
    mockLocation.pathname = "/ledger-gallery";
  });

  it("uses each search description's direction on a right-to-left page", async () => {
    const mockData: SearchLedgersQuery = {
      searchLedgers: [
        {
          id: "un_test/test-ledger",
          name: "test-ledger",
          fullName: "un_test/test-ledger",
          description: "Test ledger for demo purposes",
          __typename: "Ledger",
        },
        {
          id: "un_test/another-ledger",
          name: "another-ledger",
          fullName: "un_test/another-ledger",
          description: "Another test ledger",
          __typename: "Ledger",
        },
      ],
    };

    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: mockData,
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(
      <div dir="rtl">
        <GalleryPage />
      </div>,
    );

    // Type in search box to trigger search
    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "test");

    // Wait for search results
    await waitFor(() => {
      expect(mockSearchLedgers).toHaveBeenCalled();
    });

    // Wait for descriptions to appear
    await waitFor(() => {
      expect(screen.getByText("Test ledger for demo purposes")).toHaveAttribute(
        "dir",
        "auto",
      );
      expect(screen.getByText("Another test ledger")).toHaveAttribute(
        "dir",
        "auto",
      );
    });
  });

  it("should not display description section when ledger has no description", async () => {
    const mockData: SearchLedgersQuery = {
      searchLedgers: [
        {
          id: "un_test/test-ledger",
          name: "test-ledger",
          fullName: "un_test/test-ledger",
          description: null,
          __typename: "Ledger",
        },
      ],
    };

    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: mockData,
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);

    // Type in search box
    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "test");

    await waitFor(() => {
      expect(mockSearchLedgers).toHaveBeenCalled();
    });

    // Ledger name should be visible
    await waitFor(() => {
      expect(screen.getByText("test-ledger")).toBeInTheDocument();
    });

    // But no description should be shown (since it's null)
    expect(screen.queryByText(/test.*ledger.*demo/i)).not.toBeInTheDocument();
  });

  it("should navigate to ledger overview when clicking on search result", async () => {
    const mockData: SearchLedgersQuery = {
      searchLedgers: [
        {
          id: "un_test/test-ledger",
          name: "test-ledger",
          fullName: "un_test/test-ledger",
          description: "Test ledger",
          __typename: "Ledger",
        },
      ],
    };

    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: mockData,
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);

    // Type in search box
    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "test");

    await waitFor(() => {
      expect(mockSearchLedgers).toHaveBeenCalled();
    });

    // Click on the ledger
    const ledgerItem = await screen.findByText("test-ledger");
    await user.click(ledgerItem);

    // Should navigate to overview page
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/ledger/$ledgerOwner/$ledgerName",
      params: { ledgerOwner: "un_test", ledgerName: "test-ledger" },
    });
  });

  // The router matches routes case-insensitively, so an uppercase spelling
  // is on the gallery page and its search draft still syncs to the URL.
  it("syncs the search draft on an uppercase gallery URL", async () => {
    mockLocation.pathname = "/LEDGER-GALLERY";
    mockLocation.href = "/LEDGER-GALLERY";
    const mockData: SearchLedgersQuery = {
      searchLedgers: [
        {
          id: "un_test/test-ledger",
          name: "test-ledger",
          fullName: "un_test/test-ledger",
          description: "Test ledger",
          __typename: "Ledger",
        },
      ],
    };
    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: mockData,
        loading: false,
        error: undefined,
      },
    );
    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);
    await user.type(screen.getByRole("combobox"), "test");

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        expect.objectContaining({ to: "/ledger-gallery" }),
      );
    });
  });

  it("exposes listbox semantics with aria-controls and aria-activedescendant", async () => {
    const mockData: SearchLedgersQuery = {
      searchLedgers: [
        {
          id: "un_test/test-ledger",
          name: "test-ledger",
          fullName: "un_test/test-ledger",
          description: "Test ledger",
          __typename: "Ledger",
        },
        {
          id: "un_test/another-ledger",
          name: "another-ledger",
          fullName: "un_test/another-ledger",
          description: null,
          __typename: "Ledger",
        },
      ],
    };

    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: mockData,
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);

    const searchInput = screen.getByRole("combobox");
    expect(searchInput).toHaveAttribute(
      "aria-controls",
      "ledger-search-listbox",
    );

    await user.type(searchInput, "test");

    // Dropdown container is a listbox with the id aria-controls points to
    const listbox = await screen.findByRole("listbox");
    expect(listbox).toHaveAttribute("id", "ledger-search-listbox");

    // Options appear once the debounced query matches the live input
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAttribute("id", "ledger-search-option-0");
    expect(options[1]).toHaveAttribute("id", "ledger-search-option-1");

    // No highlight yet
    expect(searchInput).not.toHaveAttribute("aria-activedescendant");

    // ArrowDown highlights the first option and exposes it to screen readers
    await user.keyboard("{ArrowDown}");
    expect(searchInput).toHaveAttribute(
      "aria-activedescendant",
      "ledger-search-option-0",
    );
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowDown}");
    expect(searchInput).toHaveAttribute(
      "aria-activedescendant",
      "ledger-search-option-1",
    );
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("keeps every keyboard step when scrolling emits option-entry events under a stationary pointer", async () => {
    mockQuery(
      createMockLazyQueryTuple(mockSearchLedgers, {
        data: mixedResults,
        loading: false,
        error: undefined,
      }),
    );
    const user = userEvent.setup();
    render(<GalleryPage />);

    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "in");
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(15);
    await user.pointer({
      target: options[3],
      coords: { clientX: 720, clientY: 629 },
    });
    expect(searchInput).toHaveAttribute("aria-activedescendant", options[3].id);
    expect(searchInput).toHaveFocus();

    let pointerOption = options[3];
    let entryAfterScroll: HTMLElement | undefined;
    const scroll = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {
        if (entryAfterScroll) {
          const entered = entryAfterScroll;
          entryAfterScroll = undefined;
          // jsdom has no layout. Reproduce the native option transition after
          // programmatic scrolling, with unchanged coordinates and no move.
          pointerOption.dispatchEvent(
            new MouseEvent("mouseout", {
              bubbles: true,
              relatedTarget: entered,
              clientX: 720,
              clientY: 629,
            }),
          );
          entered.dispatchEvent(
            new MouseEvent("mouseover", {
              bubbles: true,
              relatedTarget: pointerOption,
              clientX: 720,
              clientY: 629,
            }),
          );
          pointerOption = entered;
        }
      });

    try {
      for (let index = 4; index <= 9; index++) {
        entryAfterScroll = index === 4 ? undefined : options[index - 1];
        scroll.mockClear();
        await user.keyboard("{ArrowDown}");

        expect(searchInput).toHaveAttribute(
          "aria-activedescendant",
          options[index].id,
        );
        expect(options[index]).toHaveAttribute("aria-selected", "true");
        expect(
          options.filter(
            (option) => option.getAttribute("aria-selected") === "true",
          ),
        ).toEqual([options[index]]);
        expect(searchInput).toHaveFocus();
        expect(scroll).toHaveBeenCalledExactlyOnceWith({
          block: "nearest",
          behavior: "smooth",
        });
        expect(scroll.mock.contexts[0]).toBe(options[index]);
      }
      expect(ledgerNavigations()).toHaveLength(0);
      expect(mockSearchLedgers).toHaveBeenCalledExactlyOnceWith({
        variables: { q: "in", limit: 50 },
      });
    } finally {
      scroll.mockRestore();
    }
  });

  it("selects on intentional pointer movement and Enter opens that ledger once", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    mockNavigate.mockImplementation(({ to }) =>
      to?.startsWith("/ledger/") ? pending : Promise.resolve(),
    );
    mockQuery(
      createMockLazyQueryTuple(mockSearchLedgers, {
        data: mixedResults,
        loading: false,
        error: undefined,
      }),
    );
    const user = userEvent.setup();
    render(<GalleryPage />);

    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "in");
    const options = await screen.findAllByRole("option");
    await user.keyboard(
      "{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}",
    );
    expect(searchInput).toHaveAttribute("aria-activedescendant", options[4].id);

    fireEvent.mouseOut(searchInput, {
      relatedTarget: options[8],
      clientX: 720,
      clientY: 629,
    });
    fireEvent.mouseOver(options[8], {
      relatedTarget: searchInput,
      clientX: 720,
      clientY: 629,
    });
    expect(searchInput).toHaveAttribute("aria-activedescendant", options[4].id);
    expect(options[8]).toHaveAttribute("aria-selected", "false");

    await user.pointer({
      target: screen.getByText("gallery-8"),
      coords: { clientX: 721, clientY: 630 },
    });
    expect(searchInput).toHaveAttribute("aria-activedescendant", options[8].id);
    expect(options[8]).toHaveAttribute("aria-selected", "true");
    expect(options[4]).toHaveAttribute("aria-selected", "false");
    expect(searchInput).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(ledgerNavigations()).toEqual([
      {
        to: "/ledger/$ledgerOwner/$ledgerName",
        params: { ledgerOwner: "synthetic", ledgerName: "gallery-8" },
      },
    ]);
    expect(searchInput).toHaveValue("in");
    expect(searchInput).toHaveAttribute("aria-expanded", "true");
    expect(searchInput).toHaveAttribute("aria-activedescendant", options[8].id);
    expect(options[8]).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("listbox")).toBeVisible();

    await user.keyboard("{Enter}");
    expect(ledgerNavigations()).toHaveLength(1);
    await act(async () => finish());
  });

  it("clear button is keyboard-reachable and clears the search", async () => {
    const mockData: SearchLedgersQuery = {
      searchLedgers: [
        {
          id: "un_test/test-ledger",
          name: "test-ledger",
          fullName: "un_test/test-ledger",
          description: "Test ledger",
          __typename: "Ledger",
        },
      ],
    };

    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: mockData,
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);

    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "test");

    const clearButton = screen.getByRole("button", { name: "Clear" });
    expect(clearButton).not.toHaveAttribute("tabindex", "-1");

    // Operable by keyboard: focus + Enter clears the input and refocuses it
    clearButton.focus();
    await user.keyboard("{Enter}");

    expect(searchInput).toHaveValue("");
    expect(searchInput).toHaveFocus();
  });

  it("clear drops stale highlight so Enter cannot select the old ledger", async () => {
    const mockData: SearchLedgersQuery = {
      searchLedgers: [
        {
          id: "open_ledger/crypto-example",
          name: "crypto-example",
          fullName: "open_ledger/crypto-example",
          description: null,
          __typename: "Ledger",
        },
      ],
    };

    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: mockData,
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);

    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "crypto-example");
    await screen.findByRole("option", { name: /crypto-example/i });

    await user.keyboard("{ArrowDown}");
    expect(searchInput).toHaveAttribute(
      "aria-activedescendant",
      "ledger-search-option-0",
    );

    await user.click(screen.getByRole("button", { name: "Clear" }));

    expect(searchInput).toHaveValue("");
    expect(searchInput).toHaveFocus();
    expect(searchInput).toHaveAttribute("aria-expanded", "false");
    expect(searchInput).not.toHaveAttribute("aria-activedescendant");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(ledgerNavigations()).toHaveLength(0);

    await user.keyboard("{ArrowDown}");
    expect(searchInput).toHaveAttribute("aria-expanded", "false");
    expect(ledgerNavigations()).toHaveLength(0);
  });

  it("Escape closes an open empty-result listbox", async () => {
    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: { searchLedgers: [] },
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);

    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "qa-no-public-ledger-match");

    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      expect(screen.getByText("No ledgers found")).toBeInTheDocument();
    });
    expect(searchInput).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{Escape}");

    expect(searchInput).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(searchInput).not.toHaveAttribute("aria-activedescendant");
  });

  it("Escape keeps focus in the search field so editing can continue", async () => {
    const mockQueryTuple: SearchLedgersQueryTuple = createMockLazyQueryTuple(
      mockSearchLedgers,
      {
        data: { searchLedgers: [] },
        loading: false,
        error: undefined,
      },
    );

    mockQuery(mockQueryTuple);

    const user = userEvent.setup();
    render(<GalleryPage />);

    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "grocery");

    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    await user.keyboard("{Escape}");

    // Escape used to blur the input, stranding keyboard users.
    expect(searchInput).toHaveFocus();

    await user.keyboard("{Backspace}");
    expect(searchInput).toHaveValue("grocer");

    // A closed list must not be selectable from.
    await user.keyboard("{Enter}");
    expect(ledgerNavigations()).toHaveLength(0);
  });

  /** ArrowDown reopens a dismissed list of current results (w4/976). */
  describe("ArrowDown after Escape", () => {
    const twoLedgers = {
      searchLedgers: [
        {
          id: "open_ledger/shopify",
          name: "shopify",
          fullName: "open_ledger/shopify",
          description: null,
          __typename: "Ledger",
        },
        {
          id: "open_ledger/shopify-archive",
          name: "shopify-archive",
          fullName: "open_ledger/shopify-archive",
          description: null,
          __typename: "Ledger",
        },
      ],
    };

    it("reopens with the first result active, keeping focus, and Enter opens it", async () => {
      mockQuery(
        createMockLazyQueryTuple(mockSearchLedgers, {
          data: twoLedgers,
          loading: false,
          error: undefined,
        }),
      );
      const user = userEvent.setup();
      render(<GalleryPage />);
      const searchInput = screen.getByRole("combobox");
      await user.type(searchInput, "shopify");
      await screen.findAllByRole("option");

      await user.keyboard("{ArrowDown}{ArrowDown}{Escape}");
      expect(screen.queryByRole("option")).toBeNull();
      expect(searchInput).toHaveAttribute("aria-expanded", "false");

      await user.keyboard("{ArrowDown}");
      expect(searchInput).toHaveAttribute("aria-expanded", "true");
      expect(screen.getAllByRole("option")).toHaveLength(2);
      expect(searchInput).toHaveAttribute(
        "aria-activedescendant",
        "ledger-search-option-0",
      );
      expect(searchInput).toHaveFocus();

      await user.keyboard("{Enter}");
      expect(ledgerNavigations()).toHaveLength(1);
      expect(JSON.stringify(ledgerNavigations()[0])).toContain("shopify");
      expect(JSON.stringify(ledgerNavigations()[0])).not.toContain("archive");
    });

    it.each([
      ["an empty result", { searchLedgers: [] }, false],
      ["a pending search", undefined, true],
    ])("does not reopen %s", async (_, data, loading) => {
      mockQuery(
        createMockLazyQueryTuple(mockSearchLedgers, {
          data,
          loading,
          error: undefined,
        }),
      );
      const user = userEvent.setup();
      render(<GalleryPage />);
      const searchInput = screen.getByRole("combobox");
      await user.type(searchInput, "shopify");
      await user.keyboard("{Escape}{ArrowDown}");

      expect(screen.queryByRole("option")).toBeNull();
      expect(searchInput).not.toHaveAttribute("aria-activedescendant");
      await user.keyboard("{Enter}");
      expect(ledgerNavigations()).toHaveLength(0);
    });

    it("leaves a composing ArrowDown to the input method", async () => {
      mockQuery(
        createMockLazyQueryTuple(mockSearchLedgers, {
          data: twoLedgers,
          loading: false,
          error: undefined,
        }),
      );
      const user = userEvent.setup();
      render(<GalleryPage />);
      const searchInput = screen.getByRole("combobox");
      await user.type(searchInput, "shopify");
      await screen.findAllByRole("option");
      await user.keyboard("{Escape}");

      fireEvent.keyDown(searchInput, { key: "ArrowDown", isComposing: true });
      expect(screen.queryByRole("option")).toBeNull();
    });
  });

  /** An IME's arrows and Enter stay with its composition (w4/287). */
  it("leaves the highlight and navigation alone while composing", async () => {
    mockQuery(
      createMockLazyQueryTuple(mockSearchLedgers, {
        data: {
          searchLedgers: [
            {
              id: "open_ledger/stock-example",
              name: "stock-example",
              fullName: "open_ledger/stock-example",
              description: null,
              __typename: "Ledger",
            },
            {
              id: "open_ledger/example",
              name: "example",
              fullName: "open_ledger/example",
              description: null,
              __typename: "Ledger",
            },
          ],
        },
        loading: false,
        error: undefined,
      }),
    );
    const user = userEvent.setup();
    render(<GalleryPage />);
    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "stock-example");
    await screen.findAllByRole("option");

    fireEvent.compositionStart(searchInput);
    for (const keyCode of [40, 229]) {
      fireEvent.keyDown(searchInput, {
        key: "ArrowDown",
        keyCode,
        isComposing: true,
      });
    }
    fireEvent.keyDown(searchInput, {
      key: "Enter",
      keyCode: 13,
      isComposing: true,
    });
    expect(searchInput).not.toHaveAttribute("aria-activedescendant");
    expect(ledgerNavigations()).toHaveLength(0);

    // Ordinary keys after the composition, including from a highlight the
    // composition then leaves in place.
    fireEvent.compositionEnd(searchInput);
    fireEvent.keyDown(searchInput, { key: "ArrowDown", keyCode: 40 });
    expect(searchInput).toHaveAttribute(
      "aria-activedescendant",
      "ledger-search-option-0",
    );
    fireEvent.keyDown(searchInput, {
      key: "ArrowDown",
      keyCode: 40,
      isComposing: true,
    });
    fireEvent.keyDown(searchInput, {
      key: "Escape",
      keyCode: 229,
      isComposing: true,
    });
    expect(searchInput).toHaveAttribute(
      "aria-activedescendant",
      "ledger-search-option-0",
    );
    fireEvent.keyDown(searchInput, { key: "Enter", keyCode: 13 });
    expect(ledgerNavigations()).toEqual([
      expect.objectContaining({
        params: { ledgerOwner: "open_ledger", ledgerName: "stock-example" },
      }),
    ]);
  });
});
