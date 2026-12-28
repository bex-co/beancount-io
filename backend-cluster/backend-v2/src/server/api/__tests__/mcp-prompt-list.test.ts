import "reflect-metadata";
import { existsSync } from "node:fs";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { McpError } from "@modelcontextprotocol/sdk/types.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { assembleMcpRegistry } from "../composition-root";
import { MCP_PROMPTS } from "@/features/ai-agent/api/mcp-prompts";
import { MCP_TOOLS } from "@/features/ai-agent/api/mcp-tools";
import { MCP_RESOURCES } from "@/features/ai-agent/api/mcp-resources";
import { LEDGER_OPTIONS_READS } from "@/features/ledger/api/rest/v1/options-handler";
import { LEDGER_NAME_RULE, LEDGER_OWNER_RULE } from "@/shared/ledger-slug";
import { JSON_RPC_INVALID_PARAMS } from "@/features/ai-agent/api/mcp-errors";
import { ARGUMENT_LIMITS } from "@/shared/argument-limits";
import { isMcpHandshakeMessage } from "@/features/ai-agent/api/mcp-rate-policy";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { AppConfig } from "@/config/config";
import type { Identity } from "../identity";

/**
 * The prompt surface (w2/008).
 *
 * Hosted agents cannot see `skills/`, so the ledger playbooks reach them as
 * MCP prompts or not at all. What is asserted here is what the field audit
 * found agents getting wrong unaided: that the playbooks are advertised, that
 * they name tools that actually exist, that they carry the refusals (no
 * invented accounts, no fabricated entries, no unconfirmed writes), and that a
 * pinned credential is told its ledger rather than told to go find one.
 */

const config = { api: { scopeEnforcement: "shadow" } } as AppConfig;

const unpinned: Identity = {
  userId: "user-123",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_1",
};

const pinned: Identity = { ...unpinned, ledgerScope: "alice/personal" };

/**
 * A playbook's prose with line breaks and indentation collapsed, so phrase
 * assertions survive the source being rewrapped.
 */
const prose = (text: string): string => text.replace(/\s+/g, " ");

/** A prompt message carries text or it is not a playbook. */
function textOf(content: { type: string }): string {
  expect(content.type).toBe("text");
  return (content as unknown as { text: string }).text;
}

async function withClient<T>(
  identity: Identity,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const ctx = { identity } as unknown as McpRequestContext;
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = assembleMcpRegistry(ctx, config);
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
  try {
    return await run(client);
  } finally {
    await client.close();
    await server.close();
  }
}

