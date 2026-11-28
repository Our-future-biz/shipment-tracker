"use client";

import { useState } from "react";
import Link from "next/link";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { useSailingScreening, useSailingScreeningRecord } from "@/hooks/useCoLoadingServices";
import type { interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { RecordScreeningModal } from "../../customers/_components/RecordScreeningModal";
import { SCREENING_RESULT_LABEL, SCREENING_STATE_LABEL, SCREENING_STATE_TONE } from "../../customers/_lib/screening";
import { canManageServices } from "../_lib/services";

type Party = interfaces.ScreenedParty;

// The parties the sailing carries and how each stands in sanctions screening (Owl Council 2, C9): each
// counted shipment's Customer, Shipper and Consignee. One listed party holds the whole shared box, so
// those not screened - and above all one that matched - come first; the screened ones fold away. A
// company is screened on its own page in the Customer Database. A name typed by hand on the shipment
// has no such page: it is screened here, for the sailing's shipments that carry it, and the screening
// is kept with each of them (Test Council S2-Q3). A match follows the name: one recorded on another
// sailing's shipment counts here too, and a Customer Database company of the same name that matched
// is a match of the name (Review money M2) - each says where it comes from. A manager's clear after a
// match is for this sailing's shipments only: the next shipment of the name keeps the match until a
// manager clears it there too (Review 2, R2-M1).
export function SailingScreeningCard({ sailingId }: { sailingId: string }) {
  const { screening, isLoading, isError } = useSailingScreening(sailingId);
  const record = useSailingScreeningRecord(sailingId);
  const { user } = useAuth();
  // The same managers the server lets set a party that matched back to clear (lib/salesPolicy canManageSales).
  const isManager = canManageServices(user?.role);
  const message = useMessages();
  const [showClear, setShowClear] = useState(false);
  const [screeningOf, setScreeningOf] = useState<Party | null>(null);
  if (isLoading) return null;
  if (isError || !screening || !screening.read) {
    // Not read: nothing is known of the Customer Database's companies, which is not "all clear" (Test
    // Council S2-15). A match recorded here for a typed name is known all the same, and is named.
    const known = screening?.parties ?? [];
    return (
      <SectionCard title="Sanctions screening" extra={known.length > 0 ? <Pill tone="red">{known.length === 1 ? "1 matched" : `${known.length} matched`}</Pill> : undefined}>
        <p className="m-0 text-[13px] text-slate-700" role="alert">
          The parties&apos; screening could not be read from the Customer Database: a party that matched there may be in this box. Try again later.
        </p>
        {known.length > 0 && (
          <p className="m-0 mt-1.5 text-[13px] text-red-700">
            Matched all the same, screened as a name typed by hand: {known.map((p) => `${p.name} (${p.jobNumbers.join(", ")})`).join("; ")}.
          </p>
        )}
      </SectionCard>
    );
  }
  if (screening.parties.length === 0) return null;
  const open = screening.parties.filter((p) => p.state !== "clear");
  const clear = screening.parties.filter((p) => p.state === "clear");
  const shown = showClear ? screening.parties : open;

  return (
    <SectionCard
      title="Sanctions screening"
      extra={
        screening.hits > 0 ? (
          <Pill tone="red">{screening.hits === 1 ? "1 matched" : `${screening.hits} matched`}</Pill>
        ) : screening.unscreened > 0 ? (
          <Pill tone="amber">{screening.unscreened === 1 ? "1 not screened" : `${screening.unscreened} not screened`}</Pill>
        ) : (
          <Pill tone="green">All screened</Pill>
        )
      }
      bodyClassName="p-0"
    >
      {open.length === 0 && !showClear ? (
        <p className="m-0 px-4 py-3 text-[13px] text-slate-700">
          All {clear.length === 1 ? "1 party" : `${clear.length} parties`} of this box are screened and clear.
        </p>
      ) : (
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full min-w-[620px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Party</th>
                <th className={`${TH} w-[170px]`}>As</th>
                <th className={`${TH} w-[190px]`}>Shipments</th>
                <th className={`${TH} w-[230px]`}>Screening</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.customerId ?? `typed:${p.name}`}>
                  <td className={TD}>
                    {p.customerId ? (
                      <Link href={`/customers/${p.customerId}`} className={`${LINK} font-medium`}>
                        {p.name}
                      </Link>
                    ) : (
                      <span title="Typed by hand on the shipment, not picked from the Customer Database: screened here">
                        {p.name} <span className="text-[11px] text-slate-400">(typed, not in the Customer Database)</span>
                      </span>
                    )}
                  </td>
                  <td className={TD}>{p.roles.join(", ")}</td>
                  <td className={`${TD} ${REF}`}>{p.jobNumbers.join(", ")}</td>
                  <td className={TD}>
                    <Pill tone={SCREENING_STATE_TONE[p.state]}>{SCREENING_STATE_LABEL[p.state]}</Pill>
                    {p.screenedAt && <span className="ml-1.5 text-[11px] text-slate-400">{formatDate(p.screenedAt.slice(0, 10))}</span>}
                    {p.changedSince && <span className="block text-[11px] text-amber-700">Its name, VAT number or country changed since it was screened</span>}
                    {p.customerId === null && <TypedRecord party={p} onRecord={() => setScreeningOf(p)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
        One listed party holds the whole box. A company is screened on its page in the Customer Database; a party typed by hand on a shipment is screened here. A match counts wherever that name is typed by hand; a clear after a match only for the shipments it was recorded for. A clear screening counts for a year. The app checks no list itself.
        {clear.length > 0 && open.length > 0 && (
          <>
            {" "}
            <button type="button" onClick={() => setShowClear((on) => !on)} className={`cursor-pointer border-0 bg-transparent p-0 text-[12px] font-semibold ${LINK}`}>
              {showClear ? "Show only those to look at" : `Show the ${clear.length} screened ${clear.length === 1 ? "party" : "parties"} too`}
            </button>
          </>
        )}
        {clear.length > 0 && open.length === 0 && (
          <>
            {" "}
            <button type="button" onClick={() => setShowClear((on) => !on)} className={`cursor-pointer border-0 bg-transparent p-0 text-[12px] font-semibold ${LINK}`}>
              {showClear ? "Hide the list" : "Show the list"}
            </button>
          </>
        )}
      </p>
      <RecordScreeningModal
        open={screeningOf !== null}
        onClose={() => setScreeningOf(null)}
        title={`Record a screening of ${screeningOf?.name ?? ""}`}
        subtitle={typedScreeningSubtitle(screeningOf)}
        current={screeningOf?.recorded?.result ?? ""}
        isManager={isManager}
        initialLists={screeningOf?.recorded?.lists}
        saving={record.isPending}
        onRecord={async (params) => {
          if (!screeningOf) return;
          await record.mutateAsync({ name: screeningOf.name, ...params });
          message.success(`Screening of ${screeningOf.name} recorded`);
        }}
      />
    </SectionCard>
  );
}

/**
 * What the dialog says of the screening of a typed party: kept with the sailing's shipments that type
 * it; a match counts wherever the name is typed (Review money M2), a clear after a match only for these
 * shipments (Review 2, R2-M1); and the company of the same name that matched when that is what it
 * stands on.
 */
function typedScreeningSubtitle(party: Party | null): string {
  if (!party) return "";
  const company = party.recorded?.company;
  const these = party.jobNumbers.length > 1 ? "these shipments" : "this shipment";
  return [
    `Typed by hand on ${party.jobNumbers.join(", ")}: the screening is kept with ${party.jobNumbers.length > 1 ? "each of these shipments" : "the shipment"}. A match counts wherever this name is typed by hand; a clear after a match counts for ${these} only.`,
    company ? `${company.name} in the Customer Database reads as this name and its screening found ${party.recorded?.result === "match" ? "a match" : "a possible match"}.` : "",
    "The app checks no list: record what you found, with your name and the time.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * A typed party's screening - what it found, the note, who, and on which shipment it was recorded when
 * that is not one of this sailing's (Review money M2), or the Customer Database company of the same
 * name that matched - and recording one (Test Council S2-Q3).
 */
function TypedRecord({ party, onRecord }: { party: Party; onRecord: () => void }) {
  const last = party.recorded ?? null;
  const elsewhere = last?.recordedOn && !party.jobNumbers.includes(last.recordedOn) ? last.recordedOn : null;
  return (
    <span className="mt-0.5 block text-[11px] text-slate-500">
      {last?.company ? (
        <span className="block [overflow-wrap:anywhere]">
          {SCREENING_RESULT_LABEL[last.result]} in the Customer Database as{" "}
          <Link href={`/customers/${last.company.id}`} className={LINK}>
            {last.company.name}
          </Link>
        </span>
      ) : (
        last && (
          <span className="block [overflow-wrap:anywhere]">
            {SCREENING_RESULT_LABEL[last.result]} against {last.lists || "lists not named"}
            {last.note ? ` · ${last.note}` : ""} · {last.by || "—"}
            {elsewhere ? ` · recorded on ${elsewhere}` : ""}
          </span>
        )
      )}
      <button type="button" onClick={onRecord} className={`cursor-pointer border-0 bg-transparent p-0 text-[12px] font-semibold ${LINK}`}>
        Record a screening
      </button>
    </span>
  );
}
