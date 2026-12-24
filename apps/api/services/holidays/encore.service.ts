import { Service } from "encore.dev/service";
import { badIdGuard } from "../../lib/badIdGuard";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";

// An id in an address that is not a record's id is answered "not found", not a server error: lib/badIdGuard.
// A warehouse account (role "warehouse") works in Warehouse only: lib/warehouseRole.
export default new Service("holidays", { middlewares: [warehouseRoleGuard, badIdGuard] });
