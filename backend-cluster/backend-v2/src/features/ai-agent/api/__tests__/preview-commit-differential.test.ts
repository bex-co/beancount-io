import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import type { AppConfig } from "@/config/config";
import type { Identity } from "@/server/api/identity";
import type { McpRequestContext } from "../mcp-context";
import { blobSha, createFakeLedger, type Snapshot } from "./fake-ledger";

/**
 * w23-routine/m39 — a preview and its commit give the same verdict.
 *
 * `write-preview-matrix.test.ts` registers which tests prove each tool's
 * preview rule; it never runs a write twice and compares. That is how
 * `renameLedgerFile` previewed "No new bean-check errors" and then committed
 * with four (w1/236). This runs the same write on two identical ledgers, once
 * with `dry_run` and once to commit, and fails when the verdict, the files it
 * names or the refusal differ.
 *
 * The harness is in-process: the real MCP registry, the real `LedgerWorkflow`
 * and `LedgerRepoService`, and a fake ledger service that is a stateful file
 * map with a rule-based bean-check (a line reading `BAD` is an error in any
 * file the include graph from `main.bean` reaches). It covers the file tools
 * and the rename. It cannot cover what the real engine decides (balance
 * assertions, lot matching) or the entry tools, whose preview and commit
 * share one projection call and are proved by their own parity suites.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};

async function fixture(history: Snapshot[], baselineFails = false) {
  const ledger = createFakeLedger(history);
  const models = {
    user: {
      getUserByUsername: async () => ({ id: "usr_owner" }),
      getById: async () => ({ id: identity.userId, ledger_username: "alice" }),
    },
  };
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      {} as never,
      models as never,
      {} as never,
      ledger.fava as never,
    ),
  );
  const ledgerData = {
    getErrors: jest.fn(async () => {
      // The ledger's current errors cannot be read (w23-routine/233).
      if (baselineFails) throw new Error("ledger service unavailable");
      return ledger.errors();
    }),
  };
  const workflow = new LedgerWorkflow(
    ledger.fava as never,
    ledger.giteaClientFactory as never,
    {} as never,
    {} as never,
    // The workflow reads the ledger's errors around a rename or revert itself.
    ledgerData as never,
    {} as never,
    {} as never,
    config,
    authorization,
  );
  const ledgerRepo = new LedgerRepoService(ledger.fava as never, authorization);
  const ledgerAccount = new LedgerAccountService(
    ledger.fava as never,
    authorization,
  );
  const server = assembleMcpRegistry(
    {
      identity,
      ledgerWorkflow: workflow,
      services: { ledgerData, ledgerRepo, ledgerAccount },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "preview-commit", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    snapshot: ledger.snapshot,
    call: (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args }),
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

/** What a caller reads off a write's answer, minus what must differ (the dry-run echo). */
function verdict(
  result: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>["call"]>>,
) {
  const content = result.structuredContent as {
    ok?: boolean;
    result?: {
      validation?: unknown;
      notLoaded?: string[];
      count?: number;
      updatedIncludes?: string[];
      files?: { path: string; change: string }[];
    };
    error?: { code?: string };
  };
  if (result.isError) return { refused: content.error?.code };
  return {
    validation: content.result?.validation,
    notLoaded: content.result?.notLoaded ?? [],
    count: content.result?.count,
    updatedIncludes: content.result?.updatedIncludes,
    files: content.result?.files,
  };
}

const MAIN = 'include "broken.bean"\n; BAD\n';
const BROKEN = "BAD\nBAD\nBAD\nBAD\n";

type Case = {
  name: string;
  /** The files, or the repository's commits oldest first: each a snapshot of every file. */
  initial: Snapshot | Snapshot[];
  tool: string;
  args: Record<string, unknown>;
  /** The files the commit leaves behind, to prove it wrote and the preview did not. */
  after?: Record<string, string>;
  /** The ledger's current errors cannot be read, so new cannot be told from existing. */
  baselineFails?: true;
  /** The new errors both verdicts name, where agreeing on none would hide the bug. */
  newErrors?: { message: string; source: string }[];
};

