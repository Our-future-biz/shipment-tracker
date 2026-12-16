"use client";

import { useState } from "react";
import { Input } from "antd";
import { useGateFiles, type GateMovement } from "@/hooks/useGateLog";
import { useListKeys } from "@/hooks/useListKeys";
import { useToast } from "@/lib/toast";
import { formatDateTime } from "@/lib/date";
import { InfoRow } from "@/components/InfoRow";
import { INNER_FLAGS, OUTER_PACKINGS, VISUAL_FLAGS, requiredSurveyPhase, surveyTargets, type SurveyPhaseKey } from "@/app/warehouse-concept/gate-log/_lib/gate";
import { evidenceLocked } from "@/app/warehouse-concept/gate-log/_lib/steps";
import { blankLine, blankSurvey, lineFilled, pickInput, surveyPhotoCheck, type SurveyInput, type SurveyLine } from "@/app/warehouse-concept/gate-log/_lib/survey";
import { storedSurveyFor } from "@/app/warehouse-concept/gate-log/_lib/surveyEvidence";
import { LABEL_TEXT, REF } from "@/styles/ui";
import { useFloorQueue } from "../_lib/useFloorQueue";
import { Chip, FloorCard, Stepper, bigDanger, bigDefault, bigPrimary } from "./floorUi";
import { FloorBack } from "./FloorBack";
import { CameraButton, useTakePhoto } from "./FloorPhotos";

type Survey = GateMovement["surveys"][number];

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

// The survey of the pass due now (receipt after the gate-in, release after the WH release or
// gate-out), one container per screen. The same survey as the gate job's Survey tab; saved with
// one button (kept on the phone and sent later when offline). Damaged or lost pieces offer to
// record an exception, which puts the cargo on hold. A pass already surveyed of cargo that has left
// is evidence: shown as saved, not changed here (a manager corrects it on the Survey tab, with a reason).
interface FloorSurveyProps {
  m: GateMovement;
  onBack: () => void;
  onRecordException: () => void;
}

export function FloorSurvey({ m, onBack, onRecordException }: FloorSurveyProps) {
  const phase = requiredSurveyPhase(m);
  const targets = surveyTargets(m);
  // As the Survey tab shows them: once the cargo has left, a container with no survey of its own has the pass surveyed at position level.
  const [container, setContainer] = useState(targets.find((c) => phase && !storedSurveyFor(m, c, phase)) ?? targets[0] ?? "");
  const stored = phase ? storedSurveyFor(m, container, phase) : undefined;
  // Which container + pass was saved on this screen (survives the form's remount after the save).
  const [savedFor, setSavedFor] = useState<string | null>(null);

  if (!phase) {
    return (
      <div className="flex flex-col gap-4">
        <FloorBack onBack={onBack} title="Survey" />
        <FloorCard>
          <div className="text-[14px] text-slate-500">The survey starts once the cargo has arrived (gate-in).</div>
        </FloorCard>
      </div>
    );
  }

  const formKey = `${container}|${phase}`;
  // A fresh form per container and pass; it starts from the stored survey, and starts again once
  // when a stored survey first arrives (another phone, or the list loading late). Own saves don't
  // remount it, so nothing being typed is reset.
  return (
    <FloorSurveyForm
      key={`${formKey}|${stored ? "stored" : "new"}`}
      m={m}
      phase={phase}
      targets={targets}
      container={container}
      onContainer={setContainer}
      stored={stored}
      saved={savedFor === formKey}
      onSaved={() => setSavedFor(formKey)}
      onBack={onBack}
      onRecordException={onRecordException}
    />
  );
}

interface FloorSurveyFormProps extends FloorSurveyProps {
  phase: SurveyPhaseKey;
  targets: string[];
  container: string;
  onContainer: (container: string) => void;
  stored: GateMovement["surveys"][number] | undefined;
  saved: boolean;
  onSaved: () => void;
}

