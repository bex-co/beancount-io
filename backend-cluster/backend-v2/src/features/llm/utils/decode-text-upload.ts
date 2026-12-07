/**
 * Why a text upload's bytes are not text in any encoding it names or the
 * parse falls back to. `parseFile` refuses the upload as bad input before the
 * model and any charge (w31-routine/412).
 */
export class UndecodableTextError extends Error {}

const BYTE_ORDER_MARKS: readonly { bytes: number[]; encoding: string }[] = [
  { bytes: [0xef, 0xbb, 0xbf], encoding: "utf-8" },
  { bytes: [0xff, 0xfe], encoding: "utf-16le" },
  { bytes: [0xfe, 0xff], encoding: "utf-16be" },
];

/**
 * The text of a text upload (CSV, OFX, QIF, XML), decoded from its bytes.
 * `fetch().text()` read every upload as UTF-8 and replaced what was not, so
 * a Windows-1252 OFX or CSV reached the model as `Caf� M�ller`, a UTF-16 CSV
 * as letters split by NULs, and grounding then blanked the descriptions the
 * model had read right (w31-routine/412). The first of these that applies decides:
 *
 * 1. A byte-order mark: UTF-8, UTF-16LE or UTF-16BE. It wins over any
 *    declaration, as in the WHATWG Encoding standard and XML.
 * 2. The stored type's `charset` parameter (`text/csv; charset=windows-1252`),
 *    which the uploader chose for this file. A label `TextDecoder` does not
 *    know (`file -i`'s `unknown-8bit`) is not a declaration.
 * 3. UTF-8, when the bytes are valid UTF-8. A legacy charset the file
 *    declares itself does not override it: banks write the OFX header as
 *    boilerplate, and a UTF-8 file that says `CHARSET:1252` read right before.
 * 4. The charset the file declares itself: an OFX 1.x header's `ENCODING:`
 *    and `CHARSET:`, or an XML declaration's `encoding=`.
 * 5. Windows-1252.
 *
 * Each decodes strictly. Bytes the chosen encoding does not define, including
 * Windows-1252's five undefined bytes, and text holding NUL (UTF-16 without
 * a byte-order mark, a binary file) throw `UndecodableTextError`.
 */
export function decodeTextUpload(bytes: Uint8Array, charset?: string): string {
  const bom = BYTE_ORDER_MARKS.find(({ bytes: mark }) =>
    mark.every((byte, index) => bytes[index] === byte),
  );
  if (bom) return decodeStrictly(bytes, bom.encoding, "its byte-order mark");
  const declared = knownEncoding(charset);
  if (declared)
    return decodeStrictly(bytes, declared, `its type's charset=${charset}`);
  const utf8 = tryDecode(bytes, "utf-8");
  if (utf8 !== undefined) return withoutNul(utf8);
  const own = knownEncoding(charsetDeclaredInFile(bytes));
  if (own && own !== "utf-8")
    return decodeStrictly(bytes, own, "its own header");
  return decodeStrictly(bytes, "windows-1252");
}

/** `TextDecoder`'s name for a charset label, or undefined when it has none. */
function knownEncoding(label: string | undefined): string | undefined {
  if (!label) return undefined;
  try {
    return new TextDecoder(label).encoding;
  } catch {
    return undefined;
  }
}

function tryDecode(bytes: Uint8Array, encoding: string): string | undefined {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** C1 controls: what a legacy decoder yields for a byte its charset leaves undefined. */
const C1_CONTROL = /[\u0080-\u009f]/u;

/**
 * Windows-1252's bytes 0x80 to 0x9F, as the WHATWG Encoding standard maps
 * them, with 0 for the five it leaves undefined. Each other byte is its own
 * code point, as in ISO-8859-1. Node 22's `TextDecoder("windows-1252")`
 * decodes these bytes as ISO-8859-1's C1 controls (0x80 as U+0080, not €),
 * so the parse maps them itself.
 */
const WINDOWS_1252_80_TO_9F = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d,
  0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e,
  0x0178,
];

/** `bytes` in Windows-1252, or undefined when one is a byte it leaves undefined. */
function decodeWindows1252(bytes: Uint8Array): string | undefined {
  let undefinedByte = false;
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .toString("latin1")
    .replace(/[\u0080-\u009f]/gu, (control) => {
      const codePoint = WINDOWS_1252_80_TO_9F[control.charCodeAt(0) - 0x80];
      if (codePoint === 0) undefinedByte = true;
      return String.fromCharCode(codePoint);
    });
  return undefinedByte ? undefined : text;
}

/**
 * `bytes` in `encoding`, which `namedBy` names; the Windows-1252 fallback has
 * no one naming it.
 */
function decodeStrictly(
  bytes: Uint8Array,
  encoding: string,
  namedBy?: string,
): string {
  const text =
    encoding === "windows-1252"
      ? decodeWindows1252(bytes)
      : tryDecode(bytes, encoding);
  const legacy = !encoding.startsWith("utf-");
  if (text === undefined || (legacy && C1_CONTROL.test(text))) {
    throw new UndecodableTextError(
      namedBy
        ? `its bytes are not valid ${encoding}, which ${namedBy} names`
        : "its bytes are neither UTF-8 nor Windows-1252 text",
    );
  }
  return withoutNul(text);
}

function withoutNul(text: string): string {
  if (text.includes("\u0000")) {
    throw new UndecodableTextError(
      "it holds NUL characters, as UTF-16 without a byte-order mark or a binary file does",
    );
  }
  return text;
}

/**
 * The charset a file names in its own first bytes, which are ASCII whatever
 * follows: an XML declaration's `encoding=` (OFX 2, QFX), or an OFX 1.x SGML
 * header's `ENCODING:` (`UTF-8`, or `USASCII` with a `CHARSET:` of `1252`,
 * `ISO-8859-1` or `NONE`). A bare code page `1250` is the label `cp1250`.
 */
function charsetDeclaredInFile(bytes: Uint8Array): string | undefined {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  const xml = /^\s*<\?xml\s[^>]*?\bencoding\s*=\s*["']([^"']+)["']/u.exec(head);
  if (xml) return xml[1];
  if (!/^\s*OFXHEADER\s*:/iu.test(head)) return undefined;
  const header = head.split("<")[0];
  const field = (name: string) =>
    new RegExp(`(?:^|\\s)${name}\\s*:\\s*([^\\s<]+)`, "iu").exec(header)?.[1];
  if (/^(?:utf-?8|unicode)$/iu.test(field("ENCODING") ?? "")) return "utf-8";
  const charset = field("CHARSET");
  if (!charset || /^none$/iu.test(charset)) return undefined;
  return /^\d+$/u.test(charset) ? `cp${charset}` : charset;
}
