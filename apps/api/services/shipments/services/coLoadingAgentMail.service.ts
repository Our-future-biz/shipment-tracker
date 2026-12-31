import { createHash } from "node:crypto";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { appUrl } from "../../../lib/appUrl";
import { businessDay } from "../../../lib/businessDate";
import { userEmailOf } from "../../../lib/companyUsers";
import { emailConfigured, sendMail } from "../../../lib/email";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { AT_ONCE_HOURS, atOnceMail, DIGEST_DAYS, DIGEST_LINES, digestDue, digestMail, REMINDED_SHOWN_DAYS, reminderProblem, reminderSubject } from "../lib/coLoadingAgentMail";
import { sentences } from "../lib/coLoadingAgentRecord";
import { coLoadingAgentMailRepository as repo } from "../repositories/coLoadingAgentMail.repository";
import { coLoadingAgentRecordService as record } from "./coLoadingAgentRecord.service";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);
const HOUR = 3_600_000;

// The e-mails to a handling agent (Council Outlay 18, T4; words in lib/coLoadingAgentMail). While the server has no e-mail
// (lib/email) nothing is sent, and nothing from that time is sent later: a line of the record is marked for e-mail only when
// it is written with e-mail on (coLoadingAgentRecord.service).
class CoLoadingAgentMailService {
  /** The day whose daily e-mails this process has gone through: the database keeps who had theirs. */
  #dayDone = "";
  /** A run that takes longer than the minute to the next one is not doubled by it. */
  #running = false;

