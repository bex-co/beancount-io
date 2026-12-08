import assert from "node:assert/strict";

const longType = "qa-20261206-ev2-moving-house-to-a-new-city";
const events = [
  ["2026-09-08", "location", "Berlin"],
  ["2026-09-07", "employer", "New office on the east side"],
  ["2026-09-06", "Hauptwohnsitzwechsel", "Montréal"],
  ["2026-09-05", "employer-health-insurance", "Updated employee benefits"],
  [
    "2026-09-04",
    longType,
    "https://example.com/relocation/new-office/commuting-and-moving-instructions",
  ],
  ["2026-09-03", "location", "Marseille"],
  ["2026-09-02", " ", "Event with a single space as its type"],
  ["2026-09-01", "", "Event with an empty type"],
  ["2026-08-31", "location", "Amsterdam"],
].map(([date, type, description]) => ({
  __typename: "Event",
  date,
  type,
  description,
}));

async function measure(table) {
  return table.evaluate((element) => {
    function lineCount(node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = Array.from(range.getClientRects(), (rect) =>
        Math.round(rect.top),
      );
      return new Set(tops).size;
    }

    return {
      columns: Array.from(
        element.tHead.rows[0].cells,
        (cell) => cell.getBoundingClientRect().width,
      ),
      rows: Array.from(element.tBodies[0].rows, (row) => ({
        dateLines: lineCount(row.cells[0]),
        typeLines: lineCount(row.cells[1].querySelector('[data-slot="badge"]')),
      })),
      tableWidth: element.getBoundingClientRect().width,
      scrollerWidth: element.parentElement.clientWidth,
      pageWidth: document.documentElement.scrollWidth,
    };
  });
}

function assertDatesAndWidth(
  { rows, tableWidth, scrollerWidth, pageWidth },
  width,
) {
  assert.equal(rows.length, 9);
  assert.ok(
    rows.every((row) => row.dateLines === 1),
    "Dates must fit on one line",
  );
  assert.ok(
    tableWidth <= scrollerWidth + 1,
    "The Events table must fit its container",
  );
  assert.ok(pageWidth <= width, "The Events page must fit its viewport");
}

/**
 * Run with an existing Playwright page and the public example Events URL.
 * The first read uses the real example. The long and empty types are supplied
 * by a synthetic GraphQL response, so this check needs no ledger writes.
 */
export default async function eventsTableLayout(page, { url }) {
  const eventsUrl = new URL(url);
  eventsUrl.searchParams.set("lang", "en");
  const table = page.getByRole("table", { name: "Events", exact: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eventsUrl.href);
  await table.getByRole("row").last().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const publicLayout = await measure(table);
  assertDatesAndWidth(publicLayout, 390);
  assert.ok(publicLayout.rows.every((row) => row.typeLines === 1));

  const mockEvents = async (route) => {
    const request = route.request();
    if (
      request.method() === "POST" &&
      request.headers()["content-type"]?.includes("application/json") &&
      request.postDataJSON()?.operationName === "GetLedgerEvents"
    ) {
      await route.fulfill({ json: { data: { getLedgerEvents: events } } });
    } else {
      await route.fallback();
    }
  };

  const results = [];
  await page.route("**/*", mockEvents);
  try {
    for (const [width, height] of [
      [1440, 1000],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(eventsUrl.href);
      const longRow = table.getByRole("row", { name: new RegExp(longType) });
      await longRow.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const layout = await measure(table);
      assertDatesAndWidth(layout, width);
      const [dateWidth, typeWidth, descriptionWidth] = layout.columns;
      assert.ok(
        dateWidth >= 96 && typeWidth >= 64 && descriptionWidth >= 150,
        `Events columns at ${width}px: ${JSON.stringify(layout.columns)}`,
      );
      if (width === 390) {
        assert.ok(
          typeWidth <= 112,
          "The type must leave room for the description",
        );
        const longRowIndex = events.findIndex(
          (event) => event.type === longType,
        );
        assert.ok(
          layout.rows[longRowIndex].typeLines > 1,
          "The long type must wrap on mobile",
        );
      }

      const emptyType = table
        .getByRole("row", { name: /Event with an empty type/ })
        .getByRole("cell")
        .nth(1);
      const blankType = table
        .getByRole("row", { name: /Event with a single space as its type/ })
        .getByRole("cell")
        .nth(1);
      assert.equal(await emptyType.textContent(), "(no type)");
      assert.equal(await blankType.textContent(), '"\\u0020"');
      await page
        .getByRole("button", { name: "All Types", exact: true })
        .click();
      await page
        .getByRole("menuitem", { name: "(no type)", exact: true })
        .click();
      await emptyType.waitFor();
      assert.equal(await table.getByRole("row").count(), 2);
      assert.equal(await emptyType.textContent(), "(no type)");
      results.push({ width, ...layout });
    }

    eventsUrl.searchParams.set("lang", "de");
    await page.goto(eventsUrl.href);
    const germanTable = page.getByRole("table", {
      name: "Ereignisse",
      exact: true,
    });
    await germanTable
      .getByRole("cell", { name: "(kein Typ)", exact: true })
      .waitFor();
    await page.getByRole("button", { name: "Alle Typen", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "(kein Typ)", exact: true })
      .waitFor();
    await page.keyboard.press("Escape");
  } finally {
    await page.unroute("**/*", mockEvents);
  }

  return { publicLayout, results };
}
