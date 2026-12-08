import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import { compileAppCss, edgeFadeSides, parseRules } from "@/test/tailwind";
import { DatasetTable } from "../holdings-table";

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#account">{children}</a>
  ),
}));

/**
 * Holdings' Next button and edge fade, in both directions (w5/1303). In
 * Persian, scrollLeft runs from 0 down to −605 at 390px, so the check for
 * hidden columns never turned false, and every press scrolled right, away
 * from them. jsdom has no layout, so this models Chromium's: a 961px table in
 * a 356px box at 390px (a 113px range at 1024px), whose scrollLeft is clamped
 * to 0…max left-to-right and −max…0 right-to-left. The real scrolling was
 * checked in a browser.
 */
const TABLE = 961;
const isScroller = (element: Element) =>
  element.getAttribute("data-slot") === "table-container";
const rtlOf = (element: Element) =>
  element.closest("[dir]")?.getAttribute("dir") === "rtl";

let box = 356;
const scrolled = new WeakMap<Element, number>();
const scrollBy = vi.fn(function (this: Element, options: ScrollToOptions) {
  this.scrollLeft += options.left ?? 0;
  this.dispatchEvent(new Event("scroll"));
});

beforeEach(() => {
  box = 356;
  vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(
    function (this: Element) {
      return isScroller(this) ? TABLE : 0;
    },
  );
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(
    function (this: Element) {
      return isScroller(this) ? box : 0;
    },
  );
  vi.spyOn(Element.prototype, "scrollLeft", "get").mockImplementation(function (
    this: Element,
  ) {
    return scrolled.get(this) ?? 0;
  });
  vi.spyOn(Element.prototype, "scrollLeft", "set").mockImplementation(function (
    this: Element,
    value: number,
  ) {
    const max = TABLE - box;
    const [min, top] = rtlOf(this) ? [-max, 0] : [0, max];
    scrolled.set(this, Math.min(top, Math.max(min, value)));
  });
  Element.prototype.scrollBy = scrollBy as Element["scrollBy"];
  // The direction a dir attribute gives everything inside it, which jsdom
  // does not compute.
  const computed = window.getComputedStyle;
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const style = computed(element, pseudo);
    if (!isScroller(element)) return style;
    return new Proxy(style, {
      get: (target, key) =>
        key === "direction"
          ? rtlOf(element)
            ? "rtl"
            : "ltr"
          : typeof Reflect.get(target, key) === "function"
            ? Reflect.get(target, key).bind(target)
            : Reflect.get(target, key),
    });
  });
  vi.mocked(useQuery).mockReturnValue({
    data: {
      queryShell: {
        resultType: "table",
        table: {
          types: [
            { name: "account" },
            { name: "units" },
            { name: "market_value" },
            { name: "acquisition_date" },
          ],
          rows: [["Assets:Brokerage", "10", "1500.00", "2016-05-05"]],
        },
        text: null,
      },
    },
    loading: false,
    error: undefined,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  scrollBy.mockClear();
  // @ts-expect-error jsdom has no scrollBy of its own.
  delete Element.prototype.scrollBy;
});

const renderHoldings = (dir: "ltr" | "rtl") =>
  render(
    <div dir={dir}>
      <DatasetTable
        query="SELECT 1"
        ledgerId="dGVzdE93bmVyfHRlc3RMZWRnZXI="
        ariaLabel="Holdings"
      />
    </div>,
  );
const scroller = () =>
  screen.getByRole("table", { name: "Holdings" }).parentElement!;
const next = () => screen.queryByRole("button", { name: /next/i });
const fade = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(
    '[aria-hidden="true"][class*="gradient"]',
  );

describe("Holdings' Next button", () => {
  it.each([
    ["ltr", [260, 520, 605]],
    ["rtl", [-260, -520, -605]],
  ] as const)(
    "scrolls toward the hidden columns and goes away at the last (%s)",
    async (dir, stops) => {
      const user = userEvent.setup();
      const { container } = renderHoldings(dir);
      expect(scroller()).toHaveAttribute("data-slot", "table-container");
      expect(scroller().scrollLeft).toBe(0);
      expect(fade(container)).not.toBeNull();

      for (const [press, stop] of stops.entries()) {
        expect(next()).not.toBeNull();
        await user.click(next()!);
        expect(scrollBy).toHaveBeenLastCalledWith({
          left: dir === "rtl" ? -260 : 260,
          behavior: "smooth",
        });
        expect(scroller().scrollLeft).toBe(stop);
        expect(next() === null).toBe(press === stops.length - 1);
      }
      expect(fade(container)).toBeNull();

      // Scrolling back by hand brings both back.
      scroller().scrollLeft = dir === "rtl" ? -300 : 300;
      fireEvent.scroll(scroller());
      expect(next()).not.toBeNull();
      expect(fade(container)).not.toBeNull();
    },
  );

  it.each(["ltr", "rtl"] as const)(
    "hands focus to the table's box when its last press is a key (%s)",
    async (dir) => {
      const user = userEvent.setup();
      box = 848; // 1024px: a 113px range, so one press reaches the end
      renderHoldings(dir);
      next()!.focus();
      await user.keyboard("{Enter}");

      expect(scroller().scrollLeft).toBe(dir === "rtl" ? -113 : 113);
      expect(next()).toBeNull();
      expect(scroller()).toHaveFocus();
      // Focused only from Next, it is no Tab stop of its own.
      expect(scroller().tabIndex).toBe(-1);
    },
  );

  it.each(["ltr", "rtl"] as const)(
    "leaves focus alone when the table is scrolled to the end by hand (%s)",
    (dir) => {
      renderHoldings(dir);
      const exportCsv = screen.getByRole("button", { name: /export/i });
      exportCsv.focus();

      scroller().scrollLeft = dir === "rtl" ? -605 : 605;
      fireEvent.scroll(scroller());

      expect(next()).toBeNull();
      expect(exportCsv).toHaveFocus();
    },
  );

  it("points its arrow toward the hidden columns", async () => {
    renderHoldings("rtl");
    const arrow = next()!.querySelector("svg")!;
    const classes = Array.from(arrow.classList);
    const rules = parseRules(await compileAppCss(classes));
    const rtlTurn = classes
      .map((name) => rules.get(name) ?? "")
      .filter((body) => body.includes(":dir(rtl)"));
    expect(rtlTurn.join("\n")).toMatch(/rotate:\s*180deg/);
  });

  it("fades the edge where columns are cut off, solid at that edge", async () => {
    const { container } = renderHoldings("ltr");
    expect(await edgeFadeSides(fade(container)!)).toEqual({
      ltr: { edge: "right", solid: "right" },
      rtl: { edge: "left", solid: "left" },
    });
  });
});
