import { ErrCode, isAPIError } from "@/lib/api";

/**
 * Whether a failed request to issue came back without the server's word on it: no connection, a timeout, a reply that
 * is not the API's. The invoice may be issued then. The same request sent again (same idempotency key) gets that
 * invoice back, never a second one; any other error is the server refusing, and nothing was issued.
 */
export const noAnswer = (err: unknown): boolean =>
  !isAPIError(err) || err.code === ErrCode.Unknown || err.code === ErrCode.Internal || err.code === ErrCode.DeadlineExceeded;
