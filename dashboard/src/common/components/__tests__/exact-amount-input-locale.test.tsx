import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { isAmbiguousAmount } from "@/common/lib/beancount/typed-amount";
import { ExactAmountInput } from "../exact-amount-input";

/**
 * Typing `4,50` in a native number field in an English browser booked 450,
 * silently (w2/120). The field now hands the form the decimal the reader
 * meant, says so when it differs from the text, and asks when it cannot tell.
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

async function field(language: string) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  const sent: string[] = [];
  function Form() {
    const [value, setValue] = useState("");
    return (
      <ExactAmountInput
        aria-label="Amount"
        value={value}
        onChange={(event) => {
          sent.push(event.target.value);
          setValue(event.target.value);
        }}
      />
    );
  }
  render(
    <LocalizationProvider localization={localization}>
      <div dir={localization.i18n.dir()}>
        <Form />
      </div>
    </LocalizationProvider>,
  );
  const input = screen.getByRole("spinbutton", { name: "Amount" });
  const type = (text: string) =>
    fireEvent.change(input, { target: { value: text } });
  return { input, sent, type };
}

describe("ExactAmountInput reads typed separators", () => {
  it.each(["１２．５０", "＋１２．５０"])(
    "keeps %s visible and announces the exact booked amount",
    async (amount) => {
      const { input, sent, type } = await field("ja");
      type(amount);
      expect(sent.at(-1)).toBe("12.50");
      expect(input).toHaveValue(amount);
      expect(input).toHaveAccessibleDescription("12.50 として記録されます");
    },
  );

  it("asks before booking an ambiguous full-width amount", async () => {
    const { input, sent, type } = await field("de");
    type("－１．２３４");
    expect(sent.at(-1)).toBe("-1,234");
    expect(input).toHaveValue("－１．２３４");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(
      "Welchen Betrag meinen Sie mit „－１．２３４“?",
    );
    fireEvent.click(screen.getByRole("button", { name: "-1,234" }));
    expect(sent.at(-1)).toBe("-1.234");
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("records 4,50 as 4.50 in German and says so", async () => {
    const { input, sent, type } = await field("de");
    type("4,50");
    expect(sent.at(-1)).toBe("4.50");
    expect(input).toHaveValue("4,50");
    expect(input).toHaveAccessibleDescription("Wird als 4.50 gebucht");
  });

  it("records 4,50 as 4.50 in English too, never as 450", async () => {
    const { sent, type, input } = await field("en");
    type("4,50");
    expect(sent.at(-1)).toBe("4.50");
    expect(input).toHaveAccessibleDescription("Recorded as 4.50");
  });

  it("isolates the signed decimal inside the Persian recorded-value hint", async () => {
    const { input, sent, type } = await field("fa");
    type("-۱۲٫۵۰");
    expect(sent.at(-1)).toBe("-12.50");
    expect(input).toHaveValue("-۱۲٫۵۰");
    expect(input.closest('[dir="rtl"]')).not.toBeNull();
    const hint = document.getElementById(
      input.getAttribute("aria-describedby")!,
    );
    expect(hint?.textContent).toContain("\u2066-12.50\u2069");
  });

  it("records 1.234,56 as 1234.56 in German", async () => {
    const { sent, type } = await field("de");
    type("1.234,56");
    expect(sent.at(-1)).toBe("1234.56");
  });

  it("asks about 4,500 in German instead of guessing", async () => {
    const { sent, type, input } = await field("de");
    type("4,500");
    // The form gets the text, which it refuses, rather than a number.
    expect(sent.at(-1)).toBe("4,500");
    expect(isAmbiguousAmount(sent.at(-1)!)).toBe(true);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(
      "Welchen Betrag meinen Sie mit „4,500“?",
    );
  });

  // w5/1473: `4.500` is a ledger decimal, so handing it over as typed let
  // every form book 4.5 for a reader who wrote four thousand five hundred.
  it.each([
    ["de", "Welchen Betrag meinen Sie mit „4.500“?"],
    ["fr", "Quel montant entendez-vous par « 4.500 » ?"],
    ["es", "¿Qué monto quieres decir con «4.500»?"],
    ["ru", "Какую сумму вы имеете в виду под «4.500»?"],
  ])(
    "hands the form no number for 4.500 in %s, and asks",
    async (language, question) => {
      const { sent, type, input } = await field(language);
      type("4.500");
      expect(sent.at(-1)).toBe("4,500");
      expect(isAmbiguousAmount(sent.at(-1)!)).toBe(true);
      expect(input).toHaveValue("4.500");
      expect(input).toHaveAccessibleDescription(question);
      const readings = screen.getByRole("group", { name: question });
      expect(
        within(readings)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["4500", "4,500"]);
    },
  );

  it("books the grouped reading in one press, and asks no more", async () => {
    const { sent, type, input } = await field("de");
    type("1.234");
    fireEvent.click(screen.getByRole("button", { name: "1234" }));
    expect(sent.at(-1)).toBe("1234");
    expect(input).toHaveValue("1234");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("group")).toBeNull();
    expect(input).toHaveFocus();
  });

  it("books the decimal reading in the reader's notation, settled", async () => {
    const { sent, type, input } = await field("de");
    type("1.234");
    fireEvent.click(screen.getByRole("button", { name: "1,234" }));
    expect(sent.at(-1)).toBe("1.234");
    // `1,234` would be asked about if typed; chosen, it is settled, and
    // "Recorded as 1.234" would be the spelling just refused.
    expect(input).toHaveValue("1,234");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
    expect(input).toHaveFocus();

    // Stepping keeps it exact and settled; typing such an amount asks again.
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(sent.at(-1)).toBe("2.234");
    expect(input).toHaveValue("2,234");
    expect(input).not.toHaveAttribute("aria-describedby");
    type("3,234");
    expect(sent.at(-1)).toBe("3,234");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("shows an amount the form sets in German notation, not as a question", async () => {
    const localization = createLocalization();
    await localization.changeLanguage("de");
    render(
      <LocalizationProvider localization={localization}>
        <ExactAmountInput aria-label="Amount" value="1.500" readOnly />
      </LocalizationProvider>,
    );
    const input = screen.getByRole("spinbutton", { name: "Amount" });
    expect(input).toHaveValue("1,500");
    expect(input).not.toHaveAttribute("aria-describedby");
  });

  it.each([
    ["en", "1.234", "1.234"],
    ["en", "1,234", "1234"],
    ["de", "1234", "1234"],
    ["de", "12,5", "12.5"],
  ])(
    "still reads %s %s as %s without asking",
    async (language, text, booked) => {
      const { sent, type, input } = await field(language);
      type(text);
      expect(sent.at(-1)).toBe(booked);
      expect(input).not.toHaveAttribute("aria-invalid");
      expect(screen.queryByRole("group")).toBeNull();
    },
  );

  it.each(["-12.50", "9007199254740993.01"])(
    "keeps %s as typed, with nothing to explain",
    async (text) => {
      const { sent, type, input } = await field("de");
      type(text);
      expect(sent.at(-1)).toBe(text);
      expect(input).toHaveValue(text);
      expect(input).not.toHaveAttribute("aria-describedby");
    },
  );

  it("steps the typed amount exactly from what it records", async () => {
    const { sent, type, input } = await field("de");
    type("4,50");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(sent.at(-1)).toBe("5.50");
    expect(input).toHaveValue("5.50");
  });
});
