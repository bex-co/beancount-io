import { SOURCE_DATE, sourceDateOf } from "../source-date";

// w31-routine/106, w31-routine/258: a date as stock's lexer reads one, any part any length.
describe("sourceDateOf", () => {
  it.each([
    ["2026-08-30", "2026-08-30"],
    ["2026/8/30", "2026-08-30"],
    ["2026-08/30", "2026-08-30"],
    ["2026-08-030", "2026-08-30"],
    ["2026-008-30", "2026-08-30"],
    ["02026-08-30", "2026-08-30"],
    ["2026/08/0000030", "2026-08-30"],
    ["0001-1-1", "0001-01-01"],
  ])("reads %s as the engine's %s", (written, date) => {
    expect(sourceDateOf(`${written} * "qa"`)).toBe(date);
    expect(new RegExp(`^${SOURCE_DATE}$`, "u").test(written)).toBe(true);
  });

  it("gives a date stock refuses as written, so it matches no engine date", () => {
    expect(sourceDateOf("20260-01-05 open Assets:Cash")).toBe("20260-01-05");
    expect(sourceDateOf("2026-13-005 open Assets:Cash")).toBe("2026-13-05");
  });

  it("reads no date where stock's lexer reads none", () => {
    for (const line of [
      "20260830 *",
      "202-08-30 *",
      "202608-30 *",
      "2026.08.30 *",
    ]) {
      expect(sourceDateOf(line)).toBeUndefined();
    }
  });
});
