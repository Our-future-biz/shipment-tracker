import { describe, expect, it } from "vitest";
import { cleanReading, noticeDates, readDate, settleInvoiceNet } from "../lib/readValues";

describe("readDate", () => {
  it.each([
    ["05.04.2027", "2027-04-05"],
    ["5. 4. 2027", "2027-04-05"],
    ["2027-04-05", "2027-04-05"],
    ["2027-04-05T00:00:00Z", "2027-04-05"],
    ["25/04/2027", "2027-04-25"],
    ["04/25/2027", "2027-04-25"],
    ["04/04/2027", "2027-04-04"],
    ["20-NOV-2026", "2026-11-20"],
    ["20 Nov 26", "2026-11-20"],
    ["31.02.2027", ""],
    ["20-NOV 12:00", ""],
    ["20-NOV 1800 HRS", ""],
    ["Nov 20, 2026", "2026-11-20"],
    ["November 20th 2026", "2026-11-20"],
    ["20.11.1026", ""],
    ["soon", ""],
  ])("%s -> %s", (text, day) => {
    expect(readDate(text)).toMatchObject({ day, ambiguous: false });
  });

  it("does not guess which part is the day", () => {
    for (const text of ["05/04/2027", "5-4-2027", "05/04/27"]) expect(readDate(text), text).toMatchObject({ day: "", ambiguous: true });
  });

  it("reads the hour after a date", () => {
    expect(readDate("2026-11-20 12:00").time).toBe("12:00");
    expect(readDate("20.11.2026, 9:30 LT").time).toBe("09:30");
    expect(readDate("20/11/2026 5:30 PM").time).toBe("17:30");
    expect(readDate("2026-11-20 25:00")).toMatchObject({ day: "2026-11-20", time: "" });
    expect(readDate("2026-11-20T00:00:00Z").time).toBe("");
  });
});

describe("a closing's hour", () => {
  const closing = (text: string) => {
    const record = { "Cargo Closing": text };
    cleanReading(record);
    return record["Cargo Closing"];
  };

  it("stays as printed when it is no clear hour, so the review asks for it", () => {
    for (const text of ["20.11.2026 17.00", "20.11.2026 1700", "20-NOV-2026 5 PM", "2026-11-20 25:00", "20.11.2026 at noon"]) expect(closing(text), text).toBe(text);
  });

  it("is kept when it is clear, and none is made of a midnight without one", () => {
    expect(closing("20.11.2026 17:00")).toBe("2026-11-20 17:00");
    expect(closing("20.11.2026 17:00hrs")).toBe("2026-11-20 17:00");
    expect(closing("2026-11-20T00:00:00Z")).toBe("2026-11-20");
    expect(closing("20.11.2026")).toBe("2026-11-20");
  });
});

describe("noticeDates", () => {
  it("brings the days of single containers into the form of the others", () => {
    const record = { "Container Dates": "MSCU4839205 | Last Free Day | 20.04.2027; TGHU7712046 | Empty Returned | 2027-04-21" };
    expect(noticeDates(record)).toEqual([]);
    expect(record["Container Dates"]).toBe("MSCU4839205 | Last Free Day | 2027-04-20; TGHU7712046 | Empty Returned | 2027-04-21");
  });

  it("names every day that can't be offered: read two ways, or no full date", () => {
    const warnings = noticeDates({ "New ETA": "05/04/2027", ATA: "2027-04-01", Vessel: "EVER 5", "Container Dates": "MSCU4839205 | Last Free Day | 04/05/2027" });
    expect(warnings.map((w) => w.text)).toEqual([
      expect.stringContaining('New ETA was read as "05/04/2027", which can be read two ways'),
      expect.stringContaining('Last Free Day of MSCU4839205 was read as "04/05/2027", which can be read two ways'),
    ]);
  });
});

describe("settleInvoiceNet", () => {
  it("reads amounts as invoices print them, and says when a net it takes out does not fit", () => {
    const fits = { total_amount: "1 210,00", total_net: "1.000,00", vat_amount: "210,00" };
    expect(settleInvoiceNet(fits)).toEqual([]);
    expect(fits).toHaveProperty("total_net", "1.000,00");
    const off: Record<string, string> = { total_amount: "1210.00", total_net: "100.00", vat_amount: "210.00" };
    expect(settleInvoiceNet(off)).toEqual([{ field: "total_net", text: expect.stringContaining("read as 100.00 and the VAT as 210.00, which does not fit the total 1210.00") }]);
    expect(off).toEqual({ total_amount: "1210.00" });
  });

  it("does not put the total over a printed net when the VAT was misread as none", () => {
    const record: Record<string, string> = { total_amount: "1210.00", total_net: "1000.00", vat_amount: "0.00" };
    expect(settleInvoiceNet(record)).toHaveLength(1);
    expect(record).toEqual({ total_amount: "1210.00" });
  });
});

describe("cleanReading", () => {
  const read = (record: Record<string, string>) => ({ notes: cleanReading(record), record });

  it.each([
    ["10.8", "10.8"],
    ["10.800", "10.8"],
    ["10800 kg", "10.8"],
    ["10 800 kg", "10.8"],
    ["12.500,5 kg", "12.5005"],
    ["12,500.5 kg", "12.5005"],
    ["8,45 t", "8.45"],
  ])("a weight of %s is %s tons", (text, tons) => {
    expect(read({ "Total Weight In Tons": text })).toEqual({ notes: {}, record: { "Total Weight In Tons": tons } });
  });

  it("takes an MRN printed twice as one, and keeps different ones", () => {
    const [one, other] = ["26CZ51000012345678", "26CZ51000012345679"];
    expect(read({ "MRN Number": `${one}, ${one}` }).record).toEqual({ "MRN Number": one });
    expect(read({ "MRN Number": `${one}, ${other}; ${one}` }).record).toEqual({ "MRN Number": `${one}, ${other}` });
  });

  it("keeps an unclear weight as printed with a warning, and takes a negative one out", () => {
    for (const text of ["12.500 kg", "12,500 kg", "12,500", "24000 lbs"]) {
      const { notes, record } = read({ "Total Weight In Tons": text });
      expect(record["Total Weight In Tons"], text).toBe(text);
      expect(notes.warnings?.[0]?.field, text).toBe("Total Weight In Tons");
    }
    const { notes, record } = read({ "Total Weight In Tons": "-10.8", "Total Volume In CBM": "32.5 m3" });
    expect(record).toEqual({ "Total Volume In CBM": "32.5" });
    expect(notes.warnings).toHaveLength(1);
  });

  it("asks about a weight with no unit that looks like kilograms", () => {
    const { notes, record } = read({ "Total Weight In Tons": "10800" });
    expect(record["Total Weight In Tons"]).toBe("10800");
    expect(notes.warnings?.[0]?.text).toContain("10.8 tons");
  });

  it("names an ambiguous date and leaves it as printed, with every other label untouched", () => {
    const { notes, record } = read({ "Estimated Departure": "05/04/2027", "Estimated Arrival": "05.04.2027", Voyage: "05/04/2027" });
    expect(notes).toEqual({ ambiguousDates: ["Estimated Departure"] });
    expect(record).toEqual({ "Estimated Departure": "05/04/2027", "Estimated Arrival": "2027-04-05", Voyage: "05/04/2027" });
  });
});
