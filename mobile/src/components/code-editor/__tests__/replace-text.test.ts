import fs from "fs";
import path from "path";
import { undo } from "@codemirror/commands";
import {
  EditorState,
  StateEffect,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { EDITOR_LINE_SEPARATOR } from "../editor-text";
import {
  editorHistory,
  isTextReplaced,
  replaceText,
  textChanges,
} from "../replace-text";

/**
 * w23-routine/486: a file changed elsewhere came in as a new `EditorState`, so
 * the cursor went to line 1 and the next insert went there. The unit runner has
 * no page for an `EditorView`, so these run `replaceText` on a real
 * `EditorState` with the editor's own history.
 */

const LEDGER = `; Household ledger
option "operating_currency" "USD"

2026-08-15 * "Sushi Place"
  Assets:Cash  -48.00 USD
  Expenses:Food

2026-08-20 * "Whole Foods"
  Assets:Cash  -62.10 USD
  Expenses:Food

2026-08-22 * "City Bus"
  Assets:Cash  -60.00 USD
  Expenses:Transport
`;
const ENTRY = `2026-12-24 * "Agent"
  Assets:Cash  -1.00 USD
  Expenses:Food
`;

const scrolledTo = StateEffect.define<number>({
  map: (pos, changes) => changes.mapPos(pos),
});

/** An editor on `doc`, with `|` for the cursor or `[` and `]` for a selection. */
function open(marked: string, topLine = 1) {
  const doc = marked.replace(/[|[\]]/g, "");
  const anchor = marked.search(/[|[]/);
  const end = marked.indexOf("]");
  let state = EditorState.create({
    doc,
    selection: { anchor, head: end < 0 ? anchor : end - 1 },
    extensions: [
      EditorState.lineSeparator.of(EDITOR_LINE_SEPARATOR),
      editorHistory,
    ],
  });
  const sent: Transaction[] = [];
  return {
    sent,
    get state() {
      return state;
    },
    dispatch(spec: TransactionSpec) {
      const transaction = state.update(spec);
      sent.push(transaction);
      state = transaction.state;
    },
    scrollSnapshot: () => scrolledTo.of(state.doc.line(topLine).from),
    undo: () =>
      undo({
        state,
        dispatch: (transaction) => {
          state = transaction.state;
        },
      }),
    /** What an insert-bar tap does. */
    insert(text: string) {
      const { from, to } = state.selection.main;
      this.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
        userEvent: "input",
      });
    },
    marked() {
      const { from, to, empty } = state.selection.main;
      const text = state.doc.toString();
      return empty
        ? `${text.slice(0, from)}|${text.slice(from)}`
        : `${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`;
    },
  };
}

/** `LEDGER` with the first `find` marked or changed. */
const ledger = (find: string, put: string, text = LEDGER) => {
  if (!text.includes(find)) throw new Error(`no ${find}`);
  return text.replace(find, () => put);
};
const plain = (marked: string) => marked.replace(/[|[\]]/g, "");

