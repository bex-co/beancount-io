import { openPicker } from "./fixtures/open-picker";

// w23-routine/507: the picker compared the text of its search field as the
// Pinyin keyboard shows it, with U+2006 inside a word until Return. `ren t` was
// two words, neither of them a whole name, so an account used more often came
// before the one typed. The field must still keep that text: a changed value
// ends the word.
const ACCOUNTS = [
  "Assets:Cash",
  "Expenses:Food:Coffee",
  "Expenses:Rent",
  "Expenses:Rental-Car",
];

const openRentPicker = () =>
  openPicker({
    accounts: ACCOUNTS,
    params: { type: "expenses", entryDate: "2026-12-24" },
    usage: { "Expenses:Rental-Car": { count: 50, lastUsedAt: Date.now() } },
  });

describe("a search typed on the Pinyin keyboard in the account picker", () => {
  it("puts the account named exactly first, before Return as after it", () => {
    for (const typed of ["ren\u2006t", "rent"]) {
      const picker = openRentPicker();
      picker.type(typed);
      expect(picker.value()).toBe(typed);
      expect(picker.rows()).toEqual(["Expenses:Rent", "Expenses:Rental-Car"]);
    }
  });

  it("does not offer to create an account the ledger has", () => {
    const picker = openRentPicker();
    picker.type("Expenses:Food:cof\u2006fee");
    expect(picker.rows()).toEqual(["Expenses:Food:Coffee"]);
    expect(picker.offersCreate()).toBe(false);
    picker.type("Expenses:Food:cof\u2006fe");
    expect(picker.offersCreate()).toBe(true);
  });
});
