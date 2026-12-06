import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OpenAccountDialog } from "../open-account-dialog";
import { OpenAccountForm } from "@/features/journal/components/new-directive-dialog/open-account-form";

// Both Open Account surfaces can restrict a new account to the commodities it
// may hold and name its booking method, as mobile and `bea add open` can;
// left alone, the account is unrestricted and books by the ledger's default
// (w3-routine/669).
const { send } = vi.hoisted(() => ({
  send: vi.fn(async () => ({
    data: { bulkEntries: { success: true, message: null } },
  })),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: () => [send, { loading: false }],
  useQuery: () => ({
    data: {
      getLedger: {
        options: {
          nameAssets: "Assets",
          nameLiabilities: "Liabilities",
          nameEquity: "Equity",
          nameIncome: "Income",
          nameExpenses: "Expenses",
        },
      },
      getLedgerAccountDirectives: [],
    },
    loading: false,
  }),
}));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/hooks/use-date-locale", async () => {
  const { enUS } = await import("react-day-picker/locale/en-US");
  return { useDateLocale: () => enUS };
});

const surfaces = [
  {
    name: "the Accounts page dialog",
    render: () =>
      render(<OpenAccountDialog open onOpenChange={() => {}} ledgerId="o/l" />),
    account: () => screen.getByLabelText("Account Name"),
    submit: () => screen.getByRole("button", { name: "Open Account" }),
  },
  {
    name: "New Entry's Account tab",
    render: () => render(<OpenAccountForm ledgerId="o/l" />),
    account: () => screen.getByLabelText("Account"),
    submit: () => screen.getByRole("button", { name: "Create Account Entry" }),
  },
];

const currencies = () => screen.getByRole("textbox", { name: "Currencies" });
const booking = () => screen.getByRole("combobox", { name: "Booking method" });

/** The `open` the one write sent. */
function sentOpen() {
  expect(send).toHaveBeenCalledTimes(1);
  const [options] = send.mock.calls[0] as unknown as [
    { variables: { entries: { type: string; open: unknown }[] } },
  ];
  const [entry] = options.variables.entries;
  expect(entry?.type).toBe("OPEN");
  return entry?.open as Record<string, unknown>;
}

describe.each(surfaces)(
  "Open Account options in $name (w3-routine/669)",
  (surface) => {
    beforeEach(() => {
      send.mockClear();
      // Radix Select reads pointer capture, which jsdom does not implement.
      Element.prototype.hasPointerCapture ??= () => false;
      Element.prototype.releasePointerCapture ??= () => {};
    });

    it("sends neither currencies nor a booking method when both are left empty", async () => {
      const user = userEvent.setup();
      surface.render();
      // Nothing is pre-filled: not even the operating currency (w21/687).
      expect(currencies()).toHaveValue("");
      expect(booking()).toHaveTextContent("Ledger default");

      await user.type(surface.account(), "Assets:Broker");
      await waitFor(() => expect(surface.submit()).toBeEnabled());
      await user.click(surface.submit());

      await waitFor(() => expect(send).toHaveBeenCalled());
      const open = sentOpen();
      expect(open).toEqual({
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        account: "Assets:Broker",
      });
      expect(open).not.toHaveProperty("currencies");
      expect(open).not.toHaveProperty("booking");
    });

    it("sends the currencies typed and the booking method chosen", async () => {
      const user = userEvent.setup();
      surface.render();

      await user.type(surface.account(), "Assets:Broker");
      // Commas or spaces separate codes; a repeated one is written once.
      await user.type(currencies(), "VTI,  USD VTI");
      await user.click(booking());
      await user.click(await screen.findByRole("option", { name: "FIFO" }));
      expect(booking()).toHaveTextContent("FIFO");

      await waitFor(() => expect(surface.submit()).toBeEnabled());
      await user.click(surface.submit());

      await waitFor(() => expect(send).toHaveBeenCalled());
      expect(sentOpen()).toEqual({
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        account: "Assets:Broker",
        currencies: ["VTI", "USD"],
        booking: "FIFO",
      });
    });

    it("offers the six methods the API accepts, without AVERAGE", async () => {
      const user = userEvent.setup();
      surface.render();

      await user.click(booking());
      const options = await screen.findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual([
        "Ledger default",
        "STRICT",
        "STRICT_WITH_SIZE",
        "NONE",
        "FIFO",
        "LIFO",
        "HIFO",
      ]);
    });

    it("sends a booking method alone, leaving the account unrestricted", async () => {
      const user = userEvent.setup();
      surface.render();

      await user.type(surface.account(), "Assets:Broker");
      await user.click(booking());
      await user.click(await screen.findByRole("option", { name: "HIFO" }));
      await waitFor(() => expect(surface.submit()).toBeEnabled());
      await user.click(surface.submit());

      await waitFor(() => expect(send).toHaveBeenCalled());
      const open = sentOpen();
      expect(open).toMatchObject({ account: "Assets:Broker", booking: "HIFO" });
      expect(open).not.toHaveProperty("currencies");
    });

    it("refuses a code that is not a commodity and names it", async () => {
      const user = userEvent.setup();
      surface.render();

      await user.type(surface.account(), "Assets:Broker");
      await user.type(currencies(), "VTI, usd");

      expect(
        await screen.findByText(
          "“usd” isn't a valid currency. Write currencies in capital letters, such as USD.",
        ),
      ).toBeInTheDocument();
      expect(currencies()).toHaveAttribute("aria-invalid", "true");
      expect(surface.submit()).toBeDisabled();
      expect(send).not.toHaveBeenCalled();
    });
  },
);
