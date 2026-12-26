/**
 * A lot-booking error the ledger already has, on the live engine through the
 * real projection and the write gate's diff (w31-routine/115). A sale whose buys are
 * missing fails to book, and the engine's error quotes the lots the account
 * holds: "requested 10, available 5" on a FIFO account, "2 lots match" on a
 * STRICT one. Importing one of the missing buys, dated before the sale, moves
 * that figure, and the error the ledger already had read as new: the preview
 * answered `valid: false` and every partial batch was refused. The same
 * diff now matches it, while a changed requested amount and a second failing
 * sale still count as new.
 *
 * An error about a sale's cost quotes one that earlier purchases set, in words
 * of its own for each plugin and booking method (w23-routine/546). Those words
 * are the engine's, so they are read from it here: an upgrade that changes
 * them would make each known error read as new again.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";

const txn = (date: string, narration: string, ...postings: string[]) =>
  [`${date} * "${narration}"`, ...postings.map((p) => `  ${p}`), ""].join(
    "\n",
  );

const SELL_A = (units: number) =>
  txn(
    "2026-03-01",
    "sell-a",
    `Assets:Broker  -${units} HOOL {10.00 USD}`,
    `Assets:Cash  ${units * 10}.00 USD`,
  );

const MAIN = [
  '2026-01-01 open Assets:Broker "FIFO"',
  '2026-01-01 open Assets:Strict "STRICT"',
  "2026-01-01 open Assets:Cash",
  "",
  txn(
    "2026-02-01",
    "buy-a",
    "Assets:Broker  5 HOOL {10.00 USD}",
    "Assets:Cash  -50.00 USD",
  ),
  txn(
    "2026-02-01",
    "buy-s1",
    "Assets:Strict  5 HOOL {10.00 USD}",
    "Assets:Cash  -50.00 USD",
  ),
  txn(
    "2026-02-02",
    "buy-s2",
    "Assets:Strict  5 HOOL {11.00 USD}",
    "Assets:Cash  -55.00 USD",
  ),
  SELL_A(10),
  txn(
    "2026-03-01",
    "sell-s",
    "Assets:Strict  -3 HOOL {}",
    "Assets:Cash  30.00 USD",
  ),
].join("\n");

const BUY_B = (units: number) =>
  txn(
    "2026-02-15",
    "buy-b",
    `Assets:Broker  ${units} HOOL {10.00 USD}`,
    `Assets:Cash  -${units * 10}.00 USD`,
  );
const BUY_S3 = txn(
  "2026-02-15",
  "buy-s3",
  "Assets:Strict  1 HOOL {12.00 USD}",
  "Assets:Cash  -12.00 USD",
);

function fail(message: string): never {
  throw new Error(`known lot errors: ${message}`);
}

const PUT = "ACME260619P00150000";

/** An account per booking method or plugin, and a sale each refuses. */
const COST_OPENS = [
  ...["check_average_cost", "sellgains"].map(
    (name) => `plugin "beancount.plugins.${name}"`,
  ),
  ...["check_option_expiry", "check_option_assignment"].map(
    (name) => `plugin "${name}"`,
  ),
  '2026-01-01 open Assets:None "NONE"',
  '2026-01-01 open Assets:Pool "AVERAGE"',
  '2026-01-01 open Assets:Merge "STRICT"',
  '2026-01-01 open Assets:Fifo "FIFO"',
  '2026-01-01 open Assets:Options "FIFO"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Expenses:Fee",
  "2026-01-01 open Income:Gains",
  "",
].join("\n");

const COST_ACCOUNTS = ["None", "Pool", "Merge", "Fifo"] as const;
const costBuys = (date: string, units: number, cost: number) =>
  [
    ...COST_ACCOUNTS.map((account) =>
      txn(
        date,
        `buy-${account}`,
        `Assets:${account}  ${units} HOOL {${cost} USD}`,
        "Assets:Cash",
      ),
    ),
    txn(
      date,
      "write-puts",
      `Assets:Options  -${units} ${PUT} {${cost} USD}`,
      "Assets:Cash",
    ),
  ].join("\n");

const wrongSale = (narration: string, cost: string, account: string) =>
  txn(
    "2026-05-01",
    narration,
    `Assets:${account}  -5 HOOL ${cost}`,
    "Assets:Cash",
  );
const COST_SALES = [
  wrongSale("average", "{20 USD}", "None"),
  wrongSale("pool-unit", "{20 USD}", "Pool"),
  wrongSale("pool-total", "{{100 USD}}", "Pool"),
  wrongSale("merge-unit", "{20 USD, *}", "Merge"),
  wrongSale("merge-total", "{{100 USD, *}}", "Merge"),
  txn(
    "2026-05-01",
    "proceeds",
    "Assets:Fifo  -5 HOOL {} @ 25 USD",
    "Assets:Cash  60 USD",
    "Income:Gains  -10 USD",
    "Expenses:Fee",
  ),
  txn(
    "2026-05-02",
    "swap-cost",
    "Assets:Fifo  -5 HOOL {}",
    "Assets:Cash  900 USD",
    "Assets:None  5 BOND {}",
  ),
  txn(
    "2026-05-02",
    "swap-price",
    "Assets:Fifo  -5 HOOL {}",
    "Assets:Cash  900 USD",
    "Income:Gains  5 EUR @ USD",
  ),
  txn(
    "2026-06-19",
    "assigned",
    `Assets:Options  1 ${PUT} {}`,
    "Assets:Fifo  100 ACME {150 USD}",
    "Assets:Cash  -15000 USD",
    "Income:Gains",
  ),
  txn("2026-07-01", "later", "Assets:Cash  1 USD", "Income:Gains"),
].join("\n");

