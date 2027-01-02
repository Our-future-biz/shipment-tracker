import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { changedLines, historyLabel, historyRows, historyValue, historyWho } from "./historyRows";
import { handOverValue } from "@/lib/personNames";

const entry = (over: Partial<interfaces.ShipmentHistoryEntry> = {}): interfaces.ShipmentHistoryEntry => ({
  id: "h1",
  field: "estimatedArrival",
  label: null,
  oldValue: "2026-11-20",
  newValue: "2026-11-24",
  cut: false,
  // 14:05 in Prague (CET, UTC+1)
  changedAt: "2026-11-19T13:05:00.000Z",
  userId: "u1",
  userName: "Jana Nováková",
  userEmail: "jana@cto.cz",
  ...over,
});

describe("a status and a Sales Reference in the history", () => {
  const rowsOf = (...entries: ReturnType<typeof entry>[]) => historyRows([{ entries, namesKnown: true }]).map((r) => [r.from, r.to]);
  it("shows a status without its direction, unless only the direction changed (SH31-4063)", () => {
    expect(rowsOf(entry({ field: "status", oldValue: "Booking Confirmed", newValue: "Billing [IMP]" }))).toEqual([["Booking Confirmed", "Billing"]]);
    expect(rowsOf(entry({ field: "status", oldValue: "Billing [IMP]", newValue: "Billing [EXP]" }))).toEqual([["Billing [IMP]", "Billing [EXP]"]]);
  });

  it("keeps the quote's own number beside its revision's, however soon that came (SH31-0839)", () => {
    const of = (id: string, oldValue: string | null, newValue: string) => entry({ id, field: "salesNumber", oldValue, newValue });
    expect(rowsOf(of("b", "QCZ1", "QCZ1-R1"), of("a", null, "QCZ1"))).toEqual([["QCZ1", "QCZ1-R1"], ["", "QCZ1"]]);
  });
});

describe("the master job in the history", () => {
  it("keeps the one it was on in between, however short (MJ31-1152)", () => {
    const of = (id: string, field: string, oldValue: string, newValue: string) => entry({ id, field, oldValue, newValue });
    for (const field of ["masterJob", "masterJobMczNumber"]) {
      const rows = historyRows([{ entries: [of("b", field, "MCZ2", ""), of("a", field, "MCZ1", "MCZ2")], namesKnown: true }]);
      expect(rows.map((r) => [r.from, r.to])).toEqual([["MCZ2", ""], ["MCZ1", "MCZ2"]]);
    }
  });
});

describe("a person field in the history", () => {
  it("reads by name, one no user has as stored", () => {
    const names = new Map([["jan@cto.cz", "Jan Novák"]]);
    const pages = [{ entries: [entry({ field: "personInCharge", oldValue: "gone@cto.cz", newValue: "jan@cto.cz" })], namesKnown: true }];
    expect(historyRows(pages, undefined, names)[0]).toMatchObject({ from: "gone@cto.cz", to: "Jan Novák" });
  });
});

