"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Button, Checkbox } from "antd";
import { DownloadOutlined, PlusOutlined, WarningOutlined } from "@ant-design/icons";
import { BackLink } from "@/components/BackLink";
import { ConfirmModal } from "@/components/ConfirmModal";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentBooking, useAgentMoney, useAgentSailing, type AgentAnsweredBooking, type AgentArrival, type AgentBooking, type AgentBox, type AgentBoxCorrection, type AgentBoxDetailsShown, type AgentRecordLine, type AgentSailing, type ChangeOf } from "@/hooks/useCoLoadingServices";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { useTabTitle } from "@/hooks/useTabTitle";
import { isAgentAccount } from "@/lib/agentAccount";
import { apiErrorMessage } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessTime, businessToday, formatDayWords } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { CARD, EMPTY_STATE, HINT, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import { acceptedNote, goodsWords } from "../../_lib/agentBooking";
import { agentMissingWords, agentHomeHref, agentSailingHref, agentSailingMarks, noCargoWords, takesCargo } from "../../_lib/agentPortal";
import { isOfSailing } from "../../_lib/agentFiles";
import { boxCsv, fileName } from "../../_lib/agentHome";
import { agentRunsBoxes } from "../../_lib/agentQueue";
import { containersWords, isAboard, noVolumeWords, rowNotes, tableCbm, tableFreightTons, tableKg } from "../../_lib/boxUtilization";
import { LOAD_STATE_LABEL } from "../../_lib/loadState";
import { dangerousText } from "../../_lib/manifest";
import { arrivalWords, cutoffState, sailingTitle } from "../../_lib/sailings";
import { AgentRecordCard } from "../../_components/AgentRecordCard";
import { Meter, NoMeter } from "../../_components/BoxMeters";
import { PhoneCard, PhoneCards } from "../../_components/PhoneCards";
import { RefreshFailed } from "../../_components/ReadFailed";
import { SailingStagePill } from "../../_components/SailingStageControl";
import { AgentBookingModal } from "./AgentBookingModal";
import { AgentBoxWork, type BoxBar } from "./AgentBoxWork";
import { AgentChargeModal } from "./AgentChargeModal";
import { AgentCharges } from "./AgentCharges";
import { AgentFilesCard } from "./AgentFilesCard";
import { AgentFrame } from "./AgentFrame";
import { ArrivalCard } from "./ArrivalCard";
import { AskChangeModal } from "./AskChangeModal";
import { BoxDetailsCard } from "./BoxDetailsCard";
import { BoxDetailsModal } from "./BoxDetailsModal";
import { BoxFact } from "./BoxFact";
import { BookingRows } from "./BookingRows";
import { AgentWords } from "./AgentWords";

function SailingFacts({ sailing }: { sailing: AgentSailing }) {
  return (
    <section className={`${CARD} px-5 py-4`} aria-label="Sailing">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className={`${REF} m-0 text-[15px] font-semibold text-slate-900`}>{sailingTitle(sailing)}</h2>
        <SailingStagePill sailing={sailing} />
        {agentSailingMarks(sailing, businessToday()).map((m) => (
          <Pill key={m.text} tone={m.tone}>
            {m.text}
          </Pill>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
        <BoxFact label="Service">{sailing.serviceLabel}</BoxFact>
        <BoxFact label="Port of Loading">{sailing.pol}</BoxFact>
        <BoxFact label="Port of Discharge">{sailing.pod}</BoxFact>
        <BoxFact label="HUB">{sailing.hub}</BoxFact>
        <BoxFact label="Container Type">{containersWords(sailing)}</BoxFact>
        <BoxFact label="Cut-off">{formatDayWords(sailing.cutoffDate)}</BoxFact>
        <BoxFact label="Departure">{formatDayWords(sailing.departureDate)}</BoxFact>
        <BoxFact label="Arrival">{arrivalWords(sailing, formatDayWords)}</BoxFact>
      </div>
    </section>
  );
}

/** The agent's bookings nobody accepted yet. `actions`: only the agent changes or withdraws them. */
function Bookings({ bookings, open, actions }: { bookings: AgentBooking[]; open: boolean; actions?: { change: (b: AgentBooking) => void; withdraw: (b: AgentBooking) => void } }) {
  const size = useNarrowWindow() ? "large" : "small";
  return (
    <BookingRows
      title="Bookings waiting for our answer"
      rows={bookings}
      statusTitle="Our answer"
      status={(b) => (
        <>
          <Pill tone="amber">Waiting for our answer</Pill>
          {b.notCounted && <Pill tone="slate">{b.notCounted}: not counted</Pill>}
          {b.dangerous && (
            <Pill tone="amber">
              {goodsWords(b)}
            </Pill>
          )}
        </>
      )}
      actions={
        actions &&
        ((b) => (
          <>
            {open && (
              <Button size={size} onClick={() => actions.change(b)}>
                Change
              </Button>
            )}
            <Button size={size} danger onClick={() => actions.withdraw(b)}>
              Withdraw
            </Button>
          </>
        ))
      }
    />
  );
}

/** What we answered to the agent's bookings, the last answer first. */
function Answers({ answered, onAsk }: { answered: AgentAnsweredBooking[]; onAsk?: (of: ChangeOf) => void }) {
  const size = useNarrowWindow() ? "large" : "small";
  return (
    <BookingRows
      title="Answered bookings"
      rows={answered}
      statusTitle="Our answer"
      status={(b) => (
        <>
          <Pill tone={b.status === "refused" ? "red" : "green"}>{b.status === "refused" ? "Refused" : "Accepted"}</Pill>
          <span className="text-[11px] text-slate-500">{formatDayWords(businessDayOf(b.decidedAt))}</span>
        </>
      )}
      note={(b) => (b.status === "refused" ? b.reason : acceptedNote(b))}
      actions={
        onAsk &&
        ((b) =>
          b.status === "accepted" && b.shipmentIs !== "cancelled" ? (
            <Button size={size} aria-label={`Ask for a change of ${b.jobNumber || b.shipper}`} onClick={() => onAsk({ source: "booking", sourceId: b.id })}>
              Ask for a change
            </Button>
          ) : null)
      }
      footer={<p className={`${HINT} m-0 px-4 py-3`}>The cargo is as it was booked. An accepted booking stands among the shipments in the box with the shipment&apos;s own figures.</p>}
    />
  );
}

const dangerousMark = (n: { dangerous: boolean; adr: readonly string[] }) => (n.adr.length > 0 ? n.adr.join(", ") : "Dangerous goods");

/** `bar`: what the agent does with its ticked shipments in a box it fills itself. */
function BoxShipments({ box, isAgent, title, arrival, bar }: { box: AgentBox; isAgent: boolean; title: string; arrival?: AgentArrival | null; bar?: BoxBar }) {
  const narrow = useNarrowWindow();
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
  const figureWords = (f: { colli: number; weightKg: number; volumeCbm: number; freightTons: number }) =>
    [f.colli > 0 && `${f.colli.toLocaleString("en-US")} colli`, f.weightKg > 0 && `${tableKg(f.weightKg)} kg`, f.volumeCbm > 0 && `${tableCbm(f.volumeCbm)} cbm`, f.freightTons > 0 && `W/M ${tableFreightTons(f.freightTons)}`].filter(Boolean).join(" · ");
  const notes = (s: AgentBox["own"][number]) => (
    <>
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
    </>
  );
  const tickOf = (s: AgentBox["own"][number]) =>
    bar && <Checkbox aria-label={`Tick ${s.jobNumber}`} checked={bar.ticked.includes(s.id)} disabled={s.cancelled} onChange={(e) => bar.set(e.target.checked ? [...bar.ticked, s.id] : bar.ticked.filter((id) => id !== s.id))} />;
  const span = bar ? 5 : 4;
  const able = bar ? own.filter((s) => !s.cancelled).map((s) => s.id) : [];
  const all = able.length > 0 && able.every((id) => bar!.ticked.includes(id));
  return (
    <SectionCard
      title="Shipments in the box"
      bodyClassName="p-0"
      extra={
        <>
          {totals.shipments > 0 && <CountChip count={totals.shipments} />}
          <Button size="small" icon={<DownloadOutlined />} disabled={own.length + box.bookings.length + others.length === 0} onClick={() => downloadCsv(fileName("box", title, businessToday()), boxCsv(box, arrival))}>
            CSV
          </Button>
        </>
      }
    >
      {bar?.buttons && own.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5">{bar.buttons}</div>}
      {totals.shipments === 0 && own.length === 0 ? (
        <p className={`${EMPTY_STATE} m-0`}>No shipment is in the box yet.</p>
      ) : narrow ? (
        <PhoneCards>
          {own.map((s, i) => (
            <PhoneCard
              key={s.id || `own-${i}`}
              dim={!isAboard({ counted: !s.cancelled, loadState: s.loadState })}
              picked={!!bar?.ticked.includes(s.id)}
              tick={bar && tickOf(s)}
              title={<span className={REF}>{s.jobNumber || "(no number yet)"}</span>}
              marks={
                <>
                  {!s.cancelled && <Pill tone={s.loadState === "loaded" ? "green" : s.loadState === "short_shipped" ? "red" : "slate"}>{LOAD_STATE_LABEL[s.loadState]}</Pill>}
                  {notes(s)}
                </>
              }
              lines={[!s.cancelled && s.loadNote, s.houseBolNumber && `HBL ${s.houseBolNumber}`, [s.shipper, s.consignee].filter(Boolean).join(" → "), s.customer && `Customer: ${s.customer}`, figureWords(s)]}
              actions={bar?.loaded?.(s)}
            />
          ))}
          {waiting.count > 0 && <PhoneCard title={`${isAgent ? "Your bookings waiting" : "The agent's bookings waiting"} · ${waiting.count}`} lines={[figureWords(waiting)]} />}
          {others.map((o, i) => (
            <PhoneCard
              key={`other-${i}`}
              title={o.named ? <span className={REF}>{o.named.houseBolNumber ? `HBL ${o.named.houseBolNumber}` : "(no HBL yet)"}</span> : "Other cargo"}
              marks={o.waiting ? <Pill tone="slate">Waiting</Pill> : o.named && dangerousText(o.named) && <Pill tone="amber">{dangerousMark(o.named)}</Pill>}
              lines={[o.named && [o.named.shipper, o.named.consignee].filter(Boolean).join(" → "), figureWords(o)]}
            />
          ))}
          <PhoneCard title="Total" lines={[figureWords(totals)]} />
        </PhoneCards>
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
                <tr key={s.id || `own-${i}`} className={isAboard({ counted: !s.cancelled, loadState: s.loadState }) ? "" : "[&>td]:!text-slate-400"}>
                  {bar && (
                    <td className={`${TD} !pl-4`}>
                      {tickOf(s)}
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
                  <td className={TD}>
                    {s.cancelled ? EMPTY_CELL : <span className="whitespace-nowrap">{LOAD_STATE_LABEL[s.loadState]}</span>}
                    {!s.cancelled && s.loadNote && <span className="block max-w-[220px] text-[11px] text-slate-600 [overflow-wrap:anywhere]">{s.loadNote}</span>}
                  </td>
                  <td className={`${TD} !pr-4`}>
                    <span className="flex flex-wrap gap-1">{notes(s)}</span>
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
              {/* Whose it is, is not said: only what it takes of the box. On an export box closed for cargo, by its papers. */}
              {others.map((o, i) => (
                <tr key={`other-${i}`}>
                  {o.named ? (
                    <>
                      <td className={`${TD} !pl-4`} colSpan={span - 3}>
                        <span className={REF}>{o.named.houseBolNumber ? `HBL ${o.named.houseBolNumber}` : "(no HBL yet)"}</span>
                      </td>
                      <td className={TD}>{o.named.shipper || EMPTY_CELL}</td>
                      <td className={TD}>{o.named.consignee || EMPTY_CELL}</td>
                      <td className={TD}>{EMPTY_CELL}</td>
                    </>
                  ) : (
                    <td className={`${TD} !pl-4`} colSpan={span}>
                      Other cargo
                    </td>
                  )}
                  {figures(o, TD)}
                  <td className={TD}>{o.waiting ? "Waiting" : ""}</td>
                  <td className={`${TD} !pr-4`}>{o.named && dangerousText(o.named) && <Pill tone="amber">{dangerousMark(o.named)}</Pill>}</td>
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

const time = (at: string) => `${formatDayWords(businessDayOf(at))}, ${businessTime(at)}`;

// A sailing in the agent portal: its facts, how full its box is, and what is in it - the agent's own shipments in
// full, the rest as figures only (by its papers on an export box closed for cargo) - and the agent's bookings on it, made here. No way into a shipment, and no money but
// what the agent gave with a booking. On an export service the agent books onto it; on an import service the agent fills
// the box itself (AgentBoxWork). Our own people read it as the agent; only the agent changes anything.
export function AgentSailingPage() {
  const { sailingId } = useParams<{ sailingId: string }>();
  const { user } = useAuth();
  const isAgent = isAgentAccount(user);
  const searchParams = useSearchParams();
  const asked = searchParams.get("agent");
  const wantsForm = searchParams.get("book") !== null;
  const router = useRouter();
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
  const [asking, setAsking] = useState<ChangeOf | null>(null);
  const [charging, setCharging] = useState(false);
  const { money } = useAgentMoney(agent);
  const charges = (money?.charges ?? []).filter((c) => c.sailing.id === sailingId);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const askDetails = () => setDetailsOpen(true);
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
  // "Book cargo" on the home leads here with the form open, once: a reload or the way back does not open it again.
  const opened = useRef(false);
  useEffect(() => {
    if (!wantsForm || !data || opened.current) return;
    opened.current = true;
    router.replace(agentSailingHref(sailingId, agent), { scroll: false });
    if (isAgent && !fills && openForCargo) openForm(null);
  }, [wantsForm, data, isAgent, fills, openForCargo, router, sailingId, agent]);
  // All below the page's buttons, which stand above the meters.
  const inside = (box: AgentBox, of: { sailing: AgentSailing; answered?: AgentAnsweredBooking[]; record?: AgentRecordLine[]; details?: AgentBoxDetailsShown | null; arrival?: AgentArrival | null; corrections?: AgentBoxCorrection[] }, bar?: BoxBar) => (
    <>
      {of.details && <BoxDetailsCard sailing={of.sailing} shown={of.details} corrections={of.corrections ?? []} time={time} onEdit={isAgent ? askDetails : undefined} />}
      {of.arrival && <ArrivalCard sailing={of.sailing} box={box} arrival={of.arrival} />}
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
      <Answers answered={of.answered ?? []} onAsk={isAgent ? setAsking : undefined} />
      <BoxShipments box={box} isAgent={isAgent} title={sailingTitle(of.sailing)} arrival={of.arrival} bar={bar} />
      <AgentCharges
        charges={charges}
        isAgent={isAgent}
        note={
          isAgent && (
            <>
              <Button size="small" icon={<PlusOutlined />} onClick={() => setCharging(true)}>
                Charge us
              </Button>
              <span className={HINT}>What this box or a shipment in it costs us with you.</span>
            </>
          )
        }
      />
      <AgentFilesCard
        agent={agent}
        places={[{ id: of.sailing.id, label: `The box of ${sailingTitle(of.sailing)}`, box: true }, ...box.own.filter((s) => s.id && !s.cancelled).map((s) => ({ id: s.id, label: [s.jobNumber || "(no number yet)", s.shipper].filter(Boolean).join(" · ") }))]}
        belongs={(f) => isOfSailing(f, of.sailing.id, box.own.map((s) => s.id))}
      />
      <AgentRecordCard lines={of.record ?? []} toAgent time={time} />
      <AgentWords />
    </>
  );
  return (
    <AgentFrame back={<BackLink href={agentHomeHref(agent, data?.sailing.serviceId)} className="mb-2">All shipments and sailings</BackLink>}>
      {data && box ? (
        <div className="flex flex-col gap-4">
          {refreshFailed && <RefreshFailed boxed what="sailing" onRetry={refetch} />}
          <SailingFacts sailing={data.sailing} />
          {isAgent && !fills && (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="primary" icon={<PlusOutlined />} disabled={!openForCargo} onClick={() => openForm(null)}>
                Book cargo
              </Button>
              {!openForCargo && <span className={HINT}>{noCargoWords(data.sailing, today)}</span>}
              {late && <span className={HINT}>The cut-off has passed: you can still book, but it may not be accepted.</span>}
            </div>
          )}
          {isAgent && fills ? (
            <AgentBoxWork sailing={data.sailing} box={box} onClosed={askDetails}>
              {(bar) => inside(box, data, bar)}
            </AgentBoxWork>
          ) : (
            inside(box, data)
          )}
          {isAgent && (
            <>
              {data.details && <BoxDetailsModal open={detailsOpen} onClose={() => setDetailsOpen(false)} sailing={data.sailing} shown={data.details} />}
              <AgentBookingModal open={formOpen} onClose={() => setFormOpen(false)} on={{ sailing: data.sailing, box }} booking={formOf} />
              <AgentChargeModal open={charging} onClose={() => setCharging(false)} sailing={data.sailing} own={box.own} />
              <AskChangeModal of={asking} onClose={() => setAsking(null)} />
              <ConfirmModal
                open={leavingBox !== null}
                onClose={() => setLeavingBox(null)}
                onConfirm={() => void takeBack()}
                loading={withdraw.isPending}
                danger
                title="Withdraw this booking?"
                description="It leaves the box and is no longer offered to us. You can book the cargo again while the sailing is open."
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
