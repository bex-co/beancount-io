import { decodeTextUpload, UndecodableTextError } from "../decode-text-upload";

// w31-routine/412: a text upload was read as UTF-8 with replacement whatever its
// bytes were. Every fixture here is built from bytes, as the upload stores it.
const REPLACEMENT = String.fromCharCode(0xfffd);
const NUL = String.fromCharCode(0);
const csv =
  "Date,Payee,Description,Amount\r\n2026-01-05,Café Müller,Crème brûlée,-12.50\r\n";
const cp1252 = (text: string) => Buffer.from(text, "latin1");
const utf8 = (text: string) => Buffer.from(text, "utf8");
const utf16le = (text: string) => Buffer.from(text, "utf16le");
function utf16be(text: string): Buffer {
  const bytes = utf16le(text);
  for (let i = 0; i < bytes.length; i += 2) {
    [bytes[i], bytes[i + 1]] = [bytes[i + 1], bytes[i]];
  }
  return bytes;
}
const withPrefix = (prefix: number[], bytes: Buffer) =>
  Buffer.concat([Buffer.from(prefix), bytes]);
// "Łódź" in Windows-1250; Windows-1252 reads these bytes as "£ódŸ".
const LODZ_1250 = [0xa3, 0xf3, 0x64, 0x9f];

function ofx1(charsetLines: string, memo: Buffer): Buffer {
  return Buffer.concat([
    utf8(
      `OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\n${charsetLines}COMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST><STMTTRN><TRNAMT>-12.50<MEMO>`,
    ),
    memo,
    utf8(
      "</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\r\n",
    ),
  ]);
}

function refusal(bytes: Uint8Array, charset?: string): string {
  try {
    decodeTextUpload(bytes, charset);
  } catch (error) {
    expect(error).toBeInstanceOf(UndecodableTextError);
    return (error as Error).message;
  }
  throw new Error("decoded");
}

