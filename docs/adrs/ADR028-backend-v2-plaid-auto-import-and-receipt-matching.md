# ADR028: Plaid auto-import v2 and receipt matching — whichever arrives first is recorded, the other is matched to it

- Status: Draft
- Status notes: Moved back to Draft by the owner. Revised 2026-11-21: retitled from "Connect Bank with Plaid v2"; adds the user journeys (J1–J12) with wireframes, D10 (matching inside both writes), D11, D12, and D13; D4 now covers payee and narration, and amends the scope, D5, and D7. Revised 2026-12-14 for the owner's experience: the merged entry is the same whichever side arrives first (D10); D14 (Undo per entry), D15 (a receipt is matched on the card that paid it), and D16 (one review page, notices when automatic import stops, a weekly summary) are new; D4 gains grouping by merchant and the merchants list, D5 the preview before switching on, D8 reminders, and D13 writes fewer keys; D9 and G9 record that ADR 011 has since gated Plaid AI; open questions 2, 4, 6, 8, and 12 are decided.
- Date: 2026-11-10
- Owners: Product, backend-v2, dashboard, mobile
- Baseline: `main` at `c52b750fbd` (2026-11-09). Production builds backend-v2 from `main`, serves Plaid webhooks at `https://api.v3.beancount.io/api/plaid/webhook`, and has `PLAID_WEBHOOK_URL` set (owner confirmed 2026-11-10).
- Scope: Plaid bank connections from Link to ledger entry: connecting and reconnecting, duplicate detection, webhook intake, cursor sync, categorization, submission, and the background work that turns synced transactions into ledger entries; and the matching inside both writes, bank submission and `insertReceiptTransaction`, that keeps a bank transaction and its receipt to one entry in whichever order they arrive. Out of scope: receipt intake from an inbox or email, receipt parsing, ERP sync, CSV and `bea` imports, institutions outside the US and Canada, and a mobile Plaid screen (mobile has none). It adds no roadmap items; only `/pm` writes the board.

## Context

A customer asked for unattended daily bookkeeping: receipts from an S3 inbox matched to Plaid-linked bank transactions, stored in Beancount.io, and pushed to their ERP. Walking that flow through the code raised four questions, and the answers were all worse than expected:

1. **Can connecting a bank be automated?** No, and it should not be: Plaid Link needs the account holder at the bank's login, MFA, and consent screens. Only the work after Link can be automated.
2. **Do transactions reach the ledger by themselves?** No. Synced transactions wait in a staging table until a person, or a client holding an API key, submits them.
3. **Can one customer connect several accounts at the same bank?** Only through one bank login. A second login at the same institution is refused.
4. **Is a receipt that arrives before its bank transaction matched later?** No. Bank submission checks only whether the ledger already holds a row's `import-id`, and an entry made from a receipt has none, so the bank row books the purchase a second time.

Reading the code behind the first three answers also turned up correctness defects that are rare while a person submits every row, and would become systematic once background work submits.

### What exists today

![Plaid bank connections today: the dashboard links through Plaid Link and exchanges the token over GraphQL; signed webhooks are queued and processed every two minutes into a cursor sync that stages transactions in Postgres; nothing reaches the ledger until a person or API client submits. Red markers show gaps G1 to G9.](../images/ADR028-plaid-current-architecture.svg)

