"use client";

import { useEffect, useRef, useState } from "react";
import { SupplierPicker, type SupplierValue } from "@/components/SupplierPicker";
import { useKeepTyped } from "@/hooks/useAskWhileSaving";
import type { interfaces } from "@/lib/api/client";
import { LOCKED_CONTROL } from "../_lib/rowLock";

type Line = interfaces.MasterJobCostItem;

interface CostVendorCellProps<Shown> {
  line: Line;
  /** The line as the screen shows it now: handed back as it was when the change began. */
  shown: Shown;
  locked: boolean;
  /** On a supplier invoice marked paid: the vendor stays as paid. */
  paid: boolean;
  onSave: (change: { vendor: string; supplierCustomerId: string }, shown: Shown) => Promise<unknown>;
}

const same = (a: SupplierValue, b: SupplierValue) => a.name.trim() === b.name.trim() && a.supplierCustomerId === b.supplierCustomerId;

/**
 * The supplier of a master job's cost: picked from the Customer Database (saved at once, linked) or only typed (saved
 * when the field is left), as on a shipment's Costs Breakdown.
 */
export function CostVendorCell<Shown>({ line, shown, locked, paid, onSave }: CostVendorCellProps<Shown>) {
  const { vendor, supplierCustomerId } = line;
  const [value, setValue] = useState<SupplierValue>({ name: vendor, supplierCustomerId });
  // What the field holds now, for the blur that follows a pick before the state has caught up.
  const latest = useRef(value);
  // What was last saved or read: the blur after a pick doesn't save it again.
  const sent = useRef(value);
  // The line as it was when the change began; null while nothing waits.
  const base = useRef<{ shown: Shown } | null>(null);
  const put = (next: SupplierValue) => {
    latest.current = next;
    setValue(next);
  };
  useEffect(() => {
    const stored = { name: vendor, supplierCustomerId };
    sent.current = stored;
    // What a colleague saved comes in while nothing typed is waiting.
    if (!base.current) put(stored);
  }, [vendor, supplierCustomerId]);

  const save = (next: SupplierValue) => {
    const from = base.current?.shown ?? shown;
    base.current = null;
    if (same(next, sent.current)) return;
    const before = sent.current;
    sent.current = next;
    onSave({ vendor: next.name.trim(), supplierCustomerId: next.supplierCustomerId ?? "" }, from).catch(() => {
      // Not saved (said by the save itself): the line's own vendor again, unless typed in meanwhile.
      if (sent.current === next) sent.current = before;
      if (latest.current === next) put(before);
    });
  };
  useKeepTyped(() => !!base.current && !same(latest.current, sent.current), () => save(latest.current));

  return (
    <SupplierPicker
      value={value}
      className={locked ? LOCKED_CONTROL : undefined}
      plain={locked}
      readOnly={paid}
      readOnlyReason="On a supplier invoice marked paid: the vendor stays as paid until the payment is taken back on Finance → Accounts Payable"
      ariaLabel="Vendor"
      placeholder="—"
      onChange={(next) => {
        base.current ??= { shown };
        put(next);
        if (next.supplierCustomerId) save(next);
      }}
      onBlur={() => save(latest.current)}
    />
  );
}