describe("a job's history", () => {
  it("names a Full Load by air a Single Shipment, as the job's page does", () => {
    expect(historyValue("Full Load", "loadType", { freightMode: "Air Freight" })).toBe("Single Shipment");
    expect(historyValue("Full Load", "loadType", { freightMode: "Sea Freight" })).toBe("Full Load");
    expect(historyValue("", "loadType", { freightMode: "Air Freight" })).toBe("");
  });

  it("reads a deadline and a hand-ticked document as the rest of the app shows them", () => {
    expect(historyValue("2026-12-24 11:00", "customsDeadline")).toBe("24.12.2026 11:00");
    expect(historyValue("yes", "csRecvInvoice")).toBe("Yes");
    expect(historyValue("no", "csRecvPacking")).toBe("No");
    expect(historyValue("", "csRecvPacking")).toBe("");
    expect(historyValue("no", "customerReference")).toBe("no");
  });

  it("reads commercial invoices as their numbers and values", () => {
    expect(historyValue(JSON.stringify([{ invoiceNumber: "TEST-INV-1", value: "100", currency: "USD" }]))).toBe("TEST-INV-1, 100 USD");
    expect(historyValue(JSON.stringify([{ invoiceNumber: "A", value: "", currency: "EUR" }, { invoiceNumber: "", value: "5", currency: "" }]))).toBe("1. A\n2. 5");
  });

  it("names a tick taken back by its task, in the words of the job's mode", () => {
    const tick = entry({ field: "task:exp_booked_line", label: "Task tick taken back: exp_booked_line" });
    expect(historyLabel(tick)).toBe("Task tick taken back: Booked with shipping line");
    expect(historyLabel(tick, { freightMode: "Air Freight", tradeDirection: "Export" })).toBe("Task tick taken back: Booked with airline");
    expect(historyLabel(entry({ field: "task:exp_booked_line", label: "Task ticked: exp_booked_line" }))).toBe("Task ticked: Booked with shipping line");
    expect(historyLabel(entry({ field: "task:gone", label: "Task tick taken back: gone" }))).toBe("Task tick taken back: gone");
  });

  it("keeps a row for each tick of a document, set and unset within minutes", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 10, 19, 13, min)).toISOString();
    const rows = historyRows([
      {
        entries: [
          entry({ id: "2", field: "csRecvInvoice", oldValue: "yes", newValue: "no", changedAt: at(1) }),
          entry({ id: "1", field: "csRecvInvoice", oldValue: "", newValue: "yes", changedAt: at(0) }),
        ],
        namesKnown: true,
      },
    ]);
    expect(rows.map((r) => [r.from, r.to])).toEqual([["Yes", "No"], ["", "Yes"]]);
  });

  it("shows what was typed and taken out again within minutes, not a row of nothing to nothing", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 10, 19, 13, min)).toISOString();
    const save = (id: string, oldValue: string, newValue: string, min: number) => entry({ id, field: "commercialInvoice", oldValue, newValue, changedAt: at(min) });
    const read = (entries: interfaces.ShipmentHistoryEntry[]) => historyRows([{ entries, namesKnown: true }]).map((r) => [r.from, r.to]);
    expect(read([save("3", "INV-1", "", 3), save("2", "INV", "INV-1", 1), save("1", "", "INV", 0)])).toEqual([["INV-1", ""], ["", "INV-1"]]);
    // Typed anew in between: what stood there last shows.
    expect(read([save("4", "B", "", 4), save("3", "", "B", 3), save("2", "A", "", 2), save("1", "", "A", 1)])).toEqual([["B", ""], ["", "B"]]);
  });

  it("names a change by the server's label, else the column's title, else the key", () => {
    expect(historyLabel(entry({ field: "claimStatus", label: "Cargo claim (Damaged): status" }))).toBe("Cargo claim (Damaged): status");
    expect(historyLabel(entry())).toBe("ETA Estimated");
    expect(historyLabel(entry({ field: "originalsReceivedDate" }))).toBe("Originals Received");
    expect(historyLabel(entry({ field: "cancelReason" }))).toBe("Cancel Reason");
    // an API field whose column has another key; a date's time
    expect(historyLabel(entry({ field: "masterJobMczNumber" }))).toBe("Master job");
    expect(historyLabel(entry({ field: "closingTime" }))).toBe("Closing Date (time)");
    expect(historyLabel(entry({ field: "task:customs" }))).toBe("task:customs");
  });

  it("shows a day as DD.MM.YYYY, a moment on Prague's clock, anything else as stored", () => {
    expect(historyValue("2026-11-20")).toBe("20.11.2026");
    expect(historyValue("2026-07-01T08:30:00.000Z")).toBe("01.07.2026 10:30");
    expect(historyValue("Billing [IMP]")).toBe("Billing [IMP]");
    expect(historyValue(null)).toBe("");
  });

  it("reads a list the history kept as JSON a line per row, never as raw JSON", () => {
    const dims =
      '[{"containerId":null,"pieces":"1","lengthCm":"120","widthCm":"80","heightCm":"100","dimensionUnit":"cm","weightPerPcKg":"300","volumePerPcM3":"","packageType":"","stackable":"","adrUn":null,"adrLimitedQuantity":false}]';
    expect(historyValue(dims)).toBe("1 × 120×80×100 cm, 300 kg/pc");
    expect(historyValue('[{"pieces":"20","lengthCm":"","widthCm":"","heightCm":"","weightPerPcKg":"150","packageType":"Pallet(s)"}]')).toBe("20 colli, 150 kg/pc, Pallet(s)");
    const containers =
      `[{"id":"0ca1","containerNumber":"GCXU2218720","sealNumber":"LKAB74987","type":"20' DC","teu":"1","packages":"","packageType":"Cartons","grossWeight":"","volume":"7.74"},` +
      `{"id":"0ca2","containerNumber":"","type":"40' HC","teu":"2","packages":"","packageType":"","grossWeight":"","volume":""}]`;
    expect(historyValue(containers)).toBe("1. GCXU2218720 20' DC, seal LKAB74987, Cartons, 7.74 m³\n2. 40' HC");
    const cargo =
      '[{"containerId":"fef5","cargoDescription":"AUTOMOTIVE PARTS","hsCode":"870899","pieces":"10","packageType":"Pallet(s)","grossWeight":"1442","commercialInvoiceValue":"5000","currency":"EUR"}]';
    expect(historyValue(cargo)).toBe("10 Pallet(s) AUTOMOTIVE PARTS, HS 870899, 1442 kg, value 5000 EUR");
    expect(historyValue('{"colli":1,"weightKg":500,"volumeCbm":6.292,"comparedWith":"dimensions","commentId":"d132"}')).toBe("1 colli, 500 kg, 6.292 m³");
    expect(historyValue("[]")).toBe("none");
    // a value that was cut no longer reads as JSON: shown as stored
    expect(historyValue('[{"pieces":"1","lengthCm":"12')).toBe('[{"pieces":"1","lengthCm":"12');
  });

  it("names the detail-row lists and any other key in words, never as code (x5)", () => {
    expect(historyLabel(entry({ field: "cargoItems" }))).toBe("Cargo lines");
    expect(historyLabel(entry({ field: "containers" }))).toBe("Containers");
    expect(historyLabel(entry({ field: "cargoDimensions" }))).toBe("Cargo dimensions");
    expect(historyLabel(entry({ field: "commercialInvoices" }))).toBe("Commercial invoices");
    expect(historyLabel(entry({ field: "pickupSiteNote" }))).toBe("Pickup site note");
    // kept on the job, in no column: Document Reading's figures of its House B/L
    expect(historyLabel(entry({ field: "houseBlFigures" }))).toBe("House B/L figures");
  });

  it("rounds a figure nobody typed to three decimals, in a list and alone (x5)", () => {
    expect(historyValue('[{"pieces":"11","lengthCm":"","weightPerPcKg":"745.454545455"}]')).toBe("11 colli, 745.455 kg/pc");
    expect(historyValue("745.454545455", "weightKg")).toBe("745.455");
    // Kept in tons, named "Total Weight In KG".
    expect(historyValue("1.2505", "totalWeightTons")).toBe("1250.5");
    expect(historyValue("10.8000", "totalWeightTons")).toBe("10800");
    expect(historyValue("", "totalWeightTons")).toBe("");
    expect(historyValue("12.5000", "totalVolumeCbm")).toBe("12.5");
    expect(historyValue("24.335", "totalVolumeCbm")).toBe("24.335");
    expect(historyValue("CZ00000053")).toBe("CZ00000053");
  });

  it("rounds only the computed weights and volumes, never an HS code, a rate or text (mock council S7-2)", () => {
    expect(historyValue("8708.9997", "hsCode")).toBe("8708.9997");
    expect(historyValue("8471.3000", "hsCode")).toBe("8471.3000");
    expect(historyValue("0.1234", "customsDutyRate")).toBe("0.1234");
    expect(historyValue("745.454545455")).toBe("745.454545455");
    expect(historyValue('[{"pieces":"10","packageType":"Pallet(s)","cargoDescription":"PARTS","hsCode":"8708.9997","grossWeight":"1442.123456"}]')).toBe(
      "10 Pallet(s) PARTS, HS 8708.9997, 1442.123 kg",
    );
  });

  it("keeps a row per save of a dropdown, a status or a date; merges a typed text field (mock council S7-3)", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 10, 19, 13, min)).toISOString();
    const rows = historyRows([
      {
        entries: [
          entry({ id: "s2", field: "status", oldValue: "Cancelled Shipment", newValue: "Booking Confirmation Pending [IMP]", changedAt: at(3) }),
          entry({ id: "s1", field: "status", oldValue: "Booking Confirmation Pending [IMP]", newValue: "Cancelled Shipment", changedAt: at(1) }),
          entry({ id: "e2", field: "estimatedArrival", oldValue: "2026-11-21", newValue: "2026-11-22", changedAt: at(0) }),
          entry({ id: "e1", field: "estimatedArrival", oldValue: "2026-11-20", newValue: "2026-11-21", changedAt: at(0) }),
          entry({ id: "v2", field: "vessel", oldValue: "MSC AN", newValue: "MSC ANNA", changedAt: at(0) }),
          entry({ id: "v1", field: "vessel", oldValue: "", newValue: "MSC AN", changedAt: at(0) }),
        ],
        namesKnown: true,
      },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["s2", "s1", "e2", "e1", "v2"]);
    expect(rows.at(-1)).toMatchObject({ from: "", to: "MSC ANNA" });
  });

  it("leaves out an entry that only says a linked record's id changed (x5)", () => {
    const rows = historyRows([
      {
        entries: [
          entry({ id: "a", field: "customerId", oldValue: null, newValue: "55199341-55b9-4b33-bf26-d9491b17daa8" }),
          entry({ id: "b", field: "customer", oldValue: null, newValue: "Fubar s.r.o." }),
        ],
        namesKnown: true,
      },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["b"]);
  });

  it("makes a field typed save by save one row: before the first, after the last (x5, E16)", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 10, 19, 13, min)).toISOString();
    const dims = (w: string) => `[{"pieces":"1","lengthCm":"120","widthCm":"${w}","heightCm":"","weightPerPcKg":""}]`;
    const rows = historyRows([
      {
        entries: [
          entry({ id: "3", field: "cargoDimensions", oldValue: dims("80"), newValue: dims("800"), changedAt: at(4) }),
          entry({ id: "2", field: "cargoDimensions", oldValue: dims("8"), newValue: dims("80"), changedAt: at(2) }),
          entry({ id: "1", field: "cargoDimensions", oldValue: "[]", newValue: dims("8"), changedAt: at(0) }),
          // the same field by someone else, and by the same person long before: rows of their own
          entry({ id: "0", field: "cargoDimensions", userId: "u2", oldValue: "[]", newValue: "[]", changedAt: at(0) }),
        ],
        namesKnown: true,
      },
      { entries: [entry({ id: "-1", field: "cargoDimensions", oldValue: "[]", newValue: "[]", changedAt: at(-30) })], namesKnown: true },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["3", "0", "-1"]);
    expect(rows[0]).toMatchObject({ label: "Cargo dimensions", from: "none", to: "1 × 120×800×? cm", when: "19.11.2026 14:04" });
  });

  it("never merges events the server labels: two claims raised within minutes keep a row each", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 10, 19, 13, min)).toISOString();
    const rows = historyRows([
      {
        entries: [
          entry({ id: "2", field: "claimCreated", label: "Cargo claim raised", oldValue: "", newValue: "Damaged", changedAt: at(3) }),
          entry({ id: "1", field: "claimCreated", label: "Cargo claim raised", oldValue: "", newValue: "Short", changedAt: at(1) }),
        ],
        namesKnown: true,
      },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["2", "1"]);
  });

  it("says who by name and e-mail; by id when the names could not be read", () => {
    expect(historyWho(entry(), true)).toEqual({ who: "Jana Nováková", hint: "jana@cto.cz" });
    expect(historyWho(entry({ userName: "" }), true)).toEqual({ who: "jana@cto.cz", hint: "" });
    expect(historyWho(entry({ userName: "", userEmail: "" }), false)).toEqual({ who: "u1", hint: "The names could not be read just now" });
    expect(historyWho(entry({ userName: "", userEmail: "" }), true)).toEqual({ who: "A user no longer known", hint: "u1" });
  });

  it("makes one row an entry, newest first across the pages read, each page with what it says of the names", () => {
    const rows = historyRows([
      { entries: [entry(), entry({ id: "h2", field: "status", oldValue: "Billing [IMP]", newValue: "Cancelled Shipment", cut: true })], namesKnown: true },
      { entries: [entry({ id: "h3", userName: "", userEmail: "" })], namesKnown: false },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["h1", "h2", "h3"]);
    expect(rows[0]).toEqual({
      id: "h1",
      label: "ETA Estimated",
      from: "20.11.2026",
      to: "24.11.2026",
      cut: false,
      who: "Jana Nováková",
      whoHint: "jana@cto.cz",
      when: "19.11.2026 14:05",
    });
    expect(rows[1]).toMatchObject({ label: "Shipment Status", from: "Billing", to: "Cancelled Shipment", cut: true });
    expect(rows[2]!.who).toBe("u1");
  });
});

