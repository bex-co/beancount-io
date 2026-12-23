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
const CURRENCY_SUFFIX = /\s+((?:\/[0-9'._-]*)?[A-Z][^\s,"]*)$/;
const COST_HEAD = /^([^"]+?)\s+((?:\/[0-9'._-]*)?[A-Z][^\s,"]*)(?=\s*(?:,|$))/;
const date = z.iso.date();
type ReadNumber = (text: string) => string | null;

function readAmount(text: string, readNumber: ReadNumber) {
  const value = text.trim();
  const suffix = CURRENCY_SUFFIX.exec(value);
  const currency = suffix?.[1];
  const number = readNumber(value.slice(0, suffix?.index ?? value.length));
  return number === null || (currency && !isCurrencyToken(currency))
    ? null
    : { number, currency };
}

function readAnnotation(
  text: string,
  readNumber: ReadNumber,
): LedgerAmountInput | null {
  const amount = readAmount(text, readNumber);
  return amount?.currency
    ? { number: amount.number, currency: amount.currency }
    : null;
}

function readCost(
  body: string,
  total: boolean,
  readNumber: ReadNumber,
): Cost | null {
  const value = body.trim();
  if (!value) return total ? null : { kind: "empty" };
  // The currency ends the amount. Commas before it belong to the number.
  const head = COST_HEAD.exec(value);
  if (!head) return null;
  const [, literal, currency] = head;
  const number = readNumber(literal);
  if (number === null || !isCurrencyToken(currency)) return null;
  const annotations = value.slice(head[0].length).trim();
  const remainder = annotations.slice(1);
  const parts = remainder.match(COST_PART) ?? [];
  if (
    annotations &&
    (!parts.length || parts.length > 2 || parts.join(",") !== remainder)
  )
    return null;
  const cost: Cost = { kind: total ? "total" : "unit", number, currency };
  for (const part of parts) {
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

/** Saved postings use Beancount decimal notation by default. */
export function parsePostingAmount(
  text: string,
  readNumber: ReadNumber = parseDecimalNumber,
): PostingAmount | null {
  const match = POSTING.exec(text.trim());
  if (!match) return null;
  const [, units, start, body, end, priceSign, priceText] = match;
  const amount = readAmount(units, readNumber);
  if (!amount || start?.length !== end?.length) return null;
  const cost = start && readCost(body, start.length === 2, readNumber);
  if (start && !cost) return null;
  const price = priceSign && readAnnotation(priceText, readNumber);
  if (priceSign && !price) return null;
  return {
    ...amount,
    ...(cost && { cost }),
    ...(price && (priceSign === "@@" ? { totalPrice: price } : { price })),
  };
}

export function formatPostingAmount(amount: PostingAmount, currency?: string) {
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
  return `${number}${currency ? ` ${currency}` : ""}${costText}${priceText}`;
}
