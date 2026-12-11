import { z } from "zod";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { beancountString } from "@/common/lib/beancount/quoted-string";
import { parseDecimalNumber } from "@/common/lib/beancount/decimal-number";
import type { LedgerAmountInput, LedgerCostInput } from "@/graphql/definitions";

type Cost = { kind: "empty" } | ({ kind: "unit" | "total" } & LedgerCostInput);

export type PostingAmount = {
  number: string;
  currency?: string;
  cost?: Cost;
  price?: LedgerAmountInput;
  totalPrice?: LedgerAmountInput;
};

// Quoted labels can contain commas, braces and @. Only quotes and
// backslashes need escaping when we write a single-line label back.
const POSTING =
  /^([^{}@"\r\n]+?)(?:(\{\{?)((?:[^{}"\\\r\n]|"(?:[^"\\\r\n]|\\["\\])*")*)(\}\}?))?(?:\s*(@@?)\s*([^{}@"\r\n]+))?$/;
const COST_PART = /(?:[^",]|"(?:[^"\\\r\n]|\\["\\])*")+/g;
const QUOTED = /^"(?:[^"\\\r\n]|\\["\\])*"$/;
const date = z.iso.date();

function readAmount(text: string) {
  const parts = text.trim().split(/\s+/);
  const [literal, currency] = parts;
  const number = parseDecimalNumber(literal);
  return number === null ||
    parts.length > 2 ||
    (currency && !isCurrencyToken(currency))
    ? null
    : { number, currency };
}

function readAnnotation(text: string): LedgerAmountInput | null {
  const amount = readAmount(text);
  return amount?.currency
    ? { number: amount.number, currency: amount.currency }
    : null;
}

function readCost(body: string, total: boolean): Cost | null {
  if (!body.trim()) return total ? null : { kind: "empty" };
  const parts = body.match(COST_PART) ?? [];
  if (parts.length > 3 || parts.join(",") !== body) return null;
  const amount = parts[0] && readAnnotation(parts[0]);
  if (!amount) return null;
  const cost: Cost = { kind: total ? "total" : "unit", ...amount };
  for (const part of parts.slice(1)) {
    const value = part.trim();
    if (cost.date === undefined && date.safeParse(value).success) {
      cost.date = value;
    } else if (cost.label === undefined && QUOTED.test(value)) {
      cost.label = value.slice(1, -1).replace(/\\(["\\])/g, "$1");
    } else {
      return null;
    }
  }
  return cost;
}

/** Literal Beancount amounts use a decimal point inside cost and price syntax. */
export function parsePostingAmount(text: string): PostingAmount | null {
  const match = POSTING.exec(text.trim());
  if (!match) return null;
  const [, units, start, body, end, priceSign, priceText] = match;
  const amount = readAmount(units);
  if (!amount || start?.length !== end?.length) return null;
  const cost = start && readCost(body, start.length === 2);
  if (start && !cost) return null;
  const price = priceSign && readAnnotation(priceText);
  if (priceSign && !price) return null;
  return {
    ...amount,
    ...(cost && { cost }),
    ...(price && (priceSign === "@@" ? { totalPrice: price } : { price })),
  };
}

export function formatPostingAmount(amount: PostingAmount, currency: string) {
  const { number, cost, price, totalPrice } = amount;
  let costText = "";
  if (cost?.kind === "empty") costText = " {}";
  else if (cost) {
    const parts = [`${cost.number} ${cost.currency}`];
    if (cost.date) parts.push(cost.date);
    if (cost.label !== undefined && cost.label !== null) {
      parts.push(beancountString(cost.label));
    }
    const body = parts.join(", ");
    costText = cost.kind === "total" ? ` {{${body}}}` : ` {${body}}`;
  }
  const priceText = price
    ? ` @ ${price.number} ${price.currency}`
    : totalPrice
      ? ` @@ ${totalPrice.number} ${totalPrice.currency}`
      : "";
  return `${number} ${currency}${costText}${priceText}`;
}
