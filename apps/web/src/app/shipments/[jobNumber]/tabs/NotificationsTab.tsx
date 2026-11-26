"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageOutlined, PaperClipOutlined, RightOutlined } from "@ant-design/icons";
import { apiFileUrl } from "@/lib/api";
import { useFilePreview } from "@/hooks/useFilePreview";
import type { ShipmentItem } from "@/hooks/useShipments";
import { remeasureSettled, useShipmentAlerts, type RemeasureInformed } from "@/hooks/useShipmentAlerts";
import { useCanSeeWarehouseConcept } from "@/hooks/useWarehouseMode";
import { remeasurementHref } from "@/app/warehouse-concept/_components/remeasurementLinks";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { formatDateTime } from "@/lib/date";
import { BTN_GHOST, BTN_SM, HINT } from "@/styles/ui";
import { CustomsPill } from "./docsShared";
import { ShipmentChatDrawer, initials, shipmentChatQuery, toneFor, type ChatMessage } from "../../_components/ChatPanel";

interface NotificationsTabProps {
  shipment: ShipmentItem;
  /** Opens the tab an alert is about. */
  onOpen: (tab: string) => void;
}

// The shipment's Alerts: what needs the operations team's attention - a document customs declined
// (an approved one needs nothing, and is no alert), and the warehouse's Inform Operations whose
// remeasured figures are more or less than the shipment's (one that matches is only its chat
// message, under Notifications). Only the fact is told, newest first: a click leads to where the
// whole of it is - Documents, Cargo Details with the Warehouse's remeasurement to accept, or
// Warehouse Concept for a remeasurement of its own.
// Beside them, Notifications: the shipment's chat messages.
export function NotificationsTab({ shipment, onOpen }: NotificationsTabProps) {
  const { alerts: reviewed, remeasured, isLoading, isError } = useShipmentAlerts(shipment.id);
  // Both kinds in one list, newest first.
  const items = [
    ...reviewed.map((doc) => ({ kind: "customs" as const, at: doc.customsReviewedAt, doc })),
    ...remeasured.map((r) => ({ kind: "remeasured" as const, at: r.informedAt, r })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  let empty = "No alerts yet";
  if (isLoading) empty = "Loading alerts…";
  if (isError) empty = "Could not load alerts.";

  return (
    // Alerts and Notifications side by side (one under the other on a narrow screen).
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
      <SectionCard title="Alerts" bodyClassName="p-2" extra={items.length > 0 && <CountChip count={items.length} />}>
        {items.length === 0 ? (
          <p className={`text-center ${HINT} py-8`}>{empty}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((item) =>
              item.kind === "remeasured" ? (
                <li key={`r-${item.r.id}`}>
                  <RemeasuredAlert informed={item.r} shipmentId={shipment.id} onOpen={() => onOpen("cargo")} />
                </li>
              ) : (
                <li key={item.doc.id}>
                  <button
                    type="button"
                    onClick={() => onOpen("documents")}
                    className="w-full flex items-center gap-4 px-3 py-3 text-left rounded-md hover:bg-slate-50 border-0 bg-transparent cursor-pointer"
                  >
                    <CustomsPill status={item.doc.customsStatus} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] text-slate-900">
                        Customs {item.doc.customsStatus} <span className="font-semibold">{item.doc.fileName}</span>
                      </span>
                      <span className={`block truncate ${HINT}`}>
                        {[item.doc.documentType, item.doc.customsReviewedByName, formatDateTime(item.doc.customsReviewedAt)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 flex items-center gap-1.5 text-[13px] font-semibold text-indigo-600">
                      Open in Documents <RightOutlined className="text-[10px]" />
                    </span>
                  </button>
                </li>
              ),
            )}
          </ul>
        )}
      </SectionCard>
      <CommunicationCard shipment={shipment} />
    </div>
  );
}

const figures = (f: RemeasureInformed["shipment"]) =>
  [
    `${f.colli > 0 ? f.colli : "—"} colli`,
    `${f.weightKg > 0 ? f.weightKg.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "—"} kg`,
    `${f.volumeCbm > 0 ? f.volumeCbm.toFixed(3) : "—"} CBM`,
  ].join(" · ");

const ALERT_ROW = "w-full flex items-center gap-4 px-3 py-3 text-left rounded-md";
const ALERT_LINK = `${ALERT_ROW} hover:bg-slate-50 border-0 bg-transparent cursor-pointer`;
const OPEN_IN = "shrink-0 flex items-center gap-1.5 text-[13px] font-semibold text-indigo-600";

// One Inform Operations whose remeasured figures differ: by how much, from what to what, who told
// and when. The Warehouse's opens Cargo Details, where its remeasurement can be accepted. Warehouse
// Concept keeps its remeasured lines to itself (a prototype with its own database): Cargo Details
// neither shows nor accepts them, so its alert leads to Warehouse Concept's Remeasurement for those
// who see the concept modules, and for everyone else only says where the lines are.
function RemeasuredAlert({ informed, shipmentId, onOpen }: { informed: RemeasureInformed; shipmentId: string; onOpen: () => void }) {
  // A superadmin, or anybody of a company switched to Warehouse Concept (Owl Council 2, M6).
  const { allowed: canSeeConcepts } = useCanSeeWarehouseConcept();
  const fromConcept = informed.source === "warehouseConcept";
  const against = informed.comparedWith === "declared" ? "declared" : "Cargo Details";
  // Settled since (council finding K3): accepted, or the shipment matches it now - said, in grey, and no new alert.
  const settled = remeasureSettled(informed);
  const settledText = informed.acceptedAt
    ? `Accepted${informed.acceptedBy ? ` by ${informed.acceptedBy}` : ""} on ${formatDateTime(informed.acceptedAt)}`
    : informed.nowMatches
      ? `${against === "declared" ? "The shipment" : "Cargo Details"} matches it now`
      : "";
  const content = (
    <>
      <span
        className={`shrink-0 inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
          settled ? "bg-slate-50 text-slate-500 ring-slate-200" : "bg-red-50 text-red-700 ring-red-200"
        }`}
      >
        Remeasured
      </span>
      <span className="min-w-0 flex-1">
        {/* Wrapped, not cut: the difference is the alert. */}
        <span className={`block text-[14px] ${settled ? "text-slate-500" : "text-slate-900"}`}>
          {fromConcept ? "Warehouse Concept" : "Warehouse"} measured <span className="font-semibold">{informed.difference}</span>
        </span>
        <span className={`block ${HINT}`} title={`${against}: ${figures(informed.shipment)} → remeasured: ${figures(informed.remeasured)}`}>
          {[`${against} ${figures(informed.shipment)} → ${figures(informed.remeasured)}`, informed.informedBy, formatDateTime(informed.informedAt)].filter(Boolean).join(" · ")}
        </span>
        {settledText && <span className="block text-[12px] font-medium text-emerald-700">{settledText}</span>}
        {/* Whether the customer has heard of it (Owl Council 2, S5); told from Costs Breakdown or Issue invoice. */}
        <span className={`block text-[12px] font-medium ${informed.customerToldAt ? "text-emerald-700" : "text-amber-700"}`}>
          {informed.customerToldAt
            ? `Customer told on ${formatDateTime(informed.customerToldAt)}${informed.customerToldBy ? ` by ${informed.customerToldBy}` : ""}`
            : "Customer not told yet — the notice to copy is on Costs Breakdown"}
        </span>
      </span>
    </>
  );

  if (!fromConcept) {
    return (
      <button type="button" onClick={onOpen} className={ALERT_LINK}>
        {content}
        <span className={OPEN_IN}>
          Open in Cargo Details <RightOutlined className="text-[10px]" />
        </span>
      </button>
    );
  }
  if (canSeeConcepts) {
    return (
      <Link href={remeasurementHref(shipmentId)} className={`${ALERT_LINK} no-underline`}>
        {content}
        <span className={OPEN_IN}>
          Open in Warehouse Concept <RightOutlined className="text-[10px]" />
        </span>
      </Link>
    );
  }
  return (
    <div className={ALERT_ROW} title="Remeasured in Warehouse Concept: Cargo Details shows and accepts only the Warehouse's remeasurement">
      {content}
      <span className={`shrink-0 ${HINT}`}>In Warehouse Concept</span>
    </div>
  );
}

// Every message of the shipment's chat (the one opened from the Shipments list), newest first, to
// read here. It is the chat's own list (same query), so both always agree; reading it here does not
// mark the chat read - that stays with opening the chat, which "Open chat" does, in a drawer on
// this page (as on the Shipments list), so the shipment stays open.
function CommunicationCard({ shipment }: { shipment: ShipmentItem }) {
  const filePreview = useFilePreview();
  const queryClient = useQueryClient();
  const [chatOpen, setChatOpen] = useState(false);
  const { data, isLoading, isError } = useQuery({ ...shipmentChatQuery(shipment.id), refetchInterval: 10000 });
  const messages = [...(data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // A message's file for the app's preview. Its link lasts an hour; an expired one is renewed by
  // reading the messages again.
  const fileSource = (f: ChatMessage["attachments"][number]) => ({
    fileName: f.fileName,
    contentUrl: f.contentUrl,
    fileType: f.fileType,
    refreshUrl: async () =>
      (await queryClient.fetchQuery({ ...shipmentChatQuery(shipment.id), staleTime: 0 }))
        .flatMap((m) => m.attachments)
        .find((x) => x.id === f.id)?.contentUrl,
  });

  let empty = "No messages yet";
  if (isLoading) empty = "Loading messages…";
  if (isError) empty = "Could not load messages.";

  return (
    <>
      {filePreview.modal}
      <ShipmentChatDrawer
        shipment={chatOpen ? { id: shipment.id, jobNumber: shipment.jobNumber ?? "" } : null}
        onClose={() => setChatOpen(false)}
      />
      <SectionCard
        title="Notifications"
        bodyClassName="p-2"
        extra={
          <>
            {messages.length > 0 && <CountChip count={messages.length} />}
            <button
              type="button"
              onClick={() => setChatOpen(true)}
              className={`${BTN_GHOST} ${BTN_SM}`}
            >
              <MessageOutlined aria-hidden /> Open chat
            </button>
          </>
        }
      >
        {messages.length === 0 ? (
          <p className={`text-center ${HINT} py-8`}>{empty}</p>
        ) : (
          // About ten messages tall; older ones scroll inside the card, under its bar.
          <ul className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto overscroll-contain">
            {messages.map((m) => (
              <li key={m.id} className="flex items-start gap-3 px-3 py-3">
                <span
                  aria-hidden
                  className={`shrink-0 grid place-items-center w-8 h-8 rounded-full text-[11px] font-bold ${toneFor(m.authorId)}`}
                >
                  {initials(m.authorName)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-[13px] font-semibold text-slate-900">{m.authorName}</span>
                    <span className="ml-auto shrink-0 text-[12px] text-slate-500 tabular-nums">{formatDateTime(m.createdAt)}</span>
                  </div>
                  {m.message && (
                    <p className={`m-0 mt-0.5 text-[13px] leading-5 whitespace-pre-wrap break-words ${m.struckAt ? "text-slate-500 line-through" : "text-slate-700"}`}>{m.message}</p>
                  )}
                  {m.struckAt && <p className="m-0 mt-0.5 text-[11px] text-slate-500">Crossed out</p>}
                  {m.attachments.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {m.attachments.map((f) => (
                        <a
                          key={f.id}
                          href={apiFileUrl(f.contentUrl)}
                          target="_blank"
                          rel="noreferrer"
                          onClick={filePreview.previewOnClick(fileSource(f))}
                          title={f.fileName}
                          className="inline-flex items-center gap-1.5 max-w-[260px] rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[12px] text-indigo-600 hover:bg-slate-100"
                        >
                          <PaperClipOutlined aria-hidden className="text-slate-400" />
                          <span className="truncate">{f.fileName}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </>
  );
}
