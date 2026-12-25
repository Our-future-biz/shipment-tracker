import { expect, it } from "vitest";
import { createStayingMessages } from "./stayingMessages";

function screen(limit = 2) {
  const shown = new Map<string, string>();
  const told: number[] = [];
  const staying = createStayingMessages<string>({
    limit,
    show: (key, item) => void shown.set(key, item),
    hide: (key) => void shown.delete(key),
    onWaiting: (count) => void told.push(count),
  });
  return { staying, shown, told, keys: () => [...shown.keys()].sort() };
}

it("shows the newest ones and keeps the older ones waiting until one is clicked away", () => {
  const s = screen();
  for (const key of ["a", "b", "c", "d"]) s.staying.add(key, key);
  expect(s.keys()).toEqual(["c", "d"]);
  expect(s.told).toEqual([1, 2]);
  s.staying.remove("d");
  expect(s.keys()).toEqual(["b", "c"]);
  s.staying.remove("b");
  s.staying.remove("c");
  expect(s.keys()).toEqual(["a"]);
  expect(s.told).toEqual([1, 2, 1, 0]);
});

it("takes the same key as the same message, on screen or waiting", () => {
  const s = screen();
  s.staying.add("a", "one");
  s.staying.add("a", "two");
  expect([...s.shown]).toEqual([["a", "two"]]);
  s.staying.add("b", "b");
  s.staying.add("c", "c");
  s.staying.add("a", "three");
  expect(s.keys()).toEqual(["a", "c"]);
  expect(s.shown.get("a")).toBe("three");
  expect(s.told).toEqual([1]);
});

it("does not bring back a waiting message that no longer holds", () => {
  const s = screen();
  for (const key of ["a", "b", "c"]) s.staying.add(key, key);
  s.staying.remove("a");
  s.staying.remove("b");
  expect(s.keys()).toEqual(["c"]);
  s.staying.clear();
  expect(s.keys()).toEqual([]);
});
