/**
 * One answer of the model, whether or not it could be used: the tokens its
 * provider reports, input and output, and the model that gave it.
 */
export type ModelAnswer = {
  tokens: number;
  modelId?: string;
};

export type ParsedTransaction = {
  date: string;
  payee: string;
  description: string;
  amount: number;
  /** Only the receipt extraction schema returns a currency. */
  currency?: string | null;
};

export type AccountRecommendation = {
  sourceAccount: string | null;
  targetAccount: string | null;
  confidence: number;
  reasoning: string;
};

export interface RecentTransactionExample {
  payee: string;
  narration: string;
  account: string;
}

export interface TransactionToCategorize {
  rowIndex: number;
  date: string;
  payee: string;
  description: string;
  amount: number;
}

export interface BankAccountToMap {
  accountId: string;
  accountName: string;
  accountType: string;
  accountSubtype?: string;
  mask?: string;
}

export interface BankAccountMappingSuggestion {
  accountId: string;
  suggestedAccount: string;
  confidence: number;
  reasoning: string;
}
