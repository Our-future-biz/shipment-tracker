import { describe, expect, it } from "vitest";
import type { ShipmentItem } from "@/hooks/useShipments";
import type { TrackingMilestone } from "@/hooks/useShipmentTracking";
import { NOTICE_KIND_OPTIONS, asksForPapers, datesBeforeEta, datesBeforeSailing, datesInText, datesTold, draftValues, fillDraft, fixedDates, missingDateOf, missingPapers, movedDatesText, notSailedYet, noticeDates, noticeDatesText, recordedKind, standardDraft, toTemplate, waitingDraft, waitsAfter } from "./customerDraft";

const shipment = {
  jobNumber: "CZ42",
  customerReference: "4711",
  freightMode: "Sea Freight",
  tradeDirection: "Import",
  pol: "Bremerhaven",
  pod: "Charleston",
  etaWarehouse: "2026-10-20",
  containers: [{ containerNumber: "MSDU2778315" }],
} as ShipmentItem;
const milestones = [
  { key: "departed", planned: "2026-09-19", actual: "2026-09-20" },
  { key: "arrived", planned: "2026-10-16", actual: null },
  { key: "delivered", planned: "2026-10-22", actual: null },
] as TrackingMilestone[];
const values = draftValues(shipment, milestones, "en", "Jana Nováková", "Lukas Slavik");

describe("what fills the draft", () => {
  it("takes the shipment's facts, the actual date where there is one", () => {
    expect(values.reference).toBe("CZ42 // 4711");
    expect(values.eta).toBe("16.10.2026");
    expect(values.facts).toBe(
      "Mode: Sea Freight Import\nContainers: MSDU2778315\nRoute: Bremerhaven → Charleston\nATD: 20.09.2026\nETA: 16.10.2026\nETA warehouse: 20.10.2026\nPlanned delivery: 22.10.2026",
    );
  });

  it("leaves out what the job doesn't have", () => {
    const bare = draftValues({ jobNumber: "CZ1" } as ShipmentItem, [], "en", "", "");
    expect(bare.facts).toBe("");
  });

  it("speaks Czech when asked", () => {
    expect(draftValues(shipment, milestones, "cs", "", "").facts).toContain("Trasa: Bremerhaven → Charleston");
  });
});

