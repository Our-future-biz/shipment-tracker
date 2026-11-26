import { canSeeConcepts, type ConceptUser } from "@/lib/concepts";

// The slim scope (Owl Council 2, M7: "go live with the minimum"). A company switched to Warehouse
// Concept works with positions and the gate job, labels, the receipt, the stripping tally, the
// release gates, damage / short / over, the storage clock and the write-back to the shipment. What
// is typed by hand and proves nothing yet is not shown to its people: the labour and equipment
// roster, the saved reports, the hand-typed claims register, the lane verdicts and the dock KPI. A
// superadmin still sees all of it (the prototype). Hidden on the screens only - nothing is deleted,
// and the pages come back by taking a line out of here. Pure.

/** Whether `user` works in the slim scope: everybody but a superadmin. */
export const isSlimScope = (user: ConceptUser | null | undefined): boolean => !canSeeConcepts(user);

/** Dock & Yard's pages the slim scope leaves out. */
export const SLIM_HIDDEN_DOCK_SUBS: readonly string[] = ["resources"];
/** Reports' pages the slim scope leaves out: the lane verdicts and the saved reports. */
export const SLIM_HIDDEN_REPORT_SUBS: readonly string[] = ["utilisation", "library"];
/** The KPIs the slim scope leaves out. */
export const SLIM_HIDDEN_KPIS: readonly string[] = ["dockUtilisation"];

/** The tabs `slim` users see of `tabs`. */
export const slimTabs = <T extends { key: string }>(tabs: readonly T[], hidden: readonly string[], slim: boolean): T[] => (slim ? tabs.filter((t) => !hidden.includes(t.key)) : [...tabs]);

/** The page shown for `sub`: itself, or the first page left when the slim scope hides it (an old link). */
export const slimSub = <K extends string>(sub: K, tabs: readonly { key: K }[]): K => (tabs.some((t) => t.key === sub) ? sub : (tabs[0]?.key ?? sub));
