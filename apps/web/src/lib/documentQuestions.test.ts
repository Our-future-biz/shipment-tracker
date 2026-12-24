import { describe, expect, it } from "vitest";
import { customsStatusWith, deleteDocumentQuestion, deleteMessageQuestion, takeBackQuestion } from "./documentQuestions";

const doc = (over = {}) => ({ id: "inv", fileName: "a.pdf", documentType: "Invoice", customsStatus: "approved", customsNote: "", customsReviewedAt: "2026-11-06T10:00:00Z", customsReviewedByName: "Petr Novák", ...over });
const packing = { id: "pl", documentType: "Packing list", customsStatus: "approved" };
const around = (d = doc(), customsStatus: string | undefined = "Customs Cleared/Released", over = {}) => ({ customsStatus, documents: [d, packing], ...over });
const PLAIN = '"a.pdf" will be deleted, the file with it. It cannot be brought back.';

describe("the Customs Status these documents give, as the server decides it", () => {
  const inv = (customsStatus: string) => ({ documentType: "Invoice", customsStatus });
  it("waits for both types, one declined not counted; pends while one waits; else keeps a step set by hand", () => {
    expect(customsStatusWith([packing], "Paperwork Verified")).toBe("Waiting For Commercial Paperwork");
    expect(customsStatusWith([inv("declined"), packing], "")).toBe("Waiting For Commercial Paperwork");
    expect(customsStatusWith([inv("approved"), inv(""), packing], "Customs Cleared/Released")).toBe("Paperwork Verification Pending");
    expect(customsStatusWith([inv("approved"), inv("declined"), packing], "Under Customs Clearance")).toBe("Under Customs Clearance");
    expect(customsStatusWith([inv("approved"), packing], "Paperwork Verification Pending")).toBe("Paperwork Verified");
  });
});

describe("the question before a verdict is taken back", () => {
  it("says whose it is, and that a released shipment is no longer released", () => {
    const text = takeBackQuestion(doc(), around());
    expect(text).toContain('"a.pdf" was approved by Petr Novák on ');
    expect(text).toContain("changes from “Customs Cleared/Released” to “Paperwork Verification Pending”");
  });

  it("says nothing of the status when it does not move, or is not known", () => {
    const origin = doc({ documentType: "Certificate of origin" });
    expect(takeBackQuestion(origin, { customsStatus: "Customs Cleared/Released", documents: [origin, doc({ id: "i2" }), packing] })).not.toContain("Customs Status");
    expect(takeBackQuestion(doc(), { ...around(doc(), "Paperwork Verification Pending"), documents: [doc(), { ...packing, customsStatus: "" }] })).not.toContain("Customs Status");
    expect(takeBackQuestion(doc(), { documents: [doc(), packing] })).not.toContain("Customs Status");
  });

  it("repeats a decline's reason, and leaves out a name or time nobody knows", () => {
    const declined = doc({ customsStatus: "declined", customsNote: "Blurred", customsReviewedAt: null, customsReviewedByName: "" });
    expect(takeBackQuestion(declined, around(declined, ""))).toContain('"a.pdf" was declined. The reason was: “Blurred”.');
  });

  it("says when a colleague took it back first", () => {
    expect(takeBackQuestion(doc({ customsStatus: "" }), around())).toContain("already waits for review");
  });
});

describe("what could not be read as the question was asked", () => {
  it("is said, each part of it, and nothing when all was read", () => {
    const text = (unread: object) => takeBackQuestion(doc(), around(doc(), "Paperwork Verified", { unread }));
    expect(text({ shipment: true })).toContain("The shipment could not be read just now: its Customs Status may have changed since this page was read.");
    expect(text({ shipment: true, documents: true })).toContain("its Customs Status and its documents may have changed");
    // The requests are no part of the question before Change, but of the one before Delete.
    for (const unread of [{}, { shipment: false }, { requests: true }]) expect(text(unread)).not.toContain("could not be read");
    expect(deleteDocumentQuestion(doc(), around(doc(), "Paperwork Verified", { unread: { shipment: true, documents: true, requests: true } }))).toContain(
      "its Customs Status, its documents and the requests to change them may have changed",
    );
  });
});

describe("the question before a document is deleted", () => {
  it("says that customs' approval, the Customs Status and a waiting request go with it", () => {
    const text = deleteDocumentQuestion(doc(), around(doc(), "Paperwork Verified", { waitingRequestBy: "Jan Dvořák" }));
    expect(text).toContain("Customs has it as approved by Petr Novák");
    expect(text).toContain("The waiting request to change it, asked by Jan Dvořák, ends too.");
    expect(text).toContain("changes from “Paperwork Verified” to “Waiting For Commercial Paperwork”");
  });

  it("says that a release set before may come back, when the last document waiting for review goes", () => {
    const second = doc({ id: "i2", customsStatus: "" });
    const text = deleteDocumentQuestion(second, { customsStatus: "Paperwork Verification Pending", documents: [doc(), second, packing] });
    expect(text).toContain("to “Paperwork Verified”, or back to “Under Customs Clearance” or “Customs Cleared/Released” if that was set before.");
  });

  it("says only what is so", () => {
    const declined = doc({ customsStatus: "declined" });
    expect(deleteDocumentQuestion(declined, around(declined, "Waiting For Commercial Paperwork"))).toBe(PLAIN);
    // A second approved invoice keeps the status.
    expect(deleteDocumentQuestion(doc(), { customsStatus: "Customs Cleared/Released", documents: [doc(), doc({ id: "i2" }), packing] })).not.toContain("Customs Status");
  });
});

// Final check 09c: "Delete this message?" took the approved invoice and the customs release with it, unsaid.
describe("the question before a chat message is deleted with its files", () => {
  it("names the files, customs' approval, a waiting request and how the Customs Status moves", () => {
    const text = deleteMessageQuestion([doc()], { ...around(), waitingFor: ["a.pdf"] });
    expect(text).toContain('The file sent with it, "a.pdf", is deleted too. This cannot be undone.');
    expect(text).toContain('Customs has "a.pdf" as approved by Petr Novák on ');
    expect(text).toContain('The waiting request to change "a.pdf" ends too.');
    expect(text).toContain("changes from “Customs Cleared/Released” to “Waiting For Commercial Paperwork”");
  });

  it("takes all its files together, and says only what is so", () => {
    const both = [doc(), { ...doc({ id: "pl", fileName: "p.pdf" }), documentType: "Packing list" }];
    expect(deleteMessageQuestion(both, { customsStatus: "Paperwork Verified", documents: both })).toContain('The 2 files sent with it, "a.pdf", "p.pdf", are deleted too.');
    const photo = doc({ id: "x", fileName: "x.jpg", documentType: "", customsStatus: "" });
    expect(deleteMessageQuestion([photo], { customsStatus: "Customs Cleared/Released", documents: [doc(), packing, photo] })).toBe('The file sent with it, "x.jpg", is deleted too. This cannot be undone.');
    expect(deleteMessageQuestion([], { documents: [] })).toBe("The message will be deleted.");
  });

  it("says that a supplier invoice's document stays, and what could not be read", () => {
    expect(deleteMessageQuestion([doc({ documentType: "Seafreight Charges", customsStatus: "" })], { documents: [] })).toContain("approved or paid supplier invoice stays in Documents");
    expect(deleteMessageQuestion([doc({ customsStatus: "" })], { documents: [], unread: { shipment: true, documents: true } })).toContain("could not be read just now");
  });
});
