// Ready for the go (Owl Council 3, step 8 · step 1 · the "Ready or not" card): what must be true before a company's
// Trucking pilot starts, read from what is set up, so nobody goes live on a list kept in their head. Each item says
// what is done, what is not, and where to do it. "todo" holds the go; "warn" is to look at. Pure.

import type { HaulierStatus } from "../interfaces/interfaces";

export type GoState = "ok" | "warn" | "todo";

export interface GoItem {
  key: string;
  title: string;
  state: GoState;
  detail: string;
  /** What is not ready, one line each (at most MAX_LINES) */
  lines: string[];
  /** Where to do it in the app; null when it is outside the app */
  href: string | null;
}

export interface GoChecklist {
  /** The day it is read for: the cut-over day while it is ahead, else today (YYYY-MM-DD) */
  day: string;
  /** Nothing left "todo" */
  ready: boolean;
  items: GoItem[];
}

export interface GoFacts {
  today: string;
  /** `finance`: who does the finance work of the pilot (Test Council X-Q2); a pilot person marked `finance` is one of them */
  switch: { mode: string; cutoverDay: string; pilot: { name: string; role: string; gone: boolean; finance?: boolean }[]; finance?: { name: string; role: string; gone: boolean }[] };
  hauliers: { name: string; status: HaulierStatus; firstIssue: string; inUse: boolean }[];
  /** The customers' own FTL sell lists, and whether each has a version binding on the day */
  /**
   * `salesOwner`: the customer's sales owner and whether that person can open Trucking (Test Council S12-Q3, answer
   * (c)): the "contract list ends" bell line goes to the sales owner, and reaches only someone on the pilot list.
   * Absent when the customer has none or could not be read.
   */
  contractLists: { name: string; binding: boolean; salesOwner?: { name: string; onPilot: boolean } | null }[];
  /** A Standard FTL sell list binding on the day */
  standardSell: boolean;
  /** Haulier FTL buy lists binding on the day */
  buyLists: number;
  activeServiceLevels: number;
  settings: { savedAt: string | null; savedBy: string | null };
  carrierConditions: boolean;
  adrAdviser: boolean;
  emailConfigured: boolean;
  /** Some binding list prices fuel by the index; whether the day's month has one */
  fuelByIndex: boolean;
  fuelIndexSet: boolean;
  /** Binding sell lists that charge an Insurance surcharge */
  insuranceLists: string[];
  /** The rehearsal: per haulier, full-truck orders run end to end through the link (confirmed there, POD uploaded there and checked by us) */
  linkRuns: { haulierName: string; runs: number }[];
}

export const MAX_LINES = 10;
/** D1: 4-6 hauliers, 2-3 customers, one desk of 2-3 dispatchers and 2 managers */
export const PILOT_HAULIERS = 4;
export const PILOT_CUSTOMERS = 2;
export const PILOT_MANAGERS = 2;
export const PILOT_DISPATCHERS = 2;
/** Step 8: one real haulier runs five orders through the link from a phone before the go */
export const REHEARSAL_RUNS = 5;

const czDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const cut = (lines: string[]) => (lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `… and ${lines.length - MAX_LINES} more`] : lines);
const item = (key: string, title: string, state: GoState, detail: string, href: string | null, lines: string[] = []): GoItem => ({ key, title, state, detail, lines: cut(lines), href });

const SETTINGS = "/trucking/settings";
/** A tab of the Trucking page (web trucking/_lib/tabs.ts): the tabs are /trucking?tab=…, not pages of their own. */
const tab = (key: "hauliers" | "tariffs" | "trips") => `/trucking?tab=${key}`;
const HAULIERS = tab("hauliers");
const TARIFFS = tab("tariffs");
const TRIPS = tab("trips");

/**
 * The day the list is read for: the cut-over day while it is still ahead, else today - once the day has passed, the
 * price lists that count are today's, not those of a day gone by (TRC-0139).
 */
export const goDay = (mode: string, cutoverDay: string, today: string) => (mode === "on" && cutoverDay && cutoverDay > today ? cutoverDay : today);

