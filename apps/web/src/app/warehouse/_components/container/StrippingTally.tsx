"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Checkbox, Dropdown, Input, Modal, Select, Tooltip } from "antd";
import { DeleteOutlined, DownOutlined } from "@ant-design/icons";
import { useGateLog, useCreateGateException } from "@/hooks/useGateLog";
import type { useWarehouseContainer, WarehouseContainer, ContainerHouse } from "@/hooks/useWarehouseRecords";
import { useToast } from "@/lib/toast";
import { DecimalInput } from "@/components/DecimalInput";
import { uuid } from "@/lib/uuid";
import { formatDateTime } from "@/lib/date";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { shortCountProblem, TALLY_CONDITIONS, TALLY_LABEL, TALLY_TONE, openHouses, planCandidates, strippingComplete, tallyBlocked as tallyBlockedOf, tallyExempt, tallyHouses, candidateCancelled, HOUSE_MATCH_LABEL, HOUSE_MATCH_TONE, houseMatch, housePapers, matchedFirst, offeredPicks, positionsUnknown } from "@/app/warehouse/_lib/containerPlan";
import { stageLabel, stageTone } from "@/app/warehouse/_lib/lifecycle";
import { conditionNotGood } from "@/app/warehouse/_lib/tallyCondition";
import { Badge, errorMessage, nf } from "@/app/warehouse/gate-log/_lib/gate";
import { btnDefault, btnInline, btnPrimary } from "@/app/warehouse/gate-log/_components/job/fields";
import { ReasonModal } from "@/app/warehouse/gate-log/_components/job/ReleaseGatesPanel";
import { ReweighModal } from "@/app/warehouse/gate-log/_components/job/ReweighSection";
import { Card } from "../tabs/shared";
import { warehouseRecordKeys } from "@/hooks/warehouseKeys";
import { EMPTY, HINT, ICON_BTN, LINK, REF, TD, TH } from "@/styles/ui";
import { DangerousMark } from "./DangerousMark";
import { CancelledConfirm } from "./CancelledConfirm";
import { PositionsUnread } from "./PositionsUnread";
import { voidNoticeTitle } from "@/app/warehouse/gate-log/_lib/history";

// The stripping tally of an import container: after its gate-in each house is counted (pieces,
// condition, location) and ticked off. Ticking a house off RECEIVES it — its "Received in
// warehouse" date is the day of the tick, its free time starts, and its shipment gets the
// received date and the WCZ reference. An import house is not held for the scale (Owl Council 2, W6):
// it is re-weighed only when the paperwork looks wrong. A house not (fully) there is
// marked short / not arrived with a reason; a count that differs offers the Short / Over
// exception, and a condition other than Good the Damaged one (Q20, User Council 20 Nov: how many
// pieces is the person's to say). Stripping is complete when every house is accounted for. A
// manager voids a tick.

type Api = ReturnType<typeof useWarehouseContainer>;
type Draft = { pieces: number | null; condition: string; location: string; note: string };

// The last row's cells lose their bottom line: the card's edge is the line there.
const ROW = "[&:last-child>td]:border-b-0";