describe("MCP prompts", () => {
  it("advertises the prompts capability and the four ledger playbooks", async () => {
    const listed = await withClient(pinned, (client) => client.listPrompts());
    expect(listed.prompts.map((prompt) => prompt.name).sort()).toEqual([
      "categorize-imports",
      "close-month",
      "reconcile-account",
      "spending-report",
    ]);
    for (const prompt of listed.prompts) {
      expect(prompt.description).toBeTruthy();
    }
  });

  it("returns a playbook when the caller supplies no argument values", async () => {
    // Every argument is optional, so a client that knows nothing but the
    // prompt's name still gets a usable procedure. Omitting `arguments`
    // altogether is covered separately below.
    for (const descriptor of MCP_PROMPTS) {
      const result = await withClient(pinned, (client) =>
        client.getPrompt({ name: descriptor.name, arguments: {} }),
      );
      const [message] = result.messages;
      expect(message.role).toBe("user");
      // Substantive enough to be a procedure rather than a title.
      expect(textOf(message.content).length).toBeGreaterThan(500);
    }
  });

  it("names only tools and resources this server actually exposes", async () => {
    const toolNames = new Set(MCP_TOOLS.map((tool) => tool.name));
    // `uriTemplate` is the path alone; query parameters are declared separately.
    const templates = MCP_RESOURCES.map((resource) => resource.uriTemplate);
    for (const descriptor of MCP_PROMPTS) {
      const text = descriptor.build({}, pinned);
      // Backticked identifiers in camelCase are tool references; a playbook
      // that names a tool we removed sends the agent somewhere that 404s.
      for (const [, cited] of text.matchAll(/`([a-z]+[A-Z][A-Za-z]+)`/g)) {
        expect(toolNames.has(cited)).toBe(true);
      }
      // A cited resource must be a registered template, not merely shaped like
      // one: `beancount://{owner}/{name}/bank/list` passed a prefix check while
      // the server answered "Resource not found".
      const cited = [...text.matchAll(/`beancount:\/\/([^`\s]+)`/g)].map(
        ([, uri]) => `beancount://${uri}`,
      );
      expect(cited).toHaveLength(text.match(/beancount:\/\//g)?.length ?? 0);
      for (const uri of cited) {
        expect(templates).toContain(uri);
      }
    }
  });

  /**
   * The import playbook said rejected rows are removed with
   * `operation: "discard"`, an argument of the retired `manageBankImport`;
   * no tool takes `operation` since the bank operations became tools of their
   * own, so the call it prescribed would be refused (w5/m5/t004).
   */
  it("prescribes only arguments some tool accepts", () => {
    const accepted = new Set(
      MCP_TOOLS.flatMap((tool) =>
        Object.keys(
          (tool.inputSchema as unknown as { shape: Record<string, unknown> })
            .shape,
        ),
      ),
    );
    for (const descriptor of MCP_PROMPTS) {
      const text = descriptor.build({}, pinned);
      for (const [, argument] of text.matchAll(/`([a-z][a-z_]*): [^`]*`/g)) {
        expect({
          prompt: descriptor.name,
          argument,
          accepted: accepted.has(argument),
        }).toEqual({
          prompt: descriptor.name,
          argument,
          accepted: true,
        });
      }
    }
  });

  /**
   * w1/207. The playbooks said to append and then read `validation.newErrors`
   * from the result, but a commit that adds errors is refused VALIDATION_FAILED
   * with no `validation` and writes nothing — the reconcile batch's
   * transactions included. They now preview first and say so.
   */
  it("previews writes and states that a refused commit writes nothing", () => {
    const text = (name: string) =>
      prose(
        MCP_PROMPTS.find((descriptor) => descriptor.name === name)!.build(
          {},
          pinned,
        ),
      );
    // Every playbook that writes carries the ground rules; the read-only
    // spending report carries neither.
    const writers = MCP_PROMPTS.map((descriptor) => descriptor.name).filter(
      (name) => text(name).includes("Ground rules for this playbook"),
    );
    expect(writers).toEqual(
      expect.arrayContaining([
        "close-month",
        "reconcile-account",
        "categorize-imports",
      ]),
    );
    for (const name of writers) {
      expect(text(name)).toContain(
        "Preview every ledger write with `dry_run: true`",
      );
      expect(text(name)).not.toContain(
        "read `validation.newErrors` from the result or call",
      );
    }
    const reconcile = text("reconcile-account");
    expect(reconcile).toContain(
      "one `addLedgerEntries` call with `dry_run: true`",
    );
    expect(reconcile).toContain(
      "A commit whose assertion fails is refused `VALIDATION_FAILED` and writes nothing, the transactions included",
    );
    expect(reconcile).toContain("otherwise only the confirmed transactions");
    expect(text("categorize-imports")).toContain(
      "a commit that would add bean-check errors is refused `VALIDATION_FAILED` and writes nothing",
    );
  });

  it("points the import playbook at the bank resources it needs", () => {
    const text = prose(
      MCP_PROMPTS.find(
        (descriptor) => descriptor.name === "categorize-imports",
      )!.build({}, pinned),
    );
    expect(text).toContain("beancount://{owner}/{name}/banks");
    expect(text).toContain(
      "beancount://{owner}/{name}/bank-transactions/unsynced",
    );
    // Listing banks is an admin read; an ordinary ledger key must still have a
    // path forward, and an empty staging area must end the playbook honestly.
    expect(text).toContain(
      "reading it requires a credential with `ledger.admin`",
    );
    expect(text).toContain("If staging is empty, say so");
    // Falling back to an account the ledger lacks would contradict the
    // never-invent-an-account rule the same playbook states.
    expect(text).toMatch(
      /Expenses:Uncategorized` only if the ledger already has/,
    );
  });

  /**
   * w31-routine/642. A ledger can rename its roots (`option "name_expenses"
   * "Gastos"`), and the spending playbook said to select `^Expenses:` on every
   * ledger: on such a ledger its query found no rows, and the playbook's own
   * "never estimate" pushed the agent to report a month without spending. The
   * text is static, so it names where the ledger's roots are read instead.
   */
  it("selects the ledger's own account roots rather than the default names", () => {
    const text = (name: string) =>
      prose(
        MCP_PROMPTS.find((descriptor) => descriptor.name === name)!.build(
          {},
          pinned,
        ),
      );
    const spending = text("spending-report");
    expect(spending).toContain(
      "Read `beancount://{owner}/{name}/options` for the account roots",
    );
    expect(spending).toContain(
      'unless the ledger renames them with `option "name_expenses"` or `option "name_income"`',
    );
    expect(spending).toContain(
      "Select the ledger's expenses root to mean spending (`^Expenses:`, or `^Gastos:` where the root is renamed)",
    );
    expect(spending).toContain("Name the root in your answer");
    expect(spending).toContain(
      "Accounts under the income root accumulate negative",
    );
    expect(spending).not.toContain("Select `^Expenses:` to mean spending");
    // The fields the playbook names are the ones that resource returns.
    const options = LEDGER_OPTIONS_READS.find(
      (read) => read.segment === "options",
    )!.schema as unknown as { shape: Record<string, unknown> };
    const cited = [...spending.matchAll(/\b(name[A-Z][a-z]+)\b/g)].map(
      ([, field]) => field,
    );
    expect(cited).toEqual(["nameExpenses", "nameIncome"]);
    for (const field of cited)
      expect(Object.keys(options.shape)).toContain(field);

    expect(text("categorize-imports")).toContain(
      'under an expenses root renamed by `option "name_expenses"`, that root\'s own, such as `Gastos:Uncategorized`',
    );
    expect(text("close-month")).toContain(
      "over the ledger's own income and expenses roots (`beancount://{owner}/{name}/options` names them",
    );
  });

  /**
   * The refusals are asserted as an envelope rather than as prose (w4/070).
   * They used to be the SDK's own: `argsSchema` carried the patterns, so the
   * SDK refused before this server ran and the agent got `-32602` with no
   * `data.code`, no hint, and `MCP error -32602:` stamped on twice.
   */
  it.each([
    ["close-month", { month: "banana" }, "month must be YYYY-MM"],
    // The same spelling rule, and the same refusal, every tool enforces: the
    // slug rule the value broke, not "no ledger" (w23-routine/m38, w1/235).
    [
      "spending-report",
      { ledger: "not a ledger" },
      "Invalid ledger ID: must contain '/' separator",
    ],
    ["spending-report", { ledger: "alice/personal?x" }, LEDGER_NAME_RULE],
    ["spending-report", { ledger: "Alice /personal" }, LEDGER_OWNER_RULE],
  ])(
    "refuses %s with %j instead of folding it into the playbook",
    async (name, args, message) => {
      const error = await withClient(pinned, (client) =>
        client
          .getPrompt({ name, arguments: args })
          .then(() => undefined)
          .catch((caught: unknown) => caught as McpError),
      );
      expect(error?.code).toBe(JSON_RPC_INVALID_PARAMS);
      expect(error?.data).toMatchObject({
        code: "BAD_USER_INPUT",
        message,
        hint: expect.any(String),
      });
      // Exactly one prefix, added by the client on receipt, then the code and
      // the hint, as a tool refusal's text leads.
      expect(error?.message).toBe(
        `MCP error ${JSON_RPC_INVALID_PARAMS}: BAD_USER_INPUT: ${message}\nHint: ${(error?.data as { hint: string }).hint}`,
      );
    },
  );

  /**
   * w5/045. An unknown name never reached a callback of ours: the SDK refused
   * it as its own `McpError` — no `data.code`, no hint, and a message the
   * client prefixed a second time.
   */
  it("refuses an unknown prompt name as a coded, hinted NOT_FOUND", async () => {
    const error = await withClient(pinned, (client) =>
      client
        .getPrompt({ name: "no-such-prompt", arguments: {} })
        .then(() => undefined)
        .catch((caught: unknown) => caught as McpError),
    );
    expect(error?.code).toBe(-32002);
    expect(error?.data).toMatchObject({
      code: "NOT_FOUND",
      hint: expect.stringContaining("prompts/list"),
    });
    expect((error?.data as { message: string }).message).toContain(
      "no-such-prompt",
    );
    // Exactly one prefix, added by the client on receipt.
    expect(error?.message.match(/MCP error/g)).toHaveLength(1);
  });

  it("builds a playbook fetched with no arguments at all", async () => {
    const result = await withClient(pinned, (client) =>
      client.getPrompt({ name: "close-month" }),
    );
    expect(textOf(result.messages[0].content).length).toBeGreaterThan(500);
  });

  it("still builds the playbook when the arguments are well formed", async () => {
    const valid = await withClient(pinned, (client) =>
      client.getPrompt({
        name: "close-month",
        arguments: { month: "2026-08" },
      }),
    );
    expect(textOf(valid.messages[0].content)).toContain("2026-08");
  });

  /**
   * w31-routine/011. A client form submits an unfilled optional field as `""`; on the
   * wire that refused `month` and `ledger` and blanked the others. Each prompt
   * fetched with every argument empty is the one fetched with none.
   */
  it("serves every argument sent as an empty string as if it were omitted", async () => {
    await withClient(unpinned, async (client) => {
      for (const descriptor of MCP_PROMPTS) {
        const omitted = await client.getPrompt({ name: descriptor.name });
        const empty = await client.getPrompt({
          name: descriptor.name,
          arguments: Object.fromEntries(
            Object.keys(descriptor.argsSchema).map((arg) => [arg, ""]),
          ),
        });
        expect(textOf(empty.messages[0].content)).toBe(
          textOf(omitted.messages[0].content),
        );
      }
    });
  });

  /**
   * w31-routine/074. Whitespace-only values on free-text optional arguments count as
   * omitted over the MCP wire, while whitespace-only fixed-shape arguments
   * (`month`, `ledger`) stay refused with BAD_USER_INPUT.
   */
  it("treats whitespace-only free-text arguments as omitted over prompts/get", async () => {
    const fixedShape = new Set(["month", "ledger"]);
    await withClient(unpinned, async (client) => {
      for (const descriptor of MCP_PROMPTS) {
        const freeTextArgs = Object.keys(descriptor.argsSchema).filter(
          (arg) => !fixedShape.has(arg),
        );
        if (freeTextArgs.length === 0) continue;
        const omitted = await client.getPrompt({ name: descriptor.name });
        const whitespace = await client.getPrompt({
          name: descriptor.name,
          arguments: Object.fromEntries(
            freeTextArgs.map((arg) => [arg, "   "]),
          ),
        });
        expect(textOf(whitespace.messages[0].content)).toBe(
          textOf(omitted.messages[0].content),
        );
      }
    });
  });

  /**
   * w6/015. The reconcile and close playbooks told an agent to pass a
   * `description` to `addLedgerEntries`, whose strict input has none — the
   * call they prescribed would be refused. Only the file tools take one.
   */
  it("prescribes a description only to the write tool that accepts one", () => {
    const accepts = (tool: string) =>
      "description" in
      (
        MCP_TOOLS.find((descriptor) => descriptor.name === tool)!
          .inputSchema as unknown as { shape: Record<string, unknown> }
      ).shape;
    expect(accepts("addLedgerEntries")).toBe(false);
    expect(accepts("createLedgerFiles")).toBe(true);
    expect(accepts("updateLedgerFiles")).toBe(true);

    const playbook = (name: string) =>
      prose(
        MCP_PROMPTS.find((descriptor) => descriptor.name === name)!.build(
          {},
          pinned,
        ),
      );
    expect(playbook("reconcile-account")).not.toContain("`description`");

    const close = playbook("close-month");
    // Each sentence that hands the report over as a description names only
    // the tool that accepts one.
    const sentences = close
      .split(/(?<=\.)\s/)
      .filter((sentence) => sentence.includes("`description`"));
    expect(sentences.length).toBeGreaterThan(0);
    for (const sentence of sentences)
      expect(sentence).not.toMatch(/addLedgerEntries`[^.]*`description`/);
    expect(close).toContain("`addLedgerEntries` takes no description");
    expect(close).toContain("never make an edit only to carry it");
    expect(close).toContain("leave the ledger untouched");
  });

  it("makes the close report state whether the month is actually closed", () => {
    const text = prose(
      MCP_PROMPTS.find(
        (descriptor) => descriptor.name === "close-month",
      )!.build({}, pinned),
    );
    expect(text).toContain("`Close status: incomplete`");
    expect(text).toMatch(/any unverified account is incomplete/);
    expect(text).not.toMatch(
      /If nothing remains to write, say the close is complete/,
    );
  });

  it("names the customer skill each playbook rewrites, and that skill exists", () => {
    const repoRoot = path.resolve(__dirname, "../../../../../..");
    for (const descriptor of MCP_PROMPTS) {
      const [, source] =
        descriptor
          .build({}, pinned)
          .match(/Playbook source: (skills\/[\w-]+\/SKILL\.md)/) ?? [];
      expect(source).toBeDefined();
      expect(existsSync(path.join(repoRoot, source as string))).toBe(true);
    }
  });

  it("carries the refusals that make a playbook safe to hand an agent", async () => {
    for (const descriptor of MCP_PROMPTS) {
      const text = prose(descriptor.build({}, pinned));
      if (descriptor.name === "spending-report") {
        expect(text).toMatch(/read-only/i);
        expect(text).toMatch(/never estimate/i);
        // w1/230: `cost(position)` left an `@`-priced EUR charge in EUR, so
        // "what did I spend" came out as two currencies (w5/358 for the skill).
        expect(text).toContain(
          "use `sum(weight)` for an operating-currency total",
        );
        expect(text).not.toContain("use `cost(position)` for currency totals");
        continue;
      }
      expect(text).toMatch(/never invent an account/i);
      expect(text).toMatch(/fabricate|never write before an explicit yes/i);
      expect(text).toMatch(/newErrors|checkLedger/);
    }
  });

  // w1/234: the playbook echoed `Alice/books` into every call it asked for.
  it("passes on the canonical spelling of the ledger it was given", () => {
    for (const descriptor of MCP_PROMPTS) {
      const text = descriptor.build({ ledger: "Alice/personal" }, unpinned);
      expect(text).toContain('Pass `ledger: "alice/personal"`');
      expect(text).not.toContain("Alice/personal");
    }
  });

  it("tells a pinned credential its ledger and an unpinned one to select one", async () => {
    for (const descriptor of MCP_PROMPTS) {
      expect(descriptor.build({}, pinned)).toContain("alice/personal");
      const open = descriptor.build({}, unpinned);
      expect(open).toContain("listLedgers");
      expect(open).toContain("ledger: owner/name");
    }
  });

  it("folds the caller's arguments into the playbook", async () => {
    const close = await withClient(pinned, (client) =>
      client.getPrompt({
        name: "close-month",
        arguments: { month: "2026-06" },
      }),
    );
    expect(textOf(close.messages[0].content)).toContain("2026-06");

    const reconcile = await withClient(pinned, (client) =>
      client.getPrompt({
        name: "reconcile-account",
        arguments: {
          account: "Assets:Bank:Checking",
          statement: "2026-06-01,-12.34,COFFEE",
        },
      }),
    );
    const text = textOf(reconcile.messages[0].content);
    expect(text).toContain("Assets:Bank:Checking");
    expect(text).toContain("COFFEE");
  });

  it("refuses to route a pinned credential at a ledger outside its pin", async () => {
    // The prompt is text, so selection here is advisory — but a playbook that
    // echoed an unreachable ledger would read as an instruction, and the agent
    // would spend its first calls discovering by 403 what this line can say.
    for (const descriptor of MCP_PROMPTS) {
      const text = descriptor.build({ ledger: "mallory/secret" }, pinned);
      expect(text).toContain("outside this credential's ledger restriction");
      expect(text).toContain("alice/personal");
    }
    // An unpinned credential may select freely.
    expect(MCP_PROMPTS[0].build({ ledger: "bob/books" }, unpinned)).toContain(
      "bob/books",
    );
  });

  it("charges prompts/get but not prompts/list", () => {
    expect(isMcpHandshakeMessage({ method: "prompts/list" })).toBe(true);
    expect(isMcpHandshakeMessage({ method: "prompts/get" })).toBe(false);
  });

  // w31-routine/065: prompts/get enforces the same argument limits as tools and resources.
  it.each([
    ["NUL character", { question: "foo\u0000bar" }, /question.*NUL/],
    [
      "unpaired surrogate",
      { question: "foo\ud800bar" },
      /question.*unpaired surrogate/,
    ],
    [
      "over-limit string",
      { question: "a".repeat(ARGUMENT_LIMITS.maxStringLength + 1) },
      new RegExp(`question.*${ARGUMENT_LIMITS.maxStringLength}`),
    ],
  ])(
    "refuses a prompt argument containing %s as BAD_USER_INPUT",
    async (_label, args, pattern) => {
      const error = await withClient(pinned, (client) =>
        client
          .getPrompt({ name: "spending-report", arguments: args })
          .then(() => undefined)
          .catch((caught: unknown) => caught as McpError),
      );
      expect(error?.code).toBe(JSON_RPC_INVALID_PARAMS);
      expect(error?.data).toMatchObject({
        code: "BAD_USER_INPUT",
        message: expect.stringMatching(pattern),
        hint: expect.stringContaining("prompts/list"),
      });
    },
  );

  it("still renders a prompt argument with valid UTF-8 and paired surrogate emoji", async () => {
    const result = await withClient(pinned, (client) =>
      client.getPrompt({
        name: "spending-report",
        arguments: { question: "Café ☕ 😀 spending" },
      }),
    );
    expect(textOf(result.messages[0].content)).toContain("Café ☕ 😀 spending");
  });
});
