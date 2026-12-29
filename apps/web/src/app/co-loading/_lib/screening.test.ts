import { describe, expect, it } from "vitest";
import { isTypedParty, ownReadFailed, screeningForMarks, screeningView, typedRecordWords, typedScreeningDialog, typedScreeningRequest, typedScreeningSubtitle, unreadMatchesWords, type ScreenedParty } from "./screening";

// The sailing's Sanctions screening card: a party typed by hand, screened on the card (Test Council S2-Q3, S2-15; Review money M2).

const typed = (more: Partial<ScreenedParty> = {}): ScreenedParty => ({
  customerId: null,
  name: "Shenzhen Star Ltd",
  roles: ["Shipper"],
  jobNumbers: ["CZLCL00000301"],
  state: "none",
  screenedAt: null,
  recorded: null,
  ...more,
});
const recorded = (more: Partial<NonNullable<ScreenedParty["recorded"]>> = {}): NonNullable<ScreenedParty["recorded"]> => ({
  result: "match",
  lists: "EU, OFAC",
  note: "",
  by: "Eva",
  at: "2026-11-20T10:00:00Z",
  ...more,
});

describe("a party typed by hand on the sailing's screening card", () => {
  it("is screened on the card when it is no Customer Database company", () => {
    expect(isTypedParty(typed())).toBe(true);
    expect(isTypedParty(typed({ customerId: "c1" }))).toBe(false);
  });

  it("records under the name as typed on the shipments", () => {
    expect(typedScreeningRequest(typed(), { result: "clear", lists: "EU", note: "nothing found" })).toEqual({ name: "Shenzhen Star Ltd", result: "clear", lists: "EU", note: "nothing found" });
  });

  it("opens the dialog on the screening its row stands on: after a match, a clear is a manager's", () => {
    expect(typedScreeningDialog(typed({ recorded: recorded() }))).toMatchObject({ title: "Record a screening of Shenzhen Star Ltd", current: "match", lists: "EU, OFAC" });
    expect(typedScreeningDialog(typed())).toMatchObject({ current: "", lists: undefined });
    expect(typedScreeningDialog(null)).toBeNull();
  });

  it("says the screening recorded, and the shipment it was recorded on when that is not one of this sailing's (Review money M2)", () => {
    expect(typedRecordWords(typed({ recorded: recorded({ note: "same address", recordedOn: "CZLCL00000999" }) }))).toEqual({
      company: null,
      line: "Match against EU, OFAC · same address · Eva · recorded on CZLCL00000999",
    });
    // Recorded on one of the sailing's own shipments: not named again.
    expect(typedRecordWords(typed({ recorded: recorded({ recordedOn: "CZLCL00000301", lists: "" }) })).line).toBe("Match against lists not named · Eva");
    expect(typedRecordWords(typed())).toEqual({ company: null, line: null });
  });

  it("links a Customer Database company of the same name that matched, where its lists and note are (Review money M2)", () => {
    const words = typedRecordWords(typed({ recorded: recorded({ result: "possible_match", company: { id: "c9", name: "Shenzhen Star Ltd." } }) }));
    expect(words).toEqual({ company: { id: "c9", name: "Shenzhen Star Ltd.", text: "Possible match in the Customer Database as" }, line: null });
  });

  it("says that a company that was renamed had this name before, not that it reads as it", () => {
    const party = typed({ recorded: recorded({ company: { id: "c9", name: "Blue Harbour Ltd", formerly: true } }) });
    expect(typedRecordWords(party).company).toEqual({ id: "c9", name: "Blue Harbour Ltd", text: "Match in the Customer Database as an earlier name of" });
    expect(typedScreeningSubtitle(party)).toContain("Blue Harbour Ltd in the Customer Database had this name before and its screening found a match.");
  });

  it("says in the dialog where the screening is kept, and the company it stands on", () => {
    const company = typed({ jobNumbers: ["J1", "J2"], recorded: recorded({ company: { id: "c9", name: "Star" } }) });
    expect(typedScreeningSubtitle(company)).toBe(
      "Typed by hand on J1, J2: the screening is kept with each of these shipments. A match counts wherever this name is typed by hand; a clear after a match counts for these shipments only. Star in the Customer Database reads as this name and its screening found a match. The app checks no list: record what you found, with your name and the time.",
    );
    expect(typedScreeningSubtitle(typed())).toContain("the screening is kept with the shipment. A match counts wherever this name is typed by hand; a clear after a match counts for this shipment only.");
    expect(typedScreeningSubtitle(null)).toBe("");
  });

  it("names a match known while the Customer Database could not be read (Test Council S2-15)", () => {
    expect(unreadMatchesWords([typed({ jobNumbers: ["J1", "J2"] }), typed({ name: "Red Sea Co", jobNumbers: ["J3"] })])).toBe(
      "Matched all the same, screened as a name typed by hand: Shenzhen Star Ltd (J1, J2); Red Sea Co (J3).",
    );
    expect(unreadMatchesWords([])).toBeNull();
  });
});

describe("what the card shows when a read fails (Co-Loading fault 42)", () => {
  const read = { read: true, parties: [typed({ state: "clear" })] };

  it("keeps the last table when a refresh fails, and says so", () => {
    expect(screeningView(read, false)).toBe("read");
    expect(screeningView(read, true)).toBe("stale");
  });

  it("is unread, never all clear, when nothing was read yet or the Customer Database did not answer", () => {
    expect(screeningView(null, true)).toBe("unread");
    expect(screeningView(null, false)).toBe("unread");
    expect(screeningView({ read: false, parties: [typed()] }, false)).toBe("unread");
    expect(screeningView({ read: false, parties: [typed()] }, true)).toBe("unread");
    // No table to keep.
    expect(screeningView({ read: true, parties: [] }, true)).toBe("unread");
  });

  it("blames the Customer Database only where that is what did not answer", () => {
    expect(ownReadFailed(null, true)).toBe(true);
    expect(ownReadFailed({ read: true }, true)).toBe(true);
    expect(ownReadFailed({ read: false }, false)).toBe(false);
    expect(ownReadFailed({ read: false }, true)).toBe(false);
  });

  it("marks the header too when the first read failed, and nothing while it is still being read", () => {
    expect(screeningForMarks(null, true)).toEqual({ unscreened: 0, hits: 0, read: false });
    expect(screeningForMarks(null, false)).toBeNull();
    // A refresh that failed keeps the marks of the last read.
    const last = { unscreened: 1, hits: 2, read: true };
    expect(screeningForMarks(last, true)).toBe(last);
  });
});
