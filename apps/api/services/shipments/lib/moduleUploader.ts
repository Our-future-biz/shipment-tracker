/**
 * Who handed a file over from another module, when no person's name is found for it: a module's own (system) user has
 * none, so a haulier's POD from Trucking read "Unknown" (run 5, TC-1581).
 */
export function moduleUploader(sourceRef: string | null | undefined): string {
  const ref = sourceRef ?? "";
  if (ref.startsWith("trucking:exception:")) return "Trucking (exception)";
  if (ref.startsWith("trucking:")) return "Trucking (haulier's POD)";
  if (ref.startsWith("import-instructions:")) return "Import Instructions";
  if (ref.startsWith("tracking-reading:")) return "Tracking (document reading)";
  if (ref.startsWith("agent:")) return "The handling agent";
  return "";
}
