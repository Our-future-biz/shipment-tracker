"use client";

import { Alert, Spin } from "antd";
import { KPI_TILE_CLASS } from "@/components/KpiTile";
import { apiErrorMessage } from "@/lib/api";
import { useTariffVersionDiff, type TariffSide } from "@/hooks/useTrucking";
import { CARD, HINT, KPI_VALUE, LABEL_TEXT } from "@/styles/ui";
import { affectedText } from "../../_lib/reports";
import { DIFF_CELL_LIMIT, diffStructureLines, diffTiles, isSameAsAgainst } from "../../_lib/tariffUpload";
import { validityLabel, versionLabel } from "../../_lib/tariffs";
import { TariffDiffCellsTable, diffToneClass } from "./TariffDiffCellsTable";
import { sentence } from "../../_lib/format";

interface TariffDiffPanelProps {
  versionId: string;
  currency: string;
  side: TariffSide;
  levelLabel: (code: string) => string;
}

// What a version changes against the tariff's active one: counts and the size of the changes, new
// or dropped zones, levels and surcharges, then every price that differs. Used by the upload wizard
// and the version page.
export const TariffDiffPanel = ({ versionId, currency, side, levelLabel }: TariffDiffPanelProps) => {
  const { diff, isLoading, error } = useTariffVersionDiff(versionId);

  if (isLoading) {
    return (
      <div className="flex justify-center p-8">
        <Spin />
      </div>
    );
  }
  if (!diff) return <Alert type="error" showIcon message={`Could not compare the versions: ${sentence(apiErrorMessage(error))}`} />;
  if (!diff.against) {
    return <p className="m-0 text-[13px] text-slate-500">Nothing to compare with: the tariff has no active version. Every price of this version is new.</p>;
  }

  const lines = diffStructureLines(diff, levelLabel);
  const affected = affectedText(diff.affectedOpenQuotes, diff.affectedOpenConsignments);

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[13px] text-slate-700">
        Against the active version <b>{versionLabel(diff.against)}</b> (valid {validityLabel(diff.against.validFrom, diff.against.validTo)}).
        {isSameAsAgainst(diff) && " The prices are the same."}
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {diffTiles(diff).map((t) => (
          <div key={t.label} className={KPI_TILE_CLASS}>
            <div className={`${LABEL_TEXT} truncate`}>{t.label}</div>
            {/* A KPI figure (KPI_VALUE), in the colour of the change when there is one, as KpiTile's toned figure. */}
            <div className={`mt-0.5 ${t.tone === "same" ? KPI_VALUE : `text-[20px] leading-7 font-bold tabular-nums ${diffToneClass(t.tone, side)}`}`}>{t.value}</div>
          </div>
        ))}
      </div>

      {lines.length > 0 && (
        <ul className="m-0 pl-5 list-disc text-[13px] text-slate-700">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      {affected && (
        <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
          {diff.affectedOpenQuotes != null && (
            <span>
              Open quotes: <b className="tabular-nums">{diff.affectedOpenQuotes}</b>
            </span>
          )}
          {diff.affectedOpenConsignments != null && (
            <span>
              Open consignments: <b className="tabular-nums">{diff.affectedOpenConsignments}</b>
            </span>
          )}
          <span className="text-slate-500">{affected}</span>
        </div>
      )}

      {diff.cells.length > 0 && (
        <div className={`${CARD} overflow-clip`}>
          <TariffDiffCellsTable cells={diff.cells} currency={currency} side={side} levelLabel={levelLabel} />
          {diff.cells.length >= DIFF_CELL_LIMIT && (
            <p className={`m-0 px-3 py-2 ${HINT}`}>Only the {DIFF_CELL_LIMIT} largest changes are listed.</p>
          )}
        </div>
      )}
    </div>
  );
};
