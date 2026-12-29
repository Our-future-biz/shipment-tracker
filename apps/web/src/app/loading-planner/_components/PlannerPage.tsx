"use client";

import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { App, Checkbox, Input } from "antd";
import { CopyOutlined, DeleteOutlined, DisconnectOutlined, ExportOutlined, FilePdfOutlined, LinkOutlined, ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import { BackLink } from "@/components/BackLink";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { JobNotFound, linkedJobOf, useLoadingPlanJob, type PlanJob } from "@/hooks/useLoadingPlanJob";
import { useLoadingPlan, useLoadingPlanWrites } from "@/hooks/useLoadingPlans";
import { settingsChangedElsewhere, usePlannerSettings } from "@/hooks/usePlannerSettings";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessToday, formatDate, formatDateTime } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { uuid } from "@/lib/uuid";
import { BTN, BTN_PRIMARY, HINT, LINK, PAGE_SUBTITLE, REF } from "@/styles/ui";
import { useUnsavedGuard } from "@/app/warehouse/_lib/useUnsavedGuard";
import {
  cargoLinesOf,
  isBlank,
  limitProblem,
  lineNumbers,
  newDraftLine,
  planFingerprint,
  saveProblem,
  unplannedCount,
  type DraftLine,
  type JobLink,
} from "../_lib/cargoForm";
import { CONTAINERS } from "../_lib/containers";
import { JOB_KIND_LABEL, jobHref, nominatedForBox } from "../_lib/jobCargo";
import { lineColour, planTotals } from "../_lib/loadStats";
import { planLoad, type LoadPlan } from "../_lib/plan";
import {
  carryDraft,
  forgetCarriedDraft,
  jobInSentence,
  linkAfterSave,
  linkOf,
  newerVersionStep,
  carriedDraft,
  openingDraft,
  pdfJobName,
  planDraftOf,
  quoteTakesNoContainers,
  rememberedUnit,
  rememberUnit,
  unfinishedJobWords,
  type PlanDraft,
} from "../_lib/plannerScreen";
import { fieldPlace, returnTo, type FieldPlace } from "../_lib/typedField";
import type { DimUnit } from "../_lib/units";
import { CargoCard } from "./CargoCard";
import { CompareCard } from "./CompareCard";
import { dgWarning, PLAN_NOTE_MAX } from "../_lib/dangerous";
import { boxCargoDiffers, boxVerdict, cargoDiffers, colourIndexes, shipmentsOf } from "../_lib/cargoTools";
import { EquipmentCard } from "./EquipmentCard";
import { LinkJobModal } from "./LinkJobModal";
import { PlannerSettingsModal } from "./PlannerSettingsModal";
import { ReadCargoModal } from "./ReadCargoModal";
import { ResultPanel } from "./ResultPanel";

const newId = uuid;
/** The field the cursor was in when a plan just created left for its own page. */
let typedIn: FieldPlace | null = null;
/** For a pill that holds a whole sentence: it breaks into lines on a narrow screen. */
const WRAPS = "!whitespace-normal";
const NO_PLAN: LoadPlan = { loads: [], notLoaded: [] };
const DELETED = "This plan does not exist, or it was deleted.";
const fingerprintOf = (plan: PlanDraft) => planFingerprint(plan.name, plan.lines, plan.nominated, plan.link, plan.note);
/** What a linked job is read by: a quote by its reference, a shipment or a sailing by its id. */
const jobKeyOf = (link: JobLink) => (link.kind === "quote" ? link.ref : link.id);

// A loading plan's page, new (/loading-planner/new) or saved (/loading-planner/<id>). A new plan
// opened from a job (/loading-planner/new?shipment=<id>, ?quote=<reference> or ?sailing=<id>) starts
// linked to it, with the job's cargo. From a Co-Loading sailing that is its whole box (Council Outlay
// 14, C1): every counted shipment's cargo, coloured by shipment, in the sailing's own container type.
export function PlannerPage() {
  const { planId } = useParams<{ planId?: string }>();
  const { plan, isLoading, error } = useLoadingPlan(planId ?? null);

  if (planId && !plan) {
    let text = "Loading the plan…";
    if (!isLoading && error) text = isNotFound(error) ? DELETED : apiErrorMessage(error);
    return <PlanMessage text={text} />;
  }
  // A saved plan fills the editor when it opens: the key gives each plan its own editor.
  return <PlanEditor key={plan?.id ?? "new"} saved={plan} gone={isNotFound(error)} />;
}

