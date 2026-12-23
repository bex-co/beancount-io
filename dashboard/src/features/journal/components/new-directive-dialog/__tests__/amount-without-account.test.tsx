import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import { TransactionForm } from "../transaction-form";

/**
 * A row with an amount but no account was dropped from the request: Cash
 * (auto), Later 40.00 and a third row with only 20.00 saved as -40.00 /
 * 40.00 under "Entry created successfully", an entry that balances, so no
 * ledger check ever reported it (w5/1300). New Entry now refuses it, marks
 * the row's account and focuses it, as mobile does. A row with no account
 * and no amount is still unused.
 */
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: () => ({ data: undefined, loading: false }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));

// A plain input per combobox, keeping what FormControl hands the real one.
const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
      ledgerId: _ledgerId,
      ...control
    }: {
      value: string;
      onValueChange: (v: string) => void;
      ledgerId?: string;
    }) => (
      <input
        {...control}
        aria-label={label}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
    ),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: field("Account"),
  CurrencyCombobox: field("Currency"),
  PayeesCombobox: () => <input aria-label="Payee" />,
  NarrationsCombobox: () => <input aria-label="Narration" />,
}));

const mutate = vi.fn();

beforeEach(() => {
  mutate.mockReset();
  mutate.mockResolvedValue({ data: { bulkEntries: { success: true } } });
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});

const REQUIRED = "Account is required";
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const accounts = () => screen.getAllByRole("textbox", { name: "Account" });
const amounts = () => screen.getAllByRole("spinbutton") as HTMLInputElement[];
const create = () =>
  screen.getByRole("button", { name: "Create Transaction Entry" });
const type = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });

/** Each row as account, amount; three rows, made with Add posting. */
function rows(...postings: [string, string][]) {
  render(<TransactionForm ledgerId="owner/ledger" />);
  if (postings.length > 2) {
    fireEvent.click(screen.getByRole("button", { name: "Add posting" }));
  }
  postings.forEach(([account, amount], index) => {
    if (account) type(accounts()[index]!, account);
    if (amount) type(amounts()[index]!, amount);
  });
}

/**
 * The repro: Cash left to infer, Later 40.00, and `extra` (20.00) typed on
 * the row that appears once both have accounts.
 */
async function repro(extra = "20.00") {
  render(<TransactionForm ledgerId="owner/ledger" />);
  type(accounts()[0]!, "Assets:Cash");
  type(accounts()[1]!, "Assets:Later");
  type(amounts()[1]!, "40.00");
  await waitFor(() => expect(accounts()).toHaveLength(3));
  if (extra) type(amounts()[2]!, extra);
}

const posted = () =>
  (
    mutate.mock.calls[0]![0].variables.entries[0].transaction.postings as {
      account: string;
      units: { number: string };
    }[]
  ).map((posting) => `${posting.account} ${posting.units.number}`);

/** The row's account says it is required and holds focus. */
async function refused(row: number) {
  await settle();
  expect(mutate).not.toHaveBeenCalled();
  expect(accounts()[row]).toHaveAttribute("aria-invalid", "true");
  expect(accounts()[row]).toHaveAccessibleDescription(REQUIRED);
  await waitFor(() => expect(accounts()[row]).toHaveFocus());
}

describe("New Entry refuses an amount on a row with no account", () => {
  it("refuses the repro, then saves all three rows once Posting 3 has an account", async () => {
    const user = userEvent.setup();
    await repro();
    expect(amounts()[0]).toHaveAttribute("placeholder", "-40.00");

    await user.click(create());
    await refused(2);
    // The draft stays as typed.
    expect(amounts()[2]).toHaveValue("20.00");

    type(accounts()[2]!, "Assets:Mixed");
    await waitFor(() => expect(screen.queryByText(REQUIRED)).toBeNull());
    expect(amounts()[0]).toHaveAttribute("placeholder", "-60.00");
    await user.click(create());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(posted()).toEqual([
      "Assets:Cash -60.00",
      "Assets:Later 40.00",
      "Assets:Mixed 20.00",
    ]);
  });

  it("lifts the refusal when the amount is cleared, and saves the rest", async () => {
    const user = userEvent.setup();
    await repro();
    await user.click(create());
    await refused(2);

    type(amounts()[2]!, "");
    await waitFor(() => expect(screen.queryByText(REQUIRED)).toBeNull());
    await user.click(create());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(posted()).toEqual(["Assets:Cash -40.00", "Assets:Later 40.00"]);
  });

  it("lifts the refusal when the row is removed, and saves the rest", async () => {
    const user = userEvent.setup();
    await repro();
    await user.click(create());
    await refused(2);

    await user.click(screen.getByRole("button", { name: "Remove posting 3" }));
    await waitFor(() => expect(screen.queryByText(REQUIRED)).toBeNull());
    await user.click(create());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(posted()).toEqual(["Assets:Cash -40.00", "Assets:Later 40.00"]);
  });

  it.each([
    [
      "at the start",
      [
        ["", "5"],
        ["Assets:A", "10"],
        ["Assets:B", ""],
      ],
      0,
    ],
    [
      "in the middle",
      [
        ["Assets:A", "10"],
        ["", "5"],
        ["Assets:B", ""],
      ],
      1,
    ],
    [
      "holding 0",
      [
        ["Assets:A", "10"],
        ["Assets:B", ""],
        ["", "0"],
      ],
      2,
    ],
    [
      "with an account of only spaces",
      [
        ["Assets:A", "10"],
        ["Assets:B", ""],
        ["   ", "5"],
      ],
      2,
    ],
  ] as [string, [string, string][], number][])(
    "refuses such a row %s",
    async (_where, postings, row) => {
      rows(...postings);
      await userEvent.setup().click(create());
      await refused(row);
    },
  );

  it("marks every such row and focuses the first", async () => {
    rows(["Assets:A", "10"], ["", "5"], ["", "-15"]);
    await userEvent.setup().click(create());
    await refused(1);
    expect(accounts()[2]).toHaveAccessibleDescription(REQUIRED);
  });

  it.each([
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
  ])("%s+Enter refuses it the same way", async (_name, modifier) => {
    await repro();
    fireEvent.keyDown(amounts()[2]!, { key: "Enter", ...modifier });
    await refused(2);
  });

  it("still ignores the extra row while its amount is blank", async () => {
    const user = userEvent.setup();
    await repro("");
    // The extra row starts with the ledger's currency, and that is no amount.
    expect(screen.getAllByRole("textbox", { name: "Currency" })[2]).toHaveValue(
      "USD",
    );
    await user.click(create());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(posted()).toEqual(["Assets:Cash -40.00", "Assets:Later 40.00"]);
  });

  it("still ignores an all-blank row between filled ones", async () => {
    rows(["Assets:A", "10"], ["", ""], ["Assets:B", ""]);
    expect(amounts()[2]).toHaveAttribute("placeholder", "-10");
    await userEvent.setup().click(create());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(posted()).toEqual(["Assets:A 10", "Assets:B -10"]);
  });
});
