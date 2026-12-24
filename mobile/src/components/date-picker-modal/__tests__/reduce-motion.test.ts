import {
  date,
  deviceWindow,
  find,
  json,
  openPicker,
  phone,
} from "./fixtures/date-picker";

// w23-routine/416: with Reduce Motion on, the date picker still slid up (and
// faded its backdrop in) over 300 ms, because react-native-modal-datetime-
// picker animates its own Modal with Animated.timing and has no duration prop.
// The library's real iOS sources are rendered, so the test also fails if an
// upgrade stops letting modalStyleIOS / backdropStyleIOS override the animated
// styles.
describe("DatePickerModal with Reduce Motion (w23-routine/416)", () => {
  afterEach(() => {
    phone.reduceMotion = false;
  });

  it("shows the sheet and its backdrop at rest when the setting is on", async () => {
    phone.reduceMotion = true;
    const { backdrop, sheet } = await openPicker();
    expect(json(sheet.transform)).toBe(json([{ translateY: 0 }]));
    expect(backdrop.opacity).toBe(0.4);
  });

  it("slides the sheet up and fades the backdrop in when the setting is off", async () => {
    phone.reduceMotion = false;
    const { backdrop, sheet } = await openPicker();
    expect(json(sheet.transform)).toBe(
      json([{ translateY: { interpolation: [deviceWindow.height, 0] } }]),
    );
    expect(json(backdrop.opacity)).toBe(json({ interpolation: [0, 0.4] }));
  });

  it("keeps the themed buttons and the selected wheel date either way", async () => {
    for (const enabled of [true, false]) {
      phone.reduceMotion = enabled;
      const { element, tree } = await openPicker();
      expect(element.props.customConfirmButtonIOS.name).toBe(
        "ThemedConfirmButton",
      );
      expect(element.props.customCancelButtonIOS.name).toBe(
        "ThemedCancelButton",
      );
      const wheel = find(tree, (node) => node.type === "NativeDatePicker");
      expect(wheel?.props.value).toBe(date);
      expect(wheel?.props.display).toBe("spinner");
    }
  });
});
