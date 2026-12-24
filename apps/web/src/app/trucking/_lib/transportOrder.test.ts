import { describe, expect, it, vi } from "vitest";
import {
  mobileHint,
  orderChangedText,
  mobileToSave,
  LINK_SHOWN_ONCE,
  PIN_EXPLANATION,
  RECORDED_AS_SENT,
  conditionsLine,
  copyText,
  invalidRecipients,
  orderRecipientsOf,
  parseRecipients,
  pinProblem,
  pinValue,
  recordAsSentLabel,
  afterRecordedSend,
  linkViewText,
  pdfNotDownloadedText,
  sendDialogText,
  orderSenderWarning,
} from "./transportOrder";

describe("our company on the order (OR30-1207, OR30-1212)", () => {
  const issuer = { companyName: "SSL s.r.o.", street: "Na Příkopě 1", city: "Praha", ico: "12345678", dic: "CZ12345678", vatPayer: true };
  const none = { companyName: "", street: "", city: "", ico: "", dic: "", vatPayer: true };
  const quote = { name: "SSL s.r.o.", address: "Na Příkopě 1\nPraha", companyId: "12345678", vatId: "CZ12345678" };
  const noQuote = { name: "", address: "", companyId: "", vatId: "" };

  it("says nothing when the order carries it, from either place", () => {
    expect(orderSenderWarning(issuer, noQuote, false)).toBeNull();
    expect(orderSenderWarning(none, quote, false)).toBeNull();
    expect(orderSenderWarning({ ...issuer, dic: "", vatPayer: false }, noQuote, false)).toBeNull();
    // One source unread, the other complete: nothing is missing.
    expect(orderSenderWarning(issuer, null, true)).toBeNull();
  });

  it("names what is missing and where to fill it in", () => {
    expect(orderSenderWarning(none, noQuote, false)).toMatchObject({ message: "The order goes out without our company's name, address, IČO and DIČ", description: expect.stringContaining("on the Organization page") });
    expect(orderSenderWarning({ ...issuer, dic: "" }, noQuote, false)?.message).toBe("The order goes out without our company's DIČ");
    // A name of its own prints its own address, not the quotations' one, as the server does.
    expect(orderSenderWarning({ ...issuer, street: "", city: "" }, quote, false)?.message).toBe("The order goes out without our company's address");
  });

  it("says when the details could not be read, not that they are missing", () => {
    expect(orderSenderWarning(null, null, true)?.message).toBe("Our company's details could not be read");
    expect(orderSenderWarning(null, noQuote, true)?.message).toBe("Our company's details could not be read");
  });
});

describe("pick-up PIN field", () => {
  it("prints no PIN when the field is empty", () => {
    expect(pinProblem("")).toBeNull();
    expect(pinValue("  ")).toBeNull();
  });

  it("takes 4 to 6 digits, spaces ignored", () => {
    expect(pinProblem("123 456")).toBeNull();
    expect(pinValue("123 456")).toBe("123456");
    expect(pinProblem("123")).toBe("The PIN has 4 to 6 digits");
    expect(pinProblem("1234567")).toBe("The PIN has 4 to 6 digits");
    expect(pinProblem("12a4")).toBe("The PIN has digits only");
  });

  it("explains why the PIN is typed", () => {
    expect(PIN_EXPLANATION).toBe("Shown once in Shipments — type it to print it; it is not stored.");
  });
});

describe("recipients", () => {
  it("splits on commas, semicolons and lines, without repeats", () => {
    expect(parseRecipients("a@x.cz, b@y.cz;\nA@x.cz  ")).toEqual(["a@x.cz", "b@y.cz"]);
  });
  it("finds what is not an e-mail address", () => {
    expect(invalidRecipients(["a@x.cz", "dispecink", "b@y"])).toEqual(["dispecink", "b@y"]);
  });
});

