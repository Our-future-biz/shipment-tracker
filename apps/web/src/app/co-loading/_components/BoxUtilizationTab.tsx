"use client";

import Link from "next/link";
import { Spin } from "antd";
import { WarningOutlined } from "@ant-design/icons";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { KPI_GRID_CLASS, KpiTile } from "@/components/KpiTile";
import { Pill } from "@/components/Pill";
import { LoadingPlansCard } from "@/components/LoadingPlansCard";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useSailingEarnings, useSailingUtilization } from "@/hooks/useCoLoadingServices";
import { useAuth } from "@/lib/auth/AuthContext";
import { BTN, CARD, EMPTY_STATE, HINT, LINK, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import { canManageServices } from "../_lib/services";
import { AgentBookingsCard } from "./AgentBookingsCard";
import { AgentChangesCard } from "./AgentChangesCard";
import { AgentChargesCard } from "./AgentChargesCard";
import { AgentPapersCard } from "./AgentPapersCard";
import { ContainerMeters, Meter, NoMeter } from "./BoxMeters";
import { RestsComing } from "./RestsComing";
import {
  fullWords,
  inlandWords,
  isAboard,
  leftOutWords,
  planningWords,
  pooledWords,
  missingNote,
  plannerLimitNote,
  noVolumeWords,
  rowNotes,
  shareWords,
  tableCbm,
  tableFreightTons,
  tableKg,
  sinceLinkedWords,
  specialCargoOf,
} from "../_lib/boxUtilization";
import { countedText } from "../_lib/agentCargo";

interface BoxUtilizationTabProps {
  sailing: { id: string; stage?: string | null };
  /** Its service; null while it is not read. */
  service: { id: string; coordinatorIds?: string[]; handlingAgentId: string | null } | null;
  /** The service is closed: nothing goes in the box any more. */
  serviceClosed: boolean;
  /** Opens the Linked shipments tab, where shipments are put in the box and taken out. */
  onOpenShipments: () => void;
}

// A sailing's Box utilization (Council Outlay 12): how full its box is by volume and by weight,
// from the cargo of its linked shipments. The fuller meter says how full the box is. A total with
// gaps says so, a box over its limit is shown and never refused, and the shipments stand below,
// the biggest share first: the ones to look at when the box is over.
export function BoxUtilizationTab({ sailing, service, serviceClosed, onOpenShipments }: BoxUtilizationTabProps) {
  const sailingId = sailing.id;
  const { box, isLoading, isError, refetch } = useSailingUtilization(sailingId);
  // Managers also see where the sailing breaks even: only they may read its earnings.
  const { user } = useAuth();
  const { earnings } = useSailingEarnings(sailingId, canManageServices(user?.role));
  const breakEvenOfLoaded = earnings?.moneyKnown ? earnings.breakEven?.ofLoaded : null;

  if (!box) {
    if (isLoading) {
      return (
        <div className="flex justify-center p-20">
          <Spin size="large" />
        </div>
      );
    }
    return (
      <div className={`${CARD} flex flex-col items-center gap-3 px-5 py-8 text-center`} role="alert">
        <p className="m-0 text-[13px] text-slate-700">{isError ? "The box's fill could not be worked out." : "No figures for this sailing."}</p>
        <button type="button" className={BTN} onClick={() => void refetch()}>
          Try again
        </button>
      </div>
    );
  }

  const { capacity, totals } = box;
  const missing = missingNote(box);
  const overPlanner = plannerLimitNote(box);
  const linked = box.rows.length;
  const special = specialCargoOf(box);

  return (
    <div className="flex flex-col gap-4">
      {missing && (
        <p className="m-0 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="status">
          <WarningOutlined className="mt-0.5" aria-hidden />
          <span>{missing} The shipments are marked in the list below.</span>
        </p>
      )}

      {overPlanner && (
        <p className="m-0 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="status">
          <WarningOutlined className="mt-0.5" aria-hidden />
          <span>{overPlanner}</span>
        </p>
      )}

      {capacity ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {box.volume ? <Meter kind="volume" meter={box.volume} capacity={capacity} breakEvenOfLoaded={breakEvenOfLoaded} pooled={pooledWords(box)} /> : <NoMeter kind="volume" total={`${tableCbm(totals.volumeCbm)} cbm`} reason={noVolumeWords(box.containerType)} />}
          {box.weight && <Meter kind="weight" meter={box.weight} capacity={capacity} breakEvenOfLoaded={breakEvenOfLoaded} pooled={pooledWords(box)} />}
        </div>
      ) : (
        <p className={`${CARD} m-0 px-5 py-4 text-[13px] text-slate-700`} role="status">
          No capacity is known for a {box.containerType}: the totals are shown without a percentage.
        </p>
      )}

      {box.perContainer && <ContainerMeters per={box.perContainer} />}
      <RestsComing rests={box.restsComing} serviceId={service?.id ?? null} />

      <div className={KPI_GRID_CLASS}>
        <KpiTile label="Box is" value={fullWords(box)} tone={box.fullPct !== null && box.fullPct > 100 ? "red" : undefined} size="text" />
        <KpiTile label="Limited by" value={box.limitedBy === "volume" ? "Volume" : box.limitedBy === "weight" ? "Weight" : "—"} size="text" hint={box.limitedBy ? "the fuller of the two" : undefined} />
        <KpiTile
          label="Shipments"
          value={totals.shipments}
          hint={leftOutWords(box) || "open Linked shipments"}
          onClick={onOpenShipments}
        />
        <KpiTile label="Colli" value={totals.colli.toLocaleString("en-US")} />
        <KpiTile label="W/M" value={tableFreightTons(totals.freightTons)} hint="added shipment by shipment" />
        <KpiTile
          label="Figures missing"
          value={box.missing.weight + box.missing.volume}
          tone={missing ? "amber" : undefined}
          hint={missing ? `${box.missing.weight} weight · ${box.missing.volume} volume` : "none"}
        />
      </div>

      {/* Dangerous and special cargo (Council Outlay 14, A11): what the stuffing and the co-loader must know of, in one place. */}
      {special && (
        <SectionCard title="Dangerous and special cargo" extra={special.dangerous.length > 0 ? <CountChip count={special.dangerous.length} /> : undefined}>
          <div className="flex flex-col gap-2.5">
            {special.mixedClasses && (
              <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
                Classes {special.classes.join(" and ")} share this box: check the segregation with the co-loader before it is stuffed.
              </p>
            )}
            {special.dangerous.length > 0 && (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {special.dangerous.map((d) => (
                  <li key={d.shipmentId} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                    <Link href={`/shipments/${d.shipmentId}`} className={`${REF} ${LINK} font-semibold`}>
                      {d.jobNumber || "(no number yet)"}
                    </Link>
                    {d.customer && <span className="text-slate-600">{d.customer}</span>}
                    <span className="flex flex-wrap gap-1">
                      {d.adr.length > 0 ? (
                        d.adr.map((a) => (
                          <Pill key={a} tone="amber">
                            {a}
                          </Pill>
                        ))
                      ) : (
                        <Pill tone="red" className="!whitespace-normal">Dangerous: no UN number or class on its cargo lines</Pill>
                      )}
                      {d.unnamed && d.adr.length > 0 && <Pill tone="red">UN number or class missing</Pill>}
                      {d.papers && <Pill tone="amber" className="!whitespace-normal">{d.papers}</Pill>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className={`${HINT} m-0`}>
              {[
                special.dangerous.length > 0 ? `${special.dangerous.length} with dangerous goods` : "No dangerous goods",
                `${special.notStackable} not stackable`,
                `${special.outOfGauge} out of gauge`,
                `${special.temperatureControlled} temperature controlled`,
              ].join(" · ")}
              . The app names them; it does not check segregation.{special.unnamed > 0 ? " Without a UN number and class, only a manager closes the sailing for cargo, with the reason." : ""}
            </p>
          </div>
        </SectionCard>
      )}

      <SectionCard title="Shipments in the box" bodyClassName="p-0" extra={box.totals.shipments > 0 ? <CountChip count={box.totals.shipments} /> : undefined}>
        {linked === 0 ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <p className={`${EMPTY_STATE} m-0 !py-0`}>No shipments linked yet.</p>
            <button type="button" className={BTN} onClick={onOpenShipments}>
              Open Linked shipments
            </button>
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={`${TH} !pl-4`}>Shipment</th>
                  <th className={`${TH} max-sm:hidden`}>Customer</th>
                  <th className={`${TH} !text-right max-sm:hidden`}>Colli</th>
                  <th className={`${TH} !text-right`}>Weight (kg)</th>
                  <th className={`${TH} !text-right`}>Volume (cbm)</th>
                  <th className={`${TH} !text-right max-md:hidden`}>W/M</th>
                  <th className={TH}>Share of the box</th>
                  <th className={`${TH} !pr-4 max-sm:hidden`}>Notes</th>
                </tr>
              </thead>
              <tbody>
                {box.rows.map((row) => {
                  const notes = rowNotes(row);
                  // A row not counted (cancelled or Short-shipped) is grey: set on its cells, as TD's own text colour would win over the row's.
                  return (
                    <tr key={row.shipmentId} className={isAboard(row) ? "" : "[&>td]:!text-slate-400"}>
                      <td className={`${TD} !pl-4`}>
                        <Link href={`/shipments/${row.shipmentId}`} className={`${REF} ${LINK} font-semibold`}>
                          {row.jobNumber || "(no number yet)"}
                        </Link>
                        {row.declared && (
                          <span className="block text-[11px] text-slate-500" role="note">
                            {countedText(row.declared)}
                          </span>
                        )}
                        {/* What its cargo changed by since it was linked (Council Outlay 14, C4). */}
                        {sinceLinkedWords(row.sinceLinked) && (
                          <span className={`block text-[11px] font-medium ${row.sinceLinked!.weightKg > 0 || row.sinceLinked!.volumeCbm > 0 ? "text-amber-700" : "text-slate-500"}`} role="note">
                            {sinceLinkedWords(row.sinceLinked)}
                          </span>
                        )}
                      </td>
                      <td className={`${TD} max-sm:hidden`}>{row.customer || EMPTY_CELL}</td>
                      <td className={`${TD} text-right tabular-nums max-sm:hidden`}>{row.colli > 0 ? row.colli.toLocaleString("en-US") : EMPTY_CELL}</td>
                      {/* A missing figure is a dash - one missing in part, what is counted; the note beside it says it is missing, not zero. */}
                      <td className={`${TD} text-right tabular-nums`}>{row.weightKg > 0 ? tableKg(row.weightKg) : EMPTY_CELL}</td>
                      <td className={`${TD} text-right tabular-nums`}>{row.volumeCbm > 0 ? tableCbm(row.volumeCbm) : EMPTY_CELL}</td>
                      <td className={`${TD} text-right tabular-nums max-md:hidden`}>{row.freightTons > 0 ? tableFreightTons(row.freightTons) : EMPTY_CELL}</td>
                      <td className={TD}>{(isAboard(row) && shareWords(row)) || EMPTY_CELL}</td>
                      <td className={`${TD} !pr-4 max-sm:hidden`}>
                        <span className="flex flex-wrap gap-1">
                          {notes.map((note) => (
                            <Pill key={note.text} tone={note.tone}>
                              {note.text}
                            </Pill>
                          ))}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className={`${TD_TOTAL} !pl-4`}>Total</td>
                  <td className={`${TD_TOTAL} max-sm:hidden`}>
                    {totals.shipments} {totals.shipments === 1 ? "shipment" : "shipments"}
                  </td>
                  <td className={`${TD_TOTAL} text-right tabular-nums max-sm:hidden`}>{totals.colli.toLocaleString("en-US")}</td>
                  <td className={`${TD_TOTAL} text-right tabular-nums`}>{tableKg(totals.weightKg)}</td>
                  <td className={`${TD_TOTAL} text-right tabular-nums`}>{tableCbm(totals.volumeCbm)}</td>
                  <td className={`${TD_TOTAL} text-right tabular-nums max-md:hidden`}>{tableFreightTons(totals.freightTons)}</td>
                  <td className={TD_TOTAL} />
                  <td className={`${TD_TOTAL} !pr-4 max-sm:hidden`} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </SectionCard>

      <AgentBookingsCard sailing={sailing} coordinatorIds={service?.coordinatorIds ?? []} serviceClosed={serviceClosed} />
      {service?.handlingAgentId && <AgentChangesCard serviceId={service.id} sailingId={sailingId} />}
      {service?.handlingAgentId && <AgentChargesCard serviceId={service.id} sailingId={sailingId} />}
      {service?.handlingAgentId && <AgentPapersCard serviceId={service.id} sailingId={sailingId} />}

      {/* "Plan this box" (Council Outlay 14, C1): the sum above is no stowage check; the Loading Planner is, with every shipment's cargo lines. */}
      <LoadingPlansCard kind="sailing" id={sailingId} newPlanKey={sailingId} title="Loading plans of this box" newLabel="Plan this box" jobWord={box.totals.shipments > 0 ? "sailing's shipments" : "sailing"} startsEmpty={box.totals.shipments === 0} />

      <p className={`${HINT} m-0`}>
        The figures are each shipment&apos;s own: its cargo lines, or its typed totals where it has none. This is a sum, not a stowage check: cargo that cannot be stacked or is long
        fills a box sooner than its cbm says.{planningWords(capacity) && ` ${planningWords(capacity)}`}
        {inlandWords(capacity) && ` ${inlandWords(capacity)}`}
      </p>
    </div>
  );
}
