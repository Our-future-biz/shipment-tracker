import { describe, expect, it } from "vitest";
import { housesDirection, goingModesOf, reviveModeProblem, houseLoadTypeProblem, houseModeProblem, kindShipments, linkModeProblem, masterModeProblem, linkKindProblem, loadTypeKindProblem, loadTypesOf, masterJobKind, masterJobMode } from "../../lib/masterJobKind";

const consol = { mczNumber: "MCZCONSOL00000003", loadType: "Consolidation" };
const full = { mczNumber: "MCZFULL00000006", loadType: "Full Load" };
const plain = { mczNumber: "MCZ00000008", loadType: null };
const lcl = { jobNumber: "CZLCL00000089", loadType: "Consolidation" };
const fcl = { jobNumber: "CZFCL00000019", loadType: "Full Load" };
const airConsol = { jobNumber: "CZAIR00000018", loadType: "Consolidation" };
const blank = { jobNumber: "CZ00000011", loadType: null };

describe("masterJobKind", () => {
  it("is the master job's own Load Type, else the first filled one of its shipments, else nothing", () => {
    expect(masterJobKind(consol, [fcl])).toEqual({ loadType: "Consolidation", from: "MCZCONSOL00000003" });
    expect(masterJobKind(plain, [blank, fcl])).toEqual({ loadType: "Full Load", from: "CZFCL00000019" });
    expect(masterJobKind(plain, [blank])).toBeNull();
  });
});

describe("the refusals' wording", () => {
  it("puts the right article before a kind or a mode (MJ30-2716)", () => {
    const air = { mczNumber: "MCZCONSOL00000009", loadType: "Consolidation", freightMode: "Air Freight" };
    expect(linkModeProblem(air, [], [{ jobNumber: "CZLCL00000089", loadType: "Consolidation", freightMode: "Sea Freight" }])).toContain("is an Air Freight master job");
  });
});

