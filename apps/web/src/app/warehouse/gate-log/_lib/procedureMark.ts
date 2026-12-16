/**
 * The shipment's customs procedure when the gate record's own differs from it, for the "differs from shipment" mark next to
 * the Customs procedure field; null when they match or it is not known (mock-test run 15 Dec, WHC-2420).
 *
 * From the server's `shipmentCustomsMode` when set: the shipment's procedure as the gate last read it (the shipment follow
 * on opening the record, Refresh, the import), so a procedure changed in Shipments alone shows. Only when it is not kept
 * yet (null, a record not read since the field came) is it read from the record's History, where every reading of the shipment left a line: the creation from
 * the shipment ("Import · LCL consolidation · T1"), each Refresh from shipment ("kept (differs from shipment) — customs
 * procedure: gate SCP, shipment T1 …", or no such part when they matched) and each change of the procedure on the record
 * ("Customs procedure: SCP"). That fallback is as of the last reading of the shipment (`exact` false).
 */

interface Ev {
  kind: string;
  label: string;
  at: string;
  detail?: string;
}

const DIFFERS = /customs procedure: gate (\S+), shipment (\S+)/;

export interface ProcedureMark {
  /** The shipment's procedure. */
  mode: string;
  /** True when it is the server's kept value (`shipmentCustomsMode`); false when read from History. */
  exact: boolean;
}

export function shipmentProcedureDiffering(m: {
  shipmentId?: string | null;
  handling: string;
  customsMode: string;
  events: Ev[];
  shipmentCustomsMode?: string | null;
}): ProcedureMark | null {
  if (!m.shipmentId || m.handling === "Domestic") return null;
  if (m.shipmentCustomsMode) return m.shipmentCustomsMode !== m.customsMode ? { mode: m.shipmentCustomsMode, exact: true } : null;
  const shipment = fromHistory(m.events);
  return shipment && shipment !== "—" && shipment !== m.customsMode ? { mode: shipment, exact: false } : null;
}

/** The shipment's procedure as the record's History last read it; null when it never did. */
function fromHistory(all: Ev[]): string | null {
  let gate: string | null = null;
  let shipment: string | null = null;
  const events = [...all].sort((a, b) => a.at.localeCompare(b.at));
  for (const e of events) {
    if (e.kind === "created" && e.label.startsWith("Created from shipment") && e.detail) {
      const mode = e.detail.split(" · ").pop()?.trim() || null;
      gate = shipment = mode;
    } else if (e.kind === "customsEdited" && e.label.startsWith("Customs procedure: ")) {
      gate = e.label.slice("Customs procedure: ".length).trim();
    } else if (e.kind === "refreshedFromShipment") {
      const hit = e.detail ? DIFFERS.exec(e.detail) : null;
      if (hit) shipment = hit[2]!;
      // A refresh that kept no procedure found the two the same.
      else if (gate !== null) shipment = gate;
    }
  }
  return shipment;
}