function FloorSurveyForm({ m, phase, targets, container, onContainer, stored, saved, onSaved, onBack, onRecordException }: FloorSurveyFormProps) {
  const toast = useToast();
  const q = useFloorQueue();
  const [draft, setDraft] = useState<SurveyInput>(() => (stored ? { ...pickInput(stored), container } : blankSurvey(container, phase)));
  const [saving, setSaving] = useState(false);
  const [shooting, setShooting] = useState(false);
  const { files } = useGateFiles(m.id);
  const take = useTakePhoto(m);
  const lineKeys = useListKeys(draft.lines.length);

  const setLine = (i: number, patch: Partial<SurveyLine>) => setDraft({ ...draft, lines: draft.lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)) });
  const pieces = m.colli;
  const last = draft.lines[draft.lines.length - 1];
  // Photos of this container: stored ones and ones still waiting to send from this phone.
  const containerPhotos =
    files.filter((f) => f.fileType.startsWith("image/") && f.container === container).length +
    q.items.filter((i) => i.kind === "photo" && i.movementId === m.id && i.state !== "failed" && i.payload.container === container).length;
  const photoCheck = surveyPhotoCheck(draft.lines, containerPhotos);

  const save = async () => {
    setSaving(true);
    try {
      const res = await q.submit({
        kind: "survey",
        movement: m,
        label: `Survey (${phase}${container ? `, ${container}` : ""})`,
        payload: { survey: draft },
      });
      if (res.type === "sent") {
        if (res.outcome === "newer_exists") toast.warning(res.notice || "A later survey of this container is kept — this one was not saved");
        else toast.success("Survey saved");
        onSaved();
      } else if (res.type === "queued") {
        toast.info("Survey kept on the phone — waiting to send");
        onSaved();
      } else toast.error(res.type === "refused" ? res.error : "Failed to save the survey");
    } finally {
      setSaving(false);
    }
  };

  const head = (
    <>
      <FloorBack onBack={onBack} title={`Survey — ${phase === "release" ? "release" : "receipt"} pass`} />

      {targets.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Container">
          {targets.map((c) => (
            <Chip key={c} on={c === container} onClick={() => onContainer(c)}>
              {storedSurveyFor(m, c, phase) ? "✓ " : ""}
              {c || "Position"}
            </Chip>
          ))}
        </div>
      )}
      <div className="text-[14px] text-slate-500">
        {container ? (
          <>
            Container <span className={`${REF} font-semibold text-slate-900`}>{container}</span>
          </>
        ) : (
          "Position level (no container recorded)"
        )}
        {stored ? ` · last saved ${formatDateTime(stored.surveyedAt)}${stored.surveyedBy ? ` · ${stored.surveyedBy}` : ""}` : ""}
      </div>
    </>
  );

  // Evidence of cargo that has left: the server takes no save over it from the floor (no manager's reason comes with it).
  if (stored && evidenceLocked(m)) {
    return (
      <div className="flex flex-col gap-4">
        {head}
        <StoredSurvey survey={stored} positionLevel={stored.container !== container} pieces={pieces} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {head}

      {draft.lines.map((l, i) => (
        <FloorCard key={lineKeys.keys[i]} title={draft.lines.length > 1 ? `Line ${i + 1}` : "Packages"}>
          <div className="flex flex-col gap-3">
            <Stepper label="Number" value={l.qty ?? 0} onChange={(v) => setLine(i, { qty: v })} />
            <div>
              <div className={`mb-1.5 ${LABEL_TEXT}`}>Outer packing</div>
              <div className="flex flex-wrap gap-2">
                {OUTER_PACKINGS.map((p) => (
                  <Chip key={p} on={l.outerPacking === p} onClick={() => setLine(i, { outerPacking: l.outerPacking === p ? "" : p })}>
                    {p}
                  </Chip>
                ))}
              </div>
            </div>
            <div>
              <div className={`mb-1.5 ${LABEL_TEXT}`}>Visual condition</div>
              <div className="flex flex-wrap gap-2">
                {VISUAL_FLAGS.map((f) => (
                  <Chip key={f} tone="red" on={l.visual.includes(f)} onClick={() => setLine(i, { visual: toggle(l.visual, f) })}>
                    {f}
                  </Chip>
                ))}
              </div>
            </div>
            <div>
              <div className={`mb-1.5 ${LABEL_TEXT}`}>Inner content</div>
              <div className="flex flex-wrap gap-2">
                {INNER_FLAGS.map((f) => (
                  <Chip key={f} on={l.inner.includes(f)} onClick={() => setLine(i, { inner: toggle(l.inner, f) })}>
                    {f}
                  </Chip>
                ))}
              </div>
            </div>
            {draft.lines.length > 1 && (
              <button type="button" className={bigDanger} onClick={() => {
                  lineKeys.remove(i);
                  setDraft({ ...draft, lines: draft.lines.filter((_, idx) => idx !== i) });
                }}>
                Remove line {i + 1}
              </button>
            )}
          </div>
        </FloorCard>
      ))}
      <button type="button" className={bigDefault} disabled={!last || !lineFilled(last)} onClick={() => setDraft({ ...draft, lines: [...draft.lines, blankLine()] })}>
        Add another line
      </button>

      {photoCheck.short && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="text-[14px] text-amber-700">{photoCheck.text}</div>
          <div className="mt-2">
            <CameraButton
              busy={shooting}
              onPhoto={async (f) => {
                setShooting(true);
                try {
                  await take(f, { container, tag: "CTN" });
                } finally {
                  setShooting(false);
                }
              }}
            />
          </div>
        </div>
      )}

      <FloorCard title="Colli">
        <div className="flex flex-col gap-3">
          <Stepper label="Damaged" value={draft.damaged} max={pieces} onChange={(v) => setDraft({ ...draft, damaged: v })} />
          <Stepper label="Lost / missing" value={draft.lost} max={pieces} onChange={(v) => setDraft({ ...draft, lost: v })} />
          {pieces > 0 && <div className="text-[13px] text-slate-500">Of {pieces} colli on the position.</div>}
        </div>
      </FloorCard>

      <FloorCard title="Notes">
        <div className="flex flex-col gap-2">
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 5 }}
            placeholder="Driver's note related to survey"
            value={draft.driverNote}
            onChange={(e) => setDraft({ ...draft, driverNote: e.target.value })}
            className="!text-[16px]"
          />
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 5 }}
            placeholder="Warehouse note"
            value={draft.warehouseNote}
            onChange={(e) => setDraft({ ...draft, warehouseNote: e.target.value })}
            className="!text-[16px]"
          />
        </div>
      </FloorCard>

      {saved && (draft.damaged > 0 || draft.lost > 0) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="text-[14px] text-amber-700">
            This survey found {draft.damaged > 0 ? `${draft.damaged} damaged` : ""}
            {draft.damaged > 0 && draft.lost > 0 ? " and " : ""}
            {draft.lost > 0 ? `${draft.lost} missing` : ""} — record it as an exception (the cargo is then on hold).
          </div>
          <button type="button" className={`${bigDefault} mt-2`} onClick={onRecordException}>
            Record damage / short
          </button>
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto max-w-[560px]">
          <button type="button" className={bigPrimary} disabled={saving || !!m.archivedAt} onClick={save}>
            {saving ? "Saving…" : "Save survey"}
          </button>
        </div>
      </div>
    </div>
  );
}

