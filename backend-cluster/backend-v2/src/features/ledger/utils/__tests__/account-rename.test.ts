import {
  accountNamesUnder,
  accountTokenOffsets,
  accountsRenamedByCommit,
  equityRoot,
  renameAccountInMessage,
  renameAccountInText,
  renameAccountOptions,
  renamedAccounts,
  revertedAccountRename,
} from "../account-rename";

const FROM = "Assets:Bank:Checking";
const TO = "Assets:Bank:Main";

describe("renameAccountInText (w1/m43)", () => {
  it("renames the account in every directive that names it", () => {
    const source = [
      "2026-01-01 open Assets:Bank:Checking USD",
      '2026-01-02 * "Coffee"',
      "  Expenses:Coffee  3 USD",
      "  Assets:Bank:Checking",
      "2026-01-03 balance Assets:Bank:Checking  100 USD",
      "2026-01-04 pad Assets:Bank:Checking Equity:Opening",
      '2026-01-05 note Assets:Bank:Checking "Called the bank"',
      '2026-01-06 document Assets:Bank:Checking "statements/jan.pdf"',
      '2026-01-07 custom "budget" Assets:Bank:Checking "monthly" 10 USD',
      '2026-01-08 * "Tagged"',
      "  source: Assets:Bank:Checking",
      "  Expenses:Coffee  1 USD",
      "  Assets:Bank:Checking",
      "2026-12-31 close Assets:Bank:Checking",
      "",
    ].join("\n");
    const { text, changes } = renameAccountInText(source, FROM, TO);
    expect(text).not.toContain(FROM);
    expect(changes.map((change) => change.line)).toEqual([
      1, 4, 5, 6, 7, 8, 9, 11, 13, 14,
    ]);
    expect(changes[0]).toEqual({
      line: 1,
      before: "2026-01-01 open Assets:Bank:Checking USD",
      after: "2026-01-01 open Assets:Bank:Main USD",
    });
  });

  it("renames the accounts under it and leaves prefix neighbours alone", () => {
    const source = [
      "2026-01-01 open Assets:Bank:Checking:Joint USD",
      "2026-01-01 open Assets:Bank:CheckingOld USD",
      "2026-01-01 open Assets:Bank:Checking-2 USD",
      "2026-01-01 open Assets:Bank:Checking",
      "2026-01-01 open Other:Assets:Bank:Checking",
    ].join("\n");
    const { text } = renameAccountInText(source, FROM, TO);
    expect(text.split("\n")).toEqual([
      "2026-01-01 open Assets:Bank:Main:Joint USD",
      "2026-01-01 open Assets:Bank:CheckingOld USD",
      "2026-01-01 open Assets:Bank:Checking-2 USD",
      "2026-01-01 open Assets:Bank:Main",
      "2026-01-01 open Other:Assets:Bank:Checking",
    ]);
  });

  it("never touches strings, comments, or org-mode headings", () => {
    const source = [
      "* Assets:Bank:Checking section",
      '2026-01-02 * "Assets:Bank:Checking" "moved \\"Assets:Bank:Checking\\" ; not a comment"',
      '  memo: "Assets:Bank:Checking"',
      "  Assets:Bank:Checking  -3 USD ; was Assets:Bank:Checking",
      "  Expenses:Coffee",
      '2026-01-03 note Assets:Cash "a note that spans',
      'two lines and names Assets:Bank:Checking"',
      'plugin "beancount.plugins.check" "Assets:Bank:Checking"',
    ].join("\n");
    const { text, changes } = renameAccountInText(source, FROM, TO);
    expect(changes).toEqual([
      {
        line: 4,
        before: "  Assets:Bank:Checking  -3 USD ; was Assets:Bank:Checking",
        after: "  Assets:Bank:Main  -3 USD ; was Assets:Bank:Checking",
      },
    ]);
    expect(text.split("\n")[3]).toBe(
      "  Assets:Bank:Main  -3 USD ; was Assets:Bank:Checking",
    );
  });

  // w31-routine/099: Beancount skips a whole line starting with any of `*#:!&?%`,
  // and a `"` on it opens no string, so the scanner must read it as a comment.
  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )(
    "leaves a %s line %s and the narration after it alone, and renames every posting (w31-routine/099)",
    (start, _case, quote) => {
      const source = [
        "2026-08-30 open Assets:Bank:Checking USD",
        `${start} Assets:Bank:Checking is the petty cash box${quote}`,
        '2026-08-30 * "payee" "top-up"',
        "  Expenses:Coffee    1.00 USD",
        "  Assets:Bank:Checking   -1.00 USD",
        `${start} a ruler${quote}`,
        '2026-08-31 * "payee" "paid from Assets:Bank:Checking"',
        "  Expenses:Coffee    1.00 USD",
        "  Assets:Bank:Checking   -1.00 USD",
        "",
      ].join("\n");
      const { text, changes } = renameAccountInText(source, FROM, TO);
      expect(changes.map((change) => change.line)).toEqual([1, 5, 9]);
      const lines = text.split("\n");
      expect(lines[1]).toBe(
        `${start} Assets:Bank:Checking is the petty cash box${quote}`,
      );
      expect(lines[6]).toBe(
        '2026-08-31 * "payee" "paid from Assets:Bank:Checking"',
      );
      expect(lines[8]).toBe("  Assets:Bank:Main   -1.00 USD");
    },
  );

  // w31-routine/266: a `"` Beancount's lexer reads inside an invalid token opens no
  // string, so every posting after it is still an account token.
  it.each([
    ["after a word", '2026-08-30 * "BESTBUY" "Dell 27" Monitor"'],
    ["after $", '2026-08-30 * "Store" $5"'],
    ["in metadata", '2026-08-30 * "Store" "x"\n  memo: "Dell 27" Monitor"'],
    ["in a note", '2026-08-30 note Assets:Cash "bought a 27" monitor"'],
    ["in an option", 'option "title" "Joe"s Books"'],
    ["an even number of them", '2026-08-30 * "Cinema" "Movie "Up" tickets"'],
    [
      "a \\ at a string's line end",
      '2026-08-30 * "Shop" "first line \\\nsecond line"',
    ],
  ])(
    "renames every posting after a stray quote %s (w31-routine/266)",
    (_where, stray) => {
      const source = [
        "2026-08-01 open Assets:Bank:Checking USD",
        stray,
        "  Assets:Bank:Checking   -1.00 USD",
        "  Expenses:Coffee",
        "",
        '2026-08-31 * "payee" "top-up"',
        "  Expenses:Coffee    1.00 USD",
        "  Assets:Bank:Checking   -1.00 USD",
        "",
      ].join("\n");
      const lines = source.split("\n");
      const { text, changes } = renameAccountInText(source, FROM, TO);
      expect(changes.map((change) => change.line)).toEqual(
        lines.flatMap((line, at) => (line.includes(FROM) ? [at + 1] : [])),
      );
      expect(text).toBe(source.replaceAll(FROM, TO));
    },
  );

  // w31-routine/269: stock's lexer reads a column-0 tag line as tokens, so the
  // account in a directive after the tag is one, and a quote before one opens
  // a string that runs to the next `"`: the narration's opening quote closes
  // it, and its closing quote lands inside an invalid token.
  it("reads a tag line as stock does: its directive's account, and the string its quote opens", () => {
    const source = [
      "2026-08-01 open Assets:Bank:Checking USD",
      "#a 2026-08-02 open Assets:Bank:Checking:Sub",
      '#NOTE bought a 27" monitor',
      '2026-08-30 * "Coffee qa"',
      "  Assets:Bank:Checking   -1.00 USD",
      "  Expenses:Coffee",
      "",
      '2026-08-31 * "payee" "paid from Assets:Bank:Checking"',
      "  Expenses:Coffee    1.00 USD",
      "  Assets:Bank:Checking   -1.00 USD",
      "",
    ].join("\n");
    const { text, changes } = renameAccountInText(source, FROM, TO);
    expect(changes.map((change) => change.line)).toEqual([1, 2, 5, 10]);
    expect(text.split("\n")[7]).toBe(
      '2026-08-31 * "payee" "paid from Assets:Bank:Checking"',
    );
  });

  // w31-routine/299: so does a line of text. Its quote opens a string that the next
  // header's first quote closes: an account after the quote is the string's
  // text, and every posting after the header is an account token.
  it.each([
    [
      "a line of text",
      'Returned the 27" monitor, refund to Assets:Bank:Checking',
    ],
    ["a number", '27" monitor, refund to Assets:Bank:Checking'],
    ["an indented line", '  Returned the 27" monitor to Assets:Bank:Checking'],
  ])("reads the string a quote on %s opens as stock does", (_where, line) => {
    const source = [
      "2026-08-01 open Assets:Bank:Checking USD",
      "",
      line,
      "",
      '2026-08-30 * "Bakery" "bread"',
      "  Assets:Bank:Checking   -1.00 USD",
      "  Expenses:Coffee",
      "",
      '2026-08-31 * "payee" "paid from Assets:Bank:Checking"',
      "  Expenses:Coffee    1.00 USD",
      "  Assets:Bank:Checking   -1.00 USD",
      "",
    ].join("\n");
    const { text, changes } = renameAccountInText(source, FROM, TO);
    expect(changes.map((change) => change.line)).toEqual([1, 6, 11]);
    expect(text.split("\n")[2]).toBe(line);
  });

  // w31-routine/301: so does a string in a declaration stock's parser reads past a
  // refused word or an indent: its narration runs to the next header's first
  // quote, so the declaration's own posting is the string's text.
  it.each([
    'old 2026-08-30 * "Cafe" "Latte',
    '// 2026-08-30 * "Cafe" "Latte',
    '  2026-08-30 * "Cafe" "Latte',
  ])("reads the string %j opens as stock does", (line) => {
    const source = [
      "2026-08-01 open Assets:Bank:Checking USD",
      "",
      line,
      "  Assets:Bank:Checking   -4.50 USD",
      "  Expenses:Coffee",
      "",
      '2026-08-30 * "Bakery" "bread"',
      "  Assets:Bank:Checking   -1.00 USD",
      "  Expenses:Coffee",
      "",
      '2026-08-31 * "payee" "paid from Assets:Bank:Checking"',
      "  Expenses:Coffee    1.00 USD",
      "  Assets:Bank:Checking   -1.00 USD",
      "",
    ].join("\n");
    const { text, changes } = renameAccountInText(source, FROM, TO);
    expect(changes.map((change) => change.line)).toEqual([1, 8, 13]);
    expect(text.split("\n")[3]).toBe("  Assets:Bank:Checking   -4.50 USD");
  });

  it.each(["*", "#", ":", "!", "&", "?", "%"])(
    "reads a %s line inside a multiline string as the string's content (w31-routine/099)",
    (start) => {
      const source = [
        '2026-01-03 note Assets:Cash "first line',
        `${start} Assets:Bank:Checking inside the note"`,
        '2026-01-04 * "Coffee"',
        "  Assets:Bank:Checking  -3 USD",
        "  Expenses:Coffee",
      ].join("\n");
      const { changes } = renameAccountInText(source, FROM, TO);
      expect(changes).toEqual([
        {
          line: 4,
          before: "  Assets:Bank:Checking  -3 USD",
          after: "  Assets:Bank:Main  -3 USD",
        },
      ]);
    },
  );

  // w31-routine/100: the engine reads a file past a leading byte-order mark, so a `#`
  // line 1 behind one is still a comment, and the mark is kept.
  it.each([
    ["without a quote", ""],
    ["with an unmatched quote", ' 5"'],
  ])(
    "leaves a first-line # comment %s behind a byte-order mark alone (w31-routine/100)",
    (_case, quote) => {
      const body = [
        `# Assets:Bank:Checking is the petty cash box${quote}`,
        "2026-08-30 open Assets:Bank:Checking USD",
        '2026-08-31 * "payee" "paid from Assets:Bank:Checking"',
        "  Expenses:Coffee    1.00 USD",
        "  Assets:Bank:Checking   -1.00 USD",
        "",
      ].join("\n");
      const plain = renameAccountInText(body, FROM, TO);
      const { text, changes } = renameAccountInText(`\uFEFF${body}`, FROM, TO);
      expect(changes).toEqual(plain.changes);
      expect(changes.map((change) => change.line)).toEqual([2, 5]);
      expect(text).toBe(`\uFEFF${plain.text}`);
      expect(text.split("\n")[0]).toBe(
        `\uFEFF# Assets:Bank:Checking is the petty cash box${quote}`,
      );
    },
  );

  it("renames on line 1 behind a byte-order mark and reports the line without it (w31-routine/100)", () => {
    const { text, changes } = renameAccountInText(
      "\uFEFF2026-01-01 open Assets:Bank:Checking\n",
      FROM,
      TO,
    );
    expect(text).toBe("\uFEFF2026-01-01 open Assets:Bank:Main\n");
    expect(changes).toEqual([
      {
        line: 1,
        before: "2026-01-01 open Assets:Bank:Checking",
        after: "2026-01-01 open Assets:Bank:Main",
      },
    ]);
  });

  it("keeps CRLF line endings and a final line without a newline", () => {
    const source =
      "2026-01-01 open Assets:Bank:Checking\r\n2026-01-02 close Assets:Bank:Checking";
    const { text, changes } = renameAccountInText(source, FROM, TO);
    expect(text).toBe(
      "2026-01-01 open Assets:Bank:Main\r\n2026-01-02 close Assets:Bank:Main",
    );
    expect(changes.map((change) => change.after)).toEqual([
      "2026-01-01 open Assets:Bank:Main",
      "2026-01-02 close Assets:Bank:Main",
    ]);
  });

  it("renames non-ASCII account names on whole components", () => {
    const source =
      "2026-01-01 open Activos:Banco:Cuenta-Única\n2026-01-01 open Activos:Banco:CuentaÚnica\n";
    const { text } = renameAccountInText(
      source,
      "Activos:Banco",
      "Activos:Bancos",
    );
    expect(text).toBe(
      "2026-01-01 open Activos:Bancos:Cuenta-Única\n2026-01-01 open Activos:Bancos:CuentaÚnica\n",
    );
    expect(
      renameAccountInText(source, "Activos:Banco:Cuenta", "X:Y").changes,
    ).toEqual([]);
  });

  it("reads a non-ASCII character as part of the name, as the loader does", () => {
    // `€` and astral emojis continue the token, so Assets:Savings€ and
    // Assets:Savings😀 are neighbours, not children.
    const source =
      "2026-01-01 open Assets:Savings€\n2026-01-01 open Assets:Savings😀\n2026-01-01 open Assets:Savings\n";
    expect(
      renameAccountInText(source, "Assets:Savings", "Assets:Saving").text,
    ).toBe(
      "2026-01-01 open Assets:Savings€\n2026-01-01 open Assets:Savings😀\n2026-01-01 open Assets:Saving\n",
    );
  });

  it("reads a zero-width non-joiner as part of the name (w31-routine/013)", () => {
    // Persian writes خریدها with a ZWNJ; the loader reads one token.
    const longer = "Expenses:Food:خرید\u200cها";
    const source = `2026-01-01 open ${longer}\n2026-01-01 open Expenses:Food:خرید\n`;
    expect(
      renameAccountInText(source, "Expenses:Food:خرید", "Expenses:Food:Shop")
        .text,
    ).toBe(`2026-01-01 open ${longer}\n2026-01-01 open Expenses:Food:Shop\n`);
    expect(renamedAccounts([source], longer, "Expenses:Food:Shops")).toEqual([
      { from: longer, to: "Expenses:Food:Shops" },
    ]);
  });

  it("returns the text unchanged, with no changes, when nothing names the account", () => {
    const source = "2026-01-01 open Assets:Cash\n";
    expect(renameAccountInText(source, FROM, TO)).toEqual({
      text: source,
      changes: [],
    });
    expect(accountTokenOffsets(source, FROM)).toEqual([]);
  });

  it("does not stop scanning at a comment on the last line", () => {
    expect(accountTokenOffsets("; only a comment", FROM)).toEqual([]);
    expect(accountTokenOffsets("Assets:Bank:Checking ; tail", FROM)).toEqual([
      0,
    ]);
  });

  // w31-routine/585: both stock Beancount 3.2.3 and @rustledger/wasm accept an
  // account token immediately after a metadata key's `:` (`  ref:Assets:Cash`,
  // `pushmeta ref:Assets:Cash`) with no intervening whitespace.
  describe("colon-glued metadata account references (w31-routine/585)", () => {
    const SRC = "Assets:Cash";
    const DST = "Assets:Checking";

    it("rewrites indented metadata and pushmeta colon-glued account tokens, including children and BOM/tab/escaped/recovered forms", () => {
      const source = [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Assets:Cash:Sub USD",
        "2026-01-01 open Equity:Open USD",
        "pushmeta ref:Assets:Cash",
        "pushmeta\tref2:Assets:Cash:Sub",
        "pushmeta pushmeta:Assets:Cash",
        "  pushmeta ind:Assets:Cash",
        "// pushmeta rec:Assets:Cash",
        "#review pushmeta tag_rec:Assets:Cash",
        'option "title" "T" pushmeta opt_rec:Assets:Cash',
        '2026-01-05 * "escaped \\"quote\\""',
        "  ref:Assets:Cash",
        "  ref_child:Assets:Cash:Sub",
        "\tmeta_1-B:Assets:Cash ; keep Assets:Cash",
        "  open:Assets:Cash",
        "  pushmeta:Assets:Cash",
        '  note:"x" pushmeta trail:Assets:Cash',
        "  Assets:Cash  10 USD",
        "    posting_ref:Assets:Cash",
        "  Equity:Open",
        '2026-01-06 * "Dell 27" Monitor"',
        "  after_stray:Assets:Cash",
        "popmeta ref:",
        "",
      ].join("\n");
      const { text, changes } = renameAccountInText(source, SRC, DST);
      expect(text.split("\n")).toEqual([
        "2026-01-01 open Assets:Checking USD",
        "2026-01-01 open Assets:Checking:Sub USD",
        "2026-01-01 open Equity:Open USD",
        "pushmeta ref:Assets:Checking",
        "pushmeta\tref2:Assets:Checking:Sub",
        "pushmeta pushmeta:Assets:Checking",
        "  pushmeta ind:Assets:Checking",
        "// pushmeta rec:Assets:Checking",
        "#review pushmeta tag_rec:Assets:Checking",
        'option "title" "T" pushmeta opt_rec:Assets:Checking',
        '2026-01-05 * "escaped \\"quote\\""',
        "  ref:Assets:Checking",
        "  ref_child:Assets:Checking:Sub",
        "\tmeta_1-B:Assets:Checking ; keep Assets:Cash",
        "  open:Assets:Checking",
        "  pushmeta:Assets:Checking",
        '  note:"x" pushmeta trail:Assets:Checking',
        "  Assets:Checking  10 USD",
        "    posting_ref:Assets:Checking",
        "  Equity:Open",
        '2026-01-06 * "Dell 27" Monitor"',
        "  after_stray:Assets:Checking",
        "popmeta ref:",
        "",
      ]);
      expect(changes.map((c) => c.line)).toEqual([
        1, 2, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 22,
      ]);
    });

    it("handles BOM-prefixed, CRLF, and non-ASCII colon-glued metadata account references", () => {
      const bomPush = renameAccountInText(
        "\uFEFFpushmeta ref:Assets:Cash\r\n  ref:Assets:Cash:Sub\r\n",
        SRC,
        DST,
      );
      expect(bomPush.text).toBe(
        "\uFEFFpushmeta ref:Assets:Checking\r\n  ref:Assets:Checking:Sub\r\n",
      );
      expect(bomPush.changes).toEqual([
        {
          line: 1,
          before: "pushmeta ref:Assets:Cash",
          after: "pushmeta ref:Assets:Checking",
        },
        {
          line: 2,
          before: "  ref:Assets:Cash:Sub",
          after: "  ref:Assets:Checking:Sub",
        },
      ]);

      const bomIndented = renameAccountInText(
        "\uFEFF  ref:Assets:Cash",
        SRC,
        DST,
      );
      expect(bomIndented.text).toBe("\uFEFF  ref:Assets:Checking");
      expect(bomIndented.changes).toEqual([
        {
          line: 1,
          before: "  ref:Assets:Cash",
          after: "  ref:Assets:Checking",
        },
      ]);

      const nonAscii = renameAccountInText(
        "2026-01-01 open Expenses:Food:日本 USD\n  ref:Expenses:Food:日本\n",
        "Expenses:Food:日本",
        "Expenses:Food:Japan",
      );
      expect(nonAscii.text).toBe(
        "2026-01-01 open Expenses:Food:Japan USD\n  ref:Expenses:Food:Japan\n",
      );
    });

    it.each([
      ["a parent account segment", "2026-01-01 open Other:Assets:Cash USD\n"],
      ["an indented parent account segment", "  Other:Assets:Cash  10 USD\n"],
      [
        "a parent segment inside colon-glued metadata",
        "  ref:Other:Assets:Cash\n",
      ],
      [
        "a prefix neighbour inside colon-glued metadata",
        "  ref:Assets:CashOld\n",
      ],
      ["a colon-glued quoted string", '  ref:"Assets:Cash"\n'],
      ["a pushmeta colon-glued quoted string", 'pushmeta ref:"Assets:Cash"\n'],
      ["a quoted narration", '2026-01-01 * "ref:Assets:Cash"\n'],
      [
        "a colon-glued metadata line inside a multiline string",
        '2026-01-01 note Assets:Other "first\n  ref:Assets:Cash"\n',
      ],
      [
        "an escaped quote inside a string",
        '2026-01-01 * "a \\" ref:Assets:Cash"\n',
      ],
      ["a column-0 comment", "; ref:Assets:Cash\n"],
      ["an indented comment", "  ; ref:Assets:Cash\n"],
      ["a skipped org-mode heading", "* pushmeta ref:Assets:Cash\n"],
      ["a skipped # comment line", "# pushmeta ref:Assets:Cash\n"],
      ["a single-character metadata key", "  a:Assets:Cash\n"],
      ["a pushmeta single-character metadata key", "pushmeta a:Assets:Cash\n"],
      ["a double colon after a metadata key", "  ref::Assets:Cash\n"],
      ["chained metadata keys", "  aa:bb:Assets:Cash\n"],
      ["a tag with colon", "  #tag:Assets:Cash\n"],
      ["a link with colon", "  ^link:Assets:Cash\n"],
      ["a column-0 non-indented metadata key", "ref:Assets:Cash\n"],
      ["a #pushmeta tag", "#pushmeta ref:Assets:Cash\n"],
      ["a ^pushmeta link", "^pushmeta ref:Assets:Cash\n"],
      ["a word ending in pushmeta", "mypushmeta ref:Assets:Cash\n"],
      ["a hyphenated pushmeta", "my-pushmeta ref:Assets:Cash\n"],
      ["an underscored pushmeta", "a_pushmeta ref:Assets:Cash\n"],
      ["a dotted pushmeta", "foo.pushmeta ref:Assets:Cash\n"],
      [
        "an account component named pushmeta",
        "Assets:pushmeta ref:Assets:Cash\n",
      ],
      ["pushmeta glued to the key", "pushmetaref:Assets:Cash\n"],
    ])("leaves %s untouched", (_label, source) => {
      expect(renameAccountInText(source, SRC, DST)).toEqual({
        text: source,
        changes: [],
      });
    });

    it("detects target collisions when the target is referenced only via colon-glued metadata", () => {
      const indentedTarget = [
        "2026-01-01 open Assets:Cash USD",
        '2026-01-05 * "t"',
        "  ref:Assets:Target",
        "  sub:Assets:Target:Child",
        "  Assets:Cash  10 USD",
        "  Equity:Open",
        "",
      ].join("\n");
      expect(accountNamesUnder([indentedTarget], "Assets:Target")).toEqual(
        new Set(["Assets:Target", "Assets:Target:Child"]),
      );
      expect(
        accountNamesUnder(["pushmeta ref:Assets:Target\n"], "Assets:Target"),
      ).toEqual(new Set(["Assets:Target"]));
      expect(
        accountNamesUnder(
          [
            '2026-01-01 open Other:Assets:Target USD\n  ref:"Assets:Target"\n; ref:Assets:Target\n  ref:Other:Assets:Target\n',
          ],
          "Assets:Target",
        ),
      ).toEqual(new Set());
    });

    it("recognizes a rename commit and its revert when colon-glued metadata comes first, and rejects merges", () => {
      const before = [
        "pushmeta ref:Assets:Cash",
        '2026-01-05 * "t"',
        "  ref:Assets:Cash:Sub",
        "  Assets:Cash  10 USD",
        "  Equity:Open",
        "",
      ].join("\n");
      const after = [
        "pushmeta ref:Assets:Checking",
        '2026-01-05 * "t"',
        "  ref:Assets:Checking:Sub",
        "  Assets:Checking  10 USD",
        "  Equity:Open",
        "",
      ].join("\n");
      expect(
        accountsRenamedByCommit([{ path: "main.bean", before, after }]),
      ).toEqual(
        new Map([
          ["Assets:Checking", "Assets:Cash"],
          ["Assets:Checking:Sub", "Assets:Cash:Sub"],
        ]),
      );
      expect(
        accountsRenamedByCommit([
          { path: "main.bean", before: after, after: before },
        ]),
      ).toEqual(
        new Map([
          ["Assets:Cash", "Assets:Checking"],
          ["Assets:Cash:Sub", "Assets:Checking:Sub"],
        ]),
      );

      // Merging onto a target that existed only via colon-glued metadata is no rename.
      const withTarget = `${before}  existing:Assets:Checking\n`;
      const mergedAfter = `${after}  existing:Assets:Checking\n`;
      expect(
        accountsRenamedByCommit([
          { path: "main.bean", before: withTarget, after: mergedAfter },
        ]).size,
      ).toBe(0);
    });
  });
});

