"use client";

// The keys of the Co-Loading queries, and what a write leaves stale. Import them from useCoLoadingServices.

import { type QueryClient } from "@tanstack/react-query";
import type { interfaces } from "@/lib/api/client";
import { invalidateAfterMasterJobLink, invalidateMasterJobViews } from "./useShipments";
import { CANDIDATES_KEY } from "./useCoLoadingSailing";

export const LIST_KEY = ["co-loading-services"] as const;

/** What every Co-Loading query's key starts with: a shipment write elsewhere marks them all stale (useShipments). */
export const CO_LOADING_KEY = LIST_KEY;

/**
 * The key of one sailing's own read, and with `view` of every other view of it (its fill, earnings,
 * checklist and history, customer notices, Master Job...): all start with the sailing's, so a write
 * that reads the sailing again reads each of them again too.
 */
export const sailingKey = (id: string, ...view: string[]) => [...LIST_KEY, "sailing", id, ...view];

/** A read that worked before failed when read again: what was last read stays on the screen, and that is said (RefreshFailed), not while it is tried once more. */
export const refreshFailed = (query: { isRefetchError: boolean; isFetching: boolean }): boolean => query.isRefetchError && !query.isFetching;

/** What linking shipments to a sailing or taking them off leaves stale: see useSailingShipmentLinks. */
export function invalidateAfterSailingLinks(qc: QueryClient, sailingId: string) {
  // A removal may take the shipment off the sailing's Master Job too (Test Council S1-01).
  invalidateMasterJobViews(qc);
  return Promise.all([
    // The shipments lists: the sailing's Linked shipments and what Link shipments offers are both lists of them.
    qc.invalidateQueries({ queryKey: ["shipments"] }),
    // Everything read of this sailing: its fill, its removed list, its earnings (the profit in its header moves too),
    // its history, its customers to tell and its Master Job's list of the sailing's shipments.
    qc.invalidateQueries({ queryKey: sailingKey(sailingId) }),
    // The service's list of sailings shows each box's fill too.
    qc.invalidateQueries({ queryKey: [...LIST_KEY, "sailings"] }),
    invalidateBoard(qc),
  ]);
}

/** The board: every sailing on it carries its count of customers still to tell. */
export const BOARD_KEY = [...LIST_KEY, "board"];

/** The bell about sailings with a red mark: counted from the board, so what changes the board changes it too. */
export const TO_LOOK_AT_KEY = [...LIST_KEY, "to-look-at"];

/** The board and the bell that counts its red marks, read again. */
export const invalidateBoard = (qc: QueryClient) => Promise.all([qc.invalidateQueries({ queryKey: BOARD_KEY }), qc.invalidateQueries({ queryKey: TO_LOOK_AT_KEY })]);

/**
 * Every sailing's customer notices: a "sailed" or "rolled" notice recorded on a shipment's own page
 * (Tell the customer) stands on its sailing's Customers to tell too, and changes the count of
 * customers not told that its own read and the board bring. Which sailing is not known there, so all
 * of them; only the ones on screen are read at once.
 */
export const invalidateSailingNotices = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === LIST_KEY[0] && q.queryKey[1] === "sailing" && (q.queryKey.length === 3 || q.queryKey[3] === "notices") }),
    qc.invalidateQueries({ queryKey: BOARD_KEY, exact: true }),
  ]);

/** A tick or a note saved: the log as the server gives it back, and the Earnings record of changes, which words a tick and a note too. */
export function afterSailingLogWrite(qc: QueryClient, id: string, log: interfaces.SailingLog) {
  qc.setQueryData(sailingKey(id, "log"), log);
  // How far its checklist is stands in the sailing's header, on its tab and on the board (Council Outlay 19, K11).
  void qc.invalidateQueries({ queryKey: sailingKey(id), exact: true });
  void invalidateBoard(qc);
  return qc.invalidateQueries({ queryKey: sailingKey(id, "box-cost-changes") });
}

/**
 * A save of a service refused, as when a colleague changed it since the dialog opened (every save sends what the dialog
 * showed, `expected`): the service is read again, so the dialog shows it as it is now, not the same refusal until a reload.
 */
export const afterServiceRefused = (qc: QueryClient, id: string) => qc.invalidateQueries({ queryKey: [...LIST_KEY, "one", id] });

/** How often a page of ours left open reads itself again (Council Outlay 19, T3). Not while its tab is hidden: the browser's own rule. */
export const PAGE_REFRESH_MS = 120_000;

/**
 * A mark set by hand on a sailing's shipments (Owl Council 2, L1): the box's rows, its customers to tell and its history
 * show it, so every view of the sailing is read again. A mark writes onto the shipments too, so the shipments and the
 * Master Jobs are read again with them: Loaded on a sailing that has left gives a shipment its ATD (Test Council S1-07);
 * Short-shipped takes it off the Master Job when asked (S1-01) and, on a sailing that has left, takes back what the box
 * gave one in no Master Job, its ATD too (Review R1-M1) - asked to leave the Master Job or not; and any mark that takes
 * Short-shipped back gives the shipment its Master Job's vessel, voyage, ATD and ATA.
 */
export const afterMark = (qc: QueryClient) => invalidateAfterMasterJobLink(qc);

export const AGENT_BOOKINGS_WAITING_KEY = ["co-loading-agent-bookings-waiting"] as const;

export const AGENT_WORK_KEY = ["co-loading-agent-work"] as const;

/**
 * What a screening recorded - of a Customer Database company (useScreening), or of a name typed by hand on a sailing's
 * card - leaves stale in Co-Loading: every mark of it under the Co-Loading key (the board, the sailings' cards and
 * headers, the shipment page's sailing read that carries its mark), and the shipments Link shipments offers, whose rows
 * carry their parties' screening (Test Council S2-Q2).
 */
export const invalidateCoLoadingScreening = (qc: QueryClient) => Promise.all([qc.invalidateQueries({ queryKey: LIST_KEY }), qc.invalidateQueries({ queryKey: CANDIDATES_KEY })]);
