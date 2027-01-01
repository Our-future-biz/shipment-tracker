import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { messageArrival, messageGroups, messageOf, messageRemarks, toldOf } from "./customerMessages";

// Council Outlay 19, S3, S4: one message per customer, in their language.
type Shipment = interfaces.MessageShipment;
const sailing = (more = {}): interfaces.MessageSailing =>
  ({ id: "s1", vessel: "WEEK 51", voyage: "", pol: "Praha (CZPRG)", pod: "Shanghai (CNSHA)", hub: "", stage: "open", cutoffDate: "2027-01-10", cutoffTime: "14:00", docsCutoffDate: null, docsCutoffTime: "", departureDate: "2027-01-17", etaPort: "2027-02-20", availableAtHub: null, masterJobArrival: null, direction: "export", deliverTo: "Sklad Uhříněves\nPo–Pá 8–16", ...more }) as unknown as interfaces.MessageSailing;
const shipment = (n: number, more: Partial<Shipment> = {}): Shipment => ({
  shipmentId: `id${n}`, jobNumber: `CZ${n}`, customerReference: "", recipient: { party: "customer", id: "alfa", name: "Alfa s.r.o.", language: "cs" }, contact: { name: "Jana", email: "jana@example.test", from: "shipment" },
  pol: "P", pod: "D", colli: 4, weightKg: 1500, volumeCbm: 2.5, actualDeparture: null, estimatedArrival: null, actualArrival: null, etaWarehouse: null, sailingId: "s1", seen: {}, ...more,
});
const only = (...s: Shipment[]) => messageGroups(s)[0]!;

describe("the customers of the ticked shipments", () => {
  it("are one each, whatever their shipments; a typed name by its words, one with no name alone", () => {
    const typed = (name: string) => ({ party: "customer" as const, id: null, name, language: null });
    const groups = messageGroups([shipment(1), shipment(2, { contact: { name: "Petr", email: "petr@example.test", from: "main" } }), shipment(3, { recipient: typed("Beta"), contact: null }), shipment(4, { recipient: typed("beta "), contact: null }), shipment(5, { recipient: typed(""), contact: null }), shipment(6, { recipient: typed(""), contact: null })]);
    expect(groups.map((g) => [g.name, g.shipments.length, g.to, g.contact, g.language])).toEqual([
      ["Alfa s.r.o.", 2, "jana@example.test, petr@example.test", "", "cs"],
      ["Beta", 2, "", "", null],
      ["", 1, "", "", null],
      ["", 1, "", "", null],
    ]);
  });
});

describe("a booking confirmation", () => {
  it("gives the sailing, the cut-off, where to deliver, ETD and ETA - in Czech", () => {
    const { subject, message } = messageOf("booking_confirmed", only(shipment(1, { customerReference: "PO-7" })), [sailing()], "cs", "Eva Malá");
    expect(subject).toBe("CZ1 // PO-7 · potvrzení rezervace");
    expect(message).toBe(
      "Dobrý den Jana,\n\npotvrzujeme rezervaci Vaší zásilky CZ1 // PO-7.\n\nNáklad: 4 ks, 1 500 kg, 2,5 m³\nSpoj: WEEK 51\nTrasa: Praha (CZPRG) → Shanghai (CNSHA)\nNáklad do: 10.01.2027 14:00\nETD: 17.01.2027\nETA: 20.02.2027\n\nNáklad prosím doručte na adresu:\nSklad Uhříněves\nPo–Pá 8–16\n\nPlánovaná data, dopravce je může změnit.\n\nS pozdravem\nEva Malá",
    );
  });

  it("names several shipments on one sailing with its dates said once, and leaves out an empty address", () => {
    const { subject, message } = messageOf("booking_confirmed", only(shipment(1), shipment(2, { colli: 0, weightKg: 0, volumeCbm: 0 })), [sailing({ deliverTo: "" })], "en", "Eva");
    expect(subject).toBe("CZ1, CZ2 · booking confirmed");
    expect(message).toContain("We confirm the booking of your shipments:\n\n- CZ1: 4 colli, 1,500 kg, 2.5 m³\n- CZ2\n\nSailing: WEEK 51");
    expect(message.match(/Cargo in by/g)).toHaveLength(1);
    expect(message).not.toContain("deliver the cargo");
    expect(messageOf("booking_confirmed", only(...[1, 2, 3, 4].map((n) => shipment(n))), [sailing()], "en", "").subject).toBe("4 shipments · booking confirmed");
  });
});

