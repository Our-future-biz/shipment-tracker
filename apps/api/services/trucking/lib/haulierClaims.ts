import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { exceptionRepository } from "../repositories/exception.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";

// What is claimed against a haulier for its trips and partner deliveries (delivery exceptions
// decided CLAIM_HAULIER, Phase 6 A), and where each claim stands. Since Owl Council 3, D15 a claim
// is filed in its job's claims file in Shipments, and its status there decides: open, the haulier's
// invoice waits; accepted, it is taken off the expected cost (counted once: deducted, or given back on
// a credit note); rejected or withdrawn (or deleted there), the full price is due. A claim decided
// before claims went to the file is taken off as it always was.

export interface ClaimTarget {
  kind: "TRIP" | "PARTNER_LEG";
  id: string;
}

/** The claims of one trip or partner delivery, in its price's currency (C15). */
export interface TargetClaims {
  /** Accepted in the job's claims file (or decided before claims went there): taken off the expected cost. */
  accepted: number;
  /** Open in the claims file, or not filed there yet: the haulier's invoice waits for it. */
  open: number;
  /**
   * What the claims file no longer claims of what a manager decided to claim (Test Council S7-02): a claim rejected,
   * withdrawn or deleted there in full, one lowered there by what it was lowered. The price is due in full for it, but
   * never by an invoice approving itself - a manager approves that payment. Left out when nothing was given up.
   */
  givenUp?: number;
  /**
   * The managers who gave those claims up in the claims file - changed the status or the amount, or deleted it (Test
   * Council S7-02): none of them approves the full payment. Left out when nothing was given up or nobody is known.
   */
  givenUpBy?: string[];
}

/** Where claims come from: target id → its claims; a target without any is left out. */
export interface ClaimsSource {
  claimsFor(companyId: string, targets: ClaimTarget[]): Promise<Map<string, TargetClaims>>;
}

/** No claims at all (tests). */
export const noClaims: ClaimsSource = {
  async claimsFor() {
    return new Map();
  },
};

export const CLAIMS_UNREADABLE = "The claims of the haulier's trips could not be read from the jobs' claims files (Shipments): try again in a moment";

/** At most this many exceptions in one ask (the Shipments endpoint caps it too). */
const IDS_PER_CALL = 2000;

/** Where a filed claim stands, as the job's claims file answers it. */
type FileState = Awaited<ReturnType<typeof shipments._internalTruckingClaimStates>>["claims"][number];

/** The buy currency of each target (a trip's or a partner delivery's price); a target without a price is left out. */
async function buyCurrencies(companyId: string, targets: ClaimTarget[]): Promise<Map<string, string>> {
  const ids = (kind: ClaimTarget["kind"]) => targets.filter((t) => t.kind === kind).map((t) => t.id);
  const [trips, legs] = await Promise.all([tripRepository.findMany(companyId, ids("TRIP")), legRepository.findMany(companyId, ids("PARTNER_LEG"))]);
  const out = new Map<string, string>();
  for (const x of [...trips, ...legs]) if (x.buy) out.set(x.id, x.buy.currency);
  return out;
}

/** Where the claims filed from these exceptions stand in the jobs' claims files; unavailable when Shipments does not answer. */
async function fileStates(exceptionIds: string[]) {
  const out = new Map<string, FileState>();
  try {
    for (let i = 0; i < exceptionIds.length; i += IDS_PER_CALL) {
      const { claims } = await shipments._internalTruckingClaimStates({ exceptionIds: exceptionIds.slice(i, i + IDS_PER_CALL) });
      for (const c of claims) out.set(c.truckingExceptionId, c);
    }
  } catch (err) {
    log.warn(err, "trucking: the claims files could not be read");
    throw APIError.unavailable(CLAIMS_UNREADABLE);
  }
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The company's delivery exceptions decided CLAIM_HAULIER against each target, summed per target
 * of the same kind in the target's buy currency, by where each stands. A claim is decided in that
 * currency (C15); one in another currency (from before that rule) is never added to it - it is left
 * out (the invoice then shows the full price as expected, and the claim must be settled by hand).
 * The claims file may change the amount (to what the haulier accepted): its amount counts, in the
 * price's currency - one changed to another currency there waits, as if open, until it is put right.
 */
export const exceptionClaims: ClaimsSource = {
  async claimsFor(companyId, targets) {
    const kindOf = new Map(targets.map((t) => [t.id, t.kind]));
    const rows = await exceptionRepository.claimsFor(companyId, [...kindOf.keys()]);
    const mine = rows.filter((r) => kindOf.get(r.targetId) === r.targetKind);
    if (!mine.length) return new Map();
    const claimed = new Set(mine.map((r) => r.targetId));
    const currencyOf = await buyCurrencies(companyId, targets.filter((t) => claimed.has(t.id)));
    const filed = mine.filter((r) => r.filed).map((r) => r.exceptionId);
    const states = filed.length ? await fileStates(filed) : new Map<string, FileState>();
    const out = new Map<string, TargetClaims>();
    const add = (targetId: string, side: "accepted" | "open", amount: number) => {
      const now = out.get(targetId) ?? { accepted: 0, open: 0 };
      now[side] = round2(now[side] + amount);
      out.set(targetId, now);
    };
    const giveUp = (targetId: string, amount: number, by: string | null) => {
      const now = out.get(targetId) ?? { accepted: 0, open: 0 };
      now.givenUp = round2((now.givenUp ?? 0) + amount);
      if (by && !now.givenUpBy?.includes(by)) now.givenUpBy = [...(now.givenUpBy ?? []), by];
      out.set(targetId, now);
    };
    for (const r of mine) {
      const currency = currencyOf.get(r.targetId);
      if (currency && r.currency !== currency) continue;
      // Decided before claims went to the claims file: taken off as it always was.
      if (!r.filed) {
        add(r.targetId, "accepted", r.amount);
        continue;
      }
      const state = states.get(r.exceptionId);
      // Not in the claims file yet (its send is on its way): it waits, as an open one.
      if (!state) {
        add(r.targetId, "open", r.amount);
        continue;
      }
      if (state.deleted || state.status === "rejected" || state.status === "withdrawn") {
        // The full price is due - and said, so the invoice waits for a manager (S7-02).
        giveUp(r.targetId, r.amount, state.decisionByUserId);
        continue;
      }
      const amount = state.claimAmount ?? r.amount;
      const sameCurrency = !state.claimCurrency || !currency || state.claimCurrency === currency;
      if (sameCurrency && amount < r.amount) giveUp(r.targetId, r.amount - amount, state.decisionByUserId);
      add(r.targetId, state.status === "accepted" && sameCurrency ? "accepted" : "open", sameCurrency ? amount : r.amount);
    }
    return out;
  },
};

let source: ClaimsSource = exceptionClaims;

/** The claims source in use. */
export const haulierClaims: ClaimsSource = {
  claimsFor: (companyId, targets) => source.claimsFor(companyId, targets),
};

/** Sets where claims come from (tests). */
export function setClaimsSource(next: ClaimsSource): void {
  source = next;
}
