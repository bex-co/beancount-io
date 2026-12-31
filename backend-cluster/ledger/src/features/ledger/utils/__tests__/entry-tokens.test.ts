import fs from "fs";
import path from "path";
import { BadUserInputError } from "@/shared/errors";
import {
  assertDashedEntryDate,
  assertEntryTokens,
  assertNoControlCharacters,
  assertNoNewControlCharacters,
  assertSingleEntryText,
  isSingleDirective,
} from "@/features/ledger/utils/entry-tokens";
import { scaled } from "@/foundation/rustledger/__tests__/growth";

const txn = (item: Record<string, unknown>) => ({ type: "transaction", item });

describe("assertEntryTokens", () => {
  it.each([
    "Assets:Cash",
    "Assets:Bank:Checking-2",
    "Assets:Café",
    "Assets:Bank:Épargne",
    "Assets:Bank:Café",
    "Assets:Bank:日本",
    "Assets:Bank:ǅ",
    "Épargne:Bank",
    // w31-routine/252: a non-Latin name loads one part below the first, or after a
    // capital or a digit in the first, as stock Beancount reads it.
    "Expenses:Food:食物",
    "Expenses:Ölkosten",
    "Expenses:Еда",
    "Expenses:1食物",
    "Expenses:F食物",
    "Liabilities:CreditCard:2026",
    "Assets:Bank:1",
    "Assets:Bank:A١",
    "Assets:Bank:Foo—Bar",
    // w21/649: ZWNJ and ZWJ, as Persian and Indic words carry them.
    "Assets:Bank:خانه\u200cها",
    "Assets:Bank:क्\u200dष",
  ])("accepts account %p", (account) => {
    expect(() =>
      assertEntryTokens([
        { type: "close", item: { date: "2026-01-01", account } },
      ]),
    ).not.toThrow();
  });

  it.each([
    "Assets",
    "assets:Cash",
    "Assets:Cash Box",
    "Assets:Cash\u00a0Box",
    "Assets:Cash\u2028x",
    "Assets:Ca;sh",
    'Assets:Ca"sh',
    // Other format characters stay refused (w21/649): ZWSP, LRM, word joiner.
    "Assets:Bank:خانه\u200bها",
    "Assets:Bank:خانه\u200eها",
    "Assets:Bank:خانه\u2060ها",
    // w31-routine/082: non-ASCII characters no new name starts a part with
    // (Ll, Sc, So, Pd, Ps, Cf ZWNJ/ZWJ at start, Lm, Nl, No, Mn, non-ASCII Nd).
    "Assets:Bank:épargne",
    "Assets:épargne",
    "épargne:Bank",
    "Assets:Bank:€",
    "Assets:Bank:😀",
    "Assets:Bank:—",
    "Assets:Bank:「Foo」",
    "Assets:Bank:\u200cFoo",
    "Assets:Bank:\u200dFoo",
    "Assets:Bank:ʰ",
    "Assets:Bank:Ⅱ",
    "Assets:Bank:²",
    "Assets:Bank:\u0301Foo",
    "Assets:Bank:١",
    "Assets:١",
    "1Assets:Bank",
    "١:Bank",
    "€:Bank",
    "😀:Bank",
  ])("refuses to open %p", (account) => {
    const call = () =>
      assertEntryTokens([
        { type: "open", item: { date: "2026-11-24", account } },
      ]);
    expect(call).toThrow(BadUserInputError);
    expect(call).toThrow(
      `entry 0: account ${JSON.stringify(account)} is not a valid account`,
    );
  });

  const opening = (account: string) => ({
    type: "open",
    item: { date: "2026-11-24", account },
  });
  /** A row for each other field an account stands in, with that field's name. */
  const naming = (account: string) =>
    [
      [
        txn({ postings: [{ account: "Assets:Cash" }, { account }] }),
        "postings[1].account",
      ],
      ...["close", "balance", "note", "document", "pad"].map(
        (type) => [{ type, item: { account } }, "account"] as const,
      ),
      [
        {
          type: "pad",
          item: { account: "Assets:Cash", sourceAccount: account },
        },
        "sourceAccount",
      ],
      ...(["budget", "target"] as const).map(
        (type) =>
          [
            {
              type: "custom",
              item: { type, values: [{ kind: "account", value: account }] },
            },
            type === "budget" ? "account" : "values[0].value",
          ] as const,
      ),
    ] as const;
  const refusal = (field: string, account: string, why: string) =>
    new BadUserInputError(
      `entry 0: ${field} ${JSON.stringify(account)} is not a valid account: stock Beancount reports it as an invalid account name, ${why}`,
      field,
    );

  // w31-routine/252: no option can name these roots, so the ledger can open no
  // account under one. The write refuses it up front, on every field an
  // account stands in, saying why.
  it.each(["资产:现金", "ǅ:Bank", "Assets\u200cX:Bank"])(
    "refuses %p for its root in every field",
    (account) => {
      for (const [row, field] of [
        [opening(account), "account"] as const,
        ...naming(account),
      ])
        expect(() => assertEntryTokens([row])).toThrow(
          refusal(
            field,
            account,
            "since a root is an uppercase letter followed by letters, digits or hyphens",
          ),
        );
    },
  );

  // w23-routine/581: the ledger loads these with no error once a file opens
  // them, so an entry may name one. Stock Beancount refuses the name, and a
  // user may move there, so no `open` is written for it. The app and the
  // dashboard match the refusal's text.
  it.each([
    "Expenses:食物",
    "Expenses:식비",
    "Expenses:אוכל",
    "Expenses:ǅx",
    "Assets:日本:Bank",
  ])("refuses to open %p and takes it in every other field", (account) => {
    expect(() => assertEntryTokens([opening(account)])).toThrow(
      refusal(
        "account",
        account,
        "since the part after the root must start with an uppercase letter or a digit 0–9; a later part may also start with a caseless letter, as in Expenses:Food:食物",
      ),
    );
    for (const [row] of naming(account))
      expect(() => assertEntryTokens([row])).not.toThrow();
    // One batch that opens the account and posts to it is refused for its open.
    const posted = naming(account)[0][0];
    expect(() => assertEntryTokens([opening(account), posted])).toThrow(
      /^entry 0: account /,
    );
    expect(() => assertEntryTokens([posted, opening(account)])).toThrow(
      /^entry 1: account /,
    );
  });

  // The engine reads each of these as written since 0.25 (w6/m14), and so does
  // stock Beancount: a part that starts with another script's digit, and a
  // later part that starts with any non-ASCII character (w23-routine/583).
  // `kept-behaviour.ts` holds the engine to it.
  it.each([
    "Assets:Bank:۱۲۳۴",
    "Assets:Bank:１２",
    "Assets:١٢",
    "Assets:Bank:épargne",
    "Expenses:Food:água:ñoquis",
    "Assets:Qa:Wallet:€x",
    "Assets:Cash:🍕",
    "Assets:Cash:²x",
    "Assets:Bank:Ⅱ",
    "Assets:Bank:ʰ",
    "Assets:Bank:ａ",
    "Assets:Bank:—",
    "Assets:Bank:「Foo」",
    "Assets:Bank:\u0301Foo",
    "Assets:Bank:\u200cFoo",
    "Assets:Bank:\u200dFoo",
    "Expenses:食物:épicerie",
  ])("refuses to open %p and takes it in every other field", (account) => {
    expect(() => assertEntryTokens([opening(account)])).toThrow(
      `entry 0: account ${JSON.stringify(account)} is not a valid account`,
    );
    for (const [row] of naming(account))
      expect(() => assertEntryTokens([row])).not.toThrow();
  });

  // The engine loads no account so spelled, open or not, or it holds a
  // character no write takes.
  it.each([
    "Assets:épargne",
    "Assets:épargne:Bank",
    "Assets:€",
    "Assets:😀",
    "Assets:²x",
    "Assets:\u0301Foo",
    "Assets:\u200cFoo",
    "Expenses:Food:cafe",
    "Expenses:Food:-x",
    "Expenses:Food:_x",
    "Expenses:Food:",
    "Expenses:Food::épicerie",
    "Expenses:Food:épi cerie",
    "Expenses:Food:\u00a0x",
    "Expenses:Food:\u200bx",
    "Expenses:Food:é.x",
  ])("refuses %p in every field", (account) => {
    for (const [row, field] of [
      [opening(account), "account"] as const,
      ...naming(account),
    ])
      expect(() => assertEntryTokens([row])).toThrow(
        `entry 0: ${field} ${JSON.stringify(account)} is not a valid account: `,
      );
  });

  // w31-routine/672: a refused account or metadata key said nothing of why,
  // and no schema carries the rule (w23-routine/033), so an agent that made
  // the name up from a person's words had nowhere to learn it.
  const ACCOUNT_RULE =
    "an account is a root and at least one more part, joined by colons, as in Expenses:Food:Coffee-Shop; it holds no space or control character, and of ASCII only letters, digits and `-`, so no `_`, `&`, `.`, `/`, apostrophe or parenthesis; the root is a capital letter followed by letters, digits or `-`";
  const NAMED_PART_RULE =
    "the part after the root starts with a capital letter, a letter without case or a digit, and a later part with a capital letter A–Z, a digit 0–9 or any non-ASCII character";
  const OPENED_PART_RULE =
    "the part after the root starts with a capital letter or a digit 0–9, and a later part may also start with a letter without case, as in Expenses:Food:食物";
  it.each<[string, string | null]>([
    ["Expenses:Food:Coffee Shop", "Expenses:Food:Coffee-Shop"],
    ["Expenses:Food:Coffee\u00a0Shop", "Expenses:Food:Coffee-Shop"],
    ["Expenses:Food - Drink", "Expenses:Food-Drink"],
    ["Expenses: Food", "Expenses:Food"],
    ["Expenses:Food_Out", "Expenses:Food-Out"],
    ["Expenses:food", "Expenses:Food"],
    ["Expenses:Food:coffee", "Expenses:Food:Coffee"],
    ["expenses:food:coffee shop", "Expenses:Food:Coffee-shop"],
    ["Assets:épargne", "Assets:Épargne"],
    // No spelling is plain, or the plain one is refused too.
    ["Expenses:Food & Drink", null],
    ["Expenses:Joe's", null],
    ["Expenses:Food (Work)", null],
    ["Expenses:food.out", null],
    ["Expenses", null],
    ["Expenses/Food", null],
    ["Expenses::Food", null],
    ["Expenses:Food:", null],
    ["open Assets:Bank", null],
    ["", null],
    // backend-v2 would cut it in the message.
    [`Expenses:${"a".repeat(112)}`, null],
  ])("states the rule a refused account %p breaks", (account, spelling) => {
    const why = (partRule: string) =>
      `${spelling === null ? "" : `write it as "${spelling}"; `}${ACCOUNT_RULE}; ${partRule}`;
    for (const [row, field, partRule] of [
      [opening(account), "account", OPENED_PART_RULE] as const,
      ...naming(account).map(
        ([row, field]) => [row, field, NAMED_PART_RULE] as const,
      ),
    ])
      expect(() => assertEntryTokens([row])).toThrow(
        new BadUserInputError(
          `entry 0: ${field} ${JSON.stringify(account)} is not a valid account: ${why(partRule)}`,
          field,
        ),
      );
    if (spelling === null) return;
    for (const [row] of [[opening(spelling)], ...naming(spelling)] as const)
      expect(() => assertEntryTokens([row])).not.toThrow();
  });

  // An `open` is narrower, so the spelling it offers is one an `open` takes.
  it("offers an open a spelling where any other field takes the name", () => {
    expect(() => assertEntryTokens([opening("Assets:Bank:épargne")])).toThrow(
      `write it as "Assets:Bank:Épargne"; ${ACCOUNT_RULE}; ${OPENED_PART_RULE}`,
    );
    expect(() =>
      assertEntryTokens([opening("Assets:Bank:Épargne")]),
    ).not.toThrow();
  });

  // w21/652: any capital letter, not only P, S, T, C, U, R and M.
  it.each(["*", "!", "txn", "P", "A", "Z"])(
    "accepts transaction flag %p",
    (flag) => {
      expect(() => assertEntryTokens([txn({ flag })])).not.toThrow();
    },
  );

  it.each(["A", "Z", "!"])("accepts posting flag %p", (flag) => {
    expect(() =>
      assertEntryTokens([
        txn({ postings: [{ account: "Assets:Cash", flag }] }),
      ]),
    ).not.toThrow();
  });

  // w21/653: a quoted flag is not Beancount syntax; the entry dropped.
  it.each(["**", "x", "* ", "txn\n", "'X"])(
    "refuses transaction flag %p",
    (flag) => {
      expect(() => assertEntryTokens([txn({ flag })])).toThrow(
        /transaction flag/,
      );
    },
  );

  it.each([
    ["USD", true],
    ["V", true],
    ["BRK.B", true],
    ["usd", false],
    ["US D", false],
    ["USD-", false],
    // w21/651: futures, as both engines read them as written.
    ["/ESZ24", true],
    ["/NQH21_QNEG21C13100", true],
    ["/6.3", false],
    ["/E_", false],
    // A digit before the first capital, as stock and, since 0.25, the
    // engine read it (w6/m14).
    ["/6E", true],
    ["/6JZ26", true],
    ["/6.-E", true],
    ["/6E.B", true],
    ["/6E-", false],
    ["/66", false],
    ["/", false],
    // w31-routine/378: Beancount 3's lexer has no length cap, and neither does the
    // engine; 24 characters was Beancount 2's.
    ["A".repeat(24), true],
    ["A".repeat(25), true],
    ["QA20261205RLONGCURRENCYTOKEN", true],
    ["ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD", true],
    ["/QAESZ26", true],
    [`/${"A".repeat(39)}`, true],
    [`${"A".repeat(39)}-`, false],
    [`/6${"A".repeat(30)}`, true],
  ])("currency %p is accepted: %p", (currency, ok) => {
    const call = () =>
      assertEntryTokens([
        { type: "commodity", item: { date: "2026-01-01", currency } },
      ]);
    if (ok) expect(call).not.toThrow();
    else expect(call).toThrow(/is not a valid currency/);
  });

  // A futures token's run before its first capital overlapped the run after
  // it, so a long one that fails took quadratic time (w6/m14).
  it("refuses a long futures-like currency in linear time", async () => {
    const { ms, limit } = await scaled(40_000, (size) => {
      for (const currency of [
        `/${"A".repeat(size)}a`,
        `/${"A".repeat(size)}-`,
      ]) {
        expect(() =>
          assertEntryTokens([
            { type: "commodity", item: { date: "2026-01-01", currency } },
          ]),
        ).toThrow(/is not a valid currency/);
      }
    });
    expect(ms).toBeLessThan(limit);
  });

  // w31-routine/378: a price, a commodity and a sale in a currency longer than 24
  // characters or a futures contract were refused, though `appendLedgerText`
  // wrote the same directives clean.
  it.each(["QA20261205RLONGCURRENCYTOKEN", "/QAESZ26"])(
    "accepts a price, a commodity, an open and a sale at cost in %p",
    (currency) => {
      expect(() =>
        assertEntryTokens([
          { type: "commodity", item: { date: "2026-08-25", currency } },
          {
            type: "open",
            item: {
              date: "2026-08-25",
              account: "Assets:Broker",
              currencies: [currency, "USD"],
            },
          },
          {
            type: "price",
            item: {
              date: "2026-08-26",
              currency,
              amount: { number: "2.60", currency: "USD" },
            },
          },
          txn({
            date: "2026-08-27",
            postings: [
              {
                account: "Assets:Broker",
                units: { number: "-1", currency },
                cost: { number: "2.00", currency: "USD" },
                price: { number: "2.60", currency: "USD" },
              },
              { account: "Assets:Cash" },
            ],
          }),
          {
            type: "balance",
            item: {
              date: "2026-08-28",
              account: "Assets:Broker",
              amount: { number: "2", currency },
            },
          },
        ]),
      ).not.toThrow();
    },
  );

  // w31-routine/290: a structured write renders each of these fields unquoted into
  // the directive's header, so none may carry a second keyword or date there
  // (`2026-01-01 open open Assets:Bank`, `2026-01-01 2026-01-01 open …`):
  // each is checked as one token before anything is written.
  it.each<[string, Record<string, unknown>, string]>([
    ["open", { date: "2026-01-01 2026-01-01", account: "Assets:Bank" }, "date"],
    ["open", { date: "2026-01-01 open", account: "Assets:Bank" }, "date"],
    ["open", { date: "2026-01-01", account: "open Assets:Bank" }, "account"],
    ["open", { date: "2026-01-01", account: "openAssets:Bank" }, "account"],
    ["close", { date: "2026-01-01", account: "close Assets:Bank" }, "account"],
    [
      "balance",
      { date: "2026-01-01", account: "balance Assets:Bank" },
      "account",
    ],
    ["note", { date: "2026-01-01", account: "note Assets:Bank" }, "account"],
    [
      "pad",
      {
        date: "2026-01-01",
        account: "Assets:Bank",
        sourceAccount: "pad Equity:Open",
      },
      "sourceAccount",
    ],
    [
      "commodity",
      { date: "2026-01-01", currency: "commodity EUR" },
      "currency",
    ],
    ["price", { date: "2026-01-01", currency: "price EUR" }, "currency"],
  ])(
    "refuses a %s whose header would hold a second keyword or date: %j",
    (type, item, field) => {
      expect(() => assertEntryTokens([{ type, item }])).toThrow(
        new RegExp(`^entry 0: ${field} .* is not a valid`, "u"),
      );
    },
  );

  // w21/653: both engines' lexers read tags and links as ASCII only.
  it.each(["trip-2026", "inv/2026.03", "a_b"])(
    "accepts tag and link %p",
    (tag) => {
      expect(() =>
        assertEntryTokens([txn({ tags: [tag], links: [tag] })]),
      ).not.toThrow();
    },
  );

  it.each(["café", "旅行", "a b", "a#b"])("refuses tag and link %p", (tag) => {
    expect(() => assertEntryTokens([txn({ tags: [tag] })])).toThrow(
      `entry 0: tags[0] ${JSON.stringify(tag)} is not a valid tag`,
    );
    expect(() => assertEntryTokens([txn({ links: [tag] })])).toThrow(
      /is not a valid link/,
    );
  });

  // w31-routine/452: the schemas carry no pattern for tags, links or flags
  // (w23-routine/033), so each refusal states the rule after a colon, as the
  // account and metadata-key refusals do, and names the sigil when that is
  // the mistake. The rules are stock Beancount 3.2.3's lexer's.
  const TAG_RULE = "one or more of A–Z, a–z, 0–9, `-`, `_`, `/` and `.`";
  const FLAG_RULE =
    "one character: `*` (cleared), `!` (pending), `&`, `#`, `?`, `%` or a capital letter A–Z";
  it.each<[Record<string, unknown>, string, string]>([
    [
      { tags: ["#trip"] },
      "tags[0]",
      `"#trip" is not a valid tag: drop the leading \`#\`, which the entry writes itself; a tag is ${TAG_RULE}`,
    ],
    ...["business trip", "café", "旅行", "a#b"].map(
      (tag): [Record<string, unknown>, string, string] => [
        { tags: [tag] },
        "tags[0]",
        `${JSON.stringify(tag)} is not a valid tag: a tag is ${TAG_RULE}, written without its \`#\``,
      ],
    ),
    [
      { links: ["inv-1", "^inv-1"] },
      "links[1]",
      `"^inv-1" is not a valid link: drop the leading \`^\`, which the entry writes itself; a link is ${TAG_RULE}`,
    ],
    [
      { links: ["inv 1"] },
      "links[0]",
      `"inv 1" is not a valid link: a link is ${TAG_RULE}, written without its \`^\``,
    ],
    ...["pending", "cleared", "x", "!!", ""].map(
      (flag): [Record<string, unknown>, string, string] => [
        { flag },
        "flag",
        `${JSON.stringify(flag)} is not a valid transaction flag: a transaction flag is \`txn\` (read as \`*\`) or ${FLAG_RULE}`,
      ],
    ),
    ...["!!", "txn", "x"].map(
      (flag): [Record<string, unknown>, string, string] => [
        {
          postings: [{ account: "Assets:Cash", flag }, { account: "Equity:X" }],
        },
        "postings[0].flag",
        `${JSON.stringify(flag)} is not a valid flag: a posting flag is ${FLAG_RULE}`,
      ],
    ),
  ])("states the rule a refused %j breaks", (item, field, refusal) => {
    expect(() => assertEntryTokens([txn({ flag: "*", ...item })])).toThrow(
      new BadUserInputError(`entry 0: ${field} ${refusal}`, field),
    );
  });

  it("names the rule on a document's tags and links too", () => {
    expect(() =>
      assertEntryTokens([
        {
          type: "document",
          item: { account: "Assets:Cash", filename: "a.pdf", tags: ["#q1"] },
        },
      ]),
    ).toThrow(
      'entry 0: tags[0] "#q1" is not a valid tag: drop the leading `#`',
    );
  });

  // Every character and flag the rules name is one the writer takes.
  it.each(["A", "z", "0", "-", "_", "/", ".", "a-b_c/d.e"])(
    "accepts tag and link %p, as the rule names it",
    (tag) => {
      expect(() =>
        assertEntryTokens([txn({ tags: [tag], links: [tag] })]),
      ).not.toThrow();
    },
  );

  it.each(["*", "!", "&", "#", "?", "%", "A", "Z"])(
    "accepts transaction and posting flag %p, as the rule names it",
    (flag) => {
      expect(() =>
        assertEntryTokens([
          txn({ flag, postings: [{ account: "Assets:Cash", flag }] }),
        ]),
      ).not.toThrow();
    },
  );

  // w31-routine/453: a currency or a date refusal stated no rule either, and
  // no schema carries one, so each states its rule after a colon too, and a
  // currency that only lacks capitals is named with them.
  const CURRENCY_RULE =
    "starts with a capital letter A–Z, ends with a capital letter or a digit 0–9, and holds only those, `'`, `.`, `_` and `-`, as in USD or BRK.B; a futures contract starts with `/` and may hold those before its first capital, as in /ESZ24 or /6E";
  const DATE_RULE =
    "YYYY-MM-DD, a four-digit year, a two-digit month and a two-digit day joined by `-`, as in 2026-02-03";
  it.each([
    ["usd", "USD"],
    ["Eur", "EUR"],
    ["brk.b", "BRK.B"],
    ["/esz24", "/ESZ24"],
  ])("names the capitals a refused currency %p lacks", (currency, capitals) => {
    expect(() =>
      assertEntryTokens([
        txn({
          postings: [
            { account: "Assets:Cash", units: { number: "1", currency } },
          ],
        }),
      ]),
    ).toThrow(
      new BadUserInputError(
        `entry 0: postings[0].units.currency ${JSON.stringify(currency)} is not a valid currency: write it in capitals, "${capitals}"; a currency ${CURRENCY_RULE}`,
        "postings[0].units.currency",
      ),
    );
  });

  it.each(["US$", "$", "€", "1USD", "USD-", "US D", "/66", "/", "us d", "ß"])(
    "states the rule a refused currency %p breaks",
    (currency) => {
      expect(() =>
        assertEntryTokens([
          {
            type: "open",
            item: {
              date: "2026-01-01",
              account: "Assets:Cash",
              currencies: [currency],
            },
          },
        ]),
      ).toThrow(
        new BadUserInputError(
          `entry 0: currencies[0] ${JSON.stringify(currency)} is not a valid currency: a currency ${CURRENCY_RULE}`,
          "currencies[0]",
        ),
      );
    },
  );

  it.each([
    "2026-2-30",
    "2026/02/03",
    "26-02-03",
    "20260203",
    "2026-02-03T00:00:00Z",
    "",
  ])("states the form a refused date %p breaks", (date) => {
    expect(() =>
      assertEntryTokens([
        { type: "close", item: { date, account: "Assets:Cash" } },
      ]),
    ).toThrow(
      new BadUserInputError(
        `entry 0: date ${JSON.stringify(date)} is not a valid date: a date is ${DATE_RULE}`,
        "date",
      ),
    );
  });

  // Every currency the rule describes is one the writer takes.
  it.each([
    "V",
    "USD",
    "BRK.B",
    "A'B",
    "A_1",
    "A-2",
    "X9",
    "/ESZ24",
    "/E",
    "/6E",
  ])("accepts currency %p, as the rule names it", (currency) => {
    expect(() =>
      assertEntryTokens([
        { type: "commodity", item: { date: "2026-02-03", currency } },
      ]),
    ).not.toThrow();
  });

  // w21/650 refused `%`, which rustledger read as a comment; the parse now
  // hands the engine a stand-in and reads `%` back (w31-routine/192).
  it("accepts a % posting or transaction flag, as Beancount does", () => {
    expect(() =>
      assertEntryTokens([
        txn({ flag: "%", postings: [{ account: "Assets:Cash", flag: "%" }] }),
      ]),
    ).not.toThrow();
  });

  it("refuses a quoted posting flag", () => {
    expect(() =>
      assertEntryTokens([
        txn({
          postings: [{ account: "Assets:Cash", flag: "'X" }],
        }),
      ]),
    ).toThrow('entry 0: postings[0].flag "\'X" is not a valid flag');
  });

  it("refuses a non-string token rather than rendering it", () => {
    expect(() => assertEntryTokens([txn({ tags: [42] })])).toThrow(
      "entry 0: tags[0] 42 is not a valid tag",
    );
  });

  it("names the custom value that is not an account", () => {
    expect(() =>
      assertEntryTokens([
        {
          type: "custom",
          item: {
            date: "2026-01-01",
            type: "autopay",
            values: [{ kind: "account", value: "Expenses:Food\n2026-01-01 *" }],
          },
        },
      ]),
    ).toThrow(/entry 0: values\[0\]\.value/);
  });

  // w1/217: these went unchecked, and the commit was refused only as a parse
  // error, with a hint offering `allowInvalid` to write the unparseable text.
  it.each([
    ["postings[0].meta.Bad", txn({ postings: [{ meta: { Bad: "x" } }] })],
    [
      "postings[0].cost.currency",
      txn({ postings: [{ cost: { number: "1", currency: "usd" } }] }),
    ],
    [
      "postings[0].totalPrice.currency",
      txn({ postings: [{ totalPrice: { number: "1", currency: "usd" } }] }),
    ],
    [
      "sourceAccount",
      {
        type: "pad",
        item: {
          date: "2026-01-01",
          account: "Assets:Cash",
          sourceAccount: "equity:bad",
        },
      },
    ],
  ])("refuses an invalid %s, naming it", (field, row) => {
    expect(() => assertEntryTokens([row])).toThrow(
      new RegExp(`^entry 0: ${field.replace(/[[\].]/g, "\\$&")} "`),
    );
  });

  it("accepts posting meta, cost, total price and a pad source account", () => {
    expect(() =>
      assertEntryTokens([
        txn({
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "1", currency: "ITOT" },
              cost: { number: "90", currency: "USD" },
              meta: { "lot-id": "a1" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1", currency: "ITOT" },
              totalPrice: { number: "95", currency: "USD" },
            },
          ],
        }),
        {
          type: "pad",
          item: {
            date: "2026-01-01",
            account: "Assets:Cash",
            sourceAccount: "Equity:Opening-Balances",
          },
        },
      ]),
    ).not.toThrow();
  });

  // w1/217: the renderer hides location keys, so these wrote no metadata line
  // and reported success.
  it.each([
    ["meta.filename", txn({ meta: { filename: "receipt.pdf" } })],
    ["meta.lineno", txn({ meta: { lineno: "7" } })],
    [
      "postings[0].meta.filename",
      txn({ postings: [{ meta: { filename: "receipt.pdf" } }] }),
    ],
  ])("refuses the parser's reserved key %s", (field, row) => {
    expect(() => assertEntryTokens([row])).toThrow(
      `entry 0: ${field} "${field.split(".").at(-1)}" is not a valid metadata key: it is reserved by the parser`,
    );
  });

  // w23-routine/237: the lexer's key is `[a-z][A-Za-z0-9_-]+`, so a lone `k:` is an
  // `Invalid token`. It used to pass this guard and fail after the write as an
  // unnamed parse error citing a line of the would-be file; now it is refused
  // up front, by field, with the reason.
  it.each([
    ["meta.k", txn({ meta: { k: "v" } })],
    ["postings[0].meta.k", txn({ postings: [{ meta: { k: "v" } }] })],
    [
      "meta.k",
      {
        type: "open",
        item: { date: "2026-01-01", account: "Assets:Cash", meta: { k: "v" } },
      },
    ],
  ])("refuses the one-character key %s, saying why", (field, row) => {
    expect(() => assertEntryTokens([row])).toThrow(
      `entry 0: ${field} "k" is not a valid metadata key: a metadata key needs at least two characters`,
    );
  });

  it("keeps two-character keys valid", () => {
    expect(() =>
      assertEntryTokens([txn({ meta: { kk: "v", n1: "x", "a-": "y" } })]),
    ).not.toThrow();
  });

  // w31-routine/672: see the account rule above.
  const METADATA_KEY_RULE =
    "a metadata key starts with a lowercase letter a–z, then holds one or more of A–Z, a–z, 0–9, `-` and `_`, as in receipt-id";
  it.each<[string, string | null]>([
    ["Receipt", "receipt"],
    ["RECEIPT", "receipt"],
    ["receipt id", "receipt-id"],
    ["Receipt - ID", "receipt-id"],
    ["Invoice-No", "invoice-no"],
    ["Due_Date", "due_date"],
    ["2fa", null],
    ["order#", null],
    ["invoice.no", null],
    ["été", null],
    // In lowercase these are too short, or the parser's own.
    ["K", null],
    ["Filename", null],
    ["", null],
  ])("states the rule a refused metadata key %p breaks", (key, spelling) => {
    for (const [item, field] of [
      [{ meta: { [key]: "x" } }, `meta.${key}`],
      [{ postings: [{ meta: { [key]: "x" } }] }, `postings[0].meta.${key}`],
    ] as const)
      expect(() => assertEntryTokens([txn(item)])).toThrow(
        new BadUserInputError(
          `entry 0: ${field} ${JSON.stringify(key)} is not a valid metadata key: ${spelling === null ? "" : `write it as "${spelling}"; `}${METADATA_KEY_RULE}`,
          field,
        ),
      );
    if (spelling === null) return;
    expect(() =>
      assertEntryTokens([txn({ meta: { [spelling]: "x" } })]),
    ).not.toThrow();
  });

  // w23-routine/m43: a directive's own metadata keys are held to the same rule.
  it.each([
    ["open", { account: "Assets:Cash" }],
    ["close", { account: "Assets:Cash" }],
    ["commodity", { currency: "AAPL" }],
    ["price", { currency: "AAPL", amount: { number: "1", currency: "USD" } }],
    [
      "balance",
      { account: "Assets:Cash", amount: { number: "1", currency: "USD" } },
    ],
    ["note", { account: "Assets:Cash", comment: "x" }],
    ["event", { type: "location", description: "Paris" }],
    ["document", { account: "Assets:Cash", filename: "a.pdf" }],
    [
      "pad",
      { account: "Assets:Cash", sourceAccount: "Equity:Opening-Balances" },
    ],
  ])("checks the metadata keys of a %s directive", (type, item) => {
    const row = (meta: Record<string, string>) => ({
      type,
      item: { date: "2026-01-01", ...item, meta },
    });
    expect(() => assertEntryTokens([row({ source: "bank" })])).not.toThrow();
    expect(() => assertEntryTokens([row({ filename: "a.pdf" })])).toThrow(
      'entry 0: meta.filename "filename" is not a valid metadata key: it is reserved by the parser',
    );
    expect(() => assertEntryTokens([row({ "bad key": "x" })])).toThrow(
      /meta\.bad key/,
    );
  });

  it("still accepts keys that only start with a reserved name", () => {
    expect(() =>
      assertEntryTokens([txn({ meta: { filenames: "a", "lineno-2": "b" } })]),
    ).not.toThrow();
  });

  // w1/217 addendum: a budget reaches the ledger as `custom "budget"`, so the
  // refusal named `values[0].value`, a path the caller never sent.
  it.each([
    [
      "account",
      [
        { kind: "account", value: "Expenses" },
        { kind: "text", value: "monthly" },
        { kind: "amount", number: "100", currency: "USD" },
      ],
    ],
    [
      "amount.currency",
      [
        { kind: "account", value: "Expenses:Food" },
        { kind: "text", value: "monthly" },
        { kind: "amount", number: "100", currency: "usd" },
      ],
    ],
  ])("names a budget's %s as the caller sent it", (field, values) => {
    expect(() =>
      assertEntryTokens([
        {
          type: "custom",
          item: { date: "2026-01-01", type: "budget", values },
        },
      ]),
    ).toThrow(new RegExp(`^entry 0: ${field.replace(".", "\\.")} "`));
  });
});

