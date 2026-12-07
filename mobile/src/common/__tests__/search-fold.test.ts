import { foldForSearch } from "../search-fold";

// The ledger's foldDottedI (directive-filter.ts, w31-routine/279) and the dashboard
// port read Python re.IGNORECASE's way: i, I, ı and İ are one letter, so
// "yapi" and "akaryakit" find "Yapı Kredi" and "Akaryakıt". The mobile fold
// must read the same way, or the same words find different things here.
describe("foldForSearch with the Turkish dotless ı", () => {
  it("reads ı as i, like İ", () => {
    expect(foldForSearch("Yapı Kredi")).toBe("yapi kredi");
    expect(foldForSearch("Akaryakıt")).toBe("akaryakit");
  });

  it("finds the dotted and dotless spellings either way round", () => {
    expect(foldForSearch("Yapı Kredi").includes(foldForSearch("yapi"))).toBe(
      true,
    );
    expect(foldForSearch("Yapi Kredi").includes(foldForSearch("yapı"))).toBe(
      true,
    );
  });

  it("leaves the İ behavior it already had alone", () => {
    expect(foldForSearch("İZMİR Kahve")).toBe("izmir kahve");
    expect(foldForSearch("İşBank ATM")).toBe("işbank atm");
  });
});