/** What each error above says of the entries before it, and after one more. */
const COST_FIGURES = [
  ["(20 vs. 10)", "(20 vs. 11)"],
  ["pool of HOOL costs 10 USD", "pool of HOOL costs 11 USD"],
  ["cost 50 USD at the pool's", "cost 55 USD at the pool's"],
  ["merged pool costs 10 USD", "merged pool costs 11 USD"],
  ["cost 50 USD at the merged", "cost 55 USD at the merged"],
  ["(125 USD) vs. (60 USD)", "(125 USD) vs. (70 USD)"],
  ["is negative (-170 per unit)", "is negative (-168 per unit)"],
  ["have to be -170 USD", "have to be -168 USD"],
  ["but -9 contract(s) remain", "but -19 contract(s) remain"],
  ["premium 10.00)", "premium 12.00)"],
] as const;

/** Each of those errors stays known when an earlier purchase moves its figure. */
async function verifyKnownCostErrors(): Promise<void> {
  const main = [COST_OPENS, costBuys("2026-02-01", 10, 10), COST_SALES].join(
    "\n",
  );
  const { factory } = committingRepo({ "main.bean": main });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/costs", userId: undefined };
  const baseline = await service.getErrors(params);
  const project = async (text: string) => {
    const content = Buffer.from(text).toString("base64");
    const after = await service.checkProjectedErrors({
      ...params,
      overlays: [{ path: "main.bean", content }],
    });
    return {
      after,
      ...(await projectNewLedgerErrors(after, async () => baseline)),
    };
  };
  const list = (errors: readonly { message: string }[]) =>
    JSON.stringify(errors.map(({ message }) => message));
  const says = (errors: readonly { message: string }[], figure: string) =>
    errors.filter(({ message }) => message.includes(figure)).length;

  const bought = await project(`${main}\n${costBuys("2026-01-15", 10, 12)}`);
  for (const [before, after] of COST_FIGURES) {
    if (says(baseline, before) !== 1) fail(`no "${before}": ${list(baseline)}`);
    if (says(bought.after, after) !== 1) {
      fail(`no "${after}" after a purchase: ${list(bought.after)}`);
    }
  }
  if (bought.newErrors.length > 0) {
    fail(`a purchase makes a known error new: ${list(bought.newErrors)}`);
  }
  const second = await project(
    `${main}\n${wrongSale("again", "{25 USD}", "None")}`,
  );
  if (second.newErrors.length !== 1 || !says(second.newErrors, "(25 vs. ")) {
    fail(`a second sale at a wrong cost: ${list(second.newErrors)}`);
  }
  console.log(
    `✓ a purchase dated before ${COST_FIGURES.length} entries whose errors quote a cost it moves leaves each known, and a second wrong sale is new (w23-routine/546)`,
  );
}

export async function verifyKnownLotErrors(): Promise<void> {
  const { factory } = committingRepo({ "main.bean": MAIN });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/lots", userId: undefined };
  const baseline = await service.getErrors(params);
  const messages = (errors: readonly { message: string }[]) =>
    errors.map((error) => error.message);
  if (
    baseline.length !== 2 ||
    !baseline[0]?.message.includes("requested 10, available 5") ||
    !baseline[1]?.message.includes("2 lots match in Assets:Strict")
  ) {
    fail(`the fixture fails to book as expected: ${JSON.stringify(messages(baseline))}`);
  }
  const project = async (text: string) => {
    const after = await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(text).toString("base64"),
        },
      ],
    });
    return {
      after: messages(after),
      ...(await projectNewLedgerErrors(after, async () => baseline)),
    };
  };

  const partial = await project(`${MAIN}\n${BUY_B(2)}\n${BUY_S3}`);
  if (
    !partial.after.some((m) => m.includes("requested 10, available 7")) ||
    !partial.after.some((m) => m.includes("3 lots match in Assets:Strict"))
  ) {
    fail(`a partial buy no longer moves the figures: ${JSON.stringify(partial.after)}`);
  }
  if (partial.newErrors.length > 0 || partial.errorsAfter !== 2) {
    fail(`a partial buy reads as new: ${JSON.stringify(messages(partial.newErrors))}`);
  }
  const complete = await project(`${MAIN}\n${BUY_B(5)}`);
  if (complete.newErrors.length > 0 || complete.errorsAfter !== 1) {
    fail(`a buy that covers the sale: ${JSON.stringify(complete.after)}`);
  }
  console.log(
    "✓ a buy dated before a sale that fails to book keeps its error known: available and lot count are not new (w31-routine/115)",
  );

  const larger = await project(MAIN.replace(SELL_A(10), SELL_A(12)));
  if (
    larger.newErrors.length !== 1 ||
    !larger.newErrors[0]?.message.includes("requested 12, available 5")
  ) {
    fail(`a larger sale: ${JSON.stringify(messages(larger.newErrors))}`);
  }
  const second = await project(
    `${MAIN}\n${txn("2026-03-02", "sell-a2", "Assets:Broker  -10 HOOL {10.00 USD}", "Assets:Cash  100.00 USD")}`,
  );
  if (second.newErrors.length !== 1) {
    fail(`a second failing sale: ${JSON.stringify(messages(second.newErrors))}`);
  }
  console.log(
    "✓ a changed requested amount and a second failing sale still count as new (w31-routine/115)",
  );

  await verifyKnownCostErrors();
}
