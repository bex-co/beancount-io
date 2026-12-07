import type { DirectiveJson, TypedValueJson } from "@rustledger/wasm";
import { bookedBlockParserFromModule } from "../booked-block-parser";
import {
  unescapeStringLiteral,
  withCustomStringsRead,
} from "../custom-strings";
import { readAsWritten } from "../parseable-files";

// w31-routine/262: rustledger 0.24.0 hands a custom directive's string values over as
// written between the quotes. The live engine and stock's answers on the same
// text are checked by `verify:rustledger` (scripts/custom-string-escapes.ts);
// here the engine's wire is scripted.

/** A custom directive as the engine hands it over. */
const custom = (...values: TypedValueJson[]): DirectiveJson => ({
  type: "custom",
  date: "2026-08-30",
  custom_type: "qa-reminder",
  values,
});
const text = (value: string): TypedValueJson => ({ type: "string", value });

describe("unescapeStringLiteral", () => {
  it.each([
    // The note's four rows: written, then stock 3.2.3's value.
    [String.raw`say \"hi\"`, 'say "hi"'],
    [String.raw`C:\\tmp`, "C:\\tmp"],
    [String.raw`x\ty\nz`, "x\ty\nz"],
    [String.raw`^Assets:\\d+$`, "^Assets:\\d+$"],
    // Stock's other control escapes, and any other character as itself.
    [String.raw`a\rb\fc\bd`, "a\rb\fc\bd"],
    [String.raw`a\qb\u0041\0`, "aqbu00410"],
    [String.raw`\\\"`, '\\"'],
    [String.raw`end\\`, "end\\"],
    ["a\\\nb", "a\nb"],
    ["plain", "plain"],
  ])("reads %j as %j", (written, read) => {
    expect(unescapeStringLiteral(written)).toBe(read);
  });
});

describe("withCustomStringsRead", () => {
  it("reads each escaped string value of a custom directive as stock does", () => {
    const account: TypedValueJson = { type: "account", value: "Assets:Cash" };
    expect(
      withCustomStringsRead([
        custom(
          text(String.raw`say \"hi\"`),
          text(String.raw`C:\\tmp`),
          text("plain"),
          account,
        ),
      ]),
    ).toEqual([
      custom(text('say "hi"'), text("C:\\tmp"), text("plain"), account),
    ]);
  });

  it("leaves every directive without an escaped custom value as it is", () => {
    const unescaped = custom(text("plain"), { type: "bool", value: true });
    const note = {
      type: "note",
      date: "2026-08-30",
      account: "Assets:Cash",
      // The engine reads a note's escapes itself: never read twice.
      comment: "C:\\tmp",
    } as DirectiveJson;
    const read = withCustomStringsRead([unescaped, note]);
    expect(read[0]).toBe(unescaped);
    expect(read[1]).toBe(note);
  });

  it("is how readAsWritten reads the engine's directives", () => {
    expect(
      readAsWritten([custom(text(String.raw`C:\\tmp`))], { "main.bean": "" }),
    ).toEqual([custom(text("C:\\tmp"))]);
  });

  it("is how the booked block parser reads a block, so a custom entry's ID is found", () => {
    const freed = jest.fn();
    const parse = bookedBlockParserFromModule({
      Ledger: {
        fromFiles: () => ({
          getDirectives: () => [custom(text(String.raw`say \"hi\"`))],
          free: freed,
        }),
      },
    } as never);
    expect(parse("")).toEqual([custom(text('say "hi"'))]);
    expect(freed).toHaveBeenCalledTimes(1);
  });
});
