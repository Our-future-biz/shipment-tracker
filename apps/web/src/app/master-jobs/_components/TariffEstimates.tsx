"use client";

import { useMemo, useRef, useState } from "react";
import { Alert, Button, Checkbox, DatePicker, Drawer, Input, InputNumber, Select, Spin } from "antd";
import dayjs from "dayjs";
import { GeoSelect } from "@/components/GeoSelect";
import { Pill } from "@/components/Pill";
import { PillTabs } from "@/components/SectionCard";
import { useDebounced } from "@/hooks/useDebounced";
import { useMasterJobContainerPlan } from "@/hooks/useMasterJobContainerPlan";
import { useAddMasterJobEstimates, useMasterJob, type MasterJobItem } from "@/hooks/useMasterJobs";
import { useOceanOffers } from "@/hooks/useOceanTariffs";
import { useRailOffers } from "@/hooks/useRailTariffs";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { businessToday, formatDate } from "@/lib/date";
import { useLatestRates } from "@/lib/fx";
import { answerLost } from "@/lib/masterJobLink";
import { fmtMoney, moneyInputParser } from "@/lib/money";
import { sentence } from "@/lib/sentence";
import { TARIFF_PORTS } from "@/lib/tariffPorts";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, LABEL_TEXT, TD, TH } from "@/styles/ui";
import { eurTotal } from "../_lib/eurTotal";
import { boxesToPrice, directionOf, inlandAskOf, inlandLines, inlandRequest, oceanLines, oceanRequest, placeCode, withoutType, type InlandAsk, type OceanAsk, type PricedBoxes } from "../_lib/tariffEstimates";

type Estimate = interfaces.MasterJobEstimate;
type Kind = "ocean" | "inland";
const KINDS: { key: Kind; label: string }[] = [
  { key: "ocean", label: "Ocean freight" },
  { key: "inland", label: "Inland haulage by rail" },
];
const CATEGORY: Record<Kind, string> = { ocean: "ocean_freight", inland: "inland_haulage" };

/** An offer of either kind as the list shows it, with the cost lines it would add. */
interface Offer {
  id: string;
  supplier: string;
  tariff: string;
  detail: string;
  note: string;
  lines: Estimate[];
}

/**
 * The estimated costs of a sea master job from the approved tariffs (Council Outlay 17, M4): its containers priced on its
 * route, cheapest first, and the offer taken added as estimated lines. Nothing is taken by itself.
 */
export function TariffEstimatesDrawer({ masterJob, lines, onClose }: { masterJob: MasterJobItem; lines: readonly interfaces.MasterJobCostItem[]; onClose: () => void }) {
  const detail = useMasterJob(masterJob.id);
  const plan = useMasterJobContainerPlan(masterJob.id);
  const [kind, setKind] = useState<Kind>("ocean");
  const known = !detail.isLoading && !plan.isPending;
  const planned = plan.data?.rows ?? [];
  return (
    <Drawer open onClose={onClose} width={980} title="Estimates from Tariffs">
      <div className="flex flex-col gap-4">
        <PillTabs tabs={KINDS} active={kind} onChange={setKind} />
        {lines.some((l) => l.category === CATEGORY[kind]) && (
          <Alert type="warning" showIcon message={`This master job has a cost line of this kind already (${kind === "ocean" ? "Ocean freight" : "Inland haulage"}). An offer is added beside it, not in its place.`} />
        )}
        {plan.isError && <Alert type="warning" showIcon message="The container plan could not be read: only the containers with a number are counted." />}
        {!known ? (
          <div className="flex justify-center p-10">
            <Spin />
          </div>
        ) : (
          // Keyed: each kind has its own offers, and what is added belongs to one of them.
          <Offers key={kind} kind={kind} masterJob={masterJob} initial={boxesToPrice(detail.containers, planned, masterJob.equipment)} untyped={withoutType(detail.containers, planned)} onClose={onClose} />
        )}
      </div>
    </Drawer>
  );
}