/** The page while there is no plan to show: it is being read, or why it cannot be. */
const PlanMessage = ({ text }: { text: string }) => (
  <div className="bg-slate-50 min-h-full px-8 py-6">
    <BackLink href="/loading-planner">Loading Planner</BackLink>
    <p className={`${HINT} mt-4`}>{text}</p>
  </div>
);

interface PlanEditorProps {
  saved: interfaces.LoadingPlanItem | null;
  /** The plan was deleted since the browser read it: `saved` is the copy kept from before. */
  gone: boolean;
}

// Why the last save was refused: one message, replaced by the next refusal and taken away once it no longer holds.
const SAVE_REFUSED = "loading-plan-save-refused";

function PlanEditor({ saved, gone }: PlanEditorProps) {
  const router = useRouter();
  const message = useMessages();
  const { user, company } = useAuth();
  const { createPlan, updatePlan, deletePlan, isSaving, isDeleting } = useLoadingPlanWrites();
  const { readJob, isReading } = useLoadingPlanJob();
  const { modal } = App.useApp();
  // The company's rules, the same for every plan: clearance, heavy pieces, out-of-gauge warning limits.
  const { rules, updatedAt: settingsVersion, isError: settingsUnread, isFetching: settingsFetching, refetch: readSettings } = usePlannerSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);

  // What the page opens with: the plan as saved, and with it what was typed while it was first being saved.
  const [opening] = useState<PlanDraft>(() => (saved ? openingDraft(saved) : { name: "", lines: [newDraftLine(newId())], nominated: null, note: "", link: null }));
  useEffect(() => forgetCarriedDraft(), []);
  const [name, setName] = useState(opening.name);
  const [lines, setLines] = useState<DraftLine[]>(opening.lines);
  const [nominated, setNominated] = useState<string[] | null>(opening.nominated);
  // A free note for the stuffing gang and the surveyor, printed on the plan (Council Outlay 14, P11).
  const [note, setNote] = useState(opening.note);
  const [link, setLink] = useState<JobLink | null>(opening.link);
  const [unit, setUnit] = useState<DimUnit>("mm");
  // What the server holds: the plan as opened, then as last saved.
  const [stored, setStored] = useState(saved);
  // A version a colleague saved while this one has unsaved changes.
  const [newer, setNewer] = useState<interfaces.LoadingPlanItem | null>(null);
  const [linking, setLinking] = useState(false);
  const [reading, setReading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Where the page goes once the guard below has let go: the saved plan's own address, or the list.
  const [goTo, setGoTo] = useState<string | null>(null);
  // The plan just created whose page opens next: what is typed until then goes along to it.
  const [created, setCreated] = useState<interfaces.LoadingPlanItem | null>(null);

  // The unit is read after the first paint: the server-rendered page cannot know it.
  useEffect(() => setUnit(rememberedUnit()), []);
  const handleUnit = (next: DimUnit) => {
    setUnit(next);
    rememberUnit(next);
  };

  const hasCargo = lines.some((line) => !isBlank(line));
  const dirty = stored ? fingerprintOf({ name, lines, nominated, note, link }) !== fingerprintOf(planDraftOf(stored)) : true;

  const show = (draft: PlanDraft) => {
    setName(draft.name);
    setLines(draft.lines);
    setNominated(draft.nominated);
    setNote(draft.note);
    setLink(draft.link);
  };
  const adopt = (plan: interfaces.LoadingPlanItem) => {
    show(planDraftOf(plan));
    setStored(plan);
    setNewer(null);
    message.destroy(SAVE_REFUSED);
  };
  // The plan is read again whenever its page opens. A version newer than the one on screen is
  // taken over at once while nothing is unsaved here; otherwise the user is told and chooses.
  useEffect(() => {
    const step = newerVersionStep(saved, stored, dirty);
    if (step === "offer") setNewer(saved);
    else if (step === "adopt" && saved) adopt(saved);
    else if (step === "link" && saved) {
      // The same version of the plan, its job deleted or renamed since: no change of the plan's own.
      setStored((now) => now && { ...now, linkGone: saved.linkGone, linkRef: saved.linkRef });
      setLink((onScreen) => linkAfterSave(onScreen, saved));
    }
    // Only a new answer from the server sets this off, not every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  // The settings were changed elsewhere while the plan is open: its figures move, so it is said why.
  const settingsShown = useRef(settingsVersion);
  useEffect(() => {
    if (settingsChangedElsewhere(settingsShown.current, settingsVersion)) {
      void message.info("The Loading Planner's settings were changed. This plan is now worked out with the new ones.");
    }
    settingsShown.current = settingsVersion;
  }, [settingsVersion, message]);

  // The linked job's cargo as it is now (Council Outlay 14, P3), to say when the plan's cargo is no longer the
  // job's: a saved plan's GET brings it, read on the server with the plan; linking or reloading the cargo reads
  // the job again. Null while it is not known - the owning service did not answer: then there is no mark.
  const opened = useMemo(() => (saved ? linkedJobOf(saved) : null), [saved]);
  const [jobCargo, setJobCargo] = useState<{ id: string; lines: DraftLine[] } | null>(() => (opened ? { id: opened.id, lines: opened.lines } : null));
  // A sailing's containers, to judge the plan against: known once the sailing is read.
  const [sailingBox, setSailingBox] = useState<{ id: string; containerType: string; containerCount: number } | null>(() => (opened?.box ? { id: opened.id, ...opened.box } : null));
  // The plan read again (after a save, or a colleague's version) brings the job as it is now.
  useEffect(() => {
    if (!opened) return;
    setJobCargo({ id: opened.id, lines: opened.lines });
    if (opened.box) setSailingBox({ id: opened.id, ...opened.box });
  }, [opened]);
  const takeJob = (job: PlanJob, loadCargo: boolean) => {
    setJobCargo({ id: job.id, lines: job.lines });
    if (job.box) setSailingBox({ id: job.id, ...job.box });
    setLink({ kind: job.kind, id: job.id, ref: job.ref });
    if (!loadCargo) return;
    const jobName = `${JOB_KIND_LABEL[job.kind]} ${job.ref}`;
    if (job.lines.length === 0) {
      message.warning(`${jobName} has no cargo lines yet, so the plan's cargo was left as it is.`);
      return;
    }
    setLines(job.lines);
    setName((current) => current.trim() || jobName);
    const unfinished = unplannedCount(job.lines);
    if (unfinished > 0) message.warning(unfinishedJobWords(job.lines, job.kind, job.ref));
  };
  // Linked anew, from "Plan this box" or from the dialog: a sailing's own container is nominated too, unless the user chose the equipment.
  const linkJob = (job: PlanJob, loadCargo: boolean) => {
    takeJob(job, loadCargo);
    setNominated((current) => nominatedForBox(current, job.box, CONTAINERS));
  };

  // A new plan opened from a job takes that job once, when the page opens. Until it is read, the
  // page says so and the cargo table waits: nothing typed in that moment is lost to it.
  const search = useSearchParams();
  const fromJob = useRef(false);
  const startJob = useMemo(() => {
    const [shipment, quote, sailing] = [search.get("shipment"), search.get("quote"), search.get("sailing")];
    if (saved) return null;
    return shipment ? { kind: "shipment" as const, key: shipment } : quote ? { kind: "quote" as const, key: quote } : sailing ? { kind: "sailing" as const, key: sailing } : null;
  }, [saved, search]);
  const [readingJob, setReadingJob] = useState(startJob !== null);
  useEffect(() => {
    if (!startJob || fromJob.current) return;
    fromJob.current = true;
    readJob(startJob)
      .then(
        (found) => {
          linkJob(found, true);
        },
        (err) => message.error(err instanceof JobNotFound ? err.message : apiErrorMessage(err)),
      )
      .finally(() => setReadingJob(false));
    // Runs once, for the address the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const linkGone = !!stored?.linkGone && linkOf(stored)?.id === link?.id;
  // Only for the job the plan is linked to now, never a deleted one, and only once that job has cargo lines to compare - but a
  // sailing without any is an empty box, and a plan that still holds its shipments differs from it.
  const differsFromJob =
    link !== null && !linkGone && jobCargo !== null && jobCargo.id === link.id && (link.kind === "sailing" ? boxCargoDiffers(lines, jobCargo.lines) : jobCargo.lines.length > 0 && cargoDiffers(lines, jobCargo.lines));

  const handleReload = () => {
    if (!link) return;
    const reload = async () => {
      try {
        takeJob(await readJob({ kind: link.kind, key: jobKeyOf(link) }), true);
      } catch (err) {
        message.error(err instanceof JobNotFound ? err.message : apiErrorMessage(err));
      }
    };
    if (!hasCargo) return void reload();
    modal.confirm({
      title: `Reload the cargo from ${jobInSentence(link.kind, link.ref)}?`,
      content: `The cargo lines now in the plan are replaced by the ${JOB_KIND_LABEL[link.kind].toLowerCase()}'s cargo as it is now. Nothing is saved until you save the plan.`,
      okText: "Reload cargo",
      cancelText: "Keep the plan's cargo",
      onOk: reload,
    });
  };

  // The plan follows the typing a moment behind. Cargo too large for one plan is not planned at all.
  const cargo = useMemo(() => cargoLinesOf(lines), [lines]);
  const tooMuch = useMemo(() => limitProblem(cargo), [cargo]);
  const plannedCargo = useDeferredValue(cargo);
  const plannedEquipment = useDeferredValue(nominated);
  const loadPlan = useMemo(
    () => (limitProblem(plannedCargo) ? NO_PLAN : planLoad(plannedCargo, plannedEquipment ?? undefined, rules)),
    [plannedCargo, plannedEquipment, rules],
  );
  const unplanned = unplannedCount(lines);
  // "Fits a standard container" is judged against the 45' only when one is nominated.
  const with45 = nominated?.some((id) => CONTAINERS.some((c) => c.id === id && c.group === "standard" && c.onRequest)) ?? false;
  const numbers = useMemo(() => lineNumbers(lines), [lines]);
  const numberOf = (lineId: string) => numbers.get(lineId) ?? 0;
  // A plan of a sailing's box is coloured by shipment, so each shipment's pieces are seen together; a tick turns it off.
  const shipments = useMemo(() => shipmentsOf(lines), [lines]);
  const [byShipment, setByShipment] = useState(true);
  const colours = useMemo(() => colourIndexes(lines, byShipment && shipments.length > 0), [lines, byShipment, shipments]);
  const colourOf = (lineId: string) => lineColour(colours.get(lineId) ?? 0);
  // What the plan says about the sailing's containers: only once every line is planned.
  const leftOut = loadPlan.notLoaded.reduce((n, entry) => n + entry.colli, 0);
  const boxOf = sailingBox && !linkGone && link?.kind === "sailing" && link.id === sailingBox.id && tooMuch === null && unplanned === 0 && (loadPlan.loads.length > 0 || leftOut > 0) ? sailingBox : null;
  const verdict = boxOf ? boxVerdict(loadPlan.loads, leftOut, boxOf) : null;

  // Leaving with unsaved work asks first: a link, the side menu, the Back button, closing or
  // reloading the page. A new plan nothing was typed into has nothing to lose.
  const unsaved = stored ? dirty : name.trim() !== "" || hasCargo || link !== null || note.trim() !== "";
  useUnsavedGuard(unsaved && !goTo, "loading-plan");
  // The guard takes its mark off the browser's history a moment after it lets go; only then does the page move.
  useEffect(() => {
    if (!goTo) return;
    // Fetched meanwhile, so the page is not blank between the two.
    router.prefetch(goTo);
    const timer = setTimeout(() => router.replace(goTo), 150);
    return () => clearTimeout(timer);
  }, [goTo, router]);
  // Before anything is drawn, so the last key typed here is in it when the next page takes over.
  useLayoutEffect(() => {
    if (created) carryDraft(created, { name, lines, nominated, note, link });
  }, [created, name, lines, nominated, note, link]);
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = pageRef.current;
    // The page before this one was typed into until this very moment, after this one took its draft over.
    const late = saved && carriedDraft(saved);
    if (late) show(late);
    if (page && typedIn) returnTo(page, typedIn);
    typedIn = null;
    // Runs once, as the page takes the other one's place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!created || !page) return;
    return () => {
      typedIn = fieldPlace(page);
    };
  }, [created]);
  const openCreated = (plan: interfaces.LoadingPlanItem) => {
    // What is on screen is saved in the new plan: a refusal from before is about neither (LP30-0256, LP30-0291).
    message.destroy(SAVE_REFUSED);
    setCreated(plan);
    setGoTo(`/loading-planner/${plan.id}`);
  };

  // The PDF shows the plan as it is on screen now, saved or not. Its library is fetched on the first use.
  const [printing, setPrinting] = useState(false);
  const makePdf = async () => {
    setPrinting(true);
    try {
      const { downloadPlanPdf } = await import("../_lib/planPdf");
      await downloadPlanPdf({
        name: name.trim() || "Loading plan",
        job: pdfJobName(name, link),
        company: company?.name ?? "",
        madeBy: user?.displayName || user?.email || "",
        lines: cargo,
        numberOf,
        colourIndexOf: (lineId) => colours.get(lineId) ?? 0,
        plan: planLoad(cargo, nominated ?? undefined, rules),
        rules,
        with45,
        nominated: nominated ? CONTAINERS.filter((c) => nominated.includes(c.id)).map((c) => c.name) : null,
        unit,
        unplanned,
        note: note.trim(),
        saved: !dirty,
        printedOn: formatDate(businessToday()),
      });
    } catch {
      message.error("The PDF could not be made.");
    } finally {
      setPrinting(false);
    }
  };
  const handlePdf = () => {
    // Pieces that found no place go out in the PDF in red: asked first, so a plan that does not hold all the cargo is not sent by oversight (P3).
    const left = loadPlan.notLoaded.reduce((n, entry) => n + entry.colli, 0);
    if (unplanned === 0 && left > 0) {
      modal.confirm({
        title: left === 1 ? "1 colli is not loaded in this plan" : `${left.toLocaleString("en-US")} colli are not loaded in this plan`,
        content: "The plan found no place for them. The PDF lists them in red under Not loaded. Make it anyway?",
        okText: "Make the PDF",
        cancelText: "Back to the plan",
        onOk: makePdf,
      });
      return;
    }
    if (unplanned === 0) return void makePdf();
    modal.confirm({
      title: unplanned === 1 ? "1 cargo line is not in the plan" : `${unplanned} cargo lines are not in the plan`,
      content: "A figure is missing on them, so they will not be in the PDF either. The PDF will say so. Make it anyway?",
      okText: "Make the PDF",
      cancelText: "Finish the lines first",
      onOk: makePdf,
    });
  };

  // The plan as it is saved, with what it came to (Council Outlay 14, P4): the lists show the equipment
  // and the colli left out without working every plan out again.
  const planInput = () => {
    const planned = cargoLinesOf(lines);
    const totals = limitProblem(planned) ? null : planTotals(planLoad(planned, nominated ?? undefined, rules));
    return {
      name,
      linkKind: link?.kind ?? null,
      linkId: link?.id ?? null,
      linkRef: link?.ref ?? "",
      lines: planned,
      nominated,
      result: totals ? { equipment: totals.equipment, notLoaded: totals.notLoaded } : null,
      note: note.trim(),
    };
  };

  // One save at a time: a double click comes before the button is drawn inactive, and made two plans.
  const sending = useRef(false);

  // "Save as copy": what is on screen becomes a new plan and the page moves to it; the plan it was made from stays as it was last saved.
  const handleCopy = async () => {
    const problem = saveProblem(name, lines);
    if (problem) return void message.warning({ key: SAVE_REFUSED, content: problem });
    if (sending.current) return;
    sending.current = true;
    try {
      const copy = await createPlan({ ...planInput(), name: `${name.trim().slice(0, 113)} (copy)` });
      message.success(`Saved as "${copy.name}": you are in the copy now`);
      // The name on screen is the first plan's: the copy keeps its own, unless another was typed meanwhile.
      setName((onScreen) => (onScreen === name ? copy.name : onScreen));
      openCreated(copy);
    } catch (err) {
      message.error({ key: SAVE_REFUSED, content: apiErrorMessage(err) });
    } finally {
      sending.current = false;
    }
  };

  const handleSave = async () => {
    const problem = saveProblem(name, lines);
    if (problem) {
      message.warning({ key: SAVE_REFUSED, content: problem });
      return;
    }
    if (sending.current) return;
    sending.current = true;
    try {
      const input = planInput();
      if (stored) {
        // The server refuses the save when a colleague saved the plan after this version was opened.
        const savedNow = await updatePlan({ id: stored.id, updatedAt: stored.updatedAt, ...input });
        setStored(savedNow);
        // The job as it is called now; a link changed while the save was on its way stays changed.
        setLink((onScreen) => linkAfterSave(onScreen, savedNow));
        setNewer(null);
        message.destroy(SAVE_REFUSED);
        message.success("Plan saved");
      } else {
        const first = await createPlan(input);
        message.success("Plan saved");
        openCreated(first);
      }
    } catch (err) {
      message.error({ key: SAVE_REFUSED, content: apiErrorMessage(err) });
    } finally {
      sending.current = false;
    }
  };

  const handleDelete = async () => {
    if (!stored) return;
    try {
      await deletePlan(stored.id);
      message.success(`Plan "${stored.name}" deleted`);
    } catch (err) {
      if (!isNotFound(err)) return message.error(apiErrorMessage(err));
      // A colleague deleted it first: it is gone as asked.
      void message.info(`Plan "${stored.name}" was already deleted`);
    }
    message.destroy(SAVE_REFUSED);
    setDeleting(false);
    setGoTo("/loading-planner");
  };

  const jobWord = link ? JOB_KIND_LABEL[link.kind].toLowerCase() : "";
  const leaving = goTo !== null;
  // Deleted by a colleague: with nothing unsaved here there is no plan any more. Unsaved work stays, to be saved as a copy.
  if (gone && !dirty && !leaving) return <PlanMessage text={DELETED} />;
  // A quote that takes no containers (another Freight Mode, closed) or is gone is offered none, as on its own card.
  const quoteRefuses = link?.kind === "quote" && (linkGone || quoteTakesNoContainers(link.ref, saved?.linkId === link.id ? saved.jobCargo?.quote?.takesContainers : undefined));

  return (
    <div ref={pageRef} className="bg-slate-50 min-h-full px-4 py-6 sm:px-8">
      <div className="max-w-[1600px] mx-auto flex flex-col gap-4">
        <BackLink href="/loading-planner">Loading Planner</BackLink>
        <h1 className="sr-only">{stored ? `Loading plan ${stored.name}` : "New loading plan"}</h1>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            aria-label="Plan name"
            placeholder="Name the plan, e.g. Machines to Nhava Sheva"
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="!w-[420px] max-w-full !text-[16px] !font-semibold"
          />
          {gone && !leaving ? (
            <Pill tone="red">Deleted</Pill>
          ) : newer && !dirty ? (
            // The changes were taken back by hand, but the plan saved is a colleague's newer version (LP30-0257).
            <Pill tone="amber">Not the latest version</Pill>
          ) : leaving || !dirty ? (
            <Pill tone="green">Saved</Pill>
          ) : (
            <Pill tone="amber">{stored ? "Unsaved changes" : "Not saved yet"}</Pill>
          )}
          <span className="flex-1" />
          {stored && !gone && (
            <button type="button" className={BTN} onClick={() => setDeleting(true)} disabled={leaving}>
              <DeleteOutlined />
              Delete plan
            </button>
          )}
          {stored && (
            <button type="button" className={BTN} onClick={handleCopy} disabled={isSaving || leaving} title="Saves what is on screen as a new plan and opens it. This plan stays as it was last saved.">
              <CopyOutlined />
              Save as copy
            </button>
          )}
          <button type="button" className={BTN} onClick={handlePdf} disabled={printing || cargo.length === 0 || tooMuch !== null}>
            <FilePdfOutlined />
            {printing ? "Making the PDF…" : "PDF"}
          </button>
          <button type="button" className={BTN_PRIMARY} onClick={handleSave} disabled={isSaving || leaving || !dirty || gone}>
            <SaveOutlined />
            {isSaving ? "Saving…" : "Save plan"}
          </button>
        </div>
        <p className={`${PAGE_SUBTITLE} m-0 -mt-2`}>
          {stored ? `Made by ${stored.createdBy} · last saved ${formatDateTime(stored.updatedAt)} by ${stored.updatedBy} · ` : ""}
          The PDF holds a summary and a page per container{cargo.length === 0 ? "; fill in a cargo line first" : ""}.
        </p>

        {gone && !leaving && (
          <p className="m-0 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700" role="alert">
            This plan was deleted. Your changes are still on this page: &quot;Save as copy&quot; keeps them as a new plan.
          </p>
        )}
        {settingsUnread && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="alert">
            <span>The company&apos;s Loading Planner settings could not be read. This plan is worked out with the starting figures, which may not be the company&apos;s.</span>
            <button type="button" className={BTN} onClick={() => void readSettings()} disabled={settingsFetching}>
              <ReloadOutlined />
              Retry
            </button>
          </div>
        )}
        {newer && !gone && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800" role="alert">
            <span>
              {newer.updatedBy} saved this plan on {formatDateTime(newer.updatedAt)}, after you opened it. {dirty ? "Your changes cannot be saved over theirs." : "This page still shows the version from before."}
            </span>
            <button type="button" className={`${BTN} !h-auto min-h-8 !shrink py-1 !whitespace-normal text-left`} onClick={() => adopt(newer)}>
              Load their version{dirty ? " (drops your changes)" : ""}
            </button>
          </div>
        )}

        {/* The shipment, quote or sailing the plan belongs to. A plan without one is a what-if plan. */}
        <div className="flex flex-wrap items-center gap-2">
          {readingJob ? (
            <span className="text-[13px] text-slate-700" role="status">
              Reading the cargo of the {startJob?.kind ?? "job"}…
            </span>
          ) : link ? (
            <>
              <span className="text-[13px] text-slate-700">
                Linked to {jobWord}{" "}
                <Link href={jobHref(link.kind, link.id, link.ref)} className={`${REF} ${LINK} font-semibold`}>
                  {link.ref || "(no job number yet)"}
                </Link>
              </span>
              {differsFromJob && (
                <Pill tone="amber" className={WRAPS} title={`The ${jobWord}'s cargo lines are not the same as this plan's: sizes, weights, colli or the lines themselves. Reload the cargo, or keep the plan as it is if you changed it on purpose.`}>
                  The {jobWord}&apos;s cargo differs from this plan&apos;s
                </Pill>
              )}
              {linkGone ? (
                <Pill tone="red">This {jobWord} was deleted</Pill>
              ) : (
                <button type="button" className={BTN} onClick={handleReload} disabled={isReading}>
                  <ReloadOutlined />
                  Reload cargo from the {jobWord}
                </button>
              )}
              {/* A plan linked to a quote offers its equipment to it (Council Outlay 14, P7): the quote's page shows old against new and asks. */}
              {link.kind === "quote" &&
                !quoteRefuses &&
                (stored && !dirty && !newer && loadPlan.loads.length > 0 ? (
                  <Link href={`/sales/quote/${encodeURIComponent(link.ref)}?plan=${stored.id}`} className={`${BTN} no-underline`}>
                    <ExportOutlined />
                    Put on the quote
                  </Link>
                ) : (
                  <button type="button" className={BTN} disabled title={loadPlan.loads.length === 0 ? "The plan loads no container yet." : "Save the plan first: the quote reads the saved plan."}>
                    <ExportOutlined />
                    Put on the quote
                  </button>
                ))}
              <button type="button" className={BTN} onClick={() => setLink(null)}>
                <DisconnectOutlined />
                Unlink
              </button>
            </>
          ) : (
            <>
              <span className={HINT}>Not linked to a shipment, quote or sailing.</span>
              <button type="button" className={BTN} onClick={() => setLinking(true)}>
                <LinkOutlined />
                Link to a shipment, quote or sailing
              </button>
            </>
          )}
        </div>

        {/* A sailing's box: does the cargo go into the containers the sailing has, and whose piece is whose. */}
        {(boxOf || shipments.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {boxOf &&
              (verdict ? (
                <Pill tone="amber" className={WRAPS}>{verdict}</Pill>
              ) : (
                <Pill tone="green" className={WRAPS}>
                  The cargo goes into the sailing&apos;s {boxOf.containerCount} × {boxOf.containerType}
                </Pill>
              ))}
            {shipments.length > 0 && (
              <Checkbox checked={byShipment} onChange={(e) => setByShipment(e.target.checked)}>
                Colour by shipment
              </Checkbox>
            )}
            {shipments.length > 0 &&
              byShipment &&
              shipments.map((job, index) => (
                <span key={job} className="inline-flex items-center gap-1.5 text-[12px] text-slate-700">
                  <span className={`h-3 w-3 shrink-0 rounded-sm border border-slate-700 ${lineColour(index).dot}`} aria-hidden />
                  {job}
                </span>
              ))}
          </div>
        )}

        <CargoCard
          lines={lines}
          unit={unit}
          onUnitChange={handleUnit}
          onChange={setLines}
          onAdd={() => setLines([...lines, newDraftLine(newId())])}
          newId={newId}
          onRead={() => setReading(true)}
          busy={readingJob}
          rules={rules}
          with45={with45}
          colourOf={colourOf}
          plan={loadPlan === NO_PLAN ? null : loadPlan}
        />
        {/* What the stuffing gang and the surveyor must know that no figure says: printed on the plan's first page. */}
        <SectionCard title="Note for the stuffing gang">
          <Input.TextArea
            aria-label="Note for the stuffing gang"
            rows={2}
            maxLength={PLAN_NOTE_MAX}
            showCount
            placeholder="Lashing, dunnage, what to mind: e.g. Timber under the tank, 4 chains to the lashing rings, no forklift on the roof side."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className={`${HINT} m-0 mt-6`}>Printed on the plan&apos;s PDF, with each line&apos;s own lashing note (a line&apos;s &quot;⋯&quot; menu, Pins, stacking, dangerous goods and lashing).</p>
        </SectionCard>
        <EquipmentCard nominated={nominated} unit={unit} onChange={setNominated} rules={rules} onSettings={() => setSettingsOpen(true)} />
        {/* Always here: without cargo to compare it hides itself, and keeps its alternatives. */}
        <CompareCard cargo={tooMuch === null ? cargo : []} plan={loadPlan} nominated={nominated} rules={rules} onUse={setNominated} />
        <ResultPanel
          plan={loadPlan}
          unit={unit}
          colourOf={colourOf}
          numberOf={numberOf}
          unplanned={unplanned}
          tooMuch={tooMuch}
          nothingNominated={nominated !== null && nominated.length === 0 && cargo.length > 0}
          planName={name}
          dgWarningOf={(load) => dgWarning(load, (lineId) => cargo.find((line) => line.id === lineId))}
        />
      </div>

      {/* Lines read from a document join the cargo list after the lines typed so far; blank lines give way. */}
      <ReadCargoModal
        open={reading}
        onClose={() => setReading(false)}
        unit={unit}
        existing={lines}
        onAdd={(read) => setLines([...lines.filter((line) => !isBlank(line)), ...read])}
      />
      <PlannerSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <LinkJobModal open={linking} onClose={() => setLinking(false)} readJob={readJob} onLinked={linkJob} hasCargo={hasCargo} />
      <ConfirmModal
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={handleDelete}
        title={`Delete "${stored?.name ?? ""}"?`}
        description={`The plan disappears from the list for everyone.${link ? ` The ${jobWord} it is linked to is not changed.` : ""}`}
        confirmLabel="Delete plan"
        danger
        loading={isDeleting}
      />
    </div>
  );
}