  /** One run of the scheduled job: what goes at once, and in the morning the daily e-mails. One agent's failure holds up no other. */
  async run(now = new Date()): Promise<{ atOnce: number; daily: number }> {
    if (!emailConfigured() || this.#running) return { atOnce: 0, daily: 0 };
    this.#running = true;
    try {
      return await this.runOnce(now);
    } finally {
      this.#running = false;
    }
  }

  private async runOnce(now: Date): Promise<{ atOnce: number; daily: number }> {
    const atOnce = await this.sendAtOnce(now);
    const day = businessDay(now);
    if (!digestDue(now) || this.#dayDone === day) return { atOnce, daily: 0 };
    let [daily, failed] = [0, false];
    for (const { companyId, agentCustomerId } of await repo.withDaily(ago(now, DIGEST_DAYS * 24 * HOUR)))
      try {
        daily += await this.sendDaily(companyId, agentCustomerId!, day, now);
      } catch (err) {
        failed = true;
        log.warn(err, "Co-Loading: an agent's daily e-mails could not be sent", { companyId });
      }
    if (!failed) this.#dayDone = day;
    return { atOnce, daily };
  }

  private async mailTo(companyId: string, agentCustomerId: string) {
    return auth._internalAgentMailTo({ customerId: agentCustomerId }, { authData: await serviceActor(companyId) });
  }

  /**
   * A line is marked as sent once it went, never before: a run that breaks off leaves it for the next one, and the key of each
   * e-mail keeps the provider from sending it twice. One nobody could get yet, or that did not go in time, goes with the daily e-mail.
   */
  private async sendAtOnce(now: Date): Promise<number> {
    let sent = 0;
    await repo.tooLateForNow(ago(now, AT_ONCE_HOURS * HOUR));
    for (const { id, companyId, agentCustomerId, ...line } of await repo.atOnce(ago(now, AT_ONCE_HOURS * HOUR)))
      try {
        const { ourCompany, accounts } = await this.mailTo(companyId, agentCustomerId!);
        const mail = atOnceMail(line, ourCompany, appUrl());
        let [missed, unknown] = [accounts.length === 0, false];
        for (const a of accounts) {
          if ((await repo.person(a.id, companyId))?.off) continue;
          const r = await sendMail({ ...mail, to: [a.email], cc: [], attachments: [], idempotencyKey: `agent-act-${id}-${a.id}` });
          if (r.sent) sent++;
          else if (r.timedOut) unknown = true;
          else missed = true;
        }
        if (missed) await repo.moveOn(id, companyId, "now", "daily");
        else if (!unknown) await repo.moveOn(id, companyId, "now", "sent");
      } catch (err) {
        log.warn(err, "Co-Loading: news could not be e-mailed to a handling agent", { companyId, act: id });
      }
    return sent;
  }

  private async sendDaily(companyId: string, agentCustomerId: string, day: string, now: Date): Promise<number> {
    const { ourCompany, accounts } = await this.mailTo(companyId, agentCustomerId);
    let sent = 0;
    for (const a of accounts) {
      const before = await repo.person(a.id, companyId);
      if (before?.off || before?.digestDay === day) continue;
      const since = ago(now, DIGEST_DAYS * 24 * HOUR);
      const rows = await repo.dailyFor(agentCustomerId, a.id, companyId, before?.digestUntil && before.digestUntil > since ? before.digestUntil : since, 1000);
      if (rows.length === 0 || !(await repo.takeDay(a.id, companyId, day, now))) continue;
      const lines = rows.slice(0, DIGEST_LINES);
      const r = await sendMail({ ...digestMail(lines, rows.length - lines.length, ourCompany, appUrl()), to: [a.email], cc: [], attachments: [], idempotencyKey: `agent-day-${day}-${a.id}` });
      if (r.sent) sent++;
      else if (!r.timedOut) await repo.putBack(a.id, companyId, before?.digestUntil ?? null);
    }
    return sent;
  }

  /** Whether this person of the agent gets our e-mails; null while the app sends none. */
  async wanted(actor: Actor): Promise<{ on: boolean } | null> {
    return emailConfigured() ? { on: !(await repo.person(actor.userID, actor.companyID))?.off } : null;
  }

  async want(on: boolean, actor: Actor): Promise<void> {
    await repo.setOff(actor.userID, actor.companyID, !on, new Date());
  }

  /** Whether the app itself sends, and when the agent was reminded of what: for our own page. */
  async standing(serviceId: string, agentCustomerId: string, companyId: string) {
    const rows = await repo.reminders(serviceId, agentCustomerId, companyId, ago(new Date(), REMINDED_SHOWN_DAYS * 24 * HOUR));
    return { emailOn: emailConfigured(), reminders: rows.map((r) => ({ at: r.at.toISOString(), byName: r.byName, shipmentIds: r.shipmentIds })) };
  }

  /**
   * Our reminder to the agent of these shipments (`jobs`: in words). With e-mail on it goes to every account of the agent
   * from here, answered to the person who sends it; with e-mail off that person sent it from their own mailbox and this
   * records it. Recorded only once it went. The same words sent again on the same day, after a lost answer, go once.
   */
  async remind(of: { serviceId: string; agentCustomerId: string; shipmentIds: string[]; jobs: string }, subject: string, text: string, actor: Actor): Promise<{ emailed: boolean }> {
    const problem = reminderProblem(subject, text);
    if (problem) throw APIError.invalidArgument(problem);
    const emailed = emailConfigured();
    if (emailed) {
      const { accounts } = await auth._internalAgentMailTo({ customerId: of.agentCustomerId });
      if (accounts.length === 0) throw APIError.failedPrecondition("Nobody of this agent has an account with a password yet: there is no address to send it to.");
      const replyTo = (await userEmailOf(actor.userID)).trim() || undefined;
      const same = createHash("sha256").update(JSON.stringify([businessDay(new Date()), of.serviceId, of.agentCustomerId, [...of.shipmentIds].sort(), subject, text, actor.userID, accounts.map((a) => a.id).sort()])).digest("hex");
      const r = await sendMail({ to: accounts.map((a) => a.email), cc: [], replyTo, subject: reminderSubject(subject), text: text.trim(), attachments: [], idempotencyKey: `agent-remind-${same}` });
      if (!r.sent) throw APIError.unavailable(`${r.error}. Nothing was recorded.`);
    }
    const { serviceId, agentCustomerId, shipmentIds } = of;
    await record.add("ours", { serviceId, agentCustomerId, shipmentIds, did: "reminded", text: sentences(`Reminded the agent of ${of.jobs}`), agentText: "" }, actor);
    return { emailed };
  }
}

export const coLoadingAgentMailService = new CoLoadingAgentMailService();
