import ExcelJS from "exceljs";
import { businessDay, businessTime } from "../../../lib/businessDate";
import type { TruckingAuditList } from "../interfaces/managers.interfaces";
import { sheet } from "./reportWorkbook";
import { AUDIT_LABELS } from "./managersAudit";

// The audit of Trucking → Managers as an Excel workbook (Owl Council 4, K25): the rows of the period and how many each figure counts.

export async function buildAuditWorkbook(list: TruckingAuditList, about: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Shipment Tracker";
  sheet(
    wb,
    "Audit",
    [
      { header: "Day", width: 12 },
      { header: "Time (Prague)", width: 13 },
      { header: "Counted as", width: 44 },
      { header: "On what", width: 26 },
      { header: "Who", width: 26 },
      { header: "What", width: 90 },
      { header: "Why", width: 60 },
    ],
    list.rows.map((r) => [businessDay(new Date(r.at)), businessTime(new Date(r.at)), r.keys.map((k) => AUDIT_LABELS[k]).join("; "), r.ref, r.who, r.what, r.reason]),
  );
  sheet(
    wb,
    "Figures",
    [
      { header: "What", width: 60 },
      { header: "How often", width: 12 },
    ],
    [
      ...list.figures.map((f) => [f.label, f.count]),
      [],
      [about],
      ...(list.capped ? [[`Only the newest ${list.rows.length} rows are in this file: ask for a shorter period to see the others`]] : []),
      ...list.notKnown.map((n) => [`Could not be read, so not in this file: ${n}`]),
    ],
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}
