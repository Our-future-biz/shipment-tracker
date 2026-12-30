"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Checkbox, Switch, Tooltip } from "antd";
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, HolderOutlined } from "@ant-design/icons";
import { useGateLog } from "@/hooks/useGateLog";
import type { useWarehouseContainer, WarehouseContainer, ContainerHouse } from "@/hooks/useWarehouseRecords";
import { useToast } from "@/lib/toast";
import { formatDate, formatDateTime } from "@/lib/date";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { candidateCancelled, countedHouses, dropHouse, HOUSE_MATCH_LABEL, HOUSE_MATCH_TONE, houseMatch, housePapers, matchedFirst, matchingText, moveHouse, offeredPicks, overFill, planCandidates, planTotals, positionsUnknown, tickNewMatches } from "@/app/warehouse/_lib/containerPlan";
import { issueSentence } from "@/app/warehouse/_lib/containerSeam";
import { stageLabel, stageTone } from "@/app/warehouse/_lib/lifecycle";
import { Badge, errorMessage, nf } from "@/app/warehouse/gate-log/_lib/gate";
import { btnPrimary } from "@/app/warehouse/gate-log/_components/job/fields";
import { Card } from "../tabs/shared";
import { FillBar } from "./FillBar";
import { EMPTY, ICON_BTN, LINK, REF, TD, TH } from "@/styles/ui";
import { DangerousMark } from "./DangerousMark";
import { CancelledConfirm } from "./CancelledConfirm";
import { PositionsUnread } from "./PositionsUnread";

// The stuffing plan of an export container: which inbound positions go in, in order, with their
// pieces / weight / volume against the capacity of the container type (over capacity is a warning).
// Once the container is at the dock (gated in) each house is marked stuffed as it goes in; it can
// be taken back out until the close. At the gate-out every stuffed house leaves the warehouse;
// planned houses not stuffed stay.

type Api = ReturnType<typeof useWarehouseContainer>;

// The last row's cells lose their bottom line: the card's edge is the line there.
const ROW = "[&:last-child>td]:border-b-0";

