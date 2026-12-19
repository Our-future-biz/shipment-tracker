"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Dropdown } from "antd";
import { EllipsisOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { Pill } from "@/components/Pill";
import { Table } from "@/components/Table";
import { plural } from "@/components/cockpit/CockpitCard";
import { CockpitNote, NOTE_TONES } from "@/components/cockpit/CockpitLine";
import { PRAGUE_TIME } from "@/components/cockpit/CockpitSignals";
import { HandOverDialog } from "@/components/cockpit/HandOverDialog";
import { columnHead as head, figure } from "@/components/cockpit/PeopleParts";
import { notKnownText } from "@/components/cockpit/signals";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { useTruckingManagersTeam } from "@/hooks/useTruckingManagersTeam";
import { handOverToast, type HandOverTarget } from "@/lib/managerActions";
import { useToast } from "@/lib/toast";
import { CARD, CARD_BAR, CARD_TITLE, HINT, LINK } from "@/styles/ui";
import { workingDays, type Limits } from "../_lib/limits";
import { handOverJobs, handOverLabel, handOverNote, teamRows, uncoveredText, type TeamRow } from "../_lib/team";

// Trucking → Managers, the Team tab (Council Outlay 16, step 8): who answers for how many consignments in work, by the
// Handled By of their road jobs. No sorting and no ranking: it is for seeing a load that needs sharing out. A row opens
// the Cockpit narrowed to the person; its jobs are handed over with Shipments' own hand-over.

const RED = "text-red-600";

function RowMenu({ row, onHandOver }: { row: TeamRow; onHandOver: (row: TeamRow) => void }) {
  if (row.jobs.length === 0) return null;
  return (
    <span className="inline-flex" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Dropdown trigger={["click"]} placement="bottomRight" menu={{ items: [{ key: "handOver", label: handOverLabel(row.jobs.length) }], onClick: () => onHandOver(row) }}>
        <Button type="text" size="small" icon={<EllipsisOutlined className="!text-[20px]" />} aria-label={`Actions for ${row.name}`} />
      </Dropdown>
    </span>
  );
}

const columns = (onHandOver: (row: TeamRow) => void, limits: Limits | undefined): ColumnsType<TeamRow> => [
  {
    title: "Handled By",
    key: "person",
    render: (_: unknown, r) => (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        {r.href ? (
          <Link href={r.href} title={r.nobody ? "Show the consignments nobody handles on the Cockpit" : `Show the consignments of ${r.name}${r.name === r.key ? "" : ` (${r.key})`} on the Cockpit`} className={`font-semibold ${r.nobody ? "!text-red-600 hover:!underline" : LINK}`}>
            {r.name}
          </Link>
        ) : (
          <span className="font-semibold text-slate-900" title={r.nobody || r.name === r.handledBy ? undefined : r.handledBy}>
            {r.name}
          </span>
        )}
        {r.isUser === false && <Pill tone="red">not a user</Pill>}
        {r.away && (
          <Pill tone={r.uncovered > 0 && r.awayUntil ? "red" : "amber"} title="Recorded under Away… (the user menu or Settings → Users). Its cover stands in on the jobs with no Holiday Cover">
            {[r.away, r.notCovered].filter(Boolean).join(", ")}
          </Pill>
        )}
        {r.highLoad && (
          <Pill tone="amber" title="More consignments in work than 1.5 times the team's median">
            high load
          </Pill>
        )}
        {!r.nobody && !r.href && (
          <Pill tone="slate" title="Nothing of their own in work: named only as somebody's Holiday Cover">
            Holiday Cover only
          </Pill>
        )}
      </div>
    ),
  },
  {
    title: head("In work", "Consignments booked and not yet ready to bill, on the jobs with this person in Handled By"),
    key: "consignments",
    width: 120,
    render: (_: unknown, r) => (
      <div>
        {figure(r.consignments, r.nobody ? RED : undefined)}
        {r.scopes && <div className={HINT}>{r.scopes}</div>}
      </div>
    ),
  },
  { title: head("Urgent", "Of theirs, on the Cockpit's URGENT card"), key: "urgent", width: 80, render: (_: unknown, r) => figure(r.urgent, RED) },
  { title: head("Attention", "Of theirs, on the Cockpit's ATTENTION card"), key: "attention", width: 90, render: (_: unknown, r) => figure(r.attention, "text-amber-600") },
  { title: head("Pick-up today", "Planned to be picked up today (Prague)"), key: "pickupToday", width: 85, render: (_: unknown, r) => figure(r.pickupToday) },
  { title: head("Next day", "Pick-ups up to the next working day: on a Friday, Saturday to Monday"), key: "pickupNext", width: 80, render: (_: unknown, r) => figure(r.pickupNext) },
  { title: head("No trip or order", "The Cockpit's tile \"No trip or order to do\""), key: "noTruck", width: 90, render: (_: unknown, r) => figure(r.noTruck, RED) },
  { title: head("Not confirmed", "The Cockpit's tile \"Haulier not confirmed\""), key: "haulier", width: 95, render: (_: unknown, r) => figure(r.haulier, RED) },
  { title: head("Exceptions", "The Cockpit's tile \"Failed or exception\""), key: "exceptions", width: 95, render: (_: unknown, r) => figure(r.exceptions, RED) },
  { title: head("POD missing", "The Cockpit's tile \"POD missing\""), key: "podMissing", width: 90, render: (_: unknown, r) => figure(r.podMissing, RED) },
  { title: head("Not touched", `In work, and none of our people changed the consignment or its trip for ${limits ? workingDays(limits.notTouchedDays) : "some days"}; what a haulier did does not count`), key: "notTouched", width: 90, render: (_: unknown, r) => figure(r.notTouched) },
  { title: head("Holiday Cover", "Other people's jobs with a consignment in work where this person is the Holiday Cover"), key: "covers", width: 90, render: (_: unknown, r) => (r.nobody ? null : figure(r.covers)) },
  { title: <span className="sr-only">Actions</span>, key: "menu", width: 48, align: "right", fixed: "right", render: (_: unknown, r) => <RowMenu row={r} onHandOver={onHandOver} /> },
];

export function TruckingTeam() {
  const router = useRouter();
  const toast = useToast();
  const names = usePeopleNames();
  const { team, isLoading, isError } = useTruckingManagersTeam();
  // As the row was when it was opened: the minute's refresh does not change the jobs under an open dialog.
  const [handing, setHanding] = useState<TeamRow | null>(null);
  const [target, setTarget] = useState<HandOverTarget | null>(null);
  const listed = handOverJobs(handing?.jobs ?? [], target);
  const rows = team ? teamRows(team.people, names) : [];
  const uncovered = uncoveredText(rows);

  return (
    <div className="flex flex-col gap-4">
      {uncovered && <CockpitNote tone={NOTE_TONES.amber}>Nobody covers: {uncovered}. Hand the jobs over, or name a Holiday Cover, from the row&apos;s menu.</CockpitNote>}
      <section aria-label="Team" className={`${CARD} overflow-clip`}>
        <div className={CARD_BAR}>
          <span className={CARD_TITLE}>Team</span>
          <span className="text-[13px] text-slate-500">consignments in work · FTL and LTL{team ? ` · Updated ${PRAGUE_TIME.format(new Date(team.asOf))} · Prague time` : ""}</span>
        </div>
        <Table<TeamRow>
          size="small"
          rowKey={(r) => r.key}
          loading={isLoading}
          dataSource={rows}
          columns={columns(setHanding, team?.limits)}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{
            // A failed load is not an empty team.
            emptyText: isError ? <span className="text-[13px] text-red-500">Could not load the team.</span> : <span className="text-[13px] text-slate-400">{isLoading ? "" : "No consignment is in work."}</span>,
          }}
          rowClassName={(r) => (r.href ? "cursor-pointer" : "")}
          onRow={(r) => ({
            onClick: (e) => {
              if (r.href && !(e.target as HTMLElement).closest("a, button, .ant-dropdown")) router.push(r.href);
            },
          })}
        />
      </section>
      {!!team?.withoutJob && <CockpitNote tone={NOTE_TONES.amber}>{plural(team.withoutJob, "consignment")} in work on a job Shipments no longer has: counted on no row here.</CockpitNote>}
      {!!team?.notKnown.length && <CockpitNote tone={NOTE_TONES.amber}>Not known right now: {notKnownText(team.notKnown)}</CockpitNote>}

      {handing && (
        <HandOverDialog
          open
          title={handing.nobody ? "Hand over the jobs nobody handles" : `Hand over the jobs of ${handing.name}`}
          jobs={listed.jobs}
          people={team?.people ?? []}
          note={handOverNote(handing, listed)}
          onTargetChange={setTarget}
          onClose={() => setHanding(null)}
          onDone={(result) => {
            const said = handOverToast(result);
            toast[said.tone](said.text);
          }}
        />
      )}
    </div>
  );
}
