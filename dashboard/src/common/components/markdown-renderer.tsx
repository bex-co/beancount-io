import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { CodeBlock, type CodeAttributes } from "@/common/components/code-block";
import { ExternalLink } from "lucide-react";
import type { Components } from "react-markdown";
import { useMemo, type ComponentProps, type ReactNode } from "react";
import { LedgerImage } from "@/common/components/ledger-image";
import {
  getLedgerDirectoryTreePath,
  getLedgerFileBlobPath,
} from "@/common/hooks/use-file-navigate";
import { resolveReadmeReference } from "@/common/lib/readme-reference";

interface MarkdownRendererProps {
  content: string;
  className?: string;
  /** Nest a document under its containing page's heading, without editing it. */
  headingOffset?: number;
  /**
   * The ledger file this Markdown was read from. Its relative links then open
   * the files they name and its relative images show those files' bytes,
   * resolved from its folder (w4/m37). Chat image references become links.
   * As a document, its soft line breaks read as spaces (w5/1275).
   */
  source?: { ledgerId: string; path: string };
}

// Chat Markdown shows every typed line break. A ledger file is a document,
// where CommonMark (and GitHub and Gitea with it) reads a soft line break as a
// space, so hard-wrapped prose reflows; authored hard breaks still break.
const chatRemarkPlugins = [remarkGfm, remarkBreaks];
const documentRemarkPlugins = [remarkGfm];
const chatMediaTags = new Set(["img", "picture", "source"]);
const chatSanitizeSchema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter(
    (tag) => !chatMediaTags.has(tag),
  ),
};

const headingTags = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
const directionalBlocks = new Set([
  ...headingTags,
  "p",
  "blockquote",
  "ul",
  "ol",
  "li",
  "table",
  "th",
  "td",
  "summary",
  "pre",
]);

// An automatic direction ignores descendants with their own dir. Let a list
// or quote follow its first RTL block, and leave room for markers on both
// sides when a list mixes writing directions.
const directionFromFirstChild =
  "[&[dir=auto]:has(>:first-child:dir(rtl))]:[direction:rtl]";
const listSpacing =
  "my-3 space-y-1 [&:has(>li:dir(ltr))]:ml-6 [&:has(>li:dir(rtl))]:mr-6";

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: {
    className?: unknown;
    id?: unknown;
    name?: unknown;
    href?: unknown;
    src?: unknown;
    alt?: unknown;
    title?: unknown;
    dir?: unknown;
  };
  children?: HastNode[];
}

/** rehype-sanitize's DOM-clobbering guard prefix for authored ids and names. */
const CLOBBER_PREFIX = "user-content-";

function externalImageUrl(value: unknown): URL | undefined {
  if (typeof value !== "string") return undefined;
  const src = value.trim();
  try {
    const url = new URL(src.startsWith("//") ? `https:${src}` : src);
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch {
    // Relative or malformed image references have no external destination.
  }
}

/** Stands in for the page's own origin; never navigated to. */
const RESOLUTION_BASE = "https://placeholder.invalid";

/**
 * Whether a link opens another site. The URL parser decides, as it does on a
 * click: `//host` and `/\host` leave this site, `http-notes.md` does not.
 */
function isExternalHref(href: string | undefined): boolean {
  if (!href) return false;
  try {
    const url = new URL(href, RESOLUTION_BASE);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.origin !== RESOLUTION_BASE
    );
  } catch {
    // An address that does not parse opens nothing.
    return false;
  }
}

/** Turn image references into explicit navigations before rendering chat. */
function rehypeChatImageLinks() {
  function convert(node: HastNode, insideLink: boolean): HastNode {
    if (node.tagName === "img") {
      const { src, alt, title } = node.properties ?? {};
      const url = externalImageUrl(src);
      const label = typeof alt === "string" && alt.trim() ? alt : url?.hostname;
      const text: HastNode = { type: "text", value: label ?? "" };
      // Keep a linked image's label inside its existing link.
      if (!url || insideLink) return text;
      return {
        type: "element",
        tagName: "a",
        properties: { href: url.href, title },
        children: [text],
      };
    }
    const linked = insideLink || node.tagName === "a";
    if (node.children) {
      node.children = node.children.map((child) => convert(child, linked));
    }
    return node;
  }

  return (tree: HastNode) => {
    convert(tree, false);
  };
}

function hastElements(node: HastNode, found: HastNode[] = []): HastNode[] {
  if (node.type === "element") found.push(node);
  for (const child of node.children ?? []) hastElements(child, found);
  return found;
}

function fragmentTargets(elements: HastNode[]): string[] {
  return elements.flatMap(({ properties }) =>
    [properties?.id, properties?.name].filter(
      (value): value is string => typeof value === "string",
    ),
  );
}

