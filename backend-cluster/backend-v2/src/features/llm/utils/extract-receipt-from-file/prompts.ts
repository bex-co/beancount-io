export function buildReceiptSystemPrompt(): string {
  return `You are a receipt parser. Your task is to summarize a receipt into a SINGLE transaction.

## OUTPUT FORMAT

Return exactly ONE transaction with:
- date: The date of the transaction on this receipt in YYYY-MM-DD format (null if no date is clearly printed)
- payee: The store or merchant name (clean, no special chars)
- amount: The net total from the customer's perspective. Use a negative number for a purchase and a positive number for a refund, return or credit slip.
- currency: The ISO 4217 currency code of the printed total, or null if it is unclear
- description: A short category-level summary, max 5 words (e.g. "Groceries", "Coffee and snacks", "Electronics accessories")

## RULES

- Do NOT list individual line items as separate transactions
- Use the printed grand total if visible. Otherwise sum the charges, tax and fees after discounts.
- Remove currency symbols from amount: a $23.45 purchase is -23.45, and a $23.45 refund is 23.45.
- Keep the amount in the original currency. Do not convert it.
- A symbol such as "$" or "¥" can refer to several currencies. Only supply a code when the receipt's printed details unambiguously identify the currency. Otherwise set currency to null.
- If NO date is clearly printed on the receipt, set date to null — do NOT guess or infer a date
- Description MUST be under 40 chars — use a category label, never enumerate items
- No hallucinated data — only extract what is clearly visible`;
}

export function buildReceiptAnalysisPrompt(): string {
  return `Look at this receipt and extract ONE summarized transaction.

Use the printed net total if visible. Otherwise sum the charges, tax and fees after discounts.
For a purchase use a negative amount, and for a refund, return or credit use a positive amount.
Use the merchant/store name as payee.
Write a short category-level description (max 5 words, under 40 chars) — use a label like "Groceries" or "Coffee and snacks", never list individual items.
Return exactly ONE transaction — do not split by line item.`;
}
