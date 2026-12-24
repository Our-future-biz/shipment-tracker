import type { Branch, BranchInput, Country, Department } from "@/hooks/useOrgUnits";

// What a card's dialog opens with: the values of the unit clicked, or none ("new").

export const departmentValues = (target: Department | "new"): { name?: string } => (target === "new" ? {} : { name: target.name });

export const countryValues = (target: Country | "new"): { code?: string } => (target === "new" ? {} : { code: target.code });

export const branchValues = (target: Branch | "new"): Partial<BranchInput> =>
  target === "new" ? {} : { name: target.name, countryCode: target.countryCode ?? undefined, locationId: target.locationId ?? undefined };

interface DialogForm<V> {
  resetFields: () => void;
  setFieldsValue: (values: V) => void;
}

/**
 * Puts the values of this opening in the dialog's form, which outlives the dialog. Not by the form's
 * `initialValues` with `preserve={false}`: those left the unit opened before in it (OR30, N1).
 */
export function fillForm<V>(form: DialogForm<V>, values: V): void {
  form.resetFields();
  form.setFieldsValue(values);
}
