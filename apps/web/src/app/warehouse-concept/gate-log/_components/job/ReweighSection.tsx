"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Checkbox, Input, Modal } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { DashboardOutlined } from "@ant-design/icons";
import { useGateFilePreview, useGateFiles, useGateMovement, type GateFile, type GateMovement } from "@/hooks/useGateLog";
import { useToast } from "@/lib/toast";
import { uuid } from "@/lib/uuid";
import { formatDateTime } from "@/lib/date";
import type { interfaces } from "@/lib/api/client";
import { TERMS } from "@/app/warehouse-concept/_lib/glossary";
import { pctText } from "@/app/warehouse-concept/_lib/cargoCompare";
import { writeIdFor, type WriteId } from "@/app/warehouse-concept/_lib/writeId";
import { fileToBase64 } from "@/lib/files";
import { Badge, errorMessage, nf } from "../../_lib/gate";
import { FileLink } from "./ExceptionsPanel";
import { btnDefault, btnInline, btnPrimary, Section } from "./fields";
import { HINT, LABEL_TEXT } from "@/styles/ui";

// Re-weighing ("VGM" as the warehouse uses the word): every LCL shipment is weighed on receipt —
// inbound cargo before its Receipt stamp, import cargo before its house is ticked off at the
// stripping tally. Weighed gross kg, who and when, an optional scale photo (gate files) and a note;
// compared with the declared weight (more than the company's tolerance off is a variance - a
// warehouse setting, 5 % when never set; the flag is the server's, set when it was weighed). A correction is a new
// re-weigh: the history stays and the latest counts. FCL cargo is not re-weighed here.

type Reweigh = interfaces.GateReweighItem;
const MAX_KG = 100_000;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const isImage = (f: GateFile) => /^image\//.test(f.fileType) || /\.(jpe?g|png|gif|webp|tiff?)$/i.test(f.fileName);

/** "1 234.5 kg" */
export const kgText = (kg: number) => `${nf(kg, kg % 1 ? 1 : 0)} kg`;

/** "1 234 kg · declared 1 180 kg · +4.6 %" */
export function reweighLine(r: Reweigh): string {
  return [kgText(r.weighedKg), r.declaredKg ? `declared ${kgText(r.declaredKg)}${r.declaredSource === "gate" ? " (gate)" : ""}` : "", pctText(r.variancePct)]
    .filter(Boolean)
    .join(" · ");
}

/** The re-weigh tag: green within tolerance, amber as a variance, grey when not compared. */
export function ReweighTag({ r }: { r: Pick<Reweigh, "weighedKg" | "variancePct" | "flagged"> }) {
  return (
    <Badge tone={r.flagged ? "a" : r.variancePct == null ? "" : "g"} title={r.flagged ? "Beyond the tolerance off the declared weight" : undefined}>
      Re-weighed {kgText(r.weighedKg)}
      {r.variancePct != null ? ` · ${pctText(r.variancePct)}` : ""}
      {r.flagged ? " · variance" : ""}
    </Badge>
  );
}

