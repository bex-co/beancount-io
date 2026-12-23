import {
  readPktLine,
  stripServicePreamble,
  parseGitProtocol,
  RequestSplitter,
  type Split,
} from "../git-http-bridge";

const pkt = (s: string) => (s.length + 4).toString(16).padStart(4, "0") + s;

describe("readPktLine", () => {
  it("reads a payload line", () => {
    const line = readPktLine(Buffer.from(pkt("want abc\n")), 0);
    expect(line?.payload?.toString()).toBe("want abc\n");
  });

  it.each([
    ["0000", "flush"],
    ["0001", "delim"],
    ["0002", "response-end"],
  ])("recognises %s as %s", (bytes, special) => {
    expect(readPktLine(Buffer.from(bytes), 0)?.special).toBe(special);
  });

  it("returns null when the line is not fully buffered yet", () => {
    expect(readPktLine(Buffer.from("0010abc"), 0)).toBeNull();
    expect(readPktLine(Buffer.from("00"), 0)).toBeNull();
  });

  it("returns undefined for bytes that are not a pkt-line", () => {
    // Distinct from null on purpose: "not a pkt-line" must be refused, while
    // "not yet complete" means keep reading. Conflating them would either hang
    // on garbage or forward a body we could not parse.
    expect(readPktLine(Buffer.from("xxxxdata"), 0)).toBeUndefined();
    expect(readPktLine(Buffer.from("0003ab"), 0)).toBeUndefined();
  });
});

describe("stripServicePreamble", () => {
  // Captured from Gitea 1.24.x rather than hand-written, so the test breaks if
  // the real shape ever changes.
  const V0 =
    "001e# service=git-upload-pack\n" +
    "0000" +
    "014c44250678683cd82ac679f619ff396e854d1994d3 HEAD\0multi_ack thin-pack\n" +
    "0000";
  const V2 =
    "001e# service=git-upload-pack\n" +
    "0000" +
    "000eversion 2\n" +
    "001bagent=git/2.49.1-Linux\n" +
    "0013ls-refs=unborn\n" +
    "0000";

  it("removes the preamble and its flush from a v0 advertisement", () => {
    const out = stripServicePreamble(Buffer.from(V0)).toString();
    expect(out.startsWith("014c4425")).toBe(true);
    expect(out).not.toContain("# service=");
  });

  it("removes the preamble from a v2 advertisement too", () => {
    const out = stripServicePreamble(Buffer.from(V2)).toString();
    expect(out.startsWith("000eversion 2")).toBe(true);
  });

  it("leaves an advertisement that has no preamble alone", () => {
    // What SSH itself sends. Passing it through unchanged is what makes this
    // safe to apply unconditionally.
    const ssh =
      "0144ffa97c1e1b06a7712ae6f4d406a4f7d18faac114 HEAD\0multi_ack\n0000";
    expect(stripServicePreamble(Buffer.from(ssh)).toString()).toBe(ssh);
  });

  it("leaves bytes alone when the preamble is not followed by a flush", () => {
    const odd = "001e# service=git-upload-pack\n" + pkt("unexpected\n");
    expect(stripServicePreamble(Buffer.from(odd)).toString()).toBe(odd);
  });
});

describe("parseGitProtocol", () => {
  it.each([
    [undefined, "v0"],
    ["", "v0"],
    ["version=2", "v2"],
    ["version=2:key=value", "v2"],
    ["key=value:version=2", "v2"],
    ["version=1", "v0"],
  ])("reads %s as %s", (value, expected) => {
    expect(parseGitProtocol(value as string | undefined)).toBe(expected);
  });
});

/** Feeds `bytes` to a fresh splitter in pieces of `size`, collecting what it produced. */
function splitAll(
  bytes: string | Buffer,
  protocol: "v0" | "v2",
  write: boolean,
  size = Infinity,
): Split[] {
  const buf = Buffer.from(bytes);
  const splitter = new RequestSplitter(protocol, write, 1024 * 1024);
  const results: Split[] = [];
  for (let i = 0; i < buf.length; i += size) {
    let chunk: Buffer = buf.subarray(i, i + size);
    for (;;) {
      const split = splitter.push(chunk);
      results.push(split);
      if (split.kind !== "request" || split.rest.length === 0) break;
      chunk = split.rest;
    }
  }
  return results;
}

