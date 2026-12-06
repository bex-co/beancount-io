import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { withStockLines } from "../stock-lines";

/** Characters a pattern's `m` flag ended a line at, and U+0085, which it did not. */
const NOT_LINE_BREAKS = [
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
  ["U+0085", "\u0085"],
  ["a lone \\r", "\r"],
] as const;

describe("withStockLines (w31/401)", () => {
  it.each(NOT_LINE_BREAKS)("starts no line after %s", (_, char) => {
    const include = withStockLines(/^include "([^"]*)"/gmu);
    expect([...`; note${char}include "old.bean"\n`.matchAll(include)]).toEqual(
      [],
    );
  });

  it("starts a line at the text's start and after each \\n, a CRLF's too", () => {
    const include = withStockLines(/^include "([^"]*)"/gmu);
    const text = 'include "a.bean"\r\ninclude "b.bean"\ninclude "c.bean"';
    expect([...text.matchAll(include)].map((match) => match[1])).toEqual([
      "a.bean",
      "b.bean",
      "c.bean",
    ]);
  });

  it.each(NOT_LINE_BREAKS.slice(0, 3))(
    "ends no line at %s, and . reads it on the line",
    (_, char) => {
      expect(withStockLines(/^x$/mu).test(`x${char}`)).toBe(false);
      expect(withStockLines(/^x .*$/mu).exec(`x ;${char}y\n`)?.[0]).toBe(
        `x ;${char}y`,
      );
    },
  );

  it("ends a line before \\n, a \\r and the text's end, as the flag did", () => {
    const line = withStockLines(/^x$/gmu);
    expect("x\nx\r\nx\rx".match(line)).toEqual(["x", "x", "x"]);
    expect(withStockLines(/^x(.*)$/mu).exec("x ; a\r\n")?.[1]).toBe(" ; a");
  });

  it("keeps escapes and character classes as written", () => {
    const pattern = withStockLines(/[\^$.][^\n]\^\$\.\\./gmu);
    expect(pattern.source).toBe(String.raw`[\^$.][^\n]\^\$\.\\[^\r\n]`);
    expect(pattern.flags).toBe("gu");
    expect(withStockLines(pattern).source).toBe(pattern.source);
    expect(withStockLines(/^a.b/msu).source).toBe(String.raw`(?<![^\n])a.b`);
  });
});

/**
 * Every pattern under `src` written with the `m` flag reads stock's lines: it
 * is handed to {@link withStockLines}, so no scanner starts a line inside a
 * comment again.
 */
describe("the ledger's line scanners", () => {
  const src = join(__dirname, "../../..");
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        return name === "__tests__" ? [] : sources(path);
      }
      return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
    });

  it("each take an m-flag pattern through withStockLines", () => {
    const bare: string[] = [];
    let wrapped = 0;
    for (const file of sources(src)) {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      const visit = (node: ts.Node) => {
        const flags = ts.isRegularExpressionLiteral(node)
          ? node.text.slice(node.text.lastIndexOf("/") + 1)
          : ts.isNewExpression(node) &&
              node.expression.getText(source) === "RegExp" &&
              node.arguments?.[1] !== undefined &&
              ts.isStringLiteralLike(node.arguments[1])
            ? node.arguments[1].text
            : "";
        if (flags.includes("m")) {
          const { parent } = node;
          if (
            ts.isCallExpression(parent) &&
            parent.expression.getText(source) === "withStockLines"
          ) {
            wrapped += 1;
          } else {
            const { line } = source.getLineAndCharacterOfPosition(
              node.getStart(source),
            );
            bare.push(`${relative(src, file)}:${line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      ts.forEachChild(source, visit);
    }
    expect(bare).toEqual([]);
    expect(wrapped).toBeGreaterThan(40);
  });
});
