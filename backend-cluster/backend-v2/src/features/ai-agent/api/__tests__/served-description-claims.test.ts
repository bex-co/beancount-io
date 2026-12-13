import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "../mcp-context";

/**
 * w1/226. Three served descriptions made claims an agent acted on and lost a
 * call to: a BQL column the engine does not have (`change`; it has `weight`,
 * checked against `@rustledger/wasm` 0.24), a trial balance with debit and
 * credit totals it never returns, and option/plugin directives "added as raw
 * text", which `appendLedgerText` refuses. Read through an SDK client, as a
 * host reads them.
 */
const config = { api: { scopeEnforcement: "shadow" } } as AppConfig;
const identity = {
  userId: "usr_1",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_1",
};

let served: { tools: Map<string, string>; templates: Map<string, string> };
beforeAll(async () => {
  const server = assembleMcpRegistry(
    { identity, services: {}, llmService: {} } as unknown as McpRequestContext,
    config,
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "served-claims", version: "1.0.0" });
  await Promise.all([client.connect(a), server.connect(b)]);
  const { tools } = await client.listTools();
  const { resourceTemplates } = await client.listResourceTemplates();
  served = {
    tools: new Map(tools.map((tool) => [tool.name, JSON.stringify(tool)])),
    templates: new Map(
      resourceTemplates.map((t) => [t.name, JSON.stringify(t)]),
    ),
  };
  await client.close();
  await server.close();
});

it("lists only BQL columns the engine has", () => {
  const bql = served.tools.get("runBqlQuery")!;
  expect(bql).toContain("cost(position), weight, balance");
  expect(bql).not.toMatch(/\bchange\b/);
  // w31-routine/163: the engine's bare `cost` column drops a sale's sign and is refused.
  expect(bql).not.toMatch(/\bcost\b(?!\()/);
});

it("says where the directives addLedgerEntries excludes go", () => {
  const add = served.tools.get("addLedgerEntries")!;
  expect(add).not.toContain("add them as raw text");
  expect(add).toContain(
    "custom and query are added with appendLedgerText, and option and plugin by editing the main file with updateLedgerFiles",
  );
});

it("describes the trial balance it returns", () => {
  const trial = [...served.templates.values()].find((t) =>
    t.includes("/trial-balance"),
  )!;
  expect(trial).not.toContain("debit and credit totals —");
  expect(trial).toContain("signed trees under the five roots");
  expect(trial).toContain("other_hierarchy_data");
});

it("does not call a merged or rejected pull request created", () => {
  for (const name of ["mergePullRequest", "rejectPullRequest"]) {
    expect(served.tools.get(name)).not.toContain("The created PR's");
  }
});

// w23-routine/236. `entries-count` leaves out managed price feed directives (the plan
// limit reads it, ADR 015 §9) while `listLedgerEntries` and BQL count them, so
// its Price figure is lower on a ledger with a feed. The description is where an
// agent reconciling the two totals learns why.
it("says entries-count leaves out managed price feeds", () => {
  const template = [...served.templates.values()].find((t) =>
    t.includes("/entries-count"),
  )!;
  expect(template).toContain("Managed price feed directives");
  expect(template).toContain("are not counted");
  expect(template).toContain("ledger directive limits read this count");
  expect(template).toContain("listLedgerEntries and BQL do include them");
});

// w31-routine/512. MCP omits `maxRepoSizeKb` from `ledgerSize` under ADR 019's
// directory policy, so the served template describes `{ bytes, sha }` only.
it("describes ledgerSize without promising maxRepoSizeKb", () => {
  const template = served.templates.get("ledgerSize")!;
  expect(template).toContain("`bytes`");
  expect(template).toContain("`sha`");
  expect(template).not.toContain("maxRepoSizeKb");
});

// w23-routine/239. The plaintext journal holds transactions, balance assertions and
// pads only; an agent that takes "journal text" for a copy of the ledger loses
// its prices, commodities, events and closes. The MCP resource says what the
// export is, and the other journal reads do not claim it.
it("says the plaintext journal is not a copy of the ledger", () => {
  const read = (path: string) =>
    [...served.templates.values()].find((t) => t.includes(`/${path}{`))!;
  const plaintext = read("plaintext-journal");
  expect(plaintext).toContain("transactions, balance assertions and pads only");
  expect(plaintext).toContain("not a copy of the ledger");
  expect(read("journal")).not.toContain("pads only");
});

// w23-routine/241. The `private` argument of createLedger and updateLedger is where a
// client's tool list says what `false` does; "readable by anyone" left out that
// the ledger's whole commit history, with each author's name and email, goes
// public with it.
it("says making a ledger public exposes its commit history", () => {
  for (const name of ["createLedger", "updateLedger"]) {
    const tool = served.tools.get(name)!;
    expect(tool).toContain("full commit history");
    expect(tool).toContain("author name and email");
    expect(tool).not.toContain("readable by anyone.");
  }
});

// w31-routine/147. Summary amounts are doubles, so an 18-decimal token reads
// `0.12345678901234568`. The resources an agent reads totals from say so, and
// say where the exact decimal is, instead of leaving it to find the rounding.
it("says summary amounts are exact only to 15 significant digits", () => {
  for (const name of [
    "ledgerBalanceSheet",
    "ledgerIncomeStatement",
    "ledgerOverview",
    "ledgerIntervalTotals",
  ]) {
    const template = served.templates.get(name)!;
    expect(template).toContain("exact to 15 significant digits");
    expect(template).toContain("`shape=fava`, holdings, and BQL");
  }
});

// w31-routine/222. A ledger with a `fiscal-year-end` groups reports by fiscal year
// and quarter. A template carries no parameter descriptions, so each read
// that takes `interval` names the fiscal values and when they apply; the
// trial balance takes no interval and says nothing of one. It does take
// `time`, whose relative words include a bare fiscal_year (w31-routine/339), so the
// check is on the interval hint's own spellings.
it("names the fiscal intervals wherever a read takes interval", () => {
  const takesInterval = [...served.templates.entries()].filter(([, template]) =>
    /[{,]interval[,}]/.test(template),
  );
  expect(takesInterval.map(([name]) => name).sort()).toEqual([
    "ledgerAccountReport",
    "ledgerBalanceSheet",
    "ledgerIncomeStatement",
    "ledgerIntervalTotals",
    "ledgerOverview",
  ]);
  for (const [, template] of takesInterval) {
    expect(template).toContain("`fiscal_year`");
    expect(template).toContain("`fiscal_quarter`");
    expect(template).toContain("`fiscal-year-end`");
  }
  const trial = served.templates.get("ledgerTrialBalance");
  expect(trial).not.toContain("`interval`");
  expect(trial).not.toContain("`fiscal_year`");
  expect(trial).not.toContain("`fiscal-year-end`");
});