const CASES: Case[] = [
  {
    // w23-routine/233: the gate read an unreadable baseline as "no errors", so every
    // error the ledger already had read as new: the preview said invalid with
    // errors it did not add, and the commit refused a write that added none.
    name: "updating a file that keeps its errors, with no baseline to read",
    initial: { "main.bean": MAIN, "broken.bean": BROKEN },
    tool: "updateLedgerFiles",
    args: {
      description: "keep",
      files: [
        { path: "broken.bean", content: "BAD\nBAD\n", sha: blobSha(BROKEN) },
      ],
    },
    after: { "main.bean": MAIN, "broken.bean": "BAD\nBAD\n" },
    baselineFails: true,
  },
  {
    name: "creating a file, with no baseline to read",
    initial: { "main.bean": 'include "extra/*.bean"\n; BAD\n' },
    tool: "createLedgerFiles",
    args: {
      description: "add",
      files: [{ path: "extra/new.bean", content: "; fine\n" }],
    },
    after: {
      "main.bean": 'include "extra/*.bean"\n; BAD\n',
      "extra/new.bean": "; fine\n",
    },
    baselineFails: true,
  },
  {
    // w1/236: every error in the moved file read as new on commit, and the
    // preview never looked.
    name: "renaming a file that carries errors adds none",
    initial: { "main.bean": MAIN, "broken.bean": BROKEN },
    tool: "renameLedgerFile",
    args: {
      oldPath: "broken.bean",
      newPath: "broken2.bean",
      updateIncludes: true,
    },
    after: {
      "main.bean": 'include "broken2.bean"\n; BAD\n',
      "broken2.bean": BROKEN,
    },
  },
  {
    name: "renaming a clean file adds none",
    initial: { "main.bean": 'include "ok.bean"\n', "ok.bean": "; fine\n" },
    tool: "renameLedgerFile",
    args: { oldPath: "ok.bean", newPath: "ok2.bean", updateIncludes: true },
    after: { "main.bean": 'include "ok2.bean"\n', "ok2.bean": "; fine\n" },
  },
  {
    // w31-routine/619: renaming an unloaded file into a glob include activates
    // its unopened budget and reports it identically on preview and commit.
    name: "renaming an unloaded file with an unopened budget into a glob include names it the same way",
    initial: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Food USD\n',
      "txns/dummy.bean": "; keep glob non-empty\n",
      "draft.bean":
        '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n',
    },
    tool: "renameLedgerFile",
    args: { oldPath: "draft.bean", newPath: "txns/2026.bean" },
    newErrors: [
      {
        message:
          "budget account Expenses:QA:NeverOpened is not opened in this ledger, nor is any account under it; nearest: Expenses:QA:Food",
        source: "txns/2026.bean:1",
      },
    ],
    after: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Food USD\n',
      "txns/dummy.bean": "; keep glob non-empty\n",
      "txns/2026.bean":
        '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n',
    },
  },
  {
    // w31-routine/619: wrong-currency budget activated by glob rename.
    name: "renaming an unloaded file with a wrong-currency budget into a glob include names it the same way",
    initial: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
      "txns/dummy.bean": "; keep glob non-empty\n",
      "draft.bean":
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
    },
    tool: "renameLedgerFile",
    args: { oldPath: "draft.bean", newPath: "txns/2026.bean" },
    newErrors: [
      {
        message:
          "Expenses:QA:Bud is opened at main.bean:2 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
        source: "txns/2026.bean:1",
      },
    ],
    after: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
      "txns/dummy.bean": "; keep glob non-empty\n",
      "txns/2026.bean":
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
    },
  },
  {
    // w31-routine/619: post-close budget activated by glob rename.
    name: "renaming an unloaded file with a post-close budget into a glob include names it the same way",
    initial: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Open USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
      "txns/dummy.bean": "; keep glob non-empty\n",
      "draft.bean":
        '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
    },
    tool: "renameLedgerFile",
    args: { oldPath: "draft.bean", newPath: "txns/2026.bean" },
    newErrors: [
      {
        message:
          "budget account Expenses:QA:Closed is closed on 2026-03-01 at main.bean:4, on or before the budget's date 2026-04-01, so a budget report would match no spending to it: Beancount refuses every posting to a closed account. Budget an account still open on 2026-04-01 (nearest open: Expenses:QA:Open), or open a new one first.",
        source: "txns/2026.bean:1",
      },
    ],
    after: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Open USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
      "txns/dummy.bean": "; keep glob non-empty\n",
      "txns/2026.bean":
        '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
    },
  },
  {
    // w31-routine/619: renaming an already-loaded file carrying pre-existing
    // broken budgets adds no new errors on either preview or commit.
    name: "renaming an already-loaded file with pre-existing broken budgets adds none",
    initial: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
      "txns/legacy.bean":
        '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
    },
    tool: "renameLedgerFile",
    args: { oldPath: "txns/legacy.bean", newPath: "txns/renamed.bean" },
    after: {
      "main.bean":
        'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
      "txns/renamed.bean":
        '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
    },
  },
  {
    name: "creating a file a loaded glob includes adds an error",
    initial: { "main.bean": 'include "extra/*.bean"\n' },
    tool: "createLedgerFiles",
    args: {
      description: "add",
      allow_invalid: true,
      files: [{ path: "extra/new.bean", content: "BAD\n" }],
    },
    after: {
      "main.bean": 'include "extra/*.bean"\n',
      "extra/new.bean": "BAD\n",
    },
  },
  {
    // w31-routine/499: bean-check never reports custom "budget" issues, so
    // discarding gateFileWrite's verdict on commit dropped them on allow_invalid.
    name: "creating a file with a budget on an unopened account reports it on allow_invalid commit",
    initial: {
      "main.bean":
        'include "extra/*.bean"\n2026-01-01 open Expenses:Food USD\n',
    },
    tool: "createLedgerFiles",
    args: {
      description: "add budget",
      allow_invalid: true,
      files: [
        {
          path: "extra/budgets.bean",
          content:
            '2026-09-01 custom "budget" Expenses:Fod "monthly" 200.00 USD\n',
        },
      ],
    },
    newErrors: [
      {
        message:
          "budget account Expenses:Fod is not opened in this ledger, nor is any account under it; nearest: Expenses:Food",
        source: "extra/budgets.bean:1",
      },
    ],
    after: {
      "main.bean":
        'include "extra/*.bean"\n2026-01-01 open Expenses:Food USD\n',
      "extra/budgets.bean":
        '2026-09-01 custom "budget" Expenses:Fod "monthly" 200.00 USD\n',
    },
  },
  {
    name: "updating a file with a budget on an unopened account reports it on allow_invalid commit",
    initial: {
      "main.bean": "2026-01-01 open Expenses:Food USD\n",
    },
    tool: "updateLedgerFiles",
    args: {
      description: "add budget",
      allow_invalid: true,
      files: [
        {
          path: "main.bean",
          old_string: "2026-01-01 open Expenses:Food USD",
          new_string:
            '2026-01-01 open Expenses:Food USD\n2026-09-01 custom "budget" Expenses:Fod "monthly" 200.00 USD',
        },
      ],
    },
    newErrors: [
      {
        message:
          "budget account Expenses:Fod is not opened in this ledger, nor is any account under it; nearest: Expenses:Food",
        source: "main.bean:2",
      },
    ],
    after: {
      "main.bean":
        '2026-01-01 open Expenses:Food USD\n2026-09-01 custom "budget" Expenses:Fod "monthly" 200.00 USD\n',
    },
  },
  {
    name: "deleting a file that opened a budget's account reports the orphaned budget on allow_invalid commit",
    initial: {
      "main.bean": 'include "opens.bean"\ninclude "budgets.bean"\n',
      "opens.bean": "2026-01-01 open Expenses:Food USD\n",
      "budgets.bean":
        '2026-09-01 custom "budget" Expenses:Food "monthly" 200.00 USD\n',
    },
    tool: "deleteLedgerFiles",
    args: {
      description: "drop opens",
      remove_includes: true,
      allow_invalid: true,
      files: [
        {
          path: "opens.bean",
          sha: blobSha("2026-01-01 open Expenses:Food USD\n"),
        },
      ],
    },
    newErrors: [
      {
        message:
          "budget account Expenses:Food is not opened in this ledger, nor is any account under it",
        source: "budgets.bean:1",
      },
    ],
    after: {
      "main.bean": 'include "budgets.bean"\n',
      "budgets.bean":
        '2026-09-01 custom "budget" Expenses:Food "monthly" 200.00 USD\n',
    },
  },
  {
    // w1/227: the file counts nowhere, so the verdict names it.
    name: "creating a file nothing includes is reported as not loaded",
    initial: { "main.bean": "; empty\n" },
    tool: "createLedgerFiles",
    args: {
      description: "add",
      files: [{ path: "orphan.bean", content: "BAD\n" }],
    },
    after: { "main.bean": "; empty\n", "orphan.bean": "BAD\n" },
  },
  {
    name: "updating a loaded file to fix its errors adds none",
    initial: { "main.bean": MAIN, "broken.bean": BROKEN },
    tool: "updateLedgerFiles",
    args: {
      description: "fix",
      files: [
        { path: "broken.bean", content: "; fixed\n", sha: blobSha(BROKEN) },
      ],
    },
    after: { "main.bean": MAIN, "broken.bean": "; fixed\n" },
  },
  {
    name: "updating a loaded file to add an error is previewed as invalid",
    initial: { "main.bean": 'include "ok.bean"\n', "ok.bean": "; fine\n" },
    tool: "updateLedgerFiles",
    args: {
      description: "break",
      allow_invalid: true,
      files: [{ path: "ok.bean", content: "BAD\n", sha: blobSha("; fine\n") }],
    },
    after: { "main.bean": 'include "ok.bean"\n', "ok.bean": "BAD\n" },
  },
  {
    name: "deleting a loaded file with its include adds none",
    initial: { "main.bean": MAIN, "broken.bean": BROKEN },
    tool: "deleteLedgerFiles",
    args: {
      description: "drop",
      remove_includes: true,
      files: [{ path: "broken.bean", sha: blobSha(BROKEN) }],
    },
    after: { "main.bean": "; BAD\n" },
  },
  {
    name: "deleting an included file is refused the same way",
    initial: { "main.bean": MAIN, "broken.bean": BROKEN },
    tool: "deleteLedgerFiles",
    args: {
      description: "drop",
      files: [{ path: "broken.bean", sha: blobSha(BROKEN) }],
    },
  },
  {
    // w23-routine/m42: undoing the commit that broke a file restores it.
    name: "reverting the commit that broke a file adds no errors",
    initial: [
      { "main.bean": 'include "ok.bean"\n', "ok.bean": "; fine\n" },
      { "main.bean": 'include "ok.bean"\n', "ok.bean": "BAD\n" },
    ],
    tool: "revertCommit",
    args: { sha: "c1" },
    after: { "main.bean": 'include "ok.bean"\n', "ok.bean": "; fine\n" },
  },
  {
    name: "reverting the commit that added a file deletes it",
    initial: [
      { "main.bean": "; empty\n" },
      { "main.bean": "; empty\n", "new.bean": "BAD\n" },
    ],
    tool: "revertCommit",
    args: { sha: "main" },
    after: { "main.bean": "; empty\n" },
  },
  {
    // w31-routine/171: the errors read after the commit never sees a stranded budget,
    // so the commit checks budgets over the files it writes, as the preview.
    name: "reverting the commit that opened a budget's account names the budget the same way",
    initial: [
      { "main.bean": 'include "budgets.bean"\n', "budgets.bean": "; none\n" },
      {
        "main.bean":
          'include "budgets.bean"\n2026-01-01 open Expenses:Food:Groceries USD\n',
        "budgets.bean": "; none\n",
      },
      {
        "main.bean":
          'include "budgets.bean"\n2026-01-01 open Expenses:Food:Groceries USD\n',
        "budgets.bean":
          '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 500.00 USD\n',
      },
    ],
    tool: "revertCommit",
    args: { sha: "c1" },
    newErrors: [
      {
        message:
          "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it",
        source: "budgets.bean:1",
      },
    ],
    after: {
      "main.bean": 'include "budgets.bean"\n',
      "budgets.bean":
        '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 500.00 USD\n',
    },
  },
  {
    // w31-routine/601: restoring a wrong-currency budget reports the same new
    // error on preview and commit.
    name: "reverting a commit that fixed a wrong-currency budget names it the same way",
    initial: [
      {
        "main.bean":
          'include "budgets.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
        "budgets.bean":
          '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
      },
      {
        "main.bean":
          'include "budgets.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
        "budgets.bean":
          '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n',
      },
    ],
    tool: "revertCommit",
    args: { sha: "c1" },
    newErrors: [
      {
        message:
          "Expenses:QA:Bud is opened at main.bean:2 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
        source: "budgets.bean:1",
      },
    ],
    after: {
      "main.bean":
        'include "budgets.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
      "budgets.bean":
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
    },
  },
  {
    // w31-routine/601: restoring a post-close budget reports the same new error
    // on preview and commit.
    name: "reverting a commit that fixed a post-close budget names it the same way",
    initial: [
      {
        "main.bean":
          'include "budgets.bean"\n2026-01-01 open Expenses:QA:Open USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
        "budgets.bean":
          '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
      },
      {
        "main.bean":
          'include "budgets.bean"\n2026-01-01 open Expenses:QA:Open USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
        "budgets.bean":
          '2026-02-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
      },
    ],
    tool: "revertCommit",
    args: { sha: "c1" },
    newErrors: [
      {
        message:
          "budget account Expenses:QA:Closed is closed on 2026-03-01 at main.bean:4, on or before the budget's date 2026-04-01, so a budget report would match no spending to it: Beancount refuses every posting to a closed account. Budget an account still open on 2026-04-01 (nearest open: Expenses:QA:Open), or open a new one first.",
        source: "budgets.bean:1",
      },
    ],
    after: {
      "main.bean":
        'include "budgets.bean"\n2026-01-01 open Expenses:QA:Open USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
      "budgets.bean":
        '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
    },
  },
  {
    // A later commit built on the file: reverting would discard it.
    name: "reverting a commit a later commit built on is refused the same way",
    initial: [
      { "main.bean": 'include "ok.bean"\n', "ok.bean": "; fine\n" },
      { "main.bean": 'include "ok.bean"\n', "ok.bean": "BAD\n" },
      { "main.bean": 'include "ok.bean"\n', "ok.bean": "BAD\nBAD\n" },
    ],
    tool: "revertCommit",
    args: { sha: "c1" },
  },
  {
    // w31-routine/620: undoing a same-content file rename carries the moved
    // file's pre-existing errors back to its original path on preview & commit.
    name: "reverting a file rename whose file carries a pre-existing error adds none",
    initial: [
      {
        "main.bean": 'include "err1.bean"\n',
        "err1.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
      },
      {
        "main.bean": 'include "err2.bean"\n',
        "err2.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
      },
    ],
    tool: "revertCommit",
    args: { sha: "c1" },
    newErrors: [],
    after: {
      "main.bean": 'include "err1.bean"\n',
      "err1.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
    },
  },
  {
    // w31-routine/620: undoing an account rename carries the renamed account's
    // pre-existing errors back to its original name on preview & commit.
    name: "reverting an account rename whose account carries a pre-existing error adds none",
    initial: [
      {
        "main.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
      },
      {
        "main.bean": "2026-01-05 balance Assets:QA:ErrNew 999 USD\n",
      },
    ],
    tool: "revertCommit",
    args: { sha: "c1" },
    newErrors: [],
    after: {
      "main.bean": "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
    },
  },
];

