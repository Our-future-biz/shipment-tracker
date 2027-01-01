"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Button, Spin } from "antd";
import { WarningOutlined } from "@ant-design/icons";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { KPI_GRID_CLASS, KpiTile, profitTone } from "@/components/KpiTile";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useSailingBoxCostChanges, useSailingCostsChecked, useSailingEarnings, useSailingUtilization } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { formatDate, businessDateTime } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { boxCurrency, boxPerWmOf, earnedPerWm, sellRestOf, sellRestWords } from "../_lib/sellRest";
import { WhatIfCard } from "./WhatIfCard";
import { useMessages } from "@/lib/toast";
import { BTN, BTN_PRIMARY, CARD, EMPTY_STATE, HINT, LINK, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import type { EarningsHeading } from "../_lib/earningsSheet";
import { tableFreightTons } from "../_lib/boxUtilization";
import {
  floorWords,
  invoicedProfit,
  departureMovedSinceCosts,
  BOX_COST_LABEL,
  amountWords,
  boxCostWords,
  boxRateWords,
  breakEvenWords,
  unpricedShipments,
  unvaluedShipments,
  unsoldWords,
  changeWords,
  checksSummary,
  earningsChecks,
  earningsNotes,
  invoicedHint,
  lead,
  marginWords,
  profitRemarks,
  sailingProfitOf,
  type BoxCostKind,
  type EarningsAmount,
  type EarningsCheck,
  type EarningsNote,
  type SailingBoxCosts,
} from "../_lib/earnings";
import { BoxCostsModal } from "./BoxCostsModal";
import { EarningsDownloads } from "./EarningsDownloads";

/** An amount in a table cell: EUR, with CZK underneath; a dash when the shipment's money is not known. */
function Amount({ amount, known = true, negativeRed = false }: { amount: EarningsAmount; known?: boolean; negativeRed?: boolean }) {
  if (!known) return <>{EMPTY_CELL}</>;
  const words = amountWords(amount);
  return (
    <span className="flex flex-col items-end leading-tight whitespace-nowrap">
      <span className={negativeRed && lead(amount) < 0 ? "text-red-600" : undefined}>{words.main}</span>
      {words.under && <span className="text-[11px] font-normal text-slate-500">{words.under}</span>}
    </span>
  );
}

/**
 * The record of the box costs' changes: who, when, the old figure and the new. Read with the tab,
 * so a departure date moved after the costs were set is said without opening the record (Owl
 * Council 2, L5): anyone moves the date, and the costs are valued at its day's rates.
 */
function BoxCostChanges({ sailingId, several }: { sailingId: string; several: boolean }) {
  const [open, setOpen] = useState(false);
  const { changes, isLoading, isError, error } = useSailingBoxCostChanges(sailingId, true);
  const moved = departureMovedSinceCosts(changes);
  const checked = useSailingCostsChecked(sailingId);
  const message = useMessages();
  // For the date the note names: one moved again meanwhile is refused, and the note is read again.
  const confirmChecked = async (departureDate: string | null) => {
    try {
      await checked.mutateAsync({ departureDate });
      message.success("Box costs checked: they stay as they are");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  return (
    <div className="border-t border-slate-100 px-4 py-3">
      {/* Not read, nothing is known of a moved date: said, never left out as if it had not moved. */}
      {isError && !moved && (
        <p className="m-0 mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="alert">
          Whether the departure date was moved after the box costs were set could not be read - {apiErrorMessage(error)}. Check the costs against the departure date.
        </p>
      )}
      {moved && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
          <span className="min-w-0 flex-1 basis-72">
          The departure date was moved{moved.by ? ` by ${moved.by}` : ""} on {businessDateTime(moved.at)}, after the box costs were set: {moved.from ? formatDate(moved.from) : "none"} → {moved.to ? formatDate(moved.to) : "none"}. The costs are valued at the new day&apos;s rates: change them, or say they are checked and stay as they are.
          </span>
          <Button size="small" loading={checked.isPending} onClick={() => void confirmChecked(moved.to || null)}>
            Costs checked
          </Button>
        </div>
      )}
      <button type="button" className={`${LINK} cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Hide the record of changes" : "Show the record of changes"}
      </button>
      {open &&
        (isLoading ? (
          <p className={`${HINT} m-0 mt-2`}>Loading…</p>
        ) : isError ? (
          <p className="m-0 mt-2 text-[13px] text-red-600" role="alert">
            The record of changes could not be read - {apiErrorMessage(error)}.
          </p>
        ) : changes.length === 0 ? (
          <p className={`${HINT} m-0 mt-2`}>No changes yet.</p>
        ) : (
          <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0 text-[13px] text-slate-700">
            {changes.map((c) => (
              <li key={c.id}>
                <span className="text-slate-500 tabular-nums">{businessDateTime(c.changedAt)}</span> · {c.changedByName || "Unknown user"} · {changeWords(c, several, formatDate)}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

/**
 * The costs of the sailing's boxes: each container's Origin Costs, Ocean Freight and Destination
 * Costs one under the other, its total, and the total of the sailing. "Set costs" opens a
 * container's dialog.
 */
function BoxCosts({
  sailingId,
  containerType,
  box,
  closed,
  hasLeft,
  unconfirmed,
}: {
  sailingId: string;
  containerType: string;
  box: SailingBoxCosts;
  closed: boolean;
  hasLeft: boolean;
  /** The costs that are still the service's defaults, nobody has confirmed (Test Council S2-05). */
  unconfirmed: { containerNo: number; kind: BoxCostKind }[];
}) {
  // The rate sentence is what makes a profit provisional: amber while it is.
  const provisional = box.set && box.rateProvisional && box.containers.some((c) => c.lines.some((l) => l.amount !== null && l.currency !== "CZK"));
  const [editing, setEditing] = useState<number | null>(null);
  const several = box.containers.length > 1;
  const rate = boxRateWords(box, formatDate, closed);
  const edited = box.containers.find((c) => c.containerNo === editing) ?? null;
  // The main action while this container has no costs; a plain "Change costs" once it has.
  const setButton = (c: SailingBoxCosts["containers"][number]) => {
    const priced = c.lines.some((l) => l.amount !== null);
    return (
      <button
        type="button"
        className={priced ? BTN : BTN_PRIMARY}
        onClick={() => setEditing(c.containerNo)}
        aria-label={several ? `Set the costs of container ${c.containerNo}` : "Set the costs of the container"}
      >
        {priced ? "Change costs" : "Set box costs"}
      </button>
    );
  };
  const isDefault = (containerNo: number, kind: BoxCostKind) => unconfirmed.some((u) => u.containerNo === containerNo && u.kind === kind);
  return (
    <SectionCard title="Box costs" bodyClassName="p-0" extra={<span className={HINT}>estimates, per container</span>}>
      {/* Nothing set yet: say what to do, so a first-time user is led to it. */}
      {!box.set && (
        <p className="m-0 border-b border-slate-100 px-4 py-3 text-[13px] text-slate-700">
          No box costs yet. Type the estimated Origin Costs, Ocean Freight and Destination Costs of {several ? "each container" : "the container"} to see the sailing&apos;s profit.
        </p>
      )}
      {/* The columns follow the card's own width, not the window's: beside the menu the card is much narrower (CO31-2022). */}
      <div className="@container relative overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {several && <th className={`${TH} !pl-4 @max-lg:hidden`}>Container</th>}
              <th className={`${TH} ${several ? "@max-lg:!pl-4" : "!pl-4"}`}>Cost</th>
              <th className={`${TH} !text-right @max-lg:!pr-4`}>Amount</th>
              <th className={`${TH} !text-right @max-lg:hidden`}>Value</th>
              <th className={`${TH} @max-2xl:hidden`}>Note</th>
              <th className={`${TH} !pr-4 @max-lg:hidden`} />
            </tr>
          </thead>
          {box.containers.map((c) => (
            <tbody key={c.containerNo}>
              {/* In a narrow card the container and its button stand on a line of their own above its costs. */}
              <tr className="@lg:hidden">
                <td className={`${TD} !px-4`} colSpan={2}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {containerType}
                      {several && ` no. ${c.containerNo}`}
                      {several && box.set && <span className="ml-2 text-[12px] font-normal text-slate-500 tabular-nums">{amountWords(c.total).main}</span>}
                    </span>
                    {setButton(c)}
                  </span>
                </td>
              </tr>
              {c.lines.map((line, i) => (
                <tr key={line.kind}>
                  {several && i === 0 && (
                    <td className={`${TD} !pl-4 align-top font-semibold @max-lg:hidden`} rowSpan={c.lines.length}>
                      {containerType} no. {c.containerNo}
                      <div className="mt-0.5 text-[12px] font-normal text-slate-500 tabular-nums">{box.set ? amountWords(c.total).main : ""}</div>
                    </td>
                  )}
                  <td className={`${TD} ${several ? "@max-lg:!pl-4" : "!pl-4"}`}>
                    {BOX_COST_LABEL[line.kind]}
                    {isDefault(c.containerNo, line.kind) && (
                      <span className="ml-1.5">
                        <Pill tone="slate" title="The service's default: nobody has confirmed it for this sailing.">
                          default
                        </Pill>
                      </span>
                    )}
                  </td>
                  <td className={`${TD} text-right tabular-nums whitespace-nowrap @max-lg:!pr-4 ${line.amount === null ? "!text-slate-400" : ""}`}>{boxCostWords(line.amount, line.currency)}</td>
                  <td className={`${TD} text-right tabular-nums whitespace-nowrap @max-lg:hidden`}>
                    {line.amount === null ? EMPTY_CELL : line.czk === null ? <Pill tone="red">No rate</Pill> : amountWords({ czk: line.czk, eur: box.eurRate ? line.czk / box.eurRate : null }).main}
                  </td>
                  <td className={`${TD} @max-2xl:hidden`}>{line.note || EMPTY_CELL}</td>
                  {i === 0 && (
                    <td className={`${TD} !pr-4 text-right align-top @max-lg:hidden`} rowSpan={c.lines.length}>
                      {setButton(c)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr>
              {several && <td className={`${TD_TOTAL} !pl-4 whitespace-nowrap @max-lg:hidden`}>Total box costs</td>}
              <td className={`${TD_TOTAL} ${several ? "@max-lg:!pl-4" : "!pl-4"}`}>
                <span className={several ? "@lg:hidden" : undefined}>Total box costs</span>
              </td>
              {/* In a narrow card the Value column is hidden: the total stands under Amount, so the footer is as wide as the body. */}
              <td className={`${TD_TOTAL} !pr-4 text-right tabular-nums @lg:hidden`}>{box.set ? <Amount amount={box.total} /> : <span className="font-normal text-slate-500">Not set</span>}</td>
              <td className={`${TD_TOTAL} text-right tabular-nums @max-lg:hidden`} colSpan={2}>
                {box.set ? <Amount amount={box.total} /> : <span className="font-normal text-slate-500">Not set</span>}
              </td>
              <td className={`${TD_TOTAL} @max-2xl:hidden`} />
              <td className={`${TD_TOTAL} !pr-4 @max-lg:hidden`} />
            </tr>
          </tfoot>
        </table>
      </div>
      {rate && <p className={`m-0 border-t border-slate-100 px-4 py-3 ${provisional ? "text-[13px] text-amber-700" : HINT}`}>{rate}</p>}
      <BoxCostChanges sailingId={sailingId} several={several} />
      {edited && (
        <BoxCostsModal
          key={edited.containerNo}
          open
          onClose={() => setEditing(null)}
          sailingId={sailingId}
          container={edited}
          containerType={containerType}
          several={several}
          unconfirmed={unconfirmed.filter((u) => u.containerNo === edited.containerNo).map((u) => u.kind)}
          hasLeft={hasLeft}
        />
      )}
    </SectionCard>
  );
}

/** A row's marks: a few words each, the whole sentence on hover. */
function Notes({ notes }: { notes: EarningsNote[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {notes.map((note) => (
        <Pill key={note.text} tone={note.tone} title={note.title}>
          {note.text}
        </Pill>
      ))}
    </span>
  );
}

/**
 * What to know about the figures, folded into one line under the tiles (Council Review 7, K17):
 * amber when something makes a total wrong, grey when there are only notes on how things were
 * counted. Opened, the two kinds stand apart.
 */
function Checks({ checks }: { checks: EarningsCheck[] }) {
  const [open, setOpen] = useState(false);
  const summary = checksSummary(checks);
  if (!summary) return null;
  const wrong = checks.filter((c) => c.wrong);
  const notes = checks.filter((c) => !c.wrong);
  const grave = wrong.length > 0;
  return (
    <div className={`rounded-xl border px-4 py-3 text-[13px] ${grave ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-600"}`} role="status">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {grave && <WarningOutlined aria-hidden />}
        <span className="font-medium">{summary}</span>
        <button type="button" className={`${LINK} cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {wrong.length > 0 && (
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
              {wrong.map((c) => (
                <li key={c.text}>{c.text}</li>
              ))}
            </ul>
          )}
          {notes.length > 0 && (
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-slate-600">
              {notes.map((c) => (
                <li key={c.text}>{c.text}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

interface EarningsTabProps {
  sailingId: string;
  /** What a download is headed by: the service, the sailing and its dates. */
  heading: EarningsHeading;
  /** "40' HC": what the sailing's containers are, for the box costs. */
  containerType: string;
  /** The service is closed: box costs may still be corrected, the departure date not until it is reopened. */
  closed: boolean;
  /** The sailing has left: a box cost changed now says why. */
  hasLeft: boolean;
  /** Opens the Linked shipments tab, where shipments are put in the box and taken out. */
  onOpenShipments: () => void;
}

// A sailing's Earnings (Council Outlay 13), for managers and admins: what its linked shipments sell
// for and what they cost of their own, each from its Costs Breakdown - selling lines ticked "Invoice",
// inland delivery and other buying lines. The costs of the box itself (Origin Costs, Ocean Freight,
// Destination Costs) are estimates managers set per container; they are added up and shared over
// the loaded shipments by W/M, which gives each shipment's profit and the sailing's.
// The answer stands first (Council Review 7, K17): the tiles in the order of the sum, with what is
// earned before the box costs and the profit as two fixed figures; then one line of things to
// check, break-even, the box costs, and the shipments, the one that earns least first.
export function EarningsTab({ sailingId, heading, containerType, closed, hasLeft, onOpenShipments }: EarningsTabProps) {
  const { earnings, isLoading, isError, isFetching, refetch, readAt } = useSailingEarnings(sailingId);
  // The box's room, for what the free space must earn (Council Outlay 14, B1) and "What if I add this" (B3).
  const { box, isError: boxFailed } = useSailingUtilization(sailingId);
  const boxCard = useRef<HTMLDivElement>(null);

  if (!earnings) {
    if (isLoading) {
      return (
        <div className="flex justify-center p-20">
          <Spin size="large" />
        </div>
      );
    }
    return (
      <div className={`${CARD} flex flex-col items-center gap-3 px-5 py-8 text-center`} role="alert">
        <p className="m-0 text-[13px] text-slate-700">{isError ? "The earnings could not be loaded." : "Nothing to show for this sailing yet."}</p>
        <button type="button" className={BTN} onClick={() => void refetch()}>
          Try again
        </button>
      </div>
    );
  }

  const { totals } = earnings;
  const linked = earnings.rows.length;
  const known = earnings.moneyKnown;
  // With no shipment linked there is no figure to show: a dash, not 0.00.
  const tile = (a: EarningsAmount) => (!known ? "Not known" : linked === 0 ? "—" : amountWords(a).main);
  const under = (a: EarningsAmount) => (known && linked > 0 ? amountWords(a).under : null);
  const boxSet = earnings.boxCosts.set;
  const sellRest = known ? sellRestOf(earnings, box) : null;
  // The one currency the per-W/M figures, "Sell the rest at" and "What if I add this" are set against each other in: never CZK beside EUR.
  const perWmCurrency = boxCurrency(totals);
  const perWmWords = (v: { value: number; currency: string }) => fmtMoney(v.value, v.currency, true);
  // What the box costs for each W/M loaded: the bar a shipment's own earning per W/M is read against.
  const boxPerWm = known ? boxPerWmOf(totals) : null;
  const totalPerWm = known && totals.freightTons > 0 ? earnedPerWm({ counted: true, moneyKnown: true, freightTons: totals.freightTons, beforeBox: totals.beforeBox }, perWmCurrency) : null;
  const floor = floorWords(earnings);
  const unpriced = unpricedShipments(earnings);
  const unvalued = unvaluedShipments(earnings);
  // What makes the profit less than final, said on its tile (Council Review 7, K7 and K8).
  const remarks = known && boxSet ? profitRemarks(sailingProfitOf(sailingId, earnings)) : [];
  // Nothing loaded, or only cancelled or Short-shipped shipments: the box costs alone are no loss yet (CO31-2020, CO31-2057).
  const empty = totals.shipments === 0;
  const profit = known && !empty ? totals.profit : null;
  const atInvoiced = invoicedProfit(earnings);
  const margin = known && totals.marginPct !== null ? `margin ${marginWords(totals.marginPct)}` : null;

  return (
    <div className="flex flex-col gap-4">
      {/* A refresh that failed: the figures below are the last ones read, and that is said. */}
      {isError && !isFetching && (
        <p className="m-0 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700" role="alert">
          <span>The earnings could not be refreshed: the figures below may be out of date.</span>
          <button type="button" className={BTN} onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      )}

      {linked > 0 && <EarningsDownloads earnings={earnings} heading={heading} readAt={new Date(readAt).toISOString()} />}

      <div className={KPI_GRID_CLASS}>
        <KpiTile label="Revenue" value={tile(totals.selling)} size="text" hint={known && linked > 0 ? invoicedHint(earnings) : undefined} />
        <KpiTile label="Inland delivery" value={tile(totals.inland)} size="text" hint={under(totals.inland) ?? undefined} />
        <KpiTile label="Other costs" value={tile(totals.other)} size="text" hint={under(totals.other) ?? undefined} />
        <KpiTile
          label="Earned before box costs"
          wrapLabel
          value={tile(totals.beforeBox)}
          size="text"
          tone={known && lead(totals.beforeBox) < 0 ? "red" : undefined}
          hint={known && !earnings.complete ? "incomplete" : (under(totals.beforeBox) ?? undefined)}
          hintTone={known && !earnings.complete ? "amber" : undefined}
        />
        <KpiTile
          label="Box costs"
          value={totals.boxCosts ? amountWords(totals.boxCosts).main : "Not set"}
          size="text"
          hint={totals.boxCosts ? (amountWords(totals.boxCosts).under ?? undefined) : "set them to see the profit"}
          onClick={() => boxCard.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
        />
        <KpiTile
          label="Profit"
          value={!known ? "Not known" : profit ? amountWords(profit).main : "—"}
          size="text"
          tone={profit ? profitTone(lead(profit)) : undefined}
          hint={profit ? [amountWords(profit).under, margin, ...remarks].filter(Boolean).join(" · ") || undefined : known ? (boxSet && empty ? "nothing loaded yet" : "once box costs are set") : undefined}
          hintTone={profit && remarks.length > 0 ? "amber" : undefined}
        />
      </div>

      {/* The same profit once the invoices of the box are counted (Council Outlay 19, F4): beside the estimate's, never in its place. */}
      {atInvoiced && (
        <section className={`${CARD} flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3 text-[13px] text-slate-700`} aria-label="Profit at invoiced costs">
          <span className="font-medium text-slate-900">Profit at invoiced costs</span>
          <span className={`text-[15px] font-semibold tabular-nums ${atInvoiced.loss ? "text-red-600" : "text-slate-900"}`}>{atInvoiced.main}</span>
          <span className="text-slate-500">{atInvoiced.note}</span>
          {atInvoiced.final && <span className={`${HINT} basis-full`}>The box costs are all in: this is the figure the service&apos;s trend and months count.</span>}
        </section>
      )}

      <Checks checks={earningsChecks(earnings)} />
      {/* The service's minimum earning per W/M (Council Outlay 14, B4): how the shipments stand against it. A mark only. */}
      {floor && (
        <p className={`m-0 text-[13px] ${(earnings.belowFloor ?? 0) > 0 ? "font-medium text-amber-700" : "text-slate-500"}`} role="status">
          {floor}
        </p>
      )}

      {known && (breakEvenWords(earnings) || unsoldWords(earnings) || unpriced.length > 0 || unvalued.length > 0) && (
        <section className={`${CARD} flex flex-col gap-1.5 px-5 py-4 text-[13px] text-slate-700`} aria-label="Break-even and unused space">
          {/* Not worked out while a loaded shipment is not priced: these are the ones to open and price. */}
          {unpriced.length > 0 && (
            <p className="m-0 font-medium text-slate-900">
              Break-even is shown once every loaded shipment is priced. Still to price:{" "}
              {unpriced.map((s, i) => (
                <span key={s.shipmentId}>
                  {i > 0 && ", "}
                  <Link href={`/shipments/${s.shipmentId}?tab=costs`} className={`${REF} ${LINK}`}>
                    {s.jobNumber || "(no number yet)"}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
          {/* Nor while an amount has no exchange rate: it would count as nothing earned (CO31-2120). */}
          {unvalued.length > 0 && (
            <p className="m-0 font-medium text-slate-900">
              Break-even is shown once every amount has an exchange rate. An amount has none on:{" "}
              {unvalued.map((s, i) => (
                <span key={s.shipmentId}>
                  {i > 0 && ", "}
                  <Link href={`/shipments/${s.shipmentId}?tab=costs`} className={`${REF} ${LINK}`}>
                    {s.jobNumber || "(no number yet)"}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
          {breakEvenWords(earnings) && <p className={`m-0 font-medium ${earnings.breakEven && !earnings.breakEven.reached ? "text-red-600" : "text-slate-900"}`}>{breakEvenWords(earnings)}</p>}
          {unsoldWords(earnings) && <p className="m-0">{unsoldWords(earnings)}</p>}
          {earnings.breakEven && <p className={`${HINT} m-0`}>Worked out from what the loaded shipments earn per W/M today. Shown as a dashed green line on Box utilization.</p>}
          {/* What the free space must earn (B1): the break-even turned into a rate to sell at. */}
          {sellRest && (
            <div className="mt-1.5 border-t border-slate-100 pt-2.5" role="status" aria-label="Sell the rest at">
              <p className="m-0 mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Sell the rest at</p>
              {sellRestWords(sellRest).map((line, i) => (
                <p key={line} className={`m-0 ${i === 0 ? "font-medium text-slate-900" : ""}`}>
                  {line}
                </p>
              ))}
              <p className={`${HINT} m-0 mt-1`}>An estimate: it assumes the rest is cargo like today&apos;s, with costs of its own in the same proportion. &quot;Before the box&quot; is selling less its inland delivery and other costs.</p>
            </div>
          )}
        </section>
      )}

      <div ref={boxCard}>
        <BoxCosts sailingId={sailingId} containerType={containerType} box={earnings.boxCosts} closed={closed} hasLeft={hasLeft} unconfirmed={earnings.unconfirmedLines ?? []} />
      </div>

      <SectionCard title="Earnings by shipment" bodyClassName="p-0" extra={linked > 0 ? <CountChip count={linked} /> : undefined}>
        {linked === 0 ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <p className={`${EMPTY_STATE} m-0 !py-0`}>No shipments linked yet.</p>
            <button type="button" className={BTN} onClick={onOpenShipments}>
              Open Linked shipments
            </button>
          </div>
        ) : (
          <div className="@container relative overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={`${TH} !pl-4`}>Shipment</th>
                  <th className={`${TH} @max-3xl:hidden`}>Customer</th>
                  <th className={`${TH} !text-right @max-5xl:hidden`}>W/M</th>
                  <th className={`${TH} !text-right @max-sm:hidden`}>Revenue</th>
                  <th className={`${TH} !text-right @max-2xl:hidden`}>Inland delivery</th>
                  <th className={`${TH} !text-right @max-2xl:hidden`}>Other costs</th>
                  <th className={`${TH} !text-right ${boxSet ? "@max-6xl:hidden" : "@max-2xl:!pr-4"}`}>Earned before box</th>
                  <th className={`${TH} !text-right @max-7xl:hidden`} title={`What the shipment earns before the box, for each W/M it takes, in ${perWmCurrency}`}>
                    Earned / W/M
                  </th>
                  {boxSet && <th className={`${TH} !text-right @max-4xl:hidden`}>Box cost share</th>}
                  {boxSet && <th className={`${TH} !text-right @max-2xl:!pr-4`}>Profit</th>}
                  <th className={`${TH} !pr-4 @max-2xl:hidden`}>Notes</th>
                </tr>
              </thead>
              <tbody>
                {earnings.rows.map((row) => {
                  const notes = earningsNotes(row);
                  const rowPerWm = earnedPerWm(row, perWmCurrency);
                  return (
                    <tr key={row.shipmentId} className={row.counted && !row.leftBehind ? "" : "[&>td]:!text-slate-400"}>
                      <td className={`${TD} !pl-4`}>
                        {/* Its Costs tab: where every figure of the row comes from. */}
                        <Link href={`/shipments/${row.shipmentId}?tab=costs`} className={`${REF} ${LINK} font-semibold`}>
                          {row.jobNumber || "(no number yet)"}
                        </Link>
                        {/* In the narrowest card the Revenue column is hidden: it stands under the job number. */}
                        {row.moneyKnown && <span className="block text-[11px] text-slate-500 tabular-nums @sm:hidden">Revenue {amountWords(row.selling).main}</span>}
                        {/* In a narrow card the Notes column is hidden: the marks stand under the job number instead. */}
                        {notes.length > 0 && (
                          <div className="mt-1 @2xl:hidden">
                            <Notes notes={notes} />
                          </div>
                        )}
                      </td>
                      <td className={`${TD} @max-3xl:hidden`}>{row.customer || EMPTY_CELL}</td>
                      <td className={`${TD} text-right tabular-nums @max-5xl:hidden`}>{row.freightTons > 0 ? tableFreightTons(row.freightTons) : EMPTY_CELL}</td>
                      <td className={`${TD} text-right tabular-nums @max-sm:hidden`}>
                        <Amount amount={row.selling} known={row.moneyKnown} />
                      </td>
                      <td className={`${TD} text-right tabular-nums @max-2xl:hidden`}>
                        <Amount amount={row.inland} known={row.moneyKnown} />
                      </td>
                      <td className={`${TD} text-right tabular-nums @max-2xl:hidden`}>
                        <Amount amount={row.other} known={row.moneyKnown} />
                      </td>
                      <td className={`${TD} text-right tabular-nums ${boxSet ? "@max-6xl:hidden" : "font-semibold @max-2xl:!pr-4"}`}>
                        <Amount amount={row.beforeBox} known={row.moneyKnown} negativeRed={row.counted && !row.leftBehind} />
                      </td>
                      {/* Shipments compared as rates (B2): below the box's cost per W/M, it does not pay its place. */}
                      <td className={`${TD} text-right tabular-nums @max-7xl:hidden ${rowPerWm && boxPerWm && rowPerWm.value < boxPerWm.value ? "!text-red-600" : ""}`}>
                        {rowPerWm ? perWmWords(rowPerWm) : EMPTY_CELL}
                      </td>
                      {boxSet && <td className={`${TD} text-right tabular-nums @max-4xl:hidden`}>{row.boxShare ? <Amount amount={row.boxShare} /> : EMPTY_CELL}</td>}
                      {/* A shipment with no share of the box, a Short-shipped or a cancelled one, has no profit: a dash, never its before-box figure. */}
                      {boxSet && <td className={`${TD} text-right tabular-nums font-semibold @max-2xl:!pr-4`}>{row.profit ? <Amount amount={row.profit} known={row.moneyKnown} negativeRed /> : EMPTY_CELL}</td>}
                      <td className={`${TD} !pr-4 @max-2xl:hidden`}>
                        <Notes notes={notes} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className={`${TD_TOTAL} !pl-4`}>
                    Total
                    {known && <span className="block text-[11px] font-normal text-slate-500 tabular-nums @sm:hidden">Revenue {amountWords(totals.selling).main}</span>}
                  </td>
                  <td className={`${TD_TOTAL} @max-3xl:hidden`}>
                    {totals.shipments} {totals.shipments === 1 ? "shipment" : "shipments"}
                  </td>
                  <td className={`${TD_TOTAL} text-right tabular-nums @max-5xl:hidden`}>{tableFreightTons(totals.freightTons)}</td>
                  <td className={`${TD_TOTAL} text-right tabular-nums @max-sm:hidden`}>
                    <Amount amount={totals.selling} known={known} />
                  </td>
                  <td className={`${TD_TOTAL} text-right tabular-nums @max-2xl:hidden`}>
                    <Amount amount={totals.inland} known={known} />
                  </td>
                  <td className={`${TD_TOTAL} text-right tabular-nums @max-2xl:hidden`}>
                    <Amount amount={totals.other} known={known} />
                  </td>
                  <td className={`${TD_TOTAL} text-right tabular-nums ${boxSet ? "@max-6xl:hidden" : "@max-2xl:!pr-4"}`}>
                    <Amount amount={totals.beforeBox} known={known} negativeRed />
                  </td>
                  <td className={`${TD_TOTAL} text-right tabular-nums @max-7xl:hidden`}>
                    {totalPerWm ? (
                      <span className="inline-flex flex-col items-end leading-tight">
                        <span>{perWmWords(totalPerWm)}</span>
                        {boxPerWm && <span className="text-[11px] font-normal text-slate-500">box {perWmWords(boxPerWm)}</span>}
                      </span>
                    ) : (
                      EMPTY_CELL
                    )}
                  </td>
                  {boxSet && <td className={`${TD_TOTAL} text-right tabular-nums @max-4xl:hidden`}>{totals.boxCosts ? <Amount amount={totals.boxCosts} /> : EMPTY_CELL}</td>}
                  {boxSet && <td className={`${TD_TOTAL} text-right tabular-nums @max-2xl:!pr-4`}>{profit ? <Amount amount={profit} negativeRed /> : EMPTY_CELL}</td>}
                  <td className={`${TD_TOTAL} !pr-4 @max-2xl:hidden`}>{known && !earnings.complete ? <Pill tone="amber">Incomplete</Pill> : null}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {earnings.notCounted > 0 && known && (
          <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-3`}>
            {earnings.notCounted} cancelled {earnings.notCounted === 1 ? "shipment is" : "shipments are"} listed in grey and not counted (revenue {amountWords(earnings.notCountedSelling).main}
            {earnings.notCountedCosts.czk !== 0 ? `, own costs ${amountWords(earnings.notCountedCosts).main}` : ""}).
          </p>
        )}
        {earnings.shortShipped && known && (
          <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-3`}>
            {earnings.shortShipped.shipments} Short-shipped {earnings.shortShipped.shipments === 1 ? "shipment is" : "shipments are"} listed in grey and not counted (revenue {amountWords(earnings.shortShipped.selling).main}
            {earnings.shortShipped.costs.czk !== 0 ? `, own costs ${amountWords(earnings.shortShipped.costs).main}` : ""}).
          </p>
        )}
      </SectionCard>

      {/* A sum for an enquiry (B3): only once the box has costs to share and something is loaded. */}
      {known && boxSet && linked > 0 && totals.profit && <WhatIfCard earnings={earnings} box={box} boxFailed={boxFailed} />}

      <details className={`${HINT} m-0`}>
        <summary className="cursor-pointer font-medium text-slate-600">How these figures are worked out</summary>
        <p className="m-0 mt-2">
          Every figure is the shipment&apos;s own, from its Costs Breakdown: selling lines ticked &quot;Invoice&quot;, and its buying lines - inland delivery (collection, haulage, on-carriage and
          delivery charges) and its other costs, at the real cost once filled in, the estimate until then. Amounts are valued at each shipment&apos;s own ČNB rate. The box costs are estimates
          set on this sailing only: they are added up and shared over the loaded shipments by W/M, to the cent, so a half-empty box shows as a lower profit. Nothing of them is written into a
          shipment&apos;s Costs Breakdown, so this profit differs from Job Profit. Where EUR and CZK disagree, the EUR figure decides profit or loss. Selling copied from a Master Job&apos;s
          share counts in full - the box costs stand for that cost - except selling that passes on an extra the box costs do not include (demurrage, detention, storage, waiting, an
          inspection, customs): that counts by what it earns over the extra&apos;s cost.
        </p>
      </details>
    </div>
  );
}
