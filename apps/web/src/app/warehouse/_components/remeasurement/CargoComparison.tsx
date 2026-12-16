"use client";

import { useState } from "react";
import { Alert, Button, Modal, Tooltip } from "antd";
import type { GateMovement } from "@/hooks/useGateLog";
import type { interfaces } from "@/lib/api/client";
import { formatDateTime } from "@/lib/date";
import { TERMS } from "../../_lib/glossary";
import { nf } from "../../gate-log/_lib/gate";
import { declaredTotals, informBlocked, linesTotals, parseLines, pctText, reweighVariance, variance, wm, wmChanged as wmChangedBeyond, type CargoTotals, type RemeasureLine } from "../../_lib/cargoCompare";
import { toleranceText, useWarehouseTolerance } from "@/hooks/useWarehouseSettings";
import { PrinterOutlined } from "@ant-design/icons";
import { proofDeclaredAsTold, proofSheetHtml, proofSheetReady, type DeclaredAsToldRead } from "../../_lib/proofSheet";
import { Card } from "../tabs/shared";
import { sentHistory } from "./NotesAndSent";
import { Badge } from "@/components/Badge";
import { EMPTY, HINT, LABEL_TEXT, TD, TH } from "@/styles/ui";

// Block B — the cargo side by side: declared on the shipment, received at the gate (the gate
// figures) and remeasured by the warehouse (the lines below, as typed). A difference is flagged
// when any piece differs or weight / volume differ by more than the company's tolerance (a
// warehouse setting, 5 % when never set). "Use remeasured figures for
// the warehouse" sets the GATE figures from the saved lines — the shipment's cargo never changes.

type Row = { key: "pieces" | "kg" | "cbm" | "wm"; label: string; digits: number };
const ROWS: Row[] = [
  { key: "pieces", label: TERMS.pieces, digits: 0 },
  { key: "kg", label: TERMS.weightKg, digits: 1 },
  { key: "cbm", label: TERMS.volumeCbm, digits: 3 },
  { key: "wm", label: "Chargeable W/M", digits: 2 },
];

const valueOf = (t: CargoTotals | null, key: Row["key"]) => (!t ? null : key === "wm" ? wm(t) : t[key]);
const hasAny = (t: CargoTotals | null) => !!t && (t.pieces > 0 || t.kg > 0 || t.cbm > 0);

