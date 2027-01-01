import type { ComponentProps } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import {
  DirectiveType,
  type JournalPosting,
  type JournalTransaction,
} from "@/common/types/journal";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import type { SupportedLanguage } from "@/i18n/config";
import { JournalPostings } from "../journal-postings";
import enOwn from "../../locales/en";
import enCommon from "@/i18n/locales/common/en";
import deOwn from "../../locales/de";
import deCommon from "@/i18n/locales/common/de";
import { formatSourceDecimal } from "@/common/lib/format/format-number";

const en = { ...enCommon, ...enOwn };
const de = { ...deCommon, ...deOwn };

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");

// Actual reproduced public posting shapes, rendered in synthetic transaction
// shells: the posting renderer does not calculate transaction totals.
const bitcoinDisposal: JournalPosting = {
  account: "Assets:Crypto:Binance:BTC",
  units: { number: "-0.20", currency: "BTC" },
  cost: {
    number: "64504.60",
    currency: "USD",
    date: "2026-08-17",
    label: null,
  },
  price: null,
  flag: null,
};
const veaDisposal: JournalPosting = {
  account: "Assets:US:ETrade:VEA",
  units: { number: "-4", currency: "VEA" },
  cost: {
    number: "148.59",
    currency: "USD",
    date: "2017-03-19",
    label: null,
  },
  price: { number: "145.72", currency: "USD" },
  flag: null,
};

async function setup(
  postings: JournalPosting[],
  language: SupportedLanguage = "en",
  overrides: Partial<
    Omit<ComponentProps<typeof JournalPostings>, "directive">
  > = {},
) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  const props = {
    showPostings: true,
    ledgerOwner: "open_ledger",
    ledgerName: "crypto-example",
    ...overrides,
  };
  const directive: JournalTransaction = {
    directive_type: DirectiveType.TRANSACTION,
    entry_hash: "synthetic-disposal",
    date: "2026-08-27",
    flag: "*",
    narration: "Synthetic posting display",
    payee: null,
    postings,
    tags: [],
    links: [],
  };
  const root = createRootRoute({
    component: () => (
      <LocalizationProvider localization={localization}>
        <div dir={localization.i18n.dir()} lang={language}>
          <Outlet />
        </div>
      </LocalizationProvider>
    ),
  });
  const journal = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/journal",
    component: () => <JournalPostings directive={directive} {...props} />,
  });
  const account = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
    component: () => <h1>Account details</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([journal, account]),
    history: createMemoryHistory({
      initialEntries: [
        `/ledger/open_ledger/${props.ledgerName ?? "crypto-example"}/journal`,
      ],
    }),
  });
  await router.load();
  const view = render(<RouterProvider router={router} />);
  await act(async () => {
    await router.load();
  });
  return { ...view, router, user: userEvent.setup() };
}

// jsdom does not apply Tailwind breakpoints. These assertions document the
// responsive branches; native browser checks establish computed visibility.
function expectNarrowDetail(text: string) {
  const detail = screen.getByText(
    (_, element) =>
      element?.classList.contains("sm:hidden") === true &&
      element.textContent === text,
  );
  expect(detail).toHaveClass("block", "sm:hidden");
  return detail;
}

function expectDesktopDetail(text: string) {
  const detail = screen.getByText(
    (_, element) =>
      element?.classList.contains("sm:block") === true &&
      element.textContent === text,
  );
  expect(detail).toHaveClass("hidden", "sm:block");
}