function Offers({ kind, masterJob, initial, untyped, onClose }: { kind: Kind; masterJob: MasterJobItem; initial: PricedBoxes[]; untyped: number; onClose: () => void }) {
  const message = useMessages();
  const add = useAddMasterJobEstimates(masterJob.id);
  const { rates } = useLatestRates();
  const direction = directionOf(masterJob);
  const [boxes, setBoxes] = useState(initial);
  const [date, setDate] = useState(businessToday());
  const [ocean, setOcean] = useState<OceanAsk>(() => ({ pol: placeCode(masterJob.pol) ? masterJob.pol : "", pod: placeCode(masterJob.pod) ? masterJob.pod : "", dangerous: false }));
  const [inland, setInland] = useState<InlandAsk>(() => inlandAskOf(masterJob));

  const ask = useMemo(() => ({ ocean, inland, date, boxes }), [ocean, inland, date, boxes]);
  const asked = useDebounced(ask, 350);
  const oceanNow = oceanRequest(ocean, direction, date, boxes);
  const inlandNow = inlandRequest(inland, direction, date, boxes);
  const now = kind === "ocean" ? oceanNow : inlandNow;
  const problem = typeof now === "string" ? now : null;
  const oceanAsked = oceanRequest(asked.ocean, direction, asked.date, asked.boxes);
  const inlandAsked = inlandRequest(asked.inland, direction, asked.date, asked.boxes);
  const byOcean = useOceanOffers(kind === "ocean" && !problem && typeof oceanAsked !== "string" ? oceanAsked : null);
  const byRail = useRailOffers(kind === "inland" && !problem && typeof inlandAsked !== "string" ? inlandAsked : null);
  const { result, isLoading, isFetching, error } = kind === "ocean" ? byOcean : byRail;
  // The offers shown are for what was asked: until a change was answered, none can be taken.
  const answering = isFetching || asked !== ask;

  // Kept while the same offers are shown: the ids of an offer's lines stay the same when it is sent again.
  const offers = useMemo<Offer[]>(() => {
    const of = (o: interfaces.OceanOffer | interfaces.RailOffer, id: string, detail: string, lines: Estimate[]): Offer => ({
      id,
      supplier: o.supplierName,
      tariff: `${o.tariffName} v${o.versionNo}`,
      detail: [detail, o.validTo ? `valid until ${formatDate(o.validTo)}` : ""].filter(Boolean).join(" · "),
      note: o.note,
      lines,
    });
    return kind === "ocean"
      ? (byOcean.result?.offers ?? []).map((o) => of(o, o.rateId, [o.tableLabel, o.via ? `via ${o.via}` : "direct"].filter(Boolean).join(" · "), oceanLines(o, asked.ocean)))
      : (byRail.result?.offers ?? []).map((o) => of(o, o.rateId, o.via ? `${o.place} via ${o.via}` : o.place, inlandLines(o, asked.inland.port ?? "", direction ?? "import")));
    // `asked` is what the answer is for once nothing is being answered; before that no offer can be taken.
  }, [kind, byOcean.result, byRail.result, asked, direction]);
  const totalOf = (o: Offer) => eurTotal(o.lines.map((l) => [l.estCurrency, Number(l.estQty) * Number(l.estAmount)] as const), rates).eur;
  const ranked = offers.map((o) => ({ ...o, eur: totalOf(o) })).sort((a, b) => (a.eur ?? Infinity) - (b.eur ?? Infinity));

  const taking = useRef<string | null>(null);
  const take = (o: Offer) => {
    taking.current = o.id;
    add.mutate(o.lines, {
      onSuccess: () => {
        message.success(`${o.lines.length} estimated ${o.lines.length === 1 ? "cost" : "costs"} added from ${o.supplier}`);
        onClose();
      },
      onError: (err) =>
        message.error(
          answerLost(err)
            ? `It is not known whether the estimates were added: ${apiErrorMessage(err)}. Check the costs before you add them again`
            : `The estimates could not be added: ${apiErrorMessage(err)}`,
        ),
    });
  };
  const setBox = (i: number, patch: Partial<PricedBoxes>) => setBoxes((all) => all.map((b, at) => (at === i ? { ...b, ...patch } : b)));

  return (
    <>
      <div className="grid grid-cols-[1fr_1fr_150px] items-end gap-3 max-md:grid-cols-1">
        {kind === "ocean" ? (
          <>
            <label className="block">
              <span className={`${LABEL_TEXT} mb-1 block`}>Port of Loading</span>
              <GeoSelect kind="place" seaports className="w-full" placeholder="Port of Loading" value={ocean.pol} onChange={(pol) => setOcean((o) => ({ ...o, pol }))} />
            </label>
            <label className="block">
              <span className={`${LABEL_TEXT} mb-1 block`}>Port of Discharge</span>
              <GeoSelect kind="place" seaports className="w-full" placeholder="Port of Discharge" value={ocean.pod} onChange={(pod) => setOcean((o) => ({ ...o, pod }))} />
            </label>
          </>
        ) : (
          <>
            <label className="block">
              <span className={`${LABEL_TEXT} mb-1 block`}>{direction === "export" ? "Port of Loading" : "Port of Discharge"}</span>
              <Select className="w-full" placeholder="Port" value={inland.port ?? undefined} options={TARIFF_PORTS.map((p) => ({ value: p.code, label: `${p.name} (${p.code})` }))} onChange={(port: interfaces.TariffPortCode) => setInland((a) => ({ ...a, port }))} />
            </label>
            <div className="grid grid-cols-[1fr_72px] gap-2">
              <label className="block">
                <span className={`${LABEL_TEXT} mb-1 block`}>Inland place or postcode</span>
                <Input maxLength={100} value={inland.place} onChange={(e) => setInland((a) => ({ ...a, place: e.target.value }))} />
              </label>
              <label className="block">
                <span className={`${LABEL_TEXT} mb-1 block`}>Country</span>
                <Input maxLength={2} value={inland.country} onChange={(e) => setInland((a) => ({ ...a, country: e.target.value.toUpperCase() }))} />
              </label>
            </div>
          </>
        )}
        <label className="block">
          <span className={`${LABEL_TEXT} mb-1 block`}>Prices valid on</span>
          <DatePicker className="w-full" allowClear={false} format="DD.MM.YYYY" value={dayjs(date)} onChange={(d) => d && setDate(d.format("YYYY-MM-DD"))} />
        </label>
      </div>

      <div className="flex flex-col gap-1.5">
        {boxes.map((b, i) => (
          <div key={b.type} className="flex flex-wrap items-center gap-2 text-[13px] text-slate-700">
            <InputNumber size="small" className="!w-[64px]" min={0} max={200} precision={0} parser={moneyInputParser} aria-label={`How many ${b.type}`} value={b.qty} onChange={(qty) => setBox(i, { qty: qty ?? 0 })} />
            <span>× {b.type}</span>
            {kind === "inland" && (
              <InputNumber size="small" className="!w-[190px]" min={1} max={100_000} precision={0} parser={moneyInputParser} addonAfter="kg" placeholder="cargo in each" aria-label={`Cargo in each ${b.type}`} value={b.cargoKg} onChange={(cargoKg) => setBox(i, { cargoKg })} />
            )}
          </div>
        ))}
        {kind === "ocean" && (
          <Checkbox checked={ocean.dangerous} onChange={(e) => setOcean((o) => ({ ...o, dangerous: e.target.checked }))}>
            Dangerous goods in the containers: the surcharges for them apply
          </Checkbox>
        )}
        {untyped > 0 && <span className="text-[12px] text-amber-700">{untyped === 1 ? "One container has" : `${untyped} containers have`} no type, so no price here.</span>}
      </div>

      {problem && <Alert type="info" showIcon message={problem} />}
      {!problem && error && <Alert type="error" showIcon message={sentence(`Could not look up the tariffs — ${apiErrorMessage(error)}`)} />}
      {!problem && !!result?.notes.length && <Alert type="warning" showIcon message={<ul className="m-0 list-disc pl-5">{result.notes.map((n) => <li key={n}>{n}</li>)}</ul>} />}
      {!problem && isLoading && (
        <div className="flex justify-center p-10">
          <Spin />
        </div>
      )}
      {!problem && result && ranked.length === 0 && <p className={`m-0 ${EMPTY_STATE}`}>No approved tariff has a price on this route for these containers.</p>}
      {!problem && ranked.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-separate border-spacing-0">
            <thead>
              <tr>
                <th scope="col" className={TH}>Supplier</th>
                <th scope="col" className={TH}>Estimated costs it adds</th>
                <th scope="col" className={`${TH} text-right`}>In EUR</th>
                <th scope="col" className={`${TH} w-[80px]`}><span className="sr-only">Take</span></th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((o, i) => (
                <tr key={o.id} className="align-top">
                  <td className={TD}>
                    <span className="font-semibold text-slate-900">{o.supplier}</span> {i === 0 && ranked.length > 1 && o.eur !== null && <Pill tone="green">Cheapest</Pill>}
                    <span className={`${HINT} block`}>{o.tariff}</span>
                    <span className={`${HINT} block`}>{o.detail}</span>
                    {o.note && <span className="block text-[12px] text-amber-700">{o.note}</span>}
                  </td>
                  <td className={`${TD} tabular-nums`}>
                    {o.lines.map((l) => (
                      <span key={l.lineId} className="block text-[12px]">
                        {l.description}: {l.estQty} × {fmtMoney(Number(l.estAmount), l.estCurrency)}
                      </span>
                    ))}
                  </td>
                  <td className={`${TD} whitespace-nowrap text-right font-semibold tabular-nums`}>{o.eur === null ? <span className="font-normal text-slate-500">no rate</span> : fmtMoney(o.eur, "EUR")}</td>
                  <td className={`${TD} text-right`}>
                    <Button size="small" type={i === 0 ? "primary" : "default"} disabled={answering || add.isPending} loading={add.isPending && taking.current === o.id} aria-label={`Add the costs of ${o.supplier}`} onClick={() => take(o)}>
                      Add
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0`}>Added as estimates only, below the costs there are, split by W/M. Special equipment and local charges are not in the tariffs.</p>
    </>
  );
}