describe("the other messages", () => {
  it("name the sailing a rolled shipment is on now, never the old sailing's ETA; several on two sailings each with their own", () => {
    const old = { estimatedArrival: "2027-01-30" };
    const one = messageOf("rolled", only(shipment(1, old)), [sailing()], "en", "Eva").message;
    expect(one).toContain("moved to a later sailing: WEEK 51, departing 17.01.2027.");
    expect(one).toContain("ETA: 20.02.2027");
    expect(one).not.toContain("30.01.2027");
    const two = messageOf("rolled", only(shipment(1), shipment(2, { sailingId: "s2" })), [sailing(), sailing({ id: "s2", vessel: "WEEK 52", departureDate: "2027-01-24" })], "en", "Eva").message;
    expect(two.indexOf("- CZ1")).toBeLessThan(two.indexOf("Sailing: WEEK 51"));
    expect(two.indexOf("Sailing: WEEK 51")).toBeLessThan(two.indexOf("- CZ2"));
    expect(two).toContain("Sailing: WEEK 52");
  });

  it("keep the user's own wording for one shipment, and give no date or reason of cargo left behind", () => {
    expect(messageOf("sailed", only(shipment(1)), [sailing()], "en", "Eva", { subject: "Gone {reference}", message: "Hi {contact}, {facts}" }).subject).toBe("Gone CZ1");
    const left = messageOf("left_behind", only(shipment(1, { estimatedArrival: "2027-02-20" })), [sailing()], "en", "Eva").message;
    expect(left).toContain("was not loaded on the planned sailing");
    expect(left).not.toMatch(/\d\d\.\d\d\.\d{4}|WEEK/);
  });

  it("say the carrier's arrival before any other, and the shipment's own once it sailed", () => {
    const carrier = sailing({ masterJobArrival: { estimatedArrival: "2027-02-25", actualArrival: null, availableAtHub: null } });
    expect(messageArrival("sailed", shipment(1, { estimatedArrival: "2027-02-22" }), carrier).eta).toBe("2027-02-25");
    expect(messageArrival("sailed", shipment(1, { estimatedArrival: "2027-02-22" }), sailing()).eta).toBe("2027-02-22");
    // A day before the departure is the old sailing's.
    expect(messageArrival("dates_changed", shipment(1, { estimatedArrival: "2027-01-02" }), sailing()).eta).toBe("2027-02-20");
    expect(messageArrival("sailed", shipment(1, { actualArrival: "2027-02-21" }), carrier)).toMatchObject({ eta: "2027-02-21", arrived: true });
    expect(messageArrival("rolled", shipment(1), null).eta).toBeNull();
  });
});

describe("a moved departure and a part load", () => {
  it("give the new ETA with the new ETD, not the one the shipment still holds", () => {
    const held = { estimatedArrival: "2027-02-10" };
    expect(messageArrival("dates_changed", shipment(1, { ...held, departureMoved: true }), sailing()).eta).toBe("2027-02-20");
    // Only the ETA moved: the shipment's own is the news.
    expect(messageArrival("dates_changed", shipment(1, held), sailing()).eta).toBe("2027-02-10");
    expect(messageRemarks("dates_changed", [shipment(1, { ...held, departureMoved: true })], [sailing()]).join(" ")).toContain("CZ1 (10.02.2027)");
  });

  it("say how many colli sailed of a shipment loaded in part, without the weight of all of it", () => {
    const part = shipment(1, { loadedColli: 3 });
    expect(messageOf("sailed", only(part), [sailing()], "en", "Eva").message).toContain("Cargo: 3 of 4 colli\n");
    expect(messageOf("sailed", only(part, shipment(2)), [sailing()], "cs", "Eva").message).toContain("- CZ1: 3 z 4 ks\n- CZ2: 4 ks, 1 500 kg");
    expect(messageRemarks("sailed", [part, shipment(2)], [sailing()])).toEqual(["CZ1: only 3 of 4 colli were loaded, and the message gives that many. Add when the rest follows, if it is known."]);
  });
});