describe("renamedAccounts (w1/m43)", () => {
  it("lists each account the rename maps once, descendants included", () => {
    const texts = [
      "2026-01-01 open Assets:Bank:Checking\n2026-01-01 open Assets:Bank:Checking:Joint\n",
      "  Assets:Bank:Checking:Joint  1 USD\n  Assets:Bank:Checking\n",
    ];
    expect(renamedAccounts(texts, FROM, TO)).toEqual([
      { from: "Assets:Bank:Checking", to: "Assets:Bank:Main" },
      { from: "Assets:Bank:Checking:Joint", to: "Assets:Bank:Main:Joint" },
    ]);
  });
});

// w31-routine/114: an error the ledger already had names the account in engine prose;
// after the rename the same error names the new account.
describe("renameAccountInMessage", () => {
  it.each([
    [
      "an account the name's own colon closes",
      "Balance failed for Assets:Bank:Checking: expected 40.00 USD, got 49.75 USD",
      "Balance failed for Assets:Bank:Main: expected 40.00 USD, got 49.75 USD",
    ],
    [
      "a child account",
      "Account Assets:Bank:Checking:Joint was never opened",
      "Account Assets:Bank:Main:Joint was never opened",
    ],
    [
      "a quoted name, and every name in the message",
      "Invalid reference to 'Assets:Bank:Checking' from \"Assets:Bank:Checking\"",
      "Invalid reference to 'Assets:Bank:Main' from \"Assets:Bank:Main\"",
    ],
    [
      "a name that ends the message",
      "Duplicate open directive for Assets:Bank:Checking",
      "Duplicate open directive for Assets:Bank:Main",
    ],
  ])("renames %s", (_case, message, renamed) => {
    expect(renameAccountInMessage(message, FROM, TO)).toBe(renamed);
  });

  it.each([
    ["a longer name", "Account Assets:Bank:CheckingOld was never opened"],
    ["a name it ends", "Account Assets:Old:Assets:Bank:Checking is odd"],
    ["a name it is a suffix of", "Account XAssets:Bank:Checking is odd"],
    ["a parent", "Balance failed for Assets:Bank: expected 1 USD, got 2 USD"],
  ])("leaves %s alone", (_case, message) => {
    expect(renameAccountInMessage(message, FROM, TO)).toBe(message);
  });
});