describe("linkKindProblem", () => {
  it("lets a CZLCL job on a CZCONSOL master and a CZFCL job on a CZFULL one", () => {
    expect(linkKindProblem(consol, [], [lcl])).toBeNull();
    expect(linkKindProblem(full, [], [fcl])).toBeNull();
  });

  it("refuses a CZFCL job on a CZCONSOL master, and the other way round, naming both", () => {
    expect(linkKindProblem(consol, [], [fcl])).toBe(
      "CZFCL00000019 is Full Load and can't go on MCZCONSOL00000003: MCZCONSOL00000003 is a Consolidation master job - a shipment goes only on a master job of its own Load Type",
    );
    expect(linkKindProblem(full, [], [lcl])).toMatch(/^CZLCL00000089 is Consolidation and can't go on MCZFULL00000006/);
  });

  it("goes by the Load Type, not the letters: an air Consolidation fits a CZCONSOL master", () => {
    expect(linkKindProblem(consol, [], [airConsol])).toBeNull();
    expect(linkKindProblem(full, [], [airConsol])).not.toBeNull();
  });

  it("lets a shipment without a Load Type on any master job, as it takes the master job's", () => {
    expect(linkKindProblem(consol, [], [blank])).toBeNull();
    expect(linkKindProblem(full, [], [blank])).toBeNull();
  });

  it("keeps a plain master job to the filling of the shipments on it, and of those linked with it", () => {
    expect(linkKindProblem(plain, [lcl], [fcl])).toBe(
      "CZFCL00000019 is Full Load and can't go on MCZ00000008: MCZ00000008 holds Consolidation shipments (CZLCL00000089) - a shipment goes only on a master job of its own Load Type",
    );
    expect(linkKindProblem(plain, [], [lcl, fcl])).not.toBeNull();
    expect(linkKindProblem(plain, [], [lcl, airConsol, blank])).toBeNull();
  });

  it("lets a plain master job that already holds two fillings (from before the rule) take no more of either, saying so", () => {
    expect(linkKindProblem(plain, [lcl, fcl], [airConsol])).toBe(
      "CZAIR00000018 can't go on MCZ00000008: it already holds shipments of different Load Types (Consolidation, Full Load) - take off those that don't belong first",
    );
    expect(linkKindProblem(plain, [lcl, fcl], [blank])).toBeNull();
    expect(masterJobKind(plain, [lcl, fcl])).toBeNull();
  });

  it("names an air Full Load a Single Shipment, as the screen does", () => {
    const airFull = { mczNumber: "MCZFULL00000007", loadType: "Full Load", freightMode: "Air Freight" };
    expect(linkKindProblem(airFull, [], [airConsol])).toBe(
      "CZAIR00000018 is Consolidation and can't go on MCZFULL00000007: MCZFULL00000007 is a Single Shipment master job - a shipment goes only on a master job of its own Load Type",
    );
    const airSingle = { jobNumber: "CZAIR00000019", loadType: "Full Load", freightMode: "Air Freight" };
    expect(linkKindProblem({ ...consol, freightMode: "Air Freight" }, [], [airSingle])).toMatch(/^CZAIR00000019 is Single Shipment and can't go on/);
    // A sea Full Load stays a Full Load.
    expect(linkKindProblem({ ...consol, freightMode: "Sea Freight" }, [], [{ ...fcl, freightMode: "Sea Freight" }])).toMatch(/^CZFCL00000019 is Full Load/);
  });

  it("compares Load Types without regard to case or spaces", () => {
    expect(linkKindProblem({ ...consol, loadType: " consolidation" }, [], [lcl])).toBeNull();
  });
});

describe("loadTypeKindProblem", () => {
  it("refuses a Load Type a shipment on the master job does not have, listing them", () => {
    expect(loadTypeKindProblem("MCZ00000008", "Consolidation", [lcl, fcl, blank])).toBe(
      "MCZ00000008 can't become Consolidation: CZFCL00000019 on it is Full Load - take it off the master job first.",
    );
    const fcl2 = { jobNumber: "CZFCL00000020", loadType: "Full Load" };
    expect(loadTypeKindProblem("MCZ00000008", "Consolidation", [fcl, fcl2])).toBe(
      "MCZ00000008 can't become Consolidation: CZFCL00000019, CZFCL00000020 on it are Full Load - take them off the master job first.",
    );
    const project = { jobNumber: "CZ00000021", loadType: "Project Shipment" };
    expect(loadTypeKindProblem("MCZ00000008", "Consolidation", [fcl, project])).toBe(
      "MCZ00000008 can't become Consolidation: on it, CZFCL00000019 is Full Load and CZ00000021 is Project Shipment - take them off the master job first.",
    );
  });

  it("names an air Full Load a Single Shipment, as the screen does", () => {
    expect(loadTypeKindProblem("MCZ00000008", "Consolidation", [{ ...fcl, freightMode: "Air Freight" }], "Air Freight")).toBe(
      "MCZ00000008 can't become Consolidation: CZFCL00000019 on it is Single Shipment - take it off the master job first.",
    );
    expect(loadTypeKindProblem("MCZ00000008", "Full Load", [lcl], "Air Freight")).toMatch(/^MCZ00000008 can't become Single Shipment:/);
  });

  it("allows one all its filled shipments share, and a blank one", () => {
    expect(loadTypeKindProblem("MCZ00000008", "Consolidation", [lcl, airConsol, blank])).toBeNull();
    expect(loadTypeKindProblem("MCZ00000008", null, [lcl, fcl])).toBeNull();
  });
});

describe("houseLoadTypeProblem", () => {
  it("keeps a shipment on a master job to the master job's Load Type", () => {
    expect(houseLoadTypeProblem({ ...lcl, loadType: "Full Load" }, consol, [])).toBe(
      "CZLCL00000089 is on MCZCONSOL00000003, a Consolidation master job, so its Load Type stays Consolidation - take it off the master job first",
    );
    expect(houseLoadTypeProblem(lcl, consol, [])).toBeNull();
    expect(houseLoadTypeProblem({ ...lcl, loadType: null }, consol, [])).toBeNull();
  });

  it("on a plain master job, to the filling of the others", () => {
    expect(houseLoadTypeProblem({ ...lcl, loadType: "Full Load" }, plain, [airConsol])).toMatch(/which holds Consolidation shipments \(CZAIR00000018\)/);
    expect(houseLoadTypeProblem({ ...lcl, loadType: "Full Load" }, plain, [blank])).toBeNull();
  });

  it("names an air Full Load master job's filling a Single Shipment", () => {
    const airFull = { mczNumber: "MCZFULL00000007", loadType: "Full Load", freightMode: "Air Freight" };
    expect(houseLoadTypeProblem({ ...airConsol }, airFull, [])).toBe(
      "CZAIR00000018 is on MCZFULL00000007, a Single Shipment master job, so its Load Type stays Single Shipment - take it off the master job first",
    );
  });
});

describe("the master job's words by its mode (n31)", () => {
  it('names shipments of a Load Type without saying "Shipment shipments"', () => {
    expect(kindShipments("Single Shipment")).toBe("Single Shipments");
    expect(kindShipments("Project Shipment")).toBe("Project Shipments");
    expect(kindShipments("Consolidation")).toBe("Consolidation shipments");
    const airPlain = { mczNumber: "MCZ00000009", loadType: null, freightMode: "Air Freight" };
    const airFull = { jobNumber: "CZAIR00000020", loadType: "Full Load", freightMode: "Air Freight" };
    expect(houseLoadTypeProblem({ ...airConsol, freightMode: "Air Freight" }, airPlain, [airFull])).toMatch(/which holds Single Shipments \(CZAIR00000020\)/);
  });

  it("goes by the master job's own mode, else the one mode of its houses - none when they differ", () => {
    expect(masterJobMode("Sea Freight", [{ freightMode: "Air Freight" }])).toBe("Sea Freight");
    expect(masterJobMode("", [{ freightMode: "Air Freight" }, { freightMode: " air freight " }, { freightMode: "" }])).toBe("Air Freight");
    expect(masterJobMode(null, [{ freightMode: "Air Freight" }, { freightMode: "Sea Freight" }])).toBe("");
    expect(masterJobMode(null, [])).toBe("");
  });

  it("leaves a cancelled house out of its houses' mode - it goes nowhere - unless every house is cancelled", () => {
    const road = { freightMode: "Road Freight", status: "Booked" };
    const seaCancelled = { freightMode: "Sea Freight", status: "Cancelled Shipment" };
    expect(masterJobMode("", [road, road, seaCancelled])).toBe("Road Freight");
    expect(masterJobMode("", [seaCancelled])).toBe("Sea Freight");
    expect(masterJobMode("Sea Freight", [road])).toBe("Sea Freight");
    // Its Load Types still count every house, as the link rule does.
    const noMode = { mczNumber: "MCZ00000011", loadType: null, freightMode: "" };
    const live = { jobNumber: "CZ00000030", loadType: "Full Load", freightMode: "Road Freight", status: "Booked" };
    const cancelled = { jobNumber: "CZ00000031", loadType: "Consolidation", freightMode: "Air Freight", status: "Cancelled Shipment" };
    expect(loadTypesOf([live, cancelled])).toEqual(["Full Load", "Consolidation"]);
    expect(linkKindProblem(noMode, [live, cancelled], [{ jobNumber: "CZ00000032", loadType: "Full Load" }])).toMatch(/already holds shipments of different Load Types/);
  });

  it("names a Full Load master job with no Freight Mode by its air houses: a Single Shipment", () => {
    const noMode = { mczNumber: "MCZFULL00000010", loadType: "Full Load", freightMode: "" };
    const airHouse = { jobNumber: "CZAIR00000021", loadType: "Full Load", freightMode: "Air Freight" };
    expect(houseLoadTypeProblem({ ...airConsol, freightMode: "Air Freight" }, noMode, [airHouse])).toMatch(/a Single Shipment master job/);
  });
});

describe("a master job takes shipments of one freight mode", () => {
  const sea = (jobNumber: string, extra = {}) => ({ jobNumber, loadType: "Consolidation", freightMode: "Sea Freight", ...extra });
  const rail = { jobNumber: "CZRAIL00000005", loadType: "Consolidation", freightMode: "Rail Freight" };
  const seaMaster = { ...consol, freightMode: "Sea Freight" };

  it("refuses a rail Consolidation on a sea master job, or among its sea shipments", () => {
    expect(linkModeProblem(seaMaster, [], [rail])).toMatch(/CZRAIL00000005 is Rail Freight and can't go on MCZCONSOL00000003: MCZCONSOL00000003 is a Sea Freight master job/);
    expect(linkModeProblem(consol, [sea("CZLCL00000089")], [rail])).toMatch(/holds Sea Freight shipments/);
  });

  it("refuses two modes linked together onto a master job with none yet", () => {
    expect(linkModeProblem(plain, [], [sea("CZLCL00000083"), rail])).toMatch(/CZRAIL00000005 is Rail Freight/);
  });

  it("takes the same mode, a shipment without one, and ignores cancelled shipments on it", () => {
    expect(linkModeProblem(seaMaster, [sea("CZLCL00000089")], [sea("CZLCL00000084")])).toBeNull();
    expect(linkModeProblem(seaMaster, [], [{ ...blank, freightMode: null }])).toBeNull();
    expect(linkModeProblem(consol, [{ ...rail, status: "Cancelled Shipment" }], [sea("CZLCL00000084")])).toBeNull();
    expect(linkModeProblem({ ...seaMaster, freightMode: "sea freight" }, [], [sea("CZLCL00000084")])).toBeNull();
  });

  it("refuses a master job already holding two modes", () => {
    expect(linkModeProblem(plain, [sea("CZLCL00000089"), rail], [sea("CZLCL00000084")])).toMatch(/different freight modes/);
  });

  it("keeps a master job's and its shipments' modes together afterwards", () => {
    expect(masterModeProblem("MCZCONSOL00000003", "Rail Freight", [sea("CZLCL00000089")])).toMatch(/can't become Rail Freight: CZLCL00000089 on it is Sea Freight/);
    expect(masterModeProblem("MCZCONSOL00000003", "Sea Freight", [sea("CZLCL00000089")])).toBeNull();
    // Several shipments: their modes by name, each once.
    expect(masterModeProblem("MCZCONSOL00000003", "Air Freight", [sea("CZLCL00000089"), sea("CZLCL00000090", { freightMode: "Sea" })])).toMatch(/CZLCL00000089, CZLCL00000090 on it are Sea Freight - take them off/);
    expect(masterModeProblem("MCZCONSOL00000003", "Air Freight", [sea("CZLCL00000089"), rail])).toMatch(/on it are Sea Freight or Rail Freight - take them off/);
    expect(houseModeProblem({ ...sea("CZLCL00000089"), freightMode: "Rail Freight" }, seaMaster, [])).toMatch(/Freight Mode stays Sea Freight/);
    expect(houseModeProblem(sea("CZLCL00000089"), consol, [sea("CZLCL00000084")])).toBeNull();
  });

  it("goes by the going shipments only when a shipment's mode changes, as the link rule does (group run 10 Dec)", () => {
    const cancelledSea = sea("CZLCL00000084", { status: "Cancelled Shipment" });
    // Only a cancelled sea shipment beside it: the master job has no mode, so a rail one may be linked - and this one may become rail.
    expect(houseModeProblem({ ...sea("CZLCL00000089"), freightMode: "Rail Freight" }, consol, [cancelledSea])).toBeNull();
    expect(houseModeProblem({ ...sea("CZLCL00000089"), freightMode: "Rail Freight" }, consol, [cancelledSea, sea("CZLCL00000090")])).toMatch(/Freight Mode stays Sea Freight/);
    expect(goingModesOf([cancelledSea, rail, { freightMode: "Rail" }, { freightMode: null }])).toEqual(["Rail Freight"]);
  });

  it("does not set a cancelled shipment going again on a master job that became another mode meanwhile", () => {
    expect(reviveModeProblem(sea("CZLCL00000084"), consol, [rail])).toMatch(/CZLCL00000084 is Sea Freight and MCZCONSOL00000003 holds Rail Freight shipments now/);
    expect(reviveModeProblem(sea("CZLCL00000084"), { ...consol, freightMode: "Rail Freight" }, [])).toMatch(/is a Rail Freight master job now/);
    expect(reviveModeProblem(sea("CZLCL00000084"), consol, [sea("CZLCL00000089")])).toBeNull();
    expect(reviveModeProblem(sea("CZLCL00000084"), consol, [{ ...rail, status: "Cancelled Shipment" }])).toBeNull();
    expect(reviveModeProblem({ ...blank, freightMode: null }, seaMaster, [])).toBeNull();
  });
});

describe("freight modes in both spellings", () => {
  const sea = { jobNumber: "CZLCL00000089", loadType: "Consolidation", freightMode: "Sea Freight" };
  const seaShort = { jobNumber: "CZLCL00000090", loadType: "Consolidation", freightMode: "Sea" };

  it("takes Sea and Sea Freight as one mode", () => {
    expect(linkModeProblem({ ...consol, freightMode: "Sea Freight" }, [], [seaShort])).toBeNull();
    expect(linkModeProblem(plain, [], [sea, seaShort])).toBeNull();
    expect(linkModeProblem(plain, [sea, seaShort], [sea])).toBeNull();
    expect(masterModeProblem("MCZCONSOL00000003", "Sea", [sea])).toBeNull();
    expect(houseModeProblem(seaShort, { ...consol, freightMode: "Sea Freight" }, [])).toBeNull();
    expect(masterJobMode("", [sea, seaShort])).toBe("Sea Freight");
  });

  it("takes the stored sea spellings Sea FCL and Ocean Freight as Sea Freight, as freightModeOf reads them", () => {
    const seaMaster = { ...consol, freightMode: "Sea Freight" };
    expect(linkModeProblem(seaMaster, [], [{ ...sea, freightMode: "Sea FCL" }])).toBeNull();
    expect(masterModeProblem("MCZCONSOL00000003", "Sea Freight", [{ ...sea, freightMode: "Ocean Freight" }])).toBeNull();
    expect(houseModeProblem({ ...sea, freightMode: "Sea FCL" }, seaMaster, [])).toBeNull();
    expect(masterJobMode("", [sea, { ...seaShort, freightMode: "Ocean Freight" }])).toBe("Sea Freight");
    // Sea Break Bulk stays its own mode.
    expect(linkModeProblem(seaMaster, [], [{ ...sea, freightMode: "Sea Break Bulk" }])).toMatch(/is Sea Break Bulk and can't go on/);
  });
});

describe("the direction a master job's shipments share", () => {
  it("is one however it is written, of those that go", () => {
    expect(housesDirection([{ tradeDirection: "Import" }, { tradeDirection: " import " }, { tradeDirection: "" }])).toBe("Import");
    expect(housesDirection([{ tradeDirection: "Import" }, { tradeDirection: "Export" }])).toBe("");
    expect(housesDirection([{ tradeDirection: "Import" }, { tradeDirection: "Export", status: "Cancelled Shipment" }])).toBe("Import");
    expect(housesDirection([])).toBe("");
  });
});
