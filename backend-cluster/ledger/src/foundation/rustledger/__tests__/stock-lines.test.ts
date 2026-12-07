import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import ts from "typescript";
import { withStockLines } from "../stock-lines";

/** Characters a pattern's `m` flag ended a line at, and U+0085, which it did not. */
const NOT_LINE_BREAKS = [
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
  ["U+0085", "\u0085"],
  ["a lone \\r", "\r"],
] as const;

describe("withStockLines (w31-routine/401)", () => {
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
    expect(pattern.source).toBe(
      String.raw`[\^$.][^\n]\^\$\.\\(?:[^\r\n]|\r(?=[^\n]))`,
    );
    expect(pattern.flags).toBe("gu");
    expect(withStockLines(pattern).source).toBe(pattern.source);
    expect(withStockLines(/^a.b/msu).source).toBe(String.raw`(?<![^\n])a.b`);
  });
});

describe("withStockLines on a pattern without the m flag (w31-routine/402)", () => {
  it.each(NOT_LINE_BREAKS)(
    "reads a trailing comment holding %s on the line",
    (_, char) => {
      const option = /^option "([^"]*)" "([^"]*)"[ \t]*(?:;.*)?$/u;
      expect(withStockLines(option).exec(`option "a" "b" ;${char}x`)?.[2]).toBe(
        "b",
      );
    },
  );

  it("keeps its anchors at the text's ends, and . off \\n", () => {
    const line = withStockLines(/^x.*$/u);
    expect(line.source).toBe(String.raw`^x(?:[^\r\n]|\r(?=[^\n]))*$`);
    expect(line.test("x\ny")).toBe(false);
    expect(line.test("y\nx")).toBe(false);
    expect(withStockLines(/^x.$/su).source).toBe("^x.$");
  });
});

describe("withStockLines on a lone \\r (w31-routine/403)", () => {
  it("reads one with more of its line after it on the line, as stock's comment does", () => {
    expect(withStockLines(/^x.*$/u).test("x ; a\rb")).toBe(true);
    expect(withStockLines(/^x(.*)$/mu).exec("x ; a\rb\n")?.[1]).toBe(" ; a\rb");
    expect(withStockLines(/\\(.)/u).exec("\\\rb")?.[1]).toBe("\r");
  });

  it("reads none that ends its line, before a \\n or at the text's end", () => {
    const line = withStockLines(/^x(.*)$/u);
    expect(line.test("x ; a\r")).toBe(false);
    expect(withStockLines(/^x.*$/u).test("x ; a\r\n")).toBe(false);
    expect(withStockLines(/^x(.*)/u).exec("x ; a\r\nb")?.[1]).toBe(" ; a");
    expect(withStockLines(/^x(.*)/u).exec("x ; a\r\r\nb")?.[1]).toBe(" ; a\r");
  });
});

/**
 * Every pattern under `src` written with the `m` flag reads stock's lines: it
 * is handed to {@link withStockLines}, so no scanner starts a line inside a
 * comment again. So is every one with a `.` the `s` flag does not cover, so
 * none stops `.` at U+2028 or U+2029 (w31-routine/402). A pattern built from strings
 * is read with the constants it names, in its file or imported from another;
 * a function's parameter is read as nothing. `shared/` reads paths, never
 * ledger text or an engine message.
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
  const modules = new Map(
    sources(src).map((file) => {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      const constants = new Map<string, ts.Expression>();
      const imports = new Map<string, { from: string; name: string }>();
      for (const statement of source.statements) {
        if (ts.isVariableStatement(statement)) {
          for (const { name, initializer } of statement.declarationList
            .declarations) {
            if (ts.isIdentifier(name) && initializer !== undefined) {
              constants.set(name.text, initializer);
            }
          }
        } else if (
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteral(statement.moduleSpecifier)
        ) {
          const specifier = statement.moduleSpecifier.text;
          const from = specifier.startsWith("@/")
            ? join(src, specifier.slice(2))
            : join(dirname(file), specifier);
          const bindings = statement.importClause?.namedBindings;
          if (bindings !== undefined && ts.isNamedImports(bindings)) {
            for (const element of bindings.elements) {
              imports.set(element.name.text, {
                from,
                name: (element.propertyName ?? element.name).text,
              });
            }
          }
        }
      }
      return [file, { source, constants, imports }];
    }),
  );

  /** The pattern text `node` spells, its constants read; what it cannot read is left out. */
  const patternText = (file: string, node: ts.Expression): string => {
    const { source, constants, imports } = modules.get(file)!;
    const read = (expression: ts.Expression) => patternText(file, expression);
    if (ts.isParenthesizedExpression(node)) return read(node.expression);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return node.text;
    }
    if (
      ts.isTaggedTemplateExpression(node) &&
      node.tag.getText(source) === "String.raw"
    ) {
      const { template } = node;
      return ts.isNoSubstitutionTemplateLiteral(template)
        ? (template.rawText ?? template.text)
        : (template.head.rawText ?? template.head.text) +
            template.templateSpans
              .map(
                (span) =>
                  read(span.expression) +
                  (span.literal.rawText ?? span.literal.text),
              )
              .join("");
    }
    if (ts.isTemplateExpression(node)) {
      return (
        node.head.text +
        node.templateSpans
          .map((span) => read(span.expression) + span.literal.text)
          .join("")
      );
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      return read(node.left) + read(node.right);
    }
    // An array's parts, as `.join("|")` puts them together.
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements
        .map((element) =>
          read(ts.isSpreadElement(element) ? element.expression : element),
        )
        .join("|");
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "join"
    ) {
      return read(node.expression.expression);
    }
    if (ts.isIdentifier(node)) {
      const constant = constants.get(node.text);
      if (constant !== undefined) return read(constant);
      const imported = imports.get(node.text);
      const from = [`${imported?.from}.ts`, `${imported?.from}/index.ts`].find(
        (path) => modules.has(path),
      );
      const value =
        from === undefined
          ? undefined
          : modules.get(from)!.constants.get(imported!.name);
      return value === undefined ? "" : patternText(from!, value);
    }
    return "";
  };
  /** Whether `pattern` holds a `.` that is not escaped or in a class. */
  const hasDot = (pattern: string) =>
    pattern.replace(/\\[^]|\[(?:\\[^]|[^\]\\])*\]/gu, "").includes(".");

  it("each take a pattern with the m flag, or a `.`, through withStockLines", () => {
    const bare: string[] = [];
    let wrapped = 0;
    for (const [file, { source }] of modules) {
      const readsLedgerText = !relative(src, file).startsWith(`shared${sep}`);
      const visit = (node: ts.Node) => {
        const [text, flags] = ts.isRegularExpressionLiteral(node)
          ? [
              node.text.slice(1, node.text.lastIndexOf("/")),
              node.text.slice(node.text.lastIndexOf("/") + 1),
            ]
          : ts.isNewExpression(node) &&
              node.expression.getText(source) === "RegExp"
            ? [
                node.arguments?.[0] === undefined
                  ? ""
                  : patternText(file, node.arguments[0]),
                node.arguments?.[1] !== undefined &&
                ts.isStringLiteralLike(node.arguments[1])
                  ? node.arguments[1].text
                  : "",
              ]
            : ["", ""];
        if (
          flags.includes("m") ||
          (readsLedgerText && !flags.includes("s") && hasDot(text))
        ) {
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
    expect(wrapped).toBeGreaterThan(120);
  });
});
