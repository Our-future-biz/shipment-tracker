import { api, type Header } from "encore.dev/api";
import log from "encore.dev/log";
import { portalAuthService } from "../services/portalAuth.service";
import { clientIp, TRUSTED_PROXY_HOPS } from "../../../lib/loginRules";
import { portalOrderService } from "../services/portalOrder.service";
import type { FileDownload } from "../interfaces/interfaces";
import type { PortalMe, PortalOrder, PortalOrderItem, PortalSetPasswordLink } from "../interfaces/portal.interfaces";

// The haulier portal: its own login (e-mail + password), separate from the app's. Every endpoint is
// `auth: false` and checks the portal session itself (header X-Portal-Session); a missing, expired
// or revoked session answers 401 "Please log in again". The app's login never acts here and a
// portal session reaches no other endpoint.

interface PortalSession {
  session?: Header<"X-Portal-Session">;
}

interface PortalOk {
  ok: boolean;
}

interface PortalOrderResponse {
  order: PortalOrder;
}

interface PortalSetPasswordRequest {
  /** The token of the one-time link */
  token: string;
  /** At least 12 characters, not the e-mail */
  password: string;
}

// Sets the password through the invitation or reset link (once; valid 72 hours).
export const portalSetPassword = api(
  { expose: true, auth: false, method: "POST", path: "/portal/set-password", sensitive: true },
  async ({ token, password }: PortalSetPasswordRequest): Promise<PortalOk> => {
    await portalAuthService.setPassword({ token, password });
    return { ok: true };
  },
);

interface PortalSetPasswordLinkResponse {
  link: PortalSetPasswordLink;
}

// Whose account a live invitation or reset link is for (the forwarder, the haulier, the e-mail), for
// its page to say so; the same 404 as the set-password for any link that can't be used. Does not use it.
export const portalSetPasswordLink = api(
  { expose: true, auth: false, method: "GET", path: "/portal/set-password/:token", sensitive: true },
  async ({ token }: { token: string }): Promise<PortalSetPasswordLinkResponse> => ({ link: await portalAuthService.setPasswordLink(token) }),
);

interface PortalLoginRequest {
  email: string;
  password: string;
  userAgent?: Header<"User-Agent">;
  forwardedFor?: Header<"X-Forwarded-For">;
}

interface PortalLoginResponse {
  /** The session token: send it as X-Portal-Session */
  session: string;
  expiresAt: string;
  me: PortalMe;
}

// Logs in. Unknown e-mail, wrong password and a locked account (5 wrong passwords: 15 minutes, then
// longer) get the same answer; an IP with 20 failed logins in 15 minutes is told to wait (429).
export const portalLogin = api(
  { expose: true, auth: false, method: "POST", path: "/portal/login", sensitive: true },
  async ({ email, password, userAgent, forwardedFor }: PortalLoginRequest): Promise<PortalLoginResponse> => {
    log.info("trucking portal: login attempt", { forwardedHops: (forwardedFor ?? "").split(",").filter((x) => x.trim()).length });
    const client = clientIp(forwardedFor, TRUSTED_PROXY_HOPS);
    return portalAuthService.login({ email, password }, { ip: client.ip, ipTrusted: client.trusted, userAgent: userAgent ?? "" });
  },
);

// Ends the session.
export const portalLogout = api(
  { expose: true, auth: false, method: "POST", path: "/portal/logout", sensitive: true },
  async ({ session }: PortalSession): Promise<PortalOk> => {
    await portalAuthService.logout(await portalAuthService.authenticate(session));
    return { ok: true };
  },
);

interface PortalMeResponse {
  me: PortalMe;
}

export const portalMe = api(
  { expose: true, auth: false, method: "GET", path: "/portal/me", sensitive: true },
  async ({ session }: PortalSession): Promise<PortalMeResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { me: await portalAuthService.me(caller.user) };
  },
);

interface PortalOrdersRequest extends PortalSession {
  /** open (default) or done */
  view?: "open" | "done";
}

interface PortalOrdersResponse {
  orders: PortalOrderItem[];
}

// The haulier's orders: its trips and partner deliveries.
export const portalOrders = api(
  { expose: true, auth: false, method: "GET", path: "/portal/orders", sensitive: true },
  async ({ session, view }: PortalOrdersRequest): Promise<PortalOrdersResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { orders: await portalOrderService.list(caller, view) };
  },
);

interface PortalOrderRequest extends PortalSession {
  /** A trip id or a partner delivery's leg id */
  id: string;
}

