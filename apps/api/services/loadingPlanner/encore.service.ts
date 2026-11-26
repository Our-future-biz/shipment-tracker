import { Service } from "encore.dev/service";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";

// A warehouse account (role "warehouse") works in Warehouse Concept only: lib/warehouseRole.
export default new Service("loadingPlanner", { middlewares: [warehouseRoleGuard] });
