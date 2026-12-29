import { categorizeTransactions } from "../categorize-transactions";
import { recommendAccounts } from "../recommend-accounts";
import { suggestAccountMapping } from "../suggest-account-mapping";
import { MAX_SUGGEST_TRANSACTIONS } from "../suggest-categories-cap";
import type { LLMClient } from "../llm-client";

/** A 500-row reply, at about 40 tokens a row. */
const FULL_BATCH_REPLY_TOKENS = 20_000;

/** Runs one call and returns the output cap it asked the model for. */
async function capOf(call: (client: LLMClient) => Promise<unknown>) {
  const generate = jest.fn().mockResolvedValue({
    output: null,
    usage: { inputTokens: 1, outputTokens: 1 },
    response: { modelId: "fixture" },
  });
  await call({ generate } as unknown as LLMClient);
  expect(generate).toHaveBeenCalledTimes(1);
  return generate.mock.calls[0][0].maxOutputTokens as number;
}

const categorize = (rows: number) =>
  capOf((client) =>
    categorizeTransactions(client, {
      transactions: Array.from({ length: rows }, (_, rowIndex) => ({
        rowIndex,
        date: "2026-08-01",
        payee: "Cafe",
        description: "Lunch",
        amount: -12,
      })),
      existingAccounts: ["Expenses:Dining"],
    }),
  );

describe("the output cap a suggestion call sends", () => {
  it("fits a full batch of categories, with room to think, and shrinks with the batch", async () => {
    const full = await categorize(MAX_SUGGEST_TRANSACTIONS);
    expect(full).toBeGreaterThan(2 * FULL_BATCH_REPLY_TOKENS);
    expect(full).toBeLessThan(50_000);
    expect(await categorize(1)).toBeLessThan(FULL_BATCH_REPLY_TOKENS);
  });

  it("bounds a receipt's account recommendation", async () => {
    const cap = await capOf((client) =>
      recommendAccounts(
        client,
        { date: "2026-08-01", payee: "Cafe", description: "", amount: -12 },
        ["Assets:Cash", "Expenses:Dining"],
      ),
    );
    expect(cap).toBeGreaterThan(0);
    expect(cap).toBeLessThan(FULL_BATCH_REPLY_TOKENS);
  });

  it("bounds a bank's account mapping by its accounts", async () => {
    const map = (accounts: number) =>
      capOf((client) =>
        suggestAccountMapping(client, {
          institutionName: "Bank",
          accounts: Array.from({ length: accounts }, (_, i) => ({
            accountId: `pacc_${i}`,
            accountName: "Checking",
            accountType: "depository",
          })),
          existingAccounts: ["Assets:Cash"],
        }),
      );
    const [one, ten] = [await map(1), await map(10)];
    expect(one).toBeGreaterThan(0);
    expect(ten).toBeGreaterThan(one);
    expect(ten).toBeLessThan(FULL_BATCH_REPLY_TOKENS);
  });
});
