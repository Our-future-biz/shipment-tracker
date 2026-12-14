"use client";

import { Spin } from "antd";
import { useQuery } from "@tanstack/react-query";
import { SectionCard } from "@/components/SectionCard";
import { API_BASE, isNotFound, publicApi } from "@/lib/api";
import { businessDateTime, businessDayOf, businessToday, formatDate } from "@/lib/date";
import type { interfaces } from "@/lib/api/client";
import { BTN, EMPTY, HINT, PAGE_SUBTITLE, PAGE_TITLE, REF } from "@/styles/ui";
import { Bi } from "@/app/haulier/_components/Bi";
import { LEG_TITLES, TEXT, asOfText, cargoText, contactText, kindText, plannedPassed, podHref, routeText, stateText, stepText } from "./statusText";

type State = interfaces.PublicMilestone["state"];

const DOT: Record<State, string> = {
  done: "border-emerald-600 bg-emerald-600",
  next: "border-indigo-600 bg-indigo-600",
  open: "border-slate-300 bg-white",
  unconfirmed: "border-amber-500 bg-white",
};

const STATE_TEXT: Record<State, string> = {
  done: "text-emerald-700",
  next: "text-indigo-700",
  open: "text-slate-500",
  unconfirmed: "text-amber-700",
};

function Row({ m, today }: { m: interfaces.PublicMilestone; today: string }) {
  // A passed cut-off (or an earlier step nobody noted) is no longer "Planned" (mock council S3-3).
  const passed = plannedPassed(m, today);
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span aria-hidden className={`mt-1 size-3 shrink-0 rounded-full border-2 ${DOT[m.state]}`} />
      {/* On a phone the date goes under the step, not beside it: two languages beside each other left the step's
          name and state a narrow column broken word by word (SHP-1770). From sm up, the date sits on the right. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium text-slate-900">
            <Bi text={stepText(m.label)} />
          </div>
          {/* Printed beside the dot, so a phone shows it too, in the words the staff's customer-view preview uses
              (User Council E2): never "late", and "Still to come" for a step with no planned day yet (Q15). */}
          <div className={`text-[12px] font-medium ${STATE_TEXT[m.state]}`}>
            <Bi text={stateText(m.state, !!m.planned, passed)} />
          </div>
          {m.place && <div className={HINT}>{m.place}</div>}
          {m.detail && <div className={HINT}>{m.detail}</div>}
        </div>
        <div className="text-[13px] tabular-nums sm:max-w-[50%] sm:shrink-0 sm:text-right">
          {m.actual ? (
            <span className="font-medium text-slate-900">{formatDate(m.actual)}</span>
          ) : m.planned && passed ? (
            <span className="text-slate-700">{formatDate(m.planned)}</span>
          ) : m.planned ? (
            <span className="text-slate-700">
              <Bi text={TEXT.planned} /> {formatDate(m.planned)}
              {/* on a phone its own line, so the step's name keeps its room */}
              {m.state === "unconfirmed" && (
                <span className="block">
                  <Bi text={TEXT.notConfirmed} />
                </span>
              )}
            </span>
          ) : (
            <span className={EMPTY}>—</span>
          )}
        </div>
      </div>
    </li>
  );
}

