"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, InputNumber, Modal, Segmented, Select, Tag } from "antd";
import { CameraOutlined, DeleteOutlined, FileSearchOutlined, PlusOutlined, PrinterOutlined } from "@ant-design/icons";
import { useGateFilePreview, useGateFiles, useGateFileUrl, type GateFile, type GateMovement } from "@/hooks/useGateLog";
import { useWarehouseContainers } from "@/hooks/useWarehouseRecords";
import { useToast } from "@/lib/toast";
import { useListKeys } from "@/hooks/useListKeys";
import { fileToBase64 } from "@/lib/files";
import { escapeHtml } from "@/lib/html";
import { formatDateTime } from "@/lib/date";
import { containerNumberInput, isValidContainerNumber, normalizeContainerNumber } from "@/lib/container";
import type { interfaces } from "@/lib/api/client";
import { Badge } from "@/components/Badge";
import { DecimalInput } from "@/components/DecimalInput";
import { HINT, LABEL_TEXT, REF, TD, TH } from "@/styles/ui";
import {
  EXPECTED_FILE_BYTES,
  INNER_FLAGS,
  OUTER_PACKINGS,
  VISUAL_FLAGS,
  errorMessage,
  requiredSurveyPhase,
  type SurveyPhaseKey,
} from "../../_lib/gate";
import { blankLine, blankSurvey, lineFilled, pickInput, pieceCount, surveyPhotoCheck, type SurveyInput, type SurveyLine } from "../../_lib/survey";
import { fmtSize, Section } from "./fields";
// The equipment types the container form and the Containers filter use, reefer, 40' OT and 20' FR
// among them (mock council S11-4).
import { EQUIPMENT_TYPES } from "@/app/warehouse/_lib/containerPlan";
import { ExceptionsPanel } from "./ExceptionsPanel";
import { ReasonModal } from "./ReleaseGatesPanel";
import { useAuth } from "@/lib/auth/AuthContext";
import { isManager } from "../../_lib/gate";
import { EVIDENCE_REASON_MIN, evidenceLocked } from "../../_lib/steps";
import { storedSurveyFor } from "../../_lib/surveyEvidence";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const ACCEPT = "image/*,application/pdf,.tif,.tiff,.doc,.docx,.xls,.xlsx,.txt,.csv";

const PHASE_OPTIONS = [
  { value: "receipt", label: "Receipt — gate in" },
  { value: "release", label: "Release — gate out" },
];

const isImage = (f: GateFile) => f.fileType.startsWith("image/");

const readBase64 = fileToBase64;

interface SurveyTabProps {
  m: GateMovement;
  /** `evidenceReason`: a manager's reason to save over a pass of cargo that has left. */
  saveSurvey: (survey: SurveyInput, evidenceReason?: string) => Promise<unknown>;
}

const EVIDENCE_MANAGER_ONLY = "This is evidence of cargo that has left — only a manager changes it now, with a reason";

