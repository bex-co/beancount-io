import { validityOptionLines } from "../beancount-options";
import { interpolationOptions } from "../interpolation-rounding";
import {
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
  scanUsePreciseInterpolation,
} from "../tolerance-options";

/**
 * w31-routine/552: stock Beancount and rustledger treat whitespace around
 * `option` string tokens as optional and decode string-literal escapes.
 */
describe("tolerance option scanners: spacing, escapes, and multiline strings (w31-routine/552)", () => {
  it.each([
    [
      "no space after option",
      'option"inferred_tolerance_default" "USD:0.10"\n',
    ],
    [
      "no space between strings",
      'option "inferred_tolerance_default""USD:0.10"\n',
    ],
    ["no spaces at all", 'option"inferred_tolerance_default""USD:0.10"\n'],
    [
      "escaped option name and value",
      'option "inferred_toler\\ance_default" "U\\SD:0.10"\n',
    ],
    [
      "leading UTF-8 BOM",
      '\uFEFFoption"inferred_tolerance_default""USD:0.10"\n',
    ],
    [
      "trailing comment with lone \\r (CRLF)",
      'option"inferred_tolerance_default""USD:0.10" ; a\rb\r\n',
    ],
    [
      "trailing comment with U+2028",
      'option"inferred_tolerance_default""USD:0.10" ; note\u2028more\n',
    ],
  ])("scanInferredToleranceDefaults reads %s", (_label, source) => {
    const defaults = scanInferredToleranceDefaults([source]);
    expect(defaults.get("USD")?.toFixed()).toBe("0.1");
  });

  it.each([
    ["no space after option", 'option"tolerance_multiplier" "5"\n'],
    ["no space between strings", 'option "tolerance_multiplier""5"\n'],
    ["no spaces at all", 'option"tolerance_multiplier""5"\n'],
    ["deprecated alias glued", 'option"inferred_tolerance_multiplier""5"\n'],
    ["escaped name and value", 'option "toler\\ance_multiplier" "\\5"\n'],
    ["leading UTF-8 BOM", '\uFEFFoption"tolerance_multiplier""5"\n'],
  ])("scanToleranceMultiplier reads %s", (_label, source) => {
    expect(scanToleranceMultiplier([source]).toFixed()).toBe("5");
  });

  it.each([
    ["no space after option", 'option"infer_tolerance_from_cost" "TRUE"\n'],
    ["no space between strings", 'option "infer_tolerance_from_cost""TRUE"\n'],
    ["no spaces at all", 'option"infer_tolerance_from_cost""TRUE"\n'],
    ["glued on", 'option"infer_tolerance_from_cost""on"\n'],
    [
      "escaped name and value",
      'option "infer_toler\\ance_from_cost" "TR\\UE"\n',
    ],
    ["escaped name with on", 'option "infer_t\\olerance_from_cost" "on"\n'],
    ["escaped value \\on", 'option "infer_tolerance_from_cost" "\\on"\n'],
    [
      "glued escaped name and \\on",
      'option"infer_t\\olerance_from_cost""\\on"\n',
    ],
    ["leading UTF-8 BOM", '\uFEFFoption"infer_tolerance_from_cost""TRUE"\n'],
  ])("scanInferToleranceFromCost reads %s", (_label, source) => {
    expect(scanInferToleranceFromCost([source])).toBe(true);
  });

  it("reads control-escaped infer_tolerance_from_cost values as false (w31-routine/561)", () => {
    expect(
      scanInferToleranceFromCost([
        'option "infer_tolerance_from_cost" "o\\n"\n',
      ]),
    ).toBe(false);
    expect(
      scanInferToleranceFromCost([
        'option "infer_tolerance_from_cost" "\\true"\n',
      ]),
    ).toBe(false);
  });

  it.each([
    ["no space after option", 'option"use_precise_interpolation" "TRUE"\n'],
    ["no space between strings", 'option "use_precise_interpolation""TRUE"\n'],
    ["no spaces at all", 'option"use_precise_interpolation""TRUE"\n'],
    [
      "escaped name and value",
      'option "use_prec\\ise_interpolation" "y\\es"\n',
    ],
    ["leading UTF-8 BOM", '\uFEFFoption"use_precise_interpolation""TRUE"\n'],
  ])("scanUsePreciseInterpolation reads %s", (_label, source) => {
    expect(scanUsePreciseInterpolation([source])).toBe(true);
  });

  it("ignores options inside multiline strings, control-escaped names, and trailing junk", () => {
    const ignored = [
      '2026-01-01 note Assets:Cash "see',
      'option "inferred_tolerance_default" "USD:0.10"',
      '2026-01-02 note Assets:Cash "see',
      'option "tolerance_multiplier" "5"',
      '2026-01-03 note Assets:Cash "see',
      'option "infer_tolerance_from_cost" "TRUE"',
      '2026-01-04 note Assets:Cash "see',
      'option "use_precise_interpolation" "TRUE"',
      'option "i\\nferred_tolerance_default" "USD:0.10"',
      'option "inferred_tolerance_default" "USD:0.10" junk',
      'option "tolerance_multiplier" "5"\rjunk',
      'option "infer_tolerance_from_cost" "TRUE" extra',
      'option "use_precise_interpolation" "TRUE" extra',
      "",
    ].join("\n");

    expect(scanInferredToleranceDefaults([ignored]).size).toBe(0);
    expect(scanToleranceMultiplier([ignored]).toFixed()).toBe("0.5");
    expect(scanInferToleranceFromCost([ignored])).toBe(false);
    expect(scanUsePreciseInterpolation([ignored])).toBe(false);
  });

  it("flows through validityOptionLines and interpolationOptions", () => {
    const source = [
      'option"inferred_tolerance_default""*:0.05"',
      'option"tolerance_multiplier""5"',
      'option"infer_tolerance_from_cost""TRUE"',
      'option"use_precise_interpolation""TRUE"',
      "",
    ].join("\n");

    expect(validityOptionLines(source)).toEqual([
      'option "inferred_tolerance_default" "*:0.05"',
      'option "tolerance_multiplier" "5"',
      'option "infer_tolerance_from_cost" "TRUE"',
    ]);
    const interp = interpolationOptions(source);
    expect(interp).toBeDefined();
    expect(interp!.defaults.get("*")?.toFixed()).toBe("0.05");
    expect(interp!.multiplier.toFixed()).toBe("5");
    expect(interp!.fromCost).toBe(true);
    expect(interp!.mode).toBe("min");
  });
});