describe("To starts with the haulier's contacts (T8)", () => {
  const contact = (email: string, role: string, isMain = false) => ({ email, role, isMain });

  it("takes the Dispatch / Operations contacts, the main one first", () => {
    expect(
      orderRecipientsOf([contact("boss@bravo.cz", "Owner", true), contact("dispo@bravo.cz", "Dispatch / Operations"), contact("noc@bravo.cz", "Dispatch / Operations", true)]),
    ).toBe("noc@bravo.cz, dispo@bravo.cz");
  });

  it("falls back to the main contact, else the first with an e-mail", () => {
    expect(orderRecipientsOf([contact("a@bravo.cz", "Sales"), contact("boss@bravo.cz", "Owner", true)])).toBe("boss@bravo.cz");
    expect(orderRecipientsOf([contact("", "Owner", true), contact("a@bravo.cz", "Sales")])).toBe("a@bravo.cz");
    // A dispatch contact with no e-mail does not count.
    expect(orderRecipientsOf([contact(" ", "Dispatch / Operations"), contact("a@bravo.cz", "Sales")])).toBe("a@bravo.cz");
  });

  it("starts empty with no contact e-mail", () => {
    expect(orderRecipientsOf([])).toBe("");
    expect(orderRecipientsOf([contact("", "Dispatch / Operations")])).toBe("");
  });
});

describe("the haulier's link shown once (T8/E1)", () => {
  it("says it is shown once and how a new one is made", () => {
    expect(LINK_SHOWN_ONCE).toBe("Shown once: copy it now. Record as sent again adds a new link; this one keeps working for the driver.");
    expect(LINK_SHOWN_ONCE).toContain(recordAsSentLabel(true).replace("…", ""));
  });

  it("copies to the clipboard, and says when it could not", async () => {
    const writeText = vi.fn(async () => undefined);
    expect(await copyText("https://x/haulier/order/t", { writeText })).toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://x/haulier/order/t");
    expect(await copyText("t", { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) })).toBe(false);
    expect(await copyText("t", undefined)).toBe(false);
  });
});

describe("recording a transport order as sent", () => {
  it("never says Send: e-mail is off, the order is recorded as sent", () => {
    expect(recordAsSentLabel(false)).toBe("Record as sent…");
    expect(recordAsSentLabel(true)).toBe("Record as sent again…");
    expect(RECORDED_AS_SENT).toBe("Recorded as sent");
  });
});

describe("after a send is recorded", () => {
  it("shows the haulier's link before the PDF downloads, so a failed download cannot lose it", () => {
    const steps: string[] = [];
    expect(afterRecordedSend(() => steps.push("link"), () => steps.push("pdf"))).toBe(true);
    expect(steps).toEqual(["link", "pdf"]);
  });

  it("keeps the send recorded when the download fails, and says so", () => {
    const showLink = vi.fn();
    expect(
      afterRecordedSend(showLink, () => {
        throw new Error("blocked");
      }),
    ).toBe(false);
    expect(showLink).toHaveBeenCalledOnce();
    expect(pdfNotDownloadedText(true)).toBe("Recorded as sent; the PDF did not download — copy the link below, or Record as sent again for a new PDF");
    expect(pdfNotDownloadedText(false)).toBe("Recorded as sent; the PDF did not download — Record as sent again for a new PDF");
  });

  it("says the order was not e-mailed only when it was not", () => {
    expect(linkViewText("TO-1", true, true)).toEqual({
      message: "TO-1 is recorded as sent — the PDF is downloaded",
      description: "Send the PDF, or this link, to the haulier yourself: it was not e-mailed. Through the link the haulier confirms the order and uploads the POD.",
    });
    expect(linkViewText("TO-1", false, true).message).toBe("TO-1 is e-mailed to the haulier — the PDF is downloaded");
    expect(linkViewText("TO-1", false, true).description).not.toMatch(/not e-mailed|off/);
    expect(linkViewText("TO-1", true, false)).toMatchObject({ message: "TO-1 is recorded as sent", description: expect.stringMatching(/^Send this link to the haulier yourself/) });
  });
});

