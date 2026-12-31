import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { assembleMcpRegistry } from "../composition-root";
import { MCP_TOOLS } from "@/features/ai-agent/api/mcp-tools";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { AppConfig } from "@/config/config";
import type { Identity } from "../identity";
import { z } from "zod";
import {
  PLAN_WORDING,
  STEERING_WORDING,
} from "@/features/ai-agent/api/__tests__/directory-wording";
import {
  classifyOp,
  mcpOpId,
  mcpToolSecuritySchemes,
  VERB_TABLE,
  type McpSecurityScheme,
} from "../op-class";
import {
  AUTHORIZATION_ACTIONS,
  authorizationActionCredentialCapability,
} from "../authorization";
import annotationReview from "../../../../docs/marketplace-submissions/openai/tool-annotations.json";
import { PREVIEW_FLAG_DESCRIPTION } from "@/features/ledger/utils/preview-flag-description";

/**
 * The lean, use-ordered tool list (w2/m27:t005).
 *
 * `tools/list` is paid on every agent session (~12k tokens at the audit's
 * 47 KB), so its order and size are asserted here rather than hoped for:
 * reads first, destructive last, and the whole listing under 25 KB.
 */

const config = { api: { scopeEnforcement: "shadow" } } as AppConfig;

const identity: Identity = {
  userId: "user-123",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_1",
};

/**
 * `tools/list` as it crosses the wire. The client SDK's own parse drops fields
 * its `Tool` type does not know — the top-level `securitySchemes` among them —
 * so byte budgets and wire checks read the raw response.
 */
async function withClient<T>(use: (client: Client) => Promise<T>): Promise<T> {
  const ctx = {
    identity,
    ledgerWorkflow: {
      listLedgers: async () => [{ fullName: "alice/books" }],
    },
    services: {
      ledgerData: {
        getSourceFiles: async () => ["main.beancount"],
      },
    },
  } as unknown as McpRequestContext;
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = assembleMcpRegistry(ctx, config);
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
  try {
    return await use(client);
  } finally {
    await client.close();
    await server.close();
  }
}

const listToolsRaw = () =>
  withClient(
    async (client) =>
      (await client.request(
        { method: "tools/list" },
        z.looseObject({
          tools: z.array(z.looseObject({ name: z.string() })),
        }),
      )) as { tools: Record<string, unknown>[] },
  );

const listTools = () => withClient((client) => client.listTools());

const SELECTOR = /^(operation|op|action|verb|command|method)$/i;

/** Every property in a JSON Schema whose name says it picks an operation. */
function selectorPaths(schema: unknown, at = "$"): string[] {
  if (Array.isArray(schema))
    return schema.flatMap((item, i) => selectorPaths(item, `${at}[${i}]`));
  if (!schema || typeof schema !== "object") return [];
  return Object.entries(schema).flatMap(([key, value]) => {
    if (key !== "properties" || !value || typeof value !== "object")
      return selectorPaths(value, `${at}.${key}`);
    return Object.entries(value).flatMap(([name, property]) => [
      ...(SELECTOR.test(name) ? [`${at}.${name}`] : []),
      ...selectorPaths(property, `${at}.${name}`),
    ]);
  });
}