describe("a remeasurement's customer told (SHP-1853)", () => {
  const informedId = "5519a1b2-0c3d-4e5f-8a9b-0123456789ab";
  it("says told, with when Operations were informed, not the informed entry's id", () => {
    const rows = historyRows([
      {
        entries: [
          entry({ id: "t1", field: "remeasurementCustomerTold", label: "Remeasurement: customer told", oldValue: null, newValue: informedId }),
          entry({ id: informedId, field: "remeasurementInformed", label: "Remeasurement: Operations informed", oldValue: null, newValue: "{}", changedAt: "2026-11-18T09:00:00.000Z" }),
        ],
        namesKnown: true,
      },
    ]);
    expect(rows[0]?.to).toBe("Told (remeasurement of 18.11.2026 10:00)");
  });

  it("says told when that entry is not among those read", () => {
    const rows = historyRows([{ entries: [entry({ field: "remeasurementCustomerTold", label: "Remeasurement: customer told", oldValue: null, newValue: informedId })], namesKnown: true }]);
    expect(rows[0]?.to).toBe("Told");
    expect(rows[0]?.to).not.toContain(informedId);
  });
});

// Test run of system-29, #32 and #33.
describe("a history named as the job page names it", () => {
  it("calls an air job's vessel its Flight and its House BoL number its HAWB Number; a sea or road job keeps the sea names", () => {
    const air = { freightMode: "Air Freight" };
    expect(historyLabel(entry({ field: "vessel" }), air)).toBe("Flight");
    expect(historyLabel(entry({ field: "houseBolNumber" }), air)).toBe("HAWB Number");
    expect(historyLabel(entry({ field: "estimatedArrival" }), air)).toBe("ETA Estimated");
    expect(historyLabel(entry({ field: "pickupSiteNote" }), air)).toBe("Pickup site note");
    expect(historyLabel(entry({ field: "vessel", label: "Its own label" }), air)).toBe("Its own label");
    expect(historyLabel(entry({ field: "vessel" }), { freightMode: "Sea FCL" })).toBe("Vessel");
    expect(historyLabel(entry({ field: "vessel" }))).toBe("Vessel");
    expect(historyRows([{ entries: [entry({ field: "vessel", oldValue: "", newValue: "OK456" })], namesKnown: true }], air)[0]).toMatchObject({ label: "Flight", to: "OK456" });
  });

  it("shows the e-mail of an account with no name once", () => {
    expect(historyWho(entry({ userName: "jana@cto.cz" }), true)).toEqual({ who: "jana@cto.cz", hint: "" });
    expect(historyWho(entry(), true)).toEqual({ who: "Jana Nováková", hint: "jana@cto.cz" });
  });
});