describe("the recording of a written message", () => {
  it("says who was told and the ETA it gave, not one taken out of the text", () => {
    const g = only(shipment(1), shipment(2, { recipient: { party: "consignee", id: "alfa", name: "Alfa s.r.o.", language: "cs" } }));
    expect(toldOf("booking_confirmed", g, [sailing()], "ETA: 20.02.2027")).toEqual([{ shipmentId: "id1", party: "customer", eta: "2027-02-20" }, { shipmentId: "id2", party: "consignee", eta: "2027-02-20" }]);
    expect(toldOf("booking_confirmed", g, [sailing()], "soon")[0]).toEqual({ shipmentId: "id1", party: "customer" });
  });
});

describe("what to look at first", () => {
  it("says the address, the cut-off or the departure missing, and a shipment that holds another ETA", () => {
    expect(messageRemarks("booking_confirmed", [shipment(1)], [sailing()])).toEqual([]);
    const words = messageRemarks("booking_confirmed", [shipment(1, { estimatedArrival: "2027-03-01" }), shipment(2, { sailingId: null })], [sailing({ deliverTo: " ", cutoffDate: null, departureDate: null })]).join(" ");
    for (const part of ["does not say where", "no cut-off", "no departure date", "CZ2: on no sailing", "CZ1 (01.03.2027)"]) expect(words).toContain(part);
    expect(messageRemarks("left_behind", [shipment(1, { sailingId: null })], [])).toEqual([]);
  });
});

describe("a cancelled sailing with no other yet (Council Outlay 19, K14)", () => {
  const waits = { sailingId: null, estimatedArrival: "2027-01-30", sailingCancelled: true as const };
  it("says it was cancelled and that the new one follows, with no date and no reason", () => {
    const { subject, message } = messageOf("rolled", only(shipment(1, waits)), [sailing()], "en", "Eva");
    expect(subject).toBe("CZ1 · sailing cancelled");
    expect(message).toContain("the planned sailing of your shipment CZ1 has been cancelled. We will let you know the new sailing.");
    expect(message).not.toMatch(/\d\d\.\d\d\.2027|moved to a later sailing/);
    expect(messageOf("rolled", only(shipment(1, waits), shipment(2, waits)), [sailing()], "cs", "Eva").message).toContain("plánovaný odjezd Vašich zásilek byl zrušen");
  });

  it("says no sailing was cancelled when the shipment was only taken off the one it was moved to", () => {
    const off = { ...waits, sailingCancelled: undefined };
    const one = messageOf("rolled", only(shipment(1, off)), [sailing()], "en", "Eva");
    expect(one.subject).toBe("CZ1 · change of sailing");
    expect(one.message).toContain("your shipment CZ1 will not go on the planned sailing. We will let you know the new sailing.");
    for (const group of [only(shipment(1, off), shipment(2, waits)), only(shipment(1, off), shipment(2))]) expect(messageOf("rolled", group, [sailing()], "cs", "Eva").message).not.toMatch(/zrušen|30\.01\.2027/);
  });

  it("gives the new sailing of those that have one", () => {
    const { message } = messageOf("rolled", only(shipment(1), shipment(2, waits)), [sailing()], "en", "Eva");
    expect(message).toContain("Where the new sailing is known, it is given below");
    expect(message).toContain("Sailing: WEEK 51");
    expect(message).not.toContain("30.01.2027");
  });
});
