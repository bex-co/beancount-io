/**
 * The `text/plain` Chrome writes when a reader selects all of `root` and
 * copies it, modeled from the markup because jsdom has no layout and no
 * `innerText`. Chrome separates table cells with a tab, puts a line break
 * before and after every block-level box, and leaves `select-none` content
 * out. An element is block-level when its own display is (a `div`, or a
 * `block`, `flex` or `grid` class) or when its parent is a flex or grid
 * container, which makes every child a block, even a `span` or an
 * `inline-flex` link (w3-routine/676). Display comes from the tag and the element's
 * unprefixed Tailwind display class; responsive variants are not modeled.
 */
export function copiedPlainText(root: Element): string {
  let text = "";
  const end = (separator: "\t" | "\n") => {
    text = text.replace(/ $/, "");
    if (text && !text.endsWith("\n")) text += separator;
  };

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const data = (node.textContent ?? "").replace(/\s+/g, " ");
      text += data === " " && /(^|\s)$/.test(text) ? "" : data;
      return;
    }
    if (!(node instanceof Element) || node.tagName.toLowerCase() === "svg") {
      return;
    }
    if (displayOf(node) === "none" || node.classList.contains("select-none")) {
      return;
    }
    const isCell = node.tagName === "TD" || node.tagName === "TH";
    const isLine =
      !isCell && (node.tagName === "TR" || isBlockLevel(node, root));
    if (isCell && node.previousElementSibling) end("\t");
    if (isLine) end("\n");
    node.childNodes.forEach(visit);
    if (isLine) end("\n");
  };

  visit(root);
  return text.replace(/[ \n]+$/, "");
}

const DISPLAY_CLASSES = new Set([
  "block",
  "inline",
  "inline-block",
  "flex",
  "inline-flex",
  "grid",
  "inline-grid",
  "flow-root",
  "contents",
  "hidden",
]);
const BLOCK_TAGS = new Set([
  "DIV",
  "P",
  "UL",
  "OL",
  "LI",
  "SECTION",
  "HEADER",
  "FOOTER",
  "NAV",
  "TABLE",
  "FORM",
]);

function displayOf(element: Element): string {
  const own = Array.from(element.classList).find((name) =>
    DISPLAY_CLASSES.has(name),
  );
  if (own) return own === "hidden" ? "none" : own;
  if (BLOCK_TAGS.has(element.tagName)) return "block";
  if (element.tagName === "BUTTON") return "inline-block";
  return "inline";
}

function isBlockLevel(element: Element, root: Element): boolean {
  const parent = element === root ? null : element.parentElement;
  if (parent && /^(inline-)?(flex|grid)$/.test(displayOf(parent))) return true;
  const display = displayOf(element);
  return display !== "contents" && !display.startsWith("inline");
}