/** Give README headings GitHub-style ids before sanitizing them. */
function rehypeAddHeadingIds() {
  return (tree: HastNode) => {
    const elements = hastElements(tree);
    const used = new Map(fragmentTargets(elements).map((id) => [id, 0]));
    for (const heading of elements) {
      if (!/^h[1-6]$/.test(heading.tagName ?? "")) continue;
      if (typeof heading.properties?.id === "string") continue;

      const base = hastText(heading)
        .trim()
        .toLowerCase()
        .replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Nl}\p{Pc} -]/gu, "")
        .replaceAll(" ", "-");
      if (!base) continue;

      let id = base;
      let suffix = used.get(base) ?? 0;
      while (used.has(id)) id = `${base}-${++suffix}`;
      used.set(base, suffix);
      used.set(id, 0);
      (heading.properties ??= {}).id = id;
    }
  };
}

/**
 * Sanitizing prefixes an authored `id="target"` to `user-content-target` but
 * leaves `[jump](#target)` alone, so the link went nowhere (w4/282). Point a
 * fragment-only link at the prefixed id when this document has that id and
 * not the bare one; a missing target, or one already written with the prefix,
 * keeps its authored href.
 */
function rehypeLinkSanitizedFragments() {
  return (tree: HastNode) => {
    const elements = hastElements(tree);
    const targets = new Set(fragmentTargets(elements));
    for (const element of elements) {
      const href = element.properties?.href;
      if (element.tagName !== "a" || typeof href !== "string") continue;
      if (!href.startsWith("#")) continue;
      let fragment: string;
      try {
        fragment = decodeURIComponent(href.slice(1));
      } catch {
        continue;
      }
      if (targets.has(fragment) || !targets.has(CLOBBER_PREFIX + fragment)) {
        continue;
      }
      element.properties!.href = `#${CLOBBER_PREFIX}${href.slice(1)}`;
    }
  };
}

function elementDirection(node?: HastNode): CodeAttributes["dir"] {
  const dir = node?.properties?.dir;
  return dir === "ltr" || dir === "rtl" || dir === "auto" ? dir : undefined;
}

function rehypeBlockDirections() {
  function addDirections(node: HastNode, inheritedDirection = false) {
    const hasAuthoredDirection =
      inheritedDirection || elementDirection(node) !== undefined;
    if (
      !hasAuthoredDirection &&
      node.tagName &&
      directionalBlocks.has(node.tagName)
    ) {
      (node.properties ??= {}).dir = "auto";
    }
    for (const child of node.children ?? []) {
      addDirections(child, hasAuthoredDirection);
    }
  }

  return (tree: HastNode) => addDirections(tree);
}

/**
 * The sanitized id and an authored direction of a code element. The code
 * overrides rebuild their elements, which dropped both: a README link to a
 * code block reached nothing, and `dir="ltr"` code read backwards in an RTL
 * page (w4/303). The id already carries the sanitizer's prefix.
 */
function codeAttributes(node: HastNode | undefined): CodeAttributes {
  const id = node?.properties?.id;
  return {
    id: typeof id === "string" ? id : undefined,
    dir: elementDirection(node),
  };
}

function hastText(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(hastText).join("");
}

