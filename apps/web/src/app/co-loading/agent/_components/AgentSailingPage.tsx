"use client";

import { useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Button, Checkbox } from "antd";
import { PlusOutlined, WarningOutlined } from "@ant-design/icons";
import { BackLink } from "@/components/BackLink";
import { ConfirmModal } from "@/components/ConfirmModal";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentBooking, useAgentSailing, type AgentAnsweredBooking, type AgentBooking, type AgentBox, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { useTabTitle } from "@/hooks/useTabTitle";
import { AGENT_HOME, isAgentAccount } from "@/lib/agentAccount";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { CARD, EMPTY_STATE, HINT, LABEL_TEXT, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import { acceptedNote, BOOKING_KIND_LABEL, chargeWords } from "../../_lib/agentBooking";
import { agentMissingWords, agentSailingMark, noCargoWords, takesCargo } from "../../_lib/agentPortal";
import { agentRunsBoxes } from "../../_lib/agentQueue";
import { containersWords, isAboard, noVolumeWords, rowNotes, tableCbm, tableFreightTons, tableKg } from "../../_lib/boxUtilization";
import { LOAD_STATE_LABEL } from "../../_lib/loadState";
import { arrivalWords, cutoffState, sailingTitle } from "../../_lib/sailings";
import { Meter, NoMeter } from "../../_components/BoxMeters";
import { RefreshFailed } from "../../_components/ReadFailed";
import { SailingStagePill } from "../../_components/SailingStageControl";
import { AgentBookingModal } from "./AgentBookingModal";
import { AgentBoxWork } from "./AgentBoxWork";
import { AgentFrame } from "./AgentFrame";

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <div className={LABEL_TEXT}>{label}</div>
    <div className="mt-0.5 text-[13px] font-medium text-slate-900 [overflow-wrap:anywhere]">{children || EMPTY_CELL}</div>
  </div>
);

function SailingFacts({ sailing }: { sailing: AgentSailing }) {
  const mark = agentSailingMark(sailing, businessToday());
  return (
    <section className={`${CARD} px-5 py-4`} aria-label="Sailing">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className={`${REF} m-0 text-[15px] font-semibold text-slate-900`}>{sailingTitle(sailing)}</h2>
        <SailingStagePill sailing={sailing} />
        {mark && <Pill tone={mark.tone}>{mark.text}</Pill>}
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
        <Fact label="Service">{sailing.serviceLabel}</Fact>
        <Fact label="Port of Loading">{sailing.pol}</Fact>
        <Fact label="Port of Discharge">{sailing.pod}</Fact>
        <Fact label="HUB">{sailing.hub}</Fact>
        <Fact label="Container Type">{containersWords(sailing)}</Fact>
        <Fact label="Cut-off">{formatDate(sailing.cutoffDate)}</Fact>
        <Fact label="Departure">{formatDate(sailing.departureDate)}</Fact>
        <Fact label="Arrival">{arrivalWords(sailing, formatDate)}</Fact>
      </div>
    </section>
  );
}

