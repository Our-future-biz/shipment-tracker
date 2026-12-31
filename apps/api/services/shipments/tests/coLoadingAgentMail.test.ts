import { describe, expect, it } from "vitest";
import { atOnceMail, digestDue, digestMail, portalUrl, reminderProblem, reminderSubject } from "../lib/coLoadingAgentMail";

const APP = "https://app.example";
const line = (text: string, more: object = {}) => ({ serviceId: "s1", service: "Shanghai LCL", sailingId: null, text, ...more });

describe("the e-mails to a handling agent (Council Outlay 18, T4)", () => {
  it("go once a day from 7:00 Prague time on Czech working days, summer and winter", () => {
    expect(digestDue(new Date("2027-01-05T05:59:00Z"))).toBe(false);
    expect(digestDue(new Date("2027-01-05T06:00:00Z"))).toBe(true);
    expect(digestDue(new Date("2027-07-07T05:00:00Z"))).toBe(true);
    expect(digestDue(new Date("2027-01-05T09:00:00Z"))).toBe(false);
    // New Year's Day, and a Saturday.
    expect(digestDue(new Date("2027-01-01T06:30:00Z"))).toBe(false);
    expect(digestDue(new Date("2027-01-09T06:30:00Z"))).toBe(false);
  });

  it("link to the sailing, the service or the portal's home", () => {
    expect(portalUrl(APP, { serviceId: "s1", sailingId: "x" })).toBe(`${APP}/co-loading/agent/x`);
    expect(portalUrl(APP, { serviceId: "s1", sailingId: null })).toBe(`${APP}/co-loading/agent?service=s1`);
    expect(portalUrl(APP, {})).toBe(`${APP}/co-loading/agent`);
  });

  it("say one piece of news at once, on one line in the subject", () => {
    const mail = atOnceMail(line("Your box MSC Anna 1W was refused. Too\nearly"), "CTO", APP);
    expect(mail.subject).toBe("Your box MSC Anna 1W was refused. Too early");
    expect(mail.text).toContain("Your box MSC Anna 1W was refused. Too early.\nService: Shanghai LCL");
    expect(mail.text).toContain(`${APP}/co-loading/agent?service=s1`);
    expect(mail.text).toContain("switch these e-mails off");
    expect(atOnceMail(line("x".repeat(400)), "", APP).subject).toHaveLength(120);
  });

  it("gather the day's news by service, and count what is left out", () => {
    const mail = digestMail([line("A confirmed"), line("B confirmed", { serviceId: "s2", service: "Ningbo LCL" }), line("C confirmed")], 2, "CTO", APP);
    expect(mail.subject).toBe("Agent portal of CTO: 5 new");
    expect(mail.text).toContain("Shanghai LCL\n- A confirmed\n- C confirmed\n\nNingbo LCL\n- B confirmed\n");
    expect(mail.text).toContain("And 2 more in the portal.");
    expect(mail.text).toContain(`${APP}/co-loading/agent\n`);
    expect(digestMail([line("A")], 0, "", APP).text).toContain("?service=s1");
  });

  it("a reminder needs a subject and a text, within what is taken", () => {
    expect(reminderProblem(" ", "x")).toMatch(/Write/);
    expect(reminderProblem("x", " \n")).toMatch(/Write/);
    expect(reminderProblem("x".repeat(201), "x")).toMatch(/200/);
    expect(reminderProblem("x", "x".repeat(10_001))).toMatch(/10,000/);
    expect(reminderProblem("ž".repeat(200), "ž".repeat(10_000))).toBeNull();
    expect(reminderSubject(" A\r\nBcc: x ")).toBe("A Bcc: x");
  });
});