const components: Components = {
  // A block is the parsed <pre>, whatever its language: an unlabelled fence
  // or an indented block has no `language-` class, and treating that as
  // inline collapsed the author's lines (w4/269). The `code` override below
  // therefore only ever sees inline spans.
  pre({ children, node }) {
    const pre = node as HastNode | undefined;
    const code = pre?.children?.find(
      (child) => child.type === "element" && child.tagName === "code",
    );
    if (!code) return <pre {...codeAttributes(pre)}>{children}</pre>;
    const classes = code.properties?.className;
    const languageClass = (Array.isArray(classes) ? classes : [])
      .map(String)
      .find((name) => name.startsWith("language-"));
    return (
      <CodeBlock
        code={hastText(code).replace(/\n$/, "")}
        language={languageClass?.slice("language-".length)}
        inline={false}
        preAttributes={codeAttributes(pre)}
        codeAttributes={codeAttributes(code)}
      />
    );
  },

  code({ children, node }) {
    return (
      <CodeBlock
        code={String(children)}
        inline
        codeAttributes={codeAttributes(node as HastNode | undefined)}
      />
    );
  },

  a({ children, href, ...props }) {
    const isExternal = isExternalHref(href);
    return (
      <a
        href={href}
        target={isExternal ? "_blank" : undefined}
        rel={isExternal ? "noopener noreferrer" : undefined}
        className="underline hover:opacity-80 font-medium [&_img]:inline-block"
        {...props}
      >
        {children}
        {isExternal && (
          // The word joiner keeps the reserved icon space with the last word.
          <span
            aria-hidden="true"
            className="relative pe-4 before:content-['\2060']"
          >
            <ExternalLink className="absolute end-0 top-1/2 size-3 -translate-y-1/2" />
          </span>
        )}
      </a>
    );
  },

  table({ children, ...props }) {
    return (
      <div className="overflow-x-auto my-4 max-w-full">
        <table className="min-w-full border-collapse" {...props}>
          {children}
        </table>
      </div>
    );
  },

  th({ children, ...props }) {
    return (
      <th
        className="border border-border px-4 py-2 bg-muted font-semibold text-start"
        {...props}
      >
        {children}
      </th>
    );
  },

  td({ children, ...props }) {
    return (
      <td className="border border-border px-4 py-2 text-start" {...props}>
        {children}
      </td>
    );
  },

  blockquote({ children, ...props }) {
    return (
      <blockquote
        className={`${directionFromFirstChild} border-s-4 border-current/20 ps-4 my-4 italic opacity-80`}
        {...props}
      >
        {children}
      </blockquote>
    );
  },

  ul({ children, ...props }) {
    return (
      <ul
        className={`${directionFromFirstChild} ${listSpacing} list-disc`}
        {...props}
      >
        {children}
      </ul>
    );
  },

  ol({ children, ...props }) {
    return (
      <ol
        className={`${directionFromFirstChild} ${listSpacing} list-decimal`}
        {...props}
      >
        {children}
      </ol>
    );
  },

  h1({ children, ...props }) {
    return (
      <h1 className="text-2xl font-semibold mt-6 mb-3" {...props}>
        {children}
      </h1>
    );
  },

  h2({ children, ...props }) {
    return (
      <h2 className="text-xl font-semibold mt-6 mb-3" {...props}>
        {children}
      </h2>
    );
  },

  h3({ children, ...props }) {
    return (
      <h3 className="text-lg font-semibold mt-6 mb-3" {...props}>
        {children}
      </h3>
    );
  },

  p({ children, ...props }) {
    return (
      <p className="my-3 leading-relaxed" {...props}>
        {children}
      </p>
    );
  },
};

function sourceComponents({
  ledgerId,
  path,
}: NonNullable<MarkdownRendererProps["source"]>): Components {
  const Anchor = components.a as (props: ComponentProps<"a">) => ReactNode;
  return {
    a({ href, ...props }) {
      delete props.node;
      const target = resolveReadmeReference(href, path);
      return (
        <Anchor
          {...props}
          href={
            !target
              ? href
              : target.directory
                ? getLedgerDirectoryTreePath(
                    ledgerId,
                    target.path,
                    target.suffix,
                  )
                : getLedgerFileBlobPath(ledgerId, target.path, target.suffix)
          }
        />
      );
    },
    img({ src, alt, title, ...props }) {
      delete props.node;
      const target =
        typeof src === "string" ? resolveReadmeReference(src, path) : null;
      // A folder is no image to fetch; it keeps its authored behavior.
      if (!target || target.directory) {
        return <img src={src} alt={alt} title={title} {...props} />;
      }
      return (
        <LedgerImage
          ledgerId={ledgerId}
          path={target.path}
          alt={alt}
          title={title}
        />
      );
    },
  };
}

export function MarkdownRenderer({
  content,
  className,
  headingOffset = 0,
  source,
}: MarkdownRendererProps) {
  const sourceLedgerId = source?.ledgerId;
  const sourcePath = source?.path;
  const renderedComponents = useMemo<Components>(() => {
    const base =
      sourceLedgerId !== undefined && sourcePath !== undefined
        ? {
            ...components,
            ...sourceComponents({ ledgerId: sourceLedgerId, path: sourcePath }),
          }
        : components;
    if (!headingOffset) return base;
    return {
      ...base,
      ...Object.fromEntries(
        headingTags.map((tag, index) => {
          const Heading =
            headingTags[Math.min(5, Math.max(0, index + headingOffset))];
          return [
            tag,
            function NestedHeading({
              children,
              ...headingProps
            }: ComponentProps<"h1"> & { node?: unknown }) {
              delete headingProps.node;
              return (
                <Heading
                  className="font-semibold mt-6 mb-3"
                  {...headingProps}
                  data-markdown-heading-level={index + 1}
                >
                  {children}
                </Heading>
              );
            },
          ];
        }),
      ),
    };
  }, [headingOffset, sourceLedgerId, sourcePath]);
  return (
    <div
      className={`prose prose-sm dark:prose-invert max-w-full overflow-x-auto break-words ${className ?? ""}`}
    >
      <ReactMarkdown
        remarkPlugins={source ? documentRemarkPlugins : chatRemarkPlugins}
        rehypePlugins={[
          rehypeRaw,
          ...(source ? [rehypeAddHeadingIds] : [rehypeChatImageLinks]),
          [rehypeSanitize, source ? defaultSchema : chatSanitizeSchema],
          rehypeLinkSanitizedFragments,
          rehypeBlockDirections,
        ]}
        components={renderedComponents}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