/** The requests in what `splitAll` produced, as text. */
function requests(results: Split[]) {
  return results.flatMap((r) =>
    r.kind === "request"
      ? [{ body: r.body.toString(), needsNegotiation: r.needsNegotiation }]
      : [],
  );
}

describe("RequestSplitter", () => {
  it("ends a v2 command at its flush and hands back what follows", () => {
    const req = pkt("command=ls-refs\n") + pkt("agent=git/2.43\n") + "0000";
    const [found] = splitAll(req + "trailing", "v2", false);
    expect(found).toEqual({
      kind: "request",
      body: Buffer.from(req),
      needsNegotiation: false,
      rest: Buffer.from("trailing"),
    });
  });

  it("carries a fresh v0 clone: wants, flush, then done", () => {
    // The real byte order, which an earlier version of this test got wrong by
    // putting `done` before the flush. That mistake made the test pass while a
    // genuine v0 clone was refused, and only a real Gitea caught it. A fresh
    // clone must be read PAST the flush that ends the want list.
    const req = pkt("want abc\n") + "0000" + pkt("done\n");
    expect(requests(splitAll(req, "v0", false))).toEqual([
      { body: req, needsNegotiation: false },
    ]);
  });

  it("keeps reading after the want list's flush rather than stopping there", () => {
    const wantsOnly = pkt("want abc\n") + "0000";
    expect(splitAll(wantsOnly, "v0", false)).toEqual([{ kind: "partial" }]);
  });

  it("refuses a v0 fetch the moment it sees a have", () => {
    // Forwarding it as one POST looked like it worked and did not: against a
    // real Gitea the fetch exited 0 and updated nothing, leaving the client
    // silently stale. Refusing is the safe answer.
    const req = pkt("want abc\n") + "0000" + pkt("have dead\n");
    expect(requests(splitAll(req, "v0", false))).toEqual([
      { body: req, needsNegotiation: true },
    ]);
  });

  it("flags a second v0 flush even with no have in between", () => {
    // Belt and braces: a client that closes a round without saying anything is
    // still waiting for an ACK, and there is no conversation to continue.
    const req = pkt("want abc\n") + "0000" + "0000";
    expect(requests(splitAll(req, "v0", false))).toEqual([
      { body: req, needsNegotiation: true },
    ]);
  });

  it("asks for more bytes when the request is incomplete", () => {
    expect(splitAll(pkt("want abc\n"), "v2", false)).toEqual([
      { kind: "partial" },
    ]);
  });

  it("refuses bytes that are not pkt-lines", () => {
    expect(splitAll("not-a-pkt-line", "v2", false)).toEqual([
      { kind: "unreadable" },
    ]);
  });

  it("carries a v2 command containing a delimiter packet", () => {
    // `0001` separates arguments from capabilities and must not be mistaken for
    // the end of the command.
    const req = pkt("command=fetch\n") + "0001" + pkt("want abc\n") + "0000";
    expect(requests(splitAll(req, "v2", false))).toEqual([
      { body: req, needsNegotiation: false },
    ]);
  });

  it("ends a push at the command list's flush, with the pack still to come", () => {
    // A push is one request and has nothing to negotiate: the flush closes the
    // command list and the pack follows in the same body. Treating that flush
    // like a fetch's would refuse every push.
    const cmds = pkt("old new refs/heads/main\0report-status\n") + "0000";
    const [found] = splitAll(cmds + "PACKDATA", "v0", true);
    expect(found).toEqual({
      kind: "request",
      body: Buffer.from(cmds),
      needsNegotiation: false,
      rest: Buffer.from("PACKDATA"),
    });
  });

  it("splits two v2 commands sent together into two requests", () => {
    const lsRefs = pkt("command=ls-refs\n") + "0000";
    const fetch = pkt("command=fetch\n") + "0001" + pkt("done\n") + "0000";
    const results = splitAll(lsRefs + fetch, "v2", false);
    expect(requests(results)).toEqual([
      { body: lsRefs, needsNegotiation: false },
      { body: fetch, needsNegotiation: false },
    ]);
    expect(results).toHaveLength(2);
  });

  describe("however the bytes arrive", () => {
    const cases: [string, string, "v0" | "v2", boolean][] = [
      ["a v0 clone", pkt("want abc\n") + "0000" + pkt("done\n"), "v0", false],
      [
        "a v0 fetch that negotiates",
        pkt("want abc\n") + "0000" + pkt("have dead\n") + pkt("done\n"),
        "v0",
        false,
      ],
      [
        "two v2 commands",
        pkt("command=ls-refs\n") +
          "0000" +
          pkt("command=fetch\n") +
          "0001" +
          pkt("want abc\n") +
          "0000",
        "v2",
        false,
      ],
      [
        "a push and its pack",
        pkt("old new refs/heads/main\0report-status\n") + "0000PACKDATA",
        "v0",
        true,
      ],
    ];

    it.each(cases)(
      "reads %s fed one byte at a time exactly as in one chunk",
      (_label, bytes, protocol, write) => {
        const whole = splitAll(bytes, protocol, write);
        const byByte = splitAll(bytes, protocol, write, 1);
        expect(requests(byByte)).toEqual(requests(whole));
      },
    );

    it("finds a boundary split across two chunks, at every split point", () => {
      const req = pkt("command=ls-refs\n") + pkt("agent=git/2.43\n") + "0000";
      for (let at = 1; at < req.length; at++) {
        const splitter = new RequestSplitter("v2", false, 1024);
        expect(splitter.push(Buffer.from(req.slice(0, at)))).toEqual({
          kind: "partial",
        });
        expect(splitter.push(Buffer.from(req.slice(at) + "next"))).toEqual({
          kind: "request",
          body: Buffer.from(req),
          needsNegotiation: false,
          rest: Buffer.from("next"),
        });
      }
    });
  });

  it("refuses a request that grows past its limit without ending", () => {
    const wants = pkt("want abc\n").repeat(20);
    const splitter = new RequestSplitter("v2", false, wants.length - 1);
    expect(splitter.push(Buffer.from(wants))).toEqual({ kind: "too-large" });
  });

  it("starts the next request from nothing once one ends", () => {
    // Each request is held to the limit on its own, and an earlier one's
    // bytes neither count towards it nor reappear in the next body.
    const one = pkt("command=ls-refs\n") + "0000";
    const splitter = new RequestSplitter("v2", false, one.length + 1);
    for (let round = 0; round < 3; round++) {
      expect(splitter.push(Buffer.from(one))).toMatchObject({
        kind: "request",
        body: Buffer.from(one),
      });
    }
  });

  it("copies and decodes each byte a bounded number of times, however the request is split", () => {
    // Re-joining everything received and re-reading it from the start on each
    // chunk made a request sent a byte at a time cost quadratic CPU on the
    // event loop every API surface shares. What a byte costs here is copying
    // it and decoding it, so both are counted against what was received.
    const bytes = Buffer.from(
      pkt("want " + "a".repeat(40) + "\n").repeat(300) + "0000" + pkt("done\n"),
    );
    const splitter = new RequestSplitter("v0", false, 8 * 1024 * 1024);
    const concat = jest.spyOn(Buffer, "concat");
    const copy = jest.spyOn(Buffer.prototype, "copy");
    const decode = jest.spyOn(Buffer.prototype, "toString");
    let result: Split = { kind: "partial" };
    let touched: number;
    try {
      for (let i = 0; i < bytes.length; i++) {
        result = splitter.push(bytes.subarray(i, i + 1));
      }
      touched =
        sum(concat.mock.results.map((r) => (r.value as Buffer).length)) +
        sum(copy.mock.results.map((r) => r.value as number)) +
        sum(decode.mock.contexts.map((buf) => (buf as Buffer).length));
    } finally {
      concat.mockRestore();
      copy.mockRestore();
      decode.mockRestore();
    }

    expect(result).toMatchObject({ kind: "request", needsNegotiation: false });
    // Each byte is copied in once and again at most once per doubling, the
    // four-byte length of a line not yet complete is read once per chunk, and
    // each v0 line is decoded once it is. Re-joining and rescanning per chunk
    // would be hundreds of times this.
    expect(touched).toBeLessThan(10 * bytes.length);
  });
});

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
