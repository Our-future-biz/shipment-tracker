import { describe, expect, it, vi } from "vitest";
import { parseStatusResponse, readVatRegister, registerDigits, statusRequest, VAT_REGISTER_URL } from "./vatRegister";

// The Czech VAT register read automatically (Owl Council 3, D14 (b)); answers shaped as its WSDL describes them.

const answer = (body: string, code = 0, text = "OK") =>
  `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>` +
  `<StatusNespolehlivyPlatceResponse xmlns="http://adis.mfcr.cz/rozhraniCRPDPH/"><status statusCode="${code}" statusText="${text}"/>${body}</StatusNespolehlivyPlatceResponse>` +
  `</soapenv:Body></soapenv:Envelope>`;

const reliable = `<statusPlatceDPH dic="12345678" nespolehlivyPlatce="NE" cisloFu="451"><zverejneneUcty>
  <ucet datumZverejneni="2013-04-01"><standardniUcet predcisli="19" cislo="2235210247" kodBanky="0100"/></ucet>
  <ucet datumZverejneni="2020-01-02"><nestandardniUcet cislo="SK31 1200 0000 1987 4263 7541"/></ucet>
  <ucet datumZverejneni="2015-03-03" datumZverejneniUkonceni="2019-12-31"><standardniUcet cislo="111" kodBanky="0800"/></ucet>
</zverejneneUcty></statusPlatceDPH>`;
const unreliable = `<statusPlatceDPH dic="87654321" nespolehlivyPlatce="ANO" datumZverejneniNespolehlivosti="2026-10-01"/>`;
const missing = `<statusPlatceDPH dic="11111111" nespolehlivyPlatce="NENALEZEN"/>`;

describe("asking the register", () => {
  it("asks by a Czech DIČ's digits only", () => {
    expect(registerDigits("CZ12345678")).toBe("12345678");
    expect(registerDigits("cz 1234567890")).toBe("1234567890");
    expect(registerDigits("SK2020123456")).toBeNull();
    expect(registerDigits("12345678")).toBeNull();
    const xml = statusRequest(["12345678", "87654321"]);
    expect(xml).toContain('xmlns:roz="http://adis.mfcr.cz/rozhraniCRPDPH/"');
    expect(xml).toContain("<roz:StatusNespolehlivyPlatceRequest><roz:dic>12345678</roz:dic><roz:dic>87654321</roz:dic></roz:StatusNespolehlivyPlatceRequest>");
  });
});

describe("reading its answer", () => {
  it("a reliable payer with its published accounts, an ended one left out", () => {
    const { statusCode, entries } = parseStatusResponse(answer(reliable));
    expect(statusCode).toBe(0);
    expect(entries).toEqual([{ dic: "CZ12345678", status: "reliable", accounts: ["19-2235210247/0100", "SK3112000000198742637541"], unreliableSince: null }]);
  });

  it("an unreliable payer with the day it was published, and one not in the register", () => {
    expect(parseStatusResponse(answer(unreliable + missing)).entries).toEqual([
      { dic: "CZ87654321", status: "unreliable", accounts: [], unreliableSince: "2026-10-01" },
      { dic: "CZ11111111", status: "not_found", accounts: [], unreliableSince: null },
    ]);
  });

  it("reads prefixed elements too", () => {
    const prefixed = answer(reliable).replace(/<(\/?)(status|statusPlatceDPH|zverejneneUcty|ucet|standardniUcet|nestandardniUcet)\b/g, "<$1ns2:$2");
    expect(parseStatusResponse(prefixed).entries[0]!.accounts).toEqual(["19-2235210247/0100", "SK3112000000198742637541"]);
  });
});

describe("calling it", () => {
  it("posts the SOAP request, at most 100 DIČ a call, and gathers the answers", async () => {
    const fetchImpl = vi.fn(async (_url: string, init: { body: string; headers: Record<string, string> }) => {
      expect(init.headers.SOAPAction).toBe('"http://adis.mfcr.cz/rozhraniCRPDPH/getStatusNespolehlivyPlatce"');
      const asked = [...init.body.matchAll(/<roz:dic>(\d+)<\/roz:dic>/g)].map((m) => m[1]);
      return new Response(answer(asked.map((d) => `<statusPlatceDPH dic="${d}" nespolehlivyPlatce="NE"/>`).join("")), { status: 200 });
    });
    const dics = Array.from({ length: 150 }, (_, i) => `CZ${String(10_000_000 + i)}`);
    const entries = await readVatRegister([...dics, "SK2020123456", dics[0]!], fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0]![0]).toBe(VAT_REGISTER_URL);
    expect(entries).toHaveLength(150);
  });

  it("throws when the register is down or refuses", async () => {
    await expect(readVatRegister(["CZ12345678"], (async () => new Response(answer("", 3, "Služba nedostupná"), { status: 200 })) as unknown as typeof fetch)).rejects.toThrow(/not available now \(3/);
    await expect(readVatRegister(["CZ12345678"], (async () => new Response("", { status: 503 })) as unknown as typeof fetch)).rejects.toThrow("The VAT register answered 503");
  });
});

// Test Council S7-22: an answer the register never gave before must not read as "not found" - that cleared the unreliable flag.
describe("a status the register does not document", () => {
  it("leaves the payer out of the answer: nothing is written for it", () => {
    const odd = `<statusPlatceDPH dic="22222222" nespolehlivyPlatce=""/><statusPlatceDPH dic="33333333" nespolehlivyPlatce="NEZNAMY"/><statusPlatceDPH dic="44444444"/>`;
    expect(parseStatusResponse(answer(odd)).entries).toEqual([]);
    expect(parseStatusResponse(answer(odd + missing)).entries).toEqual([{ dic: "CZ11111111", status: "not_found", accounts: [], unreliableSince: null }]);
  });
});
