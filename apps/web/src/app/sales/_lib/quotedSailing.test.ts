import { describe, expect, it } from "vitest";
import { BOX_COVERED_CODES as SERVER_CODES } from "../../../../../api/services/invoicing/lib/coLoadingMoney";
import { asCompanyDetails } from "./companyDetails";
import { quoteDocument } from "./printQuote";
import { pickSections } from "./quoteSections";
import { BOX_COVERED_CODES, draftChangeWords, floorWords, freeSpaceWords, pickSailing, quotedSailing, quotedSailingChange, quotedSailingWords, quoteEarnsPerWm, sentChangeWords, sentQuoteSailing } from "./quotedSailing";
import type { SalesQuoteData } from "./types";

const live = { id: "s1", serviceId: "svc", vessel: "WEEK 5", voyage: "", stage: "open", cutoffDate: "2027-01-28", cutoffTime: "14:00", departureDate: "2027-02-02" };
const picked = pickSailing(live);
const TODAY = "2027-01-20";
const quote: SalesQuoteData = { serviceType: "Sea LCL", coLoadingServiceId: "svc", coLoadingSailing: picked };

describe("the sailing a quote is made for (Council Outlay 19, S6)", () => {
  it("counts only on a Sea LCL quote that still names its service", () => {
    expect(quotedSailing(quote)).toEqual(picked);
    expect(quotedSailing({ ...quote, serviceType: "Sea FCL" })).toBeNull();
    expect(quotedSailing({ ...quote, coLoadingServiceId: "other" })).toBeNull();
    expect(quotedSailing({ ...quote, coLoadingServiceId: undefined })).toBeNull();
  });

  it("is one line to the customer, with the dates it was picked with", () => {
    expect(quotedSailingWords(picked)).toBe("Quoted for sailing WEEK 5: cargo in by 28.01.2027 14:00, departure 02.02.2027, subject to space.");
    expect(quotedSailingWords({ ...picked, cutoffDate: null, departureDate: null })).toBe("Quoted for sailing WEEK 5: subject to space.");
  });

  it("is printed on the quotation, and the service's minimum is not", () => {
    const exchange: Parameters<typeof quoteDocument>[2] = { rates: { CZK: 1 }, isError: false, isLoading: false, roePct: 100, fixingDate: "" };
    const print = (data: SalesQuoteData) => quoteDocument("Q1", data, exchange, { status: "ready", details: asCompanyDetails({}) }, { users: [], isLoading: false }, { where: {}, isLoading: false }).html ?? "";
    expect(print(quote)).toContain("Quoted for sailing WEEK 5: cargo in by 28.01.2027 14:00");
    expect(print(quote)).not.toContain("must earn");
    expect(print({ ...quote, coLoadingServiceId: "other" })).not.toContain("Quoted for sailing");
  });

  it("is not carried to another quote with the routing", () => {
    expect(pickSections(quote, ["routing", "shipment"])).not.toHaveProperty("coLoadingSailing");
  });

  it("says what has changed since, with the new dates to take", () => {
    expect(quotedSailingChange(picked, live, TODAY)).toBeNull();
    expect(quotedSailingChange(picked, { ...live, departureDate: "2027-02-05" }, TODAY)).toEqual({ text: "WEEK 5 has changed since it was picked: departure 05.02.2027, was 02.02.2027.", moved: true });
    expect(quotedSailingChange(picked, { ...live, vessel: "MSC Anna", voyage: "1W", cutoffTime: "" }, TODAY)?.text).toBe("WEEK 5 has changed since it was picked: it is now MSC Anna 1W; cut-off 28.01.2027, was 28.01.2027 14:00.");
  });

  it("asks for another one when it takes no cargo any more", () => {
    for (const [now, words] of [
      [null, "no longer there"],
      [{ ...live, stage: "departed" }, "has left"],
      [{ ...live, stage: "closed" }, "closed for cargo"],
      [{ ...live, cutoffDate: "2027-01-19" }, "cut-off of WEEK 5 has passed"],
    ] as const) {
      const change = quotedSailingChange(picked, now, TODAY);
      expect(change?.text).toContain(words);
      expect(change?.moved).toBe(false);
      expect(draftChangeWords(change!)).toMatch(/ Pick another sailing for this quote\.$/);
    }
    expect(quotedSailingChange(picked, null, TODAY, true)?.text).toBe("WEEK 5 was cancelled.");
    expect(draftChangeWords(quotedSailingChange(picked, { ...live, departureDate: "2027-02-05" }, TODAY)!)).toBe("WEEK 5 has changed since it was picked: departure 05.02.2027, was 02.02.2027.");
  });

  it("is watched on a quote the customer has, until it is decided or its shipment is made", () => {
    const at = (effectiveStatus: string, shipmentId: string | null = null, data: SalesQuoteData = quote) => sentQuoteSailing({ effectiveStatus, shipmentId }, data);
    for (const status of ["quoted", "feedback", "won"]) expect(at(status)).toEqual(picked);
    for (const status of ["draft", "ready_to_send", "revised", "lost", "expired", "replaced"]) expect(at(status)).toBeNull();
    expect(at("won", "shipment-1")).toBeNull();
    // The revision of a Won quote can be changed: its Routing says it.
    expect(at("won", null, { ...quote, wonRevisionOf: "Q0" } as SalesQuoteData)).toBeNull();
    expect(at("quoted", null, { ...quote, coLoadingSailing: undefined })).toBeNull();
  });

  it("says on a sent quote what to do, to who may do it", () => {
    const gone = quotedSailingChange(picked, null, TODAY, true)!;
    expect(sentChangeWords(gone, true)).toBe("WEEK 5 was cancelled. The customer has the quote as it was. Revise it to name another sailing.");
    expect(sentChangeWords(gone, false)).toBe("WEEK 5 was cancelled. The customer has the quote as it was.");
    expect(sentChangeWords(quotedSailingChange(picked, { ...live, departureDate: "2027-02-05" }, TODAY)!, true)).toMatch(/was 02\.02\.2027\. The customer has the quote as it was\. Revise it to bring it up to date\.$/);
  });
});

