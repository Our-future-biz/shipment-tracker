"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Button, Spin, Tooltip } from "antd";
import { CalendarOutlined, CheckOutlined, DeleteOutlined, DownloadOutlined, EyeOutlined } from "@ant-design/icons";
import { BackLink } from "@/components/BackLink";
import { LINK_CLASS } from "@/components/linkClass";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import type { SeenVersion, SupplierTariffVersion, VersionDatesChange } from "@/hooks/useSupplierTariffs";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useCanManageTariffs } from "@/lib/auth/AuthContext";
import { dirtyScreens } from "@/lib/confirmLeave";
import { businessToday, formatDateTime } from "@/lib/date";
import { dataUrlToBlob, downloadDataUrl, fileDataUrl } from "@/lib/files";
import { useFilePreview } from "@/hooks/useFilePreview";
import { swallowSecondClick } from "@/lib/swallowSecondClick";
import { useToast } from "@/lib/toast";
import { PAGE_TITLE } from "@/styles/ui";
import { LAYOUT_SOURCE_LABEL, STATUS_CHIP, approveText, pricingNote, validityText, versionLabel } from "../_lib/railTariffs";
import { tariffSectionOf } from "../_lib/tariffPages";
import { TariffChanges } from "./TariffChanges";
import { muted } from "./TariffText";
import { LayoutUnsavedContext, TARIFF_LAYOUT_SCREEN } from "./tariffLayoutUnsaved";
import { TariffVersionDatesModal } from "./TariffVersionDatesModal";
import { TariffVersionFindings, onlyPortsPending } from "./TariffVersionFindings";

/** What every kind of tariff version has: its summary, the tariff it belongs to and what the checks found. */
interface TariffVersionCore extends SupplierTariffVersion {
  tariff: { name: string; supplierCustomerId: string; supplierName: string };
  findings: interfaces.TariffFinding[];
  /** Of the tariff and its versions' dates, newest first */
  changes: interfaces.TariffChange[];
}

interface TariffVersionActions {
  approve: (version: SeenVersion) => Promise<unknown>;
  isApproving: boolean;
  /** Changes an approved version's dates */
  setDates: (change: VersionDatesChange) => Promise<unknown>;
  isSettingDates: boolean;
  discard: (version: SeenVersion) => Promise<unknown>;
  isDiscarding: boolean;
  /** The file the version was read from */
  fetchSource: (id: string) => Promise<interfaces.TariffFile>;
}

interface TariffVersionViewProps<V extends TariffVersionCore> {
  version: V | null;
  isLoading: boolean;
  error: unknown;
  /** The page of the supplier in the address: the way back while the version is not known */
  backHref: string;
  /** The supplier in words, when the version does not name it: "Rail operator" */
  supplierLabel: string;
  /** Beside the title: what the tariff is for, as chips */
  titleChips?: (version: V) => ReactNode;
  /** First in the line under the title: what the tariff is for, in words */
  forText?: (version: V) => string;
  /** The version's rows in words: "1 234 rows" */
  rowsText: (version: V) => string;
  /** After the rows: anything else the line under the title says; nothing when falsy */
  moreFacts?: (version: V) => ReactNode;
  /** Why the draft cannot be approved yet, besides errors and a missing start date */
  approveBlockedBy?: (version: V) => string | null;
  actions: TariffVersionActions;
  /** What discarding throws away */
  discardDescription: string;
  /** The version's cards below the checks; `editable` when a manager looks at a draft */
  children: (version: V, editable: boolean) => ReactNode;
}