describe("decodeTextUpload reads what the bytes are", () => {
  it.each([
    ["UTF-8", utf8(csv), undefined],
    [
      "UTF-8 with its BOM",
      withPrefix([0xef, 0xbb, 0xbf], utf8(csv)),
      undefined,
    ],
    [
      "UTF-16LE with its BOM",
      withPrefix([0xff, 0xfe], utf16le(csv)),
      undefined,
    ],
    [
      "UTF-16BE with its BOM",
      withPrefix([0xfe, 0xff], utf16be(csv)),
      undefined,
    ],
    ["Windows-1252 declared by the type", cp1252(csv), "windows-1252"],
    ["Windows-1252 declared as latin1", cp1252(csv), "latin1"],
    ["undeclared Windows-1252, the fallback", cp1252(csv), undefined],
    ["UTF-8 declared by the type", utf8(csv), "UTF-8"],
    // A label TextDecoder does not know is no declaration (`file -i`).
    ["UTF-8 typed unknown-8bit", utf8(csv), "unknown-8bit"],
    ["Windows-1252 typed binary", cp1252(csv), "binary"],
  ])("%s", (_name, bytes, charset) => {
    expect(decodeTextUpload(bytes, charset)).toBe(csv);
  });

  // Node 22's TextDecoder reads 0x80-0x9F as C1 controls under windows-1252.
  it.each([undefined, "windows-1252", "iso-8859-1"])(
    "reads Windows-1252's euro sign, quotes and dashes (charset %p)",
    (charset) => {
      const memo = String.fromCodePoint(
        0x20ac,
        0x201c,
        0x201d,
        0x2013,
        0x2014,
        0x2019,
        0x0178,
      );
      const bytes = Buffer.from([0x80, 0x93, 0x94, 0x96, 0x97, 0x92, 0x9f]);
      expect(decodeTextUpload(bytes, charset)).toBe(memo);
    },
  );

  it("drops a byte-order mark and lets it win over a declared charset", () => {
    expect(
      decodeTextUpload(withPrefix([0xff, 0xfe], utf16le(csv)), "windows-1252"),
    ).toBe(csv);
  });

  it("keeps a literal U+FFFD that valid UTF-8 holds", () => {
    const text = `Date,Memo\r\n2026-01-05,Unknown ${REPLACEMENT} sign\r\n`;
    expect(decodeTextUpload(utf8(text))).toBe(text);
  });

  it("reads Windows-1250 where the type declares it, not Windows-1252", () => {
    const bytes = withPrefix([...utf8("Memo\r\n")], Buffer.from(LODZ_1250));
    expect(decodeTextUpload(bytes, "windows-1250")).toBe("Memo\r\nŁódź");
    expect(decodeTextUpload(bytes)).toBe("Memo\r\n£ódŸ");
  });

  it.each([
    [
      "CHARSET:1252",
      "ENCODING:USASCII\r\nCHARSET:1252\r\n",
      cp1252("Crème brûlée"),
      "Crème brûlée",
    ],
    [
      "CHARSET:ISO-8859-1",
      "ENCODING:USASCII\r\nCHARSET:ISO-8859-1\r\n",
      cp1252("Crème brûlée"),
      "Crème brûlée",
    ],
    [
      "CHARSET:1250",
      "ENCODING:USASCII\r\nCHARSET:1250\r\n",
      Buffer.from(LODZ_1250),
      "Łódź",
    ],
    // A UTF-8 file under a boilerplate CHARSET:1252 header read right before.
    [
      "CHARSET:1252 over UTF-8 bytes",
      "ENCODING:USASCII\r\nCHARSET:1252\r\n",
      utf8("Crème brûlée"),
      "Crème brûlée",
    ],
    // ENCODING:UTF-8 over bytes that are not falls back to Windows-1252.
    [
      "ENCODING:UTF-8 over Windows-1252 bytes",
      "ENCODING:UTF-8\r\nCHARSET:NONE\r\n",
      cp1252("Crème brûlée"),
      "Crème brûlée",
    ],
  ])("reads an OFX 1.x memo under %s", (_name, header, memo, expected) => {
    const text = decodeTextUpload(ofx1(header, memo));
    expect(text).toContain(`<MEMO>${expected}</STMTTRN>`);
    expect(text).not.toContain(REPLACEMENT);
  });

  it("reads the encoding an XML declaration names", () => {
    const bytes = Buffer.concat([
      utf8('<?xml version="1.0" encoding="windows-1250"?>\n<OFX><MEMO>'),
      Buffer.from(LODZ_1250),
      utf8("</MEMO></OFX>\n"),
    ]);
    expect(decodeTextUpload(bytes)).toContain("<MEMO>Łódź</MEMO>");
  });
});

describe("decodeTextUpload refuses bytes that are not text", () => {
  it("refuses UTF-16 without a byte-order mark, which reads as letters split by NULs", () => {
    expect(refusal(utf16le(csv))).toContain("NUL");
    expect(utf16le(csv).toString("utf8")).toContain(NUL);
  });

  it("refuses bytes Windows-1252 leaves undefined when nothing names an encoding", () => {
    expect(refusal(Buffer.from([0x41, 0x81, 0x8d, 0x0a]))).toBe(
      "its bytes are neither UTF-8 nor Windows-1252 text",
    );
  });

  it("refuses bytes that are not the charset the type declares", () => {
    expect(refusal(cp1252(csv), "utf-8")).toBe(
      "its bytes are not valid utf-8, which its type's charset=utf-8 names",
    );
  });

  it("refuses bytes that are not the UTF-16 their byte-order mark names", () => {
    // A lone high surrogate, then an odd trailing byte.
    expect(refusal(Buffer.from([0xff, 0xfe, 0x00, 0xd8, 0x41]))).toBe(
      "its bytes are not valid utf-16le, which its byte-order mark names",
    );
  });

  it("refuses bytes that are not the charset an XML declaration names", () => {
    const bytes = Buffer.concat([
      utf8('<?xml version="1.0" encoding="Shift_JIS"?>\n<OFX><MEMO>'),
      Buffer.from([0x82, 0xff]),
      utf8("</MEMO></OFX>\n"),
    ]);
    expect(refusal(bytes)).toBe(
      "its bytes are not valid shift_jis, which its own header names",
    );
  });
});