describe("JournalPostings units", () => {
  it.each([true, false])(
    "bounds long ISO results and keeps written precision (compact=%s)",
    async (compact) => {
      await setup(
        [
          {
            account: "Expenses:Split",
            units: { number: "3.333333333333333333333333333", currency: "USD" },
          },
          {
            account: "Expenses:Split",
            units: { number: "6.666666666666666666666666667", currency: "USD" },
          },
          {
            account: "Expenses:Subcent",
            units: { number: "0.0040", currency: "USD" },
          },
          {
            account: "Expenses:Subcent",
            units: { number: "0.000000123456", currency: "USD" },
          },
          {
            account: "Assets:Wallet",
            units: { number: "0.002345678901234567", currency: "ETH" },
          },
        ],
        "en",
        { compact },
      );

      const copies = compact ? 1 : 2;
      for (const amount of [
        "3.33 USD",
        "6.67 USD",
        "0.0040 USD",
        "0.000000123456 USD",
        "0.002345678901234567 ETH",
      ]) {
        expect(
          screen.getAllByText(
            (_, element) =>
              element?.tagName === "BDI" && element.textContent === amount,
          ),
        ).toHaveLength(copies);
      }
    },
  );
});

describe("JournalPostings cost and price details", () => {
  it.each([true, false])(
    "identifies the booked lot and labels the posting's financial details (compact=%s)",
    async (compact) => {
      const sale: JournalPosting = {
        account: "Assets:Label",
        units: { number: "-2", currency: "QALBL" },
        cost: {
          number: "10.00",
          currency: "USD",
          date: "2026-02-01",
          label: "lot-b",
        },
        price: { number: "15.00", currency: "USD" },
      };
      await setup(
        [
          sale,
          bitcoinDisposal,
          {
            account: "Assets:PriceOnly",
            units: { number: "7", currency: "QALBL" },
            price: { number: "9.50", currency: "USD" },
          },
          {
            account: "Assets:Cash",
            units: { number: "30.00", currency: "USD" },
          },
        ],
        "en",
        { compact },
      );

      const [booked, costOnly, priceOnly, plain] =
        screen.getAllByRole("listitem");
      const detailsPerRow = compact ? 1 : 2;
      const lotDates = within(booked!).getAllByText("Feb 1, 2026");
      expect(lotDates).toHaveLength(detailsPerRow);
      lotDates.forEach((date) =>
        expect(date).toHaveAttribute("datetime", "2026-02-01"),
      );
      expect(within(booked!).getAllByText("lot-b")).toHaveLength(detailsPerRow);
      expect(within(booked!).getAllByText("Cost:")).toHaveLength(detailsPerRow);
      expect(within(booked!).getAllByText("Price:")).toHaveLength(
        detailsPerRow,
      );
      expect(costOnly).toHaveTextContent("Cost: 64,504.60 USD");
      expect(costOnly).toHaveTextContent("Aug 17, 2026");
      expect(costOnly).not.toHaveTextContent("Price:");
      expect(priceOnly).toHaveTextContent("Price: 9.50 USD");
      expect(priceOnly).not.toHaveTextContent("Cost:");
      expect(priceOnly?.querySelector("time")).toBeNull();
      expect(plain).not.toHaveTextContent(/Cost:|Price:/);
      expect(plain?.querySelector("time")).toBeNull();
    },
  );

  // w23-routine/391: Persian's zero `۰` is a dot at mid height, so the middle
  // dot after the lot's date read as one more zero.
  it.each([true, false])(
    "joins a Persian lot's date and label, and its cost and price, with the Persian comma (compact=%s)",
    async (compact) => {
      await setup(
        [
          {
            account: "Assets:Label",
            units: { number: "-2", currency: "QALBL" },
            cost: {
              number: "10.00",
              currency: "USD",
              date: "2026-02-01",
              label: "lot-b",
            },
            price: { number: "15.00", currency: "USD" },
          },
        ],
        "fa",
        { compact },
      );

      const [booked] = screen.getAllByRole("listitem");
      expect(booked!.textContent).toMatch(/[۰-۹]، lot-b\)/);
      // The compact row's cost and price share a line; the wide row gives
      // each one its own.
      expect(/lot-b\)، /.test(booked!.textContent!)).toBe(compact);
      expect(booked).not.toHaveTextContent("·");
    },
  );

  it("isolates each signed quantity, cost and price in a Persian posting without changing text or account navigation", async () => {
    const account = "Expenses:Food:رستوران";
    const { user, router } = await setup(
      [
        veaDisposal,
        {
          ...bitcoinDisposal,
          units: { number: "-0.00020000", currency: "BTC" },
          cost: {
            number: "64504.600000",
            currency: "USD",
            date: "2026-08-17",
          },
          price: { number: "0.000000000000", currency: "USD" },
        },
        { account, units: { number: "33.71", currency: "USD" } },
      ],
      "fa",
    );
    // Amounts read in Persian digits, as Overview writes them (w2/119); the
    // subject here is their isolation.
    for (const text of [
      ["-4", "VEA"],
      ["148.59", "USD"],
      ["145.72", "USD"],
      ["-0.00020000", "BTC"],
      ["64504.600000", "USD"],
      ["0.000000000000", "USD"],
      ["33.71", "USD"],
    ].map(
      ([number, currency]) =>
        `${formatSourceDecimal(number!, true, "fa")} ${currency}`,
    )) {
      const amounts = screen.getAllByText(text, { exact: true });
      // Both responsive copies carry the same isolated financial text.
      expect(amounts).toHaveLength(2);
      amounts.forEach((amount) => {
        const run = amount.closest("bdi");
        expect(run).toHaveAttribute("dir", "ltr");
        expect(run?.textContent).toBe(text);
      });
    }
    const link = screen.getByRole("link", { name: account });
    expect(link.closest("bdi")).toBeNull();
    expect(link.closest("[dir]")).toHaveAttribute("dir", "rtl");
    for (const row of screen.getAllByRole("listitem")) {
      expect(row).not.toHaveAttribute("dir", "ltr");
    }
    await user.click(link);
    await screen.findByRole("heading", { name: "Account details" });
    expect(decodeURIComponent(router.state.location.pathname)).toBe(
      `/ledger/open_ledger/crypto-example/account/${account}`,
    );
  });

  it("retains the cost-only disposal beside quantity and its actual account navigation", async () => {
    const { user, router } = await setup([bitcoinDisposal]);
    const cost = "Cost: 64,504.60 USD (Aug 17, 2026)";
    expectNarrowDetail(cost);
    expectDesktopDetail(cost);
    expect(screen.queryByText(/^Price:/)).not.toBeInTheDocument();
    expect(screen.getAllByText("-0.20 BTC", { exact: true })).toHaveLength(2);
    const link = screen.getByRole("link", { name: bitcoinDisposal.account });
    const target = `/ledger/open_ledger/crypto-example/account/${bitcoinDisposal.account}`;
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toBe(target);
    await user.click(link);
    await screen.findByRole("heading", { name: "Account details" });
    expect(decodeURIComponent(router.state.location.pathname)).toBe(target);
    await act(async () => {
      router.history.back();
      await router.load();
    });
    await waitFor(() => expectNarrowDetail(cost));
    expect(
      screen.getByRole("link", { name: bitcoinDisposal.account }),
    ).toBeInTheDocument();
  });

  it.each([
    ["en", en, "148.59", "145.72", "Mar 19, 2017"],
    ["de", de, "148,59", "145,72", "19.03.2017"],
  ] as const)(
    "labels both cost and price distinctly in actual %s translations",
    async (language, labels, costNumber, priceNumber, date) => {
      await setup([veaDisposal], language, { ledgerName: "example" });
      const costText = `${labels["journal.postingCost"].message}: ${costNumber} USD (${date})`;
      const priceText = `${labels["journal.price"].message}: ${priceNumber} USD`;
      const cost = expectNarrowDetail(costText);
      const price = expectNarrowDetail(priceText);
      expect(cost).not.toBe(price);
      const row = screen.getByRole("listitem");
      expect(row).toContainElement(cost);
      expect(row).toContainElement(price);
      expect(
        within(row).getByRole("link", { name: veaDisposal.account }),
      ).toBeInTheDocument();
      expect(screen.getAllByText("-4 VEA", { exact: true })).toHaveLength(2);
      expectDesktopDetail(costText);
      expectDesktopDetail(priceText);
    },
  );

  it("keeps absent and null fields absent and renders a plain account without ledger context", async () => {
    await setup(
      [
        {
          account: "Assets:Cash:USD",
          units: { number: "12.00", currency: "USD" },
        },
        {
          account: "Expenses:Fees",
          units: { number: "0.0040", currency: "USD" },
          cost: null,
          price: null,
        },
      ],
      "en",
      { ledgerOwner: undefined, ledgerName: undefined },
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(
      screen.getByText("Assets:Cash:USD", { exact: true }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^(Cost|Price):/)).not.toBeInTheDocument();
    expect(screen.getAllByText("12.00 USD", { exact: true })).toHaveLength(2);
    expect(screen.getAllByText("0.0040 USD", { exact: true })).toHaveLength(2);
  });

  it("retains zero-valued cost and price objects, decimal precision, signs and posting flags", async () => {
    await setup([
      {
        account: "Assets:Crypto:Wallet:BTC",
        units: { number: "-0.00020000", currency: "BTC" },
        cost: {
          number: "0.00000000",
          currency: "USD",
          date: "2026-08-17",
          label: null,
        },
        price: { number: "0.000000000000", currency: "USD" },
        flag: "!",
      },
    ]);
    expectNarrowDetail("Cost: 0.00000000 USD (Aug 17, 2026)");
    expectNarrowDetail("Price: 0.000000000000 USD");
    expectDesktopDetail("Cost: 0.00000000 USD (Aug 17, 2026)");
    expectDesktopDetail("Price: 0.000000000000 USD");
    expect(
      screen.getAllByText("-0.00020000 BTC", { exact: true }),
    ).toHaveLength(2);
    expect(screen.getByText("!", { exact: true })).toBeInTheDocument();
  });

  it.each([true, false])(
    "lists a posting's own metadata under that posting only with Metadata on, never an internal key (compact=%s)",
    async (compact) => {
      // w5/1264: `lot-note: "…"` under a posting was on no Journal row.
      const lot: JournalPosting = {
        account: "Assets:Broker:QAXX",
        units: { number: "10", currency: "QAXX" },
        meta: { "lot-note": "x", __dunder__: "y", reconciled: true },
      };
      const cash: JournalPosting = {
        account: "Assets:Bank:Checking",
        units: { number: "-1000.00", currency: "USD" },
        meta: { filename: "main.bean", lineno: 7 },
        flag: "!",
      };
      const on = await setup([lot, cash], "en", {
        compact,
        showMetadata: true,
      });
      const [lotRow, cashRow] = screen.getAllByRole("listitem");
      const key = within(lotRow!).getByText("lot-note", { exact: true });
      expect(key.nextElementSibling).toHaveTextContent(/^x$/);
      expect(key.parentElement).toHaveTextContent(/^lot-note x$/);
      expect(
        within(lotRow!).getByText("reconciled").parentElement,
      ).toHaveTextContent(/^reconciled true$/);
      expect(screen.queryByText(/__dunder__/)).not.toBeInTheDocument();
      expect(screen.queryByText("y", { exact: true })).not.toBeInTheDocument();
      // Its location is internal, as an entry's is: the row reads as before.
      expect(cashRow).not.toHaveTextContent(/filename|lineno|main\.bean/);
      on.unmount();

      for (const showMetadata of [false, undefined]) {
        const off = await setup([lot, cash], "en", { compact, showMetadata });
        expect(screen.getAllByRole("listitem")).toHaveLength(2);
        expect(screen.queryByText("lot-note")).not.toBeInTheDocument();
        expect(
          screen.queryByText("x", { exact: true }),
        ).not.toBeInTheDocument();
        off.unmount();
      }
    },
  );

  it("withholds all posting details when disabled or when there are no postings", async () => {
    const hidden = await setup([bitcoinDisposal], "en", {
      showPostings: false,
    });
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Cost:/)).not.toBeInTheDocument();
    hidden.unmount();
    await setup([]);
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });
});
