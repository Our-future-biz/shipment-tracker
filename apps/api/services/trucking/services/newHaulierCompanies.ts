import { customers } from "~encore/clients";

/** The new haulier companies waiting for Company approval, as Sales → Managers lists them too (D27). */
export async function newHaulierCompanies() {
  const { approvals } = await customers.supplierApprovalList();
  return approvals.filter((a) => a.status === "pending" && a.roles.includes("haulier"));
}
