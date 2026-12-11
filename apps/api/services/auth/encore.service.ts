import { Service } from "encore.dev/service";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";
import { badIdGuard } from "../../lib/badIdGuard";

// A warehouse account (role "warehouse") works in Warehouse Concept only: lib/warehouseRole.
// An id in an address that is not a record's id is answered "not found", not a server error: lib/badIdGuard.
export default new Service("auth", { middlewares: [warehouseRoleGuard, badIdGuard] });
