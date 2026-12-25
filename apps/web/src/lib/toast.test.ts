import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const antd = vi.hoisted(() => ({ message: { open: vi.fn(), success: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn() }, notification: {} }));
vi.mock("antd", () => ({ App: { useApp: () => antd } }));
vi.mock("react", async (original) => ({ ...(await original<object>()), useMemo: (make: () => unknown) => make() }));

import { useMessages } from "./toast";

type Props = { role?: string; type?: string; children?: ReactNode };
const all = (node: ReactNode): ReactElement<Props>[] =>
  Array.isArray(node) ? node.flatMap(all) : isValidElement<Props>(node) ? [node, ...all(node.props.children)] : [];

beforeEach(() => vi.clearAllMocks());

it("an error is announced at once, stays until clicked and has a button to close it (faults 227, 234)", () => {
  useMessages().error("Removing the shipment failed");
  const shown = antd.message.open.mock.calls[0]![0];
  expect(shown).toMatchObject({ type: "error", duration: 0, key: "error:Removing the shipment failed" });
  const parts = all(shown.content);
  expect(parts.find((p) => p.props.role === "alert")?.props.children).toBe("Removing the shipment failed");
  expect(parts.some((p) => p.type === "button")).toBe(true);
  shown.onClick();
  expect(antd.message.destroy).toHaveBeenCalledWith("error:Removing the shipment failed");
});

it("a success is announced as a status, with its other arguments untouched", () => {
  const messages = useMessages();
  messages.success("Linked 1 shipment", 5);
  expect(antd.message.success.mock.calls[0]![0].props).toMatchObject({ role: "status", children: "Linked 1 shipment" });
  expect(antd.message.success.mock.calls[0]![1]).toBe(5);
  messages.success({ content: "Saved", key: "k" });
  expect(antd.message.success.mock.calls[1]![0]).toMatchObject({ key: "k", content: { props: { role: "status", children: "Saved" } } });
});
