import { gutter, space } from "../../../common/theme/spacing";
import {
  pillPaddingWithCue,
  pillRevealGutter,
  rowEndsBetweenLabels,
} from "../row-cue";

// w23-routine/470: at AX2 Home's range row ended in the gap after "1Y", and
// nothing showed that "ALL" exists. Label widths are the iPhone 17e's.
const AX2 = 13 * 2.143;
const HOME = { viewport: 357.33, inset: space.sm };
const SCREEN = { viewport: 390, inset: space.sm };
const PICKER = { viewport: 390, inset: gutter };

const ENGLISH_AX2 = [37, 41.33, 42, 54.33, 31.33, 49.33];
const FRENCH_AX2 = [37, 41.33, 42, 59, 32, 73.33];
const ENGLISH = [17.67, 20, 20, 26.67, 15, 24];

describe("rowEndsBetweenLabels", () => {
  const ends = (
    labels: number[],
    row: { viewport: number; inset: number },
    fontSize = AX2,
  ) => rowEndsBetweenLabels({ labels, padding: 10, fontSize, ...row });

  it("finds the rows whose last pill is out of view without a trace", () => {
    expect(ends(ENGLISH_AX2, HOME)).toBe(true);
    expect(ends(FRENCH_AX2, HOME)).toBe(true);
    // French's account picker, at the default size.
    expect(ends([29.67, 59.67, 42, 45.67, 59, 39], PICKER, 13)).toBe(true);
  });

  it("passes a row that is cut through a label, or fits", () => {
    // "AL" on Reports; English's account picker shows an "E".
    expect(ends(ENGLISH_AX2, SCREEN)).toBe(false);
    expect(ends([16, 59.67, 42, 45.67, 59, 39], PICKER, 13)).toBe(false);
    expect(ends(ENGLISH, HOME, 13)).toBe(false);
    expect(ends([], HOME)).toBe(false);
  });

  it("wants half an em of the next label, and an eighth of the last one hidden", () => {
    // At 10 pt of padding the second label starts at 21 + 100 + 26 = 147.
    const at = (viewport: number) =>
      ends([100, 100, 100], { viewport, inset: space.sm }, 16);
    expect([118, 119.5, 121, 147, 154, 155].map(at)).toEqual([
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
    // The last label may be whole: nothing follows it.
    expect(at(21 + 352)).toBe(false);
  });
});

describe("pillPaddingWithCue", () => {
  it("keeps the usual padding where the row shows it goes on, or fits", () => {
    const usual = { labels: ENGLISH_AX2, fontSize: AX2, ...SCREEN };
    expect(pillPaddingWithCue(usual)).toBe(10);
    expect(pillPaddingWithCue({ labels: ENGLISH, fontSize: 13, ...HOME })).toBe(
      10,
    );
  });

  it("takes the nearest padding that cuts a label", () => {
    expect(
      pillPaddingWithCue({ labels: ENGLISH_AX2, fontSize: AX2, ...HOME }),
    ).toBe(8.5);
    // Bulgarian's Reports at AX2 is nearer to cutting "1Г" than "ВСИЧКИ".
    expect(
      pillPaddingWithCue({
        labels: [37.33, 41.33, 42.33, 106, 28.33, 116],
        fontSize: AX2,
        ...SCREEN,
      }) > 10,
    ).toBe(true);
  });

  it("finds one for every width of phone, within 6 pt of the usual", () => {
    for (const labels of [ENGLISH_AX2, FRENCH_AX2]) {
      for (let viewport = 280; viewport <= 440; viewport++) {
        const row = { labels, viewport, inset: space.sm, fontSize: AX2 };
        const padding = pillPaddingWithCue(row);
        expect(rowEndsBetweenLabels({ ...row, padding })).toBe(false);
        expect(Math.abs(padding - 10) <= 6).toBe(true);
      }
    }
  });
});

describe("pillRevealGutter", () => {
  it("reaches past the gap and the padding into the next label", () => {
    expect(pillRevealGutter(10, 13)).toBe(6 + 10 + 6.5);
    expect(pillRevealGutter(8.5, 26)).toBe(6 + 8.5 + 13);
  });
});