export const portalOrderGet = api(
  { expose: true, auth: false, method: "GET", path: "/portal/orders/:id", sensitive: true },
  async ({ session, id }: PortalOrderRequest): Promise<PortalOrderResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { order: await portalOrderService.get(caller, id) };
  },
);

interface PortalOrderRespondRequest extends PortalOrderRequest {
  action: "CONFIRM" | "REJECT";
  /** Required to reject */
  reason: string;
  /** To confirm (Owl Council 3, D27): the truck's plate, the trailer's (when there is one), the driver's name and phone */
  tractorPlate?: string;
  trailerPlate?: string;
  driverName?: string;
  driverPhone?: string;
  /** To confirm, once we have our own carrier conditions: they are accepted */
  acceptConditions?: boolean;
  /** The conditions' version the page showed: a Confirm of an older one is refused (Test Council S10-04) */
  conditionsVersion?: number;
  /** The order's `sentAt` the page showed: a Confirm from a page opened before a re-send is refused (S8-11) */
  orderSentAt?: string;
  /** "Not known yet": confirmed without the truck or the driver, which are chased before the pick-up (S10-Q3) */
  vehicleLater?: boolean;
}

// Confirms or rejects a trip's transport order, once.
export const portalOrderRespond = api(
  { expose: true, auth: false, method: "POST", path: "/portal/orders/:id/respond", sensitive: true },
  async ({ session, id, ...input }: PortalOrderRespondRequest): Promise<PortalOrderResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { order: await portalOrderService.respond(caller, id, input) };
  },
);

interface PortalOrderStampRequest extends PortalOrderRequest {
  kind: "LOADED" | "DEPARTED" | "ARRIVED";
  /** null = now; at most 7 days back */
  at: string | null;
}

export const portalOrderStamp = api(
  { expose: true, auth: false, method: "POST", path: "/portal/orders/:id/stamps", sensitive: true },
  async ({ session, id, kind, at }: PortalOrderStampRequest): Promise<PortalOrderResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { order: await portalOrderService.stamp(caller, id, { kind, at }) };
  },
);

interface PortalStopDeliveredRequest extends PortalOrderRequest {
  consignmentId: string;
  /** null = now; at most 7 days back */
  at: string | null;
  receiverName: string;
}

export const portalStopDelivered = api(
  { expose: true, auth: false, method: "POST", path: "/portal/orders/:id/stops/:consignmentId/delivered", sensitive: true },
  async ({ session, id, consignmentId, at, receiverName }: PortalStopDeliveredRequest): Promise<PortalOrderResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { order: await portalOrderService.delivered(caller, id, consignmentId, { at, receiverName }) };
  },
);

interface PortalPodUploadRequest extends PortalOrderRequest {
  consignmentId: string;
  fileName: string;
  /** A photo or a PDF, at most 10 MB */
  fileBase64: string;
  receiverName: string;
  /** When it was delivered: required unless the delivery is stamped already (null = not given); never in the future, and as far back as the pick-up - its stamp (an LTL consignment's gate-out or gate-in at our warehouse), or without one the planned pick-up day or the order's send, whichever is earlier (Test Council S6-03, S6-05) - and never before the booking (Council Outlay 16, D32) */
  deliveredAt: string | null;
  /** The haulier's word on the POD: CLEAN (no remarks on the CMR / delivery note) or REMARKS (Owl Council 3, R9 · C2) */
  condition?: string;
  /** With remarks: what they say (3 to 1,000 characters) */
  remarks?: string;
}

// The POD of one stop: stamps delivered (when missing) and POD received; our team then checks it.
export const portalPodUpload = api(
  { expose: true, auth: false, method: "POST", path: "/portal/orders/:id/stops/:consignmentId/pod", bodyLimit: 15 * 1024 * 1024, sensitive: true },
  async ({ session, id, consignmentId, ...input }: PortalPodUploadRequest): Promise<PortalOrderResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { order: await portalOrderService.pod(caller, id, consignmentId, { ...input, deliveredAt: input.deliveredAt ?? null }) };
  },
);

interface PortalFileResponse {
  file: FileDownload;
}

// The transport order as a PDF, regenerated without the Pick-up PIN.
export const portalTransportOrderPdf = api(
  { expose: true, auth: false, method: "GET", path: "/portal/orders/:id/transport-order", sensitive: true },
  async ({ session, id }: PortalOrderRequest): Promise<PortalFileResponse> => {
    const caller = await portalAuthService.authenticate(session);
    return { file: await portalOrderService.transportOrder(caller, id) };
  },
);