export function StuffingPlan({ c, api }: { c: WarehouseContainer; api: Api }) {
  const toast = useToast();
  const log = useGateLog({ fresh: true });
  const { movements } = log;
  const [picked, setPicked] = useState<string[]>([]);
  const [dragging, setDragging] = useState<string | null>(null);
  const closed = !!c.closedAt || !!c.gateOutAt;
  const order = c.positions.map((h) => h.movementId);

  // Those whose container number or Master B/L is this container's come first (Owl Council 2, L8) ...
  const { rows: candidates, matching } = useMemo(
    () => matchedFirst(c, closed ? [] : planCandidates(movements, c.direction, c.id)),
    [movements, c, closed],
  );
  // ... and are ticked, each once, when the list first has it: one received later is ticked too, one the person unticked stays so.
  const [seen, setSeen] = useState<string[]>([]);
  const ticked = tickNewMatches(picked, seen, matching);
  if (ticked) {
    setSeen(ticked.seen);
    setPicked(ticked.picked);
  }
  // A cancelled shipment is added only once the person confirms it.
  const [confirming, setConfirming] = useState(false);
  // Without one that is no longer offered (added elsewhere, released since): the server would refuse them all for it.
  const pickedRows = offeredPicks(picked, candidates);
  const cancelledPicked = pickedRows.filter((m) => candidateCancelled(c, m));
  // Against what the container takes as the server says it: the app's one capacity table, planned as Co-Loading plans.
  const projected = planTotals(c.totals, [
    ...countedHouses(c.positions).map((h) => ({ pieces: h.pieces, kg: h.weightKg, cbm: h.cbm })),
    ...pickedRows.filter((m) => !candidateCancelled(c, m)).map((m) => ({ pieces: m.colli, kg: m.weightKg, cbm: m.measureCbm })),
  ]);

  // Past the planned fill is amber and says what still fits; red is for the weight or the inside volume (Test Council S5-08).
  const projectedOver = overFill(projected, c.totals, c.equipment);

  const stuffBlocked = !c.gateInAt ? "Stamp the container gate-in first — the container must be at the dock" : closed ? "The stuffing is closed" : null;

  const add = async () => {
    try {
      await api.addPositions.mutateAsync(pickedRows.map((m) => m.id));
      toast.success(`${pickedRows.length} position${pickedRows.length === 1 ? "" : "s"} added to the plan`);
      setPicked([]);
    } catch (e) {
      toast.error(errorMessage(e, "Failed to add the positions"));
    } finally {
      setConfirming(false);
    }
  };
  const reorder = (next: string[]) => {
    if (next.join() === order.join()) return;
    api.reorder.mutateAsync(next).catch((e) => toast.error(errorMessage(e, "Failed to change the order")));
  };
  const toggle = (h: ContainerHouse, stuffed: boolean) =>
    api.setStuffed
      .mutateAsync({ movementId: h.movementId, stuffed })
      .then((res) => (res.outcome === "done" ? toast.success(`${h.positionRef || h.gateRef} ${stuffed ? "stuffed" : "taken back out"}`) : toast.info(res.notice)))
      .catch((e) => toast.error(errorMessage(e, "Failed to change the house")));
  const removeHouse = (h: ContainerHouse) => {
    // Back on the list it is not ticked by itself: the person took it out, whether this page ever listed it before or not.
    setSeen((all) => (all.includes(h.movementId) ? all : [...all, h.movementId]));
    return api.removePosition
      .mutateAsync(h.movementId)
      .then(() => toast.success(`${h.positionRef || h.gateRef} taken out of the plan`))
      .catch((e) => toast.error(errorMessage(e, "Failed to take the house out")));
  };

  const stuffedCount = c.positions.filter((h) => h.stuffedAt).length;

  return (
    <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_420px] gap-5 items-start">
      <Card title={TERMS.stuffingPlan} extra={`${stuffedCount} of ${c.positions.length} stuffed`} bodyClassName="p-0">
        {c.positions.length === 0 ? (
          <div className="p-4 text-xs text-slate-400">No houses planned yet — add positions in the warehouse from the list.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse">
              <thead>
                <tr>
                  <th className={TH} aria-label="Order" />
                  <th className={TH}>{TERMS.warehouseRef}</th>
                  <th className={TH}>Customer</th>
                  <th className={TH}>Port of Discharge · ETD</th>
                  <th className={`${TH} !text-right`}>{TERMS.pieces}</th>
                  <th className={`${TH} !text-right`}>kg</th>
                  <th className={`${TH} !text-right`}>cbm</th>
                  <th className={TH}>{TERMS.reweigh}</th>
                  <th className={TH}>{TERMS.lifecycle}</th>
                  <th className={TH}>{TERMS.stuffed}</th>
                  <th className={TH} aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {c.positions.map((h, i) => (
                  <tr
                    key={h.id}
                    draggable={!closed}
                    onDragStart={(e) => {
                      setDragging(h.movementId);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={(e) => dragging && e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragging) reorder(dropHouse(order, dragging, h.movementId));
                      setDragging(null);
                    }}
                    onDragEnd={() => setDragging(null)}
                    className={`${ROW} ${dragging === h.movementId ? "opacity-50" : ""} ${h.stuffedAt ? "bg-emerald-50/40" : ""}`}
                  >
                    <td className={`${TD} !text-slate-400 whitespace-nowrap`}>
                      {!closed && <HolderOutlined className="cursor-grab mr-1" aria-hidden />}
                      <span className="tabular-nums">{i + 1}</span>
                    </td>
                    <td className={TD}>
                      <Link href={`/warehouse/gate-log/${h.movementId}`} className={`${REF} font-bold ${LINK}`}>
                        {h.positionRef || h.gateRef}
                      </Link>
                      <DangerousMark house={h} className="ml-1.5" />
                      {h.cancelled && (
                        <Badge tone="r" className="ml-1.5" title={h.stuffedAt ? "The shipment is cancelled, and its cargo is in the container" : "The shipment is cancelled: not counted in the totals"}>
                          Cancelled
                        </Badge>
                      )}
                      {/* Said while the house can still be left out (CU30-2274): it goes in as before, the gate-out asks for it. */}
                      {(h.customsIssues ?? []).map((issue) => (
                        <div key={issue} className="max-w-[260px] text-[11px] font-semibold text-amber-700">
                          {issueSentence(issue)}
                        </div>
                      ))}
                      {h.addedBy === "migration" && <div className="text-[10px] text-slate-400">from the old register</div>}
                    </td>
                    <td className={TD}>{h.customer || <span className={EMPTY}>—</span>}</td>
                    <td className={`${TD} whitespace-nowrap`}>
                      {h.pod || "—"} · {formatDate(h.etd) || "—"}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>{nf(h.pieces)}</td>
                    <td className={`${TD} text-right tabular-nums`}>{nf(h.weightKg)}</td>
                    <td className={`${TD} text-right tabular-nums`}>{nf(h.cbm, 2)}</td>
                    <td className={TD}>
                      {h.reweighKg != null ? (
                        <Badge tone={h.reweighFlagged ? "a" : "g"}>{nf(h.reweighKg)} kg{h.reweighFlagged ? " · variance" : ""}</Badge>
                      ) : h.needsReweigh ? (
                        <Badge tone="r">Missing</Badge>
                      ) : (
                        <span className={EMPTY}>—</span>
                      )}
                    </td>
                    <td className={TD}>
                      <Badge tone={stageTone(h.stage)}>{stageLabel(h.stage, h.stageLabel)}</Badge>
                      {h.openExceptions > 0 && !h.overridden && (
                        <Badge tone="r" className="ml-1">
                          On hold
                        </Badge>
                      )}
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>
                      <Tooltip title={stuffBlocked ?? undefined}>
                        <span className="inline-flex items-center gap-2">
                          <Switch
                            size="small"
                            checked={!!h.stuffedAt}
                            disabled={!!stuffBlocked || api.setStuffed.isPending}
                            onChange={(on) => toggle(h, on)}
                            aria-label={`${h.positionRef || h.gateRef} stuffed`}
                          />
                          {h.stuffedAt && (
                            <span className="text-[11px] text-slate-500">
                              {formatDateTime(h.stuffedAt)}
                              {h.stuffedBy ? ` · ${h.stuffedBy}` : ""}
                            </span>
                          )}
                        </span>
                      </Tooltip>
                    </td>
                    <td className={`${TD} whitespace-nowrap text-right`}>
                      {!closed && (
                        <span className="inline-flex items-center gap-1">
                          <button type="button" className={ICON_BTN} aria-label="Move up" disabled={i === 0 || api.reorder.isPending} onClick={() => reorder(moveHouse(order, h.movementId, -1))}>
                            <ArrowUpOutlined />
                          </button>
                          <button
                            type="button"
                            className={ICON_BTN}
                            aria-label="Move down"
                            disabled={i === c.positions.length - 1 || api.reorder.isPending}
                            onClick={() => reorder(moveHouse(order, h.movementId, 1))}
                          >
                            <ArrowDownOutlined />
                          </button>
                          <Tooltip title={h.stuffedAt ? "Stuffed — take it back out first" : "Take out of the plan"}>
                            <span className="inline-flex">
                              <button type="button" className={ICON_BTN} aria-label="Take out of the plan" disabled={!!h.stuffedAt || api.removePosition.isPending} onClick={() => removeHouse(h)}>
                                <DeleteOutlined />
                              </button>
                            </span>
                          </Tooltip>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {c.gateOutAt && <div className="px-4 py-2 text-[11px] text-slate-500 border-t border-slate-100">Gone out {formatDateTime(c.gateOutAt)} — the stuffed houses left the warehouse with it.</div>}
      </Card>

      {!closed && (
        <Card title="Add positions in the warehouse" extra={positionsUnknown(log, !candidates.length) ? undefined : `${candidates.length} available`} bodyClassName="p-0">
          <p className="m-0 px-4 pt-3 text-[11px] text-slate-500">
            Inbound positions received in the warehouse, not on hold and not in another container — by Port of Discharge, then ETD.
            {matching.length > 0 ? ` ${matchingText(matching, picked)}` : ""}
            {candidates.some((m) => houseMatch(c, m) === "mbl") ? " One with only the same Master B/L is listed with them, not ticked: that Master B/L may cover another box too." : ""}
            {candidates.some((m) => houseMatch(c, m) === "offMasterJob") ? " One with this container number that is not on the master job's line is listed with them, not ticked." : ""}
            {candidates.some((m) => candidateCancelled(c, m)) ? " A cancelled shipment is never ticked." : ""}
          </p>
          <PositionsUnread read={log} none={!candidates.length} className="px-4 py-3" />
          {candidates.length === 0 ? (
            !positionsUnknown(log, true) && <div className="p-4 text-xs text-slate-400">Nothing to add right now.</div>
          ) : (
            <ul className="list-none m-0 mt-2 p-0 max-h-[420px] overflow-y-auto">
              {candidates.map((m) => (
                <li key={m.id} className="border-t border-slate-100 px-4 py-1.5">
                  <Checkbox
                    checked={picked.includes(m.id)}
                    onChange={(e) => setPicked((p) => (e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id)))}
                    className="w-full"
                  >
                    <span className="tabular-nums font-semibold text-slate-900">{m.positionRef || m.gateRef}</span>
                    <span className="text-slate-500"> · {m.customer || "—"}</span>
                    {housePapers(m) && <span className="text-slate-500 tabular-nums"> · {housePapers(m)}</span>}
                    <DangerousMark house={m} className="ml-1.5" />
                    {houseMatch(c, m) && (
                      <Badge tone={HOUSE_MATCH_TONE[houseMatch(c, m)!]} className="ml-1.5">
                        {HOUSE_MATCH_LABEL[houseMatch(c, m)!]}
                      </Badge>
                    )}
                    {candidateCancelled(c, m) && (
                      <Badge tone="r" className="ml-1.5">
                        Cancelled
                      </Badge>
                    )}
                    <span className="block text-[11px] text-slate-500 tabular-nums">
                      {m.pod || "—"} · ETD {formatDate(m.etd) || "—"} · {nf(m.colli)} colli · {nf(m.weightKg)} kg · {nf(m.measureCbm, 2)} cbm
                      {m.needsReweigh && !m.reweigh ? " · not re-weighed" : ""}
                    </span>
                  </Checkbox>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-slate-200 px-4 py-3 flex flex-col gap-2">
            <div className="text-[11px] text-slate-500">With the chosen positions</div>
            <FillBar totals={projected} />
            <div className="text-[11px] text-slate-700 tabular-nums">
              {nf(projected.pieces)} colli · {nf(projected.kg)} kg · {nf(projected.cbm, 2)} cbm
            </div>
            {projectedOver && <div className={`text-[11px] font-semibold ${projectedOver.level === "over" ? "text-red-600" : "text-amber-700"}`}>{projectedOver.text}</div>}
            <button type="button" className={`${btnPrimary} self-start`} disabled={!pickedRows.length || api.addPositions.isPending} onClick={() => (cancelledPicked.length ? setConfirming(true) : void add())}>
              Add {pickedRows.length || ""} to the plan
            </button>
          </div>
          <CancelledConfirm open={confirming} refs={cancelledPicked.map((m) => m.positionRef || m.gateRef)} loading={api.addPositions.isPending} onClose={() => setConfirming(false)} onConfirm={() => void add()} />
        </Card>
      )}
    </div>
  );
}
