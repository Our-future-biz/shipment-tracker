"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Dropdown, Spin, Tabs, Tooltip } from "antd";
import { DownOutlined, UploadOutlined } from "@ant-design/icons";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessToday, businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useTruckingSettings } from "@/hooks/useTrucking";
import { useConsignment, useConsignmentDocuments, useTrip, type ConsignmentDetail, type DocumentUpload, type Leg, type PodCheckInput, type StampKind, type TruckingDocument } from "@/hooks/useTruckingConsignments";
import { useConsignmentControl, type DeliveryException } from "@/hooks/useTruckingControl";
import { Badge } from "@/components/Badge";
import { LifecycleStrip } from "@/app/warehouse/_components/LifecycleStrip";
import { useUrlParam } from "@/hooks/useUrlParam";
import { btnDefault, btnPrimary } from "@/components/buttons";
import { CARD, LABEL_TEXT, LINK, PAGE_SUBTITLE, PAGE_TITLE, REF } from "@/styles/ui";
import { LINK_BTN, LINK_BTN_PRIMARY } from "../../_lib/linkButtons";
import {
  CONSIGNMENT_STATUS_CHIP,
  STAMP_LABELS,
  consignmentActions,
  haulierHitText,
  pickupPapersText,
  pickupRunId,
  consignmentLifecycle,
  jobCostsHref,
  reasonsBesideNotices,
  stampOf,
  statusRank,
  stopDaysUnreadText,
  tripHref,
  type ActionState,
} from "../../_lib/consignments";
import { CUSTOMER_NOT_TOLD_PREFIX, toTellText } from "../../_lib/customerTold";
import { isExceptionOpen, offersHaulierExtra } from "../../_lib/exceptions";
import { internalPriceShown } from "../../_lib/internalBilling";
import { useConsignmentCameFrom } from "../../_lib/consignmentCameFrom";
import { podWait } from "../../_lib/podMissing";
import { eventsNotIn } from "../../_lib/trips";
import { POD_TO_CHECK_PREFIX, haulierPodWord, hubNotedDamage, podCheckText } from "../../_lib/podCheck";
import { replacePodCheckOffered } from "../../_lib/podReplace";
import { waitingFreeOf } from "../../_lib/settings";
import { TERMS } from "../../_lib/glossary";
import { isTruckingManager, managerOnlyReason } from "../../_lib/roles";
import { planningHref } from "../../_lib/planning";
import { recordAsSentLabel } from "../../_lib/transportOrder";
import { LabelsModal } from "../../_components/LabelsModal";
import { MenuLabel } from "../../_components/MenuLabel";
import { TruckingHistory } from "../../_components/TruckingHistory";
import { TruckingSendAgain } from "../../_components/TruckingSendAgain";
import { TruckingStatusChip } from "../../_components/TruckingStatusChip";
import { MarginAnswerModal } from "../../_components/MarginAnswerModal";
import { TruckingTextModal } from "../../_components/TruckingTextModal";
import { TripDialogs, type TripDialog } from "../../trips/_components/TripDialogs";
import { TripPanel } from "../../trips/_components/TripPanel";
import { AvizaceRecordModal } from "./AvizaceRecordModal";
import { AvizaceTemplateDrawer } from "./AvizaceTemplateDrawer";
import { ConsignmentAvizaceCard } from "./ConsignmentAvizaceCard";
import { ConsignmentDocumentsTab } from "./ConsignmentDocumentsTab";
import { ConfirmModal } from "@/components/ConfirmModal";
import { ConsignmentExceptionsTab, type ExceptionAction } from "./ConsignmentExceptionsTab";
import { ConsignmentEditModal } from "./ConsignmentEditModal";
import { ConsignmentLegsTimeline } from "./ConsignmentLegsTimeline";
import { ConsignmentNotices } from "./ConsignmentNotices";
import { ConsignmentOverviewTab } from "./ConsignmentOverviewTab";
import { ConsignmentStatusCards } from "./ConsignmentStatusCards";
import { ConsignmentStepBar } from "./ConsignmentStepBar";
import { DocumentUploadModal } from "./DocumentUploadModal";
import { ExceptionCreateModal } from "./ExceptionCreateModal";
import { ExceptionDecideModal } from "./ExceptionDecideModal";
import { NextStepModal } from "./NextStepModal";
import { PromiseMoveModal } from "./PromiseMoveModal";
import { ExceptionPhotoModal } from "./ExceptionPhotoModal";
import { PartnerLegModal } from "./PartnerLegModal";
import { PlanTripModal } from "./PlanTripModal";
import { HaulierExtraModal } from "./HaulierExtraModal";
import { PodCheckModal } from "./PodCheckModal";
import { PodReplaceModal } from "./PodReplaceModal";
import { StampModal } from "./StampModal";
import { StopTimesModal } from "./StopTimesModal";
import { BackLink } from "@/components/BackLink";

