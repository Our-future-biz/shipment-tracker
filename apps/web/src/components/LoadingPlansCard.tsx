"use client";

import { useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoadingOutlined, PlusOutlined } from "@ant-design/icons";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useLoadingPlans } from "@/hooks/useLoadingPlans";
import { useUsers } from "@/hooks/useUsers";
import type { interfaces } from "@/lib/api/client";
import { formatDateTime } from "@/lib/date";
import { userByEmail } from "@/lib/people";
import { resultWords } from "@/app/loading-planner/_lib/cargoTools";
import { formatKg } from "@/app/loading-planner/_lib/units";
import { BTN_BAR, EMPTY_STATE, HINT, LINK, TD, TH } from "@/styles/ui";

interface LoadingPlansCardProps {
  kind: interfaces.PlanLinkKind;
  /** The shipment's, the quote's or the sailing's id. */
  id: string;
  /** What a new plan is opened with: the shipment's id, the quote's reference, or the sailing's id. */
  newPlanKey: string;
  /** What the card and its button are called; "Loading plans" and "New loading plan" by default. */
  title?: string;
  newLabel?: string;
  /** What the job is called in the empty card's sentence; the kind itself by default. */
  jobWord?: string;
  /** The job has no cargo lines a plan could start from: the card then shows only when plans exist. */
  onlyWithPlans?: boolean;
  /** The job has no cargo lines, and the card shows all the same (a shipment without Dimensions, every Sea FCL quote): a new plan starts empty, which it says. */
  startsEmpty?: boolean;
  /**
   * Sends what the job's page has not saved yet and resolves once the server has it: a new plan reads
   * the job's cargo from the server. False when the save was refused (the page says why): no plan opens.
   */
  beforeNewPlan?: () => Promise<boolean>;
  /** A button on every plan's row that hands the plan to the job's page, and what it is called: a quote takes a plan's equipment (Council Outlay 14, P7). */
  onUsePlan?: (planId: string) => void;
  useLabel?: string;
}

// The loading plans linked to a shipment, a quote or a Co-Loading sailing, on that job's page, and the way to a new one
// that starts with the job's cargo. A plan never changes the job.
export function LoadingPlansCard({ kind, id, newPlanKey, onlyWithPlans = false, startsEmpty = false, beforeNewPlan, title = "Loading plans", newLabel = "New loading plan", jobWord = kind, onUsePlan, useLabel = "Use" }: LoadingPlansCardProps) {
  const { plans, capped, isLoading, isError } = useLoadingPlans({ kind, id });
  // A plan stores who saved it by e-mail; the card shows the user's name, the e-mail on hover, as
  // people are shown elsewhere. The e-mail while the users load, or for one who is no user (SHP-0818).
  const { users } = useUsers();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  if (onlyWithPlans && plans.length === 0) return null;

  const newPlanHref = `/loading-planner/new?${kind}=${encodeURIComponent(newPlanKey)}`;
  // A plain click waits for the job's last edit to be saved, then opens the plan. Still a link: a
  // middle click or one with a modifier key opens the plan in another tab, as a link does.
  const handleNewPlan = async (e: MouseEvent<HTMLAnchorElement>) => {
    if (!beforeNewPlan || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      if (await beforeNewPlan()) router.push(newPlanHref);
    } finally {
      setSaving(false);
    }
  };

  let empty: string | null = null;
  if (isLoading) empty = "Loading…";
  else if (isError) empty = "Could not load the loading plans.";
  else if (plans.length === 0) empty = startsEmpty
      ? `No loading plan yet. This ${jobWord} has no ${kind === "quote" ? "package lines" : "cargo lines"}: ${newLabel} starts an empty one, linked to it.`
      : `No loading plan yet. ${newLabel} starts one with the cargo of this ${jobWord}.`;

  return (
    <SectionCard
      title={title}
      bodyClassName="p-0"
      extra={
        <>
          {plans.length > 0 && <CountChip count={plans.length} />}
          <Link href={newPlanHref} onClick={handleNewPlan} aria-busy={saving} className={`${BTN_BAR} no-underline`}>
            {saving ? <LoadingOutlined /> : <PlusOutlined />}
            {newLabel}
          </Link>
        </>
      }
    >
      {empty ? (
        <p className={`${EMPTY_STATE} m-0`}>{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={`${TH} !pl-4`}>Plan</th>
                <th className={`${TH} !text-right`}>Colli</th>
                <th className={`${TH} !text-right`}>Weight</th>
                <th className={TH}>Last saved</th>
                {onUsePlan && <th className={TH} aria-label={useLabel} />}
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => (
                <tr key={plan.id}>
                  <td className={`${TD} !pl-4`}>
                    <Link href={`/loading-planner/${plan.id}`} className={`${LINK} font-medium`}>
                      {plan.name}
                    </Link>
                    {resultWords(plan.result) && <span className="block text-[12px] text-slate-500">{resultWords(plan.result)}</span>}
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>{plan.colli.toLocaleString("en-US")}</td>
                  <td className={`${TD} text-right tabular-nums`}>{formatKg(plan.weightKg)}</td>
                  <td className={TD}>
                    {formatDateTime(plan.updatedAt)}
                    <span className="text-slate-500" title={plan.updatedBy || undefined}>
                      {" · "}
                      {userByEmail(plan.updatedBy, users)?.displayName.trim() || plan.updatedBy}
                    </span>
                  </td>
                  {onUsePlan && (
                    <td className={`${TD} text-right`}>
                      <button type="button" className={BTN_BAR} onClick={() => onUsePlan(plan.id)}>
                        {useLabel}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {capped && (
            <p className={`${HINT} m-0 px-4 py-2`} role="status">
              Only the 500 plans saved last are listed.
            </p>
          )}
        </div>
      )}
    </SectionCard>
  );
}