export function CargoComparison({
  m,
  shipment,
  rows,
  linesUnsaved,
  data,
  sectionVersion,
  informing,
  onInform,
  onMarkRemeasurementSent,
  remeasurementEmailed = false,
  applyRemeasured,
  applying,
  linked,
  declaredAsTold,
}: {
  m: GateMovement | undefined;
  shipment: interfaces.ShipmentItem | null;
  /** The lines as currently typed. */
  rows: RemeasureLine[];
  /** Lines typed and not saved: Inform Operations waits for them (the saved ones are told). */
  linesUnsaved: boolean;
  data: Record<string, unknown>;
  sectionVersion: number;
  informing: boolean;
  onInform: () => void;
  onMarkRemeasurementSent: () => void;
  /** The remeasurement is e-mailed (on in Warehouse settings): the button sends it. */
  remeasurementEmailed?: boolean;
  applyRemeasured: (sectionVersion: number) => Promise<unknown>;
  applying: boolean;
  /** The position has a shipment. */
  linked: boolean;
  /** What the shipment declared when Operations was last informed, with the job section; undefined while not read. */
  declaredAsTold: DeclaredAsToldRead | undefined;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  // The company's tolerance, as the server judges a re-weigh and Inform Operations by.
  const pct = useWarehouseTolerance();
  const declared = declaredTotals(shipment);
  const gate: CargoTotals | null = m ? { pieces: m.colli, kg: m.weightKg, cbm: m.measureCbm } : null;
  const typed = linesTotals(rows);
  const remeasured = hasAny(typed) ? typed : null;
  // The proof sheet prints what is saved - the figures Operations and the customer are told.
  const savedLines = parseLines(data.remeasure_rows);
  const saved = linesTotals(savedLines);
  const savedRemeasured = hasAny(saved) ? saved : null;
  // Operations are told the saved lines: none saved, nothing to tell (owner decision D12).
  const informHint = informBlocked({ linesUnsaved, savedLines: savedLines.length });

  // Compared with what the shipment declares; a stand-alone position against its gate figures.
  const reference = declared ?? (hasAny(gate) ? gate : null);
  const gateVsDeclared = variance(declared, hasAny(gate) ? gate : null, { pct });
  const remVsRef = variance(reference, remeasured, { pct });
  const remVsGate = variance(hasAny(gate) ? gate : null, remeasured, { pct });
  // LCL cargo is re-weighed by the warehouse: the weight row also shows the re-weighed weight,
  // compared with the same reference and tolerance (recomputed against the live shipment).
  const reweighed = m?.reweigh ?? null;
  const reweighVar = reweighVariance(reweighed?.weighedKg, reference?.kg, { pct });
  const anyVariance = gateVsDeclared.any || remVsRef.any || reweighVar.flagged;

  const flag = (v: ReturnType<typeof variance>, key: Row["key"]) => (key === "pieces" ? v.pieces : key === "kg" ? v.kg : key === "cbm" ? v.cbm : v.wm);
  const diffText = (a: CargoTotals | null, b: CargoTotals | null, key: Row["key"], digits: number) => {
    const va = valueOf(a, key);
    const vb = valueOf(b, key);
    if (!va || !vb) return "";
    if (key === "pieces") return `${vb - va >= 0 ? "+" : "−"}${Math.abs(vb - va)}`;
    if (key === "wm") return `${vb - va >= 0 ? "+" : "−"}${nf(Math.abs(vb - va), digits)}`;
    return pctText((vb - va) / va);
  };

  // W/M changed by the saved remeasurement and not sent since the lines were saved.
  const linesSavedAt = typeof data.remeasure_rows_saved_at === "string" ? data.remeasure_rows_saved_at : "";
  const lastSent = sentHistory(data, "remeasurement")[0];
  // Beyond the company's tolerance only, as the rest of the screen judges (owner decision D11).
  const wmChanged = wmChangedBeyond(reference, savedRemeasured, { pct });
  const sentSinceSave = !!lastSent && (!linesSavedAt || Date.parse(lastSent.at) >= Date.parse(linesSavedAt));
  const informed = sentHistory(data, "inform_operations")[0];

  // Gate figures may take the saved lines while the cargo is not released and they differ.
  const sameAsGate = !!savedRemeasured && !!gate && savedRemeasured.pieces === gate.pieces && savedRemeasured.kg === gate.kg && savedRemeasured.cbm === gate.cbm;
  const applyBlocked = !m
    ? "No gate record for this position yet"
    : m.impRelease
      ? "The cargo is already released — the gate figures stay as released"
      : m.archivedAt
        ? "The gate record is archived"
        : !savedRemeasured || !savedRemeasured.pieces
          ? "Save remeasured lines first"
          : linesUnsaved
            ? "Save the lines first — the saved lines are used"
            : sameAsGate
              ? "The gate figures already match the remeasurement"
              : null;

  // What the shipment declared when the warehouse informed Operations (Test Council S4-09): the proof
  // sheet's "Declared" column, so the evidence stays once the job is amended. It comes with the job
  // section; while it is not known, or could not be read, the sheet is not printed.
  const told = proofDeclaredAsTold(linked, declaredAsTold);
  const canPrintProof = proofSheetReady(savedLines, reweighed) && told.ok;
  const printProof = () => {
    if (!told.ok) return;
    const w = window.open("", "_blank", "width=860,height=900");
    if (!w) return;
    w.document.write(
      proofSheetHtml({
        ref: m?.positionRef || m?.gateRef || "",
        jobNumber: m?.jobNumber ?? "",
        customer: m?.customer ?? "",
        containerNumber: m?.containerNumber ?? "",
        declared,
        declaredAsTold: told.asTold ? { totals: told.asTold.totals, toldAt: formatDateTime(told.asTold.toldAt) } : null,
        gate: hasAny(gate) ? gate : null,
        measured: savedRemeasured,
        lines: savedLines,
        savedAt: linesSavedAt ? formatDateTime(linesSavedAt) : "",
        reweigh: reweighed
          ? { weighedKg: reweighed.weighedKg, weighedAt: formatDateTime(reweighed.weighedAt), weighedBy: reweighed.weighedBy ?? "", declaredKg: reference?.kg ?? null, variancePct: reweighVar.pct, flagged: reweighVar.flagged }
          : null,
        tolerance: toleranceText(pct),
        note: typeof data.notes === "string" ? data.notes : "",
        printedAt: formatDateTime(new Date().toISOString()),
      }),
    );
    w.document.close();
    w.focus();
    w.print();
  };

  const cell = `${TD} text-right tabular-nums`;
  // A row's label, in the first column.
  const rowHead = `text-left px-2 py-2 border-b border-slate-100 ${LABEL_TEXT}`;
  return (
    <Card
      title="Cargo comparison"
      extra={
        <span className="flex flex-wrap items-center gap-3">
          <span>{`Tolerance: any colli difference, or more than ${toleranceText(pct)} on weight / volume`}</span>
          {/* The proof for a remeasure dispute (Owl Council 2, S5): the saved lines and the re-weigh on one page. */}
          <Tooltip
            title={
              !told.ok
                ? told.why
                : !canPrintProof
                  ? "Save measured lines or re-weigh first"
                  : linesUnsaved
                    ? "The sheet prints the saved lines — save first to print what is typed"
                    : undefined
            }
          >
            <span className="inline-flex">
              <Button size="small" icon={<PrinterOutlined />} disabled={!canPrintProof} onClick={printProof}>
                Print proof sheet
              </Button>
            </span>
          </Tooltip>
        </span>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] border-collapse">
          <thead>
            <tr>
              <th className={TH} />
              <th className={`${TH} !text-right`}>Declared (shipment)</th>
              <th className={`${TH} !text-right`}>Received at gate</th>
              <th className={`${TH} !text-right`}>
                Remeasured{linesUnsaved ? <span className="ml-1 normal-case font-semibold text-amber-600">(unsaved)</span> : null}
              </th>
              {(reweighed || m?.needsReweigh) && <th className={`${TH} !text-right`}>Re-weighed</th>}
              <th className={TH}>Variance</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => {
              const g = flag(gateVsDeclared, r.key);
              const x = flag(remVsRef, r.key);
              const show = (t: CargoTotals | null) => {
                const v = valueOf(t, r.key);
                return v ? nf(v, r.digits) : <span className={EMPTY}>—</span>;
              };
              return (
                <tr key={r.key} className="[&:last-child>*]:border-b-0">
                  <th scope="row" className={rowHead}>
                    {r.label}
                  </th>
                  <td className={cell}>{declared ? show(declared) : <span className={EMPTY}>{r.key === "pieces" ? "stand-alone" : "—"}</span>}</td>
                  <td className={`${cell} ${g ? "!text-amber-700 font-semibold" : ""}`}>{show(gate)}</td>
                  <td className={`${cell} ${x ? "!text-amber-700 font-semibold" : ""}`}>{show(remeasured)}</td>
                  {(reweighed || m?.needsReweigh) && (
                    <td className={`${cell} ${r.key === "kg" && reweighVar.flagged ? "!text-amber-700 font-semibold" : ""}`}>
                      {r.key !== "kg" ? (
                        <span className={EMPTY}>—</span>
                      ) : reweighed ? (
                        <Tooltip title={`${formatDateTime(reweighed.weighedAt)}${reweighed.weighedBy ? ` · ${reweighed.weighedBy}` : ""}`}>
                          <span>{nf(reweighed.weighedKg, r.digits)}</span>
                        </Tooltip>
                      ) : (
                        <span className="text-red-600 text-[11px] font-semibold">not yet</span>
                      )}
                    </td>
                  )}
                  <td className={TD}>
                    <span className="flex flex-wrap gap-1.5">
                      {r.key === "kg" && reweighVar.flagged && <VarTag label={`re-weighed ${pctText(reweighVar.pct)}${declared ? "" : " vs gate"}`} />}
                      {g && <VarTag label={`gate ${diffText(declared, gate, r.key, r.digits)}`} />}
                      {x && <VarTag label={`remeasured ${diffText(reference, remeasured, r.key, r.digits)}${declared ? "" : " vs gate"}`} />}
                      {!g && !x && flag(remVsGate, r.key) && <VarTag label={`remeasured vs gate ${diffText(gate, remeasured, r.key, r.digits)}`} />}
                      {!g && !x && !flag(remVsGate, r.key) && !(r.key === "kg" && reweighVar.flagged) && <span className={EMPTY}>—</span>}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-2 mt-3">
        {anyVariance ? (
          <Alert
            type="warning"
            showIcon
            message={<span className="text-xs font-semibold">The figures differ beyond the tolerance</span>}
            description={
              <span className="text-xs">
                {informed ? `Operations informed ${formatDateTime(informed.at)}${informed.by ? ` by ${informed.by}` : ""}.` : "Operations have not been informed yet."}
              </span>
            }
            action={
              // The shipment's chat is told the SAVED lines' figures, so not while others are typed, nor with none saved.
              <Tooltip title={informHint ?? undefined}>
                <span className="inline-flex">
                  <Button size="small" danger onClick={onInform} loading={informing} disabled={!!informHint}>
                    {informed ? "Inform again" : "Inform Operations"}
                  </Button>
                </span>
              </Tooltip>
            }
          />
        ) : hasAny(remeasured) || (declared && hasAny(gate)) || (reweighed && reweighVar.pct != null) ? (
          <Alert
            type="success"
            showIcon
            message={<span className="text-xs">Within tolerance</span>}
            description={informed ? <span className="text-xs">Operations informed {formatDateTime(informed.at)}{informed.by ? ` by ${informed.by}` : ""}.</span> : undefined}
            action={
              // A remeasurement within tolerance is told too (owner decision, 18 Nov 2026), in the
              // shipment's chat (its Notifications) only: within the tolerance is no variance, so no
              // Alert even when a figure is not quite the same - the message says "within the 5 %
              // tolerance" (the company's own, sent with the notice) (council finding L6, mock test S20-107; the server's remeasureVerdict).
              savedRemeasured && (
                <Tooltip title={informHint ?? undefined}>
                  <span className="inline-flex">
                    <Button size="small" onClick={onInform} loading={informing} disabled={!!informHint}>
                      {informed ? "Inform again" : "Inform Operations"}
                    </Button>
                  </span>
                </Tooltip>
              )
            }
          />
        ) : null}

        {wmChanged && !sentSinceSave && (
          <Alert
            type="info"
            showIcon
            message={
              <span className="text-xs">
                The chargeable W/M changed with the remeasurement ({nf(wm(reference), 2)} → {nf(wm(savedRemeasured), 2)}). {remeasurementEmailed ? "Send the remeasurement to the supplier." : "Mark the remeasurement as sent once it went out."}
              </span>
            }
            action={
              <Button size="small" onClick={onMarkRemeasurementSent}>
                {remeasurementEmailed ? "Send remeasurement" : "Mark remeasurement as sent"}
              </Button>
            }
          />
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Tooltip title={applyBlocked ?? undefined}>
            <span className="inline-flex">
              <Button size="small" disabled={!!applyBlocked} onClick={() => setConfirmOpen(true)}>
                Use remeasured figures for the warehouse
              </Button>
            </span>
          </Tooltip>
          <span className="text-[11px] text-slate-500">Changes the gate figures only — the shipment&rsquo;s cargo is not changed.</span>
        </div>
      </div>

      <Modal
        open={confirmOpen}
        title="Use remeasured figures for the warehouse"
        okText="Use remeasured figures"
        confirmLoading={applying}
        onCancel={() => setConfirmOpen(false)}
        onOk={() =>
          applyRemeasured(sectionVersion)
            .then(() => setConfirmOpen(false))
            .catch(() => undefined)
        }
        destroyOnHidden
      >
        <p className={`${HINT} mt-0`}>
          The gate figures of {m?.positionRef || m?.gateRef} become the totals of the saved remeasured lines. Logged on the gate record. The shipment&apos;s cargo
          is not changed.
        </p>
        {gate && savedRemeasured && (
          <table className="w-full border-collapse">
            <tbody>
              {(
                [
                  [TERMS.pieces, nf(gate.pieces), nf(savedRemeasured.pieces)],
                  [TERMS.weightKg, nf(gate.kg, 1), nf(savedRemeasured.kg, 1)],
                  [TERMS.volumeCbm, nf(gate.cbm, 3), nf(savedRemeasured.cbm, 3)],
                ] as const
              ).map(([k, from, to]) => (
                <tr key={k}>
                  <th scope="row" className={rowHead}>
                    {k}
                  </th>
                  <td className={`${TD} text-right tabular-nums`}>{from}</td>
                  <td className={`${TD} text-center !text-slate-400`}>→</td>
                  <td className={`${TD} tabular-nums font-semibold !text-slate-900`}>{to}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Modal>
    </Card>
  );
}

function VarTag({ label }: { label: string }) {
  return <Badge tone="a">{label}</Badge>;
}