describe("accountsRenamedByCommit (w31-routine/150)", () => {
  const BEFORE = [
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Assets:Bank:Checking:Joint USD",
    '2026-02-01 * "Assets:Bank:Checking keeps its name in strings"',
    "  Assets:Bank:Checking  -3 USD",
    "  Expenses:Coffee",
    "",
  ].join("\n");
  const AFTER = renameAccountInText(BEFORE, FROM, TO).text;
  const PATH = "main.bean";
  const RENAMED = new Map([
    ["Assets:Bank:Main", "Assets:Bank:Checking"],
    ["Assets:Bank:Main:Joint", "Assets:Bank:Checking:Joint"],
  ]);

  it("maps each account the commit renamed back to its name before", () => {
    expect(
      accountsRenamedByCommit([{ path: PATH, before: BEFORE, after: AFTER }]),
    ).toEqual(RENAMED);
  });

  // w31-routine/458: the content says it, whatever message the revert was
  // given; a revert of that revert holds the rename's own content again.
  it("reads the commit that reverts it from its content", () => {
    // A revert's commit holds the old names and its parent the new ones.
    expect(
      accountsRenamedByCommit([{ path: PATH, before: AFTER, after: BEFORE }]),
    ).toEqual(
      new Map([
        ["Assets:Bank:Checking", "Assets:Bank:Main"],
        ["Assets:Bank:Checking:Joint", "Assets:Bank:Main:Joint"],
      ]),
    );
  });

  it("finds the rename when the first name it changed is under the account", () => {
    const before = [
      "2026-01-01 open Assets:Bank:Checking:Joint USD",
      "2026-01-01 open Assets:Bank:Checking USD",
      "",
    ].join("\n");
    expect(
      accountsRenamedByCommit([
        {
          path: PATH,
          before,
          after: renameAccountInText(before, FROM, TO).text,
        },
      ]),
    ).toEqual(
      new Map([
        ["Assets:Bank:Main:Joint", "Assets:Bank:Checking:Joint"],
        ["Assets:Bank:Main", "Assets:Bank:Checking"],
      ]),
    );
  });

  it("finds the rename when the old and new names end alike", () => {
    // Assets:Old:Cash to Assets:New:Cash; Assets:Old:Bank stays.
    const before = [
      "2026-01-01 open Assets:Old:Cash:Petty USD",
      "2026-01-01 open Assets:Old:Cash USD",
      "2026-01-01 open Assets:Old:Bank USD",
      "",
    ].join("\n");
    expect(
      accountsRenamedByCommit([
        {
          path: PATH,
          before,
          after: renameAccountInText(
            before,
            "Assets:Old:Cash",
            "Assets:New:Cash",
          ).text,
        },
      ]),
    ).toEqual(
      new Map([
        ["Assets:New:Cash:Petty", "Assets:Old:Cash:Petty"],
        ["Assets:New:Cash", "Assets:Old:Cash"],
      ]),
    );
  });

  it("maps a rename onto a name that only an account under it used", () => {
    // renameAccount allows it: no renamed account lands on a used name.
    const before = `${BEFORE}2026-01-01 open Assets:Bank:Main:Old USD\n`;
    expect(
      accountsRenamedByCommit([
        {
          path: PATH,
          before,
          after: renameAccountInText(before, FROM, TO).text,
        },
      ]),
    ).toEqual(RENAMED);
  });

  it.each([
    ["no file it modified", []],
    [
      "a file changed besides the rename",
      [{ path: PATH, before: BEFORE, after: `${AFTER}; and a note\n` }],
    ],
    [
      "a file that names one more account",
      [
        {
          path: PATH,
          before: BEFORE,
          after: `${AFTER}2026-03-01 open Assets:Bank:Savings USD\n`,
        },
      ],
    ],
    [
      "a modified file that does not name the account",
      [
        { path: PATH, before: BEFORE, after: AFTER },
        { path: "notes.bean", before: "; notes\n", after: "; more notes\n" },
      ],
    ],
    [
      "two files that rename it to different names",
      [
        { path: PATH, before: BEFORE, after: AFTER },
        {
          path: "bank.bean",
          before: BEFORE,
          after: renameAccountInText(BEFORE, FROM, "Assets:Bank:Other").text,
        },
      ],
    ],
    [
      "a commit that renames two accounts",
      [
        {
          path: PATH,
          before: BEFORE,
          after: renameAccountInText(AFTER, "Expenses:Coffee", "Expenses:Tea")
            .text,
        },
      ],
    ],
    [
      // renameAccount refuses this as a merge: the parent used the new name.
      "a commit that merges the account into one the parent used",
      [
        {
          path: PATH,
          before: `${BEFORE}2026-01-01 open Assets:Bank:Main USD\n`,
          after: `${AFTER}2026-01-01 open Assets:Bank:Main USD\n`,
        },
      ],
    ],
  ])("finds no rename in %s", (_case, files) => {
    expect(accountsRenamedByCommit(files).size).toBe(0);
  });

  // w31-routine/181: the rename rewrites each `document` filename that names a file
  // it moves out of the account's documents folder.
  describe("with document lines it refiled", () => {
    const STATEMENT = "docs/Assets/Bank/Checking/2026-08-15.statement.pdf";
    const MOVED = "docs/Assets/Bank/Main/2026-08-15.statement.pdf";
    const document = (account: string, name: string) =>
      `2026-08-15 document ${account} "${name}" ^stmt\n`;
    const LEDGER = {
      path: PATH,
      before: `${BEFORE}${document(FROM, STATEMENT)}`,
      after: `${AFTER}${document(TO, MOVED)}`,
    };
    // A line for another account, in a subfolder: only its filename changes.
    const OTHER = {
      path: "books/other.bean",
      before: document("Expenses:Coffee", `../${STATEMENT}`),
      after: document("Expenses:Coffee", `../${MOVED}`),
    };

    it("maps the accounts of a commit that also refiled them", () => {
      expect(accountsRenamedByCommit([LEDGER, OTHER])).toEqual(RENAMED);
    });

    it("maps the accounts back for the commit that reverts it", () => {
      const reverted = [LEDGER, OTHER].map(({ path, before, after }) => ({
        path,
        before: after,
        after: before,
      }));
      expect(accountsRenamedByCommit(reverted)).toEqual(
        new Map([...RENAMED].map(([renamed, was]) => [was, renamed])),
      );
    });

    it.each([
      ["a filename only", [OTHER]],
      [
        "a filename refiled into another folder",
        [
          LEDGER,
          {
            ...OTHER,
            after: document(
              "Expenses:Coffee",
              "../docs/Assets/Bank/Other/2026-08-15.statement.pdf",
            ),
          },
        ],
      ],
      [
        "a filename refiled from a folder named for the account inside another",
        [
          LEDGER,
          {
            path: "main.bean",
            before: document(
              "Expenses:Coffee",
              "x/MyAssets/Bank/Checking/a.pdf",
            ),
            after: document("Expenses:Coffee", "x/MyAssets/Bank/Main/a.pdf"),
          },
        ],
      ],
      [
        "a document line whose tags changed too",
        [
          LEDGER,
          {
            ...OTHER,
            after: OTHER.after.replace("^stmt", "^other"),
          },
        ],
      ],
    ])("finds no rename in a commit that changed %s", (_case, files) => {
      expect(accountsRenamedByCommit(files).size).toBe(0);
    });

    // w31-routine/429: the folder a rename moves may be stored decomposed, as
    // discovery reads it, so the line it refiled names that spelling.
    it("maps the accounts of a commit that refiled a line out of a folder stored decomposed, and of its revert", () => {
      const cafe = "Expenses:Café".normalize("NFC");
      const line = (account: string, name: string) =>
        `2026-01-01 open ${account} USD\n2026-08-15 document ${account} "${name}"\n`;
      const commit = [
        {
          path: PATH,
          before: line(
            cafe,
            `docs/Expenses/${"Café".normalize("NFD")}/2026-08-15.receipt.pdf`,
          ),
          after: line(
            "Expenses:Bistro",
            "docs/Expenses/Bistro/2026-08-15.receipt.pdf",
          ),
        },
      ];
      expect(accountsRenamedByCommit(commit)).toEqual(
        new Map([["Expenses:Bistro", cafe]]),
      );
      const reverted = commit.map(({ path, before, after }) => ({
        path,
        before: after,
        after: before,
      }));
      expect(accountsRenamedByCommit(reverted)).toEqual(
        new Map([[cafe, "Expenses:Bistro"]]),
      );
    });

    // w31-routine/571: date-glued, indented, BOM-prefixed, and escape-bearing
    // `document` lines refiled by a rename are recognized on both the rename
    // commit and its revert.
    it("maps the accounts of a commit and its revert when refiled document lines are date-glued, indented, BOM-prefixed, or escape-bearing (w31-routine/571)", () => {
      const commit = [
        {
          path: "books/docs.bean",
          before: [
            `\uFEFF2026-08-15document ${FROM} "../${STATEMENT}" ^stmt`,
            `  2026-08-16 document ${FROM} "../docs/Assets/Bank/Checking/a\\tb.pdf"`,
            `\t2026-08-17document Expenses:Coffee"../${STATEMENT}"`,
            "",
          ].join("\n"),
          after: [
            `\uFEFF2026-08-15document ${TO} "../${MOVED}" ^stmt`,
            `  2026-08-16 document ${TO} "../docs/Assets/Bank/Main/a\\tb.pdf"`,
            `\t2026-08-17document Expenses:Coffee"../${MOVED}"`,
            "",
          ].join("\n"),
        },
      ];
      expect(accountsRenamedByCommit(commit)).toEqual(new Map([[TO, FROM]]));
      const reverted = commit.map(({ path, before, after }) => ({
        path,
        before: after,
        after: before,
      }));
      expect(accountsRenamedByCommit(reverted)).toEqual(new Map([[FROM, TO]]));
    });
  });
});

