import { z } from "zod";
import { BadUserInputError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import { assertLedgerSpelling, ledgerSelection } from "./mcp-ledger-selection";
import { canonicalLedgerId, sameLedger } from "@/shared/str";

/**
 * The MCP `prompts` fragment (w2/008).
 *
 * A hosted agent reaches this server over HTTP and cannot see `skills/` — the
 * ledger playbooks that teach an agent how to close a month, reconcile against
 * a statement, categorize an import, or answer a spending question only exist
 * on a filesystem the caller does not have. The field audit watched three
 * sessions rediscover those procedures badly, one turn at a time.
 *
 * Prompts are the protocol's answer: user-initiated, explicitly selected, and
 * free of the selection-attention cost that makes a tool expensive to add
 * (ADR 0008 D2 draws the same line between tools and resources). So the bodies
 * here are the `skills/beancount-*` playbooks rewritten against
 * the MCP tools — the same phases, the same refusals, the same confirm gates,
 * with `bea` invocations replaced by the tool that does the equivalent work.
 *
 * They are static text. A prompt performs no domain work, touches no service,
 * and therefore carries no authorization action of its own: everything a
 * playbook tells the agent to do is gated where it happens, by the tool or
 * resource it names. What the credential *is* still shapes the text — a pinned
 * credential is told its ledger rather than told to go find one.
 */

/** MCP prompt arguments are strings on the wire; every one here is optional. */
type PromptArgs = Record<string, z.ZodOptional<z.ZodString>>;

export interface McpPromptDescriptor {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly argsSchema: PromptArgs;
  /** The playbook, with the caller's arguments and ledger pin folded in. */
  readonly build: (
    args: Record<string, string | undefined>,
    identity: Identity,
  ) => string;
}

const optionalArg = (description: string) =>
  z.string().optional().describe(description);

const ledgerArg = optionalArg(ledgerSelection.description ?? "");

const monthArg = optionalArg(
  "Period to close as YYYY-MM. Defaults to the last complete calendar month.",
);

/**
 * The arguments with a fixed shape, and what a malformed one has to say.
 *
 * A malformed value would otherwise be folded into the playbook verbatim —
 * "Close the books for banana." — and the agent would start working on it.
 * Only these are checked; `period` and `question` accept natural language
 * ("last quarter") by design, and `account`, `statement` and `item_id` name
 * things whose shape this server does not own.
 *
 * The check lives here rather than in `argsSchema` because the SDK refuses a
 * declared constraint itself, and its refusal is an `McpError`: no
 * `data.code`, no hint, and a message the client prefixes a second time
 * (w4/070). `prompts/list` publishes an argument's name, description and
 * requiredness and never its schema, so moving the check out of the advertised
 * shape costs a client nothing and buys the one dialect every other refusal on
 * this surface already speaks.
 */
const FIXED_SHAPE_ARGS: Record<string, (value: string) => void> = {
  // The same spelling rule, and the same refusal, the tools enforce (w1/235).
  ledger: assertLedgerSpelling,
  month: (value) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
      throw new BadUserInputError(
        "month must be YYYY-MM",
        "month",
        "Pass `month` as YYYY-MM, e.g. `2026-08`, or omit it for the last complete calendar month.",
      );
    }
  },
};

/** Refuse a malformed fixed-shape argument before it reaches a playbook. */
export function validatePromptArgs(
  args: Record<string, string | undefined>,
): void {
  for (const [name, check] of Object.entries(FIXED_SHAPE_ARGS)) {
    const value = args[name];
    if (value !== undefined) check(value);
  }
}

/**
 * The playbook a `prompts/get` returns: the caller's arguments with every
 * `""` dropped, checked, then whitespace-only free-text arguments dropped
 * before folding in.
 *
 * Every argument is optional, and a client with a form submits an unfilled
 * optional field as `""` (w31-routine/011) or whitespace (w31-routine/074). Dropping `""`
 * before `validatePromptArgs` makes `""` mean omitted for every argument, as
 * `ledger: ""` already does on the tools. Fixed-shape arguments (`month`,
 * `ledger`) are still checked on any non-empty value so `" "` stays refused
 * as `BAD_USER_INPUT`; any remaining argument whose trimmed value is empty is
 * dropped before the builder sees it so blank strings never fold into broken
 * playbook prose.
 */
