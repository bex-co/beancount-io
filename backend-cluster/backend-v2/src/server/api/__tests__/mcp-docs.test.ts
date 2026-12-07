import { readFileSync } from "node:fs";
import path from "node:path";

import { ARGUMENT_LIMITS } from "@/shared/argument-limits";
import { MCP_TOOLS } from "@/features/ai-agent/api/mcp-tools";
import {
  MCP_RESOURCES,
  queryTemplateFor,
} from "@/features/ai-agent/api/mcp-resources";

/**
 * `docs/mcp.md` is the customer contract for this surface (w4/071).
 *
 * It described three `beancount://legacy/...` resources for a week after
 * `b6bbd37e` deleted them, because two later edits to the same file had no
 * reason to re-read the paragraphs they were not touching. Prompts already get
 * this check — `mcp-prompt-list.test.ts` fails when a playbook names a tool or
 * resource that does not exist — and the document is the other place an agent
 * reads the surface from.
 */
const DOC = readFileSync(
  path.resolve(__dirname, "../../../../docs/mcp.md"),
  "utf8",
);

/** Every backticked identifier of a given shape, deduplicated. */
const cited = (pattern: RegExp): string[] => [
  ...new Set([...DOC.matchAll(pattern)].map(([, value]) => value)),
];

/**
 * A template with its query parameters sorted. RFC 6570 query expansion is
 * unordered, so the document is free to read `{?q,…,page,limit}` while the
 * descriptor declares pagination first — a guard that failed on that would be
 * noise, and noise is what gets a guard deleted.
 */
function canonical(uri: string): string {
  return uri.replace(
    /\{\?([^}]*)\}$/,
    (_, names: string) => `{?${names.split(",").sort().join(",")}}`,
  );
}

/** Whether a template reads the URI; a refusal (an unknown query name, a bad encoding) is a no. */
function reads(
  template: ReturnType<typeof queryTemplateFor>,
  uri: string,
): boolean {
  try {
    return template.match(uri) !== null;
  } catch {
    return false;
  }
}

describe("docs/mcp.md describes the surface this server serves", () => {
  it("cites no resource URI that is not a registered template", () => {
    const templates = MCP_RESOURCES.map((descriptor) =>
      queryTemplateFor(descriptor),
    );
    const advertised = new Set(templates.map((t) => canonical(t.toString())));
    // Every URI, not only the backticked ones: the one analysis example sat
    // in a fenced block and kept `interval` on the trial balance for a month
    // after w23-routine/159 removed it, so the read it showed was refused (w31-routine/105).
    const unregistered = cited(/(beancount:\/\/[^`\s"]+)/g).filter((uri) => {
      // `beancount://` and `beancount://{owner}/{name}/` name the scheme and
      // the ledger-scoped prefix, not a resource.
      if (uri.endsWith("/")) return false;
      if (advertised.has(canonical(uri))) return false;
      // A worked example is a concrete URI rather than a template spelling.
      return !templates.some((template) => reads(template, uri));
    });
    expect(unregistered).toEqual([]);
  });

  it("cites no tool this server does not expose", () => {
    const names = new Set(MCP_TOOLS.map((tool) => tool.name));
    const table = DOC.slice(DOC.indexOf("| `runBqlQuery"));
    const unknown = cited(/^\| `([a-z]+[A-Z][A-Za-z]+)`/gm)
      .filter((name) => table.includes(`| \`${name}\``))
      .filter((name) => !names.has(name));
    expect(unknown).toEqual([]);
  });

  // w1/200: nine served tools had no row, so an agent reading the table
  // never learned they existed.
  it("gives every served tool a row in the Tools table", () => {
    const start = DOC.indexOf("| Tool ");
    const table = DOC.slice(start, DOC.indexOf("\n\n", start));
    const rows = new Set(
      [...table.matchAll(/^\| `([A-Za-z]+)`/gm)].map(([, name]) => name),
    );
    expect(
      MCP_TOOLS.map((tool) => tool.name).filter((n) => !rows.has(n)),
    ).toEqual([]);
  });
});

describe("docs/mcp.md argument limits (w23-routine/m23)", () => {
  it("states the numbers the boundary guard enforces", () => {
    const section = DOC.slice(DOC.indexOf("### Argument limits"));
    for (const value of Object.values(ARGUMENT_LIMITS)) {
      expect(section.slice(0, 1500)).toContain(String(value));
    }
  });
});
