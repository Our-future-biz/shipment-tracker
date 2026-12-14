import { Service } from "encore.dev/service";
import { badIdGuard } from "../../lib/badIdGuard";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";

// A warehouse account (role "warehouse") works in Warehouse Concept only: lib/warehouseRole.
// An id in an address that is not a record's id is answered "not found", not a server error that carried the
// query's text: lib/badIdGuard (SHP-2589, CDB-S-16).
export default new Service("warehouse", { middlewares: [warehouseRoleGuard, badIdGuard] });