export function renderPrompt(
  descriptor: McpPromptDescriptor,
  args: Record<string, string | undefined>,
  identity: Identity,
): string {
  const given = Object.fromEntries(
    Object.entries(args).filter(([, value]) => value !== ""),
  );
  validatePromptArgs(given);
  const effective = Object.fromEntries(
    Object.entries(given).filter(
      ([, value]) => value !== undefined && value.trim() !== "",
    ),
  );
  return descriptor.build(effective, identity);
}

/**
 * How the playbook should talk about ledger selection for this caller.
 *
 * Repeating `ledger: owner/name` in every step of four playbooks would be
 * noise for the pinned credential that is the common case, and omitting it
 * entirely would leave an unpinned one to rediscover the rule the instructions
 * already state. One line at the top, resolved per request.
 */
function ledgerLine(identity: Identity, requested: string | undefined): string {
  const pin = identity.ledgerScope;
  // The pin is a ceiling here exactly as it is in `resolveMcpLedger`. A
  // playbook that echoed a ledger outside it would read as an instruction,
  // and the agent would spend its first calls discovering by 403 what this
  // line can just say.
  if (pin && requested && !sameLedger(requested, pin)) {
    return `Ledger: ${pin}. You asked for ${requested}, which is outside this credential's ledger restriction — every call below targets ${pin} or is refused.`;
  }
  // The canonical spelling, so the playbook does not carry `Alice/books`
  // into every call it asks for (w1/234).
  const selected = requested ? canonicalLedgerId(requested) : pin;
  if (selected) {
    return `Ledger: ${selected}. Pass \`ledger: "${selected}"\` on every ledger-targeted call, or omit it if your credential is pinned there.`;
  }
  return "Ledger: not selected. Call `listLedgers` first and pass `ledger: owner/name` on every ledger-targeted call below.";
}

/** The contract every playbook inherits, stated once per prompt body. */
const GROUND_RULES = [
  "Ground rules for this playbook:",
  "- Every figure you state must come from a call you actually made. Do not compute money in your head, and do not estimate.",
  "- Never invent an account. The candidate set is exactly the open accounts `getLedgerContext` returns. When its accountCount is larger than the accounts it lists, the list was cut at 100 KB: read `beancount://{owner}/{name}/accounts` with `status=open` before deciding an account does not exist.",
  "- Never fabricate an entry to make something tie out. A gap is a finding you report, not a hole you fill.",
  "- Writes are confirm-gated: show the user what you will write, and write only after an explicit yes.",
  "- Preview every ledger write with `dry_run: true` and read `validation.newErrors` and `valid` from the preview. A commit that would add bean-check errors is refused `VALIDATION_FAILED` and writes nothing; never pass allowInvalid to land one. After a commit, read `validation` from its result or call `checkLedger`. A red ledger blocks the next phase.",
].join("\n");

/** Where a playbook comes from, so its text can be checked against the local skill it rewrites. */
const sourceLine = (skill: string) =>
  `Playbook source: skills/${skill}/SKILL.md in the beancount-io repository.`;

/**
 * What the close report adds on a ledger with business accounts:
 * skills/beancount-close/references/business-close.md over the MCP tools.
 *
 * `DATE_DIFF` rather than the skill's `date - date`, which a ledger service on
 * the 0.24 engine refuses (w6/017). The ledger package runs these queries on
 * its engine and checks their figures (`scripts/served-bql/`).
 */