const TABS = ["overview", "trip", "exceptions", "documents", "history"] as const;
type Tab = (typeof TABS)[number];
const LIST_HREF = "/trucking";

type Dialog =
  | { kind: "plan" }
  | { kind: "edit" }
  | { kind: "stamp"; stamp: StampKind }
  | { kind: "void"; stamp: StampKind }
  | { kind: "upload" }
  | { kind: "checkPod" }
  | { kind: "replacePod"; pod: TruckingDocument }
  | { kind: "cancel" }
  | { kind: "return" }
  | { kind: "undoReturn" }
  | { kind: "times"; stop: "PICKUP" | "DELIVERY" }
  | { kind: "approve" }
  | { kind: "clearNotice"; notice: ConsignmentDetail["notices"][number] }
  | { kind: "partner"; leg: Leg }
  | { kind: "labels" }
  | { kind: "avizaceRecord" }
  | { kind: "movePromise" }
  | { kind: "exceptionCreate" }
  | { kind: "exception"; action: ExceptionAction; exception: DeliveryException }
  | null;

// A button that, when it cannot be used now, says why on hover.
const HeaderButton = ({ state, label, primary, onClick }: { state: ActionState; label: string; primary?: boolean; onClick: () => void }) => (
  <Tooltip title={state.allowed ? undefined : state.reason}>
    <span className="inline-flex">
      <button type="button" className={primary ? btnPrimary : btnDefault} disabled={!state.allowed} aria-label={state.allowed ? undefined : `${label} — ${state.reason}`} onClick={onClick}>
        {label}
      </button>
    </span>
  </Tooltip>
);

interface ConsignmentViewProps {
  consignmentId: string;
}

