// "Bring in" on the Pick-up of a job not in the warehouse yet: the same import as Warehouse's Due in
// list. It makes the job an expected position, so its pick-up and PIN can be set up before the cargo
// arrives. Pure, so it is tested without React.

/** Who brings a job in: the office roles, as the server's import allows; never the warehouse account. */
const BRING_IN_ROLES = ["superadmin", "admin", "manager", "user"];

export const mayBringIn = (role: string | undefined): boolean => !!role && BRING_IN_ROLES.includes(role);

/** Said of a job whose pick-up is not set up yet. */
export const PICKUP_NOT_SET_UP = "The pick-up is set up once the job is brought into the warehouse.";

export const NOT_BROUGHT_IN = "Not brought in";

/** What the import's answer for the job says, as a toast. */
export function bringInOutcome(result: { outcome: "created" | "already" | "failed"; ref: string; reason: string } | undefined): {
  level: "success" | "info" | "error";
  text: string;
} {
  if (result?.outcome === "created") return { level: "success", text: `Brought into the warehouse as position ${result.ref} — set up its pick-up below` };
  if (result?.outcome === "already") return { level: "info", text: `Already in the warehouse as position ${result.ref}` };
  return { level: "error", text: result?.reason ? `${NOT_BROUGHT_IN}: ${result.reason}` : NOT_BROUGHT_IN };
}
