import { APIError } from "encore.dev/api";

/**
 * Refuses a text longer than `max` characters, naming the field. A request type's MaxLen counts bytes,
 * and a Czech letter takes two: the type is then given room for `max` characters of any kind (4 bytes
 * each), and the limit itself is checked here.
 */
export function assertMaxChars(value: string | null | undefined, max: number, label: string): void {
  if ((value ?? "").length > max) throw APIError.invalidArgument(`${label} is too long (at most ${max} characters)`);
}
