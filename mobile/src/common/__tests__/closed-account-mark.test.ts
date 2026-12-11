import { closeDatesOf, closedOnBy } from "../account-close-dates";
import { closedAccountMark } from "../closed-account-mark";
import { formatLedgerDateShort } from "../date-format";
import { en } from "../../translations/en";
import { de } from "../../translations/de";

// w23-routine/345: a jar closed on 2026-09-01 that still held $5.00 read as a
// live account on Accounts and on its own page, while New Transaction no
// longer offered it. Both now mark it "Closed · <date>", as the dashboard does.
const tFrom =
  (strings: Record<string, unknown>) =>
  (key: string, params: { date: string }) =>
    (strings[key] as string).replace("{{date}}", params.date);

const today = "2026-12-10";
const closeDates = closeDatesOf([
  { account: "Assets:Bank:Checking", openedAt: "2020-01-01", closedAt: null },
  { account: "Assets:Cash", openedAt: "2020-01-01", closedAt: null },
  {
    account: "Assets:Qa20261210Jar",
    openedAt: "2026-08-30",
    closedAt: "2026-09-01",
  },
  {
    account: "Liabilities:OldCard",
    openedAt: "2020-01-01",
    closedAt: "2026-12-10",
  },
  {
    account: "Liabilities:LaterCard",
    openedAt: "2020-01-01",
    closedAt: "2027-01-31",
  },
]);
const mark = (account: string, strings: Record<string, unknown> = en) =>
  closedAccountMark(
    account,
    today,
    closeDates,
    tFrom(strings),
    strings === en ? "en" : "de",
  );

describe("closedOnBy", () => {
  it("dates an account closed on or before today", () => {
    expect(closedOnBy("Assets:Qa20261210Jar", today, closeDates)).toBe(
      "2026-09-01",
    );
    expect(closedOnBy("Liabilities:OldCard", today, closeDates)).toBe(
      "2026-12-10",
    );
  });

  it("leaves out an open account, a parent with no close, and a later close", () => {
    expect(closedOnBy("Assets:Bank:Checking", today, closeDates)).toBe(
      undefined,
    );
    expect(closedOnBy("Assets:Bank", today, closeDates)).toBe(undefined);
    expect(closedOnBy("Liabilities:LaterCard", today, closeDates)).toBe(
      undefined,
    );
  });
});

describe("closedAccountMark", () => {
  it("marks the closed jar with its close date in the app's date format", () => {
    expect(mark("Assets:Qa20261210Jar")).toBe("Closed · Sep 1, 2026");
    expect(mark("Assets:Qa20261210Jar", de)).toBe(
      `Geschlossen · ${formatLedgerDateShort("2026-09-01", "de")}`,
    );
  });

  it("leaves its open siblings and their parent unmarked", () => {
    expect(mark("Assets:Bank:Checking")).toBe(null);
    expect(mark("Assets:Cash")).toBe(null);
    expect(mark("Assets:Bank")).toBe(null);
  });

  it("does not mark an account whose close is dated after today", () => {
    expect(mark("Liabilities:LaterCard")).toBe(null);
  });

  it("marks nothing before the close dates arrive, or when the read failed", () => {
    expect(
      closedAccountMark(
        "Assets:Qa20261210Jar",
        today,
        closeDatesOf(undefined),
        tFrom(en),
        "en",
      ),
    ).toBe(null);
  });
});
