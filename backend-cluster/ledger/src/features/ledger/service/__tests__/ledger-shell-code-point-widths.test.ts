import type { QueryResult } from "@rustledger/wasm";
import { queryResultToText } from "../ledger-shell-mappers";

/**
 * w31-routine/657: the text table sized and padded its columns in UTF-16
 * units, so a value or header holding a character above U+FFFF (🍕, 𝐀, two
 * units each) made its column one space wider than stock and shifted every
 * column after it. Stock beanquery 0.2 counts code points (`len`, `ljust`,
 * `rjust`, `center`). Each expected text is stock `bean-query` output for the
 * same query on a ledger with these payees and accounts.
 */
function textResult(columns: string[], rows: unknown[][]): QueryResult {
  return { columns, rows, errors: [] } as unknown as QueryResult;
}

const pizza = "Expenses:Food:Pizza🍕";
const cafe = "Expenses:Food:Cafe☕";
const bold = "Expenses:Food:𝐀bc";

describe("text table widths count code points, as stock does", () => {
  it("sizes payee and account columns holding emoji and mathematical letters", () => {
    expect(
      queryResultToText(
        textResult(
          ["payee", "account"],
          [
            ["Pizza🍕", pizza],
            ["Pizza🍕", "Assets:Cash"],
            ["Cafe☕", cafe],
            ["Cafe☕", "Assets:Cash"],
            ["𝐀bc shop", bold],
            ["𝐀bc shop", "Assets:Cash"],
          ],
        ),
      ),
    ).toBe(
      " payee          account       \n" +
        "--------  --------------------\n" +
        "Pizza🍕    Expenses:Food:Pizza🍕\n" +
        "Pizza🍕    Assets:Cash         \n" +
        "Cafe☕     Expenses:Food:Cafe☕ \n" +
        "Cafe☕     Assets:Cash         \n" +
        "𝐀bc shop  Expenses:Food:𝐀bc   \n" +
        "𝐀bc shop  Assets:Cash         \n",
    );
  });

  it("keeps a right-aligned number column in place after an emoji column", () => {
    expect(
      queryResultToText(
        textResult(
          ["payee", "number", "account"],
          [
            ["Pizza🍕", "12.50", pizza],
            ["Cafe☕", "4.00", cafe],
            ["𝐀bc shop", "100.00", bold],
          ],
        ),
      ),
    ).toBe(
      " payee    number        account       \n" +
        "--------  ------  --------------------\n" +
        "Pizza🍕     12.50  Expenses:Food:Pizza🍕\n" +
        "Cafe☕       4.00  Expenses:Food:Cafe☕ \n" +
        "𝐀bc shop  100.00  Expenses:Food:𝐀bc   \n",
    );
  });

  it("centers a header holding an emoji as one column", () => {
    // SELECT payee AS "🍕", narration AS nar WHERE payee = 'Cafe☕'
    expect(
      queryResultToText(
        textResult(
          ["🍕", "nar"],
          [
            ["Cafe☕", "latte"],
            ["Cafe☕", "latte"],
          ],
        ),
      ),
    ).toBe("  🍕     nar \n-----  -----\nCafe☕  latte\nCafe☕  latte\n");
  });
});
