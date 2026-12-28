import { describe, expect, it } from "vitest";
import { parseCSVContent } from "../../hooks/use-csv-parser";
import { isCardPayment, looksReversed } from "../card-sign";
import { withDateOrder } from "../csv-validator";

/**
 * The first two tables are `cli/tests/test_import_card_sign_question.py`'s,
 * so `bea import` and Smart Import ask about the same files (w32/002).
 */
describe("the words of a payment", () => {
  it.each([
    ["INTERNET PAYMENT - THANK YOU", true],
    ["AUTOMATIC PAYMENT - THANK", true],
    ["CAPITAL ONE MOBILE PYMT RECEIVED", true],
    ["Online payment from CHK 1234", true],
    ["CREDIT CARD PAYMENT", true],
    ["Payment/Credit", true],
    ["Autopay", true],
    ["Direct debit payment", true],
    ["Payments and Credits", true],
    ["ATT*BILL PAYMENT", false],
    ["LATE PAYMENT FEE", false],
    ["Card payment", false],
    ["CARD_PAYMENT", false],
    ["PAYMENTUS CORP", false],
    ["Thank you", false],
    ["Credit", false],
    ["", false],
  ])("%s: %s", (text, payment) => {
    expect(isCardPayment(text)).toBe(payment);
  });
});

describe("which files look reversed", () => {
  const row = ([amount, payment]: readonly [number, boolean]) => ({
    amount,
    payee: "",
    description: payment ? "PAYMENT" : "SHOP",
  });

  it.each<[string, [number, boolean][], boolean]>([
    ["no rows", [], false],
    [
      "zero amounts",
      [
        [0, true],
        [0, false],
      ],
      false,
    ],
    [
      "a tie",
      [
        [40, false],
        [-20, false],
      ],
      false,
    ],
    [
      "a majority of positive rows, a zero one left out",
      [
        [40, false],
        [5, false],
        [-20, false],
        [0, false],
      ],
      true,
    ],
    [
      "a positive payment beside more positive rows",
      [
        [200, true],
        [20, false],
        [-40, false],
      ],
      false,
    ],
    [
      "a negative payment beside more negative rows",
      [
        [-200, true],
        [-20, false],
        [40, false],
      ],
      true,
    ],
    [
      "payments of both signs, positive majority",
      [
        [-200, true],
        [200, true],
        [40, false],
      ],
      true,
    ],
    [
      "payments of both signs, negative majority",
      [
        [-200, true],
        [200, true],
        [-40, false],
      ],
      false,
    ],
    ["one purchase", [[40, false]], true],
    ["one refund", [[-40, false]], false],
    ["one payment, negative", [[-200, true]], true],
    ["one payment, positive", [[200, true]], false],
  ])("%s", (_, rows, reversed) => {
    expect(looksReversed(rows.map(row))).toBe(reversed);
  });
});

describe("a card's file", () => {
  const AMEX = [
    "Date,Description,Amount",
    "01/31/2025,SHELL OIL,40.00",
    "02/05/2025,ONLINE PAYMENT - THANK YOU,-200.00",
  ];
  // Discover's and Apple Card's payment is known by its category or type
  // alone: without that column, two rows of opposite signs are a tie.
  const DISCOVER = [
    "Trans. Date,Post Date,Description,Amount,Category",
    "01/31/2025,01/31/2025,SHELL OIL,40.00,Gasoline",
    "02/05/2025,02/05/2025,DIRECTPAY FULL BALANCE,-200.00,Payments and Credits",
  ];
  const APPLE = [
    "Transaction Date,Clearing Date,Description,Merchant,Category,Type,Amount (USD)",
    "01/31/2025,02/01/2025,SHELL OIL 5744,Shell,Gas,Purchase,40.00",
    "02/05/2025,02/06/2025,ACH DEPOSIT FROM ACCOUNT ENDING IN 1234,Ach Deposit,Other,Payment,-200.00",
  ];
  const CHASE = [
    "Transaction Date,Post Date,Description,Category,Type,Amount,Memo",
    "01/31/2025,02/01/2025,SHELL OIL,Gas,Sale,-40.00,",
    "02/03/2025,02/04/2025,ATT*BILL PAYMENT,Bills & Utilities,Sale,-80.00,",
    "02/05/2025,02/05/2025,Payment Thank You-Mobile,,Payment,200.00,",
  ];
  const rowsOf = (lines: string[]) => {
    const parsed = parseCSVContent(lines.join("\n"), "mdy");
    expect(parsed.errorCount).toBe(0);
    return parsed.rows;
  };

  it.each([
    ["Amex", AMEX, true],
    ["Discover", DISCOVER, true],
    ["Apple Card", APPLE, true],
    ["Chase", CHASE, false],
  ])("%s", (_, lines, reversed) => {
    expect(looksReversed(rowsOf(lines))).toBe(reversed);
  });

  it("keeps a payment's kind when the date order is switched", () => {
    const lines = DISCOVER.map((line) => line.replaceAll("01/31", "01/03"));
    expect(looksReversed(withDateOrder(rowsOf(lines), "dmy"))).toBe(true);
  });
});
