import { seesPreviewPages, type PreviewUser } from "@/lib/previewPages";

// The slim scope (Owl Council 2, M7: "go live with the minimum"). A company's own people work in Warehouse
// with positions and the gate job, labels, the receipt, the stripping tally, the
// release gates, damage / short / over, the storage clock and the write-back to the shipment. What
// is typed by hand and proves nothing yet is not shown to its people: the labour and equipment
// roster, the saved reports, the hand-typed claims register, the lane verdicts and the dock KPI. A
// superadmin still sees all of it (the preview). Hidden on the screens only - nothing is deleted,
// and the pages come back by taking a line out of here. Pure.

/** Whether `user` works in the slim scope: everybody but a superadmin. */
export const isSlimScope = (user: PreviewUser | null | undefined): boolean => !seesPreviewPages(user);

/** Dock & Yard's pages the slim scope leaves out. */
export const SLIM_HIDDEN_DOCK_SUBS: readonly string[] = ["resources"];
/** Reports' pages the slim scope leaves out: the lane verdicts and the saved reports. */
export const SLIM_HIDDEN_REPORT_SUBS: readonly string[] = ["utilisation", "library"];
/** The KPIs the slim scope leaves out. */
export const SLIM_HIDDEN_KPIS: readonly string[] = ["dockUtilisation"];

/** What the Read me says Dock & Yard holds: no labour and equipment roster in the slim scope. */
export const readmeDockParts = (slim: boolean): string => (slim ? "dock schedule, yard / container park" : "dock schedule, yard / container park, labour and equipment");
/** What the Read me says Reports holds: no consol utilisation, claims register or report library in the slim scope. */
export const readmeReportParts = (slim: boolean): string => (slim ? "throughput, quality" : "throughput, consol utilisation, quality and claims, report library");

/** The tabs `slim` users see of `tabs`. */
export const slimTabs = <T extends { key: string }>(tabs: readonly T[], hidden: readonly string[], slim: boolean): T[] => (slim ? tabs.filter((t) => !hidden.includes(t.key)) : [...tabs]);

/** The page shown for `sub`: itself, or the first page left when the slim scope hides it (an old link). */
export const slimSub = <K extends string>(sub: K, tabs: readonly { key: K }[]): K => (tabs.some((t) => t.key === sub) ? sub : (tabs[0]?.key ?? sub));