describe("isSingleDirective", () => {
  it.each([
    ['2026-01-01 * "a" "b"\n  Assets:Cash  1 USD\n  Equity:X\n\n', true],
    // A string may span lines; its continuation is not a directive.
    ['2026-01-01 * "two\n2026-01-02 lines"\n  Assets:Cash  1 USD\n', true],
    ['2026-01-01 * "esc \\" quote"\n  a: "x ; y"\n', true],
    ['2026-01-01 * "a"\n2026-01-01 note Assets:Cash "x"\n', false],
    ['2026-01-01 * "a"\noption "title" "x"\n', false],
    ["\n\n", false],
  ])("%p is one directive: %p", (text, single) => {
    expect(isSingleDirective(text)).toBe(single);
  });
});

describe("assertSingleEntryText", () => {
  it.each([
    '2026-01-01 * "a"\n  Assets:Cash  1 USD\n  Equity:X',
    '; why\n2026-01-01 * "a"\n  Assets:Cash  1 USD\n  Equity:X\n; after\n',
    '2026-01-01 * "two\nlines"\n  Assets:Cash  1 USD\n  Equity:X',
    "2026-01-01 open Assets:Cash USD",
    // w31-routine/559: valid metadata keys named like configuration/stack
    // keywords and multiline strings containing those words still pass.
    [
      '2026-01-01 * "a"',
      '  option: "val"',
      '  plugin: "val"',
      '  include: "val"',
      '  pushtag: "val"',
      '  poptag: "val"',
      '  pushmeta: "val"',
      '  popmeta: "val"',
      '  option-name: "val"',
      '  plugin_id: "val"',
      '  included: "val"',
      '  ; plugin "beancount.plugins.auto_accounts"',
      "  Assets:Cash  1 USD",
      "  Equity:X",
    ].join("\n"),
    [
      '2026-01-01 * "a" "first line',
      '  option \\"documents\\" \\"qa\\"',
      '  plugin \\"beancount.plugins.auto_accounts\\"',
      '  include \\"other.bean\\"',
      "  pushtag #not-a-tag",
      '  end"',
      "  Assets:Cash  1 USD",
      "  Equity:X",
    ].join("\n"),
    [
      '2026-01-01 * "a"',
      '  note: "first line',
      "  option something",
      "",
      '  plugin something"',
      "  Assets:Cash  1 USD",
      "  Equity:X",
    ].join("\n"),
    // w31-routine/566: strings, comments, tags/links, accounts, metadata dates,
    // cost dates, and custom dates still pass cleanly.
    [
      '2026-01-01 * "option \\"operating_currency\\" \\"EUR\\"" "include \\"x\\"" #option #my-option ^include ; option "a" "b"',
      '  my-option: "val"',
      '  pushmeta_x: "val"',
      "  due: 2026-01-03",
      "  Expenses:Option:Fee    1.00 USD ; pushtag #not-a-tag",
      "  Expenses:Stock-option  1.00 USD",
      "  Assets:Stock  1 AAPL {100 USD, 2026-01-01}",
      '  Assets:Stock  1 AAPL {"first',
      '  second", 2026-01-01}',
      "  Assets:Cash  -202.00 USD",
    ].join("\n"),
    '2026-01-02 custom "budget" Expenses:Food "monthly" 2026-01-03',
    // w31-routine/568: date-glued headers are valid Beancount directives.
    '2026-01-01custom "budget" Expenses:Food "monthly" 100 USD',
    '2026-01-01custom"budget"Expenses:Food"monthly"100USD',
    "2026-01-01open Assets:Cash USD",
    "2026-01-02close Assets:Cash",
  ])("accepts %p", (text) => {
    expect(() => assertSingleEntryText(text, "newContent")).not.toThrow();
  });

  it.each([
    ['plugin "beancount.plugins.auto"', "`plugin` configures the ledger"],
    ["2026-01-01 open A:B\n2026-01-02 open A:C", "newContent holds 2 entries"],
    ["  indented only", "newContent holds no entry"],
    // w21/814: an indented date is named, not called an empty entry.
    ['  2026-01-01 * "a"', "newContent's date line is indented"],
    [
      '\t2026-01-01 * "a"\n\tAssets:Cash  1 USD',
      "newContent's date line is indented",
    ],
    [
      '    2026-01-01 * "a"\n      Assets:Cash  1 USD\n      Equity:X',
      "newContent's date line is indented",
    ],
    ["; only a comment\n", "newContent holds no entry"],
    ["Assets:Cash 1 USD", "newContent must be one dated directive"],
    // w31-routine/110: an indented date the lexer reads is named too, not called an
    // empty entry with advice to delete it.
    ['  2026/08/25 * "a"', "newContent's date line is indented"],
    ['\t2026-8-25 * "a"', "newContent's date line is indented"],
    // w31-routine/559: indented configuration and stack directives execute in
    // the engine and must be refused just like column-0 lines.
    [
      '2026-01-01 * "a"\n  plugin "beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '2026-01-01 * "a"\n  plugin"beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '2026-01-01 * "a"\n  option "documents" "qa-missing-docs"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-01 * "a"\n  option"documents""qa-missing-docs"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-01 * "a"\n\tinclude "other.bean"',
      "`include` configures the ledger",
    ],
    [
      '2026-01-01 * "a"\n  include"other.bean"',
      "`include` configures the ledger",
    ],
    [
      '2026-01-01 * "a"\n\n  plugin "beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '2026-01-01 * "first\n  second"\n  option "documents" "qa-missing-docs"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-01 * "BESTBUY" "Dell 27" Monitor"\n  plugin "beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '  plugin "beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '2026-01-01 * "a"\n  pushtag #leaked',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-01 * "a"\n  pushtag#leaked',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-01 * "a"\n  poptag #leaked',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-01 * "a"\n  pushmeta trip: "Lisbon"',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-01 * "a"\n  popmeta trip:',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-01 * "a"\n\n  pushtag #leaked',
      "newContent must be one dated directive",
    ],
    // w31-routine/566: trailing syntax-recovered statements and dated
    // directives on header lines, indented lines, or after closed multiline
    // strings also execute in stock Beancount and the hosted engine.
    [
      '2026-01-02 * "Cafe" option "operating_currency" "EUR"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe"option"operating_currency""EUR"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-02 open Assets:Cash USD plugin "beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '2026-01-02 * "BESTBUY" "Dell 27" Monitor" option "operating_currency" "EUR"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USD option "operating_currency" "EUR"\n  Assets:Cash  -5.00 USD',
      "`option` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USDoption "operating_currency" "EUR"\n  Assets:Cash  -5.00 USD',
      "`option` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USD plugin "beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe"\n  ref: "x" include "other.bean"',
      "`include` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe"\n  ref: "x"include"other.bean"',
      "`include` configures the ledger",
    ],
    [
      '2026-01-02 * "first\nsecond" option "operating_currency" "EUR"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-02 * "first\n  second" option "operating_currency" "EUR"',
      "`option` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe"\n  note: "first\n  second" plugin "beancount.plugins.auto_accounts"',
      "`plugin` configures the ledger",
    ],
    [
      '2026-01-02 * "Cafe" pushtag #leaked',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "Cafe"pushtag#leaked',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "Cafe" poptag #leaked',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "Cafe"\n  ref: "x" pushmeta kk: "v"',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "Cafe"\n  ref: "x" popmeta kk:',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "Cafe" 2026-01-03 * "Second"',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USD 2026-01-03 * "Second"',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "Cafe"\n  2026-01-03 * "Second"',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-02 * "first\nsecond" 2026-01-03 * "Second"',
      "newContent must be one dated directive",
    ],
    // w31-routine/568: indented date-glued headers report indentation, while
    // non-keyword date-glued words and trailing recoveries stay refused.
    [
      '  2026-01-01custom "budget" Expenses:Food "monthly" 100 USD',
      "newContent's date line is indented",
    ],
    [
      '2026-01-01customs "budget" Expenses:Food "monthly" 100 USD',
      "newContent must be one dated directive",
    ],
    [
      '2026-01-01custom "budget" Expenses:Food "monthly" 100 USD option "title" "x"',
      "`option` configures the ledger",
    ],
  ])("refuses %p", (text, message) => {
    expect(() => assertSingleEntryText(text, "newContent")).toThrow(message);
  });

  // w31-routine/110: the engine serves a slash-dated entry's slice as written
  // (w31-routine/106), so it is one dated directive, not the indentation problem the
  // clients reported it as.
  it.each(["2026/08/25", "2026-8-25", "2026/8/25", "2026-08/25"])(
    "reads %p as a dated directive",
    (date) => {
      expect(() =>
        assertSingleEntryText(
          `${date} * "Slash" "n"\n  Assets:Cash  -1.00 USD\n  Expenses:Food  1.00 USD`,
          "newContent",
        ),
      ).not.toThrow();
    },
  );
});

