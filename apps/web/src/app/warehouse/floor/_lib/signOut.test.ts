import { describe, expect, it } from "vitest";
import { signOutWarning } from "./signOut";

// Review of system-26 (finding 8): a warehouse hand's Sign out reloaded to the login page at once -
// writes held only in memory were lost, and stored ones waited for that hand alone, until too old.
describe("what Sign out on the phone says first", () => {
  it("says nothing when nothing of the hand's waits: sign out at once", () => {
    expect(signOutWarning({ mine: 0, notSaved: false, online: true })).toBeNull();
    expect(signOutWarning({ mine: 0, notSaved: false, online: false })).toBeNull();
  });

  it("says the hand's own writes wait for them alone, until 12 hours old, and offers to send them", () => {
    const w = signOutWarning({ mine: 3, notSaved: false, online: true })!;
    expect(w.level).toBe("waits");
    expect(w.title).toBe("3 writes not sent yet");
    expect(w.text).toBe(
      "3 writes made on this phone wait to be sent. Only you can send them: signed out, they wait until you sign in on this phone again, and after 12 hours they are too old to send. Send them now first.",
    );
    const one = signOutWarning({ mine: 1, notSaved: false, online: false })!;
    expect(one.title).toBe("1 write not sent yet");
    expect(one.text).toMatch(/^1 write made on this phone waits to be sent\. Only you can send it: signed out, it waits/);
    expect(one.text).toMatch(/There is no connection to send it now: wait until the phone is back online\.$/);
  });

  it("warns hard while a write could not be stored: signing out loses it", () => {
    const w = signOutWarning({ mine: 2, notSaved: true, online: true })!;
    expect(w.level).toBe("lost");
    expect(w.title).toBe("Writes will be lost");
    expect(w.text).toMatch(/signing out loses them for good\. Send them now first\.$/);
    expect(signOutWarning({ mine: 0, notSaved: true, online: false })!.level).toBe("lost");
  });
});
