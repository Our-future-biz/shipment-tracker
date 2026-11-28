// The Czech VAT register (registr plátců DPH) of the Ministry of Finance, read automatically (Owl Council 3, D14):
// whether a VAT payer is unreliable (nespolehlivý plátce) and the bank accounts it has published. One free public SOAP
// service; its description is https://mojedane.gov.cz/dpr/axis2/services/rozhraniCRPDPH.rozhraniCRPDPHSOAP?wsdl
// (read 27 Nov 2026): operation getStatusNespolehlivyPlatce, up to 100 DIČ (digits only, without "CZ") per call;
// statusCode 0 OK, 1 OK but only the first 100, 2 the nightly outage 0:00-0:10, 3 unavailable; per payer
// nespolehlivyPlatce ANO / NE / NENALEZEN and the published accounts (standardniUcet predcisli-cislo/kodBanky or
// nestandardniUcet cislo, with datumZverejneniUkonceni once no longer published).

export const VAT_REGISTER_URL = "https://mojedane.gov.cz/dpr/axis2/services/rozhraniCRPDPH.rozhraniCRPDPHSOAP";
const NS = "http://adis.mfcr.cz/rozhraniCRPDPH/";
const ACTION = `${NS}getStatusNespolehlivyPlatce`;
export const VAT_REGISTER_BATCH = 100;
const TIMEOUT_MS = 15_000;

export type VatRegisterStatus = "reliable" | "unreliable" | "not_found";

export interface VatRegisterEntry {
  /** The DIČ as asked, with "CZ" */
  dic: string;
  status: VatRegisterStatus;
  /** Its published accounts now ("19-2235210247/0100", or an IBAN as published) */
  accounts: string[];
  /** yyyy-mm-dd it was published as unreliable; null otherwise */
  unreliableSince: string | null;
}

/** The digits the register asks by: a Czech DIČ ("CZ12345678", "cz 12345678") without its prefix; null for anything else. */
export function registerDigits(dic: string): string | null {
  const m = /^CZ(\d{8,10})$/.exec(dic.replace(/\s+/g, "").toUpperCase());
  return m ? m[1]! : null;
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The SOAP request for these DIČ (digits only). */
export function statusRequest(digits: readonly string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:roz="${NS}">`,
    "<soapenv:Body>",
    "<roz:StatusNespolehlivyPlatceRequest>",
    ...digits.map((d) => `<roz:dic>${escape(d)}</roz:dic>`),
    "</roz:StatusNespolehlivyPlatceRequest>",
    "</soapenv:Body>",
    "</soapenv:Envelope>",
  ].join("");
}

/** The attributes of one start tag ("<ns:ucet a="1" b='2'>"). */
function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    const name = m[1]!.includes(":") ? m[1]!.split(":").pop()! : m[1]!;
    out[name] = (m[3] ?? m[4] ?? "").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }
  return out;
}

/** Each element `name` (any namespace prefix): its start tag's attributes and what is inside it ("" when self-closed). */
function elements(xml: string, name: string): { attrs: Record<string, string>; inner: string }[] {
  const out: { attrs: Record<string, string>; inner: string }[] = [];
  const open = new RegExp(`<((?:[\\w.-]+:)?${name})(\\s[^>]*?)?(/?)>`, "g");
  let m: RegExpExecArray | null;
  while ((m = open.exec(xml))) {
    const attrs = attrsOf(m[2] ?? "");
    if (m[3] === "/") {
      out.push({ attrs, inner: "" });
      continue;
    }
    const close = xml.indexOf(`</${m[1]}>`, open.lastIndex);
    const inner = close >= 0 ? xml.slice(open.lastIndex, close) : "";
    out.push({ attrs, inner });
    if (close >= 0) open.lastIndex = close;
  }
  return out;
}

/** An answer the register gave: its status code, and each payer it knows of. */
export function parseStatusResponse(xml: string): { statusCode: number; statusText: string; entries: VatRegisterEntry[] } {
  const status = elements(xml, "status")[0]?.attrs ?? {};
  const statusCode = Number(status.statusCode ?? NaN);
  const entries = elements(xml, "statusPlatceDPH").flatMap(({ attrs, inner }): VatRegisterEntry[] => {
    const flag = attrs.nespolehlivyPlatce ?? "";
    // Only the three answers the register documents are read (Test Council S7-22). An empty or new value used to be
    // taken as "not found", which wrote "not unreliable" and cleared the unreliable flag; now the payer is left out, as
    // one missing from the answer: nothing is written and the last check stays as it was.
    if (flag !== "ANO" && flag !== "NE" && flag !== "NENALEZEN") return [];
    const accounts = elements(inner, "ucet")
      // An account no longer published has an end day: it is not one to pay into.
      .filter((u) => !u.attrs.datumZverejneniUkonceni)
      .flatMap((u) => {
        const std = elements(u.inner, "standardniUcet")[0]?.attrs;
        if (std?.cislo && std.kodBanky) return [`${std.predcisli ? `${std.predcisli}-` : ""}${std.cislo}/${std.kodBanky}`];
        const other = elements(u.inner, "nestandardniUcet")[0]?.attrs;
        return other?.cislo ? [other.cislo.replace(/\s+/g, "")] : [];
      });
    return [
      {
        dic: `CZ${attrs.dic ?? ""}`,
        status: flag === "ANO" ? "unreliable" : flag === "NE" ? "reliable" : "not_found",
        accounts: [...new Set(accounts)],
        unreliableSince: flag === "ANO" ? (attrs.datumZverejneniNespolehlivosti ?? null) : null,
      },
    ];
  });
  return { statusCode, statusText: status.statusText ?? "", entries };
}

/** The register's answer for these DIČ (each with "CZ"), at most 100 per call; throws when it cannot be read. */
export async function readVatRegister(dics: readonly string[], fetchImpl: typeof fetch = fetch): Promise<VatRegisterEntry[]> {
  const digits = [...new Set(dics.map(registerDigits).filter((d): d is string => !!d))];
  const out: VatRegisterEntry[] = [];
  for (let i = 0; i < digits.length; i += VAT_REGISTER_BATCH) {
    const batch = digits.slice(i, i + VAT_REGISTER_BATCH);
    const res = await fetchImpl(VAT_REGISTER_URL, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${ACTION}"` },
      body: statusRequest(batch),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`The VAT register answered ${res.status}`);
    const parsed = parseStatusResponse(await res.text());
    if (parsed.statusCode !== 0 && parsed.statusCode !== 1) throw new Error(`The VAT register is not available now (${parsed.statusCode} ${parsed.statusText})`);
    out.push(...parsed.entries);
  }
  return out;
}
