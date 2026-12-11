import { ResourceLimitReachedError } from "@/shared/errors";
import { includeDepthRefusal, MAX_INCLUDE_DEPTH } from "../include-depth";

/**
 * w31-routine/462: rustledger recurses once per level of include, and a chain
 * 1,671 deep trapped 0.24.0 in a worker (1,324 deep on 0.25.0), so every read
 * of the ledger answered 500. A file more than MAX_INCLUDE_DEPTH includes
 * below the entry point is now refused before the engine runs, naming the
 * include that opens it. The live engine's side is `scripts/include-depth.ts`
 * in `verify:rustledger`.
 */
const LIMIT = MAX_INCLUDE_DEPTH;

/**
 * `main.bean`, then `c/f0.txt` … `c/f<depth - 1>.txt`, each including the
 * next on its line 4: `depth` levels of include below the entry point.
 */
function chain(depth: number, main = 'include "c/f0.txt"\n') {
  const files: Record<string, string> = { "main.bean": main };
  for (let n = 0; n < depth; n += 1) {
    files[`c/f${n}.txt`] =
      `2026-01-02 * "level ${n + 1}"\n  Expenses:Food  1.00 USD\n  Assets:Cash\n` +
      (n + 1 < depth ? `include "f${n + 1}.txt"\n` : "");
  }
  return files;
}

const refusal = (target: string, at: string, opens: string, depth: number) =>
  `Includes nest too deep: include "${target}" at ${at} opens ${opens} ${depth.toLocaleString("en-US")} levels below main.bean, past the limit of ${LIMIT}. Include the deeper files from a file nearer main.bean.`;