const BUSINESS_SECTION = [
  "Business section of the report, only when step 1 found business accounts. Its figures are",
  "booked balances at the period end that no statement checked: say a figure agrees with the",
  "ledger, never that it is tied or verified, and leave every account's state as it is. Get",
  "each from `runBqlQueryStructured`, where <start> and <period-end> are the period's first and",
  "last day, <day-after> is the day after <period-end>, and <accounts> is a quoted list such as",
  "'Assets:AccountsReceivable', 'Assets:Debtors'. Report each currency on its own.",
  "",
  "- Balances, once for every business account:",
  "  `SELECT account, currency, sum(number * int(date < <start>)) AS opening,",
  "  sum(number * int(date >= <start> AND number > 0)) AS debits,",
  "  sum(number * int(date >= <start> AND number < 0)) AS credits, sum(number) AS closing",
  "  WHERE account IN (<accounts>) AND date < <day-after>",
  "  GROUP BY account, currency HAVING sum(number) != 0 OR max(date) >= <start>",
  "  ORDER BY account, currency`",
  "  What the business owes closes negative: write it without the sign, `owed 280.00 USD`. For",
  "  collected tax, credits were collected and debits remitted; for payroll, credits were",
  "  withheld or accrued and debits deposited. A liability that closes positive or a receivable",
  "  that closes negative is a finding.",
  "- Aging, once for the receivable accounts with <key> as `invoice` and once for the payable",
  "  accounts with <key> as `bill`:",
  "  `SELECT account, str(any_meta('<key>')) AS document,",
  "  coalesce(str(first(any_meta('client'))), first(payee)) AS party, min(date) AS issued,",
  "  first(any_meta('due')) AS due, DATE_DIFF(<period-end>, min(date)) AS days_outstanding,",
  "  DATE_DIFF(<period-end>, first(any_meta('due'))) AS days_past_due, sum(number) AS open,",
  "  currency WHERE account IN (<accounts>) AND date < <day-after>",
  "  GROUP BY account, document, currency HAVING sum(number) != 0",
  "  ORDER BY account, issued, document, currency`",
  "  List every open document with its party, dates, days and amount, and say that they agree",
  "  with the account's closing. A negative days_past_due is not yet due; without a due date",
  "  give the days outstanding only and never assume terms. A document paid after the period",
  "  end was still open then, so it stays listed. A row with no document is unexplained money,",
  "  and one document in two currencies is a mismatch, not two debts: report each as a finding.",
  "  The query is refused when a `due` is text (`net 30`): run it again without days_past_due",
  "  and show that `due` as written.",
  "- Owner, when an owner's equity account has debits or credits:",
  "  `SELECT date, account, payee, narration, number, currency, other_accounts",
  "  WHERE account IN (<accounts>) AND date >= <start> AND date < <day-after>",
  "  ORDER BY date, account`",
  "  Money the owner put in is a contribution and money taken out is a draw. An opening balance,",
  "  or an entry between equity accounts, is neither: show it on its own line.",
  "",
  "Never work out the tax due, a late fee or a bad-debt allowance from these figures.",
];

