import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { expect, it } from "vitest";

const sourceRoot = join(__dirname, "..");
const pixelTextSize = /\btext-\[(\d+(?:\.\d+)?|\.\d+)px\]/g;

it("lets the browser scale text with its default font size", () => {
  const violations = readdirSync(sourceRoot, { recursive: true })
    .filter((path) => {
      const directories = path.split(sep).slice(0, -1);
      return (
        /\.(?:[cm]?[jt]sx?|css)$/.test(path) &&
        !/\.(?:spec|test)\.[jt]sx?$/.test(path) &&
        directories[0] !== "test" &&
        !directories.includes("__tests__")
      );
    })
    .flatMap((path) =>
      readFileSync(join(sourceRoot, path), "utf8")
        .split("\n")
        .flatMap((line, index) =>
          [...line.matchAll(pixelTextSize)]
            // Zero hides the Amount spacer on narrow screens.
            .filter((match) => Number(match[1]) !== 0)
            .map((match) => `${path}:${index + 1} ${match[0]}`),
        ),
    )
    .sort();

  expect(
    violations,
    "Use rem units so text follows the browser setting",
  ).toEqual([]);
});