const historyOf = (initial: Snapshot | Snapshot[]): Snapshot[] =>
  Array.isArray(initial) ? initial : [initial];

describe.each(CASES)("$tool: $name", (c) => {
  it("previews what it commits", async () => {
    const history = historyOf(c.initial);
    const preview = await fixture(history, c.baselineFails);
    const commit = await fixture(history, c.baselineFails);
    try {
      const previewed = await preview.call(c.tool, {
        ...c.args,
        dry_run: true,
      });
      const committed = await commit.call(c.tool, {
        ...c.args,
        dry_run: false,
      });

      expect(verdict(previewed)).toEqual(verdict(committed));
      // The same verdict says why nothing was checked, and refuses nothing on it.
      if (c.baselineFails) {
        expect(verdict(previewed)).toMatchObject({
          validation: { checked: false, valid: false, newErrors: [] },
        });
      }
      if (c.newErrors) {
        expect(verdict(previewed)).toMatchObject({
          validation: {
            valid: c.newErrors.length === 0,
            newErrors: c.newErrors,
          },
        });
      }
      // A preview writes nothing; the commit writes what the case says.
      expect(preview.snapshot()).toEqual(history.at(-1));
      if (c.after) expect(commit.snapshot()).toEqual(c.after);
      else expect(commit.snapshot()).toEqual(history.at(-1));
    } finally {
      await preview.close();
      await commit.close();
    }
  });
});
