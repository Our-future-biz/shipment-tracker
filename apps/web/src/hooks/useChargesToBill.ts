"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers } from "@/lib/api/client";
import { invoicingKey } from "@/hooks/useInvoicing";
import { invalidateInvoicingDerived } from "@/hooks/useInvoiceQueue";
import { round2 } from "@/lib/money";
import { chargesToBillKeys, gateKeys } from "./warehouseKeys";

// "Charges to bill" of a job (Owl Council 2, F5): what the warehouse did that may be charged, as
// proposed selling lines Operations accept. Read from Warehouse Concept, so only who may open it
// (a superadmin, or a company switched to it) asks - the caller says so with `enabled`.

export type ChargeToBill = controllers.ChargeToBill;
export type PositionCharges = controllers.PositionCharges;
export type ChargeKey = controllers.ChargeKey;
/** How a proposal is set aside: billed already, or not chargeable (a priced one: managers only). */
export type SetAsideHow = "billed" | "not_chargeable";
export const SET_ASIDE_HOWS: readonly SetAsideHow[] = ["billed", "not_chargeable"];
export const isSetAsideHow = (v: unknown): v is SetAsideHow => SET_ASIDE_HOWS.includes(v as SetAsideHow);
/** "Add to Selling": `unitPriceCzk` for a charge the app has no tariff for; `allDays` bills the days set aside before too. */
export type ChargeAcceptRequest = { movementId: string; key: ChargeKey; unitPriceCzk?: number; allDays?: boolean };
/** Set aside (`how` and `reason`), or proposed again (`again`). */
export type ChargeDismissRequest = { movementId: string; key: ChargeKey; how?: SetAsideHow; reason?: string; again?: boolean };

export const chargesToBillKey = chargesToBillKeys.of;

export function useChargesToBill(shipmentId: string | null | undefined, enabled = true) {
  const queryClient = useQueryClient();
  const id = shipmentId ?? "";
  const query = useQuery({
    queryKey: chargesToBillKey(id),
    queryFn: () => api.warehouseConcept.warehouseChargesToBill(id),
    enabled: enabled && !!id,
    staleTime: 30_000,
  });
  const accept = useMutation({
    mutationFn: (req: ChargeAcceptRequest) => api.warehouseConcept.warehouseChargeAccept(id, req),
    onSuccess: (res, req) => {
      queryClient.setQueryData(chargesToBillKey(id), { positions: res.positions, invoicingRead: res.invoicingRead, switched: res.switched, selling: res.selling });
      // The job's Costs Breakdown shows the new selling line; the job's totals (Shipments lists, the
      // customer's rollups) and what Invoicing works out from its lines (the queue, the preview) move with it.
      void queryClient.invalidateQueries({ queryKey: invoicingKey(id) });
      void queryClient.invalidateQueries({ queryKey: ["shipments"] });
      invalidateInvoicingDerived(queryClient);
      // The gate record's History logs the line added.
      void queryClient.invalidateQueries({ queryKey: gateKeys.one(req.movementId) });
    },
  });
  // Sets a proposal aside as billed already or not chargeable, or proposes it again (Test Council S4-05).
  // Nothing is written to the job: only the gate record's History logs it.
  const dismiss = useMutation({
    mutationFn: (req: ChargeDismissRequest) => api.warehouseConcept.warehouseChargeDismiss(id, req),
    onSuccess: (res, req) => {
      queryClient.setQueryData(chargesToBillKey(id), res);
      void queryClient.invalidateQueries({ queryKey: gateKeys.one(req.movementId) });
    },
  });
  return {
    positions: query.data?.positions ?? [],
    invoicingRead: query.data?.invoicingRead ?? true,
    /** The company works in Warehouse Concept now; until then the card is read-only (Test Council S4-16). */
    switched: query.data?.switched ?? false,
    /** The job's selling lines, for the release gates' "invoiced" tick. */
    selling: query.data?.selling ?? [],
    dismiss: dismiss.mutateAsync,
    dismissingKey: dismiss.isPending ? `${dismiss.variables?.movementId}:${dismiss.variables?.key}` : null,
    isLoading: query.isLoading,
    isError: query.isError,
    /** An answer is kept (a failed refetch keeps showing it). */
    hasData: query.data !== undefined,
    retry: () => void query.refetch(),
    accept: accept.mutateAsync,
    acceptingKey: accept.isPending ? `${accept.variables?.movementId}:${accept.variables?.key}` : null,
  };
}

