"use client";

import { useState } from "react";
import { Alert, Spin, Tabs, Tooltip } from "antd";
import { SyncOutlined } from "@ant-design/icons";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { useToast } from "@/lib/toast";
import { useFxFollowsOverview, useFxOverview, useFxSync } from "@/hooks/useFx";
import { formatDate, formatDateTime } from "@/lib/date";
import { Pill } from "@/components/Pill";
import { BTN, CARD, HINT } from "@/styles/ui";
import type { FxOverview } from "./_components/fxShared";
import { OverviewCards } from "./_components/OverviewCards";
import { useFxCurrencies, withBase } from "./_components/useFxCurrencies";
import { DailyTab } from "./_components/DailyTab";
import { AveragesTab } from "./_components/AveragesTab";
import { RoeHistoryTab } from "./_components/RoeHistoryTab";
import { ImportLogTab } from "./_components/ImportLogTab";
import { nextPullText, nothingNewText, syncWarningText } from "./_components/syncTexts";

const SYNC_ROLES = ["superadmin", "admin", "manager"];

function SyncPill({ sync }: { sync: FxOverview["sync"] }) {
  if (sync.state === "ok") {
    return (
      <Pill tone="green">
        Up to date · fixing {formatDate(sync.latestFixing)}
      </Pill>
    );
  }
  if (sync.state === "failed" || sync.state === "empty") {
    return (
      <Pill tone="red">
        {sync.state === "empty" ? "No rates imported yet" : `Last sync failed ${formatDateTime(sync.lastRunAt)}`}
      </Pill>
    );
  }
  return (
    <Pill tone="amber">
      Waiting for ČNB fixing of {formatDate(sync.expectedFixing)}
    </Pill>
  );
}

function SyncWarning({ sync, today }: { sync: FxOverview["sync"]; today: string }) {
  const text = syncWarningText(sync, today);
  if (!text) return null;
  const failed = sync.state === "failed" || sync.state === "empty";
  return (
    <div
      className={
        "rounded-xl px-4 py-3 text-[13px] border " +
        (failed ? "bg-red-50 border-red-300 text-red-800" : "bg-warn-soft border-warn/40 text-warn-ink")
      }
    >
      {text}
    </div>
  );
}

// A fixing still missing after the 16:00 pull: reported to the admins, open until it arrives.
function AlertBanner({ alerts, nextPull }: { alerts: FxOverview["alerts"]; nextPull: string }) {
  if (!alerts.length) return null;
  return (
    <div className="rounded-xl px-4 py-3 text-[13px] border bg-red-50 border-red-300 text-red-800 flex flex-col gap-1">
      {alerts.map((a) => (
        <div key={a.id}>
          <span className="font-semibold">ČNB rates missing for {formatDate(a.fixingDate)}</span> — {a.reason}.{" "}
          <span className="text-red-700/80">
            {a.emailedAt ? `Admins e-mailed ${formatDateTime(a.emailedAt)}.` : `E-mail not sent: ${a.emailError || "unknown reason"}.`}
          </span>
        </div>
      ))}
      <div className="text-[12px] text-red-700/80">This closes by itself once the rates are imported (Sync now, or the next pull {nextPull}).</div>
    </div>
  );
}

// The list as it stands (a change ahead of `data` while new rates load), without currencies ČNB
// no longer publishes and without the base; the server's list when nothing usable is chosen.
function currencyList(saved: string[], data: FxOverview): string[] {
  const usable = saved.filter((c) => data.available.includes(c) && c !== data.base);
  return usable.length ? usable : data.currencies;
}

export function FxView() {
  const toast = useToast();
  const { user } = useAuth();
  const canSync = user != null && SYNC_ROLES.includes(user.role);
  const isAdmin = user != null && (user.role === "admin" || user.role === "superadmin");

  // The user's saved choice comes with the rates (read on the server); a change made here goes ahead of its save.
  const choice = useFxCurrencies();
  const { data: read, isError, isFetching, refetch } = useFxOverview(choice.changed);
  // The rates last read stay on the page while a later read fails, with whatever is open or half-typed on it.
  const [last, setLast] = useState(read);
  if (read && read !== last) setLast(read);
  const data = read ?? last;
  useFxFollowsOverview(data);
  const sync = useFxSync();

  const handleSync = () =>
    sync.mutate(undefined, {
      onSuccess: (res) => {
        if (res.status === "failed") toast.error(`ČNB import failed${res.error ? `: ${res.error}` : ""}`);
        else if (res.status === "ok") toast.success(`Imported ${res.rowsAdded} new rates`);
        else toast.info(nothingNewText(res.latestValidDate ?? data?.sync.latestFixing ?? null, data?.sync.expectedFixing ?? ""));
      },
      onError: (e: unknown) => toast.error(`Could not sync: ${apiErrorMessage(e)}`),
    });

  if (isError && !data) {
    return <Alert type="error" showIcon message="Could not load the exchange rates. Try reloading the page." />;
  }
  if (!data) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spin />
      </div>
    );
  }
  const current = choice.changed ?? { currencies: data.currencies, base: data.base };

  return (
    <>
      <div className={`${CARD} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13px] font-semibold text-slate-900">
            {data.base === "CZK" ? "ČNB official rates — CZK per 1 unit" : `Rates in ${data.base} per 1 unit — crossed from the ČNB fixing`}
          </span>
          <SyncPill sync={data.sync} />
          <span className={HINT}>Pulled daily at 15:00 · Source: ČNB</span>
        </div>
        {canSync && (
          <Tooltip title="Fetch the latest fixing from ČNB now">
            <button type="button" className={BTN} onClick={handleSync} disabled={sync.isPending}>
              <SyncOutlined spin={sync.isPending} />
              Sync now
            </button>
          </Tooltip>
        )}
      </div>

      {isError && (
        <Alert
          type="warning"
          showIcon
          message="The rates could not be refreshed. Shown are the ones loaded last."
          action={
            <button type="button" className={BTN} onClick={() => void refetch()} disabled={isFetching}>
              Try again
            </button>
          }
        />
      )}
      <AlertBanner alerts={data.alerts} nextPull={nextPullText(data.sync, data.today)} />
      {data.alerts.length === 0 && <SyncWarning sync={data.sync} today={data.today} />}
      <OverviewCards
        data={data}
        isAdmin={isAdmin}
        list={currencyList(current.currencies, data)}
        onChangeList={(currencies) => choice.save({ ...current, currencies })}
        onChangeBase={(base) => choice.save(withBase(current, base))}
      />

      <div className={`${CARD} px-4 pt-1 pb-4`}>
        <Tabs
          defaultActiveKey="daily"
          items={[
            { key: "daily", label: "Daily rates", children: <DailyTab initialMonth={data.month} /> },
            { key: "averages", label: "Period averages", children: <AveragesTab initialYear={Number(data.today.slice(0, 4))} /> },
            { key: "roe", label: "ROE history", children: <RoeHistoryTab /> },
            { key: "log", label: "Import log", children: <ImportLogTab /> },
          ]}
        />
      </div>
    </>
  );
}
