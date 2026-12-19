/** One part of the bell: what the service that owns it answered, or why it did not. */
export interface BellPart {
  /** As asked for ("shipmentMentions") */
  part: string;
  /** The answer of the part's own endpoint; left out when it failed */
  data?: unknown;
  /** Why it failed, as that endpoint's error code ("permission_denied"); "not_found": no such part */
  code?: string;
  message?: string;
}
