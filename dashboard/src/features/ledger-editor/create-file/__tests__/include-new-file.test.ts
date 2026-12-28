import type { ApolloClient } from "@apollo/client";
import { describe, expect, it } from "vitest";
import { base64Decode, base64Encode } from "@/common/lib/utils/encode";
import { canIncludeNewFile, includeNewFile } from "../include-new-file";

/** What `main.bean` holds once `new.bean` is included; null when not written. */
async function mainAfterInclude(main: string): Promise<string | null> {
  let written: string | null = null;
  const content = base64Encode(main);
  const client = {
    query: async () => ({
      data: {
        getLedgerFile: {
          sha: "synthetic-sha",
          type: "file",
          encoding: "base64",
          content,
          size: atob(content).length,
        },
      },
    }),
    mutate: async ({ variables }: { variables: { content: string } }) => {
      written = base64Decode(variables.content);
      return { data: { updateLedgerFile: { sha: "next-sha" } } };
    },
  } as unknown as ApolloClient;
  await includeNewFile({
    client,
    ledgerId: "alice/books",
    path: "new.bean",
    notLoaded: ["new.bean"],
    message: "Update main.bean",
  });
  return written;
}

// `new.BEAN` got no offer and no warning, so its entries were left out of the
// ledger in silence (w23-routine/517).
describe("which new files can be included", () => {
  it.each([
    ["new.bean", true],
    ["new.BEAN", true],
    ["notes.Beancount", true],
    ["books/2026.BeAn", true],
    ["books/MAIN.BEAN", true],
    ["main.bean", false],
    ["MAIN.BEAN", false],
    ["Main.Bean", false],
    ["notes.TXT", false],
    ["new.BEAN.bak", false],
  ])("%s: %s", (path, included) => {
    expect(canIncludeNewFile(path)).toBe(included);
  });
});

// Beancount ends a line at `\n` only. A lone `\r` is text, as in a narration
// left by an import; written as a line break, it joined the include to the next
// line and main.bean no longer parsed (w23-routine/516).
describe("the include line and carriage returns inside lines", () => {
  const note = '2026-01-02 note Assets:Cash "Order 12\r34"';
  const open = "2026-01-01 open Assets:Cash";

  it.each([
    [
      "ends with \\n when a narration above holds a \\r",
      `${note}\ninclude "a.bean"\n${open}\n`,
      `${note}\ninclude "a.bean"\ninclude "new.bean"\n${open}\n`,
    ],
    [
      "ends with \\r\\n in such a file with Windows line endings",
      `${note}\r\ninclude "a.bean"\r\n${open}\r\n`,
      `${note}\r\ninclude "a.bean"\r\ninclude "new.bean"\r\n${open}\r\n`,
    ],
    [
      "follows a line break of its own when the file has no final one",
      `${open}\r\n${note}`,
      `${open}\r\n${note}\r\ninclude "new.bean"\r\n`,
    ],
    [
      "follows a line break in a file of one line",
      note,
      `${note}\ninclude "new.bean"\n`,
    ],
    ["is the only line of an empty file", "", 'include "new.bean"\n'],
    [
      "follows a line break when the file ends with a lone \\r",
      `${open}\n${open}\r`,
      `${open}\n${open}\r\ninclude "new.bean"\n`,
    ],
    [
      "follows a line break when the last include ends with a lone \\r",
      `${open}\ninclude "a.bean"\r`,
      `${open}\ninclude "a.bean"\r\ninclude "new.bean"\n`,
    ],
    [
      "goes below a whole include line that has a \\r before its line break",
      `include "a.bean"\r\r\n${open}\r\n`,
      `include "a.bean"\r\r\ninclude "new.bean"\r\n${open}\r\n`,
    ],
    [
      "is written although a comment names the file after a \\r",
      `; before\rinclude "new.bean"\n${open}\n`,
      `; before\rinclude "new.bean"\n${open}\ninclude "new.bean"\n`,
    ],
  ])("%s", async (_, before, after) => {
    expect(await mainAfterInclude(before)).toBe(after);
  });
});