const closeMonth = (
  args: Record<string, string | undefined>,
  identity: Identity,
): string =>
  [
    `Close the books for ${args.month ?? "the last complete calendar month"}.`,
    "",
    ledgerLine(identity, args.ledger),
    sourceLine("beancount-close"),
    "",
    GROUND_RULES,
    "",
    "Work these seven phases in order and announce a one-line status as each finishes",
    "(e.g. `Reconcile: 2 tied, 1 unverified (no statement)`).",
    "",
    "1. Scope. Resolve the period and state the exact date range you resolved it to.",
    "   Call `checkLedger` first — a ledger that starts red must be fixed before a close",
    "   means anything; surface the errors and stop. Then enumerate active accounts: every",
    "   Assets/Liabilities account with postings in the period or a nonzero balance at its",
    "   end, for each commodity it holds. Get them from `runBqlQueryStructured`, where <start>",
    "   is the period's first day and <day-after> is the day after its last:",
    "   `SELECT account, currency, sum(number) AS balance, max(date) AS last_posting",
    "   WHERE account ~ '^(Assets|Liabilities):' AND date < <day-after>",
    "   GROUP BY account, currency HAVING sum(number) != 0 OR max(date) >= <start>",
    "   ORDER BY account, currency`",
    "   A ledger can rename the two roots; `beancount://{owner}/{name}/options` names them.",
    "   Each row is a balance to check: a brokerage's shares and its cash are two, and",
    "   negative cash in an asset account is a finding. From the accounts `getLedgerContext`",
    "   returns, note any business accounts: a receivable (money clients owe), a payable",
    "   (money owed to suppliers), collected sales tax or VAT, a payroll liability, and the",
    "   owner's equity (contributions, capital, drawings). Go by what an account holds, not",
    "   only its name: the receivable may be `Assets:Debtors`. A card, a loan, a personal tax",
    "   account or an opening-balances account is none of these.",
    "2. Reconcile. A receivable, payable, collected-tax or payroll-liability account has no",
    "   statement: do not ask for one, and list it as `unverified (no statement source)` unless",
    "   the user supplies one. For each other active account, ask the user for the period",
    "   statement once, however many commodities it holds. With one, run the",
    "   `reconcile-account` prompt's procedure for each currency it covers; for shares and",
    "   other units, compare its closing holdings with step 1's rows and offer an assertion",
    "   for each row that agrees. The outcome is `tied` only when every commodity step 1 lists",
    "   for the account has its own passing assertion. It is `partial` when you correctly",
    "   withhold an assertion over unresolved suspects, or when a commodity was not checked:",
    "   name it, because a USD assertion says nothing about the account's EUR. Without a",
    "   statement, the account is `unverified` and is listed in the report. Never silently",
    "   pass it.",
    "3. Assert. A `balance` directive checks one commodity, so each commodity step 1 lists for",
    "   a reconciled account should now have a `balance` assertion dated on or after the day",
    "   after period end (for 2026-08, on or after 2026-09-01). A `balance` checks the balance",
    "   at the start of its date, so one dated on the period's last day leaves out that day's",
    "   activity and does not pin the period. Query for them:",
    "   `SELECT account, currency(amount) AS currency, max(date) AS asserted",
    "   FROM #balances WHERE date >= <day-after>",
    "   GROUP BY account, currency ORDER BY account, currency`",
    "   An account missing one for any commodity is `unpinned` in the report: name the",
    "   commodity.",
    "4. Recurring completeness. Find payees present in each of the prior two or three months",
    "   at a steady amount but absent this period. Each gap is a question for the user",
    '   ("NETFLIX appeared Apr and May, absent in Jun — charge missing, cancelled, or card',
    '   changed?"), never an entry you write.',
    "5. Flags. List every `!`-flagged entry dated in or before the period. Each is either",
    "   resolved by the user now or carried forward — counted in the report either way.",
    "6. Report. Produce the period's income statement with `runBqlQueryStructured`, over the",
    "   ledger's own income and expenses roots (`beancount://{owner}/{name}/options` names",
    "   them; a ledger can rename `Income` and `Expenses`), and assemble the close report:",
    "   reconciled accounts, partial accounts with their unchecked commodities, unverified",
    "   accounts, assertions pinned/unpinned, recurring gaps, flags carried, income, expenses,",
    "   net, and the `checkLedger` result. Show every query you ran. If step 1 found business",
    "   accounts, add the business section described after step 7. If it found none, the report",
    "   does not mention one.",
    "7. Commit. Only when the check passes. This server commits on every write, so there is",
    "   no separate commit step: confirm the close report with the user. When the period's",
    "   last write is a `createLedgerFiles` or `updateLedgerFiles` call, pass the report as its `description` so",
    "   `git log` reads as a close history. `addLedgerEntries` takes no description, so after",
    "   an entry write give the report to the user instead, and never make an edit only to",
    "   carry it. Say the close is complete only when every active account is tied in every",
    "   commodity, every assertion is pinned, and the check is green; if nothing remains to",
    "   write then, leave the ledger untouched.",
    "",
    ...BUSINESS_SECTION,
    "",
    "End with one line: `Close status: complete` when all of that holds, otherwise",
    "`Close status: incomplete` followed by what is still unverified, unpinned, or red. A",
    "month with any unverified account is incomplete, however clean the rest looks.",
    "",
    "Do not skip or hide anything: unverified accounts, unpinned assertions, recurring gaps,",
    "and carried flags all appear in the report with counts. Do not propose a write while the",
    "check is red.",
  ].join("\n");