/**
 * Whether a proposal is still for somebody to decide (the server's chargeToAdd): not on the job's
 * Selling, not set aside, and nothing of its charge code on the job already (Test Council S4-05). A
 * withdrawn line is on Selling already: never to add.
 */
export const chargeToAdd = (c: Pick<ChargeToBill, "accepted" | "dismissed" | "sameCode"> & { withdrawn?: boolean }): boolean =>
  !c.withdrawn && !c.accepted && !c.dismissed && (c.sameCode ?? []).length === 0;

/**
 * What a row of the card shows. "withdrawn": a line on the job's Selling whose work was taken back since
 * (a tally or a gate-out voided) - nothing proposes it any more, and it still bills until someone changes
 * or deletes it on Costs Breakdown (the server's withdrawnCharge).
 */
export function chargeRowState(c: Pick<ChargeToBill, "accepted" | "dismissed"> & { withdrawn?: boolean }): "withdrawn" | "accepted" | "dismissed" | "open" {
  if (c.withdrawn) return "withdrawn";
  if (c.accepted) return "accepted";
  return c.dismissed ? "dismissed" : "open";
}

/** How many lines on the job's Selling were withdrawn and still bill. */
export const withdrawnCount = (positions: readonly PositionCharges[]): number => positions.reduce((n, p) => n + p.charges.filter((c) => c.withdrawn).length, 0);

/** How many proposed charges are still to accept. */
export const toAcceptCount = (positions: readonly PositionCharges[]): number => positions.reduce((n, p) => n + p.charges.filter(chargeToAdd).length, 0);

/** The card's summary beside its title; a withdrawn line still billing is always said. */
export function chargesSummary(positions: readonly PositionCharges[], switched: boolean): string {
  const withdrawn = withdrawnCount(positions);
  const change = withdrawn ? `${withdrawn} to change on Costs Breakdown` : "";
  if (!switched) return ["read-only until the warehouse works in Warehouse Concept", change].filter(Boolean).join(" · ");
  const open = toAcceptCount(positions);
  const live = positions.flatMap((p) => p.charges).filter((c) => !c.withdrawn);
  const state = open > 0 ? `${open} to add` : !live.length ? "" : live.every((c) => c.accepted) ? "all on the job’s Selling" : "nothing left to add";
  return [state, change].filter(Boolean).join(" · ");
}

/**
 * How the card shows (Test Council review): nothing for who may not open Warehouse Concept, a job
 * with no gate record, while it loads or when there is nothing to bill; but a read that failed with no
 * answer kept says so with Retry - shown as nothing, it read as "nothing to bill".
 */
export function chargesCardState(p: { allowed: boolean; shipmentId: string | null | undefined; isError: boolean; hasData: boolean; shown: number }): "hidden" | "error" | "list" {
  if (!p.allowed || !p.shipmentId) return "hidden";
  if (p.isError && !p.hasData) return "error";
  return p.shown > 0 ? "list" : "hidden";
}

/**
 * What the tariff says an accepted charge comes to now, in CZK, or null when it agrees with the line.
 * The server measures the difference against the days not set aside (withAccepted): the line plus the
 * difference, never the whole storage (`amountCzk`) - with days set aside that overstated it.
 */
export const tariffNowCzk = (c: Pick<ChargeToBill, "accepted" | "differsByCzk">): number | null =>
  c.accepted && c.differsByCzk !== null ? round2(c.accepted.amount + c.differsByCzk) : null;

/** Who may set a priced charge aside as not chargeable (the server's dismissDenied). */
export const SET_ASIDE_MANAGER_ROLES: readonly string[] = ["manager", "admin", "superadmin"];

/**
 * The "Not to add" dialog's choices for `role`: "Not chargeable" on a priced charge is a manager's
 * (the server refuses anybody else), so for anybody else it is offered disabled and "Already billed" is
 * the default; so it is too when the job's Selling holds a line of the same charge code.
 */
export function setAsideChoice(c: Pick<ChargeToBill, "amountCzk" | "sameCode">, role: string | undefined): { defaultHow: SetAsideHow; notChargeable: boolean } {
  const notChargeable = (c.amountCzk ?? 0) <= 0 || SET_ASIDE_MANAGER_ROLES.includes(role ?? "");
  return { defaultHow: !notChargeable || (c.sameCode ?? []).length > 0 ? "billed" : "not_chargeable", notChargeable };
}