describe("the standard wording", () => {
  it("exists for every kind in both languages, with nothing left unfilled", () => {
    for (const { value } of NOTICE_KIND_OPTIONS) {
      for (const language of ["en", "cs"] as const) {
        const { subject, message } = fillDraft(standardDraft(value, language), values);
        expect(subject).toContain("CZ42 // 4711");
        expect(message).toContain("Lukas Slavik");
        expect(`${subject}${message}`).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("reads right for an ETA change", () => {
    const { subject, message } = fillDraft(standardDraft("eta_change", "en"), values);
    expect(subject).toBe("CZ42 // 4711 · new ETA 16.10.2026");
    expect(message).toContain("Dear Jana Nováková,");
    expect(message).toContain("has changed to 16.10.2026.");
  });

  it("names the sailing a rolled shipment is on now, with its departure as the ETD - not the shipment's own, the old sailing's", () => {
    const notSailed = [
      { key: "departed", planned: "2026-12-10", actual: null },
      { key: "arrived", planned: "2026-12-08", actual: null },
      { key: "delivered", planned: null, actual: null },
    ] as TrackingMilestone[];
    const week52 = { vessel: "WEEK 52", voyage: "", departureDate: "2026-12-24" };
    const rolled = draftValues(shipment, notSailed, "en", "Jana", "Lukas", week52);
    const { message } = fillDraft(standardDraft("rolled", "en"), rolled);
    expect(message).toContain("has been moved to a later sailing: WEEK 52, departing 24.12.2026.");
    expect(message).toContain("ETD: 24.12.2026");
    expect(message).not.toContain("10.12.2026");
    // An ETA before the new departure is the old sailing's: left out.
    expect(message).not.toContain("ETA: 08.12.2026");
    expect(fillDraft(standardDraft("rolled", "cs"), draftValues(shipment, notSailed, "cs", "", "", week52)).message).toContain("byla přesunuta na pozdější odjezd: WEEK 52, odjezd 24.12.2026.");
    // An ETA after it is kept: it may have been put right.
    const later = notSailed.map((m) => (m.key === "arrived" ? { ...m, planned: "2027-01-20" } : m));
    expect(draftValues(shipment, later, "en", "", "", week52).facts).toContain("ETA: 20.01.2027");
  });

  it("says no 'new dates' for a roll when the sailing is not known, and leaves no stray marks", () => {
    const { message } = fillDraft(standardDraft("rolled", "en"), values);
    expect(message).toContain("has been moved to a later sailing.");
    expect(message).not.toMatch(/new dates|: \./);
  });

  it("copes with no contact name, in both languages", () => {
    const en = draftValues(shipment, milestones, "en", "", "Eva");
    expect(fillDraft(standardDraft("status", "en"), en).message.startsWith("Dear Sir or Madam,")).toBe(true);
    const cs = draftValues(shipment, milestones, "cs", "", "Eva");
    expect(fillDraft(standardDraft("status", "cs"), cs).message.startsWith("Dobrý den,")).toBe(true);
  });
});

describe("keeping one's own wording", () => {
  it("turns this shipment's values back into placeholders, and fills in for the next one", () => {
    const written = { subject: "CZ42 // 4711 update", message: "Hello Jana Nováková, new date 16.10.2026.\n\nLukas Slavik" };
    const template = toTemplate(written, values);
    expect(template).toEqual({ subject: "{reference} update", message: "Hello {contact}, new date {eta}.\n\n{sender}" });
    const other = { ...values, reference: "CZ43", contact: "Petr", eta: "01.12.2026", sender: "Eva" };
    expect(fillDraft(template, other)).toEqual({ subject: "CZ43 update", message: "Hello Petr, new date 01.12.2026.\n\nEva" });
  });

  it("swaps whole words only, never a name inside a word", () => {
    const short = { ...values, sender: "Eva", contact: "Jan" };
    const template = toTemplate({ subject: "", message: "Dear Jan, the evaluation by Jana is done.\n\nEva" }, short);
    expect(template.message).toBe("Dear {contact}, the evaluation by Jana is done.\n\n{sender}");
  });

  it("leaves a date two placeholders share as written: which one was meant can't be told", () => {
    const same = { ...values, eta: "22.10.2026", delivery: "22.10.2026" };
    const template = toTemplate({ subject: "CZ42 // 4711 · 22.10.2026", message: "Arrives and is delivered on 22.10.2026." }, same);
    expect(template).toEqual({ subject: "{reference} · 22.10.2026", message: "Arrives and is delivered on 22.10.2026." });
  });

  it("puts the facts block back whole, before the dates inside it", () => {
    const template = toTemplate({ subject: "", message: `ETA ${values.eta}\n\n${values.facts}` }, values);
    expect(template.message).toBe("ETA {eta}\n\n{facts}");
  });

  it("takes a value with regular-expression marks as plain text", () => {
    const marked = { ...values, reference: "CZ42 (4711)+" };
    expect(toTemplate({ subject: "CZ42 (4711)+ update", message: "" }, marked).subject).toBe("{reference} update");
  });

  it("leaves a placeholder it doesn't know alone", () => {
    expect(fillDraft({ subject: "{unknown}", message: "" }, values).subject).toBe("{unknown}");
  });
});

describe("a notice with no date to give (SHP-1802)", () => {
  const noEta = draftValues(shipment, [{ key: "departed", planned: "2026-09-19", actual: null }] as TrackingMilestone[], "en", "Jana Nováková", "Lukas Slavik");

  it("drafts no dangling 'on .' when the job has no ETA", () => {
    expect(fillDraft(standardDraft("arrival_notice", "en"), noEta).message).toContain("Your shipment CZ42 // 4711 is due to arrive.");
    const cs = draftValues(shipment, [], "cs", "", "Lukas Slavik");
    expect(fillDraft(standardDraft("arrival_notice", "cs"), cs).message).toContain("Vaše zásilka CZ42 // 4711 má dorazit.");
    expect(fillDraft(standardDraft("status", "cs"), cs).message.startsWith("Dobrý den,")).toBe(true);
  });

  it("cannot be marked as told without the date it is about", () => {
    const none = { eta: null, warehouse: null, delivery: null };
    expect(missingDateOf("arrival_notice", none)).toMatch(/no ETA/);
    expect(missingDateOf("eta_change", none)).toMatch(/no ETA/);
    expect(missingDateOf("warehouse_eta_change", { ...none, eta: "2026-10-16" })).toMatch(/no ETA Warehouse/);
    expect(missingDateOf("delivery_advice", none)).toMatch(/no planned delivery/);
    expect(missingDateOf("status", none)).toBeNull();
    const all = noticeDates(shipment, milestones);
    for (const { value } of NOTICE_KIND_OPTIONS) expect(missingDateOf(value, all)).toBeNull();
  });
});

describe("a wording kept on a job whose dates share a day (28 Dec 2026, no. 30)", () => {
  const same = { ...values, eta: "05.01.2027", warehouse: "05.01.2027", delivery: "05.01.2027", facts: "ETA: 05.01.2027\nPlanned delivery: 05.01.2027" };
  const other = { ...values, eta: "04.01.2027", warehouse: "06.01.2027", delivery: "11.01.2027" };

  it("keeps every built-in message as it is, in both languages", () => {
    for (const { value } of NOTICE_KIND_OPTIONS) {
      for (const language of ["en", "cs"] as const) {
        const kept = toTemplate(fillDraft(standardDraft(value, language), same), same);
        expect(fixedDates(kept)).toEqual([]);
        expect(fillDraft(kept, other)).toEqual(fillDraft(standardDraft(value, language), other));
      }
    }
  });

  it("tells them apart by the words before each, on one line or in the details", () => {
    const written = { subject: "", message: "It arrives on 05.01.2027 and is delivered on 05.01.2027.\nETA: 05.01.2027\nETA warehouse: 05.01.2027\nPlánované doručení: 05.01.2027" };
    expect(toTemplate(written, same).message).toBe("It arrives on {eta} and is delivered on {delivery}.\nETA: {eta}\nETA warehouse: {warehouse}\nPlánované doručení: {delivery}");
  });

  it("takes no cue from the customer's own words", () => {
    const named = { ...same, reference: "CZ42 // Delivery 7" };
    expect(toTemplate({ subject: "CZ42 // Delivery 7 · 05.01.2027", message: "" }, named).subject).toBe("{reference} · 05.01.2027");
  });

  it("names the dates left written out", () => {
    expect(fixedDates({ subject: "New date 05.01.2027", message: "On 5. 1. 2027 or 05.01.2027, {eta}" })).toEqual(["05.01.2027", "5. 1. 2027"]);
  });
});

describe("the dates a message tells (28 Dec 2026, no. 31)", () => {
  const written = { eta: "2027-01-04", warehouse: "2027-01-06", delivery: null };
  const now = { ...written, eta: "2027-01-07" };

  it("are the ones it was written with, though the job's moved since", () => {
    expect(datesTold(written, now, "due to arrive on 04.01.2027")).toEqual(written);
    expect(datesTold(written, now, "it is on its way")).toEqual(written);
    expect(movedDatesText(written, now)).toBe("ETA 04.01.2027 → 07.01.2027");
    expect(movedDatesText(written, { ...written, warehouse: null, delivery: "2027-01-11" })).toBe("ETA warehouse 06.01.2027 → none · Delivery none → 11.01.2027");
    expect(movedDatesText(now, now)).toBe("");
  });

  it("are the new ones once the user put them right in the text", () => {
    expect(datesTold(written, now, "due to arrive on 07.01.2027")).toEqual(now);
    expect(datesTold(written, now, "arrives on 07.01.2027\nETA: 04.01.2027")).toEqual(written);
  });

  it("are listed as they are kept", () => {
    expect(noticeDatesText(now)).toBe("ETA 07.01.2027 · ETA warehouse 06.01.2027");
    expect(noticeDatesText({ eta: null, warehouse: null, delivery: null })).toBe("");
  });
});

describe("a rolled shipment's old dates (28 Dec 2026, no. 33)", () => {
  const job = { ...shipment, etaWarehouse: "2026-12-30" } as ShipmentItem;
  const old = [
    { key: "departed", planned: "2026-12-17", actual: null },
    { key: "arrived", planned: "2026-12-28", actual: null },
    { key: "delivered", planned: "2027-01-05", actual: null },
  ] as TrackingMilestone[];
  const later = { vessel: "TEST VESSEL", voyage: "052E", departureDate: "2027-01-14" };

  it("leaves out each date before the new departure, the warehouse's and the delivery's too", () => {
    const rolled = draftValues(job, old, "en", "", "", later);
    expect(rolled.facts).not.toMatch(/ETA|Planned delivery|ETA warehouse/);
    expect([rolled.eta, rolled.warehouse, rolled.delivery]).toEqual(["", "", ""]);
    expect(datesBeforeSailing(noticeDates(job, old), old, later)).toEqual(["eta", "warehouse", "delivery"]);
  });

  it("leaves out a warehouse day and a delivery before the new ETA, in both languages", () => {
    const dates = { eta: "2027-02-10", warehouse: "2027-01-20", delivery: "2027-01-25" };
    expect(datesBeforeEta(dates, old, later)).toEqual(["warehouse", "delivery"]);
    for (const language of ["en", "cs"] as const) {
      const rolled = draftValues(job, old, language, "", "", later, dates);
      expect([rolled.eta, rolled.warehouse, rolled.delivery]).toEqual(["10.02.2027", "", ""]);
      expect(rolled.facts).not.toMatch(/20\.01\.2027|25\.01\.2027/);
    }
    // On the ETA's day or later they stay; an old ETA, itself left out, judges nothing.
    expect(datesBeforeEta({ ...dates, warehouse: "2027-02-10", delivery: "2027-02-12" }, old, later)).toEqual([]);
    expect(datesBeforeEta({ ...dates, eta: "2027-01-02" }, old, later)).toEqual([]);
    expect(datesBeforeEta(dates, old, null)).toEqual([]);
  });

  it("keeps the ones on or after it, and all of them with no departure known or once it departed", () => {
    const right = { eta: "2027-01-14", warehouse: "2027-02-20", delivery: "2027-01-05" };
    expect(datesBeforeSailing(right, old, later)).toEqual(["delivery"]);
    expect(datesBeforeSailing(right, old, { ...later, departureDate: null })).toEqual([]);
    expect(datesBeforeSailing(right, old, null)).toEqual([]);
    expect(datesBeforeSailing(right, [{ key: "departed", planned: null, actual: "2027-01-14" }] as TrackingMilestone[], later)).toEqual([]);
  });
});

describe("the dates a message really gave, for the Communication log (system-31 no. 193)", () => {
  const dates = { eta: "2026-10-16", warehouse: "2026-10-20", delivery: "2026-10-22" };
  const textOf = (kind: "rolled" | "eta_change", language: "en" | "cs", v = values) => {
    const { subject, message } = fillDraft(standardDraft(kind, language), v);
    return `${subject}\n${message}`;
  };

  it("are all three in the built-in wording, in both languages", () => {
    for (const language of ["en", "cs"] as const) {
      expect(datesInText(dates, [], textOf("eta_change", language, draftValues(shipment, milestones, language, "", "")), values.reference)).toEqual(["eta", "warehouse", "delivery"]);
    }
  });

  it("leave out a date whose line was deleted, also when another date is on the same day", () => {
    const text = textOf("rolled", "en");
    expect(datesInText(dates, [], text.replace("Planned delivery: 22.10.2026", ""))).toEqual(["eta", "warehouse"]);
    const sameDay = { ...dates, delivery: "2026-10-20" };
    expect(datesInText(sameDay, [], "ETA warehouse: 20.10.2026")).toEqual(["warehouse"]);
    // The words name none of them: all of that day.
    expect(datesInText(sameDay, [], "We expect it on 20. 10. 2026")).toEqual(["warehouse", "delivery"]);
    expect(datesInText(dates, [], "No dates yet.")).toEqual([]);
  });

  it("leave out the old sailing's dates of a rolled shipment, also one on the day the new sailing leaves", () => {
    const later = { vessel: "WEEK 2", voyage: "", departureDate: "2027-01-10" };
    const job = { ...shipment, etaWarehouse: "2027-01-10" } as ShipmentItem;
    const old = [{ key: "arrived", planned: "2027-02-10", actual: null }] as TrackingMilestone[];
    const told = noticeDates(job, old);
    const leftOut = datesBeforeEta(told, old, later);
    expect(leftOut).toEqual(["warehouse"]);
    for (const language of ["en", "cs"] as const) {
      expect(datesInText(told, leftOut, textOf("rolled", language, draftValues(job, old, language, "", "", later, told)))).toEqual(["eta"]);
    }
    // Written in by hand all the same: the customer got it.
    expect(datesInText(told, leftOut, "ETA warehouse: 10.01.2027")).toEqual(["warehouse"]);
  });

  it("are not named by the job's own reference", () => {
    const sameDay = { ...dates, delivery: "2026-10-20" };
    expect(datesInText(sameDay, [], "CZ42 // Warehouse 7: 20.10.2026", "CZ42 // Warehouse 7")).toEqual(["warehouse", "delivery"]);
  });
});

describe("Sailed before the sailing has left (system-31 no. 188)", () => {
  it("is explained while its sailing is not set to Departed, and only for Sailed", () => {
    const sailing = { vessel: "WEEK 53", voyage: "", stage: "closed" };
    expect(notSailedYet("sailed", sailing)).toBe("This shipment is on WEEK 53, which is not set to Departed yet: set the sailing's stage first.");
    expect(notSailedYet("sailed", { ...sailing, stage: "departed" })).toBeNull();
    expect(notSailedYet("sailed", { ...sailing, stage: "devanned" })).toBeNull();
    expect(notSailedYet("rolled", sailing)).toBeNull();
    expect(notSailedYet("sailed", null)).toBeNull();
  });
});

describe("a moved warehouse ETA (28 Dec 2026, no. 34)", () => {
  it("has its own message, and is on record as an ETA change", () => {
    const { subject, message } = fillDraft(standardDraft("warehouse_eta_change", "en"), values);
    expect(subject).toBe("CZ42 // 4711 · new ETA warehouse 20.10.2026");
    expect(message).toContain("at the warehouse has changed to 20.10.2026.");
    expect(recordedKind("warehouse_eta_change")).toBe("eta_change");
    expect(recordedKind("delivery_advice")).toBe("delivery_advice");
  });
});

describe("a notice worth sending (Council Outlay 17, H4)", () => {
  const full = { ...shipment, houseBolNumber: "HBL77", vessel: "MSC ANNA", voyage: "445W", pcs: "1,200", totalWeightTons: "2.345", totalVolumeCbm: "12.5", documentTypes: [], customsStatus: "Waiting For Commercial Paperwork" } as unknown as ShipmentItem;
  const of = (over: object = {}, language: "en" | "cs" = "en") => draftValues({ ...full, ...over } as ShipmentItem, milestones, language, "Jana", "Lukas");

  it("names the House B/L, the vessel, the colli, the weight and the volume", () => {
    expect(of().facts).toContain("House B/L: HBL77\nVessel: MSC ANNA 445W\nContainers: MSDU2778315\nColli: 1,200\nWeight: 2,345 kg\nVolume: 12.5 m³");
    // "2,345 kg" would be two kilos to a Czech reader.
    expect(of({}, "cs").facts).toContain("Loď: MSC ANNA 445W\nKontejnery: MSDU2778315\nPočet kusů: 1 200\nHmotnost: 2 345 kg\nObjem: 12,5 m³");
  });

  // L-06b: entered in Dimensions only, or typed rounded beside them.
  it("takes the weight and the volume from Dimensions, else from the Description lines", () => {
    const line = { pieces: "3", weightPerPcKg: "1250.5", volumePerPcM3: "1.25", lengthCm: "", widthCm: "", heightCm: "" };
    const facts = of({ pcs: "3", totalWeightTons: null, totalVolumeCbm: null, cargoDimensions: [line] }, "cs").facts.replace(/\u00a0/g, " ");
    expect(facts).toContain("Počet kusů: 3\nHmotnost: 3 751,5 kg\nObjem: 3,75 m³");
    expect(of({ pcs: "3", totalWeightTons: "3", cargoDimensions: [line] }).facts).toContain("Weight: 3,751.5 kg");
    expect(of({ totalWeightTons: null, cargoItems: [{ grossWeight: "40" }, { grossWeight: "2.5" }] }).facts).toContain("Weight: 42.5 kg");
  });

  it("speaks of an air waybill and a flight by air, and of no vessel on a road job", () => {
    const air = of({ freightMode: "Air Freight", vessel: "LH8400" }).facts;
    expect(air).toContain("House AWB: HBL77\nFlight: LH8400");
    expect(of({ freightMode: "Road Freight" }).facts).not.toContain("MSC ANNA");
  });

  it("asks for the invoice and the packing list still missing, those two alone, in both languages", () => {
    const { message } = fillDraft(standardDraft("arrival_notice", "en"), of());
    expect(message).toContain("We still need your commercial invoice and packing list. Please send them to us.");
    expect(fillDraft(standardDraft("status", "cs"), of({ documentTypes: ["Invoice"] }, "cs")).message).toContain("Stále od Vás potřebujeme packing list. Prosíme o zaslání.");
    expect(fillDraft(standardDraft("pod_sent", "en"), of()).message).not.toContain("We still need");
  });

  it("asks for none once customs cleared it or it is delivered, nor for Community goods", () => {
    for (const over of [{ documentTypes: ["Invoice", "Packing list"] }, { customsStatus: "Customs Cleared/Released" }, { actualDeliveryDate: "2026-12-01" }, { customsProcedure: "C-goods" }]) {
      expect(missingPapers({ ...full, ...over } as ShipmentItem)).toEqual([]);
      expect(fillDraft(standardDraft("arrival_notice", "en"), of(over)).message).not.toMatch(/We still need|\n{3}/);
    }
  });

  it("keeps the place that asks for papers in one's own wording, also from a job that misses none - unless it was taken out", () => {
    const none = of({ documentTypes: ["Invoice", "Packing list"] });
    const kept = toTemplate(fillDraft(standardDraft("arrival_notice", "en"), none), none, asksForPapers("arrival_notice"));
    expect(fillDraft(kept, of()).message).toBe(fillDraft(standardDraft("arrival_notice", "en"), of()).message);
    const without = fillDraft(standardDraft("arrival_notice", "en"), of());
    expect(toTemplate({ ...without, message: without.message.replace(of().papers, "") }, of(), true).message).not.toContain("{papers}");
  });

  it("names no vessel and no date of a shipment that waits for another sailing: what stands on it is the old one's", () => {
    const old = { vessel: "MSC ANNA", voyage: "445W", cancelled: true };
    expect(waitsAfter(full, old)).toBe("cancelled");
    expect(waitsAfter(full, { ...old, vessel: "msc anna ", cancelled: false })).toBe("taken_off");
    // Another vessel on it is the one its master job goes with now; one that has left waits for none.
    expect(waitsAfter(full, { ...old, vessel: "MSC BELLA" })).toBeNull();
    expect(waitsAfter({ ...full, actualDeparture: "2027-01-09" }, old)).toBeNull();
    expect(waitsAfter(full, null)).toBeNull();
    const planned = [{ key: "departed", planned: "2027-01-09", actual: null }, { key: "arrived", planned: "2027-02-09", actual: null }] as TrackingMilestone[];
    const { subject, message } = fillDraft(waitingDraft("cancelled", "en"), draftValues(full, planned, "en", "", "", null, undefined, false, true));
    expect(subject).toContain("sailing cancelled");
    expect(message).toContain("has been cancelled. We will let you know the new sailing.");
    expect(message).not.toMatch(/MSC ANNA|\d\d\.\d\d\.2027/);
  });

  it("names the vessel it was rolled to from the shipment itself when it is on no sailing, never else", () => {
    const planned = [{ key: "departed", planned: "2027-01-09", actual: null }] as TrackingMilestone[];
    const own = (ownSailing: boolean) => fillDraft(standardDraft("rolled", "en"), draftValues(full, planned, "en", "", "", null, undefined, ownSailing)).message;
    expect(own(true)).toContain("moved to a later sailing: MSC ANNA 445W, departing 09.01.2027.");
    expect(own(false)).toContain("moved to a later sailing.");
    // On a Co-Loading sailing, the vessel is that one's.
    expect(draftValues(full, planned, "en", "", "", { vessel: "MSC BELLA", voyage: "1E", departureDate: "2027-01-14" }).facts).toContain("Vessel: MSC BELLA 1E");
    expect(draftValues(full, planned, "en", "", "", { vessel: "WEEK 3", voyage: "", departureDate: "2027-01-14" }).facts).not.toContain("Vessel:");
  });
});
