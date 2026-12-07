/**
 * A futures currency with a digit after its slash on the live engine through
 * the real services (w31-routine/250). Beancount's lexer reads `/6E` (Euro FX),
 * `/6J` and `/6JZ26` as one currency; rustledger 0.24.0 reads a currency only
 * with a capital right after the slash, so it reads `/6E` as `/`, `6` and
 * `E`: `2 /6E {1.0850 USD}` booked a third of `E`, `price /6E 1.09 USD` read
 * as `price E 6 USD`, `commodity /6E` declared `E` and `1/6JZ26` booked a
 * sixth of `JZ26`, with no error. The parse never hands the engine such a
 * directive and names the currency at each line (`unreadable-currencies.ts`).
 *
 * Stock `bean-check` 3.2.3 reads the ledger below clean, with `/6E` and
 * `/6JZ26` as written; the hosted answer is a refusal, never a misread.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
];

/** The note's repro: the cash leg elided, as stock books it at -2.1700 USD. */
const BUY = [
  '2026-08-30 * "buy /6E"',
  "  Assets:Broker  2 /6E {1.0850 USD}",
  "  Assets:Cash",
  "",
];

const LEDGER = [
  ...OPENS,
  "2026-01-01 open Assets:Margin USD,/6E",
  "2026-01-01 commodity /6E",
  "2026-01-01 commodity /ESZ26",
  "2026-02-01 price /6E 1.09 USD",
  "2026-02-01 price /ESZ26 5000 USD",
  "",
  ...BUY,
  '2026-08-30 * "buy /6JZ26"',
  "  Assets:Broker  1/6JZ26 {0.0067 USD}",
  "  Assets:Cash",
  "",
  '2026-08-30 * "buy /ESZ26"',
  "  Assets:Broker  1 /ESZ26 {10 USD}",
  "  Assets:Cash",
  "",
  "2026-08-31 balance Assets:Broker  2 /6E",
  "",
].join("\n");

/** What each commodity, price, balance and costed posting names, as read. */
const read = (directives: DirectiveJson[]) =>
  directives.flatMap((directive) => {
    switch (directive.type) {
      case "commodity":
        return [`commodity ${directive.currency}`];
      case "open":
        return directive.currencies.length > 0
          ? [`open ${directive.account} ${directive.currencies.join(",")}`]
          : [];
      case "price":
        return [
          `price ${directive.currency} ${directive.amount.number} ${directive.amount.currency}`,
        ];
      case "balance":
        return [
          `balance ${directive.amount.number} ${directive.amount.currency}`,
        ];
      case "transaction":
        return directive.postings
          .filter((posting) => posting.account === "Assets:Broker")
          .map(
            (posting) => `${posting.units?.number} ${posting.units?.currency}`,
          );
      default:
        return [];
    }
  });

const unreadable = (line: number, column: number, currency: string) =>
  `${line}:${column} P0012 Currency "${currency}" cannot be read here yet: the hosted engine needs a capital letter right after "/", not "6"`;

export async function verifyFuturesCurrencies(): Promise<void> {
  // The raw engine still reads `/6E` as a division. Once it reads the
  // currency as written (rustledger 8013f043b9), delete
  // unreadable-currencies.ts and widen entry-tokens.ts's currency rule.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  const rawRead = [
    raw.getErrors().map((error) => error.message),
    read(raw.getDirectives()),
  ];
  raw.free();
  deepStrictEqual(
    rawRead,
    [
      [],
      [
        "open Assets:Margin USD,E",
        "commodity E",
        "commodity /ESZ26",
        "price E 6 USD",
        "price /ESZ26 5000 USD",
        "0.3333333333333333333333333333 E",
        "0.1666666666666666666666666667 JZ26",
        "1 /ESZ26",
        "balance 0.3333333333333333333333333333 E",
      ],
    ],
    "the raw engine reads /6E as written now; delete unreadable-currencies.ts (w31-routine/250)",
  );

  const files = { "main.bean": LEDGER };
  const snapshot = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(
    [
      snapshot.errors.map(
        (error) =>
          `${error.line}:${error.column} ${error.code} ${error.message}`,
      ),
      read(snapshot.directives),
    ],
    [
      [
        unreadable(10, 35, "/6E"),
        unreadable(11, 22, "/6E"),
        unreadable(13, 18, "/6E"),
        unreadable(17, 20, "/6E"),
        unreadable(21, 19, "/6JZ26"),
        unreadable(28, 37, "/6E"),
      ],
      ["commodity /ESZ26", "price /ESZ26 5000 USD", "1 /ESZ26"],
    ],
    "each line that writes /6E or /6JZ26 is reported, naming it, and nothing books E or JZ26 (w31-routine/250)",
  );

  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: "synthetic/futures-currencies",
    userId: undefined,
  };
  const shell = new LedgerShellService(repo, {} as never);
  const rows = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  deepStrictEqual(
    [
      await rows(
        "SELECT account, sum(position) GROUP BY account ORDER BY account",
      ),
      await rows("SELECT currency, amount FROM #prices"),
      await rows("SELECT name FROM #commodities"),
    ],
    [
      [
        ["Assets:Broker", { "/ESZ26": "1" }],
        ["Assets:Cash", { USD: "39.75" }],
        ["Equity:Opening", { USD: "-49.75" }],
      ],
      [["/ESZ26", { USD: "5000" }]],
      [["/ESZ26"]],
    ],
    "BQL books, prices and lists no E or JZ26 (w31-routine/250)",
  );

  // Every write preview and gate diffs this error list: appending the buy
  // adds the refusal, so it previews invalid and is refused unless forced.
  const before = OPENS.join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(`${before}\n${BUY.join("\n")}`).toString(
            "base64",
          ),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map(
        (error) => `${error.source?.lineno} ${error.message}`,
      ),
    ],
    [
      0,
      [
        `${OPENS.length + 2} Currency "/6E" cannot be read here yet: the hosted engine needs a capital letter right after "/", not "6"`,
      ],
    ],
    "appending the buy previews the refusal naming /6E, not a misread (w31-routine/250)",
  );
  console.log(
    "✓ a futures currency with a digit after its slash is reported, not read as a division, in checks, BQL and write previews (w31-routine/250)",
  );
}
