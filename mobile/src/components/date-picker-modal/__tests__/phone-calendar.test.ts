import { getFormatDate } from "../../../common/format-util";
import { find, flatten, Node, openPicker, phone } from "./fixtures/date-picker";

// w23-routine/493: UIDatePicker follows the phone's calendar, so in a Thai
// region the wheel read 2569 under a field that said 2026-12-24, and nothing on
// the sheet named the date Confirm would write.
const isWheel = (node: Node) => typeof node.props.value?.getTime === "function";

/** What the sheet shows: the wheel's own props, and the texts drawn above it. */
function shown(tree: Node) {
  let wheel = find(tree, isWheel)!;
  const texts: string[] = [];
  if (typeof wheel.type === "function") {
    const [text, native] = (wheel.type(wheel.props) as Node).children;
    expect(text.type).toBe("Text");
    texts.push(text.children.join(""));
    wheel = native;
  }
  expect(wheel.type).toBe("NativeDatePicker");
  return { wheel: wheel.props, texts };
}

describe("DatePickerModal and the phone's calendar (w23-routine/493)", () => {
  afterEach(() => {
    phone.calendar = "gregory";
  });

  // "iso8601" is also what expo-localization answers for a calendar it does not
  // know, such as Vikram, which iOS 26 added.
  for (const calendar of [
    "buddhist",
    "persian",
    "islamic-umalqura",
    "japanese",
    "iso8601",
  ]) {
    it(`names the ledger date the wheel stands on in the ${calendar} calendar`, async () => {
      phone.calendar = calendar;
      let saved: Date | undefined;
      const { element, redraw } = await openPicker({
        date: new Date(2026, 11, 24),
        onConfirm: (picked: Date) => (saved = picked),
      });
      expect(shown(redraw()).texts.join()).toBe("2026-12-24");
      expect(element.props.locale).toBe("en");

      // Both sides of a year change, and a leap day.
      for (const [year, month, day] of [
        [2026, 11, 31],
        [2027, 0, 1],
        [2025, 11, 31],
        [2024, 1, 29],
      ]) {
        const turnedTo = new Date(year, month, day);
        shown(redraw()).wheel.onChange({}, turnedTo);
        const { wheel, texts } = shown(redraw());
        expect(wheel.value).toBe(turnedTo);
        find(
          redraw(),
          (node) => node.type?.name === "ThemedConfirmButton",
        )!.props.onPress();
        expect(saved).toBe(turnedTo);
        expect(texts.join()).toBe(getFormatDate(turnedTo));
      }
    });
  }

  it("hands the wheel the same props with the date above it as without", async () => {
    const limits = {
      minimumDate: new Date(2020, 0, 1),
      maximumDate: new Date(2026, 11, 31),
    };
    const plain = shown((await openPicker(limits)).tree).wheel;
    phone.calendar = "buddhist";
    const dated = shown((await openPicker(limits)).tree).wheel;
    for (const name of [
      "locale",
      "mode",
      "display",
      "value",
      "minimumDate",
      "maximumDate",
    ]) {
      expect(plain[name] !== undefined).toBe(true);
      expect(dated[name]).toBe(plain[name]);
    }
  });

  it("adds nothing on a phone with a Gregorian calendar", async () => {
    const { tree } = await openPicker();
    expect(shown(tree).texts.length).toBe(0);
  });
});

// w23-routine/498: the native wheel is narrower than its card and sets its own
// width, so it stood 20 pt towards the leading edge.
describe("DatePickerModal's wheel in its card (w23-routine/498)", () => {
  afterEach(() => {
    phone.calendar = "gregory";
  });

  for (const calendar of ["gregory", "persian"]) {
    it(`centres the wheel in the ${calendar} calendar`, async () => {
      phone.calendar = calendar;
      const { wheel } = shown((await openPicker()).tree);
      expect(flatten(wheel.style).alignSelf).toBe("center");
    });
  }
});