describe("MCP tool list", () => {
  it("describes every tool, prompt, resource template, and resource without steering the model or naming a plan", async () => {
    // Both connector directories review this text (ADR 019, 2026-10-09
    // amendment): it says what an entry does, never how the model should
    // behave, and never promotes a plan.
    const [{ tools }, { prompts }, { resourceTemplates }, { resources }] =
      await withClient((client) =>
        Promise.all([
          client.listTools(),
          client.listPrompts(),
          client.listResourceTemplates(),
          client.listResources(),
        ]),
      );
    expect(resourceTemplates.length).toBeGreaterThan(0);
    expect(resources.length).toBeGreaterThan(0);
    const texts: [string, string][] = [
      ...tools.map((t): [string, string] => [
        `tool:${t.name}`,
        `${t.title ?? ""} ${t.description ?? ""}`,
      ]),
      ...prompts.map((p): [string, string] => [
        `prompt:${p.name}`,
        `${p.title ?? ""} ${p.description ?? ""}`,
      ]),
      ...resourceTemplates.map((t): [string, string] => [
        `template:${t.name}`,
        `${t.title ?? ""} ${t.description ?? ""}`,
      ]),
      ...resources.map((r): [string, string] => [
        `resource:${r.uri}`,
        `${r.title ?? ""} ${r.description ?? ""}`,
      ]),
    ];
    const violations = texts.flatMap(([name, text]) => {
      const steering = STEERING_WORDING.test(text);
      const plan = PLAN_WORDING.test(text);
      return steering || plan ? [{ name, steering, plan }] : [];
    });
    expect(violations).toEqual([]);
  });

  it("carries every tool's title in its annotations, where the directory reads it", async () => {
    // Claude's connector portal flags a tool whose `annotations.title` is
    // missing even when the top-level `title` is set.
    const { tools } = await listTools();
    for (const tool of tools) {
      expect({ name: tool.name, title: tool.annotations?.title }).toEqual({
        name: tool.name,
        title: tool.title,
      });
      expect(tool.title?.trim().length).toBeGreaterThan(0);
    }
  });

  // Directory policy withholds these from MCP (ADR 019, 2026-10-09
  // amendment); GraphQL and REST keep them. One table instead of a case per
  // parity suite: nothing is registered, so nothing can reach a service.
  it.each([
    "manageApiKeys",
    "listPublicKeys",
    "managePublicKeys",
    "deleteAccount",
  ])("offers no %s tool and refuses a call by that name", async (name) => {
    await withClient(async (client) => {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).not.toContain(name);
      const result = await client.callTool({ name, arguments: {} });
      expect(result.isError).toBe(true);
    });
  });

  it.each([
    "beancount://account/public-keys",
    "beancount://account/public-key?keyId=1",
    "beancount://configuration/tier-quotas",
    "beancount://account/ai-cfo-usage",
  ])("serves no withheld resource at %s", async (uri) => {
    await withClient(async (client) => {
      const { resourceTemplates } = await client.listResourceTemplates();
      const path = uri.replace(/^beancount:\/\//, "").split("?")[0];
      expect(resourceTemplates.some((t) => t.uriTemplate.includes(path))).toBe(
        false,
      );
      await expect(client.readResource({ uri })).rejects.toThrow();
    });
  });

  it("starts with the read tools agents reach for first", () => {
    expect(MCP_TOOLS.slice(0, 5).map((tool) => tool.name)).toEqual([
      "runBqlQuery",
      "runBqlQueryStructured",
      "listLedgers",
      "checkLedger",
      "getLedgerContext",
    ]);
    for (const tool of MCP_TOOLS.slice(0, 5)) {
      expect(tool.annotations.readOnlyHint).toBe(true);
    }
  });

  it("keeps tools/list lean", async () => {
    // w2/m27 aimed for 25 KB but measured the real floor first: output
    // schemas alone are ~29 KB and ADR 0008 D8 requires them published, and
    // even deleting every output schema leaves ~33 KB — the nine directive
    // shapes behind addLedgerEntries are the shared REST contract and cannot
    // shrink on MCP alone. So the gate pins the achieved size (25 tools, down
    // from 28 with the compat shims gone and descriptions trimmed) instead of
    // an unreachable aspiration: growing it stays a decision.
    //
    // It grew from 61 KB to 63 KB when w4/069 restored `manageApiKeys`'s
    // advertised input — 1.4 KB, of which 0.4 KB is the ISO 8601 pattern for
    // `expiresAt`. w2/m27:t005 believed it had deleted that regex; what it had
    // actually done was publish the whole schema as `properties: {}`, so the
    // savings it recorded were the bug.
    //
    // 64 KB since w2/m32 added `refreshManagedPrices` (1.5 KB): a refresh is
    // an action, so it cannot be a resource. Its output schema types only the
    // three fields an agent acts on and defers the rest to the resource
    // template, which is what kept the growth to 1.5 KB instead of 2.6 KB.
    //
    // 66 KB since w1/m33 (ADR 019 D7) added `listBankConnections` (1.2 KB):
    // a tools-only host cannot otherwise reach the ids the bank tools need.
    // Its description names only the ids and the tools that take them.
    // 67 KB with `listStagedBankTransactions` (1.1 KB), the staged ids
    // `manageBankImport` submit/discard need and `sync` never returns.
    // 68 KB with `listPublicKeys` (0.9 KB), the keyId `managePublicKeys`
    // delete needs.
    //
    // 72 KB since w1/m33 (ADR 019 D2) published each tool's `securitySchemes`
    // twice — top level, where OpenAI's Apps SDK reference places it, and in
    // `_meta`, its documented mirror for clients that read only `_meta` (the
    // official client SDK strips unknown top-level fields): 4.1 KB across 30
    // tools. Measured on the raw response from here on, since the parsed one
    // no longer shows everything an agent pays for.
    //
    // 96 KB since w1/m38 split the grouped tools into one tool per operation
    // (ADR 019, 2026-10-18), measured at 96,458 bytes across 43 tools: the
    // two bank tools became eight, and ledger lifecycle, collaborators, pull
    // requests, file edits, and entry-source edits became three each. Each
    // entry-source tool publishes only its own result shape; the shared
    // union would have put the list about 8 KB over this line.
    //
    // 104 KB since w3-routine/m53 (ADR026) added the 44th tool, previewLedgerSetup,
    // and the setup specification on createLedger: measured at 100,992 bytes
    // across 44 tools after trimming the setup schema's descriptions.
    //
    // 105 KB since w23-routine/m2/t004 documented the journal filter language on the
    // `listLedgerEntries` filter property (syntax, fields, quoting rules):
    // measured at 106,896 bytes. The description is the shared
    // JOURNAL_FILTER_DESCRIPTION every surface publishes, so trimming it on
    // MCP alone would fork the contract the parity tests pin.
    //
    // 106 KB since w23-routine/m3/t001–t002 aliased `entry_hash` on the four entry
    // tools and `message`/`description` across the file tools: measured at
    // 107,718 bytes. Each alias carries one sentence naming the spelling's
    // home surface, which is the guidance the milestone exists to publish.
    //
    // 107 KB since w23-routine/m4/t003 published the delete-guard rule on
    // `deleteLedgerFiles`: measured at 108,640 bytes (baseline 108,286
    // before the shared DELETE_INCLUDE_GUARD_DESCRIPTION). The description
    // is the shared constant every surface publishes, so trimming it on
    // MCP alone would fork the contract the parity tests pin.
    //
    // 108 KB since w23-routine/m6/t010 added the `pad` entry variant and the
    // posting `totalPrice` field to the shared entry schema: measured at
    // 110,078 bytes. Both are typed-API surface the parity tests pin, so
    // trimming them on MCP alone would fork the contract.
    //
    // 110 KB since w23-routine/m7/t003 added the `dry_run` flag and the preview
    // sentence to the three entry-source tools: measured at 111,798 bytes.
    // The flag is typed-API surface the parity tests pin, so trimming it
    // on MCP alone would fork the contract.
    //
    // 111 KB since w23-routine/m8/t002-t003 aliased the bank id arguments toward
    // camelCase: measured at 112,847 bytes. The aliases are typed-API
    // surface the parity tests pin, so trimming them on MCP alone would
    // fork the contract.
    //
    // 112 KB since w23-routine/m9/t002 twinned the preview flag as dryRun on the
    // fourteen listed write tools: measured at 114,071 bytes. Each twin carries
    // one sentence naming the spelling's home surface, which is the
    // guidance the milestone exists to publish.
    //
    // 113 KB since w23-routine/m11/t002 twinned the object-key arguments on the
    // parse tools: measured at 114,778 bytes. Each twin carries one
    // sentence naming the spelling's home surface, which is the guidance
    // the milestone exists to publish.
    //
    // 115 KB since w23-routine/m13/t002 gave updateLedger the m7 preview dialect:
    // measured at 117,221 bytes. The input twins plus updateLedger's own
    // output (the ledger shape echoing dry_run with the rendered preview)
    // are the guidance agents need to preview before committing.
    //
    // 116 KB since w23-routine/m13/t004 gave the three collaborator tools the same
    // dialect: measured at 118,721 bytes. Same guidance, three more tools,
    // plus the star exclusion rationale.
    //
    // 117 KB since w23-routine/140 twinned the nested entry keys: measured at
    // 118,989 bytes. The source_account/total_price aliases plus their
    // descriptions are the guidance snake_case callers need to stop dying
    // in strict validation.
    //
    // 118 KB since w23-routine/158 documented the time clamp's open preservation:
    // measured at 119,811 bytes. The preserved-opens sentence is the
    // guidance agents need to stop reading `total` as in-window rows.
    //
    // 119 KB since w23-routine/173 stated the one-of rule on the eight bank tools'
    // and three file tools' alias pairs: measured at 120,961 bytes. "one is
    // required" on the alias field is the guidance agents need, since the
    // schema keeps both spellings optional (the owner chose documentation
    // over a required-ness change, w23-routine/172).
    //
    // 120 KB since w21/587 gave deleteLedgerFiles its opt-in
    // `remove_includes` (and alias): measured at 121,990 bytes. Both flags
    // plus the guard sentence naming them are how an agent learns it can
    // drop an exact include and delete in one call.
    //
    // 121 KB since w23-routine/219 gave every write result a `valid` verdict, so a
    // preview that returns new bean-check errors cannot be misread as clean:
    // measured at 123,477 bytes. The boolean rides each write tool's
    // `validation` output schema.
    //
    // 114 KB since w23-routine/m25, the first decrease: measured at 116,060 bytes
    // (-7.4 KB, -6.0%). The prose that every write tool repeated moved to
    // code comments and the server instructions: the `ledger` selector
    // sentence (39 tools) and the descriptions on the shared `wrote`,
    // `entryHashes`, `summary`, `source`, `line` and `checked` fields (13 write
    // tools); no field was removed. What is left is the floor: ~51 KB of
    // output schemas whose structure (the error object x44, the validation
    // object x13, the nine directive shapes) is published contract, ~13 KB of
    // tool prose that each names a rule an agent needs, and `securitySchemes`
    // twice (ADR 019 D2). The alias sentences naming each spelling's home
    // surface (w23-routine/m9) stayed: they are the guidance that milestone published.
    //
    // 115 KB since w23-routine/m31 declared the optional `code` on the published
    // bean-check error item (w23-routine/230): measured at 116,813 bytes (+753). The
    // handlers already returned it, and a schema-validating client rejected
    // the result because the item was `additionalProperties: false`, so the
    // bytes are contract, not prose.
    //
    // 116 KB since w1/227 gave the three file tools an optional `notLoaded`
    // list naming written ledger files that no loaded file includes:
    // measured at 118,156 bytes. Bank tool text naming each row's own id
    // (w1/224) had taken the list to just under 115 KB; the field, with a
    // one-line description, is the contract the note asked for.
    //
    // 124 KB since w23-routine/m42 added revertCommit, the undo of one commit, and a
    // `commit` sha on the write results that make one (the file tools,
    // appendLedgerText, renameLedgerFile): measured at 122,288 bytes. The new
    // tool is the larger part (its input and its write outcome); the sha is one
    // optional string with a short description on each write result, which is
    // how an agent that only calls tools learns what to pass to revertCommit.
    //
    // 128 KB since w1/m43 added renameAccount: measured at 130,013 bytes
    // (+7.7 KB). Nearly all of it is the shared write outcome (the validation
    // object and the error item) every write tool publishes, plus the changed
    // lines and bank mappings a reviewer of the rename needs; its prose was
    // cut to one paragraph shared with REST and GraphQL.
    //
    // 134 KB since w1/m45 added moveEntrySources: the tool is 4,433 bytes, in
    // line with deleteEntrySources (3,990), and most of it is again the shared
    // write outcome. Its prose was cut to one paragraph shared with REST and
    // GraphQL; m44's include_source option had taken the list to ~130.8 KB.
    //
    // 135 KB since w31-routine/143 told runBqlQuery that getprice() and convert()
    // chain through a third currency where bean-query answers NULL: measured
    // at 137,446 bytes (+237). The list sat 7 bytes under 134 KB, and the
    // sentence is the one place an agent that only reads tools learns why a
    // hosted rate disagrees with its local bean-query.
    //
    // 136 KB since w31-routine/150 had revertCommit move a rename's bank mappings
    // back: measured at 138,621 bytes (+571). The list sat 190 bytes under
    // 135 KB. Nearly all of it is the bankMappings item schema, shared with
    // renameAccount, without which an agent that only calls tools cannot tell
    // that a mapping still names the new account after the undo. Its prose is
    // one line, and the tool description adds none.
    //
    // 137 KB since w31-routine/225 described `setup.historyStart` on createLedger and
    // previewLedgerSetup: measured at 139,646 bytes (+490). The list sat 108
    // bytes under 136 KB. The sentence is the shared HISTORY_START_DESCRIPTION
    // REST and GraphQL publish too, and the only place an agent that only reads
    // tools learns that an omitted day is the server's UTC date, already the
    // user's tomorrow in the Americas' evening, so it must send the local date.
    //
    // 138 KB since w31-routine/339 said whose date the relative `time` words and BQL
    // `today()` read: measured at 140,859 bytes (+749). The list sat 178 bytes
    // under 137 KB. The sentences are the shared RELATIVE_TIME_DESCRIPTION
    // (on listLedgerEntries' `time`) and BQL_TODAY_DESCRIPTION (on both BQL
    // tools) that REST and GraphQL publish too. No read takes the caller's date
    // or zone (w21/857), so they are the only place an agent that only reads
    // tools learns that `day` can be the user's tomorrow and an empty period
    // is not proof of no spending.
    //
    // 139 KB since w31-routine/470 paged checkLedger's errors: measured at
    // 141,610 bytes (+424). The list sat 126 bytes under 138 KB. Nearly all
    // of it is the `limit` and `offset` inputs, `errorCount` and the shared
    // page signal in the output; the description adds one clause and the
    // inputs carry none. Without them a ledger with 1,000 errors returned
    // 208 KB in one result, and an agent had no smaller request to make.
    //
    // 140 KB since w31-routine/675 said what a pending staged row becomes:
    // measured at 142,459 bytes (+133). The list sat 10 bytes under 139 KB.
    // It is one sentence on listStagedBankTransactions, naming the two row
    // fields that no output schema publishes: without it an agent could not
    // tell that an imported pending charge comes back under a new id.
    const { tools } = await listToolsRaw();
    const bytes = Buffer.byteLength(JSON.stringify(tools), "utf8");
    expect(bytes).toBeLessThan(140 * 1024);
  });

  // w23-routine/173: the schema keeps both spellings of an alias pair optional (the
  // owner chose documentation over a required-ness change, w23-routine/172), so the
  // listing itself has to say that one of them is required.
  it.each([
    ["syncBankTransactions", "item_id"],
    ["reconcileBankAccounts", "item_id"],
    ["refreshBankConnection", "item_id"],
    ["unlinkBankConnection", "item_id"],
    ["mapBankAccount", "account_id"],
    ["mapBankAccount", "ledger_account"],
    ["setBankAccountCurrency", "account_id"],
    ["discardStagedBankTransactions", "transaction_ids"],
    ["createLedgerFiles", "message"],
    ["updateLedgerFiles", "message"],
    ["deleteLedgerFiles", "message"],
  ])("says one of the pair is required on %s.%s", async (name, alias) => {
    const { tools } = await listToolsRaw();
    const input = tools.find((entry) => entry.name === name)?.inputSchema as
      | { properties?: Record<string, { description?: string }> }
      | undefined;
    expect(input?.properties?.[alias]?.description).toContain(
      "one is required",
    );
  });

  // w23-routine/m7/t006: every mutation preview flag is advertised where agents
  // look — tools/list — not just accepted when sent. Both hosts read the
  // same listing, so this pins the instructions Claude Code and Codex see.
  it.each([
    ["addLedgerEntries", "preview"],
    ["updateEntrySource", "preview"],
    ["deleteEntrySource", "preview"],
    ["deleteEntrySources", "preview"],
    // w1/m45: a move's preview is each moved entry's text at its old file.
    ["moveEntrySources", "preview"],
    ["renameLedgerFile", "preview"],
    // w1/m43: a rename's preview is every line it would change.
    ["renameAccount", "files"],
    // w23-routine/m42: the preview of an undo is the list of files it would restore.
    ["revertCommit", "files"],
    // w23-routine/m13/t002: lifecycle previews join the same dialect.
    ["updateLedger", "preview"],
  ])(
    "advertises the dry_run preview flag on %s",
    async (name, previewField) => {
      const { tools } = await listToolsRaw();
      const tool = tools.find((entry) => entry.name === name);
      expect(tool?.description).toContain(
        "dry_run previews without committing",
      );
      const input = tool?.inputSchema as
        | { properties?: Record<string, { description?: string }> }
        | undefined;
      expect(input?.properties?.dry_run?.description).toBe(
        PREVIEW_FLAG_DESCRIPTION,
      );
      // w23-routine/m9/t002: the dryRun twin is advertised alongside, naming home.
      expect(input?.properties?.dryRun?.description).toBe(
        "Alias of dry_run, as REST and GraphQL spell it.",
      );
      const output = tool?.outputSchema as
        | {
            properties?: Record<
              string,
              { properties?: Record<string, unknown> }
            >;
          }
        | undefined;
      // The echo and the preview the flag returns.
      expect(Object.keys(output?.properties?.result?.properties ?? {})).toEqual(
        expect.arrayContaining(["dry_run", previewField]),
      );
    },
  );

  it("exposes each operation as its own tool, never behind a selector argument", async () => {
    // OpenAI's app-directory scan refuses a tool that "appears to execute
    // operations that are not individually exposed" (ADR 019, 2026-10-18).
    // A dispatcher shows itself as an argument naming which operation to run,
    // at the top level or inside each item of a batch.
    const { tools } = await listTools();
    const selectors = tools.flatMap((tool) =>
      selectorPaths(tool.inputSchema).map((path) => `${tool.name}: ${path}`),
    );
    expect(selectors).toEqual([]);
  });

  it("publishes all four annotations on every tool", async () => {
    const { tools } = await listTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(typeof tool.annotations?.readOnlyHint).toBe("boolean");
      expect(typeof tool.annotations?.destructiveHint).toBe("boolean");
      expect(typeof tool.annotations?.idempotentHint).toBe("boolean");
      expect(typeof tool.annotations?.openWorldHint).toBe("boolean");
    }
  });

  it("keeps the complete reviewer annotation matrix equal to tools/list", async () => {
    const { tools } = await listToolsRaw();
    const hints = [
      "readOnlyHint",
      "destructiveHint",
      "idempotentHint",
      "openWorldHint",
    ] as const;
    // The reviewer contract is authored from the service effects, rather
    // than generated from the descriptors. New tools and changed hints must
    // receive the same complete review before their public snapshot changes.
    const actual = Object.fromEntries(
      tools.map((tool) => [
        tool.name,
        Object.fromEntries(
          hints.map((hint) => [
            hint,
            (tool.annotations as Record<string, unknown>)?.[hint],
          ]),
        ),
      ]),
    );
    expect(actual).toEqual(
      Object.fromEntries(
        annotationReview.tools.map((tool) => [tool.name, tool.annotations]),
      ),
    );
  });

  // Review semantics follow every allowed branch, including removal hidden
  // behind a rename, receipt promotion, bank sync, or personal toggle.
  it.each([
    "renameLedgerFile",
    "renameAccount",
    "moveEntrySources",
    "revertCommit",
    "insertReceiptTransaction",
    "syncBankTransactions",
    "setLedgerStar",
  ])("advertises destructive effects on %s", async (name) => {
    const { tools } = await listToolsRaw();
    expect(tools.find((tool) => tool.name === name)?.annotations).toMatchObject(
      {
        readOnlyHint: false,
        destructiveHint: true,
      },
    );
  });

  it("serves no GraphQL/REST compat shim on MCP", async () => {
    const { tools } = await listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).not.toContain("addLegacyEntries");
    expect(names).not.toContain("listApiKeys");
    expect(names).not.toContain("createApiKey");
    expect(names).not.toContain("revokeApiKey");
    // Withdrawn by directory policy, not folded (ADR 019, 2026-10-09).
    expect(names).not.toContain("manageApiKeys");
  });

  /**
   * A tool's advertised input is the only thing an agent can read before it
   * calls (w4/069). `manageApiKeys` published `{"type":"object",
   * "properties":{}}` for a week because its schema was wrapped in
   * `z.preprocess`, which the SDK's JSON-Schema conversion sees as opaque —
   * the runtime still refused a bad call, so nothing else noticed.
   */
  it("advertises the arguments of every tool that takes some", async () => {
    // The one tool that genuinely takes no arguments; everything else has to
    // publish its fields.
    const noArguments = new Set(["deleteAccount"]);
    const { tools } = await listTools();
    for (const tool of tools) {
      const properties = Object.keys(tool.inputSchema.properties ?? {});
      if (noArguments.has(tool.name)) {
        expect(properties).toEqual([]);
      } else {
        expect({ tool: tool.name, properties }).toEqual({
          tool: tool.name,
          properties: expect.arrayContaining([expect.any(String)]),
        });
      }
    }
  });
});

