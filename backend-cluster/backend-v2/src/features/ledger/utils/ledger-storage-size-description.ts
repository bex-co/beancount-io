/**
 * What a ledger's `size` field measures (w1/598), published wherever the field
 * is: REST's ledger reads, create, update and delete preview, MCP's
 * deleteLedger preview, and GraphQL `Ledger.size` and
 * `LedgerDeletePreview.size`. Surface-neutral by construction, like
 * `BQL_SIZE_DESCRIPTION`: no spelling names its home.
 *
 * The value is the Git server's repository size, passed through unchanged by
 * the ledger service (`toLedgerPublic`): Gitea reports it in KiB and counts
 * the whole repository, history included. The ledger's size limit measures
 * something else (w7/m10): the uncompressed bytes of the main tree, which the
 * size read returns as `bytes`. The two differ widely in both directions, so
 * no surface may call this one bytes; two did, and the CLI printed it bare.
 */
export const LEDGER_STORAGE_SIZE_DESCRIPTION =
  "The ledger's Git repository storage in KiB (1 KiB = 1024 bytes), whole history included, as the Git server reports it. " +
  "Not the size the ledger's size limit measures: its size read returns that as `bytes`, the uncompressed bytes of the files in its main tree.";