export function StrippingTally({ c, api, manager }: { c: WarehouseContainer; api: Api; manager: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const createException = useCreateGateException();
  const log = useGateLog({ fresh: true });
  const { movements } = log;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [reasonFor, setReasonFor] = useState<{ h: ContainerHouse; outcome: "short" | "not_arrived" } | null>(null);
  const [voidFor, setVoidFor] = useState<ContainerHouse | null>(null);
  const [reweighFor, setReweighFor] = useState<ContainerHouse | null>(null);
  // `requestId` is sent with the exception, so recording the same suggestion twice adds it once.
  const [suggestions, setSuggestions] = useState<{ h: ContainerHouse; type: "Short" | "Over" | "Damaged"; pieces: number; requestId: string; condition?: string }[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const gone = !!c.gateOutAt;

  // Those whose container number or Master B/L is this container's come first (Owl Council 2, L8).
  const { rows: candidates, matching } = useMemo(() => matchedFirst(c, gone ? [] : planCandidates(movements, c.direction, c.id)), [movements, c, gone]);
  // The count starts empty (Owl Council 2, W12: pre-filled with the expected colli, one click confirmed a shortage away).
  const draftOf = (h: ContainerHouse): Draft => drafts[h.movementId] ?? { pieces: null, condition: "Good", location: "", note: "" };
  const setDraft = (h: ContainerHouse, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [h.movementId]: { ...draftOf(h), ...patch } }));

  const tallyBlocked = tallyBlockedOf(c);
  const open = openHouses(c).length;
  const tallied = tallyHouses(c).length;
  const complete = strippingComplete(c);
  const missing = c.missingFromLine ?? [];

  const tally = async (h: ContainerHouse, outcome: "received" | "short" | "not_arrived", reason = "") => {
    const d = draftOf(h);
    try {
      const res = await api.tally.mutateAsync({
        movementId: h.movementId,
        tally: { outcome, pieces: d.pieces, condition: d.condition, location: d.location.trim(), note: d.note.trim(), reason },
      });
      const ref = h.positionRef || h.gateRef;
      if (res.outcome !== "done") toast.info(res.notice);
      else if (outcome === "received") toast.success(`${ref} ticked off — received; its shipment gets the received date`);
      else if (outcome === "short") toast.success(`${ref} received short with ${d.pieces} colli — a Short exception holds it; its shipment gets the received date`);
      else toast.success(`${ref} marked ${TALLY_LABEL[outcome]!.toLowerCase()} — logged`);
      const next: typeof suggestions = [];
      if (res.suggestException) next.push({ h, ...res.suggestException, requestId: uuid() });
      if (res.outcome === "done" && outcome !== "not_arrived" && conditionNotGood(d.condition)) next.push({ h, type: "Damaged", pieces: 1, requestId: uuid(), condition: d.condition.trim() });
      setSuggestions(next);
      setDrafts((all) => {
        const next = { ...all };
        delete next[h.movementId];
        return next;
      });
    } catch (e) {
      toast.error(errorMessage(e, "Failed to record the tally"));
      throw e;
    }
  };

  const recordException = async (suggestion: (typeof suggestions)[number]) => {
    if (createException.isPending) return;
    const found = suggestion.type === "Damaged" ? `${suggestion.condition || "Damaged"} at` : "Found at";
    try {
      await createException.mutateAsync({
        movementId: suggestion.h.movementId,
        exception: {
          type: suggestion.type,
          pieces: suggestion.pieces,
          container: c.number,
          source: "tally",
          note: `${found} the stripping tally of container ${c.number}`,
          clientRequestId: suggestion.requestId,
        },
      });
      toast.success(`${suggestion.type} recorded on ${suggestion.h.positionRef || suggestion.h.gateRef} — the cargo is on hold until it is resolved`);
      setSuggestions((all) => all.filter((x) => x !== suggestion));
    } catch (e) {
      toast.error(errorMessage(e, "Failed to record the exception"));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* An export box's close is held for one; here it is only said: one that never came is no reason to keep the box. */}
      {missing.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message={`On this container's line of master job ${c.fromMasterJob?.mczNumber ?? ""}, but not in the container here: ${missing.join(", ")}`}
          description={gone ? undefined : "What came in the box is added below and tallied; with no position in the warehouse, import the shipment first. What did not come belongs off that line on the master job. The gate-out does not wait for it."}
        />
      )}
      {c.positions.length > 0 &&
        (complete ? (
          <Alert
            type={missing.length ? "info" : "success"}
            showIcon
            message={`Stripping complete${c.strippingCompletedAt ? ` — ${formatDateTime(c.strippingCompletedAt)}` : ""}`}
            description={missing.length ? "The houses added here are all counted." : "Every house is accounted for. The container can gate out."}
          />
        ) : c.gateInAt ? (
          <Alert type="info" showIcon message={`${tallied - open} of ${tallied} houses accounted for`} description="Tick each house off as it comes out of the container, or mark it short / not arrived with a reason." />
        ) : null)}

      {suggestions.map((suggestion) => (
        <Alert
          key={suggestion.requestId}
          type="warning"
          showIcon
          message={
            suggestion.type === "Damaged"
              ? `${suggestion.h.positionRef || suggestion.h.gateRef}: ticked off ${suggestion.condition ? suggestion.condition.toLowerCase() : "not in good condition"}`
              : `${suggestion.h.positionRef || suggestion.h.gateRef}: ${suggestion.type.toLowerCase()} ${suggestion.pieces} colli against the expected ${suggestion.h.pieces}`
          }
          description={
            suggestion.type === "Damaged" ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                Record a Damaged exception? Damaged colli
                <DecimalInput
                  size="small"
                  min={1}
                  precision={0}
                  value={suggestion.pieces}
                  onChange={(v) => setSuggestions((all) => all.map((x) => (x === suggestion ? { ...x, pieces: Math.max(1, Number(v) || 1) } : x)))}
                  className="!w-[80px]"
                  aria-label="Damaged colli"
                />
                While it is open the cargo is on hold.
              </span>
            ) : (
              "Record it as an exception? While it is open the cargo is on hold."
            )
          }
          action={
            <div className="flex flex-col gap-1.5">
              <button type="button" className={btnPrimary} onClick={() => recordException(suggestion)} disabled={createException.isPending}>
                Record {suggestion.type.toLowerCase()} — {suggestion.pieces} colli
              </button>
              <button type="button" className={btnDefault} onClick={() => setSuggestions((all) => all.filter((x) => x !== suggestion))}>
                Not now
              </button>
            </div>
          }
        />
      ))}

      <Card title={TERMS.strippingTally} extra={tallyBlocked ?? `${open} open`} bodyClassName="p-0">
        {c.positions.length === 0 ? (
          <div className="p-4 text-xs text-slate-400">No houses in this container yet — add the outbound positions it brings.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse">
              <thead>
                <tr>
                  <th className={TH}>{TERMS.warehouseRef}</th>
                  <th className={TH}>Customer</th>
                  <th className={`${TH} !text-right`}>Expected</th>
                  <th className={TH}>Counted</th>
                  <th className={TH}>Condition</th>
                  <th className={TH}>Location</th>
                  <th className={TH}>{TERMS.reweigh}</th>
                  <th className={TH}>Tally</th>
                  <th className={TH} aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {c.positions.map((h) => {
                  const d = draftOf(h);
                  const done = !!h.tallyOutcome;
                  const ref = h.positionRef || h.gateRef;
                  // Old register links and inbound cargo are not tallied (the server refuses them too).
                  const exempt = done ? null : tallyExempt(h, c.direction);
                  const inputsBlocked = tallyBlocked ?? exempt;
                  const tickBlocked =
                    inputsBlocked ??
                    (d.pieces === null
                      ? "Enter the colli counted first"
                      : d.pieces === 0
                        ? // The server refuses it too (Test Council S3-05): with the expected colli unknown, 0 went through here.
                          "0 colli counted is not Received — mark the house Not arrived"
                        : h.pieces > 0 && d.pieces < h.pieces
                          ? `${d.pieces} of ${h.pieces} colli: that is Short — use Short… (it is received with what came)`
                          : null);
                  return (
                    <tr key={h.id} className={`${ROW} ${done ? "bg-slate-50/60" : ""}`}>
                      <td className={TD}>
                        <Link href={`/warehouse/gate-log/${h.movementId}`} className={`${REF} font-bold ${LINK}`}>
                          {ref}
                        </Link>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge tone={stageTone(h.stage)}>{stageLabel(h.stage, h.stageLabel)}</Badge>
                          <DangerousMark house={h} />
                          {h.cancelled && <Badge tone="r">Cancelled</Badge>}
                        </div>
                        {exempt && <div className="text-[11px] text-slate-500 max-w-[220px] whitespace-normal">Not tallied. {exempt}</div>}
                      </td>
                      <td className={TD}>{h.customer || <span className={EMPTY}>—</span>}</td>
                      <td className={`${TD} text-right tabular-nums`}>
                        {nf(h.pieces)} colli
                        <div className="text-[11px] text-slate-400">{nf(h.weightKg)} kg</div>
                      </td>
                      {done ? (
                        <>
                          <td className={`${TD} tabular-nums ${h.tallyPieces != null && h.tallyPieces !== h.pieces ? "!text-amber-700 font-semibold" : ""}`}>
                            {h.tallyPieces != null ? `${nf(h.tallyPieces)} colli` : <span className={EMPTY}>—</span>}
                          </td>
                          <td className={TD}>{h.tallyCondition || <span className={EMPTY}>—</span>}</td>
                          <td className={TD}>{h.tallyLocation || <span className={EMPTY}>—</span>}</td>
                        </>
                      ) : (
                        <>
                          <td className={TD}>
                            <DecimalInput
                              size="small"
                              min={0}
                              precision={0}
                              value={d.pieces}
                              disabled={!!inputsBlocked}
                              onChange={(v) => setDraft(h, { pieces: v == null ? null : Number(v) })}
                              className="!w-[90px]"
                              aria-label={`${ref}: colli counted`}
                            />
                          </td>
                          <td className={TD}>
                            <Select
                              size="small"
                              value={d.condition}
                              disabled={!!inputsBlocked}
                              onChange={(v) => setDraft(h, { condition: v })}
                              options={TALLY_CONDITIONS.map((x) => ({ value: x, label: x }))}
                              className="!w-[150px]"
                              aria-label={`${ref}: condition`}
                            />
                          </td>
                          <td className={TD}>
                            <Input
                              size="small"
                              value={d.location}
                              disabled={!!inputsBlocked}
                              placeholder="Zone / rack"
                              maxLength={100}
                              onChange={(e) => setDraft(h, { location: e.target.value })}
                              className="!w-[120px]"
                              aria-label={`${ref}: location`}
                            />
                          </td>
                        </>
                      )}
                      <td className={TD}>
                        {h.reweighKg != null ? (
                          <Badge tone={h.reweighFlagged ? "a" : "g"}>{nf(h.reweighKg)} kg{h.reweighFlagged ? " · variance" : ""}</Badge>
                        ) : h.needsReweigh ? (
                          <Badge tone="r">Missing</Badge>
                        ) : (
                          <span className={EMPTY} title={h.mayReweigh ? "An import house is weighed only when the paperwork looks wrong" : undefined}>
                            Not needed
                          </span>
                        )}
                        {(h.needsReweigh || h.mayReweigh) && !gone && h.stage !== "left" && c.gateInAt && (
                          <button type="button" className={`${btnInline} ml-1`} onClick={() => setReweighFor(h)}>
                            {h.reweighKg != null ? "Again" : "Re-weigh"}
                          </button>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        {done ? (
                          <div>
                            <Badge tone={TALLY_TONE[h.tallyOutcome] ?? ""}>{TALLY_LABEL[h.tallyOutcome] ?? h.tallyOutcome}</Badge>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {h.tickedAt ? formatDateTime(h.tickedAt) : ""}
                              {h.tickedBy ? ` · ${h.tickedBy}` : ""}
                            </div>
                            {h.tallyReason && <div className="text-[11px] text-slate-500 max-w-[220px] whitespace-normal break-words">{h.tallyReason}</div>}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Tooltip title={tickBlocked ?? `Receives ${ref}: its free time starts and its shipment gets the received date`}>
                              <span className="inline-flex">
                                <button type="button" className={btnPrimary} disabled={!!tickBlocked || api.tally.isPending} onClick={() => tally(h, "received").catch(() => undefined)}>
                                  Tick received
                                </button>
                              </span>
                            </Tooltip>
                            <Dropdown
                              disabled={!!inputsBlocked}
                              trigger={["click"]}
                              menu={{
                                items: [
                                  {
                                    key: "short",
                                    label: `${TERMS.short}…`,
                                    onClick: () => {
                                      const problem = shortCountProblem(d.pieces, h.pieces);
                                      if (problem) toast.warning(problem);
                                      else setReasonFor({ h, outcome: "short" });
                                    },
                                  },
                                  { key: "not_arrived", label: `${TERMS.notArrived}…`, onClick: () => setReasonFor({ h, outcome: "not_arrived" }) },
                                ],
                              }}
                            >
                              <button type="button" className={ICON_BTN} disabled={!!inputsBlocked} aria-label={`${ref}: short or not arrived`}>
                                <DownOutlined className="text-[10px]" />
                              </button>
                            </Dropdown>
                          </span>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap text-right`}>
                        {done ? (
                          manager &&
                          !gone && (
                            <button type="button" className={btnInline} onClick={() => setVoidFor(h)}>
                              Void tally…
                            </button>
                          )
                        ) : (
                          !gone && (
                            <Tooltip title="Take out of this container">
                              <button
                                type="button"
                                className={ICON_BTN}
                                aria-label={`Take ${ref} out of the container`}
                                disabled={api.removePosition.isPending}
                                onClick={() =>
                                  api.removePosition
                                    .mutateAsync(h.movementId)
                                    .then(() => toast.success(`${ref} taken out of the container`))
                                    .catch((e) => toast.error(errorMessage(e, "Failed to take the house out")))
                                }
                              >
                                <DeleteOutlined />
                              </button>
                            </Tooltip>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {!gone && <AddHouses log={log} container={c} matching={matching} candidates={candidates} picked={picked} setPicked={setPicked} saving={api.addPositions.isPending} onAdd={() => {
        // Only the ticks still offered (as the stuffing plan): one whose position left the list since would have the batch refused.
        const adding = offeredPicks(picked, candidates).map((m) => m.id);
        api.addPositions.mutateAsync(adding).then(() => {
          toast.success(`${adding.length} house${adding.length === 1 ? "" : "s"} added`);
          setPicked([]);
        }).catch((e) => toast.error(errorMessage(e, "Failed to add the houses")));
      }} />}

      <ReasonModal
        open={!!reasonFor}
        title={reasonFor ? `${TALLY_LABEL[reasonFor.outcome]} — ${reasonFor.h.positionRef || reasonFor.h.gateRef}` : ""}
        hint={
          reasonFor?.outcome === "short"
            ? "The house is received with the colli counted: its free time starts and its shipment gets the received date. The colli that did not come become a Short exception, which holds the cargo until it is resolved. The reason, the count and who are logged."
            : (reasonFor?.h.pieces ?? 0) > 0
              ? "The house is not received; a Short exception for all of it holds the cargo. The reason and who are logged."
              : "The house is not received. No colli were expected, so no Short exception is made. The reason and who are logged."
        }
        okText={reasonFor ? `Mark ${TALLY_LABEL[reasonFor.outcome]!.toLowerCase()}` : "Save"}
        onClose={() => setReasonFor(null)}
        onSubmit={(reason) => tally(reasonFor!.h, reasonFor!.outcome, reason)}
      />
      <ReasonModal
        open={!!voidFor}
        title={`Void the tally of ${voidFor?.positionRef || voidFor?.gateRef || ""}`}
        hint="The house goes back to not tallied; a tick-off is undone (its received date set by the tally is cleared). What the tick still owed the shipment is cancelled; a received date it already set there is taken back by the gate. Logged."
        okText="Void tally"
        danger
        onClose={() => setVoidFor(null)}
        onSubmit={(reason) =>
          api.voidTally
            .mutateAsync({ movementId: voidFor!.movementId, reason })
            .then((res) => {
              toast.success("Tally voided — logged on the container and the position");
              if (res.notice) toast.notify({ type: "warning", title: voidNoticeTitle(res.notice), description: res.notice });
            })
            .catch((e) => {
              toast.error(errorMessage(e, "Failed to void the tally"));
              throw e;
            })
        }
      />
      <ReweighModal
        open={!!reweighFor}
        movementId={reweighFor?.movementId ?? ""}
        label={reweighFor?.positionRef || reweighFor?.gateRef || ""}
        declaredKg={reweighFor?.weightKg}
        onClose={() => setReweighFor(null)}
        onDone={() => queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.container(c.id) })}
      />
    </div>
  );
}

function AddHouses({
  log,
  container,
  matching,
  candidates,
  picked,
  setPicked,
  saving,
  onAdd,
}: {
  /** The read of the positions the candidates are from. */
  log: ReturnType<typeof useGateLog>;
  /** The container the houses are added to: a position booked under its number or Master B/L is marked. */
  container: Parameters<typeof houseMatch>[0];
  /** The candidates that belong in it by their papers: ticked when the picker opens. */
  matching: string[];
  candidates: ReturnType<typeof useGateLog>["movements"];
  picked: string[];
  setPicked: (fn: (p: string[]) => string[]) => void;
  saving: boolean;
  onAdd: () => void;
}) {
  const [show, setShow] = useState(false);
  // A cancelled shipment is added only once the person confirms it.
  const [confirming, setConfirming] = useState(false);
  // The ticks kept from an earlier opening count only while their positions are still offered.
  const pickedRows = offeredPicks(picked, candidates);
  const cancelledPicked = pickedRows.filter((m) => candidateCancelled(container, m));
  const addPicked = () => {
    onAdd();
    setConfirming(false);
    setShow(false);
  };
  return (
    <Card title="Add houses" extra={positionsUnknown(log, !candidates.length) ? undefined : `${candidates.length} outbound positions not received yet`}>
      <PositionsUnread read={log} none={!candidates.length} className="mb-2" />
      {!show ? (
        <button
          type="button"
          className={btnDefault}
          disabled={!candidates.length}
          onClick={() => {
            // Opened with those on the master job's line or booked under this container number ticked; one with only the
            // same Master B/L is offered unticked (Test Council S5-07: one Master B/L may cover two boxes).
            setPicked((p) => (offeredPicks(p, candidates).length ? p : matching));
            setShow(true);
          }}
        >
          Choose positions…{matching.length > 0 ? ` (${matching.length} match the container)` : ""}
        </button>
      ) : (
        <Modal
          open
          title="Add houses to the container"
          okText={`Add ${pickedRows.length || ""}`}
          okButtonProps={{ disabled: !pickedRows.length }}
          confirmLoading={saving}
          onCancel={() => setShow(false)}
          onOk={() => (cancelledPicked.length ? setConfirming(true) : addPicked())}
          destroyOnHidden
        >
          <p className={`${HINT} mt-0`}>
            Outbound positions not received yet and not in another container.
            {matching.length > 0 ? ` Those on the master job's line or booked under this container number come first and are ticked — untick what is not in the box.` : ""}
            {candidates.some((m) => houseMatch(container, m) === "mbl") ? " One with only the same Master B/L is listed with them, not ticked: that Master B/L may cover another box too." : ""}
            {candidates.some((m) => houseMatch(container, m) === "offMasterJob") ? " One with this container number that is not on the master job's line is listed with them, not ticked." : ""}
            {candidates.some((m) => candidateCancelled(container, m)) ? " A cancelled shipment is never ticked." : ""}
          </p>
          <div className="max-h-[360px] overflow-y-auto">
            {candidates.map((m) => (
              <div key={m.id} className="py-1 border-b border-slate-100 last:border-b-0">
                <Checkbox checked={picked.includes(m.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id)))}>
                  <span className="tabular-nums font-semibold">{m.positionRef || m.gateRef}</span> · {m.customer || "—"}
                  {housePapers(m) && <span className="tabular-nums"> · {housePapers(m)}</span>} · {nf(m.colli)} colli · {nf(m.weightKg)} kg
                  <DangerousMark house={m} className="ml-1.5" />
                  {houseMatch(container, m) && (
                    <Badge tone={HOUSE_MATCH_TONE[houseMatch(container, m)!]} className="ml-1.5">
                      {HOUSE_MATCH_LABEL[houseMatch(container, m)!]}
                    </Badge>
                  )}
                  {candidateCancelled(container, m) && (
                    <Badge tone="r" className="ml-1.5">
                      Cancelled
                    </Badge>
                  )}
                </Checkbox>
              </div>
            ))}
          </div>
          <CancelledConfirm open={confirming} refs={cancelledPicked.map((m) => m.positionRef || m.gateRef)} loading={saving} onClose={() => setConfirming(false)} onConfirm={addPicked} />
        </Modal>
      )}
    </Card>
  );
}