// w31-routine/214: an option names an equity account by its leaf under name_equity.
describe("renameAccountOptions", () => {
  const OPTIONS = [
    'option "operating_currency" "USD"',
    'option "account_current_earnings" "NetIncome"',
    'option "account_previous_earnings" "NetIncome:Prior"',
    'option "account_previous_balances" "NetIncomeOld"',
    'option "title" "NetIncome"',
    "",
  ].join("\n");
  const from = "Equity:NetIncome";
  const to = "Equity:Results:Current";

  it("rewrites each account option naming the account or one under it", () => {
    expect(renameAccountOptions(OPTIONS, "Equity", from, to)).toBe(
      [
        'option "operating_currency" "USD"',
        'option "account_current_earnings" "Results:Current"',
        'option "account_previous_earnings" "Results:Current:Prior"',
        'option "account_previous_balances" "NetIncomeOld"',
        'option "title" "NetIncome"',
        "",
      ].join("\n"),
    );
  });

  it.each([
    "account_current_earnings",
    "account_current_conversions",
    "account_previous_earnings",
    "account_previous_balances",
    "account_previous_conversions",
  ])("rewrites %s", (name) => {
    expect(
      renameAccountOptions(
        `option "${name}" "NetIncome"\n`,
        "Equity",
        from,
        to,
      ),
    ).toBe(`option "${name}" "Results:Current"\n`);
  });

  it("keeps the line's spacing, comment, CRLF ending and byte-order mark", () => {
    const text =
      '\uFEFF  option  "account_current_earnings"\t"NetIncome" ; where income goes\r\n2026-01-01 open Equity:NetIncome\r\n';
    expect(renameAccountOptions(text, "Equity", from, to)).toBe(
      '\uFEFF  option  "account_current_earnings"\t"Results:Current" ; where income goes\r\n2026-01-01 open Equity:NetIncome\r\n',
    );
  });

  it("reads the value under the ledger's equity root", () => {
    const text = 'option "account_current_earnings" "NetIncome"\n';
    expect(
      renameAccountOptions(text, "Capital", "Capital:NetIncome", "Capital:Net"),
    ).toBe('option "account_current_earnings" "Net"\n');
    expect(renameAccountOptions(text, "Capital", from, to)).toBe(text);
  });

  it.each([
    [
      // Line 2 starts inside the note's string, which its first quote closes.
      "on a line that starts inside a string",
      '2026-01-01 note Equity:NetIncome "see\noption "account_current_earnings" "NetIncome"\n',
    ],
    ["in a comment", '; option "account_current_earnings" "NetIncome"\n'],
    [
      "on a line Beancount skips",
      '* option "account_current_earnings" "NetIncome"\n',
    ],
    [
      "with text after the value",
      'option "account_current_earnings" "NetIncome" x\n',
    ],
    [
      "with a value that is no valid leaf",
      'option "account_current_earnings" "netIncome"\n',
    ],
    [
      "naming a prefix neighbour",
      'option "account_current_earnings" "NetIncomes"\n',
    ],
  ])("leaves an option %s alone", (_case, text) => {
    expect(renameAccountOptions(text, "Equity", from, to)).toBe(text);
  });

  // w31-routine/573: syntax-recovered equity leaf options keep their prefix and suffix.
  it("rewrites syntax-recovered equity options while preserving prefix, comment, CRLF, and BOM (w31-routine/573)", () => {
    const text = [
      '\uFEFF// option "account_current_earnings" "NetIncome" ; keep\r',
      '#off option "account_previous_earnings" "NetIncome:Prior"\r',
      '2026-01-01 * "a"\r',
      '  ref: "x" option "account_current_conversions" "NetIncome"\r',
      '// option "account_current_earnings" "NetIncome" extra\r',
      'option "account_current_earnings" "NetIncome" include "sub.bean"\r',
      "",
    ].join("\n");
    expect(renameAccountOptions(text, "Equity", from, to)).toBe(
      [
        '\uFEFF// option "account_current_earnings" "Results:Current" ; keep\r',
        '#off option "account_previous_earnings" "Results:Current:Prior"\r',
        '2026-01-01 * "a"\r',
        '  ref: "x" option "account_current_conversions" "Results:Current"\r',
        '// option "account_current_earnings" "NetIncome" extra\r',
        'option "account_current_earnings" "NetIncome" include "sub.bean"\r',
        "",
      ].join("\n"),
    );
  });
});

