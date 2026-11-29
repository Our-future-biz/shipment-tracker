import { describe, expect, it } from "vitest";
import { DELIVERED_AT_NEEDED, PUBLIC_STATUS, canRespond, canUploadPod, deliveredAtToSend, podFormProblem, podProblem, podWordProblem, pragueTimeNote, respondProblem, confirmDraftOf, confirmRequest, confirmProblem, confirmBegun } from "./publicOrder";

describe("haulier page", () => {
  it("names every status in Czech and English", () => {
    expect(PUBLIC_STATUS.AWAITING_CONFIRMATION).toMatchObject({ cs: "Čeká na potvrzení", en: "Awaiting your confirmation" });
    expect(Object.keys(PUBLIC_STATUS)).toHaveLength(4);
  });

  it("asks to confirm once, and the POD once after confirming", () => {
    expect(canRespond({ status: "AWAITING_CONFIRMATION" })).toBe(true);
    expect(canRespond({ status: "CONFIRMED" })).toBe(false);
    expect(canUploadPod({ status: "AWAITING_CONFIRMATION", podUploaded: false })).toBe(false);
    expect(canUploadPod({ status: "CONFIRMED", podUploaded: false })).toBe(true);
    expect(canUploadPod({ status: "DELIVERED", podUploaded: true })).toBe(false);
    expect(canUploadPod({ status: "REJECTED", podUploaded: false })).toBe(false);
  });

  it("needs a name, and a reason to reject", () => {
    expect(respondProblem("CONFIRM", "", "")?.en).toBe("Enter your name.");
    expect(respondProblem("CONFIRM", "Jan", "")).toBeNull();
    expect(respondProblem("REJECT", "Jan", "")?.cs).toBe("Uveďte důvod odmítnutí.");
    expect(respondProblem("REJECT", "Jan", "no truck")).toBeNull();
  });

  it("needs the file and the receiver for a POD, never a future time", () => {
    const now = new Date("2026-10-15T12:00:00Z");
    expect(podProblem(false, "Eva", null, now)?.en).toMatch(/photo or PDF/);
    expect(podProblem(true, "", null, now)?.en).toBe("Enter the receiver's name.");
    expect(podProblem(true, "Eva", "2026-10-15T13:00:00Z", now)?.en).toMatch(/future/);
    expect(podProblem(true, "Eva", "2026-10-15T11:00:00Z", now)).toBeNull();
  });

  it("sends no delivery time (now, as the server receives it) until the driver sets one, then that time", () => {
    // The field starts empty: a time filled in when the page opened would stamp every stop of a run then.
    expect(deliveredAtToSend("")).toBeNull();
    expect(deliveredAtToSend("not a time")).toBeNull();
    expect(deliveredAtToSend("2026-10-15T14:05")).toBe(new Date(2026, 9, 15, 14, 5).toISOString());
  });
});

// Test Council S6-05: the field is read in the phone's zone; the time is said back in Prague time before it is sent.
describe("the delivery time said back in Prague time", () => {
  it("shows the Prague day and time of the moment that will be recorded, across midnight at a month's end too", () => {
    // A phone on Kyiv time typing 00:30 on 1 November sends 22:30 UTC = 23:30 on 31 October in Prague.
    expect(pragueTimeNote("2026-10-31T22:30:00.000Z")).toEqual({
      cs: "Zapíše se jako doručeno 31.10.2026 23:30 (čas v Praze).",
      en: "It will be recorded as delivered on 31.10.2026 23:30 (Prague time).",
    });
    expect(pragueTimeNote("2026-07-15T12:05:00.000Z").en).toContain("15.07.2026 14:05");
  });
});

