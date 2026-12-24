// What a department's name decides. The app has no Sales or Invoicing role - the roles are user, manager and
// admin - so a user counts as one of them by the department they sit in (Settings → Users).

/** Whether a department is a Sales one: "Sales", "Sales CZ", "Air Sales". The server tells it the same way (apps/api lib/salesPolicy). */
export const isSalesDepartment = (name: string | null | undefined): boolean => /\bsales\b/i.test((name ?? "").trim());

/** Whether a department is Invoicing's: "Invoicing", "Invoices CZ". The server tells it the same way (shipments lib/shipmentEditRule). */
export const isInvoicingDepartment = (name: string | null | undefined): boolean => /^invoic/i.test((name ?? "").trim());