| Stage | As built |
| --- | --- |
| Link | [`createLinkToken`](../../backend-cluster/backend-v2/src/features/plaid/service/plaid-client.ts) asks for Transactions in the US and Canada and sets the webhook when `PLAID_WEBHOOK_URL` is configured. Update mode can enable account selection. Link, update-mode, and exchange mutations are GraphQL-only ([resolvers](../../backend-cluster/backend-v2/src/features/plaid/api/resolvers/plaid-resolver.mutation.ts)), and API keys are refused (`authorization-service.ts`). |
| Exchange | [`exchangePublicToken`](../../backend-cluster/backend-v2/src/features/plaid/service/plaid-item-service.ts) (lines 936–1039) exchanges the token, reads the Item, then refuses the link with `ConflictError` when the same user already has an Item for the same institution on the same ledger (lines 970–994). The refusal does not call `/item/remove`. Item and accounts are inserted without a database transaction. |
| Account mapping | `autoMapAccounts` (lines 865–934) saves LLM-suggested ledger accounts straight into `plaid_accounts.ledger_account`, unconfirmed, and swallows errors. |
| Webhook intake | [`POST /api/plaid/webhook`](../../backend-cluster/backend-v2/src/features/plaid/api/rest/plaid-webhook-handler.ts) verifies Plaid's ES256 JWT and queues the event in `plaid_webhook_events`. Each row gets a fresh `pwe_` ID, so `onConflictDoNothing` never deduplicates a redelivery. |
| Webhook processing | [Every two minutes](../../backend-cluster/backend-v2/src/scheduler/jobs/plaid-webhook-processor-job.ts), up to 50 events, five attempts. [`plaid-webhook-service.ts`](../../backend-cluster/backend-v2/src/features/plaid/service/plaid-webhook-service.ts) starts a sync for `SYNC_UPDATES_AVAILABLE`, `DEFAULT_UPDATE`, `INITIAL_UPDATE`, `HISTORICAL_UPDATE`, and `TRANSACTIONS_REMOVED` without awaiting it, then marks the event completed. `ITEM_LOGIN_REQUIRED`, `PENDING_EXPIRATION`, `PENDING_DISCONNECT`, and `ERROR` set `requires_reauth`; `LOGIN_REPAIRED` clears it. `NEW_ACCOUNTS_AVAILABLE` is logged and ignored. Rows stuck in `processing` are never picked up again. |
| Sync | [`plaid-sync-service.ts`](../../backend-cluster/backend-v2/src/features/plaid/service/plaid-sync-service.ts) takes a per-item lock that is the in-process [`async-lock`](../../backend-cluster/backend-v2/src/shared/lock/lock.ts), although the feature's `AGENTS.md` calls it distributed. It then pages `/transactions/sync`: added rows are inserted, modified rows updated (even after submission), removed rows hard-deleted (lines 532–545). `pending_transaction_id` is stored and never read. Login-required errors are detected by matching the message text (around line 624). |
| Fallback sync | The six-hourly `plaid-sync` job exists but is `enabled: false` ([`job-scheduler.ts`](../../backend-cluster/backend-v2/src/scheduler/job-scheduler.ts), lines 112–117). |
| Categorization | `suggestCategories` (`plaid-item-service.ts`, lines 590–639) sends each staged row's date, payee, name, and amount, plus the ledger's open accounts, to the LLM. It uses no ledger history and no quota. The dashboard ignores the returned confidence and applies every suggestion. The REST and MCP descriptions nevertheless say the suggestions are "drawn from the ledger's own history" ([`banks-handler.ts`](../../backend-cluster/backend-v2/src/features/ledger/api/rest/v1/banks-handler.ts) line 166, [`mcp-resources.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/api/mcp-resources.ts) line 373). |
| Submit | Only request handlers call `submitTransactionsToLedger`: REST `banks-handler.ts:252`, GraphQL `plaid-resolver.mutation.ts:203`, MCP `bank-import-tool.ts:382`. [`buildBeancountTransaction`](../../backend-cluster/backend-v2/src/features/plaid/utils/plaid-mapper.ts) writes flag `!` for pending rows and `*` otherwise, and `import-id: "plaid:<transactionId>"`. The payee is Plaid's `merchant_name`, often empty, and the narration is Plaid's `name`, the bank's raw descriptor, both copied as they are. Sync keeps only the date, amount, `merchant_name`, `name`, category, and pending state of each transaction ([schema](../../backend-cluster/backend-v2/src/features/plaid/data/plaid-transaction-model/schema.ts)); the purchase date, location, payment channel, and check number that Plaid also returns are dropped. A batch is refused when the ledger already holds one of its import IDs. Submit takes no lock, marks rows synced without a compare-and-set, and stores the batch's hash as every row's `ledger_entry_hash`. |
| Receipts | [`insertReceiptTransaction`](../../backend-cluster/backend-v2/src/features/ledger/workflow/ledger-receipt-workflow.ts), which the dashboard's receipt page calls, always writes a new `*` entry with the receipt: S3 storage puts its URL in `receipt` metadata, and git storage commits the file with a `document` directive and a `^rcpt_` link. It never looks for a bank entry the receipt belongs to. Mobile receipt capture does not call it at all: it writes through the generic `addEntries` and keeps no receipt file ([`use-receipt-workflow.ts`](../../mobile/src/screens/receipt-capture-screen/use-receipt-workflow.ts), line 192). Bank submission never looks at receipt entries either: `assertNotAlreadyImported` (`plaid-sync-service.ts`, lines 895–935) compares `import-id` values only. |
| Authorization | Background `plaid_webhook` and `plaid_scheduler` provenance is already admitted for sync, submit, and delete ([`authorization-service.ts`](../../backend-cluster/backend-v2/src/server/api/authorization/authorization-service.ts), lines 202–207 and 772–795), but [`authz/README.md`](../../backend-cluster/backend-v2/authz/README.md) (line 266) lists submit as session, OAuth, or API key only, and no code path submits in the background. |
| AI quota | The three Plaid LLM call sites run without the per-user quota check that other Path B consumers make; [ADR 011](./ADR011-backend-v2-ai-api-usage.md#follow-up-open) left that open. Since this baseline, ADR 011's [2026-12-06 amendment](./ADR011-backend-v2-ai-api-usage.md#amendments) gated all three ([w4/m62](../../.pm/w4/done/m62/README.md)), which also removed the "ledger's own history" claim from the suggestion descriptions. |

### Gaps

| # | Gap | Effect | Evidence |
| --- | --- | --- | --- |
| G1 | Duplicates are judged by institution | A second login at the same bank (personal and business, or two people) cannot be connected | `plaid-item-service.ts` 970–994 |
| G2 | A refused Item is not removed | The Item stays live at Plaid after the user is told it failed | same lines; `removeItem` is called only on unlink, ledger delete, and account delete |
| G3 | Nothing reaches the ledger without a request | Staged rows wait indefinitely; unattended books need a customer-run job | the three request-handler callers above |
| G4 | Categories are LLM guesses without history | Suggestions ignore what the user booked before; descriptions claim the opposite | `plaid-item-service.ts` 590–639; `banks-handler.ts` 166 |
| G5 | Pending and removed rows are mishandled | A submitted pending entry plus its posted replacement can be booked twice under different import IDs; a row removed after submission leaves its entry behind without notice | `plaid-sync-service.ts` 532–545; `plaid-mapper.ts` |
| G6 | Submission is not serialized | Two submits of the same row can both write; the lock only covers one process | `shared/lock/lock.ts`; `submitTransactionsToLedger` |
| G7 | The webhook path drops work | Redeliveries are not deduplicated, and the fallback sync is off. Failed syncs were not retried and stuck rows never reclaimed (closed since by [w31-routine/752](../../.pm/w31-routine/done/752.md), 2026-12-31) | `plaid-webhook-service.ts`; `job-scheduler.ts` 116 |
| G8 | Connections that need a person are silent | `requires_reauth` shows only on the bank card; `NEW_ACCOUNTS_AVAILABLE` is ignored; the sync's login-required check never matched a real Plaid error (closed since by `86f88868b`, which reads Plaid's `error_code`). `PENDING_EXPIRATION` and `PENDING_DISCONNECT` stopped the sync seven days early (closed since by [w31-routine/755](../../.pm/w31-routine/done/755.md), 2026-12-31: the bank stays `active` with the warning as its `errorCode`) | `plaid-webhook-service.ts` 188–221; `plaid-sync-service.ts` ~624 |
| G9 | AI calls bypass quota, and mappings are saved unconfirmed | Plaid AI spend is uncapped per user (closed since by ADR 011's 2026-12-06 amendment); a wrong mapping silently misroutes every entry from that account | ADR 011 D4; `plaid-item-service.ts` 865–934 |

## User journeys

Each journey says what the owner does, what happens today, and which decision changes it. Only the ledger's owner or an administrator can connect and manage banks, today and after. Three wireframes show the screens the journeys pass through; they fix what each screen must let the owner do, not its visual design.

### J1. Connect a bank with several accounts

1. The owner clicks Connect bank and signs in at the bank inside Plaid Link, where they choose which accounts to share, for example a checking and a savings account.
2. Each shared account appears under the bank with a suggested ledger account and a currency. Today the suggestion is saved without being confirmed (G9). After D9 it is only a suggestion until the owner accepts it, one by one or with Accept all. When the suggested account does not exist in the ledger yet, accepting it opens the account (D12).
3. The owner makes one import choice for each account (D5, D12):
   - **Don't import**: nothing is fetched for this account.
   - **Import for review**, the default: every transaction waits for the owner to categorize and confirm it.
   - **Import what I've booked before**: merchants the owner has booked before, and matches to a receipt or a transfer, are booked; the rest waits for the owner.
   - **Import everything, AI categorizes the rest**: what is not recognized is categorized by AI and booked flagged `!`, until the owner confirms it.

   The two automatic options need an accepted ledger account and a currency. Once the first sync has brought transactions, each automatic option says how many of the account's waiting ones it would book now (D5).
4. From then on, each account's transactions follow J4. An account left on Import for review is offered the switch later, with a preview, when the owner's own bookings start to explain its transactions (D5).

Two bank accounts cannot map to the same ledger account (D11).

![Wireframe of the bank connections page: a reconnect banner; one card per bank login, each listing its accounts with a ledger account, a currency, and one import choice of four (don't import, import for review, import what I've booked before, or import everything with AI categorizing the rest); a suggested ledger account that does not exist yet is created when accepted; a second login at the same bank and another bank appear as their own cards; a repeated account is refused by name; a button lists the merchants that history books automatically, each of which can be set to Always ask.](../images/ADR028-wireframe-bank-connections.svg)

### J2. Connect a second login or another bank

A second bank is connected the same way. A second login at a bank already connected, such as a business login beside a personal one, is refused today (G1). After D1 it is accepted when its accounts are new, and refused, with the accounts already connected named, when it would link the same account twice. A refused or half-saved link leaves nothing behind at Plaid (D2).

### J3. Add or remove accounts later

The owner opens Manage accounts on a connected bank, which reopens Plaid Link in update mode to change the shared accounts; the account list is then reconciled. When the bank itself reports new accounts, nothing tells the owner today (G8). After D8 they get an email, reminders while it waits, and a banner, all leading to the same Manage accounts step. Newly shared accounts start at J1 step 2.

### J4. A day with automatic import on

1. The bank posts a transaction. Plaid notifies the backend, which syncs it within minutes; a six-hourly sync catches a missed notification (D3).
2. The row is matched first (D10): if a receipt entry or the other side of a transfer already records it, the row completes that entry.
3. Otherwise, when the ledger's history explains the merchant with high confidence, the row is added with that category (D4, D5).
4. What is left depends on the account's choice. Under "Import what I've booked before" it waits in the review list (J5). Under "Import everything" AI categorizes it and it is booked flagged `!`, to be confirmed in J5; when the owner's AI quota is used up, it waits instead, and the owner is told (D16).
5. Pending transactions wait for their posted version under every choice.

Once a week the owner gets a summary email: what was booked on its own, and what waits for them, with a link to the review page (D16).

Today every row stops at step 1 until someone submits it (G3).

### J5. Review what waits

The owner opens To review, the bank transactions page, from the Import menu, which shows how many things wait (D16). Everything that needs the owner is on this one page, whether it came from the bank or from a receipt:

- **Needs a decision.** Bank rows and receipts that D10 could not decide show their candidates, and the owner resolves each one as the same purchase as a candidate or as a separate one. Rows the bank removed after they were imported are listed here too (D6).
- **To categorize.** Rows are grouped by merchant (D16). Each group or row shows a suggested category, payee, and narration: from history first, at no AI cost, and from the LLM only when the owner asks and has quota left (D4, D9). One category set on a group applies to every row in it. The owner submits what they want and discards the rest. A manual submit runs the same matching as automatic import, so it cannot double-book a receipt either.
- **Booked by AI, to confirm.** Entries that AI booked, already in the ledger and flagged `!`: the owner confirms them or corrects the category, which clears the flag. A merchant confirmed twice is from then on booked from history without AI, and the page says so when it happens.
- **Receipts with no card transaction.** A receipt on a mapped account still unmatched after N days (open question 10): the owner keeps it as its own entry or picks the transaction it belongs to.
- **Imported automatically.** Each entry says why it was booked and offers Undo, which puts that one entry back as it was and its row back in review (D14).

When history starts to explain the waiting rows of an account set to Import for review, the page offers to switch that account on and first shows what it would book (D5).

![Wireframe of the To review page: a summary of what automatic import did; a notice that AI quota is used up and an offer to switch an account on with a preview; bank rows and receipts that need a decision, each with its candidates and the choices Same purchase or Separate purchase; rows to categorize grouped by merchant with history or AI suggestions; entries booked by AI that wait to be confirmed; receipts with no card transaction; and the rows imported automatically, each saying why and offering an undo of that entry alone.](../images/ADR028-wireframe-bank-review.svg)

### J6. A receipt and its bank transaction, in either order

A card purchase reaches the books from two sources: the bank transaction Plaid syncs, and the receipt the customer photographs, drops on the receipt page, or leaves in an inbox. They arrive in either order, often days apart. Whichever arrives first becomes the entry; whichever arrives second completes it. The ledger ends with the same entry either way: the receipt gives it the date, payee, narration, and category, and the bank gives it the amount charged (D10).

No client decides which case it is in, because no client can know what arrived first. Each write looks before it adds: bank submission looks for the receipt entry, and `insertReceiptTransaction` looks for the bank entry. The dashboard, mobile, an inbox job, and an MCP agent all make the same single call for a receipt. The receipt names the card that paid, read from its last four digits when the receipt prints them, so it is looked for on the right bank account (D15).

![Whichever arrives first is recorded. Bank first: auto-import adds the posted transaction, and the receipt later attaches to it, bringing its date, payee, and category. Receipt first: the receipt is inserted, and the bank transaction later merges into it, taking the bank's amount. Both orders end with the same entry. Cash receipts and bank rows without a receipt stay single entries. Uncertain matches, and near matches on another card or in another currency, are flagged with ! and wait for review.](../images/ADR028-first-recorded-second-matched.svg)

1. **Bank first.** Auto-import adds the posted transaction as a `*` entry with its `import-id` (D5). When the receipt arrives, `insertReceiptTransaction` finds that entry and adds the receipt to it instead of writing a new one (D10). The entry takes the receipt's date, payee, narration, and category, and keeps the bank's amount, so a tip is booked; the bank's date stays as `bank-date`.
2. **Receipt first.** `insertReceiptTransaction` finds no bank entry and writes a `*` entry with the receipt and no `import-id`, as it does today. When the bank transaction posts, auto-import finds that entry and merges into it instead of adding a second one: it adds the `import-id`, and the amount follows the bank's, so a tip added after the receipt was printed is booked (D10).
3. **One side only.** A cash receipt's entry is final. A bank transaction without a receipt is final too. That is the common case, and nobody is reminded.
4. **Exceptions.** When a match is not certain, nothing is merged: a bank row stays staged for review, and a receipt is written as its own entry, flagged `!`, with its candidates listed. This covers two or more candidates, a split entry whose amounts differ from the bank's, a hand-entered entry that looks like the same purchase, a receipt on a bank-fed account still unmatched after N days (open question 10), a receipt whose only near match is a bank entry on another card or in another currency (D15), and a merged bank transaction that Plaid later removes (D6). Once the owner resolves it, the flag returns to `*`. Every exception waits on the one review page (J5, D16).

The receipt page and the mobile screen keep their upload and review steps, where the review step also shows the card that paid (D15), and show one of three results after Record:

![Wireframe of the receipt page after Record, with three results: added to an existing card transaction, with the receipt's date, payee, and category and the bank's amount; recorded as a new entry that the bank transaction will complete; or recorded and flagged, asking which of two card transactions it belongs to. Each result offers an undo of that receipt alone.](../images/ADR028-wireframe-receipt-result.svg)

Both sides write `*`. A receipt is evidence of a real purchase, and Beancount counts `*` and `!` alike in every balance, so the flag is only a signal to a person. Flagging every receipt entry while it waits for its bank row would bury the exceptions that need one. Whether an entry still waits is read from its metadata instead: it carries a receipt, sits on a mapped account, and has no `import-id`.

### J7. A transfer between two linked accounts

The owner moves money from checking to savings, or pays a card from checking. Each account reports its own side. Today both sides can be booked, so the transfer appears twice. After D11 the second side completes the entry the first side made, and the transfer is booked once.

### J8. A pending transaction posts, or the bank removes one

Automatic import ignores pending rows. An owner who submits a pending row by hand gets a `!` entry; today its posted version books a second entry (G5). After D6 the posted version updates that entry in place. When the bank removes a transaction that was already imported, the entry stays and the row is listed for review; today the row vanishes and the entry is left behind without notice.

### J9. The bank needs a new sign-in

Banks expire consent or ask for a new login. Today the only sign is a status on the bank's card (G8), and automatic work quietly stops. After D8 the owner gets an email, a reminder on the third and the seventh day while it still waits, and a banner. The email's Reconnect link opens that bank's reconnect step directly, in a phone's browser too, and the owner signs in again through Plaid Link in update mode. Syncing resumes from where it stopped, and nothing is imported twice (D10 step 1).

### J10. Disconnect a bank

The owner disconnects a bank from its card. The Item is removed at Plaid, the staged rows go with it, and every entry already in the ledger stays, with its `import-id`. Reconnecting the same accounts later stages their recent transactions again; those already in the ledger are recognized by `import-id` and skipped (D10 step 1) instead of refusing the whole batch as today.

### J11. An API key or an MCP agent

A script or an agent cannot connect or reconnect a bank: that needs the account holder in Plaid Link. With a write credential on a ledger whose bank is connected, it can read the banks and their attention state, turn automatic import on or off, list staged rows with their suggestions, submit or discard them, resolve matches, undo an automatic write (D14), read what waits for the owner (D16), and record receipts through `insertReceiptTransaction`, all with the results the dashboard gets (see API parity).

### J12. The owner loses write access

Automatic import writes on behalf of the Item's user. Before each background write the service checks that user's current write access to the ledger; a user who lost it gets no automatic entries, and their rows stay staged (D5).

## Decision

Keep linking and reconnecting manual, fix the defects that background writes would amplify, let each bank account opt in to automatic import, by default only of transactions the ledger's own history already explains, and complete the receipt or transfer entry that arrived first instead of adding a second entry. The completed entry is the same in either order, every automatic write can be undone on its own, and what waits for the owner is on one page and reaches them by email when it matters.

![Plaid bank connections v2: duplicate checks by account with Item removal on refusal; webhooks deduplicated and retried, with reauth and new-account notices by email; sync and submit share the item lock; a new auto-import step first matches posted rows to receipt or transfer entries already booked, then submits history-matched rows for opted-in accounts as the background principal; LLM suggestions on request, or in the background only for accounts whose owner chose to let AI book the rest, always within quota; emails with reminders, a quota notice, and a weekly summary; one review page with Undo per entry.](../images/ADR028-plaid-v2-architecture.svg)

### D1. A duplicate is an account, not an institution

Follow Plaid's guidance on [preventing duplicate Items](https://plaid.com/docs/link/duplicate-items/): compare accounts, and refuse before the public token is exchanged. Plaid describes a one-Item-per-institution check, as built today, and says it "is not recommended as the primary means of detecting duplicate Items".

An incoming account duplicates one already linked to this ledger when the first of these rules that applies says so:

1. **Both accounts carry a `persistent_account_id` and the values are equal.** Plaid fills this field only for depository accounts at institutions that use tokenized account numbers (Chase, PNC, and US Bank). There the account number changes with every link, but this identifier stays the same across Items ([accounts](https://plaid.com/docs/api/accounts/)).
2. **Otherwise, the institution, account name, and mask are all equal**, as Plaid recommends. Type and subtype must agree too, because Plaid notes that a mask "may be non-unique between an Item's accounts".
3. **When the incoming account has neither a name nor a mask,** Plaid's fallback applies: the same institution for the same user (`client_user_id` is our user ID) counts as a duplicate.

Any other link to the same institution creates a second Item.

- Check twice. Link's `onSuccess` callback returns metadata with the institution and each account's name, mask, type, and subtype, but the dashboard's launcher passes on only the public token today (`use-plaid-link-launcher.ts`). It sends the metadata with the exchange, so an obvious duplicate is refused without exchanging, as Plaid advises. That metadata comes from the client and has no `persistent_account_id`, so after the exchange the server checks again against `/accounts/get`, which is authoritative; a duplicate found there is removed (D2).
- `plaid_accounts` already stores each account's name, type, subtype, and mask. It gains `persistent_account_id`, so rule 1 can compare against accounts linked earlier.
- When the matching account belongs to an Item in `requires_reauth`, the refusal says to reconnect that bank (update mode), not to unlink it.
- Otherwise the refusal names the accounts already connected and points to Manage accounts.

Account-level checking protects the books as well as the bill. Plaid lists an account linked more than once as a cause of duplicate transactions, because each Item then reports the same activity ([troubleshooting](https://plaid.com/docs/transactions/troubleshooting/)). Bank submissions are deduplicated by `import-id`, which is Plaid's `transaction_id`, and Plaid does not document that those IDs agree across Items, so the ledger check cannot be relied on to stop the second copy. Plaid also warns that duplicate Items "may cause you to be charged multiple times for the same Item".

### D2. Never leave an Item behind

Every path that discards an Item after the exchange calls `/item/remove` first: a duplicate refusal, a failure to save, and `USER_PERMISSION_REVOKED`. The Item row and its account rows are inserted in one database transaction, so a half-saved link cannot exist. Items orphaned before this change are found once by comparing Plaid's Dashboard with `plaid_items` (open question 5).

### D3. The webhook path does not drop work

- Store the SHA-256 of each delivery's raw body and keep it unique while the row is retained, so a redelivery is acknowledged and dropped.
- The processor awaits the sync it starts. A failed sync fails the event, which the existing backoff retries.
- Rows left in `processing` for more than 15 minutes return to `pending`.
- Read login-required and other Item errors from Plaid's `error_code`, not from the message text.
- Enable the six-hourly fallback sync. It runs under the same per-item lock and catches any webhook that never arrived.

### D4. Categories, payees, and narrations come from the ledger's history first

Port the rule the customer import skill already follows, [`categorization.md`](../../skills/beancount-import/references/categorization.md), to the hosted path, so both importers suggest the same account for the same merchant:

1. Collect earlier transactions that post to the row's mapped ledger account, with their payee and counter-account.
2. Match the row's payee: exact or prefix merchant match is strong; overlap on distinctive words is medium.
3. Take the most frequent counter-account among the matches, ties broken by recency.
4. Grade it as that file does: **high** is at least two consistent priors on a strong match; **medium** is one prior, a weak match, or inconsistent priors; **low** is no usable prior.

Every suggestion carries `source` (`history` or `ai`), `tier`, and the number of priors. The LLM is consulted only for rows without a high or medium history match and only when someone asks, and it then receives recent history as examples, as the general suggestion path already does (the `recentExamples` that `suggestCategories` in `llm-service.ts` collects). The REST and MCP descriptions, which stopped claiming history in w4/m62, are updated to describe it.

The same match supplies the payee and the narration, so one merchant is written one way throughout the books:

| Field | First | Then | Otherwise |
| --- | --- | --- | --- |
| Payee | The spelling the matched history entries use most | The merchant name the LLM cleans out of the bank's descriptor, when the LLM is consulted | Plaid's `merchant_name`, else empty |
| Narration | The narration the matched history entries share, when they agree | A short description from the LLM, when it is consulted and the bank's fields support one | Empty |

The LLM writes these in the same call that suggests the category, so they cost no extra quota, and only from the fields the bank sent: it never states what was bought when the descriptor does not say. History always wins over the LLM, and a payee the owner has confirmed becomes history. The owner can edit both fields in review before submitting. The bank's descriptor is data, never an instruction, as `dedup.md` and the import skill treat imported text.

**Merchants the ledger books on its own.** The bank connections page lists every merchant whose history reaches the high tier, with the account it is booked to and the number of priors, so the owner can see what has been learned. The owner can set a merchant to Always ask, for a store where one card buys both groceries and household goods; its rows then wait in review with the history suggestion filled in, whatever the tier. The list is computed from the ledger; the Always ask setting is a per-ledger row in Postgres, not ledger text, read and set on the three surfaces (API parity).

### D5. Automatic import is opt-in per bank account and history-first

Each bank account gets `autoImport` (`off`, `history`, or `all`, default `off`) and an optional `targetFile` (must already exist; default `main.bean`). After every sync of an Item, whether from a webhook, the fallback job, or a manual request, the service submits the staged rows that meet all of these:

- the account has `autoImport` set to `history` or `all`, a ledger mapping, and a currency;
- the row is posted, not pending;
- D10 found nothing to complete, and the row's D4 suggestion is `history` at the high tier;
- the row's merchant is not set to Always ask (D4), and the owner has not undone this row's automatic import before (D14).

D10 runs first, as dedup runs before categorization in `dedup.md`. A row that D10 merges into an existing entry needs no category, because that entry already has one; a row that D10 sends to review is not imported.

What happens to the remaining rows depends on the setting:

- Under `history`, they stay staged for review. No LLM suggestion is imported, whatever its confidence.
- Under `all`, the LLM categorizes each remaining row, proposing its payee and narration in the same call (D4), and it is booked with flag `!` and `import-rule: "ai"`. The flag is the difference from the rejected alternative of trusting the model's confidence: nothing the model chose counts as settled until the owner confirms it or corrects it, which sets the flag to `*`. A confirmed entry is ordinary history, so a merchant confirmed twice reaches the high tier and stops needing the model. These calls are charged to the owner's AI quota (D9); when it is used up, the rows stay staged, as under `history`, and the owner is told (D16).

`all` is never a default and is never switched on for the owner. A new ledger has no history, so under `history` its first transactions all wait for review; the account's choice says so when it is made.

**Switching on shows what it would book.** Choosing `history` or `all` for an account first shows which of its staged rows that choice would book now. The preview is the same D10 and D4 run with nothing written and no AI call; under `all`, the rows AI would categorize are counted, not sent. Confirming books those rows and every later one, so rows already waiting are imported after the preview instead of being skipped (decides open question 2). While an account is set to Import for review, the review page counts its staged rows that history explains at the high tier and, once there are any, offers the switch with the same preview. The owner can dismiss the offer for that account. The dashboard still preselects Import for review: when an account is linked, its first sync may not have arrived, so a choice asked for then would be made without this evidence.

Background submission runs as the `PlaidBackgroundPrincipal` with the provenance of the sync that triggered it (`plaid_webhook` or `plaid_scheduler`). The policy already admits it; this record makes that the intended policy and corrects `authz/README.md`. As with background sync, the service re-derives the Item's user and ledger and checks the user's current ledger write relationship before writing; a user who lost write access gets no automatic entries. A manual sync submits under the requesting identity. Automatically imported entries carry `import-rule` beside `import-id`: `"history"`, `"match"` for an entry a background merge completed, or `"ai"`, so each can be found and audited. They carry no tag: `import-rule` already finds them, the review page lists them, and a tag would mix with the owner's own (decides open question 6).

### D6. Pending and removed transactions neither double-book nor vanish

- When a posted row arrives whose `pending_transaction_id` names a row already submitted, sync does not stage it. It updates the existing entry in place: flag `!` becomes `*`, the date and amount follow the posted row, `import-id` becomes the posted ID, and the pending ID moves to `import-id-2`, the key the `bea` import path already reads. The posted row is marked synced.
- A row Plaid removes after it was submitted is kept with state `removed_after_import` and listed for review. The ledger entry is never deleted automatically.

### D7. One writer at a time, per Item and per ledger

Manual and automatic submission take the same per-item lock as sync. Marking a row synced is a compare-and-set on `synced_to_ledger = false`, and a row that loses the race is skipped. Each row stores its own entry hash from the bulk write, which D6's in-place update needs.

Matching and writing (D10, D11) are serialized per ledger as well, after the item lock, because a receipt write and a bank row from any Item can target the same entry: submission and `insertReceiptTransaction` take one per-ledger lock around matching and writing. A merge also edits through the source-slice update with the entry's `sha256sum`, so a change made outside the lock fails the edit and the row is matched again.

The lock stays in-process. That is correct while backend-v2 runs as one instance, as production and the bex Blueprint do today; moving it to Redis is a prerequisite for running more than one, and the Plaid `AGENTS.md` says so instead of "distributed".

### D8. Tell the owner when a connection needs them

Items gain `needsAttention`: `reauth` (set by `ITEM_LOGIN_REQUIRED`, `PENDING_EXPIRATION`, `PENDING_DISCONNECT`, or `ERROR`) or `new_accounts` (set by `NEW_ACCOUNTS_AVAILABLE`), cleared by `LOGIN_REPAIRED` or a completed update-mode Link with account reconciliation. Each transition into a needs-attention state sends one transactional email to the Item's user through SendGrid, claimed once per transition the way billing emails are, and the dashboard shows a banner. Reconnecting still needs the account holder in Plaid Link; this decision makes sure someone knows to do it.

While the Item still needs attention, a reminder follows on the third and the seventh day, each claimed once the same way; after that the weekly summary (D16) carries it until it is fixed. Automatic import that has quietly stopped is the failure an owner notices last (decides open question 4). Every notice links straight to that bank's step on the connections page (an `item` and an `action`, reconnect or manage accounts), which opens Plaid Link at once. The mobile app has no bank screen and the email is often read on a phone, so that step works at phone width; Plaid Link runs in a mobile browser.

### D9. AI runs on request, inside quota

[ADR 011](./ADR011-backend-v2-ai-api-usage.md#amendments)'s 2026-12-06 amendment has since closed its Plaid follow-up: all three call sites check the quota ([w4/m62](../../.pm/w4/done/m62/README.md)). This decision keeps every new call inside that gate. Background paths, meaning auto-import and post-link setup, call the LLM in one case only: an account whose owner chose `autoImport = all` (D5). Otherwise category and account-mapping suggestions call it only when someone asks. Every call, in the background or on request, checks the quota first and records usage afterward; the checks go through `aiCfoUsageService`, like the other Path B consumers. `autoMapAccounts` stops saving its guesses: the dashboard presents them for confirmation, as its Accept all button already allows. Auto-import trusts the account mapping, so an unconfirmed guess there would misroute every automatic entry from that account.

### D10. Match before create: the second arrival completes the first

One matcher serves both sides, so they never disagree about whether two records are the same purchase. It follows the customer import skill's dedup layers ([`dedup.md`](../../skills/beancount-import/references/dedup.md)) with one difference: a confirmed match writes the bank row's `import-id` onto the existing entry, so the next import matches it exactly instead of fuzzily. The skill's workflows only append, so they leave that ID unwritten and the same review can recur.

**The same entry in either order.** Whichever side arrives first, the completed entry is the same, so the owner never has to know which came first. The receipt supplies the date, payee, narration, category, and document, because it records what was bought, which a bank descriptor does not. The bank supplies the amount on its own account, `import-id`, `bank-description`, and `bank-date`, because it records what was charged. One counter posting follows the bank's amount, so a tip lands on the receipt's category. Split counter postings keep the receipt's amounts, and when their total differs from the bank's, the entry is flagged `!` for review. Both merge paths below apply this rule (decides open question 12).

**Bank side.** Before automatic or manual submission adds a row, it checks the ledger in this order and stops at the first hit:

| Step | The ledger holds | Then |
| --- | --- | --- |
| 1 | The row's `import-id`, or the same value under `import-id-2` | Already imported: mark the row synced and write nothing. A batch is no longer refused for it. |
| 2 | An entry made from a receipt: it posts to the row's mapped account, the bank amount is 100–125% of that posting's amount, it is dated from five days before to one day after the bank's posting date, it has no `import-id`, and it carries a receipt (`receipt` metadata or a `^rcpt_` link) | Exactly one: merge into it. More than one: review. |
| 3 | The other side of a transfer (D11) | Exactly one: merge into it. More than one: review. |
| 4 | An entry without `import-id` metadata that posts the same amount to the row's mapped account within three days, with a similar description (entered by hand, or older than the convention) | Review, never automatic: a wrong merge loses a real transaction and a wrong add books one twice, as `dedup.md` warns. |
| 5 | A near match (D15): an entry that carries a receipt and no `import-id`, inside step 2's date window, whose payee is similar to the row's `bank-description` (D4's word overlap), but that posts to another account within step 2's amount tolerance, or to the mapped account in another currency | Review, never automatic: the receipt was probably recorded against the wrong card, or in the currency printed on it. |
| 6 | None of these | Add a new entry, categorized and gated by D4 and D5. |

A merge into a receipt entry edits that entry through the source-slice update. It adds `import-id`, `import-rule: "match"`, and `bank-date` (the bank's posting date). It sets the posting on the mapped account to the bank's amount, and the counter posting with it when there is exactly one. It keeps the receipt's date, payee, narration, category, and document. An entry with more than one counter posting keeps its amounts, and when they differ from the bank's it is flagged `!` for review. The bank row is marked synced with that entry's hash. Each merge is one commit, whose sha the submit result reports, and saves the entry as it was before, so Undo can put it back (D14).

**Receipt side.** `insertReceiptTransaction` runs the same matcher before it writes. Candidates are entries that carry an `import-id` and no receipt, post to the account of the receipt's payment posting, and pass the same tolerance and date window seen from the receipt's side.

| Candidates | Then |
| --- | --- |
| Exactly one | The receipt is added to that entry: under git storage the file is committed with a `document` directive and the entry gains the `^rcpt_` link, under S3 storage the entry gains `receipt` metadata, and the input's `meta` is written onto it in the same edit. Following the rule above, the entry takes the receipt's date, payee, narration, and counter postings, and keeps the bank's amount on the mapped account, its `import-id`, and `bank-description`; `bank-date` records the bank's date when it differs. An entry AI booked (`import-rule: "ai"`, flagged `!`) takes the receipt's category instead of the model's, returns to `*`, and its `import-rule` becomes `"match"`. The edit is one commit and saves the entry as it was before (D14). |
| None, and no near match | A new `*` entry, as today. |
| None, but a near match (D15) | A new entry flagged `!`, with the near matches as `receipt-candidates`, resolved as for more than one. |
| More than one | A new entry flagged `!`, with `receipt-candidates` metadata naming the candidates' entry hashes, listed for review. Resolving it as the same purchase as one candidate moves the receipt onto that entry and removes the receipt's own entry, in one commit; resolving it as a separate purchase clears the flag and the metadata. |

The result reports `outcome` (`attached`, `inserted`, or `needs_review`), the hash of the entry the receipt is now on, and `commit`, so the receipt page can say where the receipt went and offer an undo of that receipt alone (D14). When the receipt landed on the wrong entry, the same resolve operation takes it off again and records it as its own entry, marked so that the matcher leaves it alone. `requestId` retries keep today's contract: the same request returns the first result. The authority is unchanged: insertion's composite decision already requires the ledger's content-write and asset-write relationships, and a content writer may read the entries it is matched against (in [`model.fga`](../../backend-cluster/backend-v2/authz/model.fga), `reader` includes `writer`). Mobile receipt capture switches from `addEntries` to `insertReceiptTransaction`, so its receipts are stored and matched as well.

**Flags.** Every write in this decision is `*`. Only an exception becomes `!`: a review outcome above on either side, or a receipt entry on a mapped account still without an `import-id` N days after its date (open question 10). Resolving the exception restores `*`.

### D11. A transfer between two linked accounts is one entry

With checking, savings, and card accounts all mapped, a transfer or a card payment arrives twice, once from each account, and each bank words its side differently (`TRANSFER TO SAVINGS`, `TRANSFER FROM CHECKING`). The second row matches (D10 step 3) an entry that carries another mapped account's `import-id` and posts the same amount to this row's mapped account within three days, whatever the description, as `dedup.md`'s Layer 2b reads it. The merge adds the row's ID as `import-id-2`, the key `dedup.md` and the `bea` import path already read, and changes no amount. Two bank accounts may not map to the same ledger account: the mapping update refuses it, so every row names exactly one ledger account and a merge cannot cross accounts. D15's near matches look across accounts only to ask the owner, never to merge.

### D12. Each bank account is set up where it is mapped

- **Create while mapping.** The mapping form may suggest a ledger account that the ledger does not have, named after the bank and the account (the suggestion comes from the LLM, on request and inside quota, as D9 requires). Accepting it opens that account with one `open` directive, dated the day of the account's earliest staged transaction, in its own commit; the mapping is saved only after the directive is written. The owner can edit the name first.
- **Sync per account.** `plaid_accounts.enabled` already decides which accounts sync reads, but nothing can set it: every account is created enabled and stays so. It becomes settable on each account. Switching it off stops fetching for that account, turns its automatic import off, and leaves its staged rows and ledger entries as they are; switching it on resumes from the Item's cursor.
- **One choice in the dashboard.** `enabled` and `autoImport` stay two settings on the three API surfaces, but the dashboard presents them as one choice per account, because two switches side by side read as the same question. "Don't import" is `enabled` off; "Import for review" is `enabled` on with `autoImport` off; "Import what I've booked before" is `autoImport = history`; "Import everything, AI categorizes the rest" is `autoImport = all`. The labels say what each option leaves to the owner: the third names the owner's own earlier bookings instead of "history", and the fourth names AI, because letting a model write categories into the books is a choice the owner should make knowingly. A bank that needs a new sign-in shows the choice as paused and keeps it.

### D13. Keep what the bank said

A readable payee and narration must not cost the information in the bank's own words: the store number and city, the processor prefix (`SQ *`, `PAYPAL *`), a check or reference number. The staging table is not a safe place for it, since sync overwrites modified rows and deletes removed ones.

- **In the ledger.** Every entry made or completed from a bank row carries `bank-description`, the bank's descriptor exactly as Plaid's `name` gave it. Neither history nor the LLM rewrites it. Matching and dedup (D10) compare this text, not the cleaned payee.
- **In sync.** Each staged row also keeps Plaid's `authorized_date`, `location`, `payment_channel`, and `check_number`. The matcher uses `authorized_date`, when present, as the purchase date in place of the posting date, which narrows D10's date window; the location gives a second signal against a receipt's printed address.
- **In the entry.** The entry also carries what a reader or an auditor would look for, each key only when the bank supplies a value: `bank-date`, `check-number`, and `bank-reference`. The channel and the location stay on the staged row. Written on every entry, they would add two lines to most transactions in a file the owner reads and edits, for facts only matching uses. The staged row keeps them after submission, since it is marked synced, not deleted, so the receipt side reads them through the entry's `import-id`; disconnecting the bank (J10) loses them, which costs a matching hint, not a record.

Every metadata key a bank row can put on an entry, and where each value comes from:

| Key | From Plaid | When it is written |
| --- | --- | --- |
| `import-id` | `transaction_id`, as `plaid:<id>` | Always |
| `import-id-2` | `pending_transaction_id` of the row this one replaced (D6), or the `transaction_id` of a transfer's other side (D11) | Only in those two cases |
| `import-rule` | none; `history`, `match`, or `ai` | Only on entries written or completed in the background (D5) |
| `bank-description` | `name`, unchanged | Always |
| `bank-date` | `date`, the posting date | When it differs from the entry's date |
| `check-number` | `check_number` | When present |
| `bank-reference` | `payment_meta.reference_number` | When present |

These Plaid fields are kept on the staged row for matching and review but are not written to the ledger: `authorized_date` (it becomes the purchase date the matcher uses), `payment_channel` and `location` (matching hints, as above), `merchant_name` (the payee's last fallback, D4), `personal_finance_category` (the bank's taxonomy, which D4 does not use), `counterparties`, the location's coordinates, `logo_url`, and `website`.

The fullest case is a card purchase whose receipt arrived first and whose bank row then completed it. A check number never appears on a card purchase; it is shown here only so that every key appears once:

```beancount
2026-11-03 * "Corner Cafe" "Lunch" ^rcpt_8fK2mQx1
  import-id: "plaid:Kx3vQ9dYbLhE7mZpA1nW"
  import-id-2: "plaid:Pn8sT2cRfUjG4kXoB6yV"
  import-rule: "match"
  bank-description: "SQ *CORNER CAFE 0042 SAN FRANCISCO CA"
  bank-date: 2026-11-05
  check-number: "1042"
  bank-reference: "REF20261105A7"
  Liabilities:HarborCard  -21.60 USD
  Expenses:Food            21.60 USD
```

The `^rcpt_` link ties the entry to its receipt document under git storage; under S3 storage the entry carries `receipt: "<url>"` instead. `import-id-2` holds the pending row's ID, because the purchase was first seen pending. An ordinary automatic import is much shorter:

```beancount
2026-11-05 * "Corner Grocer" "Groceries"
  import-id: "plaid:Zt5wM1aQeNcD8rHuJ3xS"
  import-rule: "history"
  bank-description: "CORNER GROCER #114 SAN FRANCISCO CA"
  Assets:FirstBank:Checking  -35.20 USD
  Expenses:Food:Groceries     35.20 USD
```

### D14. Undo works on one entry

Every Undo that the review page and the receipt result offer acts on one entry, not on a commit. `revertCommit` refuses once a later commit has changed any file the commit touched, and automatic import writes every account's entries to one target file, so an undo by commit would stop working at the next sync. One automatic run also writes all its rows in one commit, which an Undo per row cannot split.

- **An entry automatic import added** (`import-rule` `history` or `ai`). Undo deletes that entry through the source-slice delete, checked against its `sha256sum`. Its row returns to To categorize, marked so that automatic import passes it over (D5).
- **A merge or an attach**: a bank row that completed a receipt or transfer entry, or a receipt added to a bank entry. Before the edit, the matcher saves the entry's source slice, with the hash the edit gives the entry, in a `ledger_entry_merges` row. Undo writes the saved slice back through the source-slice update. A bank row returns to Needs a decision, and the matcher does not propose that pairing again. Undo on the receipt page also removes what the attach added, which under git storage includes the `document` directive and the file; Not this one instead writes the receipt as its own entry, as D10 describes.
- **An entry changed since.** When the entry no longer has the hash the write gave it, Undo writes nothing and says the entry was edited since, with a link to it, so no later change is lost; the owner edits it by hand.

Each Undo is one commit, made with the authority of the write it undoes. Saved slices are kept for 90 days; after that the entry is edited by hand like any other.

### D15. A receipt is matched on the card that paid it

The receipt side looks for its bank entry only on the account of the receipt's payment posting (D10). Today that account is the model's guess from the ledger's account list (`sourceAccount` from `parseReceipt`, which fills the review form's payment account). A wrong guess, such as `Assets:Cash` for a card purchase, would book the purchase twice with nothing flagged, in either order, and the unmatched-receipt flag would not catch it either, since it watches only mapped accounts.

- **Read the card.** `parseReceipt` also reads the card's network and last four digits when the receipt prints them. When exactly one bank account mapped on the ledger has that mask and a confirmed ledger account, the result's `sourceAccount` is that account, and the result says why (`sourceAccountFrom: "card"`). It names only the ledger account, which the caller can already read. Otherwise the account is recommended as today.
- **Show the card.** The receipt review step on the dashboard and on mobile shows the payment account with the card it came from, "Harbor Card ••7715, connected", so a wrong card is visible before Record.
- **Send near matches to review.** When the payment account has no candidate, the matcher looks for a near match: a bank entry on another mapped account, inside the tolerance and the window, whose `bank-description` is similar to the receipt's payee; or one on the payment account with that payee in another currency, as a purchase abroad shows. A near match is never merged: the receipt is written flagged `!` with it as a candidate (D10). The bank side applies the same test as its step 5.
- **Spell the payee as history does.** When the printed merchant strongly matches a payee in the ledger's history (D4), `parseReceipt` returns history's spelling, so the receipt and the bank row write one merchant one way.

### D16. What waits for the owner is on one page, and reaches them

- **One review page.** The bank transactions page becomes To review, which holds everything that waits for the owner, from the bank or from a receipt: bank rows and receipts that need a decision, rows removed after import (D6), rows to categorize, entries AI booked, receipts on a mapped account still unmatched after N days, and what was imported automatically, with a banner for each connection that needs attention (D8). Bank rows come from staging; receipts come from the ledger, as flagged entries with `receipt-candidates` metadata or past the unmatched-receipt limit. The Import menu in the ledger header shows how many items wait.
- **Grouped by merchant.** To categorize groups rows by the merchant key D4 matches on, with each group's count and total. A category, payee, and narration set on a group apply to all its rows. A group of two or more submitted together gives that merchant the priors D4's high tier needs, so one pass over a new ledger's first weeks teaches it most of its merchants.
- **AI quota.** When automatic import leaves rows staged because the owner's AI allowance is spent, the review page says how many wait and when the allowance renews, and the owner gets one email per allowance period.
- **Weekly summary.** An owner with a connected bank gets one email a week covering each such ledger: what was booked automatically, completed, or booked by AI, what waits for them, and any connection that still needs attention, with a link to the review page. Nothing is sent in a week when nothing happened and nothing waits. The email has its own SendGrid unsubscribe group, enforced at send time like the checkout recovery email's ([ADR 027](./ADR027-backend-v2-checkout-recovery-email.md)). The same counts are on the review page and on the three surfaces (API parity).

### What stays manual

Connecting a bank, reconnecting it, confirming account mappings, choosing how each account imports, reviewing every row that history does not explain or confirming what AI booked for it, and deciding every match that is not certain.

## Consequences

- With auto-import on, a purchase from a merchant the user has booked before reaches the ledger minutes after the bank posts it, without a person and without AI cost.
- New or ambiguous merchants, pending rows, and accounts without a mapping still wait for review. Auto-import shrinks the queue; it does not empty it. An owner who chooses "Import everything" trades the queue for entries flagged `!` that AI categorized and that still need a look.
- A new ledger gets little from history at first. "Import everything" lets it start, and each confirmation turns into history. Grouping by merchant turns one review pass into history for most merchants, and the review page offers the switch once it would book something, with a preview.
- A second login at the same bank can be connected. Linking an account twice is refused with a message naming the account.
- No refused or half-saved link leaves an Item at Plaid.
- Users learn by email when a bank needs reconnecting or has new accounts to share, are reminded until it is done, and reach the step from a phone. They also learn when an AI allowance that "Import everything" relies on is spent, and a weekly email tells them what was booked and what waits, so they need not check the page to know.
- Plaid AI spend is already subject to each user's quota (ADR 011, 2026-12-06); `all` adds background calls inside that quota.
- A merchant reads the same on every entry, receipts included, and the bank's own wording stays on each one as `bank-description`. Entries carry no channel or location lines; those stay in staging for matching.
- Background work now writes ledger entries. The `import-rule` key and the audit log identify them.
- A receipt and its bank transaction become one entry, the same entry in either order: the receipt's date, payee, and category, and the bank's amount. A transfer between linked accounts is booked once.
- A receipt recorded against the wrong card, or in a foreign currency, waits for review instead of booking the purchase twice.
- Everything that waits for the owner is on one page, counted in the Import menu.
- Clients never choose between attaching and adding. The receipt page, mobile capture, an inbox job, and an MCP agent make one call, and its result says what happened.
- The receipt scenario that prompted this record needs no customer job on the bank side: rows reach the ledger on their own, and a receipt that arrived first is completed instead of duplicated. What remains outside is getting receipts in and pushing entries to the ERP.
- Background work now edits existing entries, not only appends: a merge adds an `import-id` and can change an amount. Each merge is its own commit marked `import-rule: "match"`, so it can be found, and Undo puts that one entry back even after later imports to the same file (D14). An entry the owner has edited since is left to them.

## API parity

| Capability | REST | GraphQL | MCP |
| --- | --- | --- | --- |
| Set `autoImport` (`off`, `history`, `all`) and `targetFile` (new) | `PUT …/bank-accounts/{accountId}/auto-import` | `updatePlaidAccountAutoImport` | `setBankAccountAutoImport` |
| Set `enabled`, the account's sync switch (new) | `PUT …/bank-accounts/{accountId}/sync` | `updatePlaidAccountSync` | `setBankAccountSync` |
| Map to a ledger account that does not exist yet, opening it (`createAccount` on the mapping update) | existing mapping update | existing mapping update | `mapBankAccount` |
| Read `autoImport`, `targetFile` on bank accounts | existing account reads | existing account reads | existing account reads |
| Read `needsAttention` on bank connections | existing bank reads | existing bank reads | `listBankConnections` and the bank resources |
| Suggestions with `source`, `tier`, prior count, and the suggested `payee` and `narration` | `GET …/bank-transactions/suggested-categories` | `suggestPlaidTransactionCategories` | `bankSuggestedCategories` resource |
| Staged rows with `state` (`staged`, `needs_review` with its reason and candidates, `removed_after_import`) | `GET …/bank-transactions/unsynced` | `getUnsyncedPlaidTransactions` | `listStagedBankTransactions` |
| Resolve a row in review: merge into a named entry, or add it as new (new) | `POST …/bank-transactions/{transactionId}/resolve` | `resolvePlaidTransactionMatch` | `resolveStagedBankTransaction` |
| Submit results list what was merged, and into which entry and commit | existing submit | existing submit | `importStagedBankTransactions` |
| Optional `payee` and `narration` per row on submit, overriding the suggestion | existing submit | existing submit | `importStagedBankTransactions` |
| Staged rows show the bank's descriptor, purchase date, and location | existing staged read | existing staged read | `listStagedBankTransactions` |
| Receipt writes report `outcome` (`attached`, `inserted`, `needs_review`), the entry the receipt is on, and `commit` | `POST …/import/insert-receipt` | `insertReceiptTransaction` | `insertReceiptTransaction` |
| Receipts in review: flagged entries with `receipt-candidates` metadata | existing journal reads | existing journal reads | `listLedgerEntries` |
| Resolve a receipt in review: the same purchase as a named candidate, or a separate one (new) | `POST …/import/resolve-receipt` | `resolveReceiptMatch` | `resolveReceiptMatch` |
| Preview what switching an account on would book now, writing nothing (D5) | `dryRun` on `PUT …/auto-import` | `dryRun` on `updatePlaidAccountAutoImport` | `dryRun` on `setBankAccountAutoImport` |
| Undo one automatic write, named by its entry hash: an import, a merge, or a receipt attach (new, D14) | `POST …/import/undo` | `undoImportedEntry` | `undoImportedEntry` |
| What waits for the owner, by kind, and what automatic import did since a given time (new, D16) | `GET …/bank-transactions/summary` | `bankImportSummary` | `bankImportSummary` resource |
| Merchants that history books automatically, and Always ask per merchant (new, D4) | `GET` and `PUT …/bank-merchants` | `bankMerchants`, `updateBankMerchant` | `bankMerchants` resource, `setBankMerchantAlwaysAsk` |
| Receipt parse reports the card (`cardNetwork`, `cardLast4`) and `sourceAccountFrom` (D15) | existing parse-receipt | existing parse | `parseReceipt` |

The new setting uses the same authority as the existing account-mapping update, resolving a bank row uses the submit's authority, and resolving a receipt uses the receipt insertion's authority. Undo uses the authority of the write it undoes, Always ask uses the account-mapping update's, and the summary and the merchants list use the bank reads'. Link, update mode, and exchange stay GraphQL-only under their documented ceremony exception; the exchange gains an optional Link-metadata argument and a clearer conflict message. Automatic import is background behavior, not a customer operation.

## Implementation outline

| Change | Where |
| --- | --- |
| Link metadata passed with the exchange; account-level duplicate check; `persistent_account_id` stored; `/item/remove` on refusal; one transaction for Item and accounts (D1, D2) | `dashboard/src/features/plaid/pages/plaid-settings/hooks/use-plaid-link-launcher.ts` and `use-plaid-token-exchange.ts`, `plaid-resolver.mutation.ts`, `plaid-item-service.ts` `exchangePublicToken`, `plaid-client.ts`, `plaid-account-model` schema and migration |
| Body-hash deduplication, awaited sync, stuck-row reclaim, `error_code` checks, fallback job on (D3) | `plaid-webhook-handler.ts`, `plaid-webhook-event-model`, `plaid-webhook-service.ts`, `plaid-webhook-processor-job.ts`, `plaid-sync-service.ts`, `job-scheduler.ts` |
| History categorizer for category, payee, and narration; updated descriptions; editable payee and narration in review; the merchants list and Always ask on three surfaces (D4) | new `features/plaid/utils/history-categorizer.ts`, `plaid-item-service.ts` `suggestCategories`, `plaid-mapper.ts`, `banks-handler.ts`, `mcp-resources.ts`, `dashboard/src/features/plaid/components/transaction-review-table.tsx`, a per-ledger merchant-setting table and migration, `dashboard/src/features/plaid/pages/plaid-connections/` |
| `auto_import` and `target_file` columns, the setting and its `dryRun` preview on three surfaces, the review page's offer to switch on, the post-sync import step, and policy docs (D5) | `plaid-account-model` schema and migration, `plaid-sync-service.ts`, `banks-handler.ts`, `plaid-resolver.mutation.ts`, `bank-import-tool.ts`, `authz/README.md`, `features/plaid/AGENTS.md` |
| Pending carry-over and `removed_after_import` state (D6) | `plaid-sync-service.ts`, `plaid-transaction-model` schema and migration |
| Lock and compare-and-set on submit; per-row entry hash (D7) | `plaid-sync-service.ts` `submitTransactionsToLedger`, `plaid-transaction-model` |
| `needs_attention`, the email and its two reminders, the banner, and links straight to the reconnect or manage step (D8) | `plaid-item-model` schema and migration, `plaid-webhook-service.ts`, a new email template, a daily reminder job in `job-scheduler.ts`, `dashboard/src/features/plaid/pages/plaid-connections/` |
| Confirmed mappings (D9; the quota gating shipped in w4/m62) | `plaid-item-service.ts` `autoMapAccounts`, `dashboard/src/features/plaid/pages/plaid-connections/components/account-mapping-form.tsx` |
| One matcher, the six-step order in submission, the same entry in either order, merges through the source-slice update, `import-id-2` in the already-imported check, the review state and the resolve operation on three surfaces (D10) | a shared matcher under `features/ledger/utils/`, `plaid-sync-service.ts` `submitTransactionsToLedger` and `assertNotAlreadyImported`, `plaid-transaction-model` schema and migration, `banks-handler.ts`, `plaid-resolver.mutation.ts`, `bank-import-tool.ts` |
| Matching inside the receipt write, the receipt's fields on the bank entry, `outcome` on its result, and receipt review resolution on three surfaces (D10) | `ledger-receipt-workflow.ts` `insertReceiptTransaction`, `receipt-insert-handler.ts`, `ledger-receipt-resolver.ts`, `mcp-tools.ts`, `dashboard/src/features/receipt/` (where the receipt went, and undo) |
| Mobile receipt capture through `insertReceiptTransaction` (D10) | `mobile/src/screens/receipt-capture-screen/use-receipt-workflow.ts` |
| Per-ledger lock around matching and writing (D7) | `plaid-sync-service.ts`, `ledger-receipt-workflow.ts` |
| Transfer pairing, and one ledger account per bank account (D11) | the shared matcher, the mapping update in `plaid-item-service.ts` |
| `bank-description` on every bank entry; `authorized_date`, `location`, `payment_channel`, and `check_number` kept by sync and used by the matcher (D13) | `plaid-client.ts`, `plaid-sync-service.ts`, `plaid-transaction-model` schema and migration, `plaid-mapper.ts`, the shared matcher |
| Opening a suggested account on acceptance, and the sync switch on three surfaces (D12) | the mapping update in `plaid-item-service.ts`, `plaid-account-model`, `banks-handler.ts`, `plaid-resolver.mutation.ts`, `bank-import-tool.ts`, `account-mapping-form.tsx` |
| Saved slices before each merge, Undo per entry on three surfaces, and the mark that keeps an undone row out of automatic import (D14) | a `ledger_entry_merges` table and migration, the shared matcher, `plaid-transaction-model`, `banks-handler.ts`, `plaid-resolver.mutation.ts`, `mcp-tools.ts`, the review page, `dashboard/src/features/receipt/` |
| The card's network and last four digits in receipt parsing, the card in the review step, near matches on both sides, and history's payee spelling (D15) | `features/llm/utils/extract-receipt-from-file/` prompt and schema, `llm-service.ts` `parseReceipt`, `receipt-parse-route.ts`, `dashboard/src/features/receipt/components/receipt-review-form.tsx`, mobile's receipt review step, the shared matcher |
| The review page with receipts, the count in the Import menu, groups by merchant, the quota notice, and the weekly summary with its unsubscribe group (D16) | `dashboard/src/features/plaid/pages/plaid-settings/` (the `/link` page), `transaction-review-table.tsx`, `dashboard/src/common/components/ledger-layout/import-dropdown.tsx`, a summary operation in `plaid-item-service.ts`, a weekly job in `job-scheduler.ts`, two email templates, a new SendGrid group |

Order: D2, D3, and D7 first, because they fix correctness without changing the product; then D1 and D6; then D4, whose history suggestions are visible in review before anything writes automatically; then D13, whose extra fields the matcher uses; then D10, D11, D14, and D15 together with D5, so automatic import never adds what a receipt or the other side of a transfer already booked, and every automatic write ships with its own Undo; then D8, D9, and D16.

Tests cover each gap's failure case: a second login with disjoint accounts accepted and an overlapping one refused with `/item/remove` called; an account matched by `persistent_account_id` although its mask changed; a redelivered webhook dropped; a failed sync retried; pending-then-posted producing one entry; concurrent manual and automatic submits writing once; a high-tier history row imported and a medium-tier or AI row left staged under `history`; under `all`, the same row booked flagged `!` with `import-rule: "ai"`, confirmed into `*`, and left staged once the quota is used up; a user without write access getting no automatic entry; one email per transition; LLM calls refused over quota; a bank row merging into the receipt entry that arrived first (one entry, the bank's amount, the receipt's category); a receipt landing on the bank entry that arrived first (no new entry; the receipt's date, payee, and category, and the bank's amount); both orders producing the same entry text; a receipt recorded on the wrong card, and one in another currency, written flagged with the bank entry as a candidate; the card's last four digits choosing the mapped account, and two accounts with that mask falling back to the recommendation; two candidate receipt entries leaving the row in review; a receipt with two candidate bank entries written flagged, then resolved into one; a hand-entered entry never merged automatically; a transfer between two mapped accounts booked once; a receipt upload racing a bank merge writing one entry; a known merchant imported with the payee spelling its history uses; a group of one merchant's rows submitted together reaching the high tier; the preview booking exactly the rows it listed; Always ask keeping a high-tier merchant in review; Undo of an automatic import after a later import to the same file, removing one entry and not re-importing its row; Undo of a merge restoring the saved slice, and Undo refused for an entry edited since; reminders on the third and seventh day and none after reconnection; one quota email per allowance period; no weekly email in a week when nothing happened and nothing waits; and every bank entry carrying the descriptor unchanged in `bank-description`. End to end, the Plaid sandbox can fire `SYNC_UPDATES_AVAILABLE` and `NEW_ACCOUNTS_AVAILABLE` (`/sandbox/item/fire_webhook`) and force a reauth (`/sandbox/item/reset_login`); [w2/blocked/009](../../.pm/w2/blocked/009.md) records why that journey is not yet runnable against the hosted QA account.

## Alternatives considered

- **Let customers' own jobs submit through the API.** It works today with an API key, and it stays valid for customer-specific rules. As the product answer it is rejected: it inherits LLM-only categories, and every customer would rebuild the same job.
- **Auto-submit LLM suggestions above a confidence threshold.** The confidence is the model's own estimate, uncalibrated, and the dashboard already ignores it. Rejected. `autoImport = all` is not this: it uses no threshold, the owner chooses it per account, and every entry the model categorized stays flagged until a person confirms it.
- **History-only automatic import, with no AI option.** A new ledger has no history, so automatic import would do nothing there until the owner had booked every merchant twice by hand. Rejected in favor of the opt-in `all`.
- **Drop the duplicate check.** Two Items on one account produce different transaction IDs, so double entries would pass the ledger's import-ID check. Rejected.
- **A unique index on ledger and institution.** It would make G1 permanent. Rejected.
- **Plaid's own transaction categories.** A bank's taxonomy is not the user's chart of accounts; `categorization.md` forbids using it. Rejected.
- **Auto-import on by default.** It would write to people's books without their consent. Rejected in favor of a per-account opt-in.
- **A Redis lock now.** Deferred: one instance runs today. It becomes required before scaling out (D7).
- **Keep receipts out of the ledger until the bank confirms them.** Cash never confirms, the user sees nothing for days, and the holding area becomes a second ledger. Rejected.
- **Flag a receipt entry `!` until its bank row arrives.** The flag is for people. It would mark every recent receipt and hide the real exceptions, while the waiting state can be read from `import-id`. Rejected.
- **A separate attach operation that clients call after choosing among candidates.** No client can know which arrived first, so every client and every agent would have to repeat the matching and the choice, and an extra MCP tool would compete for selection. Ambiguity goes to review instead, as on the bank side. Rejected. One write whose outcome depends on the ledger, not on an argument, is not the argument-selected multi-operation tool that [ADR 019](./ADR019-backend-v2-mcp-host-compatibility.md)'s 2026-10-18 amendment removed; bank submission merges the same way.
- **Append-only matching, as the skills do.** Skipping a duplicate without writing its ID leaves the next import to ask the same question. Rejected for the hosted path, which writes the ID because the entry it completes is unambiguous.
- **Keep the bank's fields when a receipt attaches to a bank entry.** The entry would then depend on which side arrived first, and the category chosen on the receipt would give way to a history or AI guess. Rejected (D10).
- **Undo by `revertCommit`.** It refuses once a later commit has changed the same file, which the next automatic import to the target file does, and it cannot split one run's commit into rows. Rejected in favor of Undo per entry (D14).
- **Pair look-alike candidates automatically.** When two receipts look like one bank row, the second may be a duplicate upload or a cash purchase, and pairing would hide it. Rejected: the owner decides, with the receipt images in front of them.
- **Ask for the import choice, with nothing preselected, when an account is linked.** The first sync often has not arrived by then, so the owner would choose without knowing what each option books. Rejected in favor of the offer with a preview once history explains waiting rows (D5).
- **Write every bank field on the entry.** The channel and the location would add two lines to most entries for facts only matching uses. Rejected (D13).

## Open questions

1. **Threshold.** Is the high tier (at least two consistent priors) strict enough for automatic writes, or should auto-import require three?
2. **Backlog.** Decided 2026-12-14 (D5): switching on shows a preview, and the rows already staged are imported with the new arrivals.
3. **Inflows.** Should refunds and income be auto-imported when history matches, subject to `categorization.md`'s directional check, or outflows only?
4. **Reminders.** Decided 2026-12-14 (D8): reminders follow on the third and the seventh day, and then the weekly summary carries it.
5. **Orphans.** Who compares Plaid's Dashboard Items with `plaid_items` once and removes what leaked before D2?
6. **Visibility.** Decided 2026-12-14 (D5): no tag; `import-rule` and the review page identify automatic entries.
7. **Tolerance.** Are 100–125% for the amount, and five days before to one day after the posting date, right? Should the amount tolerance depend on the kind of merchant, since restaurants take tips and stores do not?
8. **Hand-entered entries.** Decided 2026-12-14: always ask, as step 4 of D10 says, because a wrong merge loses a real transaction.
9. **Purchase date.** With `authorized_date` kept (D13), how far should D10's date window shrink when it is present: one day, or two? And should an entry added from a bank row be dated by it instead of the posting date?
10. **Unmatched receipts.** After how many days is a receipt entry on a mapped account with no bank match flagged: seven, ten, or a setting per account?
11. **Raw descriptor.** Plaid can also return the institution's untouched text as `original_description`. Is it different enough from `name` to store in its place?
12. **Receipt details on a bank entry.** Decided 2026-12-14 (D10): the receipt's date, payee, narration, and category replace the bank's, and the bank's descriptor stays as `bank-description`.

## Related findings not decided here

- Access tokens are encrypted with a key derived from `AUTH_SECRET` (`features/plaid/utils/encryption.ts`), so rotating that secret would make every stored token unreadable.
- GraphQL bank mutations have no `dryRun` ([w1/211](../../.pm/w1/done/211.md)), and a failed dry-run sync writes a sync log ([w1/189](../../.pm/w1/done/189.md)).
