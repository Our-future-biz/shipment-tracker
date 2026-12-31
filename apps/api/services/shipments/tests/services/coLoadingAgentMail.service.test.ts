import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ _internalAgentMailTo: vi.fn() }));
const mail = vi.hoisted(() => ({ emailConfigured: vi.fn(), sendMail: vi.fn() }));
const repo = vi.hoisted(() => ({ atOnce: vi.fn(), moveOn: vi.fn(), tooLateForNow: vi.fn(), withDaily: vi.fn(), dailyFor: vi.fn(), person: vi.fn(), takeDay: vi.fn(), putBack: vi.fn(), setOff: vi.fn(), reminders: vi.fn() }));
const record = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth }));
vi.mock("../../../../lib/email", () => mail);
vi.mock("../../../../lib/appUrl", () => ({ appUrl: () => "https://app.example" }));
vi.mock("../../../../lib/companyUsers", () => ({ userEmailOf: async () => " jana@cto.example " }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ companyID }) }));
vi.mock("../../repositories/coLoadingAgentMail.repository", () => ({ coLoadingAgentMailRepository: repo }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: record }));

import { coLoadingAgentMailService as service } from "../../services/coLoadingAgentMail.service";

const [WEI, LI] = [{ id: "wei", email: "wei@agency.example" }, { id: "li", email: "li@agency.example" }];
const act = { id: "a1", companyId: "c", agentCustomerId: "g", serviceId: "s1", service: "Shanghai", sailingId: null, text: "Your booking of X was refused. Full" };
const actor = { userID: "u", companyID: "c", role: "user" };
const of = { serviceId: "s1", agentCustomerId: "g", shipmentIds: ["x", "y"], jobs: "CZ1, CZ2" };
// Each test its own working morning: the service remembers the day it has gone through.
const days = ["01", "02", "03", "04", "05"];
let morning = new Date("2027-01-05T06:30:00Z");
const noon = new Date("2027-01-05T12:00:00Z");
const to = () => mail.sendMail.mock.calls.map(([m]) => m.to[0]);

beforeEach(() => {
  vi.resetAllMocks();
  mail.emailConfigured.mockReturnValue(true);
  mail.sendMail.mockResolvedValue({ sent: true, error: null, providerId: "p" });
  auth._internalAgentMailTo.mockResolvedValue({ ourCompany: "CTO", accounts: [WEI, LI] });
  repo.atOnce.mockResolvedValue([]);
  repo.withDaily.mockResolvedValue([]);
  repo.person.mockResolvedValue(null);
  repo.moveOn.mockResolvedValue(true);
  repo.takeDay.mockResolvedValue(true);
  repo.dailyFor.mockResolvedValue([act]);
});

describe("while the server has no e-mail", () => {
  it("nothing is read or sent, and the portal offers no choice", async () => {
    mail.emailConfigured.mockReturnValue(false);
    expect(await service.run(morning)).toEqual({ atOnce: 0, daily: 0 });
    expect(repo.atOnce).not.toHaveBeenCalled();
    expect(await service.wanted(actor)).toBeNull();
  });

  it("a reminder is recorded as sent by the user, and never told in the agent's news", async () => {
    mail.emailConfigured.mockReturnValue(false);
    expect(await service.remind(of, "Reminder", "Hello", actor)).toEqual({ emailed: false });
    expect(mail.sendMail).not.toHaveBeenCalled();
    expect(record.add).toHaveBeenCalledWith("ours", { serviceId: "s1", agentCustomerId: "g", shipmentIds: ["x", "y"], did: "reminded", text: "Reminded the agent of CZ1, CZ2", agentText: "" }, actor);
  });
});

