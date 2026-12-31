import { PlaidAccountPostgresModel } from "../postgres-impl";

describe("PlaidAccountPostgresModel.create", () => {
  it.each([
    ["stores the bank's currency", "CAD"],
    // Drizzle writes DEFAULT for an undefined value, which is `USD`.
    ["leaves an unknown currency to the column's default", undefined],
  ])("%s", async (_case, currency) => {
    const values = jest.fn((row: Record<string, unknown>) => ({
      returning: async () => [row],
    }));

    await new PlaidAccountPostgresModel().create(
      { insert: () => ({ values }) } as never,
      {
        plaidItemId: "pitm_1",
        accountId: "chequing",
        accountName: "Everyday Chequing",
        accountType: "depository",
        currency,
      },
    );

    expect(values.mock.calls[0][0].currency).toBe(currency);
  });
});
