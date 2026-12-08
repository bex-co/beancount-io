import { describe, expect, it } from "vitest";
import { resultRowsForClipboard } from "../result-clipboard";

describe("resultRowsForClipboard (w5/1444)", () => {
  it("writes one tab-separated line per row, empty cells kept", () => {
    const { text, html } = resultRowsForClipboard(
      ["account", "total", "n"],
      [
        ["Liabilities:AccountsPayable", "", "6"],
        ["Liabilities:US:Chase:Slate", "-2703.29 USD", "526"],
      ],
    );
    expect(text).toBe(
      "account\ttotal\tn\nLiabilities:AccountsPayable\t\t6\nLiabilities:US:Chase:Slate\t-2703.29 USD\t526",
    );
    expect(html).toBe(
      "<table><thead><tr><th>account</th><th>total</th><th>n</th></tr></thead><tbody><tr><td>Liabilities:AccountsPayable</td><td></td><td>6</td></tr><tr><td>Liabilities:US:Chase:Slate</td><td>-2703.29 USD</td><td>526</td></tr></tbody></table>",
    );
  });

  it("keeps a value with a tab, a line break or a leading quote in one cell", () => {
    const { text } = resultRowsForClipboard(null, [
      ["a\tb", "2016-01-01 open\n  Assets:Cash", '"quoted', 'say "hi"'],
    ]);
    // Spreadsheets read a field as quoted only when it starts with a quote.
    expect(text).toBe(
      '"a\tb"\t"2016-01-01 open\n  Assets:Cash"\t"""quoted"\tsay "hi"',
    );
  });

  it("escapes the HTML flavor and keeps a value's line breaks", () => {
    const { html } = resultRowsForClipboard(null, [
      ['<b>Tom & "Jerry"</b>', "line 1\nline 2"],
    ]);
    const cells = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelectorAll("td");
    expect(Array.from(cells, (cell) => cell.innerHTML)).toEqual([
      '&lt;b&gt;Tom &amp; "Jerry"&lt;/b&gt;',
      "line 1<br>line 2",
    ]);
    expect(html).not.toContain("<thead>");
  });
});
