// The two-person override (Owl Council 2, C12): while the B/L or the pick-up PIN line is open, one manager asks
// and a second confirms; who asked cannot confirm, and the request is taken back by who asked or any manager
// (the server's rule). What the release lines offer to the caller. Pure (tested in overrideRequest.test.ts).

export interface OverrideRequestActions {
  /** "ask": a plain supervisor override (or the asking of one); "confirm": a colleague's request; null: none. */
  override: "ask" | "confirm" | null;
  /** "Take the request back". */
  withdraw: boolean;
}

/**
 * `request.askedByMe`: the server's own answer for the caller (review of system-26: "Confirm the override" was
 * offered to the manager who asked, and "Take the request back" to everybody - the server refused both).
 * `canOverride`: a manager, on a record not released, armed or overridden already.
 */
export function overrideRequestActions(request: { askedByMe: boolean } | null, p: { manager: boolean; canOverride: boolean }): OverrideRequestActions {
  const override = !p.canOverride ? null : !request ? "ask" : request.askedByMe ? null : "confirm";
  return { override, withdraw: !!request && (request.askedByMe || p.manager) };
}
