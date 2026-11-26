import { Service } from "encore.dev/service";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";
import { appMeta } from "encore.dev";
import { configureAppEnvironment } from "../../lib/appUrl";

// The customer's links (shipment tracking, Import Instructions) are built on APP_URL (lib/appUrl). The
// environment is told here too, not only by Trucking: in a process without the Trucking service a
// missing APP_URL would otherwise be taken for local development and a link would point at localhost.
configureAppEnvironment(appMeta().environment);

// A warehouse account (role "warehouse") works in Warehouse Concept only: lib/warehouseRole.
export default new Service("shipments", { middlewares: [warehouseRoleGuard] });
