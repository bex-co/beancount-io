import assert from "node:assert/strict";

const nestedPath = "folder/twenty-character-name.bean";
const errors = [
  {
    __typename: "BeancountError",
    filename: "main.bean",
    lineno: 94,
    message: "Unknown plugin",
    hint: "Check the plugin name.",
  },
  {
    __typename: "BeancountError",
    filename: nestedPath,
    lineno: 96,
    message: "Included file not found: folder/twenty-character-missing.bean",
    hint: null,
  },
];

async function measure(table) {
  return table.evaluate((element) => {
    function lineCount(node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      return new Set(
        Array.from(range.getClientRects())
          .filter((rect) => rect.width > 0)
          .map((rect) => Math.round(rect.top)),
      ).size;
    }

    const frame = element.parentElement;
    return {
      frameWidth: frame.clientWidth,
      scrollWidth: frame.scrollWidth,
      pageWidth: document.documentElement.scrollWidth,
      rows: Array.from(element.tBodies[0].rows, (row) => {
        const [message, filename, line] = row.cells;
        const file = filename.querySelector("a, button");
        return {
          height: row.getBoundingClientRect().height,
          messageWidth: message.getBoundingClientRect().width,
          messageLines: lineCount(message.querySelector("p, span") ?? message),
          filename: file.textContent,
          fileLines: lineCount(file),
          lineLines: lineCount(line.querySelector("span")),
          lineIcon: line.querySelector("svg").getBoundingClientRect().width,
        };
      }),
    };
  });
}

/** Run with an existing Playwright page and the public example Errors URL. */
export default async function errorsTableLayout(page, { url }) {
  const errorsUrl = new URL(url);
  const pattern = "**/api-gateway/**";
  const mockErrors = async (route) => {
    const request = route.request();
    if (
      request.method() === "POST" &&
      request.headers()["content-type"]?.includes("application/json") &&
      request.postDataJSON()?.operationName === "GetLedgerErrors"
    ) {
      await route.fulfill({ json: { data: { getLedgerErrors: errors } } });
    } else {
      await route.fallback();
    }
  };

  const results = [];
  await page.route(pattern, mockErrors);
  try {
    for (const language of ["en", "de"]) {
      errorsUrl.searchParams.set("lang", language);
      for (const width of [320, 390, 430]) {
        await page.setViewportSize({
          width,
          height: width === 320 ? 640 : 844,
        });
        await page.goto(errorsUrl.href, { waitUntil: "domcontentloaded" });
        const table = page
          .getByRole("table")
          .filter({ hasText: errors[1].message });
        await table.waitFor();
        await page.evaluate(() => document.fonts.ready);

        const layout = await measure(table);
        const detail = `${language} ${width}px: ${JSON.stringify(layout)}`;
        assert.ok(layout.scrollWidth <= layout.frameWidth + 1, detail);
        assert.ok(layout.pageWidth <= width, detail);
        assert.equal(layout.rows.length, 2, detail);
        for (const row of layout.rows) {
          assert.ok(row.messageWidth >= 160, detail);
          assert.equal(row.lineLines, 1, detail);
          assert.equal(row.lineIcon, 16, detail);
        }
        const nested = layout.rows[1];
        assert.equal(nested.filename, nestedPath, detail);
        assert.ok(nested.fileLines > 1, detail);
        assert.ok(nested.messageLines >= 2 && nested.messageLines <= 6, detail);
        assert.ok(nested.height <= (width === 320 ? 200 : 160), detail);
        const link = table.getByRole("link", { name: nestedPath, exact: true });
        assert.equal(
          new URL(await link.getAttribute("href"), url).searchParams.get(
            "lineNumber",
          ),
          "96",
          detail,
        );
        results.push({ language, width, ...layout });
      }
    }
  } finally {
    await page.unroute(pattern, mockErrors);
  }
  return results;
}
