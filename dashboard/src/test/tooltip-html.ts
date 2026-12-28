/**
 * A chart tooltip's HTML as the page holds it: ECharts writes a formatter's
 * string with `innerHTML`, so a test reads the elements and text from here.
 */
export function tooltipHtml(html: string): HTMLDivElement {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
}