/** What a customer sees through their link: the dates of one shipment, read-only, in Czech and English. */
export function ShipmentStatusView({ token }: { token: string }) {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["public-shipment-status", token],
    queryFn: () => publicApi.shipments.publicShipmentStatus(token),
    enabled: !!token,
    retry: false,
  });

  if (isLoading) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Spin />
      </main>
    );
  }
  if (!data) {
    // A customer reads no server's wording: a link that doesn't open is just no longer valid.
    const gone = isNotFound(error);
    return (
      <main className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 px-4">
        <p className="m-0 text-center text-[14px] text-slate-700">
          <Bi text={gone ? TEXT.linkInvalid : TEXT.loadFailed} />
        </p>
        {!gone && (
          <button type="button" disabled={isFetching} onClick={() => void refetch()} className={BTN}>
            <Bi text={TEXT.tryAgain} />
          </button>
        )}
      </main>
    );
  }

  const { status } = data;
  const route = routeText(status);
  const kind = kindText(status);
  const cargo = cargoText(status);
  const contact = contactText(status);
  // An API from before the PODs were offered sends none (the web may be deployed first).
  const pods = status.pods ?? [];
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-5">
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <header>
          {status.ourCompany && <div className={PAGE_SUBTITLE}>{status.ourCompany}</div>}
          <h1 className={PAGE_TITLE}>
            <Bi text={TEXT.shipment} /> <span className={REF}>{status.reference}</span>
          </h1>
          {status.customerReference && (
            <div className={`mt-1 ${PAGE_SUBTITLE}`}>
              <Bi text={TEXT.yourReference} />: {status.customerReference}
            </div>
          )}
          {kind.en && (
            <div className={PAGE_SUBTITLE}>
              <Bi text={kind} />
            </div>
          )}
          {route && <div className="mt-1 text-[14px] text-slate-900">{route}</div>}
          {cargo && (
            <div className={PAGE_SUBTITLE}>
              <Bi text={TEXT.cargo} />: {cargo}
            </div>
          )}
          {status.vessel && <div className={PAGE_SUBTITLE}>{status.vessel}</div>}
          {status.containers.length > 0 && <div className={`${PAGE_SUBTITLE} ${REF}`}>{status.containers.join(", ")}</div>}
        </header>

        {/* Ready for pick-up in our warehouse (Owl Council 2, S9): a yes, never the reasons it waits. */}
        {status.pickupReady && (
          <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900">
            <p className="m-0 text-[15px] font-semibold">
              <Bi text={TEXT.pickupReady} />
            </p>
            <p className="m-0 mt-1 text-[13px]">
              <Bi text={TEXT.pickupReadyHint} />
            </p>
          </div>
        )}
        {/* In our warehouse, with no call to collect it (Test Council S5-01, S5-02): said where we deliver the cargo
            ourselves, where nobody said yet who collects it, and while the release still waits - never the reasons. */}
        {!status.pickupReady && status.inWarehouse && (
          <div role="status" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900">
            <p className="m-0 text-[15px] font-semibold">
              <Bi text={TEXT.inWarehouse} />
            </p>
            <p className="m-0 mt-1 text-[13px] text-slate-700">
              <Bi text={TEXT.inWarehouseHint} />
            </p>
          </div>
        )}

        {LEG_TITLES.map((leg) => {
          const rows = status.milestones.filter((m) => m.leg === leg.key);
          if (rows.length === 0) return null;
          return (
            <SectionCard key={leg.key} title={`${leg.text.cs} · ${leg.text.en}`} bodyClassName="p-0">
              <ul className="m-0 p-0 list-none divide-y divide-slate-100">
                {rows.map((m) => (
                  <Row key={m.key} m={m} today={businessDayOf(status.asOf) || businessToday()} />
                ))}
              </ul>
            </SectionCard>
          );
        })}

        {/* The proofs of delivery of our road deliveries, checked by our team (Owl Council 3, S5). */}
        {pods.length > 0 && (
          <SectionCard title={`${TEXT.pods.cs} · ${TEXT.pods.en}`} bodyClassName="p-0">
            <ul className="m-0 p-0 list-none divide-y divide-slate-100">
              {pods.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <a href={podHref(API_BASE, token, p.id)} download className="min-w-0 truncate text-[14px] font-medium text-indigo-600">
                    {p.fileName}
                  </a>
                  {p.deliveredAt && (
                    <span className="shrink-0 text-[13px] text-slate-700 tabular-nums">
                      <Bi text={TEXT.podDelivered} /> {formatDate(businessDayOf(p.deliveredAt))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </SectionCard>
        )}

        {/* Whom to ask (user council E10): our company and its own phone and e-mail, never a person. */}
        {contact && (
          <p className="m-0 text-[13px] text-slate-700">
            <Bi text={contact.lead} />
            {contact.ways.length > 0 && (
              <span className="block tabular-nums">
                {contact.ways.map((w, i) => (
                  <span key={w}>
                    {i > 0 && " · "}
                    {w.includes("@") ? (
                      <a href={`mailto:${w}`} className="text-indigo-600">
                        {w}
                      </a>
                    ) : (
                      <a href={`tel:${w.replace(/\s/g, "")}`} className="text-indigo-600">
                        {w}
                      </a>
                    )}
                  </span>
                ))}
              </span>
            )}
          </p>
        )}

        <p className={`${HINT} m-0`}>
          <Bi text={asOfText(businessDateTime(status.asOf))} />
        </p>
      </div>
    </main>
  );
}