describe("a dimension line in the history", () => {
  const line = (over: object = {}) => JSON.stringify([{ containerId: "c1", pieces: "2", lengthCm: "121.92", widthCm: "101.6", heightCm: "101.6", dimensionUnit: "in", weightPerPcKg: "150", packageType: "", stackable: "", ...over }]);
  const change = (oldValue: string, newValue: string) => historyRows([{ entries: [entry({ field: "cargoDimensions", oldValue, newValue })], namesKnown: true }])[0];

  it("reads in the unit it was typed in, not its centimetres named inches (SHP-0752)", () => {
    expect(historyValue(line())).toBe("2 × 48×40×40 in, 150 kg/pc");
    expect(historyValue(line({ dimensionUnit: "cm" }))).toBe("2 × 121.92×101.6×101.6 cm, 150 kg/pc");
    expect(historyValue(line({ heightCm: "" }))).toBe("2 × 48×40×? in, 150 kg/pc");
  });

  it("says a change of Stackable alone, and of the parts it left out (SHP-0753)", () => {
    expect(change(line({ stackable: "Stackable / Overstowable" }), line({ stackable: "Not stackable / Not overstowable" }))).toMatchObject({
      from: "2 × 48×40×40 in, 150 kg/pc, stackable",
      to: "2 × 48×40×40 in, 150 kg/pc, not stackable",
    });
    expect(historyValue(line({ stackable: "no", palletType: "EUR", adrUn: "1203", adrClass: "3", adrPackingGroup: "II", adrLimitedQuantity: true }))).toBe(
      "2 × 48×40×40 in, 150 kg/pc, pallet type EUR, not stackable, ADR UN1203 cl. 3 PG II LQ",
    );
  });

  it("says a line only moved to another container, or out of one", () => {
    expect(change(line(), line({ containerId: "c2" }))?.to).toBe("2 × 48×40×40 in, 150 kg/pc (moved to another container)");
    expect(change(line(), line({ containerId: null }))?.to).toBe("2 × 48×40×40 in, 150 kg/pc (taken out of its container)");
  });
});