describe("replaceText", () => {
  const onAmount = ledger("-62.10", "-62|.10");

  const kept: Record<string, [before: string, after: string]> = {
    "an entry added at the end": [onAmount, `${onAmount}\n${ENTRY}`],
    "an entry added above": [
      onAmount,
      ledger("2026-08-15", `${ENTRY}\n2026-08-15`, onAmount),
    ],
    "an entry added above and another below": [
      onAmount,
      `${ledger("2026-08-15", `${ENTRY}\n2026-08-15`, onAmount)}\n${ENTRY}`,
    ],
    "a line put before the first": [onAmount, `; New\n${onAmount}`],
    "an entry removed above": [
      onAmount,
      onAmount.replace(/2026-08-15[^]*?\n\n/, ""),
    ],
    "a line added right above the cursor's": [
      ledger("  Assets:Cash  -62.10", "|  Assets:Cash  -62.10"),
      ledger("  Assets:Cash  -62.10", "  ; New\n|  Assets:Cash  -62.10"),
    ],
    "a line added right below the cursor's": [
      ledger("-62.10 USD", "-62.10 USD|"),
      ledger("-62.10 USD", "-62.10 USD|\n  ; New"),
    ],
    "the cursor's own line changed after it": [
      ledger("  Assets:Cash  -62.10", "  Assets:|Cash  -62.10"),
      ledger("  Assets:Cash  -62.10", "  Assets:|Cash  -99.00"),
    ],
    "the cursor's own line changed before it": [
      ledger("-62.10 USD", "-62.10 USD|"),
      ledger("Cash  -62.10 USD", "Bank  -62.10 USD|"),
    ],
    "every amount aligned anew": [
      ledger("-60.00 USD", "-60.00 USD|"),
      ledger("-60.00 USD", "-60.00 USD|").replace(/Cash {2}/g, "Cash      "),
    ],
    "a cursor at the top and a line put before it": [
      `|${LEDGER}`,
      `; New\n|${LEDGER}`,
    ],
    "a selection": [
      ledger("Whole Foods", "[Whole Foods]"),
      `; New\n${ledger("Whole Foods", "[Whole Foods]")}\n${ENTRY}`,
    ],
  };
  for (const [name, [before, after]] of Object.entries(kept)) {
    it(`keeps the cursor with its text: ${name}`, () => {
      const editor = open(before);
      replaceText(editor, plain(after));
      expect(editor.marked()).toBe(after);
    });
  }

  it("puts the next insert where the reader left the cursor", () => {
    const editor = open(ledger("-62.10 USD", "-62.10 USD|"));
    replaceText(editor, `; New\n${LEDGER}\n${ENTRY}`);
    editor.insert(" ; checked");
    expect(editor.state.doc.toString()).toBe(
      `; New\n${ledger("-62.10 USD", "-62.10 USD ; checked")}\n${ENTRY}`,
    );
  });

  it("takes a cursor on removed lines to an empty line beside them", () => {
    // Its entry is gone, and the empty line above stays.
    const entryGone = open(onAmount);
    replaceText(entryGone, LEDGER.replace(/2026-08-20[^]*?\n\n/, ""));
    expect(entryGone.marked()).toBe(
      LEDGER.replace(/2026-08-20[^]*?\n\n/, "").replace(
        "\n\n2026-08-22",
        "\n|\n2026-08-22",
      ),
    );
    // The file now ends before the cursor, on a line with an amount.
    const shorter = `${LEDGER.split("\n").slice(0, 5).join("\n")}\n`;
    const cutShort = open(onAmount);
    replaceText(cutShort, shorter);
    expect(cutShort.marked()).toBe(`${shorter}|`);
  });

  it("lets go of a selection whose text changed", () => {
    const editor = open(
      ledger('"Whole Foods"\n  Assets', '["Whole Foods"\n  Assets]'),
    );
    const after = ledger('"Whole Foods"\n', '"Whole Foods"\n  ; New\n');
    replaceText(editor, after);
    expect(editor.marked()).toBe(
      ledger("  ; New\n  Assets", "  ; New\n  Assets|", after),
    );
  });

  it("keeps the first line on screen", () => {
    const editor = open(onAmount, 8);
    replaceText(editor, `; New\n${LEDGER}\n${ENTRY}`);
    const [place] = editor.sent[0].effects.filter((e) => e.is(scrolledTo));
    expect(editor.state.doc.lineAt(place.value as number).text).toBe(
      '2026-08-20 * "Whole Foods"',
    );
  });

  it("is not an edit, and Undo stops at it", () => {
    const editor = open(onAmount);
    editor.insert("9");
    expect(editor.sent.some(isTextReplaced)).toBe(false);
    editor.sent.length = 0;
    const after = `${LEDGER}\n${ENTRY}`;
    replaceText(editor, after);
    expect(
      editor.sent.filter((tr) => tr.docChanged && !isTextReplaced(tr)).length,
    ).toBe(0);
    editor.undo();
    expect(editor.state.doc.toString()).toBe(after);
    editor.insert("7");
    editor.undo();
    expect(editor.state.doc.toString()).toBe(after);
  });
});

describe("textChanges", () => {
  it("always gives the new text, in order, without splitting a character", () => {
    // A fixed sequence, so a failure repeats.
    let seed = 486;
    const pick = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const lines = ["", "", "a", "b", "  x 1", "  x 2", "😀 y", "😁 y", "c\rd"];
    const text = () =>
      Array.from({ length: pick(9) }, () => lines[pick(lines.length)]).join(
        "\n",
      );
    for (let round = 0; round < 3000; round++) {
      const before = text();
      const after = text();
      let result = "";
      let end = 0;
      for (const { from, to, insert } of textChanges(before, after)) {
        if (from < end || to < from) throw new Error("out of order");
        result += before.slice(end, from) + insert;
        end = to;
        for (const part of [before.slice(0, from), before.slice(to)]) {
          expect(part.isWellFormed()).toBe(true);
        }
      }
      expect(result + before.slice(end)).toBe(after);
    }
  });
});

describe("the code editor's document effect", () => {
  const source = fs
    .readFileSync(path.join(__dirname, "..", "code-editor.tsx"), "utf8")
    .replace(/\s+/gu, "");

  it("starts a new state only for an empty editor", () => {
    expect(source.split("view.setState(").length - 1).toBe(1);
    expect(
      source.includes(
        "if(view.state.doc.length>0){if(text!==view.state.doc.toString())replaceText(view,text);}elseif",
      ),
    ).toBe(true);
  });

  it("uses the history that replaceText restarts, and reports edits only", () => {
    expect(source.includes("editorHistory,")).toBe(true);
    expect(source.includes("history(),")).toBe(false);
    expect(
      source.includes(
        "if(update.docChanged&&!update.transactions.some(isTextReplaced))",
      ),
    ).toBe(true);
  });
});