/**
 * Per-tool `securitySchemes` (ADR 019 D2): derived from `VERB_TABLE`, never
 * hand-written, published top-level and mirrored in `_meta`.
 */
/**
 * Tools this server used to serve. Each is gone for a recorded reason, so its
 * name must neither answer a call nor be suggested by anything the server
 * says: a description naming one sends the model to a dead end.
 */
const RETIRED_TOOLS = [
  // Split into one tool per operation (ADR 019, 2026-10-18; w1/m38).
  "editLedgerFiles",
  "editEntrySource",
  "manageBankImport",
  "manageBankConnection",
  "managePullRequests",
  "manageLedgers",
  "manageLedgerCollaborators",
  // Renamed for what it does: a merge, not a review verdict (w1/172).
  "approvePullRequest",
  // Withdrawn by directory policy (ADR 019, 2026-10-09; w1/m36).
  "manageApiKeys",
  "listPublicKeys",
  "managePublicKeys",
  "deleteAccount",
];

describe("retired MCP tools", () => {
  it.each(RETIRED_TOOLS)(
    "answers %s as an unknown tool and points at tools/list",
    async (name) => {
      const result = await withClient((client) =>
        client.callTool({ name, arguments: {} }),
      );
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        ok: false,
        error: {
          code: "NOT_FOUND",
          hint: expect.stringContaining("tools/list"),
        },
      });
    },
  );

  it("are named by no tool, resource, or instruction the server publishes", async () => {
    const served = await withClient(async (client) => [
      JSON.stringify(await client.listTools()),
      JSON.stringify(await client.listResourceTemplates()),
      JSON.stringify(await client.listResources()),
      JSON.stringify(await client.listPrompts()),
      client.getInstructions() ?? "",
    ]);
    const text = served.join("\n");
    expect(
      RETIRED_TOOLS.filter((name) => new RegExp(`\\b${name}\\b`).test(text)),
    ).toEqual([]);
  });
});

