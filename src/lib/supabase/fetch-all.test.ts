import { describe, expect, it } from "vitest";
import { PAGE_SIZE, fetchAll } from "./fetch-all";

/** A fake table of `total` rows served in `.range()` pages. */
function table(total: number, failAt?: number) {
  const calls: [number, number][] = [];
  const page = async (from: number, to: number) => {
    calls.push([from, to]);
    if (failAt !== undefined && from >= failAt) return { data: null, error: { message: "boom" } };
    const rows = Array.from({ length: Math.max(0, Math.min(to, total - 1) - from + 1) }, (_, i) => from + i);
    return { data: rows, error: null };
  };
  return { page, calls };
}

describe("fetchAll", () => {
  it("reads several pages until a short one", async () => {
    const t = table(2500);
    const result = await fetchAll(t.page);
    expect(result.data).toHaveLength(2500);
    expect(result.data?.[2499]).toBe(2499);
    expect(t.calls).toEqual([
      [0, PAGE_SIZE - 1],
      [PAGE_SIZE, 2 * PAGE_SIZE - 1],
      [2 * PAGE_SIZE, 3 * PAGE_SIZE - 1],
    ]);
  });

  it("asks once more when the last page is exactly full", async () => {
    const t = table(2 * PAGE_SIZE);
    const result = await fetchAll(t.page);
    expect(result.data).toHaveLength(2 * PAGE_SIZE);
    expect(t.calls).toHaveLength(3);
  });

  it("returns an empty list for an empty table", async () => {
    expect((await fetchAll(table(0).page)).data).toEqual([]);
  });

  it("fails the whole read when any page fails", async () => {
    const result = await fetchAll(table(5000, PAGE_SIZE).page);
    expect(result).toEqual({ data: null, error: { message: "boom" } });
  });
});
