import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// What the screens of Test Council fix step 1, part 3 wire up, read from their source: what the pure
// helpers' tests (attention, loadList, schedule, customers/_lib/screening) can't show.
const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("the screening where people decide (Test Council S2-Q2)", () => {
  it("marks each shipment Link shipments offers, and warns of a ticked one with a match", () => {
    const tab = source("SailingShipmentsTab.tsx");
    const dialog = tab.slice(tab.indexOf("function LinkSailingShipmentsModal"));
    expect(dialog).toMatch(/const screening = useShipmentsScreening\(\s*candidates\.map\(\(s\) => s\.id\),\s*open,\s*\)/);
    expect(dialog).toMatch(/const mark = shipmentScreeningMark\(screening\.byShipment\.get\(s\.id\)\)/);
    expect(dialog).toMatch(/linkScreeningWarning\(/);
    expect(dialog).toMatch(/\{screeningWarning\.text\}/);
  });

  it("marks a Co-Loading shipment on its own page, beside its sailing", () => {
    const chip = readFileSync(join(__dirname, "../../../components/coLoading/ShipmentSailingChip.tsx"), "utf8");
    expect(chip).toMatch(/<ShipmentScreeningMark shipmentId=\{shipment\.id\} \/>/);
    const mark = readFileSync(join(__dirname, "../../../components/coLoading/ShipmentScreeningMark.tsx"), "utf8");
    expect(mark).toMatch(/useShipmentsScreening\(\[shipmentId\]\)/);
    // A read that failed is said, never left out as if all were clear (S2-15) - and a match known all the
    // same stays red beside it, not hidden behind "Screening not read" (Review 2, minor 8).
    expect(mark).toMatch(/const \{ known, notRead \} = shipmentScreeningMarks\(isError \? null : byShipment\.get\(shipmentId\), read && !isError\)/);
    expect(mark).toMatch(/\{known && \(/);
    expect(mark).toMatch(/\{notRead && \(/);
  });
});

describe("a party typed by hand, screened on the sailing's card (Test Council S2-Q3)", () => {
  it("records a screening for it with the name as typed, and names a match even when the Customer Database is not read (S2-15)", () => {
    const card = source("SailingScreeningCard.tsx");
    expect(card).toMatch(/await record\.mutateAsync\(\{ name: screeningOf\.name, \.\.\.params \}\)/);
    expect(card).toMatch(/\{p\.customerId === null && <TypedRecord party=\{p\} onRecord=\{\(\) => setScreeningOf\(p\)\} \/>\}/);
    expect(card).toMatch(/Matched all the same, screened as a name typed by hand/);
    const hooks = readFileSync(join(__dirname, "../../../hooks/useCoLoadingServices.ts"), "utf8");
    expect(hooks).toMatch(/api\.shipments\.coLoadingSailingScreeningRecord\(id, params\)/);
  });

  it("says where a typed name's screening comes from: another sailing's shipment, or a Customer Database company of the same name (Review money M2)", () => {
    const card = source("SailingScreeningCard.tsx");
    const record = card.slice(card.indexOf("function TypedRecord"));
    // Recorded on a shipment that is not one of this sailing's: named.
    expect(record).toMatch(/const elsewhere = last\?\.recordedOn && !party\.jobNumbers\.includes\(last\.recordedOn\) \? last\.recordedOn : null/);
    expect(record).toMatch(/recorded on \$\{elsewhere\}/);
    // Matched as a company of the Customer Database: linked to its page, where its lists and note are.
    expect(record).toMatch(/in the Customer Database as\{" "\}\s*<Link href=\{`\/customers\/\$\{last\.company\.id\}`\}/);
    // The dialog is judged on that same screening: after a company's match, Clear is a manager's.
    expect(card).toMatch(/current=\{screeningOf\?\.recorded\?\.result \?\? ""\}/);
    expect(card).toMatch(/subtitle=\{typedScreeningSubtitle\(screeningOf\)\}/);
  });
});

describe("the screening dialog (Test Council S2-16)", () => {
  it("opens on what initialScreeningResult says - nothing after a match - for a company and for a typed party alike", () => {
    const modal = readFileSync(join(__dirname, "../../customers/_components/RecordScreeningModal.tsx"), "utf8");
    expect(modal).toMatch(/useState<ScreeningResult \| null>\(initialScreeningResult\(current\)\)/);
    expect(modal).toMatch(/setResult\(initialScreeningResult\(current\)\)/);
    expect(modal).not.toMatch(/setResult\("clear"\)/);
    const company = readFileSync(join(__dirname, "../../customers/[id]/_components/CustomerScreeningCard.tsx"), "utf8");
    expect(company).toMatch(/<RecordScreeningModal/);
    // Renamed or given another VAT number since (S2-14): said on the company's card.
    expect(company).toMatch(/last\.changedSince &&/);
    expect(source("SailingScreeningCard.tsx")).toMatch(/<RecordScreeningModal/);
  });
});

describe("the schedule and the manifest", () => {
  it("shows the schedule's reading and failed states, with Try again (Test Council S2-10)", () => {
    const modal = source("ScheduleModal.tsx");
    expect(modal).toMatch(/const view = scheduleView\(\{ isLoading, isError \}, schedule\)/);
    expect(modal).toMatch(/onClick=\{\(\) => void refetch\(\)\}/);
    expect(modal).toMatch(/view === "empty" \?/);
  });

  it("shows the carrier's ETA or the ATA in the sailing's header once its Master Job carries one (Test Council S2-12)", () => {
    const page = source("CoLoadingSailingPage.tsx");
    expect(page).toMatch(/const \{ data: masterJob \} = useSailingMasterJob\(sailing\?\.id \?\? ""\)/);
    expect(page).toMatch(/const arrival = sailing \? arrivalWords\(sailing, formatDate, masterJob\?\.masterJob\) : ""/);
    expect(page).toMatch(/title=\{arrival\}>\{arrival\}</);
  });

  it("keeps the manifest from being made until the Master Job is read (Test Council S2-13)", () => {
    const tab = source("SailingShipmentsTab.tsx");
    expect(tab).toMatch(/const manifestUnready = manifestNotReady\(\{ answered: !!masterJobData, failed: masterJobFailed \}\)/);
    expect(tab).toMatch(/\{ key: "manifestPdf", disabled: !!manifestUnready/);
    expect(tab).toMatch(/\{ key: "manifestCsv", disabled: !!manifestUnready/);
    expect(tab).toMatch(/if \(kind\.startsWith\("manifest"\) && !masterJobData\)/);
  });
});
