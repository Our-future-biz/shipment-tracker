import { Service } from "encore.dev/service";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";

// Exchange rates: the official ČNB daily fixing (imported and stored, never fetched
// while a page waits), the company ROE % and period averages for reports.
// A warehouse account (role "warehouse") works in Warehouse Concept only: lib/warehouseRole.
export default new Service("fx", { middlewares: [warehouseRoleGuard] });