describe("MCP tool security schemes", () => {
  it("publishes each tool's derived scheme top-level and in _meta", async () => {
    const { tools } = await listToolsRaw();
    expect(tools).toHaveLength(MCP_TOOLS.length);
    for (const tool of tools) {
      const expected = mcpToolSecuritySchemes(String(tool.name));
      expect(tool.securitySchemes).toEqual(expected);
      expect(
        (tool._meta as { securitySchemes?: unknown }).securitySchemes,
      ).toEqual(expected);
    }
  });

  it("asks for the scope of the tool's most privileged verb", () => {
    expect(mcpToolSecuritySchemes("runBqlQuery")).toEqual([
      { type: "oauth2", scopes: ["ledger.read"] },
    ]);
    expect(mcpToolSecuritySchemes("syncBankTransactions")).toEqual([
      { type: "oauth2", scopes: ["ledger.write"] },
    ]);
    expect(mcpToolSecuritySchemes("unlinkBankConnection")).toEqual([
      { type: "oauth2", scopes: ["ledger.admin"] },
    ]);
    expect(mcpToolSecuritySchemes("deleteLedger")).toEqual([
      { type: "oauth2", scopes: ["ledger.admin"] },
    ]);
    // A tool binding several verbs of different classes declares the strongest.
    expect(
      mcpToolSecuritySchemes("mixed", [
        { mcp: "mixed", class: "read" },
        { mcp: "mixed", class: "admin" },
        { mcp: "mixed", class: "write" },
      ]),
    ).toEqual([{ type: "oauth2", scopes: ["ledger.admin"] }]);
  });

  // w31-routine/004: three tools budgeted as writes declared `ledger.write`, so a host
  // holding `ledger.read` was told to ask for more than the server requires.
  it("declares, for every tool, the scope its verbs' credential requirements need", async () => {
    const { tools } = await listToolsRaw();
    const mismatched = tools.flatMap((tool) => {
      // The PDP action's capability when the verb has one, else its op class.
      const needed = VERB_TABLE.filter((entry) => entry.mcp === tool.name).map(
        (entry) =>
          entry.authorizationAction
            ? authorizationActionCredentialCapability(entry.authorizationAction)
            : entry.class,
      );
      const strongest = (["admin", "write", "read"] as const).find((level) =>
        needed.includes(level),
      );
      const expected = strongest ? [`ledger.${strongest}`] : [];
      const declared = (tool.securitySchemes as McpSecurityScheme[]).flatMap(
        (scheme) => (scheme.type === "oauth2" ? (scheme.scopes ?? []) : []),
      );
      return JSON.stringify(declared) === JSON.stringify(expected)
        ? []
        : [{ tool: tool.name, declared, expected }];
    });
    expect(mismatched).toEqual([]);
  });

  it.each(["parseFile", "parseReceipt", "generateTempAssetUploadUrl"])(
    "declares ledger.read for %s while it keeps its write rate budget",
    (tool) => {
      expect(mcpToolSecuritySchemes(tool)).toEqual([
        { type: "oauth2", scopes: ["ledger.read"] },
      ]);
      expect(classifyOp(mcpOpId(tool)).class).toBe("write");
    },
  );

  it("follows a verb's PDP action over its op class", () => {
    expect(
      mcpToolSecuritySchemes("budgeted", [
        {
          mcp: "budgeted",
          class: "write",
          authorizationAction: AUTHORIZATION_ACTIONS.TEMP_ASSET_UPLOAD_CREATE,
        },
      ]),
    ).toEqual([{ type: "oauth2", scopes: ["ledger.read"] }]);
    // An action that checks no capability needs an OAuth grant, not a scope.
    expect(
      mcpToolSecuritySchemes("unscoped", [
        {
          mcp: "unscoped",
          class: "admin",
          authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_STATUS_READ,
        },
      ]),
    ).toEqual([{ type: "oauth2" }]);
  });

  it("declares OAuth without a scope for session-only tools, and allows anonymous public ones", () => {
    expect(
      mcpToolSecuritySchemes("sessionOnly", [
        { mcp: "sessionOnly", class: "session-only" },
      ]),
    ).toEqual([{ type: "oauth2" }]);
    expect(
      mcpToolSecuritySchemes("open", [{ mcp: "open", class: "public" }]),
    ).toEqual([{ type: "noauth" }, { type: "oauth2" }]);
  });
});
