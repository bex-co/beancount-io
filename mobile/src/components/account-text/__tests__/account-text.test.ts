import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as accountUtil from "../../../common/account-util";
import {
  brokenLabels,
  drawnText,
  loadAccountText,
} from "../../../common/__tests__/fixtures/account-text";

// w23-routine/414: Entry Context's balance rows, Open Account's preview and
// "already open" notice, the Budget card title and the Reports rows that do
// not expand drew `breakableAccount` in a Text with no label of its own, so
// VoiceOver, a braille display and Voice Control got a U+200B after every
// colon. Every drawing of the breaks now goes through `AccountText` or an
// `InlineError` given an `accountLine`, which carry the plain text beside it.

const ZWSP = "​";
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
const createElement = (
  type: unknown,
  props: any,
  ...children: unknown[]
): Node => ({
  type,
  props: props ?? {},
  children: children.flat().filter((child) => child != null),
});
const { AccountText } = loadAccountText({ createElement });

describe("AccountText", () => {
  it("draws the breaks and labels the account as written", () => {
    const text = AccountText({ account: "Expenses:Food:Groceries" }) as Node;
    expect(text.type).toBe("Text");
    expect(drawnText(text)).toBe(`Expenses:${ZWSP}Food:${ZWSP}Groceries`);
    expect(text.props.accessibilityLabel).toBe("Expenses:Food:Groceries");
    expect(brokenLabels(text)).toEqual([]);
  });

  it("labels a Korean account without the joiners that hold it together", () => {
    const text = AccountText({ account: "Expenses:Food:카페" }) as Node;
    expect(drawnText(text)).toBe(`Expenses:${ZWSP}Food:${ZWSP}카\u2060페`);
    expect(text.props.accessibilityLabel).toBe("Expenses:Food:카페");
    expect(brokenLabels(text)).toEqual([]);
    // One component alone, as an Accounts row draws it, has no break to find.
    const row = AccountText({ account: "카페" }) as Node;
    expect(brokenLabels(row)).toEqual([]);
    expect(
      brokenLabels(createElement("Text", {}, ...(row.children as string[]))),
    ).toEqual(["drawn, unlabelled: 카\u2060페"]);
  });

  it("formats the drawing and the label alike", () => {
    const text = AccountText({
      account: "Expenses:Entertainment",
      format: (path: string) => `Will be created as ${path}`,
    }) as Node;
    expect(drawnText(text)).toBe(
      `Will be created as Expenses:${ZWSP}Entertainment`,
    );
    expect(text.props.accessibilityLabel).toBe(
      "Will be created as Expenses:Entertainment",
    );
  });

  it("passes the caller's Text props through, and keeps its own label", () => {
    const text = AccountText({
      account: "Assets:Cash",
      numberOfLines: 3,
      ellipsizeMode: "head",
      style: "account",
      accessibilityRole: "header",
      accessibilityLabel: `Assets:${ZWSP}Cash`,
    }) as Node;
    expect(text.props.numberOfLines).toBe(3);
    expect(text.props.ellipsizeMode).toBe("head");
    expect(text.props.style[0]).toBe("account");
    expect(text.props.accessibilityRole).toBe("header");
    expect(text.props.accessibilityLabel).toBe("Assets:Cash");
  });

  it("draws the account unbroken when breaks is false", () => {
    const text = AccountText({ account: "Assets:Cash", breaks: false }) as Node;
    expect(drawnText(text)).toBe("Assets:Cash");
    expect(text.props.accessibilityLabel).toBe("Assets:Cash");
  });
});

// w23-routine/579: Money flow drew `Expenses:Food:Eating-Out` as
// "…es:Food:Eating-Out" over an empty line, in one row and not in the next.
// Its frame was one pixel short of the text, and iOS leaves out a line that
// does not fit. This is how Yoga places a text on whole pixels
// (`PixelGrid.cpp`, in float32 as it stores them) down a page of rows.
describe("the frame of an account far down a page", () => {
  const f = Math.fround;
  const NEAR = 1e-4; // Yoga's tolerance for "already a whole pixel"
  const snap = (value: number, scale: number, up: boolean) => {
    const part = (value * scale) % 1;
    const whole = value * scale - part;
    return f(
      (part < NEAR || (part <= 1 - NEAR && !up) ? whole : whole + 1) / scale,
    );
  };
  const frameHeight = (top: number, height: number, scale: number) => {
    const px = height * scale;
    const fraction = Math.abs(Math.round(px) - px) >= NEAR;
    return snap(top + height, scale, fraction) - snap(top, scale, false);
  };

  /** The least a frame is taller than its text, in pixels, over many rows. */
  const leastRoom = (padding: number, scale: number) => {
    // Heights of one to three lines at AX2, in pixels at 3x, as measured.
    const texts = [111, 221, 331, 311, 278, 235].map((px) =>
      f(Math.ceil((px / 3) * scale) / scale),
    );
    const hairline = f(1 / scale);
    let least = Infinity;
    for (let header = 300 * scale; header < 500 * scale; header++) {
      let row = hairline;
      for (let i = 0; i < 19; i++) {
        const text = texts[(i * 5 + header) % texts.length]!;
        const height = f(text + f(padding));
        const top = f(header / scale) + row + f(13 + hairline) + 34;
        const drawn = frameHeight(top, height, scale) - f(padding);
        least = Math.min(least, (drawn - text) * scale);
        row = f(row + f(f(26 + hairline) + f(f(34 + height) + 32)));
      }
    }
    return least;
  };

  it("can lose a pixel when the text is a whole number of pixels tall", () => {
    expect(Math.round(leastRoom(0, 3))).toBe(-1);
  });

  it("has room for every line with the padding of AccountText", () => {
    const text = AccountText({ account: "Assets:Cash" }) as Node;
    const { paddingBottom = 0 } = Object.assign(
      {},
      ...[text.props.style].flat(),
    );
    for (const scale of [2, 3]) {
      expect([scale, leastRoom(paddingBottom, scale) > 0.5]).toEqual([
        scale,
        true,
      ]);
    }
  });
});

