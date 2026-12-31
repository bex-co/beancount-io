import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";

vi.mock("@/common/components/code-block", () => ({
  CodeBlock: ({
    code,
    language,
    inline,
  }: {
    code: string;
    language?: string;
    inline?: boolean;
  }) => (
    <span
      data-testid="code-block"
      data-language={language}
      data-inline={inline}
    >
      {code}
    </span>
  ),
}));

vi.mock("lucide-react", () => ({
  ExternalLink: () => <span data-testid="external-link-icon" />,
}));

import { MarkdownRenderer } from "../markdown-renderer";

describe("MarkdownRenderer", () => {
  it("renders plain text", () => {
    render(<MarkdownRenderer content="Hello world" />);
    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("renders headings", () => {
    render(
      <MarkdownRenderer
        content={`# Heading 1\n\n## Heading 2\n\n### Heading 3`}
      />,
    );
    expect(screen.getByText("Heading 1")).toBeInTheDocument();
    expect(screen.getByText("Heading 2")).toBeInTheDocument();
    expect(screen.getByText("Heading 3")).toBeInTheDocument();
  });

  it("nests embedded headings without changing standalone Markdown", () => {
    const { rerender } = render(
      <MarkdownRenderer
        content={"# Ledger\n\n## Purchases\n\n###### Detail"}
        headingOffset={1}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Ledger" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Purchases" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 6, name: "Detail" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    rerender(<MarkdownRenderer content="# Ledger" />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Ledger" }),
    ).toBeInTheDocument();
  });

  it("keeps every authored heading level for the embedded document's styles", () => {
    const content = Array.from(
      { length: 6 },
      (_, index) => `${"#".repeat(index + 1)} Section ${index + 1}\n\nBody`,
    ).join("\n\n");
    const { rerender } = render(
      <MarkdownRenderer content={content} headingOffset={1} />,
    );
    expect(
      screen
        .getAllByRole("heading")
        .map((heading) => [
          heading.tagName,
          heading.getAttribute("data-markdown-heading-level"),
        ]),
    ).toEqual([
      ["H2", "1"],
      ["H3", "2"],
      ["H4", "3"],
      ["H5", "4"],
      ["H6", "5"],
      ["H6", "6"],
    ]);
    expect(screen.getAllByText("Body")[0]).not.toHaveAttribute(
      "data-markdown-heading-level",
    );

    rerender(<MarkdownRenderer content={content} />);
    expect(screen.getByRole("heading", { level: 6 })).not.toHaveAttribute(
      "data-markdown-heading-level",
    );
  });

  it("renders links with external icon for http links", () => {
    render(<MarkdownRenderer content="[Example](https://example.com)" />);
    const link = screen.getByText("Example");
    expect(link).toBeInTheDocument();
    expect(link.closest("a")).toHaveAttribute("href", "https://example.com");
    expect(link.closest("a")).toHaveAttribute("target", "_blank");
    expect(screen.getByTestId("external-link-icon")).toBeInTheDocument();
  });

  // The browser reads every one of these as an address on another site.
  describe.each([
    ["chat", undefined],
    ["a README", { ledgerId: "qa/books", path: "README.md" }],
  ])("links in %s", (_, source) => {
    it.each([
      "[Example](https://example.com)",
      "[Example](http://example.com)",
      "[Example](//example.com)",
      "[Example][1]\n\n[1]: //example.com",
      '<a href="//example.com">Example</a>',
      '<a href="/\\example.com">Example</a>',
      '<a href="/&#9;/example.com">Example</a>',
    ])("opens %s as an external link", (content) => {
      render(<MarkdownRenderer content={content} source={source} />);
      const link = screen.getByRole("link", { name: "Example" });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).toContainElement(screen.getByTestId("external-link-icon"));
    });

    it.each([
      "[Example](/ledger/a/b)",
      "[Example](#x)",
      "[Example](?view=list)",
      "[Example](mailto:qa@example.com)",
      "[Example](http-notes.md)",
      '<a href="//">Example</a>',
    ])("keeps %s an ordinary link", (content) => {
      render(<MarkdownRenderer content={content} source={source} />);
      const link = screen.getByRole("link", { name: "Example" });
      expect(link).not.toHaveAttribute("target");
      expect(link).not.toHaveAttribute("rel");
      expect(screen.queryByTestId("external-link-icon")).toBeNull();
    });
  });

  it.each([
    [
      "![Chart](https://example.com/chart.png)",
      "Chart",
      "https://example.com/chart.png",
    ],
    [
      '<img src="https://example.com/photo.png">',
      "example.com",
      "https://example.com/photo.png",
    ],
    [
      '<picture><source srcset="https://example.com/large.png"><img src="https://example.com/small.png" alt="Photo"></picture>',
      "Photo",
      "https://example.com/small.png",
    ],
    [
      "![](//example.com/photo.png)",
      "example.com",
      "https://example.com/photo.png",
    ],
  ])(
    "renders a chat image reference as an explicit external link",
    (content, label, href) => {
      const { container } = render(<MarkdownRenderer content={content} />);
      const link = screen.getByRole("link", { name: label });
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(container.querySelector("img, picture, source")).toBeNull();
    },
  );

  it("uses a linked image's alt text as the label of the existing link", () => {
    const { container } = render(
      <MarkdownRenderer content="[![Chart](https://example.com/chart.png)](https://example.com/report)" />,
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Chart" })).toHaveAttribute(
      "href",
      "https://example.com/report",
    );
    expect(container.querySelector("img, a a")).toBeNull();
  });

  it("keeps image references inert as the text grows", () => {
    const text = "See the chart below.";
    const { container, rerender } = render(<MarkdownRenderer content={text} />);
    for (const part of [
      "\n\n![Chart](",
      "\n\n![Chart](https://example.com/chart.png)",
    ]) {
      const content = text + part;
      rerender(<MarkdownRenderer content={content} />);
      expect(container.querySelector("img, picture, source")).toBeNull();
      expect(
        renderToString(<MarkdownRenderer content={content} />),
      ).not.toMatch(/<img\b|as="image"/u);
    }
    expect(screen.getByRole("link", { name: "Chart" })).toBeInTheDocument();
  });

  it("renders tables", () => {
    const tableMarkdown = `| Col A | Col B |
| --- | --- |
| A1 | B1 |`;
    render(<MarkdownRenderer content={tableMarkdown} />);
    expect(screen.getByText("Col A")).toBeInTheDocument();
    expect(screen.getByText("A1")).toBeInTheDocument();
  });

  it("renders unordered lists", () => {
    render(<MarkdownRenderer content={`- Item 1\n- Item 2`} />);
    expect(screen.getByText("Item 1")).toBeInTheDocument();
    expect(screen.getByText("Item 2")).toBeInTheDocument();
  });

  it("renders blockquotes", () => {
    render(<MarkdownRenderer content="> This is a quote" />);
    expect(screen.getByText("This is a quote")).toBeInTheDocument();
  });

  it("lets each English README block choose its direction in an RTL page", () => {
    const content =
      "P1 This sentence ends with a period.\n\n- One list item\n\n> A quoted line.";
    const { container } = render(
      <div dir="rtl">
        <MarkdownRenderer
          content={content}
          source={{ ledgerId: "qa/books", path: "README.md" }}
        />
      </div>,
    );

    for (const tag of ["p", "ul", "li", "blockquote p"]) {
      expect(container.querySelector(tag)).toHaveAttribute("dir", "auto");
    }
    expect(container.firstElementChild).toHaveAttribute("dir", "rtl");
  });

  it("lets Arabic and Hebrew blocks choose their direction in an LTR chat reply", () => {
    const content = [
      "## دفتر حسابات الشركة",
      "هذه فقرة عربية، وتنتهي بنقطة.",
      "- בנד שני: 100 USD.",
      "| الحساب | الرقم |\n| --- | --- |\n| נכסים | 100 |",
      "<details><summary>مزيد من التفاصيل</summary>تفاصيل</details>",
    ].join("\n\n");
    const { container } = render(
      <div dir="ltr">
        <MarkdownRenderer content={content} />
      </div>,
    );

    for (const tag of ["h2", "p", "li", "th", "td", "summary"]) {
      expect(container.querySelector(tag)).toHaveAttribute("dir", "auto");
    }
    expect(container.firstElementChild).toHaveAttribute("dir", "ltr");
  });

  it("keeps authored directions on a paragraph and its enclosing section", () => {
    const content =
      '<p dir="rtl">Authored RTL.</p>\n\n<div dir="ltr"><p>فقرة عربية.</p></div>';
    render(<MarkdownRenderer content={content} />);

    expect(screen.getByText("Authored RTL.")).toHaveAttribute("dir", "rtl");
    const nested = screen.getByText("فقرة عربية.");
    expect(nested).not.toHaveAttribute("dir");
    expect(nested.parentElement).toHaveAttribute("dir", "ltr");
  });

  it("renders inline code via CodeBlock", () => {
    render(<MarkdownRenderer content="Use `npm install` to install" />);
    expect(screen.getByTestId("code-block")).toHaveTextContent("npm install");
  });

  it("applies custom className", () => {
    const { container } = render(
      <MarkdownRenderer content="Test" className="custom-class" />,
    );
    expect(container.firstChild).toHaveClass("custom-class");
  });

  it("has prose classes by default", () => {
    const { container } = render(<MarkdownRenderer content="Test" />);
    expect(container.firstChild).toHaveClass("prose");
    expect(container.firstChild).toHaveClass("dark:prose-invert");
  });

  it("renders bash code block with # comments as plain text, not [object Object]", () => {
    const markdown = "```bash\n# Install dependencies\nnpm install\n```";
    const { container } = render(<MarkdownRenderer content={markdown} />);
    const codeBlock = screen.getByTestId("code-block");
    expect(codeBlock).toHaveTextContent("# Install dependencies");
    expect(codeBlock.textContent).not.toContain("[object Object]");
    expect(container.querySelector("pre")).not.toBeInTheDocument();
  });

  it("sanitizes script tags in markdown content", () => {
    const markdown = '<script>alert("xss")</script>\n\nSafe content';
    const { container } = render(<MarkdownRenderer content={markdown} />);
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText("Safe content")).toBeInTheDocument();
  });

  // A ledger file is a document: like GitHub and Gitea, a soft line break in
  // it reads as a space, so hard-wrapped prose reflows to the card (w5/1275).
  describe("line breaks", () => {
    const source = { ledgerId: "qa/books", path: "README.md" };

    it("reflows a document's soft line breaks into one paragraph", () => {
      const { container } = render(
        <MarkdownRenderer content={"one\ntwo"} source={source} />,
      );
      const paragraphs = container.querySelectorAll("p");
      expect(paragraphs).toHaveLength(1);
      expect(paragraphs[0].textContent).toBe("one\ntwo");
      expect(container.querySelector("br")).toBeNull();
    });

    it("keeps a hard break the document's author wrote", () => {
      const { container } = render(
        <MarkdownRenderer content={"one  \ntwo\\\nthree"} source={source} />,
      );
      expect(container.querySelectorAll("p")).toHaveLength(1);
      expect(container.querySelectorAll("p br")).toHaveLength(2);
    });

    it("keeps every typed line break in chat Markdown", () => {
      const { container } = render(<MarkdownRenderer content={"one\ntwo"} />);
      expect(container.querySelectorAll("p br")).toHaveLength(1);
    });
  });
});
