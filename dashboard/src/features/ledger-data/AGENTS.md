# Ledger Data Feature

## Purpose

Data views for ledger metadata — accounts, budget, commodities, documents, events, holdings, settings, statistics, and errors.

## Sub-Domain Structure

Each sub-domain is a self-contained directory with `index.tsx`:

| Sub-domain     | Description                                                                               |
| -------------- | ----------------------------------------------------------------------------------------- |
| `accounts/`    | Account list with open/close/delete dialogs, loading state, types                         |
| `budget/`      | Budget display with add/delete dialogs, chart card, history table                         |
| `commodities/` | Simple commodity list                                                                     |
| `documents/`   | Document list                                                                             |
| `events/`      | Event list with loading state                                                             |
| `holdings/`    | Holdings table, statement generation, utility functions                                   |
| `settings/`    | Ledger, collaborator, visibility, and Beancount/Fava/bcio option sections                 |
| `statistics/`  | Three chart components: postings-per-account, entries-count-by-type, account-last-entries |
| `errors/`      | Beancount error display                                                                   |

## Dialog Pattern

Account and budget sub-domains use dialog components for mutations (open/close/delete/add). Each dialog is a separate component file with its own test.

## Holdings Calculations

- **`holdings-statement.ts`** — Computes portfolio value from raw holding data
- **`utils.ts`** — Helper functions for currency formatting and grouping

## Budget Amounts

Budget targets, actuals and variance are the ledger's decimal strings
(`budget/budget-utils.ts`). `calculateBudgetForInterval` sums the
daily-equivalent shares exactly with `sumDecimalFractions` and rounds once to
the card's precision: the currency's minor units or the commodity's digits, or
the recorded digits when those are finer. An exactly met target therefore
compares as met with no tolerance, and a one-unit difference at 2^53 is not
lost. The variance subtracts the decimals exactly. Only chart and progress
geometry use `Number()` (w4/m55).

A budget ends at a close, as in `bea report budget` (w1/469, w1/470).
`budgetEnd` reads the page's `getLedgerAccountDirectives`: the budget's last
day is the latest close among the accounts opened at or under its account,
once all of them are closed. The period holding that day counts its target
through it. A later period has no target, and the headline says the account
closed. From that day on the card offers no Update, as mobile's (w21/624): a
budget dated on or after the close is refused by the hosted writes (w1/468,
w1/471).

## Table Names

Every `<table>` here needs an accessible name, because these pages stack
several tables with identical column headers — seven budget histories, one per
commodity pair, three Statistics tables, two Settings option tables — and an
unnamed table is indistinguishable to anyone navigating by table.

Name it from the visible heading that already identifies it, the same way
`features/reports` labels its hierarchy tables: the owning card or section
mints an id with `useId`, puts it on its title or `h3`, and passes it down as
`ariaLabelledBy` (`<Table aria-labelledby={...}>`). Where the identifying text
lives inside the table's own component and nowhere else, a plain `aria-label`
is fine — commodity histories use their `base/quote` pair that way.

Two things to get right: include whatever distinguishes two otherwise identical
groups (budget histories carry the currency, because a group is keyed by
account _and_ currency), and remember that a component's loading and empty
branches render their own copies of the heading — the id belongs on the heading
that is rendered beside the table, not on the first one in the file.

## Locales

Each localized sub-domain has 15 locale files. Keep its English keys and all supported locale modules in sync.