export function goChecklist(f: GoFacts): GoChecklist {
  const s = f.switch;
  const day = goDay(s.mode, s.cutoverDay, f.today);
  const on = (when: string) => (day !== f.today ? `on ${czDay(day)}` : when);
  const items: GoItem[] = [];

  items.push(
    s.mode === "on"
      ? item("switch", "Trucking switched on", "ok", `From ${czDay(s.cutoverDay || day)}.`, SETTINGS)
      : // The first step, not the last (Test Council S13-04): the list can only turn green once the switch is On for the day ahead.
        item(
          "switch",
          "Trucking switched on",
          "todo",
          "Do this first: switch Trucking On for this company with its cut-over day (D1: Monday 11.01.2027). Only superadmins get in before that day, and the rest of this list is then read for it.",
          SETTINGS,
        ),
  );

  // The desk is its dispatchers and managers. A manager who also does the finance work is still one of its managers
  // (Review 3, minor 6); a finance person who is no manager is no dispatcher, and is counted on the finance line only.
  const named = s.pilot.filter((p) => !p.gone);
  const managers = named.filter((p) => p.role === "manager" || p.role === "admin").length;
  const others = named.filter((p) => p.role !== "manager" && p.role !== "admin" && !p.finance).length;
  const gone = s.pilot.filter((p) => p.gone).map((p) => `${p.name}: no longer a user who can work in Trucking`);
  items.push(
    s.mode !== "on"
      ? item("pilot", "Pilot desk named", "todo", "Name the pilot desk with the switch: 2–3 dispatchers and 2 managers (D1, D8).", SETTINGS)
      : !s.pilot.length
        ? item("pilot", "Pilot desk named", "warn", "Nobody is named: all the company's admins, managers and users get in. The pilot is one desk (D1).", SETTINGS)
        : managers >= PILOT_MANAGERS && others >= PILOT_DISPATCHERS && !gone.length
          ? item("pilot", "Pilot desk named", "ok", `${others} dispatchers and ${managers} managers named.`, SETTINGS)
          : item("pilot", "Pilot desk named", "warn", `${others} dispatchers and ${managers} managers named; the pilot is 2–3 dispatchers and 2 managers (D1, D8).`, SETTINGS, gone),
  );

  // Finance named (Test Council X-Q2 (a)): entering haulier invoices, approving above 50,000 CZK, Mark paid and the Pohoda
  // export are Trucking pages, open to pilot people only - Accounts Payable shows the haulier invoices but acts on none.
  const finance = (s.finance ?? []).filter((p) => !p.gone);
  const financeManagers = finance.filter((p) => p.role === "manager" || p.role === "admin").length;
  const financeGone = (s.finance ?? []).filter((p) => p.gone).map((p) => `${p.name}: no longer a user who can work in Trucking`);
  const FINANCE_WORK = "entering haulier invoices, approving above 50,000 CZK, Mark paid and the Pohoda export";
  items.push(
    s.mode !== "on"
      ? item("finance", "Finance named", "todo", `Name who does the finance work with the switch: ${FINANCE_WORK} are Trucking pages, open to pilot people only.`, SETTINGS)
      : !finance.length
        ? item("finance", "Finance named", "todo", `Nobody is named for the finance work: ${FINANCE_WORK} are Trucking pages, open to pilot people only. Name them under Finance (of the pilot people) on the Company switch card.`, SETTINGS, financeGone)
        : !financeManagers
          ? item("finance", "Finance named", "warn", `${finance.length} named, none a manager: approving a payment, Mark paid and the Pohoda export are a manager's.`, SETTINGS, financeGone)
          : item("finance", "Finance named", financeGone.length ? "warn" : "ok", `${finance.length} named for the finance work, ${financeManagers} of them a manager.`, SETTINGS, financeGone),
  );
  const live = f.hauliers.filter((h) => h.inUse);
  const ready = live.filter((h) => h.status === "ok");
  const notReady = live.filter((h) => h.status !== "ok").map((h) => `${h.name}: ${h.firstIssue || "not ready"}`);
  items.push(
    item(
      "hauliers",
      "Pilot hauliers ready",
      ready.length >= PILOT_HAULIERS ? "ok" : ready.length ? "warn" : "todo",
      `${ready.length} ready: approved by a manager with their certificates, VAT register checked, bank account published, not blocked. The pilot runs with 4–6 (D1).`,
      HAULIERS,
      notReady,
    ),
  );

  const agreed = f.contractLists.filter((c) => c.binding);
  const notAgreed = f.contractLists.filter((c) => !c.binding).map((c) => `${c.name}: no version valid ${on("today")}`);
  // A pilot customer's sales owner who is not on the pilot list never sees the warning that the customer's list
  // is about to end (S12-Q3 (c): put every pilot customer's sales owner on the list); the managers still do.
  const ownerOff = f.contractLists
    .filter((c) => c.salesOwner && !c.salesOwner.onPilot)
    .map((c) => `${c.name}: the customer's sales owner ${c.salesOwner!.name} is not on the pilot list and will not see the "contract list ends" warning - add them with the switch`);
  items.push(
    item(
      "customers",
      "Pilot customers' prices agreed",
      agreed.length >= PILOT_CUSTOMERS ? (ownerOff.length ? "warn" : "ok") : agreed.length ? "warn" : "todo",
      `${agreed.length} customer FTL price lists valid ${on("today")}. The pilot runs with 2–3 customers (D1).`,
      TARIFFS,
      [...notAgreed, ...ownerOff],
    ),
  );

  items.push(
    f.standardSell
      ? item("standard", "Standard FTL sell prices", "ok", `A Standard FTL sell list is valid ${on("today")}.`, TARIFFS)
      : item("standard", "Standard FTL sell prices", "warn", `No Standard FTL sell list valid ${on("today")}: a customer without its own list is priced by hand (Agreed price).`, TARIFFS),
  );

  items.push(
    f.buyLists
      ? item("buy", "Haulier FTL buy prices", "ok", `${f.buyLists} haulier FTL buy lists valid ${on("today")}.`, TARIFFS)
      : item("buy", "Haulier FTL buy prices", "warn", `No haulier FTL buy list valid ${on("today")}: every trip is priced by hand.`, TARIFFS),
  );

  items.push(
    f.activeServiceLevels
      ? item("levels", "Service levels offered", "ok", `${f.activeServiceLevels} offered.`, SETTINGS)
      : item("levels", "Service levels offered", "todo", "No service level is offered: nothing can be booked.", SETTINGS),
  );

  items.push(
    f.settings.savedAt
      ? item("settings", "Settings confirmed", "ok", `Saved${f.settings.savedBy ? ` by ${f.settings.savedBy}` : ""} on ${czDay(f.settings.savedAt.slice(0, 10))}.`, SETTINGS)
      : item(
          "settings",
          "Settings confirmed",
          "todo",
          "Nothing saved yet: the head of road confirms the defaults (margin floor 8 % / 300 CZK; 1,750 kg per LDM, 250 kg per m³, 400 kg per pallet place) and saves them.",
          SETTINGS,
        ),
  );

  items.push(
    f.carrierConditions
      ? item("conditions", "Our carrier conditions", "ok", "Set: the haulier accepts them at Confirm.", SETTINGS)
      : item("conditions", "Our carrier conditions", "todo", "Not set: the lawyer's one-page carrier conditions go in Settings, accepted by the haulier at Confirm (D27).", SETTINGS),
  );

  items.push(
    f.adrAdviser
      ? item("adr", "ADR safety adviser", "ok", "Named: ADR orders can go out with the ADR document.", SETTINGS)
      : item("adr", "ADR safety adviser", "warn", "Not named: no ADR order can be sent. Fine for a pilot without dangerous goods (D28).", SETTINGS),
  );

  items.push(
    f.emailConfigured
      ? item("email", "Orders by e-mail", "ok", "The app e-mails the transport orders.", null)
      : item("email", "Orders by e-mail", "warn", "The app cannot e-mail: an order sent is only recorded, and the dispatcher sends the link to the haulier.", null),
  );

  if (f.fuelByIndex) {
    items.push(
      f.fuelIndexSet
        ? item("fuel", "Fuel index", "ok", `Set for ${day.slice(5, 7)}/${day.slice(0, 4)}.`, SETTINGS)
        : item("fuel", "Fuel index", "todo", `A price list charges fuel by the index, and none is set for ${day.slice(5, 7)}/${day.slice(0, 4)}.`, SETTINGS),
    );
  }

  items.push(
    f.insuranceLists.length
      ? item("insurance", "No Insurance line", "warn", "These sell lists charge Insurance: off until we hold a cargo policy with declarations (D25).", TARIFFS, f.insuranceLists)
      : item("insurance", "No Insurance line", "ok", "No sell list charges Insurance (D25).", null),
  );

  const best = f.linkRuns[0];
  items.push(
    item(
      "rehearsal",
      "Rehearsal through the haulier's link",
      best && best.runs >= REHEARSAL_RUNS ? "ok" : "todo",
      best
        ? `${best.haulierName} ran ${best.runs} of ${REHEARSAL_RUNS} orders end to end through the link: confirmed there, POD uploaded there and checked by our team.`
        : `No order has run end to end through a haulier's link yet. One real haulier runs ${REHEARSAL_RUNS} orders from a phone before the go (see the run sheet in Read me).`,
      TRIPS,
      f.linkRuns.slice(1).map((r) => `${r.haulierName}: ${r.runs}`),
    ),
  );

  return { day, ready: !items.some((i) => i.state === "todo"), items };
}
