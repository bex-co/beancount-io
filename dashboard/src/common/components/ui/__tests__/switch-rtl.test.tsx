import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { Switch } from "../switch";

/**
 * In Persian (`dir="rtl"`) the thumb starts at the track's right end, and the
 * checked state still moved it 20px further right, out of the track (w5/1302).
 * This compiles the classes the rendered thumb carries and resolves, for each
 * direction and state, which translate rule wins: the rules share one
 * specificity, so the last one in the sheet that matches applies.
 */
type Dir = "ltr" | "rtl";
type State = "checked" | "unchecked";

let moves: { className: string; dir?: Dir; state?: State; steps: number }[] =
  [];

beforeAll(async () => {
  const root = document.body.appendChild(document.createElement("div"));
  root.setAttribute("dir", "rtl");
  render(<Switch checked aria-label="Private ledger" />, { container: root });
  const thumb = screen
    .getByRole("switch", { name: "Private ledger" })
    .querySelector('[data-slot="switch-thumb"]')!;
  expect(thumb).toHaveAttribute("data-state", "checked");
  const classes = thumb.getAttribute("class")!.split(/\s+/).filter(Boolean);

  // Map order is sheet order.
  moves = [...parseRules(await compileAppCss(classes))]
    .filter(([className]) => classes.includes(className))
    .flatMap(([className, body]) => {
      const steps = body.match(
        /--tw-translate-x:\s*calc\(var\(--spacing\) \* (-?\d+)\)/,
      );
      if (!steps) return [];
      // A direction variant must not raise specificity, or sheet order
      // stops deciding between it and the plain state rule.
      if (/:dir\(/.test(body)) expect(body).toMatch(/&:where\(:dir\(/);
      return [
        {
          className,
          dir: body.match(/:dir\((ltr|rtl)\)/)?.[1] as Dir | undefined,
          state: body.match(/\[data-state="(checked|unchecked)"\]/)?.[1] as
            | State
            | undefined,
          steps: Number(steps[1]),
        },
      ];
    });
});

/** Spacing steps the winning rule moves the thumb along the x axis. */
function resolvedSteps(dir: Dir, state: State) {
  const matching = moves.filter(
    (move) => (move.dir ?? dir) === dir && (move.state ?? state) === state,
  );
  return matching.at(-1)?.steps;
}

describe("Switch thumb in each reading direction", () => {
  it("keeps English as it was: off at the left end, on 20px right", () => {
    expect(resolvedSteps("ltr", "unchecked")).toBe(0);
    expect(resolvedSteps("ltr", "checked")).toBe(5);
  });

  it("mirrors it in Persian: off at the right end, on 20px left", () => {
    expect(resolvedSteps("rtl", "unchecked")).toBe(0);
    expect(resolvedSteps("rtl", "checked")).toBe(-5);
  });

  it("puts the right-to-left on rule after the left-to-right one", () => {
    const at = (className: string) =>
      moves.findIndex((move) => move.className === className);
    expect(at("data-[state=checked]:translate-x-5")).toBeGreaterThanOrEqual(0);
    expect(at("rtl:data-[state=checked]:-translate-x-5")).toBeGreaterThan(
      at("data-[state=checked]:translate-x-5"),
    );
  });
});
