import { describe, expect, it } from "vitest";
import { archiveCutoff, firstRecentDay, isArchivedDone } from "./archive";

describe("archive (FR-36)", () => {
  const today = "2026-12-02";

  it("keeps the last 7 days (today included) on the board", () => {
    expect(firstRecentDay(today)).toBe("2026-11-26");
    expect(archiveCutoff(today)).toBe("2026-11-26T00:00:00+07:00");
  });

  it("archives done tasks finished before the window, by Bangkok date", () => {
    const done = (completedAt: string | null) => ({ status: "done" as const, completedAt });
    expect(isArchivedDone(done("2026-12-02T03:00:00Z"), today)).toBe(false);
    // 26 Nov 00:30 Bangkok = 25 Nov 17:30 UTC: still recent.
    expect(isArchivedDone(done("2026-11-25T17:30:00Z"), today)).toBe(false);
    // 25 Nov 23:30 Bangkok: archived.
    expect(isArchivedDone(done("2026-11-25T16:30:00Z"), today)).toBe(true);
    expect(isArchivedDone(done(null), today)).toBe(true);
  });

  it("never archives other columns", () => {
    expect(isArchivedDone({ status: "in_progress", completedAt: null }, today)).toBe(false);
  });

  it("handles month and year boundaries", () => {
    expect(firstRecentDay("2027-01-03")).toBe("2026-12-28");
  });
});