describe("equityRoot", () => {
  it.each([
    [undefined, "Equity"],
    ['option "title" "T"\n', "Equity"],
    ['option "name_equity" "Capital"\n', "Capital"],
    ['option "name_equity" "Capital"\noption "name_equity" "Eigen"\n', "Eigen"],
    // An invalid root keeps the one before it, as Beancount does.
    [
      'option "name_equity" "Capital"\noption "name_equity" "capital"\n',
      "Capital",
    ],
    ['; option "name_equity" "Capital"\n', "Equity"],
    // w31-routine/573: syntax-recovered `name_equity` options.
    ['// option "name_equity" "Kapital"\n', "Kapital"],
    ['#off option "name_equity" "Eigen"\n', "Eigen"],
    ['option "name_equity" "First" option "name_equity" "Second"\n', "Second"],
    ['// option "name_equity" "Kapital" extra\n', "Equity"],
    ['option "name_equity" "Kapital" include "sub.bean"\n', "Equity"],
  ])("reads %p as %p", (source, root) => {
    expect(equityRoot(source)).toBe(root);
  });
});

describe("accountsRenamedByCommit with an option it rewrote (w31-routine/214)", () => {
  const OPTION = (leaf: string) =>
    `option "account_current_earnings" "${leaf}"\n`;
  const OPEN = (account: string) => `2026-01-01 open ${account}\n`;
  const RENAMED = new Map([["Equity:Results", "Equity:NetIncome"]]);

  it("maps the account of a commit that also rewrote its option", () => {
    expect(
      accountsRenamedByCommit([
        {
          path: "main.bean",
          before: OPTION("NetIncome") + OPEN("Equity:NetIncome"),
          after: OPTION("Results") + OPEN("Equity:Results"),
        },
      ]),
    ).toEqual(RENAMED);
  });

  it("maps it when the option sits in a file that names the account nowhere else", () => {
    expect(
      accountsRenamedByCommit([
        {
          path: "main.bean",
          before: OPTION("NetIncome"),
          after: OPTION("Results"),
        },
        {
          path: "equity.bean",
          before: OPEN("Equity:NetIncome"),
          after: OPEN("Equity:Results"),
        },
      ]),
    ).toEqual(RENAMED);
  });

  it("maps the accounts back for the commit that reverts it", () => {
    expect(
      accountsRenamedByCommit([
        {
          path: "main.bean",
          before: OPTION("Results") + OPEN("Equity:Results"),
          after: OPTION("NetIncome") + OPEN("Equity:NetIncome"),
        },
      ]),
    ).toEqual(new Map([["Equity:NetIncome", "Equity:Results"]]));
  });

  it("still maps a rename from before w31-routine/214 that left the option", () => {
    expect(
      accountsRenamedByCommit([
        {
          path: "main.bean",
          before: OPTION("NetIncome") + OPEN("Equity:NetIncome"),
          after: OPTION("NetIncome") + OPEN("Equity:Results"),
        },
      ]),
    ).toEqual(RENAMED);
  });

  it("finds no rename in a commit that pointed the option elsewhere", () => {
    expect(
      accountsRenamedByCommit([
        {
          path: "main.bean",
          before: OPTION("NetIncome") + OPEN("Equity:NetIncome"),
          after: OPTION("Other") + OPEN("Equity:Results"),
        },
      ]).size,
    ).toBe(0);
  });

  // w31-routine/573: a commit rewriting a syntax-recovered equity option (and its revert).
  it("maps the account of a commit and its revert when the equity option is syntax-recovered (w31-routine/573)", () => {
    const recoveredOption = (leaf: string) =>
      `// option "account_current_earnings" "${leaf}"\n`;
    const commit = [
      {
        path: "main.bean",
        before: recoveredOption("NetIncome") + OPEN("Equity:NetIncome"),
        after: recoveredOption("Results") + OPEN("Equity:Results"),
      },
    ];
    expect(accountsRenamedByCommit(commit)).toEqual(RENAMED);
    expect(
      accountsRenamedByCommit(
        commit.map(({ path, before, after }) => ({
          path,
          before: after,
          after: before,
        })),
      ),
    ).toEqual(new Map([["Equity:NetIncome", "Equity:Results"]]));
  });
});