/** The gate job's re-weigh card: the weighing that counts, its history and "Re-weigh". */
export function ReweighSection({ m, informHref }: { m: GateMovement; /** Shipment Details, where Operations are informed of a variance. */ informHref?: string }) {
  const [open, setOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const { files } = useGateFiles(m.id);
  const preview = useGateFilePreview();
  const byId = new Map(files.map((f) => [f.id, f]));
  const r = m.reweigh;
  const left = !!m.impRelease || !!m.leftAt;
  if (!m.needsReweigh && !r) return null;
  const due = m.needsReweigh && !r;

  return (
    <Section
      title={TERMS.reweigh}
      icon={<DashboardOutlined />}
      extra={due ? <Badge tone="r">Required before the {m.visit === "výdej" ? "tick-off" : TERMS.receipt.toLowerCase()}</Badge> : r ? <ReweighTag r={r} /> : undefined}
    >
      {preview.modal}
      {r ? (
        <div className="text-[13px]">
          <div className="font-semibold text-slate-900">{reweighLine(r)}</div>
          <div className={`${HINT} mt-0.5`}>
            {formatDateTime(r.weighedAt)}
            {r.weighedBy ? ` · ${r.weighedBy}` : ""}
            {r.note ? ` — ${r.note}` : ""}
          </div>
          {r.fileIds.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-x-3">
              {r.fileIds.map((id) => byId.get(id)).map((f, i) => (f ? <FileLink key={f.id} file={f} onOpen={() => preview.open(f)} /> : <span key={i} className={HINT}>photo no longer stored</span>))}
            </div>
          )}
          {r.flagged && (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-700 flex flex-wrap items-center gap-2">
              <span>Beyond the tolerance off the declared weight.</span>
              {informHref && (
                <Link href={informHref} className={btnInline}>
                  Inform Operations
                </Link>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className={HINT}>
          LCL cargo is re-weighed on receipt —{" "}
          {m.visit === "výdej" ? "before its house is ticked off at the stripping tally." : `before the ${TERMS.receipt} stamp.`}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!m.archivedAt && !left && (
          <button type="button" className={due ? btnPrimary : btnDefault} onClick={() => setOpen(true)}>
            {r ? "Re-weigh again" : "Re-weigh"}
          </button>
        )}
        {m.reweighs.length > 1 && (
          <button type="button" className={btnInline} onClick={() => setShowHistory(!showHistory)} aria-expanded={showHistory}>
            {showHistory ? "Hide history" : `History (${m.reweighs.length})`}
          </button>
        )}
      </div>
      {showHistory && (
        <ul className="list-none m-0 mt-2 p-0 text-[12px] text-slate-700">
          {m.reweighs.map((x, i) => (
            <li key={x.id} className={`py-1 border-b border-slate-100 last:border-b-0 ${i > 0 ? "text-slate-400" : ""}`}>
              <span className="tabular-nums">{formatDateTime(x.weighedAt)}</span> · {reweighLine(x)}
              {x.weighedBy ? ` · ${x.weighedBy}` : ""}
              {x.note ? ` — ${x.note}` : ""}
              {i === 0 ? " (counts)" : ""}
            </li>
          ))}
        </ul>
      )}
      <ReweighModal open={open} movementId={m.id} label={m.positionRef || m.gateRef} declaredKg={m.weightKg} onClose={() => setOpen(false)} />
    </Section>
  );
}

/**
 * Records a re-weigh of one position (the gate job, the container page): weighed kg, a note and
 * scale photos — chosen from the position's gate files or uploaded here.
 */
export function ReweighModal({
  open,
  movementId,
  label,
  declaredKg,
  onClose,
  onDone,
}: {
  open: boolean;
  movementId: string;
  label: string;
  /** Shown as a hint only; the server compares with the shipment's declared weight. */
  declaredKg?: number | null;
  onClose: () => void;
  onDone?: (res: { movement: GateMovement; notice: string }) => void;
}) {
  const toast = useToast();
  const { reweigh } = useGateMovement(open ? movementId : undefined);
  const { files, upload } = useGateFiles(movementId);
  const [kg, setKg] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [fileIds, setFileIds] = useState<string[]>([]);
  // The id the weighing is sent with: the same weighing sent again (a retry after a lost answer)
  // adds no second one; a corrected one is a new weighing (writeId.ts).
  const sent = useRef<WriteId | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    setKg(null);
    setNote("");
    setFileIds([]);
    sent.current = null;
  }, [open]);
  const valid = kg != null && Number.isFinite(kg) && kg > 0 && kg <= MAX_KG;
  const photos = files.filter(isImage);

  const submit = async () => {
    // Enter in the kg field calls this too, past the OK button's loading state.
    if (!valid || reweigh.isPending) return;
    const weighing = { weighedKg: kg!, note: note.trim(), fileIds };
    sent.current = writeIdFor(sent.current, JSON.stringify(weighing), uuid);
    try {
      const res = await reweigh.mutateAsync({ ...weighing, clientRequestId: sent.current.id });
      if (res.notice) toast.notify({ type: /variance|More than /.test(res.notice) ? "warning" : "info", title: `Re-weighed ${kgText(kg!)}`, description: res.notice });
      else toast.success(`Re-weighed ${kgText(kg!)} — logged on the position`);
      onDone?.(res);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e, "Failed to record the re-weigh"));
    }
  };

  return (
    <Modal
      open={open}
      title={`Re-weigh ${label}`}
      okText="Record re-weigh"
      okButtonProps={{ disabled: !valid }}
      confirmLoading={reweigh.isPending}
      onCancel={onClose}
      onOk={submit}
      destroyOnHidden
      width={520}
    >
      <p className={`${HINT} mt-0`}>
        The weighed gross weight of the whole position. It is compared with the shipment&rsquo;s declared weight (more than the tolerance off is a variance). A correction is a new
        re-weigh: the history is kept and the latest counts.
      </p>
      <label className="flex flex-col gap-1">
        <span className={LABEL_TEXT}>Weighed gross kg</span>
        <DecimalInput
          autoFocus
          min={0}
          max={MAX_KG}
          step={0.1}
          precision={1}
          value={kg}
          onChange={(v) => setKg(v == null ? null : Number(v))}
          onPressEnter={submit}
          suffix="kg"
          className="!w-full"
          placeholder={declaredKg ? `gate figure ${nf(declaredKg)} kg` : undefined}
        />
      </label>
      <label className="flex flex-col gap-1 mt-3">
        <span className={LABEL_TEXT}>Note</span>
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={2000} value={note} placeholder="Scale, pallets weighed…" onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="mt-3">
        <div className="flex items-center gap-2 mb-1">
          <span className={LABEL_TEXT}>Scale photo ({fileIds.length} chosen)</span>
          <button type="button" className={`${btnInline} ml-auto`} disabled={upload.isPending} onClick={() => input.current?.click()}>
            {upload.isPending ? "Uploading…" : "Upload photo"}
          </button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > MAX_UPLOAD_BYTES) return toast.error(`${file.name} is larger than 25 MB`);
              try {
                const res = await upload.mutateAsync({ fileName: file.name, fileType: file.type || "image/jpeg", contentBase64: await fileToBase64(file), tag: "Scale" });
                setFileIds((ids) => [...ids, res.file.id].slice(0, 20));
              } catch (err) {
                toast.error(errorMessage(err, `Failed to upload ${file.name}`));
              }
            }}
          />
        </div>
        {photos.length === 0 ? (
          <div className={HINT}>No photos on this position yet.</div>
        ) : (
          <Checkbox.Group value={fileIds} onChange={(v) => setFileIds((v as string[]).slice(0, 20))} className="!flex !flex-col max-h-[160px] overflow-y-auto">
            {photos.map((f) => (
              <Checkbox key={f.id} value={f.id}>
                {f.tag ? `${f.tag} · ` : ""}
                {f.fileName}
              </Checkbox>
            ))}
          </Checkbox.Group>
        )}
      </div>
    </Modal>
  );
}