describe("a refusal or an approved box", () => {
  beforeEach(() => repo.atOnce.mockResolvedValue([act]));

  it("goes to every account that wants e-mails, one e-mail each", async () => {
    repo.person.mockImplementation(async (id: string) => (id === "li" ? { off: true } : null));
    expect(await service.run(noon)).toEqual({ atOnce: 1, daily: 0 });
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
    expect(mail.sendMail.mock.calls[0]![0]).toMatchObject({ to: ["wei@agency.example"], cc: [], subject: act.text, idempotencyKey: "agent-act-a1-wei" });
    expect(repo.moveOn.mock.calls).toEqual([["a1", "c", "now", "sent"]]);
  });

  it("is marked as sent once it went, never before, and goes with the daily e-mail when it could not be sent", async () => {
    mail.sendMail.mockImplementation(async () => {
      expect(repo.moveOn).not.toHaveBeenCalled();
      return { sent: false, error: "no" };
    });
    await service.run(noon);
    expect(repo.moveOn.mock.calls).toEqual([["a1", "c", "now", "daily"]]);
    // It may have gone all the same: it is tried again with the key it had, which the provider sends once.
    repo.moveOn.mockClear();
    mail.sendMail.mockReset().mockResolvedValue({ sent: false, error: "slow", timedOut: true });
    await service.run(noon);
    expect(repo.moveOn).not.toHaveBeenCalled();
    expect(new Set(mail.sendMail.mock.calls.map(([m]) => m.idempotencyKey))).toEqual(new Set(["agent-act-a1-wei", "agent-act-a1-li"]));
    expect(repo.tooLateForNow).toHaveBeenLastCalledWith(new Date("2027-01-04T12:00:00Z"));
  });

  it("waits for the daily e-mail while the agent has nobody to send it to", async () => {
    auth._internalAgentMailTo.mockResolvedValue({ ourCompany: "CTO", accounts: [] });
    await service.run(noon);
    expect(repo.moveOn.mock.calls).toEqual([["a1", "c", "now", "daily"]]);
  });

  it("is not sent by a second run while the first one still sends", async () => {
    let done = () => {};
    mail.sendMail.mockImplementationOnce(() => new Promise((go) => (done = () => go({ sent: true }))));
    const first = service.run(noon);
    await vi.waitFor(() => expect(mail.sendMail).toHaveBeenCalledTimes(1));
    expect(await service.run(noon)).toEqual({ atOnce: 0, daily: 0 });
    done();
    expect((await first).atOnce).toBe(2);
  });

  it("of one agent that fails holds up no other", async () => {
    repo.atOnce.mockResolvedValue([act, { ...act, id: "a2" }]);
    auth._internalAgentMailTo.mockRejectedValueOnce(new Error("down"));
    expect((await service.run(noon)).atOnce).toBe(2);
    expect(repo.moveOn.mock.calls).toEqual([["a2", "c", "now", "sent"]]);
  });
});

describe("the daily e-mail", () => {
  beforeEach(() => {
    morning = new Date(`2027-02-${days.shift()}T06:30:00Z`);
    repo.withDaily.mockResolvedValue([{ companyId: "c", agentCustomerId: "g" }]);
  });

  it("goes in the morning only, once a day, and only to those with something new who want it", async () => {
    expect((await service.run(noon)).daily).toBe(0);
    repo.dailyFor.mockImplementation(async (_g: string, id: string) => (id === "wei" ? [act] : []));
    expect((await service.run(morning)).daily).toBe(1);
    expect(to()).toEqual(["wei@agency.example"]);
    expect(repo.takeDay).toHaveBeenCalledTimes(1);
    expect((await service.run(new Date(morning.getTime() + 60_000))).daily).toBe(0);
    expect(repo.withDaily).toHaveBeenCalledTimes(1);
  });

  it("is not sent to who switched it off, had it, or was taken by the other run", async () => {
    repo.person.mockImplementation(async (id: string) => (id === "li" ? { off: true, digestDay: null, digestUntil: null } : null));
    repo.takeDay.mockResolvedValue(false);
    expect((await service.run(morning)).daily).toBe(0);
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it("starts where the last one ended, and starts there again when it could not be sent", async () => {
    auth._internalAgentMailTo.mockResolvedValue({ ourCompany: "CTO", accounts: [WEI] });
    const until = new Date(morning.getTime() - 86_400_000);
    repo.person.mockResolvedValue({ off: false, digestDay: "2027-01-01", digestUntil: until });
    mail.sendMail.mockResolvedValue({ sent: false, error: "no" });
    await service.run(morning);
    expect(repo.dailyFor.mock.calls[0]![3]).toEqual(until);
    expect(repo.putBack).toHaveBeenCalledWith("wei", "c", until);
  });
});

describe("our reminder with e-mail on", () => {
  it("goes to the agent's own accounts, answered to who sent it, and is then recorded", async () => {
    expect(await service.remind(of, "Reminder", " Hello ", actor)).toEqual({ emailed: true });
    expect(mail.sendMail.mock.calls[0]![0]).toMatchObject({ to: ["wei@agency.example", "li@agency.example"], replyTo: "jana@cto.example", subject: "Reminder", text: "Hello" });
    expect(record.add).toHaveBeenCalledTimes(1);
  });

  it("records nothing that did not go", async () => {
    mail.sendMail.mockResolvedValueOnce({ sent: false, error: "The e-mail was refused" });
    await expect(service.remind(of, "Reminder", "Hello", actor)).rejects.toThrow(/Nothing was recorded/);
    auth._internalAgentMailTo.mockResolvedValue({ ourCompany: "CTO", accounts: [] });
    await expect(service.remind(of, "Reminder", "Hello", actor)).rejects.toThrow(/no address/);
    await expect(service.remind(of, " ", "Hello", actor)).rejects.toThrow(/Write/);
    expect(record.add).not.toHaveBeenCalled();
  });
});