// Owl Council 3, R9 · C2: the haulier says whether the CMR has remarks, and when it delivered.
describe("the haulier's word on its POD", () => {
  it("asks whether the document has remarks, and what they say", () => {
    expect(podWordProblem(null, "")).toEqual({ cs: "Uveďte, zda má doklad výhrady.", en: "Say whether the document has remarks." });
    expect(podWordProblem("REMARKS", " a ")).toEqual({ cs: "Napište, jaké výhrady doklad má.", en: "Write what the remarks say." });
    expect(podWordProblem("CLEAN", "")).toBeNull();
    expect(podWordProblem("REMARKS", "Box dented")).toBeNull();
  });

  it("needs the delivery time for a delivery not stamped yet, after the file and the receiver", () => {
    const f = { hasFile: true, receiverName: "Jana", deliveredAt: null, deliveredAtNeeded: true, word: "CLEAN" as const, remarks: "" };
    expect(podFormProblem({ ...f, hasFile: false })).toMatchObject({ en: "Choose a photo or PDF of the document." });
    expect(podFormProblem(f)).toBe(DELIVERED_AT_NEEDED);
    expect(podFormProblem({ ...f, deliveredAtNeeded: false })).toBeNull();
    expect(podFormProblem({ ...f, deliveredAt: "2026-10-15T08:30:00.000Z", word: null }, new Date("2026-10-15T10:00:00Z"))).toMatchObject({ en: "Say whether the document has remarks." });
    expect(podFormProblem({ ...f, deliveredAt: "2026-10-15T08:30:00.000Z" }, new Date("2026-10-15T10:00:00Z"))).toBeNull();
  });
});

describe("what a Confirm gives (Owl Council 3, D27)", () => {
  const draft = { tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr", driverPhone: "+420 603 111 222", acceptConditions: false, vehicleLater: false };
  it("asks the truck, the driver and the phone, and the conditions once we have them", () => {
    expect(confirmProblem(draft, null)).toBeNull();
    expect(confirmProblem({ ...draft, tractorPlate: " " }, null)?.en).toBe("Enter the truck's registration plate.");
    expect(confirmProblem({ ...draft, driverPhone: "x" }, null)?.en).toMatch(/driver's phone/);
    expect(confirmProblem(draft, { version: 2 })?.en).toBe("Accept our carrier conditions.");
    expect(confirmProblem({ ...draft, acceptConditions: true }, { version: 2 })).toBeNull();
    expect(confirmDraftOf({ tractorPlate: "1AB2345", trailerPlate: "", driverName: "", driverPhone: "" })).toMatchObject({ tractorPlate: "1AB2345", acceptConditions: false });
  });
});

describe("Test Council fix step 3: what the haulier's Confirm carries", () => {
  const draft = { tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "", acceptConditions: false, vehicleLater: false };

  it("'not known yet' lets the truck and driver stay empty; what is typed is still checked (S10-Q3)", () => {
    expect(confirmProblem(draft, null)?.en).toBe("Enter the truck's registration plate.");
    expect(confirmProblem({ ...draft, vehicleLater: true }, null)).toBeNull();
    expect(confirmProblem({ ...draft, vehicleLater: true, driverPhone: "x" }, null)?.en).toMatch(/driver's phone/);
    expect(confirmProblem({ ...draft, vehicleLater: true, driverName: "P" }, null)?.en).toBe("Enter the driver's name.");
    // The conditions are accepted either way.
    expect(confirmProblem({ ...draft, vehicleLater: true }, { version: 2 })?.en).toBe("Accept our carrier conditions.");
  });

  it("sends the conditions' version and the order's send time the page showed (S10-04, S8-11)", () => {
    const full = { ...draft, tractorPlate: "1AB2345", driverName: "Petr", driverPhone: "+420 603 111 222", acceptConditions: true };
    expect(confirmRequest(full, { conditions: { version: 2 }, sentAt: "2026-10-14T08:00:00.000Z" })).toMatchObject({ tractorPlate: "1AB2345", acceptConditions: true, conditionsVersion: 2, orderSentAt: "2026-10-14T08:00:00.000Z" });
    const plain = confirmRequest(full, { conditions: null, sentAt: null });
    expect("conditionsVersion" in plain || "orderSentAt" in plain).toBe(false);
  });
});

describe("why Confirm is off, said once the haulier has begun", () => {
  it("is said with \"not known yet\" ticked and the conditions not accepted", () => {
    const empty = confirmDraftOf({ tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "" });
    expect(confirmBegun(empty)).toBe(false);
    const later = { ...empty, vehicleLater: true };
    expect(confirmBegun(later)).toBe(true);
    expect(confirmProblem(later, { version: 2 })?.en).toBe("Accept our carrier conditions.");
    expect(confirmBegun({ ...empty, driverName: "Jan" })).toBe(true);
  });
});
