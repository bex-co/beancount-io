/**
 * What the plaintext journal holds, said once for every surface (w23-routine/239).
 *
 * The ledger service's `plaintextExportDirectives` keeps a ledger's
 * transactions, balance assertions and pads and nothing else, and the
 * dashboard's Export journal uses the same text. Until it was written down, the
 * published descriptions read as "the journal text", and a caller who took it
 * for a copy of the ledger lost its prices (so every market valuation), its
 * commodity declarations, events, custom directives, closes and the real open
 * dates. The ledger package's `plaintext-export-directives.test.ts` pins that
 * scope; change it there and this sentence must change with it. Its header
 * re-states the tolerance and booking options and keeps the `open` of an
 * account that names a booking method, without which the text did not balance
 * or book as the ledger does (w31-routine/175; `plaintext-journal-header.test.ts`).
 */
export const PLAINTEXT_JOURNAL_SCOPE =
  "The text holds the ledger's transactions, balance assertions and pads only, under a header of the options that decide how they balance and book and the open directive of each account that names a booking method; it has no other open, close, commodity, price, event, note, document or custom directives, so it is not a copy of the ledger: read the ledger's source files or its archive for that.";