const reconcileAccount = (
  args: Record<string, string | undefined>,
  identity: Identity,
): string =>
  [
    `Reconcile ${args.account ?? "one account (ask me which)"} against ${
      args.period ? `the ${args.period} statement` : "one statement period"
    }.`,
    "",
    ledgerLine(identity, args.ledger),
    sourceLine("beancount-reconcile"),
    args.statement
      ? ["", "Statement provided by the user:", "", args.statement].join("\n")
      : "",
    "",
    GROUND_RULES,
    "",
    "Five phases, in order: Discover, Normalize, Match, Propose, Verify.",
    "",
    "1. Discover. Establish, and report back before continuing so a misdetection is caught",
    "   early: the single target account (ask if ambiguous — never guess which account a",
    "   statement belongs to); the one currency this run reconciles, because an assertion",
    "   checks one commodity (a statement in several takes one run for each); whether it is an",
    "   Assets or a Liabilities account, which fixes the sign convention; and the most recent",
    "   `balance` assertion for it in that currency, which is the trusted starting point you",
    "   reconcile forward from. `getLedgerContext` gives the accounts; `runBqlQueryStructured`",
    "   gives the prior assertion, the period's postings and every commodity the account holds.",
    "2. Normalize. Turn the statement into lines of date, amount, description, and extract the",
    "   statement period and the ending balance — both are required, because the assertion",
    "   depends on them. Map every amount to the ledger's sign convention for this account:",
    "   for an Assets account money in is `+` and money out is `-`; for a Liabilities account",
    "   a charge is `-` and a payment is `+`. Statements vary (split debit/credit columns,",
    "   signed amounts, running balances, MDY vs DMY). When the sign or date convention is",
    "   ambiguous, ask — a flipped sign silently corrupts the whole reconciliation.",
    "3. Match. List every statement line in another currency as set aside. Diff the other",
    "   normalized lines against the ledger's postings to this account in this currency and",
    "   the period, and classify each discrepancy:",
    "   - matched — agree; no action.",
    "   - missing-in-ledger — on the statement, not in the ledger; propose a new transaction.",
    "   - missing-on-statement — in the ledger, not on the statement; report as a suspect.",
    "   - duplicate — recorded twice in the ledger; report for manual review.",
    "   - amount-mismatch — same payee and date, different amounts; report for manual review.",
    "   - date-drift — same transaction, dates differ (pending vs settled); treat as matched",
    "     and note the drift.",
    "   You only ever append. Duplicates, suspects, and mismatches are reported for the user",
    "   to fix by hand; do not edit or delete existing entries to force a tie-out.",
    "4. Propose. Preview the batch first: one `addLedgerEntries` call with `dry_run: true`",
    "   carrying the missing transactions and one `balance` assertion at the statement's",
    "   ending balance, dated the day after the statement's last day: a `balance` checks the",
    "   balance at the start of its date, so it leaves out that day's transactions (a",
    "   statement ending 2026-05-31 is asserted on 2026-06-01). Tell the user that date and",
    "   why when you show the proposal. A failing assertion shows in the preview's",
    "   `validation.newErrors`, its message ending in the residual as bean-check words it",
    "   (`… got 49.75 USD (0.25 too little)`), and `valid` is `false`. Show the user a table",
    "   of every discrepancy and exactly what you will append. If the preview's assertion",
    "   fails, or unresolved suspects or mismatches remain, withhold the assertion and say",
    "   why — a partial reconciliation reported honestly beats a green one that is wrong.",
    "   Wait for an explicit yes.",
    "5. Verify. Re-issue the confirmed call with `dry_run: false`: the transactions and the",
    "   assertion when the preview passed, otherwise only the confirmed transactions (outcome",
    "   `partial`). A commit whose assertion fails is refused `VALIDATION_FAILED` and writes",
    "   nothing, the transactions included; never pass allowInvalid to land it. Then read",
    "   `validation` from the result, or call `checkLedger`. The assertion passing is what",
    "   reconciliation means; if it fails, report the residual its error states rather than",
    "   adjusting anything to make it pass. Call only this currency reconciled, and name each",
    "   other commodity the account holds as unchecked.",
  ]
    .filter((line) => line !== "")
    .join("\n");

