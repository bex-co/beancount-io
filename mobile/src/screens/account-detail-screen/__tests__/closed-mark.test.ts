import fs from "fs";
import path from "path";
import { closeDatesOf } from "../../../common/account-close-dates";
import { closedAccountMark } from "../../../common/closed-account-mark";
import { en } from "../../../translations/en";

// w23-routine/345: a closed jar's page read "Assets:Qa20261210Jar", Balance
// $5.00, with nothing saying it was closed. Source check for the wiring (the
// screen needs the native runtime); the mark's text is the function it calls.
const screen = fs
  .readFileSync(path.join(__dirname, "..", "account-detail-screen.tsx"), "utf8")
  .replace(/\s+/g, "");

const t = (key: string, params: { date: string }) =>
  String((en as Record<string, unknown>)[key]).replace("{{date}}", params.date);
const closeDates = closeDatesOf([
  { account: "Assets:Bank:Checking", closedAt: null },
  { account: "Assets:Qa20261210Jar", closedAt: "2026-09-01" },
  { account: "Liabilities:LaterCard", closedAt: "2027-01-31" },
]);
const pageMark = (account: string) =>
  closedAccountMark(account, "2026-12-10", closeDates, t, "en");

describe("the account page's closed mark", () => {
  it("reads this account's close date as of today", () => {
    expect(
      screen.includes("constcloseDates=useAccountCloseDates(ledgerId);"),
    ).toBe(true);
    expect(
      screen.includes(
        "constclosedMark=closedAccountMark(account,today,closeDates,t,locale);",
      ),
    ).toBe(true);
  });

  it("shows under the account path, ahead of the chart", () => {
    expect(
      screen.includes(
        "{isolateAccountPath(breakableAccount(account))}</Text>{closedMark?(<Textkey={`closed-${fontScale}`}style={styles.closedMark}>{closedMark}</Text>):null}<Viewstyle={styles.chartContainer}>",
      ),
    ).toBe(true);
    const header = screen.slice(screen.indexOf("constlistHeader=useMemo("));
    const deps = header.slice(
      header.indexOf("),[") + 3,
      header.indexOf("],);"),
    );
    expect(deps.includes("closedMark,")).toBe(true);
  });

  it("is not waited for: no loading state reads the close dates", () => {
    const initial = screen.slice(screen.indexOf("constisInitialLoading="));
    expect(initial.slice(0, initial.indexOf(";")).includes("close")).toBe(
      false,
    );
    const chart = screen.slice(screen.indexOf("<BalanceChartCard"));
    expect(chart.slice(0, chart.indexOf("/>")).includes("close")).toBe(false);
  });

  it("is re-read by a pull", () => {
    const refresh = screen.slice(screen.indexOf("constonRefresh=async"));
    expect(
      refresh
        .slice(0, refresh.indexOf("]);"))
        .includes("refetchNamedQueries(client,ACCOUNT_CLOSE_DATE_QUERIES)"),
    ).toBe(true);
  });

  it("marks the closed account, and neither an open one nor one closing later", () => {
    expect(pageMark("Assets:Qa20261210Jar")).toBe("Closed · Sep 1, 2026");
    expect(pageMark("Assets:Bank:Checking")).toBe(null);
    expect(pageMark("Liabilities:LaterCard")).toBe(null);
  });
});
