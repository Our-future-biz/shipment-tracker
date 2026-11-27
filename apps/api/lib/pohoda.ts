// The parts of a Pohoda (Stormware) XML import file every exporter shares: the namespaces, text made safe for
// XML and cut to a field's length, a small indenting writer, and the Windows-1250 bytes Pohoda imports
// (services/invoicing/lib/pohodaXml for issued invoices, services/trucking/lib/pohodaReceived for haulier
// invoices). Pure.

export const POHODA_NS = {
  dat: "http://www.stormware.cz/schema/version_2/data.xsd",
  inv: "http://www.stormware.cz/schema/version_2/invoice.xsd",
  typ: "http://www.stormware.cz/schema/version_2/type.xsd",
} as const;

export const POHODA_APPLICATION = "Shipment Tracker";
export const POHODA_ENCODING = "Windows-1250";

// XML 1.0 allows tab, line feed, carriage return and U+0020 upwards (without the surrogates and U+FFFE/U+FFFF).
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Text or an attribute value made safe for XML: & < > " ' escaped, characters XML may not hold dropped. */
export function escapeXml(value: string): string {
  return value
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** At most `max` characters (whole characters, so a letter outside the BMP is never cut in half), trimmed. */
export function cut(value: string, max: number): string {
  const chars = [...(value ?? "").replace(/\s+/g, " ").trim()];
  return chars.length <= max ? chars.join("") : chars.slice(0, max).join("").trim();
}

export class Xml {
  private out: string[] = [];
  private depth = 0;
  open(tag: string, attrs: Record<string, string> = {}) {
    this.out.push(`${"  ".repeat(this.depth)}<${tag}${attrText(attrs)}>`);
    this.depth++;
    return this;
  }
  close(tag: string) {
    this.depth--;
    this.out.push(`${"  ".repeat(this.depth)}</${tag}>`);
    return this;
  }
  /** An element with text; left out when the text is empty. */
  leaf(tag: string, text: string, attrs: Record<string, string> = {}) {
    if (text === "") return this;
    this.out.push(`${"  ".repeat(this.depth)}<${tag}${attrText(attrs)}>${escapeXml(text)}</${tag}>`);
    return this;
  }
  /** <tag><typ:ids>code</typ:ids></tag> — a reference to one of Pohoda's lists by its code. */
  ref(tag: string, ids: string) {
    if (!ids) return this;
    return this.open(tag).leaf("typ:ids", ids).close(tag);
  }
  toString() {
    return this.out.join("\n");
  }
}

const attrText = (attrs: Record<string, string>) =>
  Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
    .join("");

// ── Windows-1250 ──────────────────────────────────────────────────────────────

let toCp1250: Map<number, number> | null = null;

/** Unicode code point → Windows-1250 byte for 0x80–0xFF, read from the platform's own decoder (WHATWG windows-1250). */
function cp1250Table(): Map<number, number> {
  if (toCp1250) return toCp1250;
  const decoder = new TextDecoder("windows-1250");
  const map = new Map<number, number>();
  for (let b = 0x80; b <= 0xff; b++) {
    const cp = decoder.decode(Uint8Array.of(b)).codePointAt(0)!;
    // The bytes Windows-1250 leaves undefined decode to C1 controls; XML text has no use for them.
    if (cp >= 0xa0 && cp !== 0xfffd) map.set(cp, b);
  }
  toCp1250 = map;
  return map;
}

/**
 * The XML text as Windows-1250 bytes. ASCII stays as it is; Czech letters (and the rest of Windows-1250) become their
 * byte; any other character becomes an XML character reference, so nothing is lost or turned into "?". Only for the
 * output of buildPohodaXml (its markup is ASCII, so a reference only ever lands in text or an attribute value).
 */
export function encodeWindows1250(xml: string): Buffer {
  const table = cp1250Table();
  const bytes: number[] = [];
  for (const ch of xml) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) {
      bytes.push(cp);
      continue;
    }
    const b = table.get(cp);
    if (b !== undefined) bytes.push(b);
    else for (const c of `&#${cp};`) bytes.push(c.charCodeAt(0));
  }
  return Buffer.from(bytes);
}