const categorizeImports = (
  args: Record<string, string | undefined>,
  identity: Identity,
): string =>
  [
    "Categorize the bank transactions waiting in staging and write the confirmed ones into",
    "the ledger.",
    "",
    ledgerLine(identity, args.ledger),
    sourceLine("beancount-import"),
    args.item_id ? `Linked bank: ${args.item_id}.` : "",
    "",
    GROUND_RULES,
    "",
    "1. Pull. Syncing needs the bank connection's own id (pitm_…), not its itemId",
    "   field, which is Plaid's. `beancount://{owner}/{name}/banks` (or the",
    "   `listBankConnections` tool) lists the linked banks with their ids, but reading it",
    "   requires a credential with `ledger.admin`; without that scope, use an id the",
    "   user gives you, or skip the sync and work with what is already staged. Call",
    "   `syncBankTransactions` with that id as `item_id` to bring new transactions",
    "   into staging. It accepts `dry_run` — use it first if you want to see what would",
    "   arrive. Linking a new bank happens in the browser.",
    "2. Stage. Read `beancount://{owner}/{name}/bank-transactions/unsynced` (or call",
    "   `listStagedBankTransactions`) for the staged transactions and",
    "   `beancount://{owner}/{name}/bank-transactions/suggested-categories` for the server's",
    "   own suggestions. Nothing is in the ledger yet; everything here is a",
    "   candidate. A large staging area comes in pages: pass `limit` (at most 100) and read",
    "   `page.hasMore`; imported and discarded rows leave the list, so after acting on a page",
    "   read page 1 again rather than the next page. If staging is empty, say so, name what would let you continue (a linked",
    "   bank, its connection id, or a credential with `ledger.admin`), and stop without writing.",
    "3. Dedup. Before proposing anything, check each candidate against what the ledger already",
    "   holds. Run",
    "   `SELECT date, flag, payee, narration, position, other_accounts, entry_meta('import-id')`",
    "   over the source account's postings within three days of its date, and take those at",
    "   the same amount. A staged amount is positive for money out, so its posting has the",
    "   opposite sign. Two sources word one transaction differently, so a match is a",
    "   *suspected duplicate* whatever its description when it is:",
    "   - a transfer's other side: its other account is another of the user's own, an asset or",
    "     a liability;",
    "   - an entry another source recorded: it has an `import-id` that does not start with",
    "     `plaid:`, the prefix these imports write (`pdf:sha256:…`, `csv:sha256:…`, `ofx:…`).",
    "   Any other match, with no `import-id` or a `plaid:` one, is a suspected duplicate when",
    "   its description is similar.",
    "   A charge imported while it was pending posts later as a new candidate, often with",
    "   another amount (a tip, a fuel hold, a currency conversion). So for each candidate",
    "   whose isPending is false, run the same query from 14 days before its date to three",
    "   days after: an entry flagged `!` with a `plaid:` `import-id` and the same payee is a",
    "   suspected duplicate whatever its amount. With another amount, the import itself",
    "   refuses only a candidate whose pendingTransactionId names that entry, and Plaid cannot",
    "   always name it. If the user says it is the same charge, do not import the candidate:",
    "   correct that entry with `updateEntrySource` (the candidate's date and amount, the flag",
    "   `*`, and `plaid:` plus the candidate's transactionId as its `import-id`), then discard",
    "   the candidate. Skipping it alone leaves the pending amount in the books.",
    "   Show each suspected duplicate in the review table beside the entry it may repeat, for",
    "   the user to keep or skip. Never silently skip one, and never silently double-enter",
    "   one. Importing the same window twice must yield zero new entries the second time.",
    "   The import checks this too: it refuses a candidate that looks like an entry, with both",
    "   in the error's possibleDuplicates, until its `transactions` row has `allow_duplicate`",
    "   set to true. Set it on those the user keeps, and on no other. One answer from the user",
    "   can cover many.",
    "4. Suggest. Categorize each candidate's counter-account from the ledger's own history.",
    "   The candidate set is exactly the open accounts `getLedgerContext` returns, all",
    "   accountCount of them: when it lists fewer, the rest are in",
    "   `beancount://{owner}/{name}/accounts` with `status=open`. Never invent an account, however",
    "   plausible. A confident prior for the payee is reused and cited as the",
    "   reason. Without one, use `Expenses:Uncategorized` only if the ledger already has that",
    '   account (under an expenses root renamed by `option "name_expenses"`, that root\'s own,',
    "   such as `Gastos:Uncategorized`); otherwise leave the counter-account unassigned and ask",
    "   the user which open account to use. Every suggestion carries a confidence",
    "   (high/medium/low) and a one-line reason.",
    "5. Confirm. Show the user the full review table — date, payee, amount with its",
    "   `currency`, proposed account, confidence, reason, and the duplicate flags — and ask.",
    "   Never write before an explicit yes. Let the user correct accounts in bulk before you",
    "   write.",
    "6. Write and verify. Call `importStagedBankTransactions` with the confirmed",
    "   `transactions`, each with its `target_account`. Run it once with `dry_run: true` first",
    "   and show the transactions it would write; this preview's `validation` repeats the",
    "   ledger's current errors and does not project the import. Then re-issue it with",
    "   `dry_run: false`; a commit that would add bean-check errors is refused",
    "   `VALIDATION_FAILED` and writes nothing. Read `validation` from the result, or call",
    "   `checkLedger`, and report the outcome with counts: written, skipped as duplicates,",
    "   left uncategorized.",
    "",
    "Staged transactions the user rejects are removed with `discardStagedBankTransactions`, not",
    "left to reappear on the next sync.",
  ]
    .filter((line) => line !== "")
    .join("\n");

