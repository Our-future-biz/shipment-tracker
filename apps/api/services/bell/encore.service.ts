import { Service } from "encore.dev/service";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";

// The bell in the top bar: one read in place of one per kind of notice (Owl Council 4, step 8). It keeps
// no data: each part is the owning service's own endpoint, asked as the signed-in user.
// A warehouse account (role "warehouse") works in Warehouse only: lib/warehouseRole.
export default new Service("bell", { middlewares: [warehouseRoleGuard] });