describe("InlineError with an account line", () => {
  const announced: string[] = [];
  const load = () => {
    const exports: Record<string, any> = {};
    const source = ts.transpileModule(
      fs.readFileSync(
        path.join(__dirname, "..", "..", "inline-error", "index.tsx"),
        "utf8",
      ),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React,
        },
      },
    ).outputText;
    vm.runInNewContext(source, {
      exports,
      React: { createElement },
      require: (id: string) =>
        id === "react"
          ? { useEffect: (effect: () => void) => effect() }
          : id === "react-native"
            ? {
                AccessibilityInfo: {
                  announceForAccessibility: (text: string) =>
                    announced.push(text),
                },
                Platform: { OS: "ios" },
                Text: "Text",
                useWindowDimensions: () => ({ fontScale: 1 }),
              }
            : undefined,
    });
    return exports.InlineError as (props: object) => Node;
  };
  const InlineError = load();

  afterEach(() => {
    announced.length = 0;
  });

  it("draws the breaks, and labels and announces the plain account", () => {
    const line = accountUtil.accountLine(
      "Expenses:Entertainment:Streaming",
      (account) => `${account} is already open in this ledger.`,
    );
    const error = InlineError({ message: line });
    expect(drawnText(error).split(ZWSP)).toEqual([
      "Expenses:",
      "Entertainment:",
      "Streaming is already open in this ledger.",
    ]);
    expect(error.props.accessibilityLabel).toBe(
      "Expenses:Entertainment:Streaming is already open in this ledger.",
    );
    expect(announced).toEqual([
      "Expenses:Entertainment:Streaming is already open in this ledger.",
    ]);
    expect(brokenLabels(error)).toEqual([]);
  });

  it("draws, labels and announces a plain message as it is", () => {
    const error = InlineError({ message: "Enter an amount" });
    expect(drawnText(error)).toBe("Enter an amount");
    expect(error.props.accessibilityLabel).toBe("Enter an amount");
    expect(announced).toEqual(["Enter an amount"]);
  });
});

// The guard: a drawing of the breaks that is not paired with its plain text
// fails here, whatever screen it is on.
describe("every drawing of an account's breaks", () => {
  const src = path.join(__dirname, "..", "..", "..");
  const roots = [src, path.join(src, "..", "app")];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) {
        if (name !== "__tests__" && name !== "generated-graphql") walk(full);
      } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
        files.push(full);
      }
    }
  };
  roots.forEach(walk);
  const relative = (file: string) => path.relative(src, file);
  const read = (file: string) => fs.readFileSync(file, "utf8");

  it("is made by accountLine alone, which keeps the plain text beside it", () => {
    expect(
      files
        .filter((file) => /\bbreakableAccount\(/.test(read(file)))
        .map(relative),
    ).toEqual(["common/account-util.ts"]);
  });

  // A screen draws an account through `<AccountText>`. Building a line itself
  // is for a message `InlineError` draws, labels and announces: it hands the
  // whole line on, since reading `.shown` alone would draw the breaks with
  // nothing to label them. A new caller belongs here once it does the same.
  it("reaches the screen whole, through AccountText or InlineError", () => {
    const callers = files.filter(
      (file) =>
        relative(file) !== "common/account-util.ts" &&
        /\baccountLine\(/.test(read(file)),
    );
    expect(callers.map(relative).sort()).toEqual([
      "components/account-text/index.tsx",
      "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
      "screens/open-account-screen/open-account-screen.tsx",
    ]);
    for (const file of callers) {
      expect([relative(file), /\.shown\b/.test(read(file))]).toEqual([
        relative(file),
        false,
      ]);
    }
    expect(
      read(
        path.join(src, "screens/open-account-screen/open-account-screen.tsx"),
      ).includes(
        "<InlineError style={styles.error} message={existingNotice} />",
      ),
    ).toBe(true);
    // New Transaction's notice under a posting whose account the date rules
    // out (w23-routine/430); its toast takes the spoken text.
    expect(
      read(
        path.join(
          src,
          "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
        ),
      ).includes("message={dateNotice}"),
    ).toBe(true);
  });

  it("covers the sites the QA run found unlabelled", () => {
    const drawsAccountText = (file: string) =>
      read(path.join(src, file)).includes("<AccountText");
    for (const file of [
      "screens/transactions-screen/entry-context/balance-section.tsx",
      "screens/open-account-screen/open-account-screen.tsx",
      "screens/budget-screen/components/budget-group-card.tsx",
      "screens/reports-screen/components/category-breakdown.tsx",
    ]) {
      expect([file, drawsAccountText(file)]).toEqual([file, true]);
    }
  });
});
