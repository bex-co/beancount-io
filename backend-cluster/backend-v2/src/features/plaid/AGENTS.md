# Plaid feature

Plaid bank linking, transaction sync, webhooks, and submission of reviewed transactions to a ledger.

- Access tokens are stored only encrypted (`encryptToken`/`decryptToken` in `utils/encryption.ts`); never persist or log a raw Plaid token.
- Keep cursor advancement, transaction persistence and sync-log updates consistent under the per-item sync lock.
- Ledger-wide item and account reads filter by both `ledgerRepoId` and `userId` (the one documented exception is `PlaidLedgerBankMappings`).
- Mutations use the bound `*ForBinding`/`*ForItem`/`*ForAccount` model methods, so the association is a SQL predicate at write time.
- Submitting to a ledger verifies that an explicit `filename` exists and never creates one; when omitted, `ledger/operations/routed-entry-files.ts` routes each row by the ledger's bcio options, as it does for `LedgerEntryService`.
- The dashboard's target-file choices come from `LedgerDataService.getLedgerSourceFiles`, which deliberately differs from that routing.
- LLM categorization policy lives in `features/llm`, not in the Plaid sync layer.