// The page of one consignment (the Warehouse job page's layout): header with the stamps and
// actions, the lifecycle, Route / Load / Money cards, the avizace and the tabs Overview · Trip &
// haulier · Exceptions · Documents · History. Every action is checked by the server too; buttons
// say why they wait.
export const ConsignmentView = ({ consignmentId }: ConsignmentViewProps) => {
  const toast = useToast();
  const { user } = useAuth();
  const cameFrom = useConsignmentCameFrom(consignmentId);
  const { settings } = useTruckingSettings();
  const { consignment: c, isLoading, error, update, cancel, returnToSender, undoReturn, stopTimes, approveMargin, refuseMargin, promiseTold, customerTold, tellingCustomer, movePromise, clearNotice, stamp, checkPod, voidStamp, planTrip, setLegPartner } = useConsignment(consignmentId);
  // A cancelled consignment keeps the trip cancelled with it, for its lifecycle and History.
  const { trip } = useTrip(c?.tripId ?? c?.lastTripId ?? null);
  // A groupage consignment's own page has no trip: its Picked up is judged by its pick-up run (pickupPapersText).
  const { trip: pickupRun } = useTrip(c ? pickupRunId(c) : null);
  const { documents, isLoading: docsLoading, loadError: docsError, reload: reloadDocs, upload, replacePod } = useConsignmentDocuments(consignmentId);
  const [tab, setTab] = useUrlParam<Tab>("tab", TABS, "overview");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [tripDialog, setTripDialog] = useState<TripDialog>(null);
  const [avizaceTextOpen, setAvizaceTextOpen] = useState(false);
  const { recordAvizace, createException, decideException, confirmException, isConfirmingException, changeHaulierExtra, setNextStep, closeException, addPhoto } = useConsignmentControl(consignmentId);

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (!c) {
    return (
      <div className="p-10 text-center text-slate-500">
        {isNotFound(error) ? "Consignment not found." : `Could not load the consignment: ${apiErrorMessage(error)}.`}{" "}
        <Link href={LIST_HREF} className={LINK}>
          Back to Consignments
        </Link>
      </div>
    );
  }

  const hasPod = documents.some((d) => d.kind === "POD");
  const actions = consignmentActions(c, trip, hasPod);
  const liveTrip = trip && trip.status !== "CANCELLED" ? trip : null;
  const levelLabel = settings?.serviceLevels.find((l) => l.code === c.serviceLevel)?.label ?? c.serviceLevel ?? "No service level";
  const close = () => setDialog(null);
  const fail = (what: string) => (e: unknown) => {
    toast.error(`${what}: ${apiErrorMessage(e)}`);
    throw e;
  };

  const handleStep = (kind: StampKind) => {
    if (kind === "confirmed") setTripDialog("confirm");
    else setDialog({ kind: "stamp", stamp: kind });
  };
  const doStamp = (kind: StampKind, at: string | null, podCheck?: PodCheckInput, overrideReason?: string) =>
    stamp({ kind, at, podCheck, overrideReason })
      .then(() => toast.success(`${STAMP_LABELS[kind]} stamped`))
      .catch(fail(`Could not stamp ${STAMP_LABELS[kind]}`));
  const doCheckPod = (req: PodCheckInput) =>
    checkPod(req)
      .then(() => toast.success(req.condition === "CLEAN" ? "POD checked: clean" : "POD checked with remarks: an exception is open"))
      .catch(fail("Could not save the check"));
  const doUpload = (req: DocumentUpload) =>
    upload(req)
      .then(() => {
        toast.success(`${req.fileName} uploaded`);
        // A POD uploaded by a user does not stamp POD received by itself; it is offered, with its check.
        if (req.kind === "POD" && c.status === "DELIVERED") setDialog({ kind: "stamp", stamp: "podReceived" });
      })
      .catch(fail("Could not upload the file"));

  const ltl = c.scope === "LTL";
  // A partner delivery is set until the goods leave our warehouse; after that a manager may still change the given
  // partner's price, with a reason (the server's buy-price lock), until it is ready to bill.
  // An event of both the consignment and its trip is listed once, with the consignment's.
  const tripEvents = trip ? eventsNotIn(trip.events, c.events) : [];
  const partnerPriceOnly = ltl && statusRank(c.status) >= statusRank("ON_LINEHAUL");
  const partnerGiven = c.legs.some((l) => l.kind === "DELIVERY" && !!l.haulierCustomerId);
  const partnerOpen =
    ltl && c.status !== "CANCELLED" && (!partnerPriceOnly || (isTruckingManager(user) && partnerGiven && c.status !== "READY_TO_BILL"));
  const legsTimeline = <ConsignmentLegsTimeline c={c} onPartner={partnerOpen ? (leg) => setDialog({ kind: "partner", leg }) : null} />;

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "overview", label: "Overview" },
    { key: "trip", label: ltl ? `${TERMS.leg}s & ${TERMS.trip.toLowerCase()}s` : `${TERMS.trip} & ${TERMS.haulier.toLowerCase()}` },
    { key: "exceptions", label: "Exceptions", count: c.exceptions.filter(isExceptionOpen).length || undefined },
    { key: "documents", label: "Documents", count: documents.length || undefined },
    { key: "history", label: "History", count: c.events.length || undefined },
  ];
  const moreItems = [
    { key: "edit", label: <MenuLabel label="Edit…" reason={actions.edit.reason} />, disabled: !actions.edit.allowed, onClick: () => setDialog({ kind: "edit" }) },
    { key: "upload", label: "Upload document…", onClick: () => setDialog({ kind: "upload" }) },
    { key: "labels", label: "Labels PDF…", onClick: () => setDialog({ kind: "labels" }) },
    {
      key: "approve",
      label: <MenuLabel label="Answer the margin…" reason={actions.approveMargin.reason} />,
      disabled: !actions.approveMargin.allowed,
      onClick: () => setDialog({ kind: "approve" }),
    },
    // The goods go back to the sender after loading (Owl Council 3, R7 · H6): a full truck picked up, not delivered.
    ...(c.permissions.canReturn ? [{ key: "return", label: "Return to sender…", onClick: () => setDialog({ kind: "return" }) }] : []),
    // A return recorded by mistake is taken back by a manager, while the goods are not delivered (Test Council S11-07).
    ...(c.returned && !c.stamps.delivered && c.status !== "CANCELLED" && isTruckingManager(user) ? [{ key: "undoReturn", label: "Undo the return…", onClick: () => setDialog({ kind: "undoReturn" }) }] : []),
    {
      key: "cancel",
      danger: true,
      label: <MenuLabel label="Cancel consignment…" reason={actions.cancel.reason} />,
      disabled: !actions.cancel.allowed,
      onClick: () => setDialog({ kind: "cancel" }),
    },
  ];
  const cancelledEvent = c.status === "CANCELLED" ? c.events.find((e) => /cancel/i.test(e.kind)) : undefined;
  const podWaiting = c.status === "DELIVERED" ? podWait(stampOf(c.stamps, "delivered")?.at, c.podReceivedAt, businessToday(), c.daysOff) : null;
  // An internal consignment's price: its charges of every month once written, else the Internal tariff's at booking (D20).
  const internalPrice = c.internal ? internalPriceShown(c.internalPrice) : null;
  const internalDepartment = c.department || "another department";
  const handleExceptionAction = (exception: DeliveryException, action: ExceptionAction) => setDialog({ kind: "exception", action, exception });
  // Only what the page shows: what turns up meanwhile is asked about again.
  const handleCustomerTold = () =>
    void customerTold(c.customerToTell.map((t) => t.key))
      .then(() => toast.success("Recorded: the customer was told"))
      .catch((e: unknown) => toast.error(`Not recorded — ${apiErrorMessage(e)}`));
  const decisionSaved = (res: { exception: { proposal: unknown } }, done: string) => toast.success(res.exception.proposal ? "Saved: a second manager confirms it before anything is booked" : done);
  // The POD to check and what the customer is to be told have their own lines, with a button, below.
  const otherAttention = reasonsBesideNotices(c).filter((r) => !r.startsWith(POD_TO_CHECK_PREFIX) && !r.startsWith(CUSTOMER_NOT_TOLD_PREFIX) && r !== podWaiting?.text);
  const podDoc = documents.find((d) => d.kind === "POD");
  const hubDamage = c.scope === "LTL" && hubNotedDamage(c.warehouseExceptions ?? []);
  const podToCheck = c.status !== "CANCELLED" && !!c.podReceivedAt && !c.podCheck;

  return (
    <div className="bg-slate-50 min-h-full">
      <div className="bg-white border-b border-slate-200 px-6 pt-4 pb-0">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex min-w-[240px] flex-1 items-start gap-2">
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap items-center gap-x-2">
                {cameFrom && (
                  <>
                    <BackLink href={cameFrom.href}>{cameFrom.label}</BackLink>
                    <span aria-hidden className="text-[13px] text-slate-300">·</span>
                  </>
                )}
                <BackLink href={LIST_HREF} arrow={!cameFrom}>Consignments</BackLink>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className={`${PAGE_TITLE} ${REF}`}>{c.ref}</h1>
                <TruckingStatusChip chip={CONSIGNMENT_STATUS_CHIP[c.status]} />
                {c.internal && (
                  <Tooltip title={`Job ${c.jobNumber} belongs to another department: no customer price, one internal line priced from the ${TERMS.internalTariff.toLowerCase()}, billed in the monthly ${TERMS.internalStatement.toLowerCase()}.`}>
                    <span className="inline-flex">
                      <Badge tone="i">Internal — billed to {internalDepartment}</Badge>
                    </span>
                  </Tooltip>
                )}
              </div>
              <div className={`mt-0.5 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 ${PAGE_SUBTITLE}`}>
                <span>
                  Customer <span className="font-semibold text-slate-900">{c.customerName}</span>
                </span>
                <span>
                  Job{" "}
                  <Link href={jobCostsHref(c.shipmentId)} className={`${LINK} ${REF} font-semibold`}>
                    {c.jobNumber}
                  </Link>
                </span>
                {liveTrip && (
                  <span>
                    {TERMS.trip}{" "}
                    <Link href={tripHref(liveTrip.id)} className={`${LINK} ${REF} font-semibold`}>
                      {liveTrip.ref}
                    </Link>{" "}
                    · {liveTrip.haulierName}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            {ltl ? (
              <Tooltip title={actions.planTrip.reason}>
                <Link href={planningHref(c.pickupDate)} className={c.status === "BOOKED" ? LINK_BTN_PRIMARY : LINK_BTN}>
                  Planning
                </Link>
              </Tooltip>
            ) : !c.tripId || !liveTrip ? (
              <HeaderButton state={actions.planTrip} label="Plan trip…" primary={actions.planTrip.allowed} onClick={() => setDialog({ kind: "plan" })} />
            ) : (
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: [
                    { key: "print", label: <MenuLabel label="Print…" reason={actions.printOrder.reason} />, disabled: !actions.printOrder.allowed, onClick: () => setTripDialog("print") },
                    {
                      key: "send",
                      label: <MenuLabel label={recordAsSentLabel(!!liveTrip.transportOrder?.sentAt)} reason={actions.sendOrder.reason} />,
                      disabled: !actions.sendOrder.allowed,
                      onClick: () => setTripDialog("send"),
                    },
                  ],
                }}
              >
                <Tooltip title={actions.printOrder.allowed ? undefined : actions.printOrder.reason}>
                  <button type="button" className={c.status === "PLANNED" && actions.sendOrder.allowed ? btnPrimary : btnDefault}>
                    {TERMS.transportOrder} <DownOutlined className="text-[10px]" />
                  </button>
                </Tooltip>
              </Dropdown>
            )}
            <ConsignmentStepBar c={c} actions={actions} onStep={handleStep} onVoid={(kind) => setDialog({ kind: "void", stamp: kind })} />
            {/* A cancelled consignment moved no goods: no POD (the server refuses one too). */}
            {c.status !== "CANCELLED" && (
              <button type="button" className={btnDefault} onClick={() => setDialog({ kind: "upload" })}>
                <UploadOutlined /> Upload {TERMS.pod}…
              </button>
            )}
            <Dropdown trigger={["click"]} menu={{ items: moreItems }}>
              <button type="button" className={btnDefault}>
                Actions <DownOutlined className="text-[10px]" />
              </button>
            </Dropdown>
          </div>
        </div>

        {c.status === "CANCELLED" && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message={cancelledEvent ? `Cancelled ${businessDateTime(cancelledEvent.at)}${cancelledEvent.by ? ` by ${cancelledEvent.by}` : ""} — ${cancelledEvent.summary}` : "Cancelled"}
            description="Its Trucking cost lines were removed from the job. Nothing can be changed here."
          />
        )}
        {podWaiting && <Alert className="mt-3" type={podWaiting.missing ? "error" : "info"} showIcon message={podWaiting.text} />}
        {podToCheck && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message="POD to check"
            description={`The POD of ${c.ref} is in${podDoc?.source === "HAULIER" ? ", uploaded by the haulier" : ""}. Look at it and say how it came back: Billing and the haulier's payment wait for the check.`}
            action={
              <button type="button" className={btnPrimary} onClick={() => setDialog({ kind: "checkPod" })}>
                Check POD…
              </button>
            }
          />
        )}
        {c.podCheck && c.podCheck.condition && (
          <div className={`mt-3 text-[13px] ${c.podCheck.condition === "REMARKS" ? "text-amber-700" : "text-slate-600"}`}>{podCheckText(c.podCheck)}</div>
        )}
        {c.status !== "CANCELLED" && otherAttention.length > 0 && (
          <Alert className="mt-3" type="error" showIcon message="Needs attention" description={otherAttention.join(" · ")} />
        )}
        {c.status !== "CANCELLED" && stopDaysUnreadText(c.stopDaysKnown) && <Alert className="mt-3" type="warning" showIcon message={stopDaysUnreadText(c.stopDaysKnown)} />}
        {c.customerToTell.length > 0 && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message="Customer to tell"
            description={`${toTellText(c.customerToTell)} — ${c.internal ? "tell the department it is for" : `tell ${c.customerName || "the customer"}`} before they hear it from their consignee, then record it.`}
            action={
              <button type="button" className={btnPrimary} disabled={tellingCustomer} onClick={handleCustomerTold}>
                Customer told
              </button>
            }
          />
        )}
        <ConsignmentNotices notices={c.notices} clearReason={managerOnlyReason(user, "clear a notice")} onClear={(notice) => setDialog({ kind: "clearNotice", notice })} />

        <div className="mt-3">
          <LifecycleStrip l={consignmentLifecycle(c, trip)} />
        </div>

        <ConsignmentStatusCards
          c={c}
          trip={liveTrip}
          levelLabel={levelLabel}
          approveMargin={actions.approveMargin}
          onApproveMargin={() => setDialog({ kind: "approve" })}
          internalPrice={internalPrice}
          onMovePromise={() => setDialog({ kind: "movePromise" })}
          onPromiseTold={() =>
            void promiseTold()
              .then(() => toast.success("Recorded: the customer was told"))
              .catch((e: unknown) => toast.error(`Not recorded — ${apiErrorMessage(e)}`))
          }
        />
        <ConsignmentAvizaceCard c={c} onTemplate={() => setAvizaceTextOpen(true)} onRecord={() => setDialog({ kind: "avizaceRecord" })} />

        <Tabs
          activeKey={tab}
          onChange={(k) => setTab(k as Tab)}
          className="mt-4 [&_.ant-tabs-nav::before]:!border-b-0 [&>.ant-tabs-nav]:!mb-0"
          items={tabs.map((t) => ({
            key: t.key,
            label: (
              <span>
                {t.label}
                {t.count ? (
                  <span className={`ml-1.5 rounded-full px-1.5 text-[11px] font-semibold ${tab === t.key ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-500"}`}>{t.count}</span>
                ) : null}
              </span>
            ),
          }))}
        />
      </div>

      <div className="p-6">
        {tab === "overview" && (
          <div className="flex flex-col gap-4">
            {ltl && legsTimeline}
            <ConsignmentOverviewTab
              c={c}
              freeMinutes={waitingFreeOf(settings)[c.scope === "LTL" ? "LTL" : "FTL"]}
              onTimes={c.status === "CANCELLED" ? undefined : (stop) => setDialog({ kind: "times", stop })}
            />
          </div>
        )}
        {tab === "trip" && ltl && legsTimeline}
        {tab === "trip" &&
          !ltl &&
          (trip ? (
            <TripPanel trip={trip} actions={actions} manager={isTruckingManager(user)} linkToTrip onDialog={setTripDialog} />
          ) : (
            <div className={`${CARD} flex flex-col items-center gap-3 px-8 py-10 text-center`}>
              <p className="m-0 text-[13px] text-slate-500">
                No trip yet. Plan one: the hauliers with a buy tariff for this lane are offered, preferred lane first, then cheapest.
              </p>
              <HeaderButton state={actions.planTrip} label="Plan trip…" primary onClick={() => setDialog({ kind: "plan" })} />
            </div>
          ))}
        {tab === "exceptions" && <ConsignmentExceptionsTab c={c} manager={isTruckingManager(user)} user={user} onCreate={() => setDialog({ kind: "exceptionCreate" })} onAction={handleExceptionAction} />}
        {tab === "documents" && (
          <ConsignmentDocumentsTab
            c={c}
            documents={documents}
            isLoading={docsLoading}
            loadError={docsError}
            onReload={reloadDocs}
            onUpload={() => setDialog({ kind: "upload" })}
            manager={isTruckingManager(user)}
            onReplacePod={(pod) => setDialog({ kind: "replacePod", pod })}
          />
        )}
        {tab === "history" && (
          <section className={`${CARD} p-4`}>
            <TruckingSendAgain consignmentId={c.id} manager={isTruckingManager(user)} />
            <TruckingHistory events={c.events} />
            {trip && tripEvents.length > 0 && (
              <>
                <h3 className={`${LABEL_TEXT} mb-2 mt-5`}>
                  {TERMS.trip} {trip.ref}
                </h3>
                <TruckingHistory events={tripEvents} />
              </>
            )}
          </section>
        )}
      </div>

      {dialog?.kind === "plan" && (
        <PlanTripModal
          c={c}
          onClose={close}
          onPlan={(req) =>
            planTrip(req)
              .then((res) => toast.success(`${res.trip.ref} planned with ${res.trip.haulierName} — send the transport order next`))
              .catch(fail("Could not plan the trip"))
          }
        />
      )}
      {dialog?.kind === "edit" && (
        <ConsignmentEditModal c={c} limited={actions.editLimited} onClose={close} onSave={(req) => update(req).then(() => toast.success(`${c.ref} saved`))} />
      )}
      {dialog?.kind === "stamp" && (
        <StampModal
          bookedAt={c.createdAt}
          kind={dialog.stamp}
          note={dialog.stamp === "podReceived" && !hasPod ? "No POD document is uploaded: as a manager you stamp it without one, and say why (logged). The haulier's invoice then waits for a manager." : undefined}
          noPodFile={dialog.stamp === "podReceived" && !hasPod}
          haulierPod={dialog.stamp === "podReceived" ? haulierPodWord(podDoc) : null}
          hubDamage={dialog.stamp === "podReceived" && hubDamage}
          haulierHit={haulierHitText(c.needsAttention) ?? pickupPapersText(c.scope === "LTL" ? pickupRun : liveTrip)}
          manager={c.permissions.canVoidStamp}
          onClose={close}
          onSubmit={(at, podCheck, overrideReason) => doStamp(dialog.stamp, at, podCheck, overrideReason)}
        />
      )}
      {dialog?.kind === "void" && (
        <TruckingTextModal
          title={`Void ${STAMP_LABELS[dialog.stamp]}`}
          hint={`Clears the ${STAMP_LABELS[dialog.stamp]} stamp on ${c.ref}; the status follows the stamps that remain. The old stamp, who voided it and the reason stay in the history. The job is not changed back — correct it in Shipments if needed.`}
          placeholder="Reason (required)"
          okText="Void stamp"
          danger
          onClose={close}
          onSubmit={(reason) =>
            voidStamp({ kind: dialog.stamp, reason })
              .then(() => toast.success(`${STAMP_LABELS[dialog.stamp]} voided — logged`))
              .catch(fail("Could not void the stamp"))
          }
        />
      )}
      {dialog?.kind === "upload" && (
        <DocumentUploadModal
          defaultKind={c.status === "CANCELLED" ? "OTHER" : "POD"}
          podAllowed={c.status !== "CANCELLED"}
          // The upload closes its dialog after it has moved on to "Stamp POD received?": that offer stays.
          onClose={() => setDialog((d) => (d?.kind === "upload" ? null : d))}
          onUpload={doUpload}
        />
      )}
      {dialog?.kind === "checkPod" && (
        <PodCheckModal consignmentRef={c.ref} jobNumber={c.jobNumber} pod={podDoc} hubDamage={hubDamage} delivered={c.stamps.delivered ?? null} onClose={close} onSubmit={doCheckPod} />
      )}
      {dialog?.kind === "replacePod" && (
        <PodReplaceModal
          consignmentRef={c.ref}
          pod={dialog.pod}
          checkOffered={replacePodCheckOffered(c)}
          hubDamage={hubDamage}
          onClose={close}
          onSubmit={(req) =>
            replacePod({ docId: dialog.pod.id, ...req })
              .then(() => toast.success(req.podCheck ? "POD replaced and checked" : c.podCheck ? "POD replaced — the check was taken back: check the new POD" : "POD replaced"))
              .catch(fail("Could not replace the POD"))
          }
        />
      )}
      {dialog?.kind === "cancel" && (
        <TruckingTextModal
          title={`Cancel ${c.ref}`}
          hint={`The consignment is cancelled and its Trucking cost lines are removed from job ${c.jobNumber}. ${liveTrip?.transportOrder?.sentAt ? `Tell ${liveTrip.haulierName} yourself — the transport order went out.` : ""} The reason is logged.`}
          placeholder="Reason (required)"
          okText="Cancel consignment"
          danger
          onClose={close}
          onSubmit={(reason) =>
            cancel(reason)
              .then(() => toast.success(`${c.ref} cancelled`))
              .catch(fail("Could not cancel the consignment"))
          }
        />
      )}
      {dialog?.kind === "times" && (
        <StopTimesModal
          title={`${dialog.stop === "PICKUP" ? "Pick-up" : "Delivery"}: when the truck arrived and left`}
          arrival={(dialog.stop === "PICKUP" ? c.pickup : c.delivery).actualArrival}
          departure={(dialog.stop === "PICKUP" ? c.pickup : c.delivery).actualDeparture}
          freeMinutes={waitingFreeOf(settings)[c.scope === "LTL" ? "LTL" : "FTL"]}
          onClose={close}
          onSave={(times) =>
            stopTimes({ stop: dialog.stop, ...times, version: c.version })
              .then(() => toast.success("Times saved"))
              .catch(fail("Could not save the times"))
          }
        />
      )}
      {dialog?.kind === "return" && (
        <TruckingTextModal
          title={`Return ${c.ref} to the sender`}
          hint={`The goods go back to the pick-up place: it becomes the delivery stop (the one it was is kept)${liveTrip?.transportOrder?.sentAt ? `, and the transport order to ${liveTrip.haulierName} is to be sent again` : ""}. A manager then records what the haulier and the customer are charged on the trip. The reason is logged.`}
          placeholder="Why the goods go back (required)"
          okText="Return to sender"
          onClose={close}
          onSubmit={(reason) =>
            returnToSender(reason)
              .then(() => toast.success(`${c.ref} goes back to the sender`))
              .catch(fail("Could not record the return"))
          }
        />
      )}
      {dialog?.kind === "undoReturn" && (
        <TruckingTextModal
          title={`Undo the return of ${c.ref}`}
          hint={`For a return recorded by mistake: the delivery stop is the consignee's again (${c.returned?.delivery.name ?? ""}${c.returned?.delivery.city ? `, ${c.returned.delivery.city}` : ""}). If the transport order was sent again since the return, it is to be sent once more. The reason is logged.`}
          placeholder="Why the return is undone (required)"
          okText="Undo the return"
          onClose={close}
          onSubmit={(reason) =>
            undoReturn(reason)
              .then(() => toast.success(`${c.ref} goes to the consignee again`))
              .catch(fail("Could not undo the return"))
          }
        />
      )}
      {dialog?.kind === "approve" && (
        <MarginAnswerModal
          name={c.ref}
          figures={{ sellCzk: c.sellCzk, buyCzk: c.buyCzk, buyReal: c.buyReal, marginCzk: c.marginCzk, marginPercent: c.marginPercent, floorCzk: c.marginFloorCzk, haulier: c.haulierName ?? "" }}
          refused={c.marginRefused && c.marginRefusal ? `Refused by ${c.marginRefusal.byName}: “${c.marginRefusal.reason}”. You can still approve it.` : undefined}
          onClose={close}
          onAnswer={(answer, reason) =>
            (answer === "approve" ? approveMargin : refuseMargin)(reason)
              .then(() => toast.success(answer === "approve" ? "Margin approved" : "Margin refused"))
              .catch(fail("The margin was not answered"))
          }
        />
      )}
      {dialog?.kind === "clearNotice" && (
        <TruckingTextModal
          title="Clear notice"
          hint={`"${dialog.notice.text}" leaves Needs attention. Say how it was dealt with; your name, the time and the text are kept in the history.`}
          placeholder="How it was dealt with (required)"
          okText="Clear notice"
          onClose={close}
          onSubmit={(reason) =>
            clearNotice({ key: dialog.notice.key, reason })
              .then(() => toast.success("Notice cleared"))
              .catch(fail("Could not clear the notice"))
          }
        />
      )}
      {dialog?.kind === "labels" && <LabelsModal consignmentIds={[c.id]} what={c.ref} onClose={close} />}
      {dialog?.kind === "partner" && (
        <PartnerLegModal
          c={c}
          leg={dialog.leg}
          priceOnly={partnerPriceOnly}
          onClose={close}
          onSave={(req) =>
            setLegPartner({ legId: dialog.leg.id, req })
              .then(() => toast.success("Partner delivery saved"))
              .catch(fail("Could not save the partner delivery"))
          }
        />
      )}
      {trip && <TripDialogs trip={trip} dialog={tripDialog} onClose={() => setTripDialog(null)} onSwapped={() => setDialog({ kind: "plan" })} />}
      <AvizaceTemplateDrawer
        consignmentId={c.id}
        open={avizaceTextOpen}
        onClose={() => setAvizaceTextOpen(false)}
        onRecord={() => {
          setAvizaceTextOpen(false);
          setDialog({ kind: "avizaceRecord" });
        }}
      />
      {dialog?.kind === "movePromise" && (
        <PromiseMoveModal
          consignmentRef={c.ref}
          onClose={close}
          onSave={(req) =>
            movePromise(req)
              .then(() => toast.success("Promised day moved — tell the customer"))
              .catch(fail("Could not move the promised day"))
          }
        />
      )}
      {dialog?.kind === "avizaceRecord" && (
        <AvizaceRecordModal
          defaultContact={c.delivery.contactPhone || c.delivery.contactName}
          onClose={close}
          onSave={(req) =>
            recordAvizace(req)
              .then(() => toast.success("Delivery notice recorded"))
              .catch(fail("Could not record the delivery notice"))
          }
        />
      )}
      {dialog?.kind === "exceptionCreate" && (
        <ExceptionCreateModal
          c={c}
          freeMinutes={waitingFreeOf(settings)[c.scope]}
          onClose={close}
          onCreate={(req) =>
            createException(req)
              .then(() => toast.success("Exception raised"))
              .catch(fail("Could not raise the exception"))
          }
        />
      )}
      {dialog?.kind === "exception" && dialog.action === "decide" && (
        <ExceptionDecideModal
          exception={dialog.exception}
          manager={isTruckingManager(user)}
          internal={c.internal}
          jobNumber={c.jobNumber}
          extraTrip={
            liveTrip && offersHaulierExtra(dialog.exception.kind, isTruckingManager(user), liveTrip)
              ? { ref: liveTrip.ref, haulierName: liveTrip.haulierName, currency: liveTrip.buy!.currency }
              : null
          }
          secondManagerAboveCzk={c.secondManagerAboveCzk}
          onClose={close}
          onDecide={(req) =>
            decideException({ id: dialog.exception.id, req })
              .then((res) => decisionSaved(res, "Decision saved"))
              .catch(fail("Could not save the decision"))
          }
        />
      )}
      {dialog?.kind === "exception" && dialog.action === "next" && (
        <NextStepModal
          c={c}
          exception={dialog.exception}
          onClose={close}
          onSave={(req) =>
            setNextStep({ id: dialog.exception.id, req })
              .then(() => toast.success("Next step saved"))
              .catch(fail("Could not save the next step"))
          }
        />
      )}
      {dialog?.kind === "exception" && dialog.action === "confirm" && dialog.exception.proposal && (
        <ConfirmModal
          open
          title="Confirm the decision?"
          description={`${dialog.exception.proposal.by} decided: ${dialog.exception.proposal.text}. You confirm it as the second manager, and it is booked.`}
          confirmLabel="Confirm"
          loading={isConfirmingException}
          onClose={close}
          onConfirm={() =>
            confirmException({ id: dialog.exception.id, at: dialog.exception.proposal!.at })
              .then(() => {
                toast.success("Decision confirmed");
                close();
              })
              .catch((e: unknown) => toast.error(`Could not confirm the decision: ${apiErrorMessage(e)}`))
          }
        />
      )}
      {dialog?.kind === "exception" && dialog.action === "extra" && dialog.exception.haulierExtra && (
        <HaulierExtraModal
          exception={dialog.exception}
          secondManagerAboveCzk={c.secondManagerAboveCzk}
          onClose={close}
          onSave={(amount, reason) =>
            changeHaulierExtra({ id: dialog.exception.id, amount, reason })
              .then((res) => decisionSaved(res, amount ? "The haulier's extra changed" : "The haulier's extra taken back"))
              .catch(fail("Could not change the haulier's extra"))
          }
        />
      )}
      {dialog?.kind === "exception" && dialog.action === "close" && (
        <TruckingTextModal
          title="Close exception"
          hint="Closes the decided exception. When no other exception is open, nothing of them keeps the consignment from Ready to bill."
          placeholder="Note (optional)"
          okText="Close exception"
          minLength={0}
          onClose={close}
          onSubmit={(note) =>
            closeException({ id: dialog.exception.id, note })
              .then(() => toast.success("Exception closed"))
              .catch(fail("Could not close the exception"))
          }
        />
      )}
      {dialog?.kind === "exception" && dialog.action === "photo" && (
        <ExceptionPhotoModal
          onClose={close}
          onUpload={(req) =>
            addPhoto({ id: dialog.exception.id, req })
              .then(() => toast.success(`${req.fileName} added`))
              .catch(fail("Could not add the photo"))
          }
        />
      )}
    </div>
  );
};
