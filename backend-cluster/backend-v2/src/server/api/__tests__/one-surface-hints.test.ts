import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import {
  ENTRY_NOT_FOUND_HINT,
  LEDGER_NAME_RESERVED_HINT,
  LEDGER_NAME_TAKEN_HINT,
} from "@/foundation/fava/error-to-domain";
import { DIRECTORY_NOT_FILE_HINT } from "@/features/ledger/utils/directory-listing";
import { MULTI_LINE_STRING_HINT } from "@/features/ledger/utils/directive-text";
import { SHA256SUM_HINT } from "@/features/ledger/utils/entry-hash-alias";
import {
  TEXT_ENCODING_HINT,
  UNREADABLE_STATEMENT_HINT,
  UPLOAD_TYPE_HINT,
} from "@/features/llm/service/llm-service";
import { createAgentTools } from "@/features/ai-agent/tools";
import { AGENT_HINTS } from "@/features/ai-agent/tools/agent-hints";
import { TEMP_ASSET_NOT_FOUND_HINT } from "../authorization";
import { VERB_TABLE } from "../op-class";

/**
 * w31-routine/410. A refusal raised on REST, GraphQL and MCP carries one hint, and a
 * hint that sends the caller to another operation names it on each surface,
 * in that surface's own spelling (w31-routine/405-w31-routine/410). Hints that named only an
 * MCP tool or resource reached REST and GraphQL clients, which looked for an
 * operation their surface does not have; each one was found by hand.
 *
 * This reads every hint in `src/` and fails when one names an MCP tool or a
 * `beancount://` resource without saying whose it is and naming GraphQL's
 * and REST's way too. The GraphQL twin `VERB_TABLE` binds to each tool must
 * appear by name; REST's route takes several spellings ("REST `PUT` on the
 * file"), so only a REST code span is required.
 *
 * A hint here is refusal text the source writes where TypeScript can see it:
 * an argument of `new …Error(…)`, the value of a `hint` property, a constant
 * or variable whose name says hint, or what a function whose name says hint
 * returns. Unlike `mcp-reference-resolution.test.ts`, it reads names outside
 * code spans too, since "read it with readLedgerFiles" misled as much as a
 * spanned name. Text built from a constant whose name does not say hint is
 * not seen.
 *
 * w31-routine/484 holds the in-product agent to the same rule against its own
 * six tools: see the second `describe` below.
 */
const SRC = path.resolve(__dirname, "../../..");

/**
 * Files whose hints only an MCP caller (or, for the tool files under
 * `features/ai-agent/tools/`, the in-product agent too) can receive, so naming
 * an MCP tool alone is right there. The agent's check below still holds the
 * tool files to the tools the agent has.
 */
const MCP_ONLY: Record<string, string> = {
  "features/ai-agent/api/mcp-errors.ts":
    "the category fallbacks and MCP envelope hints, attached only to MCP tool and resource errors",
  "features/ai-agent/api/mcp-context.ts":
    "the MCP server's own ledger-selection refusals",
  "features/ai-agent/api/mcp-ledger-selection.ts":
    "the MCP `ledger` argument's refusals",
  "features/ai-agent/api/mcp-resources.ts": "the MCP resources' own refusals",
  "features/ai-agent/tools/edit-ledger-files-tool.ts":
    "the MCP file tools' own refusals, for `old_string` edits no other surface has",
  "features/ai-agent/tools/agent-hints.ts":
    "the in-product agent's own wording of shared hints, which only its tools send",
};

const SURFACES = ["MCP", "GraphQL", "REST"] as const;

const word = (name: string) => new RegExp(`(?<![\\w.])${name}(?!\\w)`);

/** Each MCP tool with the GraphQL fields `VERB_TABLE` binds beside it. */
const TOOLS = new Map<string, string[]>();
for (const row of VERB_TABLE) {
  if (!row.mcp) continue;
  const gql = TOOLS.get(row.mcp) ?? [];
  if (row.gql) gql.push(row.gql.replace(/^(Query|Mutation)\./, ""));
  TOOLS.set(row.mcp, gql);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory())
      return name === "__tests__" ? [] : sourceFiles(full);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [full] : [];
  });
}

/** The literal text an expression builds, its substitutions left out. */
function textOf(node: ts.Node): string {
  const parts: string[] = [];
  const visit = (current: ts.Node): void => {
    if (
      ts.isStringLiteral(current) ||
      ts.isNoSubstitutionTemplateLiteral(current)
    ) {
      parts.push(current.text);
    } else if (ts.isTemplateExpression(current)) {
      parts.push(current.head.text);
      for (const span of current.templateSpans) {
        visit(span.expression);
        parts.push(span.literal.text);
      }
    } else {
      ts.forEachChild(current, visit);
    }
  };
  visit(node);
  return parts.join(" ");
}

