import { act, render, screen } from "@testing-library/react";
import { useContext } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepStatementBranchKey } from "@/common/lib/statement-branch-key";
import { StatementBranchChoices } from "../statement-branch-choices";
import { StatementBranchContext } from "../statement-branch-context";

const router = vi.hoisted(() => ({
  location: {
    pathname: "/ledger/demo/books/income-statement",
    state: {} as Record<string, unknown>,
  },
  navigate: vi.fn(),
  hydrated: true,
}));

vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => router.hydrated,
  useLocation: () => router.location,
  useNavigate: () => router.navigate,
}));

function Branch() {
  const branches = useContext(StatementBranchContext);
  const open = branches?.tables.income?.["Income:Salary"];
  return (
    <button
      type="button"
      onClick={() => branches?.setBranch("income", "Income:Salary", !open)}
    >
      {open === undefined ? "default" : open ? "open" : "closed"}
    </button>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  router.navigate.mockReset();
  router.hydrated = true;
});

describe("StatementBranchChoices", () => {
  // w6/m14 local QA: TanStack Router 1.167 left __TSR_index NaN after a
  // re-encoded link, and every statement page failed with React #301.
  it("renders and keeps a choice when the history index is NaN", () => {
    router.location = {
      pathname: "/ledger/demo/books/income-statement",
      state: { __TSR_index: Number.NaN, __TSR_key: "k1" },
    };
    const { rerender } = render(
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>,
    );
    act(() => screen.getByRole("button").click());
    expect(screen.getByRole("button")).toHaveTextContent("open");

    rerender(
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>,
    );
    expect(screen.getByRole("button")).toHaveTextContent("open");
  });

  // A link the router re-encodes leaves the entry with no state: without a key
  // the next view change reset the tree (w6/m14).
  it("gives an entry with no key one, in place, and keeps its choices from then on", () => {
    const pathname = "/ledger/demo/books/income-statement";
    router.location = { pathname, state: {} };
    router.navigate.mockImplementation(({ state }) => {
      router.location = { pathname, state: state(router.location.state) };
    });
    const tree = () => (
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>
    );
    const { rerender } = render(tree());
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: ".",
        search: true,
        hash: true,
        replace: true,
        resetScroll: false,
      }),
    );
    rerender(tree());
    act(() => screen.getByRole("button").click());

    // The view change's replace carries the key.
    router.navigate({ state: keepStatementBranchKey });
    rerender(tree());
    expect(screen.getByRole("button")).toHaveTextContent("open");
    expect(router.navigate).toHaveBeenCalledTimes(2);
  });

  it("keeps a choice made before the entry's key arrives, and stores it", () => {
    const pathname = "/ledger/demo/books/income-statement";
    router.location = { pathname, state: {} };
    const tree = () => (
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>
    );
    const { rerender } = render(tree());
    act(() => screen.getByRole("button").click());
    const { state } = router.navigate.mock.calls[0]![0];
    router.location = { pathname, state: state({}) };
    rerender(tree());
    expect(screen.getByRole("button")).toHaveTextContent("open");
    expect(sessionStorage).toHaveLength(1);
  });

  it("leaves an earlier entry's choices alone when Back comes before the key does", () => {
    const pathname = "/ledger/demo/books/income-statement";
    const earlier = `beancount.statementBranches.${encodeURIComponent(pathname)}.k0`;
    const saved = JSON.stringify({ income: { "Income:Salary": false } });
    sessionStorage.setItem(earlier, saved);
    router.location = { pathname, state: {} };
    const tree = () => (
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>
    );
    const { rerender } = render(tree());
    act(() => screen.getByRole("button").click());
    expect(screen.getByRole("button")).toHaveTextContent("open");

    router.location = { pathname, state: { __TSR_key: "k0" } };
    rerender(tree());
    expect(screen.getByRole("button")).toHaveTextContent("closed");
    expect(sessionStorage.getItem(earlier)).toBe(saved);

    // Forward: the entry left behind holds its made key, and its choice.
    const { state } = router.navigate.mock.calls[0]![0];
    router.location = { pathname, state: state({}) };
    rerender(tree());
    expect(screen.getByRole("button")).toHaveTextContent("open");
  });

  it("reads the stored choices once a reloaded page hydrates", () => {
    const pathname = "/ledger/demo/books/income-statement";
    sessionStorage.setItem(
      `beancount.statementBranches.${encodeURIComponent(pathname)}.k1`,
      JSON.stringify({ income: { "Income:Salary": false } }),
    );
    router.hydrated = false;
    router.location = { pathname, state: { __TSR_key: "k1" } };
    const tree = () => (
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>
    );
    const { rerender } = render(tree());
    expect(screen.getByRole("button")).toHaveTextContent("default");
    router.hydrated = true;
    rerender(tree());
    expect(screen.getByRole("button")).toHaveTextContent("closed");
  });

  it("leaves an entry that has a key alone", () => {
    router.location = {
      pathname: "/ledger/demo/books/income-statement",
      state: { __TSR_key: "k1" },
    };
    render(
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>,
    );
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("keeps a choice through a replace that keeps a NaN index", () => {
    router.location = {
      pathname: "/ledger/demo/books/income-statement",
      state: { __TSR_index: Number.NaN, __TSR_key: "k1" },
    };
    const { rerender } = render(
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>,
    );
    act(() => screen.getByRole("button").click());

    // A URL view change replaces the entry: a new key, the same index, and
    // the replaced entry's key carried (keepStatementBranchKey).
    router.location = {
      pathname: "/ledger/demo/books/income-statement",
      state: {
        __TSR_index: Number.NaN,
        __TSR_key: "k2",
        statementBranchKey: "k1",
      },
    };
    rerender(
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>,
    );
    expect(screen.getByRole("button")).toHaveTextContent("open");
  });

  // The index is undefined on the entry the router emptied, NaN after it.
  it.each([
    ["NaN", Number.NaN],
    ["undefined", undefined],
  ])(
    "keeps each entry's own choices through Back and Forward when the index is %s",
    (_label, index) => {
      const at = (key: string) => {
        router.location = {
          pathname: "/ledger/demo/books/income-statement",
          state: { __TSR_index: index, __TSR_key: key },
        };
      };
      const stored = (key: string) =>
        JSON.parse(
          sessionStorage.getItem(
            `beancount.statementBranches.${encodeURIComponent("/ledger/demo/books/income-statement")}.${key}`,
          ) ?? "null",
        );
      const tree = () => (
        <StatementBranchChoices>
          <Branch />
        </StatementBranchChoices>
      );
      at("k1");
      const { rerender } = render(tree());
      act(() => screen.getByRole("button").click());
      expect(screen.getByRole("button")).toHaveTextContent("open");

      // A new entry of the same page starts from the defaults.
      at("k2");
      rerender(tree());
      expect(screen.getByRole("button")).toHaveTextContent("default");
      act(() => screen.getByRole("button").click());
      act(() => screen.getByRole("button").click());
      expect(screen.getByRole("button")).toHaveTextContent("closed");

      // Back, then Forward: each entry reads its own choices, and neither
      // overwrites the other's.
      at("k1");
      rerender(tree());
      expect(screen.getByRole("button")).toHaveTextContent("open");
      at("k2");
      rerender(tree());
      expect(screen.getByRole("button")).toHaveTextContent("closed");
      expect(stored("k1")).toEqual({ income: { "Income:Salary": true } });
      expect(stored("k2")).toEqual({ income: { "Income:Salary": false } });
    },
  );

  it("starts a new history entry from its own stored choices", () => {
    sessionStorage.setItem(
      `beancount.statementBranches.${encodeURIComponent("/ledger/demo/books/income-statement")}.k3`,
      JSON.stringify({ income: { "Income:Salary": false } }),
    );
    router.location = {
      pathname: "/ledger/demo/books/income-statement",
      state: { __TSR_index: 2, __TSR_key: "k2" },
    };
    const { rerender } = render(
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>,
    );
    act(() => screen.getByRole("button").click());
    expect(screen.getByRole("button")).toHaveTextContent("open");

    router.location = {
      pathname: "/ledger/demo/books/income-statement",
      state: { __TSR_index: 3, __TSR_key: "k3" },
    };
    rerender(
      <StatementBranchChoices>
        <Branch />
      </StatementBranchChoices>,
    );
    expect(screen.getByRole("button")).toHaveTextContent("closed");
  });
});