const spendingReport = (
  args: Record<string, string | undefined>,
  identity: Identity,
): string =>
  [
    `Answer questions about this ledger's spending for ${
      args.period ?? "a period I will name"
    }${args.question ? `, starting with: ${args.question}` : ""}.`,
    "",
    ledgerLine(identity, args.ledger),
    sourceLine("beancount-ask"),
    "",
    "This playbook is strictly read-only. Do not write, edit, or format anything — not to fix",
    "an error you notice, not to add a missing `open`. If an answer would require a write, name",
    "the tool that does it and stop.",
    "",
    "1. Orient. Call `getLedgerContext` for the account and payee vocabulary, and read",
    "   `beancount://{owner}/{name}/errors` — a figure from a ledger with errors needs that",
    "   caveat attached. Read `beancount://{owner}/{name}/options` for the account roots: its",
    "   nameExpenses and nameIncome are `Expenses` and `Income` unless the ledger renames them",
    '   with `option "name_expenses"` or `option "name_income"` (a Spanish ledger: `Gastos`).',
    "2. Resolve the question. Establish the period explicitly against today's date and state",
    "   the resolved date range in your answer. If the question is ambiguous (which period?",
    "   which category? total or average?), ask — a precise answer to the wrong question reads",
    "   as authoritative and misleads.",
    "3. Query. Use `runBqlQueryStructured` so you get typed numbers rather than a rendered",
    "   table you have to re-parse. Remember what the rows are: an unaggregated query returns",
    "   one row per *posting*, so `LIMIT 5` is five postings, not five transactions; a `GROUP BY`",
    "   query returns one row per group.",
    "   Sign and scope traps that produce confidently wrong answers:",
    "   - Accounts under the income root accumulate negative; under the expenses root, positive.",
    "   - Transfers between your own accounts are not spending.",
    "   - A credit-card payment is not spending — the purchases it settles already were.",
    "   - Select the ledger's expenses root to mean spending (`^Expenses:`, or `^Gastos:` where",
    "     the root is renamed), and use `sum(weight)` for an operating-currency total: it counts",
    "     an `@`-priced foreign charge at the amount paid, where `cost(position)` leaves it in the",
    "     foreign currency (it reduces only lots held at a cost). Name the root in your answer:",
    "     no rows under `^Expenses:` on a renamed ledger is the wrong root, not a period without",
    "     spending.",
    "4. Answer. Lead with the figure, in a sentence or a small table. Show the query underneath",
    "   so the user can re-run or refine it. Say what the data cannot show when it matters",
    '   ("transfers excluded; market values need price directives this ledger does not have").',
    "5. When the data cannot answer — missing period, no such account or payee, something the",
    "   ledger does not track — say exactly what is missing and what would make it answerable.",
    "   Never estimate. If you extrapolate at all, label it as arithmetic on top of the queried",
    "   figures, and keep even that minimal.",
    "",
    "Every figure you state must have come out of a query you show. A fluent but unverifiable",
    "answer about money is worse than no answer.",
  ].join("\n");

