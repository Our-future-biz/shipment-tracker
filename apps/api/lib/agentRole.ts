// The handling agent's account (owner's request, 29 Dec 2026): a person of another company - the agent at
// the origin or the destination of a Co-Loading service - who signs in to the agent portal and to nothing
// else. The first account of somebody outside the company, so it is held tighter than the warehouse one: no
// names of colleagues, no table layouts, no noticeboard. The one guard every service registers
// (lib/warehouseRoleGuard, and Warehouse's own) asks agentRoleRefusal before the endpoint, so an endpoint
// added later is closed to the role until it is named here. Pure, so it is tested without the Encore runtime.

export const AGENT_ROLE = "agent";

/** What an agent's account reaches: method and path, exactly. The portal's own endpoints are added here with it. */
export const AGENT_ROLE_OPEN: readonly { method: string; path: RegExp }[] = [
  // Its own session, read again whenever the page is loaded: answers only with the caller's own user and company.
  { method: "GET", path: /^\/auth\/me\/?$/ },
  // A new password of its own, with the one it has (auth ownPassword.controller).
  { method: "POST", path: /^\/auth\/me\/password\/?$/ },
  // The portal's sailings, of the services that name its company (shipments coLoadingAgent.controller): figures and its own shipments and bookings, no money but what it booked itself.
  { method: "GET", path: /^\/co-loading\/agent\/sailings\/?$/ },
  { method: "GET", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/?$/i },
  // Its bookings on those sailings: the shipments naming it that it may book, a new booking, a change of one still waiting, its withdrawal.
  { method: "GET", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/shipments\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/bookings\/?$/i },
  { method: "PUT", path: /^\/co-loading\/agent\/bookings\/[0-9a-f-]{36}\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/bookings\/[0-9a-f-]{36}\/withdraw\/?$/i },
  // On import services it runs the consolidation (shipments coLoadingAgentQueue.controller): its queue, cargo it asks to book, boxes it
  // proposes, and its own shipments put in, taken out, moved and marked in our boxes, and a box closed for cargo.
  { method: "GET", path: /^\/co-loading\/agent\/queue\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/queue\/received\/?$/i },
  // Why its cargo waits; and what we did that it has to know, with its taking off (schemas/coLoadingAgentAct: never who of us did it).
  { method: "POST", path: /^\/co-loading\/agent\/queue\/hold\/?$/i },
  { method: "GET", path: /^\/co-loading\/agent\/news\/?$/i },
  { method: "PUT", path: /^\/co-loading\/agent\/mail\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/news\/seen\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/services\/[0-9a-f-]{36}\/cargo\/?$/i },
  { method: "PUT", path: /^\/co-loading\/agent\/cargo\/[0-9a-f-]{36}\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/cargo\/[0-9a-f-]{36}\/withdraw\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/services\/[0-9a-f-]{36}\/boxes\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/boxes\/[0-9a-f-]{36}\/withdraw\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/put\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/take-out\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/move\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/mark\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/close\/?$/i },
  // The details of a box it fills - container, seal, weights, Master B/L - and its corrections once the box has left.
  { method: "PUT", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/box\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/sailings\/[0-9a-f-]{36}\/corrections\/?$/i },
  // To change or cancel a booking we accepted, as we answer it.
  { method: "GET", path: /^\/co-loading\/agent\/changes\/?$/i },
  { method: "GET", path: /^\/co-loading\/agent\/changes\/start\/(booking|cargo)\/[0-9a-f-]{36}\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/changes\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/changes\/[0-9a-f-]{36}\/withdraw\/?$/i },
  // What we agreed for its bookings, and what it charges us itself.
  { method: "GET", path: /^\/co-loading\/agent\/money\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/charges\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/charges\/[0-9a-f-]{36}\/withdraw\/?$/i },
  // The papers: what it sends us, and those of ours one of us switched on for it. The files themselves open by a signed link.
  { method: "GET", path: /^\/co-loading\/agent\/files\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/files\/?$/i },
  { method: "POST", path: /^\/co-loading\/agent\/files\/[0-9a-f-]{36}\/withdraw\/?$/i },
];

export const AGENT_ROLE_REFUSAL = "An agent's account works in the agent portal only.";

/**
 * Why a call is refused for this role, or null: only the agent role is held, to the calls above. A call whose
 * method or path is not known is refused, never let through.
 */
export function agentRoleRefusal(role: string | null | undefined, method: string | undefined, path: string | undefined): string | null {
  if (role !== AGENT_ROLE) return null;
  const m = (method ?? "").toUpperCase();
  return AGENT_ROLE_OPEN.some((o) => o.method === m && o.path.test(path ?? "")) ? null : AGENT_ROLE_REFUSAL;
}

/** The people of the company itself: an agent's account is nobody's colleague - never an owner, a cover or tagged in a chat. */
export const colleaguesAmong = <U extends { role: string }>(users: readonly U[]): U[] => users.filter((u) => u.role !== AGENT_ROLE);
