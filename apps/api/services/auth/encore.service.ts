import { Service } from "encore.dev/service";
import { appMeta } from "encore.dev";
import log from "encore.dev/log";
import { appUrlProblem, configureAppEnvironment, resolveAppUrl } from "../../lib/appUrl";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";
import { badIdGuard } from "../../lib/badIdGuard";

// A handling agent's password link is built on APP_URL; a missing or unusable one never stops the service (lib/appUrl).
const env = appMeta().environment;
configureAppEnvironment(env);
const problem = appUrlProblem(process.env.APP_URL, env);
if (problem) log.warn("auth: APP_URL unusable, links use the fallback", { problem, fallback: resolveAppUrl(undefined, env) });

// A warehouse account (role "warehouse") works in Warehouse only: lib/warehouseRole.
// An id in an address that is not a record's id is answered "not found", not a server error: lib/badIdGuard.
export default new Service("auth", { middlewares: [warehouseRoleGuard, badIdGuard] });
