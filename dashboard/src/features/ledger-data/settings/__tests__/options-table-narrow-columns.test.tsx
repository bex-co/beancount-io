import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { compileAppCss, edgeFadeSides, parseRules } from "@/test/tailwind";
import { OptionsTableSection } from "../options-table-section";

/**
 * Settings option values keep a usable share of a narrow screen (w4/1051).
 * The name column had an unconditional 300px width, so at 390px the value
 * column kept about 9px and "Example Beancount file" stood one character
 * per line. jsdom has no layout, so this runs the header's real classes
 * through the app's Tailwind and checks which widths apply below and above
 * the sm breakpoint; the geometry itself was measured in a real browser.
 */
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

/** Where a width utility's rule body applies: always, or under a query. */
function widthRule(body: string) {
  const media = /@media\s*\(([^)]*)\)/.exec(body)?.[1] ?? null;
  const value = /width:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? null;
  return { media, value };
}

const optionTableScroller = () =>
  screen.getByRole("table", { name: "Beancount Options" }).parentElement!;
const edgeFade = (container: HTMLElement) =>
  container.querySelector('[aria-hidden="true"].sm\\:hidden');

describe("Settings options table columns", () => {
  it("shares a narrow screen between names and values, keeping 300px names from sm up", async () => {
    render(
      <OptionsTableSection
        title="Beancount Options"
        description="Options"
        docUrl="https://beancount.github.io/docs/"
        entries={[
          { name: "title", value: "Example Beancount file" },
          { name: "operating_currency", value: ["USD"] },
        ]}
      />,
    );
    const header = screen.getByRole("columnheader", { name: "common.option" });
    const widthClasses = header.className
      .split(/\s+/)
      .filter((name) => /(^|:)w-/.test(name));
    const rules = parseRules(await compileAppCss(widthClasses));
    const applied = widthClasses.map((name) =>
      widthRule(rules.get(name) ?? ""),
    );

    // Below sm, the only width that applies is a share of the table, so the
    // values keep the rest.
    expect(applied.filter((rule) => rule.media === null)).toEqual([
      { media: null, value: "calc(2/5 * 100%)" },
    ]);
    // From sm, names get their fixed 300px column back.
    expect(applied.filter((rule) => rule.media !== null)).toEqual([
      { media: "width >= 40rem", value: "calc(var(--spacing) * 75)" },
    ]);

    // Every value is still shown whole.
    expect(screen.getByText("Example Beancount file")).toBeInTheDocument();
    expect(screen.getByText('["USD"]')).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: "Beancount Options" }),
    ).toBeInTheDocument();
  });

  it("fades the edge where values are cut off, solid at that edge", async () => {
    // Persian drew it on the left but solid toward the middle, so "Assets"
    // read as a faded "As" and a solid "sets" (w5/1303).
    const { container } = render(
      <OptionsTableSection
        title="Beancount Options"
        description="Options"
        docUrl="https://beancount.github.io/docs/"
        entries={[{ name: "name_assets", value: "Assets" }]}
      />,
    );
    const scroller = optionTableScroller();
    Object.defineProperty(scroller, "scrollWidth", { value: 448 });
    fireEvent.scroll(scroller);
    const fade = edgeFade(container)!;
    expect(fade).not.toBeNull();
    expect(await edgeFadeSides(fade)).toEqual({
      ltr: { edge: "right", solid: "right" },
      rtl: { edge: "left", solid: "left" },
    });
  });

  it.each(["ltr", "rtl"])(
    "only fades option values beyond the scroll edge (%s, w5/1540)",
    (direction) => {
      const { container } = render(
        <div dir={direction}>
          <OptionsTableSection
            title="Beancount Options"
            description="Options"
            docUrl="https://beancount.github.io/docs/"
            entries={[{ name: "name_assets", value: "Assets" }]}
          />
        </div>,
      );
      const scroller = optionTableScroller();
      let width = 448;
      Object.defineProperties(scroller, {
        scrollWidth: { value: 448 },
        clientWidth: { get: () => width },
      });
      fireEvent.scroll(scroller);
      expect(edgeFade(container)).toBeNull();

      width = 340;
      fireEvent.scroll(scroller);
      expect(edgeFade(container)).not.toBeNull();

      const sign = direction === "rtl" ? -1 : 1;
      scroller.scrollLeft = sign * 108;
      fireEvent.scroll(scroller);
      expect(edgeFade(container)).toBeNull();
      scroller.scrollLeft = sign * 54;
      fireEvent.scroll(scroller);
      expect(edgeFade(container)).not.toBeNull();
    },
  );
});
