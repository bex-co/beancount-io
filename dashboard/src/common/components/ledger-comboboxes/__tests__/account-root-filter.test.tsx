import { MockedProvider } from "@apollo/client/testing/react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { GetLedgerAccountsDocument } from "@/graphql/definitions";
import { AccountCombobox } from "../account-combobox";

/**
 * The receipt review's Payment Account lists the reader's payment methods and
 * the Expense Account the ledger's expense categories, under the ledger's own
 * root names — a card paid by credit card is a Liabilities account, and a
 * ledger with `option "name_assets"` names no `Assets:` account (w5/1189).
 * The reader's contract promises the payment method is "an Assets or
 * Liabilities account", so filtering to `Assets:` alone contradicts it.
 */
const ledgerId = "owner/ledger";

function Field({ filterRoots }: { filterRoots: string[] }) {
  const [value, setValue] = useState("");
  return (
    <>
      <label htmlFor="account-field">Account</label>
      <AccountCombobox
        id="account-field"
        ledgerId={ledgerId}
        value={value}
        onValueChange={setValue}
        filterRoots={filterRoots}
      />
    </>
  );
}

async function openOptions(
  filterRoots: string[],
  listed: string[],
  firstVisible: string,
) {
  render(
    <MockedProvider
      mocks={[
        {
          request: {
            query: GetLedgerAccountsDocument,
            variables: { ledgerId, status: "open" },
          },
          result: { data: { getLedgerAccounts: listed } },
        },
      ]}
    >
      <Field filterRoots={filterRoots} />
    </MockedProvider>,
  );
  fireEvent.focus(await screen.findByRole("combobox", { name: "Account" }));
  await screen.findByRole("option", { name: firstVisible });
}

const ENGLISH = [
  "Assets:Bank:Checking",
  "Assets:Cash",
  "Liabilities:CreditCard:Visa",
  "Expenses:Food:Coffee",
  "Income:Salary",
  "IncomeTax:Owed",
];

const RENAMED = [
  "Activos:Banco",
  "Pasivos:Visa",
  "Gastos:Comida",
  "Ingresos:Sueldo",
  "Capital:Apertura",
];

const groceries = "Expenses:Food:Groceries";
const checking = "Assets:US:BofA:Checking";
const bofa = "Assets:US:BofA";
const groupLife = "Expenses:Health:Life:GroupTermLife";
const vanguard = "Assets:US:Vanguard:VBMPX";
const example = [checking, bofa, groupLife, groceries, vanguard];

describe("AccountCombobox filterRoots", () => {
  it("lists full paths in tree order with no artificial parent indentation", async () => {
    const names = [
      "Assets:Bank-Reserve",
      "Assets:Bank:Checking",
      "Assets:Bank",
      "Assets:Bank:Savings",
    ];
    await openOptions(["Assets"], names, "Assets:Bank");
    expect(
      screen
        .getAllByRole("option")
        .map((option) => [option.textContent, option.style.paddingInlineStart]),
    ).toEqual([
      ["Assets:Bank", ""],
      ["Assets:Bank:Checking", ""],
      ["Assets:Bank:Savings", ""],
      ["Assets:Bank-Reserve", ""],
    ]);
  });

  it.each([
    ["ex:fo:gr", [groceries]],
    ["exp:food:groc", [groceries]],
    ["exfoodgroc", [groceries]],
    ["us:boa", [checking, bofa]],
    ["efg", [checking, groceries, groupLife]],
    ["food groc", []],
    ["bofa check", []],
  ])("finds the example accounts for %s", async (query, expected) => {
    await openOptions(["Assets", "Expenses"], example, groceries);
    const input = screen.getByRole("combobox", { name: "Account" });
    fireEvent.change(input, { target: { value: query } });
    const choices = screen
      .queryAllByRole("option")
      .map((option) => option.textContent);
    expect(choices.sort()).toEqual([...expected].sort());
  });

  it.each([
    ["groc", "{Enter}", groceries],
    ["groc", "{Tab}", groceries],
    ["vbmpx", "{Tab}", vanguard],
  ])("completes %s with %s", async (query, key, expected) => {
    const user = userEvent.setup();
    await openOptions(["Assets", "Expenses"], example, expected);
    const input = screen.getByRole("combobox", { name: "Account" });
    await user.type(input, query);
    expect(screen.getAllByRole("option")[0]).toHaveTextContent(expected);
    await user.keyboard(key);
    expect(input).toHaveValue(expected);
  });

  it("suggests accent-folded accounts and ranks the original spelling first", async () => {
    const user = userEvent.setup();
    const accented = "Assets:Café";
    const plain = "Assets:Cafe";
    await openOptions(["Assets"], [plain, accented], accented);

    const input = screen.getByRole("combobox", { name: "Account" });
    await user.type(input, "cafe");
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([plain, accented]);

    fireEvent.change(input, { target: { value: "cafe\u0301" } });
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([accented, plain]);
    await user.click(screen.getByRole("option", { name: accented }));
    expect(input).toHaveValue(accented);
  });

  it.each([
    ["dien-nuoc", "Expenses:Home:Điện-nước"],
    ["oplaty", "Expenses:Dom:Opłaty"],
    ["brod", "Expenses:Mat:Brød"],
  ])("completes %s to %s, stroke and all", async (query, account) => {
    const user = userEvent.setup();
    const accounts = [
      "Expenses:Home:Điện-nước",
      "Expenses:Dom:Opłaty",
      "Expenses:Mat:Brød",
    ];
    await openOptions(["Expenses"], accounts, account);
    const input = screen.getByRole("combobox", { name: "Account" });
    await user.type(input, query);
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([account]);
    await user.keyboard("{Enter}");
    expect(input).toHaveValue(account);
  });

  it("offers a Greek child account and commits its original spelling", async () => {
    const user = userEvent.setup();
    const account = "Assets:Bank:ΠΕΙΡΑΙΩΣ:Checking";
    await openOptions(["Assets"], [account], account);
    const input = screen.getByRole("combobox", { name: "Account" });
    await user.type(input, "ΠΕΙΡΑΙΩΣ");
    await user.click(screen.getByRole("option", { name: account }));
    expect(input).toHaveValue(account);
  });

  it("lists Assets and Liabilities accounts for a payment field", async () => {
    await openOptions(
      ["Assets", "Liabilities"],
      ENGLISH,
      "Assets:Bank:Checking",
    );
    expect(
      await screen.findByRole("option", {
        name: "Liabilities:CreditCard:Visa",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Expenses:Food:Coffee" }),
    ).not.toBeInTheDocument();
  });

  it("lists a renamed ledger's own roots", async () => {
    await openOptions(["Activos", "Pasivos"], RENAMED, "Activos:Banco");
    expect(
      await screen.findByRole("option", { name: "Pasivos:Visa" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Gastos:Comida" }),
    ).not.toBeInTheDocument();
  });

  it("lists a renamed ledger's expense root", async () => {
    await openOptions(["Gastos"], RENAMED, "Gastos:Comida");
    expect(
      await screen.findByRole("option", { name: "Gastos:Comida" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Activos:Banco" }),
    ).not.toBeInTheDocument();
  });

  it("matches whole root components, so IncomeTax is not Income", async () => {
    await openOptions(["Income"], ENGLISH, "Income:Salary");
    expect(
      await screen.findByRole("option", { name: "Income:Salary" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "IncomeTax:Owed" }),
    ).not.toBeInTheDocument();
  });
});