// w31-routine/110: a date spelled another way the lexer reads was refused as "must be
// one dated directive", with nothing saying the date spelling was the problem.
describe("assertDashedEntryDate", () => {
  it.each([
    ["2026/08/25", "2026-08-25"],
    ["2026-8-25", "2026-08-25"],
    ["2026/8/25", "2026-08-25"],
    ["2026-08/25", "2026-08-25"],
    ["2026/8/5", "2026-08-05"],
  ])("refuses %p, naming the rewrite to %p", (date, dashed) => {
    expect(() =>
      assertDashedEntryDate(
        `; above\n${date} * "Slash" "n"\n  Assets:Cash  -1.00 USD\n  Expenses:Food  1.00 USD`,
        "newContent",
      ),
    ).toThrow(
      new BadUserInputError(
        `newContent dates its entry ${date}; an entry edit takes YYYY-MM-DD: write ${date} as ${dashed}`,
        "newContent",
      ),
    );
  });

  it("carries the field, as every single-entry refusal does", () => {
    let caught: unknown;
    try {
      assertDashedEntryDate(
        '2026/08/29 custom "budget" A:B "monthly" 1 USD',
        "newContent",
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      category: "BAD_USER_INPUT",
      metadata: { field: "newContent" },
    });
  });

  it("refuses non-dashed date-glued headers naming the rewrite (w31-routine/568)", () => {
    expect(() =>
      assertDashedEntryDate(
        '2026/08/29custom "budget" A:B "monthly" 1 USD',
        "newContent",
      ),
    ).toThrow(
      new BadUserInputError(
        "newContent dates its entry 2026/08/29; an entry edit takes YYYY-MM-DD: write 2026/08/29 as 2026-08-29",
        "newContent",
      ),
    );
  });

  it.each([
    '2026-08-25 * "Dashed"\n  Assets:Cash  -1.00 USD\n  Expenses:Food  1.00 USD',
    '2026-08-25 * "Says 2026/08/25"\n  Assets:Cash  -1.00 USD\n  Expenses:Food  1.00 USD',
    "; 2026/08/25 in a comment\n2026-08-25 open Assets:Cash",
  ])("accepts %p", (text) => {
    expect(() => assertDashedEntryDate(text, "newContent")).not.toThrow();
  });
});

