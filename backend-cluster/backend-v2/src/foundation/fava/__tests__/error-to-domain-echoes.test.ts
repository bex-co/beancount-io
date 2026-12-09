import { FavaApiError } from "../api-client";
import { favaApiErrorToDomainError } from "../error-to-domain";
import { ECHO_MAX } from "@/shared/errors/bound-echoes";
import { BadUserInputError, ErrorCategory } from "@/shared/errors";

/**
 * w31-routine/284. The ledger service echoes some values unquoted, so the quoted-span
 * backstop cannot see them: a 1,889-character `time` of short words came back
 * in a 2,037-character "Failed to parse date" on MCP, REST and GraphQL, and a
 * `moveEntrySources` `toPath` led a 2,072-character refusal.
 */
const WORDS = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
const CUT = `${WORDS.slice(0, ECHO_MAX)}…`;
/** The ledger's `TimeFilterParseError` wording after the value. */
const TIME_RULE =
  " — time takes a year, quarter, month or day such as 2016, 2016-Q1, 2016-01 or 2016-01-15, one relative to today such as month, month-1 or (month)-10, or a range such as 2016-01 - 2016-03";
const REVERSED_TIME_RULE =
  " — the range ends before it begins. Put the earlier period first, such as 2016-01 - 2016-12";

/** The ledger's `interval-series.ts` and `cost-valuation.ts` wording after the value. */
const INTERVAL_RULE =
  '": pass day, week, month, quarter, or year (each also accepts its -ly spelling), or fiscal_year or fiscal_quarter on a ledger with a fiscal-year-end option.';
const FISCAL_RULE =
  '": this ledger\'s fiscal year is the calendar year. Set the fiscal-year-end option (custom "fava-option" "fiscal-year-end" "MM-DD") to group by fiscal periods, or pass year.';
const CONVERSION_RULE =
  '": pass "units", "at_cost", "at_value", "units_by_cost", or a currency in this ledger (EUR, USD).';

const relayed = (status: number, error: string) =>
  favaApiErrorToDomainError(
    new FavaApiError("refused", status, { error }),
    "read the journal",
  );

describe("a ledger refusal relayed with the caller's value unquoted", () => {
  it.each([
    [
      "the time parser's",
      `Failed to parse date: ${WORDS}${TIME_RULE}`,
      `Failed to parse date: ${CUT}${TIME_RULE}`,
    ],
    [
      "an older time parser's, with no rule after the value",
      `Failed to parse date: ${WORDS}`,
      `Failed to parse date: ${CUT}`,
    ],
    [
      "a move to a file the ledger does not load",
      `${WORDS} is not included by the ledger (main.bean does not reach it), so moved entries would count nowhere; pass includeFrom (for example main.bean) to add its include in the same commit`,
      `${CUT} is not included by the ledger (main.bean does not reach it), so moved entries would count nowhere; pass includeFrom (for example main.bean) to add its include in the same commit`,
    ],
    [
      "an includeFrom the ledger does not load",
      `includeFrom ${WORDS} is not a file the ledger loads; name one, such as main.bean`,
      `includeFrom ${CUT} is not a file the ledger loads; name one, such as main.bean`,
    ],
  ])("bounds the value in %s", (_case, message, expected) => {
    const error = relayed(400, message);
    expect(error).toBeInstanceOf(BadUserInputError);
    expect(error.message).toBe(expected);
  });

  it("keeps a short value and every other refusal as the ledger worded it", () => {
    const short = `Failed to parse date: last mnth${TIME_RULE}`;
    expect(relayed(400, short).message).toBe(short);
    const interval = `Unsupported interval "x" y"${INTERVAL_RULE}`;
    expect(relayed(400, interval).message).toBe(interval);
    const other = `Validation failed: ${WORDS}`;
    expect(relayed(400, other).message).toBe(other);
  });

  it.each([
    REVERSED_TIME_RULE,
    " — day is out of range for month",
    " — month must be in 1..12",
    " — Invalid week: 53",
  ])("keeps the Time diagnostic %s after bounding the value", (rule) => {
    const paddedTime = `2016-12 ${" ".repeat(160)}- 2016-01`;
    const bounded = `${paddedTime.slice(0, ECHO_MAX)}…`;
    expect(
      relayed(400, `Failed to parse date: ${paddedTime}${rule}`).message,
    ).toBe(`Failed to parse date: ${bounded}${rule}`);
  });

  it("bounds echoed diagnostic wording as part of an unparseable Time value", () => {
    const value = `${WORDS}${REVERSED_TIME_RULE}`;
    expect(
      relayed(400, `Failed to parse date: ${value}${TIME_RULE}`).message,
    ).toBe(`Failed to parse date: ${CUT}${TIME_RULE}`);
  });

  it("bounds a quoted value in a 404 it keeps as worded", () => {
    const error = relayed(404, `Directory '${WORDS}' is gone`);
    expect(error.category).toBe(ErrorCategory.NOT_FOUND);
    expect(error.message).toBe(`Directory '${CUT}' is gone`);
  });

  it("bounds the path of a create over an existing file", () => {
    const error = relayed(
      409,
      `${WORDS} already exists; update it with its sha, or choose another path`,
    );
    expect(error.category).toBe(ErrorCategory.CONFLICT);
    expect(error.message).toBe(`File conflict: ${CUT} already exists`);
    expect(error.metadata).toMatchObject({ reason: `${CUT} already exists` });
  });
});

/**
 * w31-routine/308. The ledger quotes an unknown `interval` or `conversion`, but a
 * value that holds `"` closed the quoted span early, so the quoted-span
 * backstop left the rest of it whole: a 1,981-character interval refusal.
 */
describe("a ledger refusal relayed with a quoted value that holds the quote", () => {
  const values = [
    ["a quote and a space", `x" ${WORDS}`],
    ["a pasted CSV row", `"2026-01-01","Coffee Shop","4.50" ${WORDS}`],
    ["the ledger's own wording", `x${INTERVAL_RULE} ${WORDS}`],
  ] as const;
  const refusals = [
    ["an interval", "Unsupported interval", INTERVAL_RULE],
    ["a fiscal interval", "Unsupported interval", FISCAL_RULE],
    ["a conversion", "Unsupported conversion", CONVERSION_RULE],
  ] as const;

  it.each(
    refusals.flatMap(([refusal, lead, rule]) =>
      values.map(([holding, value]) => [refusal, holding, lead, rule, value]),
    ),
  )("bounds %s holding %s", (_refusal, _holding, lead, rule, value) => {
    const error = relayed(400, `${lead} "${value}${rule}`);
    expect(error).toBeInstanceOf(BadUserInputError);
    expect(error.message).toBe(`${lead} "${value.slice(0, ECHO_MAX)}…${rule}`);
    expect(error.message).not.toContain("w399");
  });
});