// One version of a supplier's tariff: what was uploaded and how it was read, what the checks found,
// and the cards of its kind below. A manager approves the draft (it prices from its start date) or
// discards it, changes an approved version's dates, and approves again a version that was replaced.
export function TariffVersionView<V extends TariffVersionCore>({
  version,
  isLoading,
  error,
  backHref,
  supplierLabel,
  titleChips,
  forText,
  rowsText,
  moreFacts,
  approveBlockedBy,
  actions,
  discardDescription,
  children,
}: TariffVersionViewProps<V>) {
  const router = useRouter();
  const toast = useToast();
  const canManage = useCanManageTariffs();
  // Which question is open, and the version as it was then: approving or discarding one that changed since is refused.
  const [confirm, setConfirm] = useState<{ action: "approve" | "discard"; seenAt: string } | null>(null);
  // Why the last action was refused: said above the cards, where it covers neither the title nor the buttons.
  const [refusal, setRefusal] = useState<string | null>(null);
  const [layoutUnsaved, setLayoutUnsaved] = useState(false);
  const [datesOpen, setDatesOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // The uploaded tariff sheet (Excel or CSV) in the app's preview.
  const filePreview = useFilePreview();

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  // Also a version shown before and thrown away since: what is left of it here is no draft any more.
  if (!version || isNotFound(error)) {
    return (
      <div className="p-10 text-center text-slate-500">
        {isNotFound(error) ? "This tariff version does not exist." : `Could not load the tariff version: ${apiErrorMessage(error)}.`}{" "}
        <Link href={backHref} className={LINK_CLASS}>
          Back to the {supplierLabel.toLowerCase()}
        </Link>
      </div>
    );
  }

  const isDraft = version.status === "draft";
  const editable = canManage && isDraft;
  const chip = STATUS_CHIP[version.status];
  const label = versionLabel(version);
  const note = pricingNote(version, businessToday());
  // The version's own supplier, whatever the address says. Without the role (or the company) it has no page here.
  const section = tariffSectionOf(backHref);
  const supplierGone = !version.tariff.supplierName;
  const supplierHref = !section ? backHref : supplierGone ? section.path : `${section.path}/${version.tariff.supplierCustomerId}`;

  const ask = (action: "approve" | "discard") => {
    // A double-click's second click would land beside the question and close it.
    swallowSecondClick();
    setRefusal(null);
    setConfirm({ action, seenAt: version.updatedAt });
  };

  const handleApprove = async () => {
    if (!confirm) return;
    try {
      await actions.approve({ id: version.id, seenAt: confirm.seenAt });
      toast.success(`${label} approved`);
    } catch (e) {
      setRefusal(`Could not approve: ${apiErrorMessage(e)}`);
    }
    setConfirm(null);
  };

  const handleDiscard = async () => {
    if (!confirm) return;
    try {
      await actions.discard({ id: version.id, seenAt: confirm.seenAt });
      toast.success(`Draft ${label} discarded`);
      // The layout's unsaved changes went with the draft: leaving takes their guard along.
      dirtyScreens.delete(TARIFF_LAYOUT_SCREEN);
      router.push(supplierHref);
    } catch (e) {
      setRefusal(`Could not discard: ${apiErrorMessage(e)}`);
      setConfirm(null);
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const file = await actions.fetchSource(version.id);
      downloadDataUrl(fileDataUrl(file), file.fileName);
    } catch (e) {
      toast.error(`Could not download the file: ${apiErrorMessage(e)}`);
    } finally {
      setDownloading(false);
    }
  };

  const otherBlock = supplierGone
    ? `The company is no longer a ${supplierLabel.toLowerCase()} in the Customer Database`
    : !version.validFrom
      ? "The draft has no start date"
      : (approveBlockedBy?.(version) ?? (layoutUnsaved ? "The layout below has unsaved changes: read the file again with them, or reset them" : null));
  // Ports still to pick are an error of the draft too, but picking them is all there is to do.
  const onlyPortsLeft = onlyPortsPending(version.findings);
  const approveBlocked = version.errorCount > 0 && !(onlyPortsLeft && otherBlock) ? "The draft has errors; correct them first" : otherBlock;
  // One replaced by mistake prices again the same way a draft starts to.
  const replaced = version.status === "superseded";
  const approveLabel = replaced ? "Approve again" : "Approve";

  const lead = forText?.(version);
  const more = moreFacts?.(version);
  const facts: ReactNode[] = [
    ...(lead ? [<span key="for" className="font-medium text-slate-700">{lead}</span>] : []),
    validityText(version),
    ...(version.currency ? [version.currency] : []),
    rowsText(version),
    ...(more ? [more] : []),
    ...(version.sourceFileName ? [version.sourceFileName] : []),
    LAYOUT_SOURCE_LABEL[version.layoutSource],
  ];

  const sourceFileName = version.sourceFileName;

  return (
    <div className="bg-slate-50 min-h-full">
      {filePreview.modal}
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <BackLink href={supplierHref}>{version.tariff.supplierName || (section?.label ?? supplierLabel)}</BackLink>
        <div className="flex flex-wrap items-start gap-2 mt-1">
          {/* On a phone the buttons take a line of their own, under the title. */}
          <div className="min-w-0 basis-full md:basis-0 md:flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className={`${PAGE_TITLE} min-w-0 break-words`}>
                {version.tariff.name} · {label}
              </h1>
              <Pill tone={chip.tone}>{chip.label}</Pill>
              {note && <span className="text-[13px]">{muted(note)}</span>}
              {titleChips?.(version)}
            </div>
            <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-1">
              {facts.map((fact, i) => (
                <span key={i}>
                  {i > 0 && "· "}
                  {fact}
                </span>
              ))}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-1">
              <span>
                Uploaded {formatDateTime(version.createdAt)}
                {version.createdBy ? ` by ${version.createdBy}` : ""}
              </span>
              {version.activatedAt && (
                <span>
                  · Approved {formatDateTime(version.activatedAt)}
                  {version.activatedBy ? ` by ${version.activatedBy}` : ""}
                </span>
              )}
              {version.datesChangedAt && (
                <span>
                  · Dates changed {formatDateTime(version.datesChangedAt)}
                  {version.datesChangedBy ? ` by ${version.datesChangedBy}` : ""}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {sourceFileName && (
              <>
                {/* The sheet as uploaded, fetched only when it is opened (base64 behind the login header). */}
                <Button
                  icon={<EyeOutlined />}
                  onClick={() =>
                    void filePreview.open({
                      fileName: sourceFileName,
                      load: async () => {
                        const file = await actions.fetchSource(version.id);
                        return dataUrlToBlob(fileDataUrl(file), file.contentType || "application/octet-stream");
                      },
                    })
                  }
                >
                  Preview file
                </Button>
                <Button icon={<DownloadOutlined />} loading={downloading} onClick={handleDownload}>
                  Download file
                </Button>
              </>
            )}
            {canManage && version.status === "active" && !supplierGone && (
              <Button icon={<CalendarOutlined />} onClick={() => setDatesOpen(true)}>
                Change dates
              </Button>
            )}
            {editable && (
              <Button danger icon={<DeleteOutlined />} onClick={() => ask("discard")}>
                Discard
              </Button>
            )}
            {canManage && (isDraft || replaced) && (
              <Tooltip title={approveBlocked}>
                <Button type={replaced ? "default" : "primary"} icon={<CheckOutlined />} disabled={!!approveBlocked} onClick={() => ask("approve")}>
                  {approveLabel}
                </Button>
              </Tooltip>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-[1400px] mx-auto p-4 sm:p-6 flex flex-col gap-4 min-w-0">
        {refusal && <Alert type="error" showIcon closable message={refusal} onClose={() => setRefusal(null)} />}
        {supplierGone && (
          <Alert
            type="warning"
            showIcon
            message={
              <>
                This company is no longer a {supplierLabel.toLowerCase()} in the Customer Database, so nothing prices with its tariffs.{" "}
                <Link href={`/customers/${version.tariff.supplierCustomerId}`} className={LINK_CLASS}>
                  Open in Customer Database
                </Link>
              </>
            }
          />
        )}
        <TariffVersionFindings findings={version.findings} isDraft={isDraft} blockedBy={otherBlock} />
        <LayoutUnsavedContext value={setLayoutUnsaved}>{children(version, editable)}</LayoutUnsavedContext>
        {version.changes.length > 0 && (
          <SectionCard title="Changes of the tariff and its dates">
            <TariffChanges changes={version.changes} />
          </SectionCard>
        )}
      </div>

      <ConfirmModal
        open={confirm?.action === "approve"}
        onClose={() => setConfirm(null)}
        onConfirm={handleApprove}
        title={`${replaced ? `Approve ${label} again` : `Approve ${label}`}?`}
        description={approveText(version)}
        confirmLabel={approveLabel}
        loading={actions.isApproving}
      />
      <ConfirmModal
        open={confirm?.action === "discard"}
        onClose={() => setConfirm(null)}
        onConfirm={handleDiscard}
        title={`Discard draft ${label}?`}
        description={discardDescription}
        confirmLabel="Discard"
        danger
        loading={actions.isDiscarding}
      />
      {canManage && (
        // A new key per opening: the dialog starts with the version's dates as saved.
        <TariffVersionDatesModal
          key={datesOpen ? "open" : "closed"}
          open={datesOpen}
          onClose={() => setDatesOpen(false)}
          version={version}
          label={label}
          tariffName={version.tariff.name}
          setDates={actions.setDates}
          isSaving={actions.isSettingDates}
        />
      )}
    </div>
  );
}