/** The MCP fragment: every prompt this feature contributes to the registry. */
export const MCP_PROMPTS: readonly McpPromptDescriptor[] = [
  {
    name: "close-month",
    title: "Close The Month",
    description:
      "Month-end close ritual: reconcile active accounts, verify balance assertions, check recurring-entry completeness, sweep flagged entries, and report the period's P&L. Reports what it cannot verify instead of forcing a tie-out.",
    argsSchema: {
      month: monthArg,
      ledger: ledgerArg,
    },
    build: closeMonth,
  },
  {
    name: "reconcile-account",
    title: "Reconcile An Account Against A Statement",
    description:
      "Diff one account against one statement period, classify every discrepancy, and — after confirmation — append the missing transactions plus a period-end balance assertion that proves the account ties out.",
    argsSchema: {
      account: optionalArg(
        "The single account to reconcile, e.g. Assets:Bank:Checking.",
      ),
      period: optionalArg("The statement period, e.g. 2026-06."),
      statement: optionalArg(
        "The statement itself: CSV text or pasted PDF text. Omit it to be asked for it.",
      ),
      ledger: ledgerArg,
    },
    build: reconcileAccount,
  },
  {
    name: "categorize-imports",
    title: "Categorize Staged Bank Transactions",
    description:
      "Sync a linked bank, deduplicate the staged transactions against what the ledger already holds, propose a counter-account for each from the ledger's own history, and write the confirmed ones.",
    argsSchema: {
      item_id: optionalArg(
        "The linked bank connection's own id (pitm_…), not its Plaid itemId. Omit it to work with whatever is already staged.",
      ),
      ledger: ledgerArg,
    },
    build: categorizeImports,
  },
  {
    name: "spending-report",
    title: "Report On Spending",
    description:
      "Answer analytical questions about the ledger with shown, re-runnable BQL — spending, trends, net worth, burn rate, subscriptions. Strictly read-only; every figure comes from a query the user can see.",
    argsSchema: {
      period: optionalArg(
        "The period to report on, e.g. 2026-06 or last quarter.",
      ),
      question: optionalArg(
        "A specific question to start from, e.g. how much did I spend on groceries.",
      ),
      ledger: ledgerArg,
    },
    build: spendingReport,
  },
];
