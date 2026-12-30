import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const houses = vi.hoisted(() => ({ list: [] as { id: string; jobNumber: string; customer: string; status: string }[] }));
vi.mock("@/hooks/useMasterJobs", () => ({ useMasterJobShipments: () => ({ shipments: houses.list, isLoading: false, isError: false }) }));
vi.mock("./HoverCard", () => ({ HoverCard: ({ content }: { content: ReactNode }) => content }));

import { MasterJobHoverCard } from "./MasterJobHoverCard";

const card = () => renderToStaticMarkup(createElement(MasterJobHoverCard, { masterJobId: "m1", mczNumber: "MCZCONSOL00000007" } as ComponentProps<typeof MasterJobHoverCard>));
const house = (id: string, status: string) => ({ id, jobNumber: `CZLCL${id}`, customer: "TEST", status });

// It counted cancelled shipments and did not mark them, unlike the master job itself (MJ31-0625, 1832).
describe("the card over a master job's number", () => {
  it("lists a cancelled shipment as cancelled and does not count it", () => {
    houses.list = [house("1", "Cancelled Shipment"), house("3", "Booked")];
    const html = card();
    expect(html).toContain("1 shipment<");
    expect(html).toContain("CZLCL1");
    expect(html.match(/>Cancelled</g)).toHaveLength(1);
  });

  it("counts the others", () => {
    houses.list = [house("1", "Booked"), house("3", "Booked")];
    expect(card()).toContain("2 shipments<");
    expect(card()).not.toContain("Cancelled");
  });
});
