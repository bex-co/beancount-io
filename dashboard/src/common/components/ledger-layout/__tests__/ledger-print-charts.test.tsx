import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReactEChartsClient } from "@/common/components/react-echarts/client";
import { AccountName } from "@/common/components/account-name";

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));

// The file is one `@media print` block of flat rules. Read it as text:
// jsdom's CSSOM drops `!important` from `position` declarations.
const printRules = (() => {
  const style = readFileSync(resolve(process.cwd(), "src/style.css"), "utf8");
  const lightPalette = /@utility light-theme-colors\s*\{([^{}]*)\}/.exec(style);
  const source = readFileSync(
    resolve(
      process.cwd(),
      "src/common/components/ledger-layout/ledger-print.css",
    ),
    "utf8",
  )
    .replace("@apply light-theme-colors;", lightPalette?.[1] ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const block = /^\s*@media print\s*\{([\s\S]*)\}\s*$/.exec(source);
  expect(block).not.toBeNull();
  return Array.from(block![1].matchAll(/([^{}]+)\{([^{}]*)\}/g), (rule) => ({
    selector: rule[1].trim(),
    declarations: rule[2]
      .split(";")
      .filter((declaration) => declaration.trim())
      .map((declaration) => {
        const [property, value] = declaration.split(/:(.*)/s, 2);
        return {
          property: property.trim(),
          value: value.replace("!important", "").trim(),
          important: value.includes("!important"),
        };
      }),
  }));
})();

/**
 * The value a browser prints for `property`. jsdom's getComputedStyle lets
 * an inline style beat every sheet rule, `!important` included, and ECharts
 * writes its sizes inline, so resolve the order here: an important print
 * declaration, then the inline style, then a normal print declaration (the
 * last matching rule wins within each).
 */
function printed(element: HTMLElement, property: string) {
  const declared = printRules
    .filter((rule) => element.matches(rule.selector))
    .flatMap((rule) => rule.declarations)
    .filter((declaration) => declaration.property === property);
  return (
    declared.findLast((declaration) => declaration.important)?.value ||
    element.style.getPropertyValue(property) ||
    declared.at(-1)?.value ||
    ""
  );
}

// jsdom has no 2D canvas. ZRender only needs calls to land somewhere and
// text to measure; its DOM (the sized wrapper and canvases) is what we test.
function fakeContext(canvas: HTMLCanvasElement) {
  const state: Record<PropertyKey, unknown> = { canvas };
  return new Proxy(state, {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === "measureText"
          ? (text: string) => ({ width: text.length * 6 })
          : () => ({ addColorStop() {} }),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  });
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    function (this: HTMLCanvasElement) {
      return fakeContext(this) as unknown as CanvasRenderingContext2D;
    },
  );
  // The width the Trial Balance treemap had on a 1440px screen.
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1094);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(250);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("prints complete entry text and joins the parts of register account names", () => {
  const { getByText } = render(
    <main data-ledger-layout>
      <table className="journal">
        <tbody>
          <tr>
            <td className="sm:truncate">Recorded brokerage contribution</td>
            <td>
              <AccountName account="Liabilities:US:Chase:Slate" />
            </td>
          </tr>
        </tbody>
      </table>
    </main>,
  );
  const narration = getByText("Recorded brokerage contribution");
  const path = getByText("Liabilities:US:Chase");
  const leaf = getByText("Slate");
  for (const element of [narration, path, leaf.parentElement!]) {
    expect(printed(element, "white-space")).toBe("normal");
    expect(printed(element, "text-overflow")).toBe("clip");
  }
  expect(printed(path.parentElement!, "display")).toBe("inline");
});

it("uses light colors for a dark ledger's print canvas", () => {
  const page = document.implementation.createHTMLDocument();
  page.documentElement.className = "dark";
  page.body.innerHTML = '<main data-ledger-layout=""></main>';

  expect(printed(page.documentElement, "color-scheme")).toBe("light");
  expect(printed(page.documentElement, "--background")).toBe("oklch(1 0 0)");
  expect(printed(page.documentElement, "--foreground")).toBe(
    "oklch(0.21 0.016 130)",
  );
});

it("prints a chart fitted to its box instead of at its screen width", () => {
  const { container } = render(
    <div data-ledger-layout="">
      <ReactEChartsClient
        option={{
          tooltip: {},
          xAxis: { type: "category", data: ["Jan", "Feb", "Mar"] },
          yAxis: { type: "value" },
          series: [{ type: "bar", data: [4, 7, 5] }],
        }}
        style={{ height: "250px", width: "100%" }}
      />
    </div>,
  );

  const chart = container.querySelector<HTMLElement>("[_echarts_instance_]")!;
  const [surface, tooltip] = Array.from(chart.children) as HTMLElement[];
  const canvases = Array.from(surface.querySelectorAll("canvas"));
  // On screen ECharts fixes the drawing surface at the measured width.
  expect(surface.style.width).toBe("1094px");
  expect(canvases.length).toBeGreaterThan(0);
  expect(canvases[0].style.width).toBe("1094px");
  expect(tooltip).toBeDefined();

  // On paper the surface takes its box's width; a pixel width would also
  // widen a content-sized grid track and shrink the whole printout.
  expect(printed(surface, "width")).toBe("auto");
  expect(printed(surface, "height")).toBe("auto");
  expect(printed(chart, "height")).toBe("auto");
  for (const canvas of canvases) {
    expect(printed(canvas, "max-width")).toBe("100%");
    expect(printed(canvas, "height")).toBe("auto");
  }
  // The base layer joins the flow to give the surface its height.
  expect(printed(canvases[0], "position")).toBe("static");
  expect(printed(tooltip, "display")).toBe("none");
});