describe("Record as sent before it is pressed", () => {
  it("says e-mail sending is off only when the server really cannot e-mail", () => {
    const off = sendDialogText(false, 2, true);
    expect(off.banner?.message).toBe("E-mail sending is off in this app");
    expect(off.banner?.description).toMatch(/haulier's link/);
    expect(off.toHint).toMatch(/not e-mailed/);
    expect(off.button).toBe("Record as sent and download PDF");
    expect(sendDialogText(false, 0, false).banner?.description).not.toMatch(/haulier's link/);

    const on = sendDialogText(true, 2, true);
    expect(on.banner).toBeNull();
    expect(on.toHint).not.toMatch(/not e-mailed/);
    expect(on.button).toBe("Send and download PDF");
  });

  it("says that with e-mail on and no address in To the order is only recorded", () => {
    const none = sendDialogText(true, 0, true);
    expect(none.banner?.message).toBe("No address in To");
    expect(none.banner?.message).not.toMatch(/off/);
    expect(none.button).toBe("Record as sent and download PDF");
  });

  it("claims neither the link nor the portal when the haulier's portal users could not be read", () => {
    expect(sendDialogText(false, 2, true, null).banner?.description).toMatch(/could not be read/);
  });

  it("says a haulier working in its portal confirms and uploads the POD there: its order carries no link", () => {
    const portal = sendDialogText(false, 2, true, true);
    expect(portal.banner?.description).toMatch(/confirms the order and uploads the POD in the portal/);
    expect(portal.banner?.description).not.toMatch(/haulier's link/);
    expect(sendDialogText(true, 0, true, true).banner?.description).toMatch(/in the portal/);
    expect(sendDialogText(true, 0, true, false).banner?.description).toMatch(/haulier's link/);
  });

  it("claims nothing while the settings are still read", () => {
    expect(sendDialogText(null, 2, true)).toEqual({ banner: null, toHint: "The haulier's addresses, recorded with the order", button: "Record as sent and download PDF" });
  });
});

describe("what the trip says of our carrier conditions (Test Council S10-03)", () => {
  const at = () => "27.11. 09:12";
  const byUser = { conditionsAccepted: null, transportOrder: { confirmedAt: "2026-11-27T08:12:00Z", confirmedVia: "USER" as const } };

  it("says the version accepted on the link, and that a confirmation recorded by a user accepted none", () => {
    expect(conditionsLine({ ...byUser, conditionsAccepted: { version: 2, by: "Eva (haulier)", at: "2026-11-27T08:12:00Z" } }, 2, at)).toBe("Version 2 accepted by Eva (haulier) 27.11. 09:12");
    expect(conditionsLine(byUser, 2, at)).toMatch(/^Not accepted on the link: the confirmation was recorded by a user/);
  });

  it("says nothing while we have no conditions, or nothing is confirmed yet", () => {
    expect(conditionsLine(byUser, 0, at)).toBe("");
    expect(conditionsLine({ conditionsAccepted: null, transportOrder: { confirmedAt: null, confirmedVia: null } }, 2, at)).toBe("");
    expect(conditionsLine({ conditionsAccepted: null, transportOrder: null }, 2, at)).toBe("");
  });
});

describe("the sender's mobile on the order (Owl Council 3, M7)", () => {
  it("saves what was typed when it is new, and nothing when it is the saved one", () => {
    expect(mobileToSave(null, "+420 777 123 456", true)).toBeNull();
    expect(mobileToSave("+420 777 123 456 ", "+420 777 123 456", true)).toBeNull();
    expect(mobileToSave("+420 602 000 111", "+420 777 123 456", true)).toBe("+420 602 000 111");
    expect(mobileToSave("", "+420 777 123 456", true)).toBe("");
  });

  it("saves a mobile typed while the saved one could not be read, never an empty box", () => {
    expect(mobileToSave("+420 602 000 111", "", false)).toBe("+420 602 000 111");
    expect(mobileToSave("  ", "", false)).toBeNull();
    expect(mobileToSave(null, "", false)).toBeNull();
    expect(mobileHint("", true)).toMatch(/could not be read just now/);
    expect(mobileHint("", false)).toBe("Without it the haulier gets only your name and e-mail");
    expect(mobileHint("+420 602 000 111", true)).toMatch(/^Printed with your name/);
  });
});

describe("an order changed after it was sent", () => {
  it("says the confirmation was cleared, or stays once the goods are picked up (TRC-2981)", () => {
    expect(orderChangedText(false, "record as sent again")).toMatch(/confirmation was cleared — record as sent again/);
    expect(orderChangedText(true, "record as sent again")).toMatch(/picked up, so the haulier's confirmation stays/);
  });
});
