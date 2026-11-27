import { APIError, middleware } from "encore.dev/api";
import { Service } from "encore.dev/service";
import { getAuthData } from "~encore/auth";
import { warehouseRoleGuard } from "../../lib/warehouseRoleGuard";
import { truckingSwitchService } from "./services/truckingSwitch.service";
import { appMeta } from "encore.dev";
import log from "encore.dev/log";
import { appUrlProblem, configureAppEnvironment, resolveAppUrl } from "../../lib/appUrl";

// Trucking: road transport by subcontracted hauliers. Phase 1 holds the trucking settings
// (service levels, vehicle types, chargeable-weight factors, margin floor, transport-order texts)
// and each haulier's trucking profile (insurance, licence, VAT checks, block, preferred lanes).

// The haulier's order link and the portal's set-password link are built on APP_URL. A missing or
// unusable value never stops the service (Encore Cloud has no plain env vars): links fall back to
// the production web app and the reason is logged once here.
const env = appMeta().environment;
configureAppEnvironment(env);
const problem = appUrlProblem(process.env.APP_URL, env);
if (problem) log.warn("trucking: APP_URL unusable, links use the fallback", { problem, fallback: resolveAppUrl(undefined, env) });

// Trucking Concept is a prototype shown to superadmins only. The menu hid it from everybody else,
// but the server let every signed-in user in: any user could create a consignment (which makes a
// real Road job with selling lines), send a haulier a transport order with a live link, or enter a
// haulier invoice that approves itself on an exact match (Owl Council 3, T1 / M1).
//
// One guard for every endpoint the web calls with a login (expose: true, auth: true), asked before
// the endpoint's own role check, so an endpoint added later is covered too. Two kinds stay outside:
//  - the haulier's own pages, the order link and the portal (expose: true, auth: false): they check
//    their own token or portal session, and hauliers have no login of ours;
//  - the endpoints other services call for their own users (expose: false): Sales' road pricing
//    (_internalTruckingRate), the Customer Database's haulier terms, Invoicing's haulier invoices,
//    Shipments' job changes, the facts of Shipments → Managers.
// Who goes through (lib/switchOver, Owl Council 3, T6 · D5): a superadmin always; a company's pilot people once
// a superadmin has switched the company on and its cut-over day has come. One path stands outside: GET
// /trucking/access, which tells anybody signed in whether they work in Trucking (the menu asks it). A warehouse
// account is refused first, by its own guard (lib/warehouseRole: it works in Warehouse Concept only).
export const ACCESS_PATH = "/trucking/access";
const truckingConceptGuard = middleware({ target: { expose: true, auth: true } }, async (req, next) => {
  const meta = req.requestMeta;
  const call = meta?.type === "api-call" ? meta : undefined;
  if (call?.method === "GET" && call.path === ACCESS_PATH) return next(req);
  const refusal = await truckingSwitchService.callRefusal(getAuthData());
  if (refusal) throw APIError.permissionDenied(refusal);
  return next(req);
});

export default new Service("trucking", { middlewares: [warehouseRoleGuard, truckingConceptGuard] });