describe("what the quote earns beside the service's minimum (S7)", () => {
  const line = (type: string, chargeCode: string, amount: number, currency = "EUR") => ({ type, chargeCode, description: "", currency, amount });
  const priced = {
    ...quote,
    currency: "EUR",
    weight: 1000,
    cbm: 2,
    sellingLines: [line("Ocean freight", "ocean_freight", 200)],
    buyingLines: [line("Ocean freight", "ocean_freight", 90), line("Delivery", "delivery", 60), line("Customs", "customs", 500, "CZK")],
  } as unknown as SalesQuoteData;
  const rates = { CZK: 1, EUR: 25 } as never;

  it("leaves out the costs the box pays for, as the Earnings tab does", () => {
    expect([...BOX_COVERED_CODES].sort()).toEqual([...SERVER_CODES].sort());
    // 200 - 60 - 20 (500 CZK) over 2 W/M.
    expect(quoteEarnsPerWm(priced, rates)).toBe(60);
    expect(quoteEarnsPerWm({ ...priced, currency: "CZK" } as SalesQuoteData, rates)).toBe(60);
  });

  it("is not told while nothing is sold, the cargo is not measured or a rate is missing", () => {
    expect(quoteEarnsPerWm({ ...priced, sellingLines: [] }, rates)).toBeNull();
    expect(quoteEarnsPerWm({ ...priced, weight: undefined, cbm: undefined }, rates)).toBeNull();
    expect(quoteEarnsPerWm(priced, { EUR: 0 } as never)).toBeNull();
  });

  it("is said as what it is: an earning, not a price", () => {
    expect(floorWords(null, 60)).toBeNull();
    expect(floorWords(45, null)).toEqual({ text: "A shipment on this service must earn at least EUR 45 per W/M after its own costs.", below: false });
    expect(floorWords(45, 60)).toEqual({ text: "A shipment on this service must earn at least EUR 45 per W/M after its own costs. This quote earns EUR 60.", below: false });
    expect(floorWords(45, 38.2)).toMatchObject({ text: expect.stringContaining("This quote earns EUR 38.20: below it."), below: true });
  });
});

it("heads the free space with how many sailings and the next cut-off", () => {
  expect(freeSpaceWords([live, { cutoffDate: null }])).toBe("2 sailings with room, next cut-off 28.01.2027 14:00");
  expect(freeSpaceWords([{ cutoffDate: null }])).toBe("1 sailing with room");
});
