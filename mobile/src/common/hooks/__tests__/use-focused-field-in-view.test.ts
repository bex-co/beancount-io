/**
 * w23-routine/500: a text size picked while an amount was being typed moved
 * the amount under the number pad, or above the header, and typing did not
 * bring it back. These tests run the real hook over a form that lays its rows
 * out by the text size and moves only when it is scrolled.
 */
import path from "path";
import {
  SRC,
  load,
  mount,
  pass,
  react,
  reset,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";

const HEADER = 100;
const SCREEN = 800;
const PAD = 540;
const ROW = 60;
const FIELD = 20;

/** Fourteen rows, each with a field at its end, and the pad up. */
async function openForm(focused: number | null) {
  reset();
  const phone = { fontScale: 1, padTop: PAD as number | undefined };
  const form = {
    offset: 0,
    scrolls: 0,
    getNativeScrollRef: () => form,
    scrollTo: ({ y }: { y: number }) => {
      form.offset = y;
      form.scrolls += 1;
    },
    measureInWindow: (done: (...rect: number[]) => void) =>
      done(0, HEADER, 390, SCREEN - HEADER),
  };
  const field = {
    row: focused,
    /** False for a field on a screen over the form. */
    inForm: true,
    y: () => (field.row! + 1) * ROW * phone.fontScale - FIELD,
    measureLayout: (
      _form: unknown,
      done: (...rect: number[]) => void,
      fail: () => void,
    ) => (field.inForm ? done(0, field.y(), 90, FIELD) : fail()),
    measureInWindow: (done: (...rect: number[]) => void) =>
      done(0, HEADER + field.y() - form.offset, 90, FIELD),
  };
  const { useFocusedFieldInView } = load(
    path.join(SRC, "common/hooks/use-focused-field-in-view.ts"),
    {
      react,
      "react-native": {
        Keyboard: {
          metrics: () =>
            phone.padTop === undefined ? undefined : { screenY: phone.padTop },
        },
        TextInput: {
          State: {
            currentlyFocusedInput: () => (field.row === null ? null : field),
          },
        },
        useWindowDimensions: () => ({ fontScale: phone.fontScale }),
      },
    },
    () => stub,
  );
  let props: any;
  const root = mount(() => {
    props = useFocusedFieldInView();
    props.ref.current = form;
  });
  root.render();
  await pass(0);
  props.onContentSizeChange(390, 14 * ROW);
  return {
    form,
    field,
    phone,
    props: () => props,
    /** The form is laid out again, at this text size. */
    async layOut(fontScale: number) {
      phone.fontScale = fontScale;
      root.render();
      await pass(0);
      props.onContentSizeChange(390, 14 * ROW * fontScale);
    },
    /** Where the field is on screen, from its top to its end. */
    place: () => {
      const top = HEADER + field.y() - form.offset;
      return [top, top + FIELD];
    },
  };
}

describe("the field being typed in, when the text size changes", () => {
  it("stays above the pad when the rows above it grow", async () => {
    const { form, layOut, place } = await openForm(3);
    expect(place()).toEqual([320, 340]);
    await layOut(2.1);
    expect(place()).toEqual([PAD - 15 - FIELD, PAD - 15]);
    expect(form.scrolls).toBe(1);
  });

  it("stays below the header when they shrink", async () => {
    const { form, layOut, place } = await openForm(9);
    await layOut(2.1);
    // Scrolled further by hand, the field still in sight.
    form.offset += 300;
    expect(place()[0] > HEADER).toBe(true);
    await layOut(1);
    expect(place()).toEqual([PAD - 15 - FIELD, PAD - 15]);
  });

  // w23-routine/503: iOS takes a tap on a header button for its scroll-to-top.
  it("does not give the form up to a tap on the header", async () => {
    const { props } = await openForm(3);
    expect(props().scrollsToTop).toBe(false);
  });

  it("does not move a form whose field is still in sight", async () => {
    const { form, layOut } = await openForm(1);
    await layOut(2.1);
    expect(form.scrolls).toBe(0);
  });

  it("never scrolls above the form's top", async () => {
    const { form, layOut } = await openForm(0);
    form.offset = 200;
    await layOut(1.2);
    expect(form.offset).toBe(0);
  });

  it("leaves the user's place when the form grows at the same text size", async () => {
    const { form, layOut } = await openForm(3);
    await layOut(2.1);
    form.offset = 900;
    await layOut(2.1);
    expect(form.offset).toBe(900);
  });

  it("moves nothing for a field on a screen over the form, or for none", async () => {
    const over = await openForm(9);
    over.field.inForm = false;
    await over.layOut(2.1);
    expect(over.form.scrolls).toBe(0);
    const none = await openForm(null);
    await none.layOut(2.1);
    expect(none.form.scrolls).toBe(0);
  });

  it("measures to the screen's end while no pad is up", async () => {
    for (const padTop of [undefined, 0]) {
      const { form, phone, layOut, place } = await openForm(5);
      phone.padTop = padTop;
      await layOut(1.5);
      expect(form.scrolls).toBe(0);
      await layOut(2.1);
      expect(place()).toEqual([SCREEN - 15 - FIELD, SCREEN - 15]);
    }
  });
});
