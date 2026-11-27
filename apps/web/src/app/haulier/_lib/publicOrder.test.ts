import { describe, expect, it } from "vitest";
import { DELIVERED_AT_NEEDED, PUBLIC_STATUS, canRespond, canUploadPod, deliveredAtToSend, podFormProblem, podProblem, podWordProblem, respondProblem, confirmDraftOf, confirmProblem } from "./publicOrder";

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
  const draft = { tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr", driverPhone: "+420 603 111 222", acceptConditions: false };
  it("asks the truck, the driver and the phone, and the conditions once we have them", () => {
    expect(confirmProblem(draft, null)).toBeNull();
    expect(confirmProblem({ ...draft, tractorPlate: " " }, null)?.en).toBe("Enter the truck's registration plate.");
    expect(confirmProblem({ ...draft, driverPhone: "x" }, null)?.en).toMatch(/driver's phone/);
    expect(confirmProblem(draft, { version: 2 })?.en).toBe("Accept our carrier conditions.");
    expect(confirmProblem({ ...draft, acceptConditions: true }, { version: 2 })).toBeNull();
    expect(confirmDraftOf({ tractorPlate: "1AB2345", trailerPlate: "", driverName: "", driverPhone: "" })).toMatchObject({ tractorPlate: "1AB2345", acceptConditions: false });
  });
});