// w21/680: a NUL in a payee was committed, and the loader then refused the file.
describe("assertNoControlCharacters", () => {
  it.each(["\u0000", "\u0001", "\u001b", "\u007f", "\u000b"])(
    "refuses %p in a text field, naming it",
    (char) => {
      expect(() =>
        assertNoControlCharacters([txn({ narration: `a${char}b` })]),
      ).toThrow(/entry 0: narration contains the control character U\+/);
    },
  );

  it("finds one in the payee, a metadata value, a key or a nested value", () => {
    expect(() =>
      assertNoControlCharacters([txn({ payee: "x\u0000" })]),
    ).toThrow("entry 0: payee contains");
    expect(() =>
      assertNoControlCharacters([txn({ meta: { receipt: "a\u0000" } })]),
    ).toThrow("entry 0: meta.receipt contains");
    expect(() =>
      assertNoControlCharacters([
        txn({ postings: [{ account: "A:B", comment: "\u0000" }] }),
      ]),
    ).toThrow("entry 0: postings[0].comment contains");
  });

  it("accepts tab, line breaks and ordinary Unicode", () => {
    expect(() =>
      assertNoControlCharacters([
        txn({ narration: "lunch\twith\nthe team\r\n — café 咖啡 ‌" }),
      ]),
    ).not.toThrow();
  });
});