interface StoredSurveyProps {
  survey: Survey;
  /** Made at position level, before the cargo was stuffed, and shown for the container. */
  positionLevel: boolean;
  pieces: number;
}

// A pass already surveyed, of cargo that has left, as it was saved: read only.
function StoredSurvey({ survey, positionLevel, pieces }: StoredSurveyProps) {
  const lineText = (l: Survey["lines"][number]) =>
    [l.qty != null ? String(l.qty) : "", l.outerPacking, l.visual.join(", "), l.inner.join(", ")].filter(Boolean).join(" · ");
  return (
    <>
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[14px] text-slate-600">
        This survey{positionLevel ? " (made at position level, before the cargo was stuffed)" : ""} is evidence of cargo that has left: it is no
        longer changed here. A manager corrects it on the gate job&apos;s Survey tab, with a reason.
      </div>
      <FloorCard title="Packages">
        {survey.lines.length ? (
          survey.lines.map((l, i) => (
            <InfoRow key={i} narrow label={survey.lines.length > 1 ? `Line ${i + 1}` : "Packages"}>
              {lineText(l)}
            </InfoRow>
          ))
        ) : (
          <InfoRow narrow label="Packages" />
        )}
      </FloorCard>
      <FloorCard title="Colli">
        <InfoRow narrow label="Damaged">{pieces > 0 ? `${survey.damaged} of ${pieces}` : String(survey.damaged)}</InfoRow>
        <InfoRow narrow label="Lost / missing">{pieces > 0 ? `${survey.lost} of ${pieces}` : String(survey.lost)}</InfoRow>
      </FloorCard>
      <FloorCard title="Notes">
        <InfoRow narrow label="Driver">{survey.driverNote}</InfoRow>
        <InfoRow narrow label="Warehouse">{survey.warehouseNote}</InfoRow>
      </FloorCard>
    </>
  );
}