describe("includeDepthRefusal", () => {
  it("passes a chain at the limit and refuses one level more, naming the include that crosses it", () => {
    expect(includeDepthRefusal(chain(LIMIT), "main.bean")).toBeUndefined();
    expect(includeDepthRefusal(chain(LIMIT + 1), "main.bean")).toBe(
      refusal(
        `f${LIMIT}.txt`,
        `c/f${LIMIT - 1}.txt:4`,
        `c/f${LIMIT}.txt`,
        LIMIT + 1,
      ),
    );
  });

  it("refuses a chain of as many files as the service reads at the same include", () => {
    expect(includeDepthRefusal(chain(4_096), "main.bean")).toBe(
      refusal(
        `f${LIMIT}.txt`,
        `c/f${LIMIT - 1}.txt:4`,
        `c/f${LIMIT}.txt`,
        LIMIT + 1,
      ),
    );
  });

  it("counts the depth the engine loads a file at: depth first, in the order a file writes its includes", () => {
    // The engine enters c/f0.txt first and reaches c/f100.txt through it, 101
    // levels down; the second include of it is only "Duplicate filename
    // parsed". The shortest path, one level, does not count.
    const longFirst = chain(
      LIMIT + 1,
      'include "c/f0.txt"\ninclude "c/f100.txt"\n',
    );
    expect(includeDepthRefusal(longFirst, "main.bean")).toBe(
      refusal(
        `f${LIMIT}.txt`,
        `c/f${LIMIT - 1}.txt:4`,
        `c/f${LIMIT}.txt`,
        LIMIT + 1,
      ),
    );
    // Entered first from main.bean, c/f100.txt and the files below it sit 100
    // levels higher, and the chain from c/f0.txt stops where it meets them.
    const shortFirst = chain(
      LIMIT + 1,
      'include "c/f100.txt"\ninclude "c/f0.txt"\n',
    );
    expect(includeDepthRefusal(shortFirst, "main.bean")).toBeUndefined();
    // Past the limit even so: c/f600.txt is 501 levels below c/f100.txt's 1.
    const deeper = chain(
      LIMIT + 101,
      'include "c/f100.txt"\ninclude "c/f0.txt"\n',
    );
    expect(includeDepthRefusal(deeper, "main.bean")).toBe(
      refusal(
        `f${LIMIT + 100}.txt`,
        `c/f${LIMIT + 99}.txt:4`,
        `c/f${LIMIT + 100}.txt`,
        LIMIT + 1,
      ),
    );
  });

  it("names a glob include as written, and counts each file it reaches one level down", () => {
    const files = chain(LIMIT + 1);
    files[`c/f${LIMIT - 1}.txt`] = files[`c/f${LIMIT - 1}.txt`]!.replace(
      `include "f${LIMIT}.txt"`,
      `include "f${LIMIT}.t?t"`,
    );
    expect(includeDepthRefusal(files, "main.bean")).toBe(
      refusal(
        `f${LIMIT}.t?t`,
        `c/f${LIMIT - 1}.txt:4`,
        `c/f${LIMIT}.txt`,
        LIMIT + 1,
      ),
    );
    // A glob's matches are entered in sorted order, as its list file names
    // them, each one level below the glob's file. Entered first, c/a.txt
    // takes c/f100.txt and the files below it 400 levels down at most …
    const fanned = chain(LIMIT, 'include "c/[ab].txt"\n');
    fanned["c/a.txt"] = 'include "f100.txt"\n';
    fanned["c/b.txt"] = 'include "f0.txt"\n';
    expect(includeDepthRefusal(fanned, "main.bean")).toBeUndefined();
    // … and when it starts the chain instead, c/f499.txt is 501 down.
    const swapped = {
      ...fanned,
      "c/a.txt": fanned["c/b.txt"]!,
      "c/b.txt": fanned["c/a.txt"]!,
    };
    expect(includeDepthRefusal(swapped, "main.bean")).toBe(
      refusal(
        `f${LIMIT - 1}.txt`,
        `c/f${LIMIT - 2}.txt:4`,
        `c/f${LIMIT - 1}.txt`,
        LIMIT + 1,
      ),
    );
  });

  it("counts only the files the entry point reaches", () => {
    const files = chain(LIMIT + 1, "2026-01-01 open Assets:Cash\n");
    files["deep.bean"] = 'include "c/f0.txt"\n';
    expect(includeDepthRefusal(files, "main.bean")).toBeUndefined();
    expect(includeDepthRefusal(files, "deep.bean")).toBe(
      refusal(
        `f${LIMIT}.txt`,
        `c/f${LIMIT - 1}.txt:4`,
        `c/f${LIMIT}.txt`,
        LIMIT + 1,
      ).replace(/main\.bean/g, "deep.bean"),
    );
  });

  it("ends on cycles, and follows no URL, missing target or comment", () => {
    const files = chain(
      LIMIT,
      '; include "c/f0.txt"\ninclude "https://beancount.io/prices/BTC-USD"\ninclude "c/missing.txt"\ninclude "main.bean"\ninclude "c/f0.txt"\n',
    );
    // c/f300.txt includes c/f0.txt and main.bean again, closing two cycles
    // the engine reports; ten leaves put the map past the files a chain
    // over the limit needs, so it is walked.
    files["c/f300.txt"] += 'include "f0.txt"\ninclude "../main.bean"\n';
    for (let n = 0; n < 10; n += 1) files[`leaf${n}.bean`] = "";
    expect(includeDepthRefusal(files, "main.bean")).toBeUndefined();
    expect(includeDepthRefusal(files, "absent.bean")).toBeUndefined();
    // One level more, through the same cycles, is refused.
    const deeper = chain(LIMIT + 1, files["main.bean"]);
    deeper["c/f300.txt"] += 'include "f0.txt"\ninclude "../main.bean"\n';
    expect(includeDepthRefusal(deeper, "main.bean")).toBe(
      refusal(
        `f${LIMIT}.txt`,
        `c/f${LIMIT - 1}.txt:4`,
        `c/f${LIMIT}.txt`,
        LIMIT + 1,
      ),
    );
  });

  it("keeps the glob work bound of the include walk", () => {
    const files = chain(LIMIT + 1);
    files["main.bean"] = `${'include "c/*.txt"\n'.repeat(20_000)}`;
    expect(() => includeDepthRefusal(files, "main.bean")).toThrow(
      ResourceLimitReachedError,
    );
  });
});