describe("assertSingleEntryText and control characters", () => {
  it("refuses a NUL in an edited slice", () => {
    expect(() =>
      assertSingleEntryText(
        '2026-01-01 * "lun\u0000ch"\n  Assets:Cash  1 USD\n  Equity:X',
        "newContent",
      ),
    ).toThrow("newContent contains the control character U+0000");
  });
});

// w21/816: an entry imported with an ESC could never be edited: its own slice
// came back refused for a character the editor cannot show.
describe("a control character the entry already had", () => {
  const esc = "\u001b";
  const old = `2026-10-20 * "CARD 1234${esc}[0m"\n  Expenses:Food  4.00 USD\n  Assets:Cash`;
  const edited = `${old.split("\n")[0]}\n  note: "lunch"\n${old.split("\n").slice(1).join("\n")}`;

  it("is kept through a metadata-only edit", () => {
    expect(() =>
      assertNoNewControlCharacters(edited, "newContent", old),
    ).not.toThrow();
    expect(() =>
      assertSingleEntryText(edited, "newContent", { controls: false }),
    ).not.toThrow();
  });

  it("does not let in a new one", () => {
    expect(() =>
      assertNoNewControlCharacters(`${edited}\u0000`, "newContent", old),
    ).toThrow("newContent contains the control character U+0000");
    expect(() => assertNoNewControlCharacters(edited, "newContent")).toThrow(
      "newContent contains the control character U+001B",
    );
    expect(() => assertSingleEntryText(edited, "newContent")).toThrow("U+001B");
  });

  it("is checked against the entry the update replaces", () => {
    const service = fs
      .readFileSync(
        path.join(
          __dirname,
          "..",
          "..",
          "service",
          "ledger-journal-service.ts",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    const update = service.slice(service.indexOf("asyncupdateSourceSlice("));
    const early = update.indexOf(
      'assertSingleEntryText(newContent,"newContent",{controls:false});',
    );
    const later = update.indexOf(
      'assertNoNewControlCharacters(newContent,"newContent",found.slice);',
    );
    expect([early === -1, later === -1, early < later]).toEqual([
      false,
      false,
      true,
    ]);
  });
});
