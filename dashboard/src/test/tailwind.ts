import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { compile } from "tailwindcss";

/**
 * Compile class names against the app's own stylesheet, so its custom
 * variants and utilities (`dark`, `forced-selected`) resolve as they do in the
 * build. For tests that assert on the CSS a component's classes emit, which a
 * class-name check alone cannot show.
 */
export async function compileAppCss(classes: string[]): Promise<string> {
  const compiler = await compileAppStylesheet();
  return compiler.build([...new Set(classes)]);
}

/** Tailwind's compiler for src/style.css, as the build's plugin loads it. */
export function compileAppStylesheet() {
  const require = createRequire(`${process.cwd()}/`);
  const path = resolve("src/style.css");
  return compile(readFileSync(path, "utf8"), {
    base: dirname(path),
    loadStylesheet: async (id, base) => {
      // tw-animate-css exposes a CSS-only `style` export, not a Node main.
      const imported =
        id === "tw-animate-css"
          ? resolve("node_modules/tw-animate-css/dist/tw-animate.css")
          : id.startsWith(".")
            ? resolve(base, id)
            : require.resolve(
                id === "tailwindcss" ? "tailwindcss/index.css" : id,
                { paths: [base] },
              );
      return {
        path: imported,
        base: dirname(imported),
        content: readFileSync(imported, "utf8"),
      };
    },
  });
}

/**
 * Split a Tailwind sheet into `class name -> rule body`. `compiler.build` is
 * incremental and returns the accumulated sheet, so compile every class in
 * one pass and look them up here.
 */
export function parseRules(css: string): Map<string, string> {
  const rules = new Map<string, string>();
  const selector = /\.((?:[^\s{},\\]|\\.)+)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = selector.exec(css)) !== null) {
    let depth = 1;
    let i = selector.lastIndex;
    for (; i < css.length && depth > 0; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
    }
    rules.set(
      match[1].replace(/\\/g, ""),
      css.slice(selector.lastIndex, i - 1),
    );
  }
  return rules;
}

/**
 * Resolve the rotate and horizontal scale of a rendered Lucide chevron.
 * jsdom does not apply Tailwind's nested direction and open-state selectors.
 */
export async function chevronDirections(icon: Element) {
  const rules = parseRules(await compileAppCss([...icon.classList]));
  const open = icon.closest("details")?.hasAttribute("open");
  const intrinsicRotation = icon.classList.contains("lucide-chevron-left")
    ? 180
    : 0;
  const points = ["right", "down", "left", "up"];
  const direction = (dir: "ltr" | "rtl") => {
    let rotation = 0;
    let flip = 0;
    for (const [name, body] of rules) {
      if (!icon.classList.contains(name)) continue;
      if (body.includes(":dir(rtl)") && dir !== "rtl") continue;
      if (body.includes("[open]") && !open) continue;
      const degrees = /\brotate:\s*(-?\d+)deg/.exec(body)?.[1];
      if (degrees !== undefined) rotation = Number(degrees);
      if (/--tw-scale-x:[^;]*\* -1/.test(body)) flip = 180;
    }
    return points[((intrinsicRotation + rotation + flip + 360) % 360) / 90];
  };
  return { ltr: direction("ltr"), rtl: direction("rtl") };
}

type Side = "left" | "right";

/**
 * Which side an edge fade sits on, and which side its gradient starts from
 * (its `from-` colour, the solid one), on a narrow screen left-to-right and
 * right-to-left, from the CSS its classes compile to. jsdom has no layout.
 * Rules apply in the order the sheet lists them, which `parseRules` keeps;
 * those under a media query (`sm:hidden`) are left out.
 */
export async function edgeFadeSides(
  element: Element,
): Promise<Record<"ltr" | "rtl", { edge?: Side; solid?: Side }>> {
  const classes = new Set(element.classList);
  const rules = parseRules(await compileAppCss([...classes]));
  const sides = (dir: "ltr" | "rtl") => {
    const end: Side = dir === "rtl" ? "left" : "right";
    const start: Side = dir === "rtl" ? "right" : "left";
    let edge: Side | undefined;
    let solid: Side | undefined;
    for (const [name, body] of rules) {
      if (!classes.has(name) || body.includes("@media")) continue;
      const only = /:dir\((ltr|rtl)\)/.exec(body)?.[1];
      if (only && only !== dir) continue;
      for (const [, property, value] of body.matchAll(
        /([a-z-]+):\s*([^;]+);/g,
      )) {
        if (property === "inset-inline-end") edge = end;
        else if (property === "inset-inline-start") edge = start;
        else if (property === "left" || property === "right") edge = property;
        else if (property === "--tw-gradient-position") {
          const to = /^to (left|right)\b/.exec(value.trim())?.[1];
          if (to) solid = to === "left" ? "right" : "left";
        }
      }
    }
    return { edge, solid };
  };
  return { ltr: sides("ltr"), rtl: sides("rtl") };
}
