import { directiveToText } from "@/foundation/rustledger/journal-serialize";
import type { DirectiveJson } from "@rustledger/wasm";

/**
 * w31-routine/656: the printer counted widths in UTF-16 units, so an account
 * holding a character above U+FFFF (🍕, 𝐀, two units each) was padded one
 * column short of where Fava puts it. Python's `len()` and format widths count
 * code points. Each expected text is stock Fava 1.31
 * `fava.beans.str.to_string(entry, 61, 2)` for the same entry.
 */
const open = (account: string) =>
  ({
    type: "open",
    date: "2026-01-01",
    account,
    currencies: ["USD"],
    booking: null,
    meta: {},
  }) as unknown as DirectiveJson;

const transaction = (
  narration: string,
  postings: Array<[string, string, string]>,
) =>
  ({
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    payee: null,
    narration,
    tags: [],
    links: [],
    meta: {},
    postings: postings.map(([account, number, currency]) => ({
      account,
      units: { number, currency },
    })),
  }) as unknown as DirectiveJson;

const balance = (account: string, number: string) =>
  ({
    type: "balance",
    date: "2026-01-04",
    account,
    amount: { number, currency: "USD" },
    meta: {},
  }) as unknown as DirectiveJson;

const pizza = "Expenses:Qa20261223R7:Pizza🍕";
const bold = "Expenses:Qa20261223R7:𝐀bc";
const cafe = "Expenses:Qa20261223R7:Cafe☕";

describe("the printer counts widths in code points, as Fava does", () => {
  it.each([
    [
      "an open of an account with an emoji",
      open(pizza),
      "2026-01-01 open Expenses:Qa20261223R7:Pizza🍕                    USD\n",
    ],
    [
      "an open of an account with a mathematical letter",
      open(bold),
      "2026-01-01 open Expenses:Qa20261223R7:𝐀bc                       USD\n",
    ],
    [
      "a posting to an account with an emoji",
      transaction("pizza", [
        [pizza, "1.00", "USD"],
        ["Assets:Cash", "-1.00", "USD"],
      ]),
      '2026-01-02 * "pizza"\n' +
        "  Expenses:Qa20261223R7:Pizza🍕                         1.00 USD\n" +
        "  Assets:Cash                                         -1.00 USD\n",
    ],
    [
      "a posting to an account with a mathematical letter",
      transaction("abc", [
        [bold, "1.00", "USD"],
        ["Assets:Cash", "-1.00", "USD"],
      ]),
      '2026-01-02 * "abc"\n' +
        "  Expenses:Qa20261223R7:𝐀bc                            1.00 USD\n" +
        "  Assets:Cash                                         -1.00 USD\n",
    ],
    [
      "a balance of an account with an emoji",
      balance(pizza, "1.00"),
      "2026-01-04 balance Expenses:Qa20261223R7:Pizza🍕        1.00 USD\n",
    ],
    [
      // A one-letter currency is not one `align` moves, so the posting
      // account width is what places the amount.
      "postings the currency column leaves where the account width puts them",
      transaction("one-letter", [
        ["Expenses:Pizza🍕", "5", "X"],
        ["Assets:Cash", "-5", "X"],
      ]),
      '2026-01-02 * "one-letter"\n' +
        "  Expenses:Pizza🍕   5 X\n" +
        "  Assets:Cash      -5 X\n",
    ],
  ])("%s", (_name, directive, expected) => {
    expect(directiveToText(directive)).toBe(expected);
  });

  it("leaves an account inside the Basic Multilingual Plane where it was", () => {
    expect(directiveToText(open(cafe))).toBe(
      "2026-01-01 open Expenses:Qa20261223R7:Cafe☕                     USD\n",
    );
    expect(
      directiveToText(
        transaction("cafe", [
          [cafe, "1.00", "USD"],
          ["Assets:Cash", "-1.00", "USD"],
        ]),
      ),
    ).toBe(
      '2026-01-02 * "cafe"\n' +
        "  Expenses:Qa20261223R7:Cafe☕                          1.00 USD\n" +
        "  Assets:Cash                                         -1.00 USD\n",
    );
  });
});
