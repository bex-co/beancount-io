import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DirectiveType, type JournalTransaction } from "@/common/types/journal";
import { JournalPostings } from "../journal-postings";
import { PriceDescription } from "../journal-description/price-description";

describe("derived Journal prices", () => {
  it("bounds a total cost and a total price in posting details", () => {
    const transaction: JournalTransaction = {
      directive_type: DirectiveType.TRANSACTION,
      entry_hash: "price-fixture",
      date: "2026-08-21",
      flag: "*",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Brokerage",
          units: { number: "257.4300", currency: "QADQR" },
          cost: {
            number: "33.333333333333333333333333333",
            currency: "USD",
            date: "2026-08-21",
          },
          price: { number: "1.386435147418715767393077730", currency: "USD" },
        },
      ],
    };
    render(<JournalPostings directive={transaction} showPostings compact />);
    expect(screen.getByText("33.33 USD")).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("1.39 USD")).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("257.4300 QADQR")).toBeInTheDocument();
  });

  it.each([
    ["1.386435147418715767393077730", "1.39"],
    ["0.00000002", "0.00000002"],
  ])(
    "shows an intact quoted amount for %s in a compact Price row",
    (number, shown) => {
      render(
        <PriceDescription
          compact
          directive={{
            directive_type: DirectiveType.PRICE,
            entry_hash: "price-fixture",
            date: "2026-08-21",
            currency: "QADQR",
            amount: { number, currency: "USD" },
          }}
        />,
      );
      expect(screen.getByText(`${shown} USD/QADQR`)).toHaveClass(
        "whitespace-nowrap",
      );
    },
  );
});
