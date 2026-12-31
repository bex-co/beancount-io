interface Question {
  /** The accounts that had no ledger account when it was asked. */
  accounts: ReadonlySet<string>;
  answer: Promise<unknown>;
}

/** The last question about each bank in this tab, by the bank's id. */
const questions = new Map<string, Question>();

/**
 * Asks for the ledger accounts of a bank's `accounts`, or returns what the
 * same question was answered before. Manage Banks asks when it opens, without
 * a press, and each request counts against the month's AI allowance. So the
 * answer is kept here, where no ledger write or Refresh drops it, and also when
 * it arrives after the reader left (w31-routine/717). A new account is a new
 * question, and one that failed is asked again on the next visit.
 */
export function askAboutBank<T>(
  itemId: string,
  accounts: string[],
  ask: () => Promise<T>,
): Promise<T> {
  const asked = questions.get(itemId);
  if (asked && accounts.every((id) => asked.accounts.has(id)))
    return asked.answer as Promise<T>;

  const answer = ask();
  const question = { accounts: new Set(accounts), answer };
  questions.set(itemId, question);
  answer.catch(() => {
    if (questions.get(itemId) === question) questions.delete(itemId);
  });
  return answer;
}