// w31-routine/620: revertedAccountRename returns the single prefix pair
// `{ from: commitName, to: parentName }` for validation when undoing a rename.
describe("revertedAccountRename (w31-routine/620)", () => {
  it("returns the commit->parent pair for a single account rename", () => {
    const before = "2026-01-01 open Assets:QA:ErrOld USD\n";
    const after = "2026-01-01 open Assets:QA:ErrNew USD\n";
    expect(
      revertedAccountRename([{ path: "err.bean", before, after }]),
    ).toEqual({ from: "Assets:QA:ErrNew", to: "Assets:QA:ErrOld" });
  });

  it("returns the parent prefix pair when multiple children were renamed together", () => {
    const before = [
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Assets:Bank:Savings USD",
      "",
    ].join("\n");
    const after = renameAccountInText(
      before,
      "Assets:Bank",
      "Assets:Cash",
    ).text;
    expect(
      revertedAccountRename([{ path: "main.bean", before, after }]),
    ).toEqual({ from: "Assets:Cash", to: "Assets:Bank" });
  });

  it("picks the narrowest pair when only a leaf account changed, leaving siblings untouched", () => {
    const before = [
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Assets:Cash:Savings USD",
      "",
    ].join("\n");
    const after = renameAccountInText(
      before,
      "Assets:Bank:Checking",
      "Assets:Cash:Checking",
    ).text;
    expect(
      revertedAccountRename([{ path: "main.bean", before, after }]),
    ).toEqual({ from: "Assets:Cash:Checking", to: "Assets:Bank:Checking" });
  });

  it("returns undefined when a commit is not a single account rename", () => {
    expect(revertedAccountRename([])).toBeUndefined();
    expect(
      revertedAccountRename([
        {
          path: "main.bean",
          before: "2026-01-05 balance Assets:Cash 999 USD\n",
          after: "2026-01-05 balance Assets:Cash 0 USD\n",
        },
      ]),
    ).toBeUndefined();
    expect(
      revertedAccountRename([
        {
          path: "main.bean",
          before:
            "2026-01-01 open Assets:A USD\n2026-01-01 open Expenses:X USD\n",
          after:
            "2026-01-01 open Assets:B USD\n2026-01-01 open Expenses:Y USD\n",
        },
      ]),
    ).toBeUndefined();
  });
});