// SHP-3247: the first reason of a job cancelled twice within minutes was not in the list.
it("keeps a row per save of a Cancel Reason", () => {
  const rows = historyRows([
    {
      entries: [
        entry({ id: "2", field: "cancelReason", oldValue: "The customer cancelled", newValue: "A new date", changedAt: "2026-11-19T13:03:00.000Z" }),
        entry({ id: "1", field: "cancelReason", oldValue: "", newValue: "The customer cancelled", changedAt: "2026-11-19T13:01:00.000Z" }),
      ],
      namesKnown: true,
    },
  ]);
  expect(rows.map((r) => r.to)).toEqual(["A new date", "The customer cancelled"]);
});

// SHP-2954: the line named people by e-mail beside a "Who" that names them.
describe("a hand-over's line", () => {
  const names = new Map([["jan@cto.cz", "Jan Novák"], ["eva@cto.cz", "Eva Malá"]]);

  it("names its people, an unknown one by the e-mail, and leaves the reason as typed", () => {
    expect(handOverValue("jan@cto.cz → Eva@cto.cz; Holiday Cover nobody → old@cto.cz: ill: ask eva@cto.cz", names)).toBe(
      "Jan Novák → Eva Malá; Holiday Cover nobody → old@cto.cz: ill: ask eva@cto.cz",
    );
  });

  it("reads so in the list", () => {
    const pages = [{ entries: [entry({ field: "handOver", label: "Handed over by a manager", oldValue: null, newValue: "jan@cto.cz → eva@cto.cz: ill" })], namesKnown: true }];
    expect(historyRows(pages, undefined, names)[0]?.to).toBe("Jan Novák → Eva Malá: ill");
    expect(historyRows(pages)[0]?.to).toBe("jan@cto.cz → eva@cto.cz: ill");
  });
});

describe("changedLines: what a cell shows of a long list", () => {
  const list = (last: string) => Array.from({ length: 12 }, (_, i) => `${i + 1}. 10 colli, ${i === 11 ? last : "50"} kg/pc`).join("\n");

  it("is the lines that changed, by their numbers", () => {
    expect(changedLines(list("50"), list("77"))).toBe("12. 10 colli, 50 kg/pc");
    expect(changedLines(list("77"), list("50"))).toBe("12. 10 colli, 77 kg/pc");
  });

  it("is the whole of a list that only lost or got a line, of one line, and of a text", () => {
    expect(changedLines("1. A\n2. B", "1. A\n2. B\n3. C")).toBe("1. A\n2. B");
    expect(changedLines("1. A\n2. B\n3. C", "1. A\n2. B")).toBe("3. C");
    expect(changedLines("10 colli", "1. 10 colli\n2. 5 colli")).toBe("10 colli");
    expect(changedLines("Call first\nRing twice", "Call first")).toBe("Call first\nRing twice");
  });
});
