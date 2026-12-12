import fs from "fs";
import path from "path";

// w21/905: an account created after the user left the picker still arrived,
// and then the picker's callback popped whichever screen was now on top.
// w23-routine/367: an account created from a picker the user never left must
// close the picker too, though Open Account's own back() has not landed yet.
// `useBackWhenHere` runs both cases in `use-is-here.test.ts`.
describe("Account picker's exit", () => {
  const source = fs
    .readFileSync(
      path.join(
        __dirname,
        "../screens/account-picker-screen/account-picker-screen.tsx",
      ),
      "utf8",
    )
    .replace(/\s+/g, "");

  it("delivers the account, then leaves once the picker is the screen shown", () => {
    expect(source.includes("constbackWhenHere=useBackWhenHere();")).toBe(true);
    const delivered = source.indexOf("onSelectedRef.current?.(account);");
    const left = source.indexOf(
      "backWhenHere();},[ledgerId,guest,backWhenHere]",
    );
    expect(delivered > 0).toBe(true);
    expect(left > delivered).toBe(true);
  });

  it("never goes back on its own say-so", () => {
    expect(source.includes("router.back()")).toBe(false);
    expect(source.includes("isHere()")).toBe(false);
  });
});