export function SurveyTab({ m, saveSurvey }: SurveyTabProps) {
  const toast = useToast();
  // antd's static Modal.confirm does not render under React 19; the hook version does.
  const [modal, modalHolder] = Modal.useModal();
  const { files, upload, remove } = useGateFiles(m.id);
  // Containers live in the warehouse container register; adding one here registers it on this position.
  const { create: addContainer } = useWarehouseContainers();
  const [chosenContainer, setContainer] = useState(m.containers[0]?.number ?? "");
  // A container removed elsewhere falls back to the first one.
  const container = !chosenContainer || m.containers.some((c) => c.number === chosenContainer) ? chosenContainer : (m.containers[0]?.number ?? "");
  // Receipt and release are separate passes per container; opens on the pass due now.
  const [phase, setPhase] = useState<SurveyPhaseKey>(requiredSurveyPhase(m) ?? "receipt");
  const [dialogOpen, setDialogOpen] = useState(false);
  const photosRef = useRef<HTMLDivElement>(null);

  // Once the cargo has left, a container with no survey of a pass shows the pass surveyed at position level (WHC-0984).
  const stored = storedSurveyFor(m, container, phase);
  // Seeded from the stored survey, saved for the container on screen (a position-level one shown for it included).
  const draftOf = () => (stored ? { ...pickInput(stored), container } : blankSurvey(container, phase));
  const [draft, setDraft] = useState<SurveyInput>(draftOf);
  // A fresh draft when switching container or pass (set while rendering, React's way of resetting
  // state on a change); own saves echo back the same values and don't reset it.
  const formKey = `${container}|${phase}`;
  const [draftFor, setDraftFor] = useState(formKey);
  if (draftFor !== formKey) {
    setDraftFor(formKey);
    setDraft(draftOf());
  }
  const lineKeys = useListKeys(draft.lines.length);

  // Evidence of cargo that has left (Owl Council 2, C6): a pass already surveyed and the photos are
  // changed by a manager only, with a reason - asked once for the survey, then sent with its saves.
  const { user } = useAuth();
  const manager = isManager(user);
  const left = evidenceLocked(m);
  const [evidenceReason, setEvidenceReason] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<{ kind: "survey" } | { kind: "file"; file: GateFile } | null>(null);
  const surveyLocked = left && !!stored && evidenceReason === null;

  const pieces = m.colli;
  const persist = (next: SurveyInput) => {
    if (surveyLocked) {
      toast.warning(manager ? "This survey is evidence of cargo that has left — use Correct with a reason first" : EVIDENCE_MANAGER_ONLY);
      return;
    }
    setDraft(next);
    saveSurvey(next, left && stored ? (evidenceReason ?? undefined) : undefined).catch((e) => toast.error(errorMessage(e, "Failed to save the survey")));
  };
  const setLine = (i: number, patch: Partial<SurveyLine>, immediate = true) => {
    const next = { ...draft, lines: draft.lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)) };
    if (immediate) persist(next);
    else setDraft(next);
  };

  const surveyed = (number: string) => !!storedSurveyFor(m, number, phase);
  const surveyedCount = m.containers.filter((c) => surveyed(c.number)).length;
  const containerPhotos = files.filter((f) => isImage(f) && f.container === container).length;
  const photoCheck = surveyPhotoCheck(draft.lines, containerPhotos);
  const flagCount = photoCheck.flags;
  const canAddLine = draft.lines.length > 0 && lineFilled(draft.lines[draft.lines.length - 1]!);

  const printSurvey = () => {
    if (photoCheck.short) {
      toast.warning(photoCheck.text);
      return;
    }
    const w = window.open("", "_blank", "width=860,height=900");
    if (!w) return;
    const row = (k: string, v: string) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v || "—")}</td></tr>`;
    const lines = draft.lines
      .map(
        (l) =>
          `<tr><td>${l.qty ?? "—"}</td><td>${escapeHtml(l.outerPacking || "—")}</td><td>${escapeHtml(l.visual.join(", ") || "—")}</td><td>${escapeHtml(l.inner.join(", ") || "—")}</td></tr>`,
      )
      .join("");
    w.document.write(`<!doctype html><html><head><title>Survey ${escapeHtml(m.gateRef)}</title>
      <style>body{font-family:Arial,sans-serif;font-size:12px;margin:32px;color:#1e293b}h1{font-size:20px;margin:0 0 4px}
      table{border-collapse:collapse;width:100%;margin-top:16px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}
      th{color:#64748b;font-size:11px;text-transform:uppercase}.kv th{width:220px}.sig{display:flex;gap:24px;margin-top:48px}
      .sig div{flex:1;border-top:1px solid #1e293b;padding-top:6px}</style></head><body>
      <h1>${escapeHtml(m.gateRef)} — Cargo survey (${phase === "release" ? "release" : "receipt"})</h1>
      <div>Customer ${escapeHtml(m.customer || "—")} · Container ${escapeHtml(container || "position level")}</div>
      <table class="kv">
        ${row("Survey pass", draft.phase)}
        ${row("Damaged colli", pieces > 0 ? `${draft.damaged} of ${pieces}` : `${draft.damaged} (colli unknown)`)}
        ${row("Lost / missing colli", pieces > 0 ? `${draft.lost} of ${pieces}` : `${draft.lost} (colli unknown)`)}
      </table>
      <table><thead><tr><th>Number</th><th>Outer packing</th><th>Visual condition</th><th>Inner content</th></tr></thead><tbody>${lines}</tbody></table>
      <table class="kv">
        ${row("Driver's note related to survey", draft.driverNote)}
        ${row("Warehouse note", draft.warehouseNote)}
        ${row("Photos", String(containerPhotos))}
        ${row("Surveyed", stored ? `${formatDateTime(stored.surveyedAt)}${stored.surveyedBy ? ` · ${stored.surveyedBy}` : ""}` : "not saved")}
      </table>
      <div class="sig"><div>Delivering driver</div><div>Warehouse surveyor</div><div>Collecting driver</div></div>
      </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  };

  return (
    <div className="space-y-5">
      {modalHolder}
      <ReasonModal
        open={!!reasonFor}
        title={reasonFor?.kind === "file" ? `Remove ${reasonFor.file.fileName}?` : "Correct the survey"}
        hint={
          reasonFor?.kind === "file"
            ? "The cargo has left: this file is evidence. It is taken off the record; who removed it and why is kept in History."
            : "The cargo has left: this survey is evidence. Your changes are saved over it; what it said before, who changed it and why is kept in History."
        }
        okText={reasonFor?.kind === "file" ? "Remove" : "Correct"}
        danger={reasonFor?.kind === "file"}
        minLength={EVIDENCE_REASON_MIN}
        onClose={() => setReasonFor(null)}
        onSubmit={async (reason) => {
          if (reasonFor?.kind !== "file") return setEvidenceReason(reason);
          // The refusal is shown and rethrown: the dialog stays open with the reason typed.
          await remove.mutateAsync({ fileId: reasonFor.file.id, reason }).catch((e) => {
            toast.error(errorMessage(e, "Failed to remove the file"));
            throw e;
          });
        }}
      />
      <Section
        title="Cargo survey"
        icon={<FileSearchOutlined />}
        bodyClassName="p-0"
        extra={
          <>
            <Button size="small" icon={<PrinterOutlined />} onClick={printSurvey}>
              Print survey
            </Button>
            <Button size="small" type="primary" icon={<CameraOutlined />} onClick={() => photosRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              Photos &amp; documents <span className="tabular-nums">{files.length}</span>
            </Button>
          </>
        }
      >
        {/* container */}
        <div className="flex items-center gap-3 flex-wrap px-4 py-3 border-b border-slate-100">
          <div className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
            <span className={LABEL_TEXT}>Container</span>
            <span className={`${REF} font-semibold text-[13px] text-slate-900`}>{container || "Position level"}</span>
            <span className="text-[12px] text-slate-400">
              {m.containers.length ? `· ${surveyedCount} of ${m.containers.length} surveyed on ${phase}` : "· no container recorded"}
            </span>
          </div>
          <Button size="small" type="link" className="!px-0" onClick={() => setDialogOpen(true)}>
            {m.containers.length ? "Change container" : "Add container"}
          </Button>
          <Segmented
            size="small"
            className="ml-auto max-w-full [&_.ant-segmented-group]:flex-wrap"
            aria-label="Survey pass"
            value={phase}
            options={PHASE_OPTIONS}
            onChange={(v) => setPhase(v as SurveyPhaseKey)}
          />
        </div>

        {left && stored && (
          <div className="flex items-center gap-3 flex-wrap px-4 py-2 border-b border-slate-100 bg-amber-50 text-[13px] text-amber-900" role="note">
            <span>
              {evidenceReason === null
                ? `This survey${stored.container !== container ? " (made at position level, before the cargo was stuffed)" : ""} is evidence of cargo that has left: it is no longer changed, except by a manager with a reason.`
                : `Being corrected by a manager — reason: ${evidenceReason}. Every change is kept in History.`}
            </span>
            {manager && evidenceReason === null && (
              <Button size="small" onClick={() => setReasonFor({ kind: "survey" })}>
                Correct with a reason…
              </Button>
            )}
          </div>
        )}

        {/* survey result */}
        <div className={`px-4 py-3 border-b border-slate-100 ${surveyLocked ? "pointer-events-none opacity-60" : ""}`}>
          <div className={`${LABEL_TEXT} mb-2`}>Survey result</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <div className={`${HINT} mb-1`}>Damaged colli</div>
              <PieceInput value={draft.damaged} max={pieces} onSave={(v) => persist({ ...draft, damaged: v })} />
            </div>
            <div>
              <div className={`${HINT} mb-1`}>Lost / missing colli</div>
              <PieceInput value={draft.lost} max={pieces} onSave={(v) => persist({ ...draft, lost: v })} />
            </div>
            <div>
              <div className={`${HINT} mb-1`}>Survey pass</div>
              <div className="text-[13px] font-semibold text-slate-900 py-1">{draft.phase}</div>
            </div>
          </div>
        </div>

        {/* survey lines */}
        <div className={`px-4 py-3 border-b border-slate-100 ${surveyLocked ? "pointer-events-none opacity-60" : ""}`}>
          <div className={`${LABEL_TEXT} mb-2`}>Survey lines</div>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full min-w-[820px] border-collapse">
              <colgroup>
                <col className="w-[90px]" />
                <col className="w-[180px]" />
                <col />
                <col />
                <col className="w-[44px]" />
              </colgroup>
              <thead>
                <tr>
                  {["Number", "Outer packing", "Visual condition", "Inner content"].map((h) => (
                    <th key={h} className={TH}>
                      {h}
                    </th>
                  ))}
                  <th className={`${TH} !text-right`}>
                    <Button
                      size="small"
                      type="text"
                      icon={<PlusOutlined />}
                      disabled={!canAddLine}
                      title={canAddLine ? "Add another line" : "Fill in number and outer packing first"}
                      aria-label="Add another line"
                      onClick={() => persist({ ...draft, lines: [...draft.lines, blankLine()] })}
                    />
                  </th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0">
                {draft.lines.map((l, i) => (
                  <tr key={lineKeys.keys[i]}>
                    <td className={TD}>
                      <DecimalInput
                        size="small"
                        min={0}
                        controls={false}
                        placeholder="0"
                        aria-label="Number of packages"
                        className="w-full tabular-nums"
                        value={l.qty}
                        onChange={(v) => setLine(i, { qty: v == null ? null : Math.max(0, Math.floor(Number(v))) }, false)}
                        onBlur={() => persist(draft)}
                      />
                    </td>
                    <td className={TD}>
                      <Select
                        size="small"
                        allowClear
                        placeholder="—"
                        aria-label="Outer packing"
                        className="w-full"
                        value={l.outerPacking || undefined}
                        options={OUTER_PACKINGS.map((p) => ({ value: p, label: p }))}
                        onChange={(v) => setLine(i, { outerPacking: v ?? "" })}
                      />
                    </td>
                    <td className={TD}>
                      <FlagSelect value={l.visual} options={VISUAL_FLAGS} tone="red" onChange={(v) => setLine(i, { visual: v })} />
                    </td>
                    <td className={TD}>
                      <FlagSelect value={l.inner} options={INNER_FLAGS} tone="blue" onChange={(v) => setLine(i, { inner: v })} />
                    </td>
                    <td className={`${TD} text-right`}>
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                        disabled={draft.lines.length === 1}
                        title="Remove this line"
                        aria-label="Remove this line"
                        onClick={() => {
                          lineKeys.remove(i);
                          persist({ ...draft, lines: draft.lines.filter((_, idx) => idx !== i) });
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={`${HINT} mt-2 mb-0`}>
            {flagCount === 0
              ? "No condition flags — the survey can be closed as clean."
              : `${flagCount} flag${flagCount > 1 ? "s" : ""} selected — each flag requires at least one photo before the survey can be printed.`}
          </p>
        </div>

        {/* notes */}
        <div className="px-4 py-3">
          <div className={`${LABEL_TEXT} mb-2`}>Notes</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className={`${HINT} mb-1`}>Driver&apos;s note related to survey</div>
              <Input.TextArea
                autoSize={{ minRows: 3, maxRows: 8 }}
                value={draft.driverNote}
                readOnly={surveyLocked}
                className={surveyLocked ? "opacity-60" : ""}
                onChange={(e) => setDraft({ ...draft, driverNote: e.target.value })}
                onBlur={() => (stored?.driverNote ?? "") !== draft.driverNote && persist(draft)}
              />
            </div>
            <div>
              <div className={`${HINT} mb-1`}>Warehouse note</div>
              <Input.TextArea
                autoSize={{ minRows: 3, maxRows: 8 }}
                value={draft.warehouseNote}
                readOnly={surveyLocked}
                className={surveyLocked ? "opacity-60" : ""}
                onChange={(e) => setDraft({ ...draft, warehouseNote: e.target.value })}
                onBlur={() => (stored?.warehouseNote ?? "") !== draft.warehouseNote && persist(draft)}
              />
            </div>
          </div>
        </div>
      </Section>

      {/* What the survey found can become a damage / short exception — the cargo is then on hold. */}
      <ExceptionsPanel m={m} survey={{ container, phase: draft.phase, damaged: draft.damaged, lost: draft.lost }} />

      <div ref={photosRef}>
        <PhotosSection
          movementId={m.id}
          files={files}
          container={container}
          pieces={pieces}
          uploading={upload.isPending}
          onUpload={async (list, tag) => {
            for (const file of Array.from(list)) {
              if (file.size > MAX_UPLOAD_BYTES) {
                toast.error(`${file.name} is larger than 25 MB`);
                continue;
              }
              try {
                const contentBase64 = await readBase64(file);
                const autoTag = file.type.startsWith("image/") ? "CTN" : "DOC";
                await upload.mutateAsync({ fileName: file.name, fileType: file.type, contentBase64, container, tag: tag || autoTag });
              } catch (e) {
                toast.error(errorMessage(e, `Failed to upload ${file.name}`));
              }
            }
          }}
          onDelete={(file) => {
            // Once the cargo has left a file is evidence: a manager removes it, with a reason.
            if (left) {
              if (manager) setReasonFor({ kind: "file", file });
              else toast.warning(EVIDENCE_MANAGER_ONLY);
              return;
            }
            modal.confirm({
              title: `Remove ${file.fileName}?`,
              content: "The file is taken off this movement. Who removed it is kept in History.",
              okText: "Remove",
              okButtonProps: { danger: true },
              onOk: () => remove.mutateAsync({ fileId: file.id }).catch((e) => toast.error(errorMessage(e, "Failed to remove the file"))),
            });
          }}
        />
      </div>

      <ContainerDialog
        open={dialogOpen}
        containers={m.containers}
        surveyed={surveyed}
        phase={phase}
        current={container}
        onClose={() => setDialogOpen(false)}
        onOpen={(number) => {
          setContainer(number);
          setDialogOpen(false);
        }}
        onAdd={(c) =>
          addContainer({ movementId: m.id, number: c.number, equipment: c.type, direction: m.handling === "Export" ? "Loading" : "Unloading" }).catch((e) =>
            toast.error(errorMessage(e, "Failed to add the container")),
          )
        }
      />
    </div>
  );
}

function FlagSelect({ value, options, tone, onChange }: { value: string[]; options: string[]; tone: "red" | "blue"; onChange: (v: string[]) => void }) {
  return (
    <Select
      mode="multiple"
      size="small"
      allowClear
      placeholder="—"
      className="w-full"
      maxTagCount="responsive"
      value={value}
      options={options.map((o) => ({ value: o, label: o }))}
      onChange={onChange}
      tagRender={({ label: text, closable, onClose }) => (
        <Tag color={tone} closable={closable} onClose={onClose} className="!mr-1 !text-[11px]">
          {text}
        </Tag>
      )}
    />
  );
}

// Capped at the piece count only when it is known (> 0); with no count, damage and
// shortage can still be recorded (same rule as the server).
interface PieceInputProps {
  value: number;
  max: number;
  onSave: (v: number) => void;
}

function PieceInput({ value, max, onSave }: PieceInputProps) {
  const [draft, setDraft] = useState<number | null>(value);
  // A new stored value replaces what is shown (set while rendering, not in an effect).
  const [shownFor, setShownFor] = useState(value);
  if (shownFor !== value) {
    setShownFor(value);
    setDraft(value);
  }
  const known = max > 0;
  return (
    <span className="inline-flex items-center gap-2">
      {/* No min/max on the input: antd would clamp only during the blur, after this handler has
          read the old value (WC-0355). The blur caps what was typed itself. */}
      <InputNumber
        size="small"
        controls={false}
        className="w-[90px] tabular-nums"
        value={draft}
        onChange={(v) => setDraft(v == null ? null : Number(v))}
        onBlur={(e) => {
          const capped = pieceCount(e.target.value, max, draft);
          setDraft(capped);
          if (capped !== value) onSave(capped);
        }}
      />
      <span className={HINT}>{known ? `of ${max} colli` : "colli unknown"}</span>
    </span>
  );
}

function PhotosSection({
  movementId,
  files,
  container,
  pieces,
  uploading,
  onUpload,
  onDelete,
}: {
  movementId: string;
  files: GateFile[];
  container: string;
  pieces: number;
  uploading: boolean;
  onUpload: (files: FileList | File[], tag: string) => Promise<void>;
  onDelete: (file: GateFile) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [tag, setTag] = useState("");
  const preview = useGateFilePreview();
  const total = files.reduce((a, f) => a + f.fileSize, 0);

  return (
    <Section
      title="Photos & documents"
      icon={<CameraOutlined />}
      bodyClassName="p-0"
      extra={
        <>
          <Select
            size="small"
            value={tag}
            onChange={setTag}
            popupMatchSelectWidth={false}
            className="w-[150px]"
            options={[
              { value: "", label: "Tag new files: auto" },
              { value: "CTN", label: "CTN — container" },
              { value: "DOC", label: "DOC — document" },
              ...Array.from({ length: pieces }, (_, i) => ({ value: `PC ${i + 1}`, label: `PC ${i + 1} — piece` })),
            ]}
          />
          <span>{uploading ? "uploading…" : `${files.length} file${files.length === 1 ? "" : "s"} · ${fmtSize(total)}`}</span>
        </>
      }
    >
      {/* Outside the drop area, so nothing dragged over the open preview is taken for an upload. */}
      {preview.modal}
      <div
        className={`grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2.5 p-4 ${drag ? "outline-2 outline-dashed outline-indigo-400 -outline-offset-4 rounded-xl" : ""}`}
        onDragEnter={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (e.dataTransfer.files.length) onUpload(e.dataTransfer.files, tag);
        }}
      >
        {files.map((f) => (
          <FileCard key={f.id} movementId={movementId} file={f} onOpen={() => preview.open(f)} onDelete={() => onDelete(f)} />
        ))}
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="min-h-[120px] border-[1.5px] border-dashed border-slate-300 rounded-lg bg-transparent text-xs font-semibold text-slate-400 hover:border-indigo-400 hover:text-indigo-600 cursor-pointer"
        >
          + Add photo
          <br />
          or document
          {container && <span className="block font-normal mt-1">to {container}</span>}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept={ACCEPT}
          onChange={(e) => {
            if (e.target.files?.length) onUpload(Array.from(e.target.files), tag);
            e.target.value = "";
          }}
        />
      </div>
      <div className="px-4 pb-4">
        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.min(100, Math.round((total / EXPECTED_FILE_BYTES) * 100))}%` }} />
        </div>
        <div className={`flex justify-between gap-2 flex-wrap ${HINT} mt-1.5`}>
          <span>{fmtSize(total)} used of the 20 MB expected per shipment</span>
          <span className="tabular-nums">jpg ≈ 400 kB · pdf / tiff / png</span>
        </div>
      </div>
    </Section>
  );
}

// A stored file as a card (a picture with its thumbnail); the card is a button that shows the file
// in the app's preview, and × beside it removes the file.
function FileCard({ movementId, file, onOpen, onDelete }: { movementId: string; file: GateFile; onOpen: () => void; onDelete: () => void }) {
  const image = isImage(file);
  const { data: url } = useGateFileUrl(movementId, file, image);
  // A picture this browser can't draw (HEIC outside Safari) shows its extension instead.
  const [broken, setBroken] = useState(false);

  const ext = file.fileName.includes(".") ? file.fileName.split(".").pop()!.toUpperCase().slice(0, 4) : "FILE";

  return (
    <div className="group relative flex flex-col border border-slate-200 rounded-lg overflow-hidden bg-white hover:border-indigo-400 transition-colors">
      <button
        type="button"
        onClick={onOpen}
        title={file.uploadedBy ? `Preview ${file.fileName} · uploaded by ${file.uploadedBy}` : `Preview ${file.fileName}`}
        aria-label={`Preview ${file.fileName}`}
        // The focus ring is drawn around the card (a ring, not an outline, which the picture inside would cover).
        className="flex flex-col w-full p-0 border-0 bg-transparent text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 rounded-lg"
      >
        <span
          className={`relative w-full aspect-[4/3] grid place-items-center text-[11px] font-bold tracking-wider text-slate-400 ${
            file.tag.startsWith("PC") ? "bg-gradient-to-br from-red-50 to-slate-50" : "bg-gradient-to-br from-slate-50 to-slate-100"
          }`}
        >
          {file.tag && (
            <Badge className="absolute top-1.5 left-1.5 z-10">{file.tag}</Badge>
          )}
          {image && url && !broken ? (
            // Local object URL of the stored bytes — next/image can't optimise it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={file.fileName} onError={() => setBroken(true)} className="w-full h-full object-cover" />
          ) : (
            ext
          )}
        </span>
        <span className="block w-full px-2 py-1.5 text-[12px]">
          <span className="block font-semibold text-slate-900 truncate" title={file.fileName}>
            {file.fileName.replace(/\.[^.]+$/, "")}
          </span>
          <span className="block tabular-nums text-slate-400">{fmtSize(file.fileSize)}</span>
          {file.uploadedBy && (
            <span className="block text-slate-500 truncate" title={`Uploaded by ${file.uploadedBy}`}>
              by {file.uploadedBy}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        title={`Remove ${file.fileName}`}
        aria-label={`Remove ${file.fileName}`}
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        className="absolute top-1.5 right-1.5 z-10 w-5 h-5 rounded-full border border-slate-200 bg-white text-slate-400 text-xs leading-none grid place-items-center p-0 cursor-pointer opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-600 hover:border-red-400"
      >
        ×
      </button>
    </div>
  );
}

function ContainerDialog({
  open,
  containers,
  surveyed,
  phase,
  current,
  onClose,
  onOpen,
  onAdd,
}: {
  open: boolean;
  containers: interfaces.GateContainer[];
  surveyed: (number: string) => boolean;
  phase: SurveyPhaseKey;
  current: string;
  onClose: () => void;
  onOpen: (number: string) => void;
  onAdd: (c: { number: string; type: string }) => void;
}) {
  const [picked, setPicked] = useState(current);
  const [number, setNumber] = useState("");
  const [type, setType] = useState<string>(EQUIPMENT_TYPES[2]!);
  useEffect(() => {
    if (open) setPicked(current);
  }, [open, current]);

  // Only a complete number (4 letters + 7 digits) can be added, and only once: a number
  // recorded before in another form ("MSKU 123456-7") counts as the same.
  const complete = number !== "" && isValidContainerNumber(number);
  const add = () => {
    if (!complete || containers.some((c) => normalizeContainerNumber(c.number) === number)) return;
    onAdd({ number, type });
    setPicked(number);
    setNumber("");
  };

  return (
    <Modal
      open={open}
      title="Select container"
      onCancel={onClose}
      width={460}
      okText="Open survey"
      okButtonProps={{ disabled: !picked && containers.length > 0 }}
      onOk={() => onOpen(picked)}
    >
      <div className="flex flex-col -mx-2 max-h-[50vh] overflow-auto">
        {containers.length === 0 && <div className={`py-6 text-center ${HINT}`}>No containers recorded on this movement yet.</div>}
        {containers.map((c) => (
          <button
            key={c.number}
            type="button"
            aria-current={picked === c.number}
            onClick={() => setPicked(c.number)}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border-0 text-left cursor-pointer ${
              picked === c.number ? "bg-indigo-50" : "bg-transparent hover:bg-slate-50"
            }`}
          >
            <span className={`${REF} font-semibold text-[13px] flex-1 text-slate-900`}>{c.number}</span>
            <span className={HINT}>
              {c.type} · {phase} {surveyed(c.number) ? "surveyed" : "survey pending"}
            </span>
          </button>
        ))}
      </div>
      <div className="flex gap-2 pt-3 mt-2 border-t border-slate-100">
        <Input size="small" placeholder="MSKU1234565" value={number} onChange={(e) => setNumber(containerNumberInput(e.target.value, number))} onPressEnter={add} />
        <Select size="small" className="w-[110px] shrink-0" value={type} onChange={setType} options={EQUIPMENT_TYPES.map((t) => ({ value: t, label: t }))} />
        <Button size="small" onClick={add} disabled={!complete}>
          Add
        </Button>
      </div>
    </Modal>
  );
}
