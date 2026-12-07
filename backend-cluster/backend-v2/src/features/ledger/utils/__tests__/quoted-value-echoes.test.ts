import { DomainError } from "@/shared/errors";
import { ECHO_MAX } from "@/shared/errors/bound-echoes";
import {
  previewLedgerSetup,
  type LedgerSetup,
} from "@/features/ledger/setup/build-ledger";
import { parsePostingAmount } from "@/features/ledger/workflow/legacy-posting-amount";
import { assertValidAccountPattern } from "../account-matcher";
import { parseDirectiveDate } from "../directive-date";
import { resolveGainsBounds } from "../gains";
import { normalizeJournalKinds } from "../journal-kinds";
import { resolveConversionTarget } from "../report-conversion";
import { resolveRegisterConversion } from "../register";

/**
 * w31-routine/308. The `DomainError` backstop bounds a quoted span, but it ends the
 * span at the first quote of the same kind, so a value that holds that quote
 * (a CSV row, a line of ledger text) ended it early and the rest read as the
 * server's prose: 400 short words after `x" ` came back whole. Each message
 * that quotes a caller's value now bounds it where it is built.
 */
const WORDS = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
const DOUBLE = `x" ${WORDS}`;
const SINGLE = `x' ${WORDS}`;
const CSV = `"2026-01-01","Coffee Shop","4.50" ${WORDS}`;
// An account filter past 256 characters is refused by its length, unquoted
// (w31-routine/387), so the longest one a refusal can quote is 256 characters.
const ACCOUNT = `x' (${WORDS}`.slice(0, 256);

const refusal = (thunk: () => unknown): DomainError => {
  try {
    thunk();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    return error as DomainError;
  }
  throw new Error("expected a refusal");
};

const setup = (overrides: Partial<LedgerSetup>) =>
  ({ preset: "personal@1", ...overrides }) as LedgerSetup;

describe("a refusal that quotes a value holding its own quote", () => {
  it.each([
    [
      "a journal kind",
      DOUBLE,
      () => normalizeJournalKinds({ customSubtypes: [DOUBLE] }),
    ],
    ["a conversion", CSV, () => resolveConversionTarget(CSV, ["USD"], [])],
    [
      "a register conversion with a comma",
      CSV,
      () => resolveRegisterConversion(CSV, ["USD"]),
    ],
    ["a directive date", DOUBLE, () => parseDirectiveDate(DOUBLE)],
    ["a gains bound", SINGLE, () => resolveGainsBounds(SINGLE, undefined)],
    ["a posting amount", DOUBLE, () => parsePostingAmount(DOUBLE)],
    ["an account filter", ACCOUNT, () => assertValidAccountPattern(ACCOUNT)],
    [
      "a setup preset",
      DOUBLE,
      () => previewLedgerSetup(setup({ preset: DOUBLE as never })),
    ],
    [
      "a setup module",
      DOUBLE,
      () => previewLedgerSetup(setup({ modules: [{ id: DOUBLE as never }] })),
    ],
    [
      "a setup operating currency",
      DOUBLE,
      () => previewLedgerSetup(setup({ operatingCurrency: DOUBLE })),
    ],
    [
      "a setup history start",
      DOUBLE,
      () => previewLedgerSetup(setup({ historyStart: DOUBLE })),
    ],
    [
      "a setup capability state",
      DOUBLE,
      () =>
        previewLedgerSetup(
          setup({ capabilities: { ownership: DOUBLE } as never }),
        ),
    ],
    [
      "a setup capability",
      DOUBLE,
      () =>
        previewLedgerSetup(
          setup({ capabilities: { [DOUBLE]: "enabled" } as never }),
        ),
    ],
    [
      "a setup opening state",
      DOUBLE,
      () =>
        previewLedgerSetup(
          setup({
            accounts: [{ name: "Assets:Cash", openingState: DOUBLE as never }],
          }),
        ),
    ],
    [
      "a setup account currency",
      DOUBLE,
      () =>
        previewLedgerSetup(
          setup({ accounts: [{ name: "Assets:Cash", currency: DOUBLE }] }),
        ),
    ],
  ])("bounds %s", (_case, value, thunk) => {
    const error = refusal(thunk);
    expect(error.message).toContain(`${value.slice(0, ECHO_MAX)}…`);
    expect(error.message.length).toBeLessThan(400);
    expect(JSON.stringify(error.metadata)).not.toContain("w399");
  });
});
