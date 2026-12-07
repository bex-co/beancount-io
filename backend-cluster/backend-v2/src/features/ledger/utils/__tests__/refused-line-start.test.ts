import {
  isRefusedDate,
  refusesLineStart,
} from "@/features/ledger/utils/refused-line-start";
import { REFUSED_LINE_STARTS } from "./refused-line-starts";

// w31-routine/271: the ledger service's rule for a column-0 line whose first token
// stock's lexer refuses, restated. The table is the ledger package's, copied.
describe("refusesLineStart", () => {
  it.each(REFUSED_LINE_STARTS)(
    "reads %j as stock's lexer does (refused: %s)",
    (line, refused) => {
      expect(refusesLineStart(line)).toBe(refused);
    },
  );

  it("reads a capital alone as one only before a space or an LF line break", () => {
    expect(refusesLineStart("X")).toBe(false);
    expect(refusesLineStart("X\r")).toBe(true);
    expect(refusesLineStart("X\ty")).toBe(false);
    expect(refusesLineStart("Xy")).toBe(true);
  });
});

describe("isRefusedDate", () => {
  it.each([
    ["2026-02-30", true],
    ["2026-13-01", true],
    ["0000-01-01", true],
    ["10000-01-01", true],
    ["2026-01-00", true],
    ["2026-04-31", true],
    ["2024-02-29", false],
    ["0001-01-01", false],
    ["2026/8/5", false],
    ["2026-02-30x", false],
  ])("reads %s as refused: %s", (value, refused) => {
    expect(isRefusedDate(value)).toBe(refused);
  });
});