const SAYS_HINT = /hint/i;

/** Every expression in a file that is a refusal's text, as described above. */
function hintSites(file: ts.SourceFile): ts.Node[] {
  const sites = new Set<ts.Node>();
  const add = (expression: ts.Node | undefined): void => {
    if (!expression) return;
    if (ts.isObjectLiteralExpression(expression)) {
      for (const property of expression.properties) {
        if (ts.isPropertyAssignment(property)) add(property.initializer);
      }
      return;
    }
    sites.add(expression);
  };
  const returns = (body: ts.Node): void => {
    if (ts.isReturnStatement(body)) add(body.expression);
    ts.forEachChild(body, returns);
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isNewExpression(node) &&
      /Error$/.test(node.expression.getText(file))
    ) {
      node.arguments?.forEach(add);
    } else if (
      ts.isVariableDeclaration(node) &&
      SAYS_HINT.test(node.name.getText(file))
    ) {
      add(node.initializer);
    } else if (
      ts.isPropertyAssignment(node) &&
      /^hint$/i.test(node.name.getText(file))
    ) {
      add(node.initializer);
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
      node.name &&
      SAYS_HINT.test(node.name.getText(file)) &&
      node.body
    ) {
      returns(node.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...sites];
}

/** What a hint that names an MCP tool or resource leaves out, if anything. */
function missingSurfaces(text: string): {
  named: string[];
  missing: string[];
} {
  const named = [...TOOLS.keys()].filter((tool) => word(tool).test(text));
  if (text.includes("beancount://")) named.push("beancount://");
  if (named.length === 0) return { named, missing: [] };
  const missing: string[] = SURFACES.filter(
    (surface) => !word(surface).test(text),
  );
  if (!/REST `/.test(text)) missing.push("a REST route in a code span");
  for (const tool of named) {
    const twins = TOOLS.get(tool) ?? [];
    if (twins.length > 0 && !twins.some((twin) => word(twin).test(text)))
      missing.push(`GraphQL ${twins.join(" or ")} beside ${tool}`);
  }
  return { named, missing: [...new Set(missing)] };
}

/** Whether a file names any tool or resource at all, before parsing it. */
const NAMES_ANY = new RegExp(`beancount://|${[...TOOLS.keys()].join("|")}`);

function oneSurfaceHints(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const full of sourceFiles(SRC)) {
    const text = readFileSync(full, "utf8");
    if (!NAMES_ANY.test(text)) continue;
    const file = ts.createSourceFile(full, text, ts.ScriptTarget.Latest, true);
    for (const site of hintSites(file)) {
      const { named, missing } = missingSurfaces(textOf(site));
      if (missing.length === 0) continue;
      const { line } = file.getLineAndCharacterOfPosition(site.getStart(file));
      const relative = path.relative(SRC, full);
      found.set(relative, [
        ...(found.get(relative) ?? []),
        `line ${line + 1} names ${named.join(", ")} without ${missing.join(", ")}`,
      ]);
    }
  }
  return found;
}

describe("refusal hints name each surface's own operation (w31-routine/410)", () => {
  const found = oneSurfaceHints();

  it("no hint outside the MCP-only files names an MCP tool or resource alone", () => {
    const offending = Object.fromEntries(
      [...found].filter(([file]) => !(file in MCP_ONLY)),
    );
    expect(offending).toEqual({});
  });

  it("every MCP-only file still holds such a hint, so the list cannot rot", () => {
    expect(Object.keys(MCP_ONLY).filter((file) => !found.has(file))).toEqual(
      [],
    );
  });

  // The check itself: the hint texts w31-routine/410 replaced fail it, and their
  // replacements pass.
  it.each([
    "Re-check the objectKey from `generateTempAssetUploadUrl`: keys belong to the uploading user and expire.",
    "'x' is a file, not a directory: read it with readLedgerFiles, or list its parent directory.",
    "Replace its content instead: `updateLedgerFiles` with `content`, or REST `PUT` with its `sha`.",
    "Choose a different ledger name. Your existing ledgers are listed by `listLedgers`.",
    "Pass a commit SHA from `beancount://{owner}/{name}/commits`.",
  ])("flags %j", (hint) => {
    expect(missingSurfaces(hint).missing).not.toEqual([]);
  });

  it.each([
    "Replace its content instead: MCP `updateLedgerFiles` with `content`, GraphQL `updateLedgerFile`, or REST `PUT` on the file with its `sha`.",
    "Choose a different ledger name. List your existing ledgers with MCP and GraphQL `listLedgers`, or REST `GET /api-gateway/v1/ledgers`.",
    "Pass a branch that exists on this ledger; `main` is the default.",
  ])("passes %j", (hint) => {
    expect(missingSurfaces(hint).missing).toEqual([]);
  });

  // The w31-routine/410 hints whose REST spelling is a route name the bindings
  // `VERB_TABLE` holds for each surface, so a renamed operation fails here.
  it.each([
    ["ENTRY_NOT_FOUND_HINT", ENTRY_NOT_FOUND_HINT, "Query.getLedgerJournal"],
    ["LEDGER_NAME_TAKEN_HINT", LEDGER_NAME_TAKEN_HINT, "Query.listLedgers"],
    [
      "LEDGER_NAME_RESERVED_HINT",
      LEDGER_NAME_RESERVED_HINT,
      "Query.listLedgers",
    ],
    [
      "TEMP_ASSET_NOT_FOUND_HINT",
      TEMP_ASSET_NOT_FOUND_HINT,
      "Mutation.generateTempAssetUploadUrl",
    ],
    [
      "UPLOAD_TYPE_HINT",
      UPLOAD_TYPE_HINT,
      "Mutation.generateTempAssetUploadUrl",
    ],
    [
      "UNREADABLE_STATEMENT_HINT",
      UNREADABLE_STATEMENT_HINT,
      "Mutation.generateTempAssetUploadUrl",
    ],
    [
      "TEXT_ENCODING_HINT",
      TEXT_ENCODING_HINT,
      "Mutation.generateTempAssetUploadUrl",
    ],
    ["SHA256SUM_HINT", SHA256SUM_HINT, "Query.getLedgerEntryContext"],
    [
      "DIRECTORY_NOT_FILE_HINT",
      DIRECTORY_NOT_FILE_HINT,
      "Query.getLedgerDirContent",
    ],
    ["MULTI_LINE_STRING_HINT", MULTI_LINE_STRING_HINT, "Mutation.bulkEntries"],
  ])("%s names VERB_TABLE's bindings", (_name, hint, gql) => {
    const row = VERB_TABLE.find((candidate) => candidate.gql === gql);
    expect(row?.mcp).toBeDefined();
    expect(hint).toContain(`\`${row!.mcp}\``);
    expect(hint).toContain(`\`${gql.replace(/^(Query|Mutation)\./, "")}\``);
    expect(hint).toContain(`REST \`${row!.rest}`);
    expect(missingSurfaces(hint).missing).toEqual([]);
  });

  it("reads a hint wherever the source writes one", () => {
    const file = ts.createSourceFile(
      "probe.ts",
      [
        'const A_HINT = "see listLedgers";',
        'throw new BadUserInputError("use listLedgers", "f", other);',
        'const e = new ConflictError("Ledger", "x", { hint: "try listLedgers" });',
        'function lookupHint() { return "listLedgers"; }',
        'const description = "listLedgers lists ledgers";',
      ].join("\n"),
      ts.ScriptTarget.Latest,
      true,
    );
    const texts = hintSites(file).map(textOf);
    expect(texts).toEqual(
      expect.arrayContaining([
        "see listLedgers",
        "use listLedgers",
        "try listLedgers",
        "listLedgers",
      ]),
    );
    expect(texts).not.toContain("listLedgers lists ledgers");
  });
});

/**
 * w31-routine/484. The in-product agent behind the dashboard's and mobile's
 * Ask reaches the same services through six tools of its own, so a hint that
 * names each surface's operation still named tools it lacks: told to use MCP
 * `updateLedgerFiles`, it has only `editLedgerFiles`. Every hint in `src/`
 * that names an MCP tool the agent lacks is either reworded by the agent's
 * tools (`AGENT_HINTS`) or listed here with why the agent never receives it.
 * A key is the file, `#`, and the constant or function the hint is written in.
 */
const AGENT_NEVER_RECEIVES: Record<string, string> = {
  "features/ledger/utils/commit-revert.ts#REVERT_NEWER_CHANGES_HINT":
    "a revert; the agent has no revert",
  "features/ledger/utils/commit-revert.ts#REVERT_SWAP_HINT":
    "a revert; the agent has no revert",
  "features/ledger/utils/directive-text.ts#MULTI_LINE_STRING_HINT":
    "appended text; the agent does not append",
  "features/ledger/utils/directive-text.ts#CONFIGURATION_LINE_HINT":
    "appended text; the agent does not append",
  "features/ledger/utils/directive-text.ts#notADirectiveHint":
    "appended text; the agent does not append",
  "features/ledger/workflow/directive-append-workflow.ts#UNCLOSED_QUOTE_HINT":
    "appended text; the agent does not append",
  "features/ledger/utils/entry-hash-alias.ts#SHA256SUM_HINT":
    "an entry `sha256sum`, which no agent tool takes",
  "foundation/fava/error-to-domain.ts#ENTRY_NOT_FOUND_HINT":
    "an entry hash, which no agent tool takes",
  "foundation/fava/error-to-domain.ts#undashedEntryDateRefusal":
    "an entry edit; the agent edits whole files",
  "foundation/fava/error-to-domain.ts#LEDGER_NAME_TAKEN_HINT":
    "creating or renaming a ledger",
  "foundation/fava/error-to-domain.ts#LEDGER_NAME_RESERVED_HINT":
    "creating or renaming a ledger",
  "features/ledger/workflow/ledger-collaborators-workflow.ts#OWNER_LEAVE_HINT":
    "leaving a ledger",
  "shared/errors/lookup-hints.ts#BANK_NOT_FOUND_HINT":
    "a bank connection, which no agent tool names",
  "shared/errors/lookup-hints.ts#ALREADY_IMPORTED_HINT": "a bank import",
  "shared/errors/lookup-hints.ts#PENDING_ALREADY_IMPORTED_HINT":
    "a bank import",
  "shared/errors/lookup-hints.ts#MAY_BE_IMPORTED_HINT": "a bank import",
  "shared/errors/lookup-hints.ts#LEDGER_NOT_CHECKED_HINT": "a bank import",
  "shared/errors/lookup-hints.ts#LEDGER_OWNER_NOT_FOUND_HINT":
    "a directive-limit lookup whose caller lets the write through",
};

const AGENT_TOOLS = new Set(
  Object.keys(createAgentTools({} as never, "write")),
);
/** The MCP tools the in-product agent does not have. */
const AGENT_LACKS = [...TOOLS.keys()].filter((tool) => !AGENT_TOOLS.has(tool));

/** The constant, function or method a hint is written in. */
function declarationOf(node: ts.Node): string {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (
      (ts.isVariableDeclaration(at) ||
        ts.isFunctionDeclaration(at) ||
        ts.isMethodDeclaration(at)) &&
      at.name
    )
      return at.name.getText();
  }
  return "";
}

const spaced = (text: string) => text.replace(/\s+/g, " ").trim();
const REWORDED = new Set([...AGENT_HINTS.keys()].map(spaced));

/**
 * Each hint that names a tool the agent lacks, by file, unless the agent
 * never receives it or its tools reword it. The MCP server's own files are
 * skipped; the tool files it shares with the agent are not.
 */
function agentHints() {
  const offending = new Map<string, string[]>();
  const excused = new Set<string>();
  const reworded = new Set<string>();
  for (const full of sourceFiles(SRC)) {
    const relative = path.relative(SRC, full);
    if (
      relative in MCP_ONLY &&
      !relative.startsWith("features/ai-agent/tools/")
    )
      continue;
    const text = readFileSync(full, "utf8");
    if (!AGENT_LACKS.some((tool) => text.includes(tool))) continue;
    const file = ts.createSourceFile(full, text, ts.ScriptTarget.Latest, true);
    for (const site of hintSites(file)) {
      const hint = textOf(site);
      const named = AGENT_LACKS.filter((tool) => word(tool).test(hint));
      if (named.length === 0) continue;
      const key = `${relative}#${declarationOf(site)}`;
      if (key in AGENT_NEVER_RECEIVES) {
        excused.add(key);
      } else if (REWORDED.has(spaced(hint))) {
        reworded.add(spaced(hint));
      } else {
        const { line } = file.getLineAndCharacterOfPosition(
          site.getStart(file),
        );
        offending.set(relative, [
          ...(offending.get(relative) ?? []),
          `line ${line + 1} (${key}) names ${named.join(", ")}`,
        ]);
      }
    }
  }
  return { offending, excused, reworded };
}

describe("the in-product agent's hints name only its own tools (w31-routine/484)", () => {
  const { offending, excused, reworded } = agentHints();

  it("knows which MCP tools the agent lacks", () => {
    expect(AGENT_LACKS).toEqual(
      expect.arrayContaining([
        "updateLedgerFiles",
        "runBqlQueryStructured",
        "generateTempAssetUploadUrl",
        "appendLedgerText",
      ]),
    );
    expect(AGENT_LACKS).not.toContain("readLedgerFiles");
  });

  it("no hint it can receive names an MCP tool it lacks", () => {
    expect(Object.fromEntries(offending)).toEqual({});
  });

  it("every hint listed as out of its reach is still there, so the list cannot rot", () => {
    expect(
      Object.keys(AGENT_NEVER_RECEIVES).filter((key) => !excused.has(key)),
    ).toEqual([]);
  });

  it("every shared hint its tools reword is still a hint in src/", () => {
    expect([...REWORDED].filter((hint) => !reworded.has(hint))).toEqual([]);
  });

  it("its own wording names only its tools, and no other surface", () => {
    const foreign = [...AGENT_HINTS.values()].flatMap((own) =>
      [...AGENT_LACKS, ...SURFACES].filter((name) => word(name).test(own)),
    );
    expect(foreign).toEqual([]);
  });
});
