"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Alert, Button, Input, Modal, Radio, type InputRef } from "antd";
import { TERMS } from "@/app/warehouse/_lib/glossary";
import { CONTAINER_STAMP_LABEL, closeIssuesOf, containerKind, containerStampWrites } from "@/app/warehouse/_lib/containerPlan";
import type { CustomsUnloadRequest, useWarehouseContainer, WarehouseContainer } from "@/hooks/useWarehouseRecords";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { DecimalInput } from "@/components/DecimalInput";
import { formatDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { HINT, LABEL_TEXT, LINK, REF } from "@/styles/ui";
import { Badge, errorMessage } from "@/app/warehouse/gate-log/_lib/gate";
import { btnDefault, btnPrimary } from "@/app/warehouse/gate-log/_components/job/fields";
import { ReasonModal } from "@/app/warehouse/gate-log/_components/job/ReleaseGatesPanel";
import { MRN_PLACEHOLDER } from "@/app/warehouse/gate-log/_lib/customsMrn";
import { asksForReason, CUSTOMS_UNLOAD_HOWS, CUSTOMS_UNLOAD_LABEL, customsUnloadProblem, customsUnloadRequest, isCustomsUnloadHow, issuesShown, kgWords, masterSealState, papersSealNow, sealDiffers, waitsForCustoms, type CustomsUnloadDraft } from "@/app/warehouse/_lib/containerSeam";
import { Card } from "../tabs/shared";

// Where the box meets the warehouse (Owl Council 2, step 10): the customs step before an import box
// is stripped (C7), the VGM worked out from the stuffed houses (C13 / W7), what an export box may not
// leave without (C5), and the Master Job the box is, with its seal sent back (L7 / W9).

type Api = ReturnType<typeof useWarehouseContainer>;

const EMPTY_UNLOAD: CustomsUnloadDraft = { how: "", t1Mrn: "", sealArrived: "", note: "" };

/** "How did customs let us unload this box?" - on the container page and in floor mode. */
export function CustomsUnloadModal({ c, open, saving, onClose, onSubmit }: { c: WarehouseContainer; open: boolean; saving: boolean; onClose: () => void; onSubmit: (req: CustomsUnloadRequest) => Promise<unknown> }) {
  const [d, setD] = useState<CustomsUnloadDraft>(EMPTY_UNLOAD);
  // The seal on the papers is never shown here (Test Council S5-03): the clerk types what is on the door, and it is
  // compared after - against the master job's line as it is now, for a box made from one.
  const papers = papersSealNow(c);
  const problem = customsUnloadProblem(d, papers);
  const differs = sealDiffers(papers, d.sealArrived);
  const set = (patch: Partial<CustomsUnloadDraft>) => setD((x) => ({ ...x, ...patch }));
  return (
    <Modal
      open={open}
      title={`Customs before stripping — ${c.number}`}
      okText="Record the customs step"
      okButtonProps={{ disabled: problem !== null }}
      confirmLoading={saving}
      onCancel={onClose}
      onOk={async () => {
        const req = customsUnloadRequest(d);
        if (problem || !req) return;
        try {
          await onSubmit(req);
          setD(EMPTY_UNLOAD);
          onClose();
        } catch {
          // The caller reports it; the form keeps what was typed.
        }
      }}
      destroyOnHidden
    >
      <p className={`${HINT} mt-0`}>The stripping starts once this is recorded — with your name and the time, in the container&rsquo;s history.</p>
      <Radio.Group
        className="flex flex-col gap-1.5"
        value={d.how}
        onChange={(e) => {
          const how: unknown = e.target.value;
          if (isCustomsUnloadHow(how)) set({ how });
        }}
        aria-label="How customs let us unload"
      >
        {CUSTOMS_UNLOAD_HOWS.map((h) => (
          <Radio key={h} value={h}>
            {CUSTOMS_UNLOAD_LABEL[h]}
          </Radio>
        ))}
      </Radio.Group>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className={LABEL_TEXT}>Seal on the door (read it off the door)</span>
          <Input aria-label="Seal as it arrived on the door" maxLength={50} className="tabular-nums" placeholder={'or "none" when it came unsealed'} value={d.sealArrived} onChange={(e) => set({ sealArrived: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_TEXT}>T1 MRN (when it came under a T1)</span>
          <Input aria-label="T1 MRN" maxLength={30} className="tabular-nums" placeholder={MRN_PLACEHOLDER} value={d.t1Mrn} onChange={(e) => set({ t1Mrn: e.target.value })} />
        </label>
      </div>
      {differs && (
        <p className="mb-0 mt-2 text-[13px] font-semibold text-red-600">
          The seal on the door is not the one on the papers. Check the door again, then tell customs before anything is unloaded.
        </p>
      )}
      <label className="mt-3 flex flex-col gap-1">
        <span className={LABEL_TEXT}>Note{differs ? " (required: what customs said)" : ""}</span>
        <Input.TextArea aria-label="Note on the customs step" autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} value={d.note} onChange={(e) => set({ note: e.target.value })} />
      </label>
      {problem && <p className={`${HINT} mb-0 mt-2`}>{problem}</p>}
    </Modal>
  );
}

/** The customs step of an import box, on its page: recorded (who, how, the seal) or still to do. */
export function CustomsStepCard({ c, api, manager }: { c: WarehouseContainer; api: Api; manager: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const u = c.customs.unload;
  return (
    <Card
      title="Customs before stripping"
      extra={u ? <Badge tone={c.customs.sealDiffers ? "r" : "g"}>{c.customs.sealDiffers ? "Seal differs" : "Recorded"}</Badge> : <Badge tone="a">Needed before the stripping</Badge>}
    >
      {u ? (
        <div className="text-[13px]">
          <div className="font-semibold text-slate-900">{u.label}</div>
          <div className={HINT}>
            {formatDateTime(u.at)}
            {u.by ? ` · ${u.by}` : ""}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 text-slate-700">
            <span>
              Seal on the door <span className={`${REF} font-semibold`}>{c.customs.sealArrived}</span>
              {/* The papers seal as it stood when the step was recorded: a later edit does not change what was compared. */}
              {(c.customs.sealOnPapers ?? c.seal) ? <span className={HINT}> · papers {c.customs.sealOnPapers ?? c.seal}</span> : null}
            </span>
            {c.customs.t1Mrn && (
              <span>
                T1 <span className={`${REF} font-semibold`}>{c.customs.t1Mrn}</span>
              </span>
            )}
          </div>
          {u.note && <div className="mt-1 text-slate-700">{u.note}</div>}
          {manager && !c.strippingStartedAt && (
            <button type="button" className={`${btnDefault} mt-2`} onClick={() => setVoiding(true)}>
              Clear the customs step…
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13px] text-slate-700">Who let us unload, the T1 it came under, and the seal as it arrived on the door — it is compared with the seal on the papers once it is typed.</span>
          <button type="button" className={btnPrimary} disabled={!!c.gateOutAt} onClick={() => setOpen(true)}>
            Record the customs step…
          </button>
        </div>
      )}
      <CustomsUnloadModal
        c={c}
        open={open}
        saving={api.customsUnload.isPending}
        onClose={() => setOpen(false)}
        onSubmit={(req) =>
          api.customsUnload
            .mutateAsync(req)
            .then(() => toast.success("Customs step recorded — the stripping can start"))
            .catch((e) => {
              toast.error(errorMessage(e, "Failed to record the customs step"));
              throw e;
            })
        }
      />
      <ReasonModal
        open={voiding}
        title="Clear the customs step"
        hint="The step is cleared and has to be recorded again before the stripping. Who, when and the reason are logged."
        okText="Clear"
        danger
        minLength={5}
        onClose={() => setVoiding(false)}
        onSubmit={(reason) =>
          api.voidCustomsUnload
            .mutateAsync(reason)
            .then(() => toast.success("Customs step cleared — logged on the container"))
            .catch((e) => {
              toast.error(errorMessage(e, "Failed to clear the customs step"));
              throw e;
            })
        }
      />
    </Card>
  );
}

/** The VGM of an export box: the stuffed houses' weights, the tare and dunnage, and "VGM sent". */
export function VgmCard({ c, api }: { c: WarehouseContainer; api: Api }) {
  const toast = useToast();
  const v = c.vgm;
  // Undefined until typed: a figure nobody touched follows the container, as a colleague may send the VGM with another.
  const [typedTare, setTare] = useState<number | null>();
  const [typedDunnage, setDunnage] = useState<number | null>();
  const tare = typedTare === undefined ? v.tareKg : typedTare;
  const dunnage = typedDunnage === undefined ? v.dunnageKg || null : typedDunnage;
  const shown = tare !== null && tare > 0 ? Math.round((tare + v.cargoKg + (dunnage ?? 0)) * 10) / 10 : null;
  const done = !!v.sent && !v.sentDiffers;
  const send = () =>
    api.sendVgm
      .mutateAsync({ tareKg: tare, dunnageKg: dunnage ?? 0, expectedSentAt: v.sent?.at ?? "" })
      .then((res) => {
        setTare(undefined);
        setDunnage(undefined);
        toast.success(`VGM sent: ${kgWords(res.container.vgm.vgmKg)} — logged on the container`);
      })
      .catch((e) => toast.error(errorMessage(e, "Failed to send the VGM")));
  return (
    <Card
      title="VGM"
      extra={v.sent ? <Badge tone={v.sentDiffers ? "r" : "g"}>{v.sentDiffers ? "Sent — the weight changed since" : `Sent ${kgWords(v.sent.kg)}`}</Badge> : <Badge tone="a">Not sent</Badge>}
    >
      {v.houses.length === 0 ? (
        <div className={HINT}>Nothing is stuffed yet — the VGM is the stuffed houses&rsquo; weight with the box.</div>
      ) : (
        <div className="text-[13px]">
          <ul className="m-0 list-none p-0">
            {v.houses.map((h) => (
              <li key={h.movementId} className="flex justify-between gap-3 border-b border-slate-100 py-1 last:border-b-0">
                <span className={`${REF} font-semibold`}>{h.ref}</span>
                <span className="tabular-nums">
                  {kgWords(h.kg)} <span className={h.source === "gate" ? "text-amber-700" : HINT}>{h.source === "reweigh" ? "re-weighed" : "gate record — not re-weighed"}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className={LABEL_TEXT}>Tare (kg, on the door)</span>
              <DecimalInput aria-label="Tare in kg" min={0} max={10_000} precision={1} className="!w-[140px]" value={tare} disabled={!!c.gateOutAt} onChange={(x) => setTare(typeof x === "number" ? x : null)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL_TEXT}>Dunnage and lashing (kg)</span>
              <DecimalInput aria-label="Dunnage in kg" min={0} max={10_000} precision={1} className="!w-[140px]" value={dunnage} disabled={!!c.gateOutAt} onChange={(x) => setDunnage(typeof x === "number" ? x : null)} />
            </label>
            <div className="flex flex-col">
              <span className={LABEL_TEXT}>VGM</span>
              <span className="text-[16px] font-semibold tabular-nums text-slate-900">{kgWords(shown)}</span>
              <span className={HINT}>cargo {kgWords(v.cargoKg)}</span>
            </div>
            {!c.gateOutAt && (
              <Button type={done ? "default" : "primary"} loading={api.sendVgm.isPending} disabled={tare === null || tare <= 0} onClick={send}>
                {v.sent ? "Send the VGM again" : "Mark VGM as sent"}
              </Button>
            )}
          </div>
          {v.notReweighed > 0 && (
            <p className="mb-0 mt-2 text-[12px] text-amber-700">
              {v.notReweighed} house{v.notReweighed === 1 ? " is" : "s are"} counted at the gate record&rsquo;s weight — not re-weighed.
            </p>
          )}
          {v.sent && (
            <p className={`${HINT} mb-0 mt-1`}>
              Sent {formatDateTime(v.sent.at)}
              {v.sent.by ? ` by ${v.sent.by}` : ""} as {kgWords(v.sent.kg)}
              {v.sentDiffers ? ` — the box now weighs ${kgWords(v.vgmKg)}: send it again before the gate-out.` : "."}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

/** What the export box may not leave without (the gate-out dialog and the container page). */
export function GateOutIssues({ issues, manager, what = "leave" }: { issues: string[]; manager: boolean; /** The close is held the same way by a stuffed house off the box's sailing (Test Council S5-05). */ what?: "leave" | "close" }) {
  if (!issues.length) return null;
  const go = what === "close" ? "close it" : "let it go";
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
      <div className="font-semibold">{what === "close" ? "Not ready to close:" : "Not ready to leave:"}</div>
      <ul className="m-0 mt-1 list-disc pl-5">
        {issues.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
      <div className="mt-1 text-[12px]">{manager ? `You can ${go} anyway with a reason, kept in its history.` : `A manager can ${go} anyway with a reason.`}</div>
    </div>
  );
}

/** The Master Job the box is, in the container page's header, with whether its seal went back. */
export function MasterJobLine({ c, api }: { c: WarehouseContainer; api: Api }) {
  const toast = useToast();
  const sending = useRef(false);
  const mj = c.fromMasterJob;
  if (!mj) return null;
  // An import box's papers seal is not named before its customs step (S5-03): neither is the master job's.
  const state = masterSealState(c);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      Master job{" "}
      <Link href={`/master-jobs?open=${mj.id}`} className={`${REF} ${LINK} font-semibold`}>
        {mj.mczNumber || "—"}
      </Link>
      {!mj.line && <Badge tone="a" title="The master job no longer lists this container, or could not be read">not on the master job</Badge>}
      {state.sent && <span className={HINT}>· seal sent back</span>}
      {/* The seal on the Master Job now is another than the box's (Test Council S5-10): changed or emptied there since it was copied or sent. */}
      {state.line !== null && (
        <Badge
          tone="a"
          title={
            c.direction === "Loading"
              ? state.line
                ? "The master job's line names another seal than the one recorded at the close"
                : "The master job's line names no seal — the one recorded at the close is not on it"
              : c.seal.trim()
                ? "The master job's line names another seal than this container's own copy of the papers seal"
                : "The master job's line names a seal; this container was made without one"
          }
        >
          {state.line ? `master job now says seal ${state.line}` : "master job now has no seal"}
        </Badge>
      )}
      {state.offer && (
        <button
          type="button"
          className={`${btnDefault} !py-0`}
          // A second click while the first is on its way would send the seal twice.
          disabled={api.sealBack.isPending}
          onClick={() => {
            // At once, before the button is drawn greyed.
            if (sending.current) return;
            sending.current = true;
            void api.sealBack
              .mutateAsync()
              .then(() => toast.success("Seal sent to the master job"))
              .catch((e) => toast.error(errorMessage(e, "The seal could not be sent")))
              .finally(() => {
                sending.current = false;
              });
          }}
        >
          {api.sealBack.isPending ? "Sending the seal…" : "Send the seal to the master job"}
        </button>
      )}
    </span>
  );
}

// The close takes the seal number; the gate-out the truck that takes the container away (its plate
// goes to the shipments of an export container's stuffed houses). On the container page, and on the
// phone of a warehouse hand, who has no container page.
export function SealPlateModal({
  c,
  kind,
  manager,
  saving,
  refused = "",
  onClose,
  onSubmit,
}: {
  c: WarehouseContainer;
  kind: "close" | "gateOut";
  manager: boolean;
  saving: boolean;
  /** The server's refusal of the last try: it may name what the page did not know (a shipment that could not be read, customs taken back). */
  refused?: string;
  onClose: () => void;
  onSubmit: (v: { seal?: string; plate?: string; overrideReason?: string; issuesSeen?: string[] }) => void;
}) {
  const [value, setValue] = useState(kind === "close" ? c.seal : c.plate);
  const [reason, setReason] = useState("");
  const focus = useFocusOnOpen<InputRef>();
  const close = kind === "close";
  const exportOut = kind === "gateOut" && containerKind(c.direction) === "export";
  // What the export box may not leave without (Owl Council 2, C5 / C13): a manager lets it go with a reason.
  // The close is held the same way by a stuffed house that is no longer on the box's sailing (Test Council S5-05),
  // and by a shipment on the box's Master Job line that is not stuffed.
  const issues = exportOut ? c.gateOutIssues : close ? closeIssuesOf(c) : [];
  // A manager is asked for the reason also when only the server found something (CU30-2275): else there was no field for it.
  const overridable = issues.length > 0 || asksForReason(refused);
  const reasoned = manager && reason.trim().length >= 5;
  // Customs as last read from the shipments may be minutes old, and the gate-out reads it again: it may be pressed
  // without a reason, by anyone, and is refused as before when customs has not cleared the houses.
  const readAgain = exportOut && !reasoned && (waitsForCustoms(issues) || waitsForCustoms([refused]));
  const held = overridable && !reasoned && !readAgain;
  const why = overridable && reasoned ? { overrideReason: reason.trim(), issuesSeen: issuesShown(issues, refused) } : {};
  return (
    <Modal
      open
      title={`${CONTAINER_STAMP_LABEL[kind]} — ${c.number}`}
      okText={readAgain ? "Read customs again and gate out" : overridable && manager ? (close ? "Close it anyway" : "Let it leave anyway") : CONTAINER_STAMP_LABEL[kind]}
      okButtonProps={{ disabled: (close && !value.trim()) || held, danger: exportOut }}
      confirmLoading={saving}
      onCancel={onClose}
      onOk={() => onSubmit(close ? { seal: value.trim(), ...why } : { plate: value.trim(), ...why })}
      afterOpenChange={focus.afterOpenChange}
      destroyOnHidden
    >
      {(overridable || refused) && (
        <div className="mb-3">
          {refused && <Alert type="error" showIcon message={refused} />}
          {/* A refusal that names them all stands for the page's list; a lost connection's does not. */}
          {issues.length > 0 && !issues.every((i) => refused.includes(i)) && <GateOutIssues issues={issues} manager={manager} what={close ? "close" : "leave"} />}
          {readAgain && (
            <p className={`${HINT} mb-0 mt-2`}>
              Customs is shown as last read from the shipments, up to 10 minutes ago. The gate-out reads it again: the container leaves if the houses are cleared by now and nothing else is missing.
            </p>
          )}
          {manager && overridable && (
            <label className="mt-2 flex flex-col gap-1">
              <span className={LABEL_TEXT}>{close ? "Why it is closed anyway (required)" : `Why it leaves anyway (required${readAgain ? " to let it go as it is" : ""})`}</span>
              <Input.TextArea aria-label={close ? "Why the container is closed anyway" : "Why the container leaves anyway"} autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
        </div>
      )}
      <p className={`${HINT} mt-0`}>{containerStampWrites(c, kind, close ? "" : value.trim())} The stamp needs a connection and is logged; only a manager can void it.</p>
      <label className="flex flex-col gap-1">
        <span className={LABEL_TEXT}>{close ? "Seal number (required)" : `Truck ${TERMS.plate.toLowerCase()} (optional)`}</span>
        <Input ref={focus.ref} value={value} maxLength={close ? 50 : 30} className="tabular-nums" onChange={(e) => setValue(e.target.value)} />
      </label>
    </Modal>
  );
}