/** The agent's bookings nobody accepted yet. `actions`: only the agent changes or withdraws them. */
function Bookings({ bookings, open, actions }: { bookings: AgentBooking[]; open: boolean; actions?: { change: (b: AgentBooking) => void; withdraw: (b: AgentBooking) => void } }) {
  if (bookings.length === 0) return null;
  return (
    <SectionCard title="Bookings waiting to be accepted" bodyClassName="p-0" extra={<CountChip count={bookings.length} />}>
      <div className="relative overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={`${TH} !pl-4`}>Booking</th>
              <th className={TH}>Shipper</th>
              <th className={TH}>Consignee</th>
              <th className={`${TH} !text-right`}>Colli</th>
              <th className={`${TH} !text-right`}>Weight (kg)</th>
              <th className={`${TH} !text-right`}>Volume (cbm)</th>
              <th className={TH}>Revenue and collectables</th>
              <th className={`${TH} !pr-4`}>Status</th>
            </tr>
          </thead>
          <tbody>
            {bookings.map((b) => (
              <tr key={b.id}>
                <td className={`${TD} !pl-4`}>
                  <span className="font-semibold">{BOOKING_KIND_LABEL[b.kind]}</span>
                  {(b.jobNumber || b.reference) && <span className={`block text-[11px] text-slate-500 ${REF}`}>{[b.jobNumber, b.reference].filter(Boolean).join(" · ")}</span>}
                  {b.cargoDescription && <span className="block max-w-[260px] truncate text-[11px] text-slate-500">{b.cargoDescription}</span>}
                </td>
                <td className={TD}>{b.shipper || EMPTY_CELL}</td>
                <td className={TD}>{b.consignee || EMPTY_CELL}</td>
                <td className={`${TD} text-right tabular-nums`}>{b.colli.toLocaleString("en-US")}</td>
                <td className={`${TD} text-right tabular-nums`}>{tableKg(b.weightKg)}</td>
                <td className={`${TD} text-right tabular-nums`}>{tableCbm(b.volumeCbm)}</td>
                <td className={`${TD} tabular-nums`}>{b.charges.length === 0 ? EMPTY_CELL : b.charges.map((c, i) => <span key={i} className="block">{chargeWords(c)}</span>)}</td>
                <td className={`${TD} !pr-4`}>
                  <span className="flex flex-wrap items-center gap-1">
                    <Pill tone="amber">Waiting</Pill>
                    {b.notCounted && <Pill tone="slate">{b.notCounted}: not counted</Pill>}
                    {b.dangerous && (
                      <Pill tone="amber">
                        UN {b.adrUn} · class {b.adrClass}
                      </Pill>
                    )}
                    {actions && (
                      <span className="ml-auto flex gap-1">
                        {open && (
                          <Button size="small" onClick={() => actions.change(b)}>
                            Change
                          </Button>
                        )}
                        <Button size="small" danger onClick={() => actions.withdraw(b)}>
                          Withdraw
                        </Button>
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

/** What we answered to the agent's bookings, the last answer first. */
function Answers({ answered }: { answered: AgentAnsweredBooking[] }) {
  if (answered.length === 0) return null;
  return (
    <SectionCard title="Answered bookings" bodyClassName="p-0" extra={<CountChip count={answered.length} />}>
      <div className="relative overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={`${TH} !pl-4`}>Booking</th>
              <th className={TH}>Shipper</th>
              <th className={TH}>Consignee</th>
              <th className={`${TH} !text-right`}>Colli</th>
              <th className={`${TH} !text-right`}>Weight (kg)</th>
              <th className={`${TH} !text-right`}>Volume (cbm)</th>
              <th className={TH}>Revenue and collectables</th>
              <th className={`${TH} !pr-4`}>Answer</th>
            </tr>
          </thead>
          <tbody>
            {answered.map((b) => {
              const note = b.status === "refused" ? b.reason : acceptedNote(b);
              return (
                <tr key={b.id}>
                  <td className={`${TD} !pl-4`}>
                    <span className="font-semibold">{BOOKING_KIND_LABEL[b.kind]}</span>
                    {b.reference && <span className={`block text-[11px] text-slate-500 ${REF}`}>{b.reference}</span>}
                    {b.cargoDescription && <span className="block max-w-[260px] truncate text-[11px] text-slate-500">{b.cargoDescription}</span>}
                  </td>
                  <td className={TD}>{b.shipper || EMPTY_CELL}</td>
                  <td className={TD}>{b.consignee || EMPTY_CELL}</td>
                  <td className={`${TD} text-right tabular-nums`}>{b.colli.toLocaleString("en-US")}</td>
                  <td className={`${TD} text-right tabular-nums`}>{tableKg(b.weightKg)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{tableCbm(b.volumeCbm)}</td>
                  <td className={`${TD} tabular-nums`}>{b.charges.length === 0 ? EMPTY_CELL : b.charges.map((c, i) => <span key={i} className="block">{chargeWords(c)}</span>)}</td>
                  <td className={`${TD} !pr-4`}>
                    <span className="flex flex-wrap items-center gap-2">
                      <Pill tone={b.status === "refused" ? "red" : "green"}>{b.status === "refused" ? "Refused" : "Accepted"}</Pill>
                      {b.jobNumber && <span className={`${REF} font-semibold`}>{b.jobNumber}</span>}
                      <span className="text-[11px] text-slate-500">{formatDate(businessDayOf(b.decidedAt))}</span>
                    </span>
                    {note && <span className="mt-0.5 block max-w-[320px] text-[12px] text-slate-700 [overflow-wrap:anywhere]">{note}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={`${HINT} m-0 px-4 py-3`}>The cargo is as it was booked. An accepted booking stands among the shipments in the box with the shipment&apos;s own figures.</p>
    </SectionCard>
  );
}

/** `bar`: what the agent does with its ticked shipments in a box it fills itself. */
function BoxShipments({ box, isAgent, bar }: { box: AgentBox; isAgent: boolean; bar?: { ticked: readonly string[]; set: (ids: string[]) => void; buttons: ReactNode } }) {
  const { own, others, totals } = box;
  // The bookings stand in their own table above; here they are one line, so that the lines add up to the total.
  const waiting = box.bookings
    .filter((b) => !b.notCounted)
    .reduce((n, b) => ({ count: n.count + 1, colli: n.colli + b.colli, weightKg: n.weightKg + b.weightKg, volumeCbm: n.volumeCbm + b.volumeCbm, freightTons: n.freightTons + b.freightTons }), { count: 0, colli: 0, weightKg: 0, volumeCbm: 0, freightTons: 0 });
  const figures = (f: { colli: number; weightKg: number; volumeCbm: number; freightTons: number }, cell: string) => (
    <>
      <td className={`${cell} text-right tabular-nums`}>{f.colli > 0 ? f.colli.toLocaleString("en-US") : EMPTY_CELL}</td>
      <td className={`${cell} text-right tabular-nums`}>{f.weightKg > 0 ? tableKg(f.weightKg) : EMPTY_CELL}</td>
      <td className={`${cell} text-right tabular-nums`}>{f.volumeCbm > 0 ? tableCbm(f.volumeCbm) : EMPTY_CELL}</td>
      <td className={`${cell} text-right tabular-nums`}>{f.freightTons > 0 ? tableFreightTons(f.freightTons) : EMPTY_CELL}</td>
    </>
  );
  const span = bar ? 5 : 4;
  const able = bar ? own.filter((s) => !s.cancelled).map((s) => s.id) : [];
  const all = able.length > 0 && able.every((id) => bar!.ticked.includes(id));
  return (
    <SectionCard title="Shipments in the box" bodyClassName="p-0" extra={totals.shipments > 0 ? <CountChip count={totals.shipments} /> : undefined}>
      {bar && own.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5">{bar.buttons}</div>}
      {totals.shipments === 0 && own.length === 0 ? (
        <p className={`${EMPTY_STATE} m-0`}>No shipment is in the box yet.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {bar && (
                  <th className={`${TH} w-10 !pl-4`}>
                    <Checkbox aria-label="Tick all" checked={all} indeterminate={!all && bar.ticked.length > 0} disabled={able.length === 0} onChange={(e) => bar.set(e.target.checked ? able : [])} />
                  </th>
                )}
                <th className={`${TH} ${bar ? "" : "!pl-4"}`}>Shipment</th>
                <th className={TH}>Shipper</th>
                <th className={TH}>Consignee</th>
                <th className={TH}>Customer</th>
                <th className={`${TH} !text-right`}>Colli</th>
                <th className={`${TH} !text-right`}>Weight (kg)</th>
                <th className={`${TH} !text-right`}>Volume (cbm)</th>
                <th className={`${TH} !text-right`}>W/M</th>
                <th className={TH}>In the box</th>
                <th className={`${TH} !pr-4`}>Notes</th>
              </tr>
            </thead>
            <tbody>
              {own.map((s, i) => (
                // Its cells are grey when it is cancelled or Short-shipped, as on Box utilization.
                <tr key={s.jobNumber || i} className={isAboard({ counted: !s.cancelled, loadState: s.loadState }) ? "" : "[&>td]:!text-slate-400"}>
                  {bar && (
                    <td className={`${TD} !pl-4`}>
                      <Checkbox aria-label={`Tick ${s.jobNumber}`} checked={bar.ticked.includes(s.id)} disabled={s.cancelled} onChange={(e) => bar.set(e.target.checked ? [...bar.ticked, s.id] : bar.ticked.filter((id) => id !== s.id))} />
                    </td>
                  )}
                  <td className={`${TD} ${bar ? "" : "!pl-4"}`}>
                    <span className={`${REF} font-semibold`}>{s.jobNumber || "(no number yet)"}</span>
                    {s.houseBolNumber && <span className="block text-[11px] text-slate-500">HBL {s.houseBolNumber}</span>}
                  </td>
                  <td className={TD}>{s.shipper || EMPTY_CELL}</td>
                  <td className={TD}>{s.consignee || EMPTY_CELL}</td>
                  <td className={TD}>{s.customer || EMPTY_CELL}</td>
                  {figures(s, TD)}
                  <td className={`${TD} whitespace-nowrap`}>{s.cancelled ? EMPTY_CELL : LOAD_STATE_LABEL[s.loadState]}</td>
                  <td className={`${TD} !pr-4`}>
                    <span className="flex flex-wrap gap-1">
                      {rowNotes({ ...s, counted: !s.cancelled }).map((n) => (
                        <Pill key={n.text} tone={n.tone}>
                          {n.text}
                        </Pill>
                      ))}
                      {s.adr.map((a) => (
                        <Pill key={a} tone="amber">
                          {a}
                        </Pill>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
              {waiting.count > 0 && (
                <tr>
                  <td className={`${TD} !pl-4`} colSpan={span}>
                    {isAgent ? "Your bookings waiting" : "The agent's bookings waiting"} · {waiting.count}
                  </td>
                  {figures(waiting, TD)}
                  <td className={TD} />
                  <td className={`${TD} !pr-4`} />
                </tr>
              )}
              {/* Whose it is, is not said: only what it takes of the box. */}
              {others.map((o, i) => (
                <tr key={`other-${i}`}>
                  <td className={`${TD} !pl-4`} colSpan={span}>
                    Other cargo
                  </td>
                  {figures(o, TD)}
                  <td className={TD}>{o.waiting ? "Waiting" : ""}</td>
                  <td className={`${TD} !pr-4`} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className={`${TD_TOTAL} !pl-4`} colSpan={span}>
                  Total
                </td>
                {figures(totals, TD_TOTAL)}
                <td className={TD_TOTAL} />
                <td className={`${TD_TOTAL} !pr-4`} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 px-4 py-3`}>{isAgent ? "Your own shipments are those that name your company as the Agent." : "The agent's own shipments are those with this company picked as the Agent; one where the name was only typed counts as other cargo."}</p>
    </SectionCard>
  );
}

// A sailing in the agent portal: its facts, how full its box is, and what is in it - the agent's own shipments in
// full, the rest as figures only - and the agent's bookings on it, made here. No way into a shipment, and no money but
// what the agent gave with a booking. On an export service the agent books onto it; on an import service the agent fills
// the box itself (AgentBoxWork). Our own people read it as the agent; only the agent changes anything.
export function AgentSailingPage() {
  const { sailingId } = useParams<{ sailingId: string }>();
  const { user } = useAuth();
  const isAgent = isAgentAccount(user);
  const asked = useSearchParams().get("agent");
  // An agent sees their own, whatever the address says.
  const agent = isAgent ? undefined : (asked ?? undefined);
  const { data, isLoading, notFound, isError, error, refreshFailed, refetch } = useAgentSailing(sailingId, agent, !!user);
  useTabTitle(data ? sailingTitle(data.sailing) : undefined, "Agent portal");
  const box = data?.box;
  const [formOpen, setFormOpen] = useState(false);
  // The booking being changed; null for a new one.
  const [formOf, setFormOf] = useState<AgentBooking | null>(null);
  const openForm = (booking: AgentBooking | null) => {
    setFormOf(booking);
    setFormOpen(true);
  };
  const [leavingBox, setLeavingBox] = useState<AgentBooking | null>(null);
  const { withdraw } = useAgentBooking();
  const message = useMessages();
  const takeBack = async () => {
    if (!leavingBox) return;
    try {
      await withdraw.mutateAsync({ id: leavingBox.id, expected: leavingBox.updatedAt });
      message.success("Booking withdrawn");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
    setLeavingBox(null);
  };
  const today = businessToday();
  const openForCargo = !!data && takesCargo(data.sailing, today);
  const late = openForCargo && cutoffState(data.sailing.cutoffDate, today) === "passed";
  const fills = !!data && agentRunsBoxes(data.sailing);
  const missing = box ? agentMissingWords(box.missing) : "";
  return (
    <AgentFrame back={<BackLink href={agent ? `${AGENT_HOME}?agent=${encodeURIComponent(agent)}` : AGENT_HOME} className="mb-2">Sailings</BackLink>}>
      {data && box ? (
        <div className="flex flex-col gap-4">
          {refreshFailed && <RefreshFailed boxed what="sailing" onRetry={refetch} />}
          <SailingFacts sailing={data.sailing} />
          {isAgent && !fills && (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="primary" icon={<PlusOutlined />} disabled={!openForCargo} onClick={() => openForm(null)}>
                Add shipment
              </Button>
              {!openForCargo && <span className={HINT}>{noCargoWords(data.sailing, today)}</span>}
              {late && <span className={HINT}>The cut-off has passed: you can still book, but it may not be accepted.</span>}
            </div>
          )}
          {missing && (
            <p className="m-0 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="status">
              <WarningOutlined className="mt-0.5" aria-hidden />
              <span>{missing}</span>
            </p>
          )}
          {box.capacity ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {box.volume ? <Meter kind="volume" meter={box.volume} capacity={box.capacity} /> : <NoMeter kind="volume" total={`${tableCbm(box.totals.volumeCbm)} cbm`} reason={noVolumeWords(box.containerType)} />}
              {box.weight && <Meter kind="weight" meter={box.weight} capacity={box.capacity} />}
            </div>
          ) : (
            <p className={`${CARD} m-0 px-5 py-4 text-[13px] text-slate-700`} role="status">
              No capacity is known for a {box.containerType}: the totals are shown without a percentage.
            </p>
          )}
          <Bookings bookings={box.bookings} open={openForCargo} actions={isAgent ? { change: openForm, withdraw: setLeavingBox } : undefined} />
          {/* A guard for an older API, which sends none. */}
          <Answers answered={data.answered ?? []} />
          {isAgent && fills ? <AgentBoxWork sailing={data.sailing} box={box}>{(bar) => <BoxShipments box={box} isAgent bar={bar} />}</AgentBoxWork> : <BoxShipments box={box} isAgent={isAgent} />}
          {isAgent && (
            <>
              <AgentBookingModal open={formOpen} onClose={() => setFormOpen(false)} on={{ sailing: data.sailing, box }} booking={formOf} />
              <ConfirmModal
                open={leavingBox !== null}
                onClose={() => setLeavingBox(null)}
                onConfirm={() => void takeBack()}
                loading={withdraw.isPending}
                danger
                title="Withdraw this booking?"
                description="It leaves the box and is no longer offered to be accepted. You can book the cargo again while the sailing is open."
                confirmLabel="Withdraw"
              />
            </>
          )}
        </div>
      ) : isLoading || !user ? (
        <p className={`${HINT} m-0`}>Loading the sailing…</p>
      ) : notFound ? (
        <p className={`${HINT} m-0`}>This sailing was not found.</p>
      ) : (
        <LoadFailed what="the sailing" error={isError ? apiErrorMessage(error) : ""} onRetry={() => void refetch()} />
      )}
    </AgentFrame>
  );
}
